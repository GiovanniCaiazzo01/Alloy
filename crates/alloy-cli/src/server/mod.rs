//! The local Studio server. Rust owns the listener, the session and the
//! versioned workspace snapshot. Analyzers and the browser driver run as
//! child processes and never hold the authoritative state.
use crate::{inspector_path, node_command, python_command, quote};
use alloy_engine::{parse_json, JsonNode as Json};
use std::{
    collections::HashMap,
    env,
    fs::{self, Metadata},
    io::{self, BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, Shutdown, TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{self, SyncSender},
        Arc, Mutex, MutexGuard,
    },
    thread,
    time::Duration,
};

mod git;
mod hash;
mod http;
mod native;
mod process;

/// Schema of the workspace event shared by HTTP and WebSocket clients.
const VERSION: u32 = 1;
const LINKING: &str = "studio:linking ";
const UNSTABLE: &str = "studio:unstable";
const KEPT_CHANGING: &str = "Files kept changing during indexing. Retry when edits settle.";
const EDIT_NEEDS_NODE: &str =
    "Editing source files needs Node.js 24 or newer. Install it, then try again.";
const INSPECT_NEEDS_NODE: &str =
    "Inspecting pages needs Node.js 24 or newer. Install it, then try again.";

fn same_file(a: &Metadata, b: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        a.dev() == b.dev() && a.ino() == b.ino()
    }
    #[cfg(not(unix))]
    {
        a.file_type() == b.file_type() && a.created().ok() == b.created().ok()
    }
}

/// Windows canonical paths carry a namespace prefix that Node and people do not expect.
fn plain(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if cfg!(windows) => match rest.strip_prefix(r"UNC\") {
            Some(share) => format!(r"\\{share}").into(),
            None => rest.into(),
        },
        _ => path.into(),
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // Every update leaves complete values, so a panicked thread is not fatal.
    mutex.lock().unwrap_or_else(|error| error.into_inner())
}

struct Job {
    number: u64,
    /// The process group to stop, while it is still running.
    group: Option<u32>,
}

struct Client {
    id: u64,
    sender: SyncSender<Arc<Vec<u8>>>,
    stream: TcpStream,
}

#[derive(Default)]
struct State {
    sequence: u64,
    status: &'static str,
    checkout: git::Checkout,
    registry: Option<String>,
    snapshot: Option<String>,
    /// The registry that belongs to `snapshot` while a scan replaces it.
    previous: Option<String>,
    error: Option<String>,
    job: Option<Job>,
    jobs: u64,
    clients: Vec<Client>,
    joined: u64,
}

impl State {
    /// Return to the last complete index, so that an interrupted scan does not
    /// leave new definitions beside an older graph.
    fn restore(&mut self) {
        if let Some(registry) = self.previous.take() {
            self.registry = Some(registry);
        }
    }
}

struct Workspace {
    root: PathBuf,
    selected: Metadata,
    /// Fields that never change during a session, as JSON members.
    identity: String,
    token: String,
    origin: String,
    html: Vec<u8>,
    state: Mutex<State>,
    /// Held while a source edit runs, so that indexing cannot interleave with it.
    gate: Mutex<()>,
    helper: Mutex<Option<Helper>>,
}

impl Workspace {
    fn check_root(&self) -> io::Result<()> {
        let current = fs::metadata(&self.root)?;
        if !same_file(&current, &self.selected) || plain(&self.root.canonicalize()?) != self.root {
            return Err(io::Error::other("Workspace changed"));
        }
        Ok(())
    }

    fn event(&self, state: &State, status: &str, error: Option<&str>) -> String {
        let partial = state.snapshot.is_some() || (state.registry.is_some() && status != "linking");
        let mut event = format!(
            r#"{{"version":{VERSION},{},"sequence":{},"status":"{status}","stale":{}"#,
            self.identity,
            state.sequence,
            status != "ready" && partial
        );
        for (key, value) in [
            ("branch", &state.checkout.branch),
            ("revision", &state.checkout.revision),
        ] {
            if let Some(value) = value {
                event += &format!(r#","{key}":{}"#, quote(value));
            }
        }
        for (key, value) in [("registry", &state.registry), ("snapshot", &state.snapshot)] {
            if let Some(value) = value {
                event += &format!(r#","{key}":{value}"#);
            }
        }
        if let Some(error) = error {
            event += &format!(r#","error":{}"#, quote(error));
        }
        event + "}"
    }

    fn current(&self, state: &State) -> String {
        self.event(state, state.status, state.error.as_deref())
    }

    fn publish(&self, state: &mut State, status: &'static str, error: Option<&str>) {
        state.sequence += 1;
        state.status = status;
        state.error = error.map(Into::into);
        state.checkout = git::checkout(&self.root);
        self.broadcast(state);
    }

    fn broadcast(&self, state: &mut State) {
        let message = Arc::new(http::frame(0x81, self.current(state).as_bytes()));
        state.clients.retain(|client| {
            let kept = client.sender.try_send(message.clone()).is_ok();
            if !kept {
                // Drop a client that stopped reading instead of queueing for it.
                let _ = client.stream.shutdown(Shutdown::Both);
            }
            kept
        });
    }

    fn cancel(&self, state: &mut State) {
        if let Some(Job {
            group: Some(group), ..
        }) = state.job.take()
        {
            process::stop(group);
        }
    }

    /// Answer a workspace command. Only the launch directory is addressable,
    /// so client input is never joined to it.
    fn dispatch(self: &Arc<Self>, body: &str) -> (u16, String) {
        let _gate = lock(&self.gate);
        let mut state = lock(&self.state);
        let reject = |state: &State, code, error| (code, self.event(state, "error", Some(error)));
        let Ok(request) = parse_json(body, 0) else {
            return reject(&state, 400, "Expected JSON");
        };
        let text = |key| request.find(key).map(|value| value.text().ok());
        let command = text("type").flatten();
        if !matches!(command, Some("index" | "cancel")) {
            return reject(&state, 400, "Unknown request");
        }
        if text("path").is_some_and(|path| path != Some(".")) {
            return reject(&state, 403, "Outside selected workspace");
        }
        if command == Some("index") && state.job.is_none() {
            self.publish(&mut state, "indexing", None);
            if self.check_root().is_err() {
                let error = "Workspace unavailable. Restore the directory and retry.";
                self.publish(&mut state, "error", Some(error));
            } else {
                state.jobs += 1;
                let number = state.jobs;
                state.job = Some(Job {
                    number,
                    group: None,
                });
                let workspace = self.clone();
                thread::spawn(move || workspace.index(number));
            }
        } else if command == Some("cancel") && state.job.is_some() {
            self.cancel(&mut state);
            state.restore();
            self.publish(&mut state, "cancelled", None);
        }
        (200, self.current(&state))
    }

    /// Lock the state only while this job is still the active one.
    fn active(&self, number: u64) -> Option<MutexGuard<'_, State>> {
        let state = lock(&self.state);
        let active = state.job.as_ref().is_some_and(|job| job.number == number);
        active.then_some(state)
    }

    fn index(self: Arc<Self>, number: u64) {
        let result = self.scan(number);
        let Some(mut state) = self.active(number) else {
            return;
        };
        state.job = None;
        match result {
            Ok((registry, snapshot)) => {
                state.registry = registry.or(state.registry.take());
                state.snapshot = Some(snapshot);
                state.previous = None;
                self.publish(&mut state, "ready", None);
            }
            Err(error) => {
                state.restore();
                self.publish(&mut state, "error", Some(&error));
            }
        }
    }

    fn linking(&self, number: u64, registry: String) {
        if let Some(mut state) = self.active(number) {
            let replaced = state.registry.replace(registry);
            if state.snapshot.is_some() && state.previous.is_none() {
                state.previous = replaced;
            }
            self.publish(&mut state, "linking", None);
        }
    }

    fn scan(self: &Arc<Self>, number: u64) -> Result<(Option<String>, String), String> {
        if supported(node_command(), (24, 0)) {
            return Ok((None, self.run(number, &["analyze", "--graph"])?));
        }
        if !supported(python_command(), (3, 11)) {
            return Err("Indexing needs Python 3.11 or newer. Install it, then retry.".into());
        }
        // Discovery and reading are separate steps here. Accept a result only
        // when two reads agree, so that it cannot mix versions of the files.
        let read = || {
            let discovery = self.run(number, &["discover"])?;
            native::snapshot(&self.root, &discovery)
                .map_err(|error| format!("Indexing failed. {error}"))
        };
        let mut found = read()?;
        self.linking(number, found.registry.clone());
        for _ in 0..2 {
            let again = read()?;
            if again == found {
                return Ok((Some(found.registry), found.graph));
            }
            found = again;
        }
        Err(KEPT_CHANGING.into())
    }

    /// Run one analyzer command and return its JSON output.
    fn run(self: &Arc<Self>, number: u64, args: &[&str]) -> Result<String, String> {
        let failed = || "Indexing failed. Check workspace configuration and retry.".to_string();
        let mut command = Command::new(env::current_exe().map_err(|_| failed())?);
        command
            .arg(args[0])
            .arg(&self.root)
            .args(&args[1..])
            .env("ALLOY_STUDIO_SCAN", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        process::group(&mut command);
        let mut child = command
            .spawn()
            .map_err(|_| "Cannot start the analyzer. Check the installation and retry.")?;
        match self.active(number) {
            Some(mut state) => {
                state.job = Some(Job {
                    number,
                    group: Some(child.id()),
                });
                process::remember(child.id());
            }
            None => process::stop(child.id()),
        }
        let stderr = BufReader::new(child.stderr.take().unwrap());
        let workspace = self.clone();
        let progress = thread::spawn(move || {
            let mut readable = true;
            let mut stable = true;
            for line in stderr.lines().map_while(Result::ok) {
                stable &= line != UNSTABLE;
                if let Some(registry) = line.strip_prefix(LINKING) {
                    // An analyzer that stops early can leave part of a line.
                    let registry = well_formed(registry);
                    readable = parse_json(&registry, 0).is_ok();
                    if readable {
                        workspace.linking(number, registry);
                    }
                }
            }
            (readable, stable)
        });
        let mut output = String::new();
        let read = child.stdout.take().unwrap().read_to_string(&mut output);
        let (readable, stable) = progress.join().unwrap_or((false, true));
        // The group id is only safe to signal until the child is reaped.
        if let Some(mut state) = self.active(number) {
            state.job = Some(Job {
                number,
                group: None,
            });
        }
        process::forget();
        let status = child.wait().map_err(|_| failed())?;
        if !stable {
            return Err(KEPT_CHANGING.into());
        }
        if read.is_err() || !status.success() {
            return Err(failed());
        }
        if !readable {
            return Err("Cannot read the registry. Retry indexing.".into());
        }
        let output = well_formed(&output);
        parse_json(&output, 0).map_err(|_| failed())?;
        Ok(output)
    }

    /// Run a source edit. The helper receives the current event and returns the
    /// next one, which becomes the state for every client.
    fn patch(&self, request: &str) -> (u16, String) {
        let refuse = |error: &str| (409, format!(r#"{{"error":{}}}"#, quote(error)));
        let _gate = lock(&self.gate);
        let event = {
            let state = lock(&self.state);
            if state.status != "ready" {
                return refuse("Wait for a complete index");
            }
            let now = git::checkout(&self.root);
            if now.branch != state.checkout.branch
                || (now.branch.is_none() && now.revision != state.checkout.revision)
            {
                return refuse("The checked-out branch changed. Reindex before editing.");
            }
            self.current(&state)
        };
        if self.check_root().is_err() {
            return refuse("Workspace changed");
        }
        let Some(reply) = self.ask(&format!(
            r#""type":"patch","request":{request},"state":{event}"#
        )) else {
            return refuse(EDIT_NEEDS_NODE);
        };
        if let Some(next) = reply.find("state") {
            let raw = |key| next.find(key).map(|value| value.raw.clone());
            let mut state = lock(&self.state);
            state.registry = raw("registry");
            state.snapshot = raw("snapshot");
            state.sequence += 1;
            state.error = None;
            state.checkout = git::checkout(&self.root);
            self.broadcast(&mut state);
        }
        answer(&reply)
    }

    fn inspect(&self, request: &str) -> (u16, String) {
        match self.ask(&format!(r#""type":"inspect","request":{request}"#)) {
            Some(reply) => answer(&reply),
            None => (503, format!(r#"{{"error":{}}}"#, quote(INSPECT_NEEDS_NODE))),
        }
    }

    /// Send one message to the helper, starting it on first use.
    fn ask(&self, message: &str) -> Option<Json> {
        let (sender, receiver) = mpsc::channel();
        {
            let mut slot = lock(&self.helper);
            if slot.as_mut().is_none_or(Helper::stopped) {
                *slot = Some(Helper::start(&self.root, &self.origin)?);
            }
            let helper = slot.as_mut()?;
            helper.sent += 1;
            let id = helper.sent;
            // The helper can stop between the check above and this request.
            lock(&helper.waiting).as_mut()?.insert(id, sender);
            // One message per line. JSON strings escape line breaks, so any that
            // remain are only formatting. Node also splits lines on these two
            // separators, which JSON allows only inside strings.
            let message = message
                .replace(['\n', '\r'], " ")
                .replace('\u{2028}', "\\u2028")
                .replace('\u{2029}', "\\u2029");
            writeln!(helper.input, r#"{{"id":{id},{message}}}"#).ok()?;
        }
        receiver.recv().ok()
    }
}

/// Whether a tool runs and reports at least this major and minor version.
fn supported(mut command: Command, minimum: (u32, u32)) -> bool {
    let Ok(output) = command.arg("--version").stdin(Stdio::null()).output() else {
        return false;
    };
    let text = String::from_utf8_lossy(&output.stdout);
    // Node.js prints `v24.1.0` and Python prints `Python 3.11.2`.
    let version = text
        .trim()
        .trim_start_matches(|c: char| !c.is_ascii_digit());
    let mut parts = version.split('.').map_while(|part| part.parse().ok());
    output.status.success() && (parts.next(), parts.next()) >= (Some(minimum.0), Some(minimum.1))
}

/// Replace lone UTF-16 surrogates, which JavaScript escapes but text cannot hold.
/// `JSON.stringify` writes paired surrogates as plain characters.
fn well_formed(json: &str) -> String {
    let mut out = String::with_capacity(json.len());
    let mut rest = json;
    while let Some(at) = rest.find('\\') {
        let (before, escape) = rest.split_at(at);
        out += before;
        let bytes = escape.as_bytes();
        let unit = |from: usize| {
            let digits = escape.get(from..from + 4)?;
            (bytes[from - 2..from] == *b"\\u")
                .then(|| u16::from_str_radix(digits, 16).ok())
                .flatten()
        };
        let size = match (unit(2), bytes.get(6..8).and_then(|_| unit(8))) {
            (Some(0xd800..=0xdbff), Some(0xdc00..=0xdfff)) => 12,
            (Some(0xd800..=0xdfff), _) => {
                out += "\\ufffd";
                rest = &escape[6..];
                continue;
            }
            // Take both bytes, so that an escaped backslash cannot start an escape.
            _ => 1 + escape[1..].chars().next().map_or(0, char::len_utf8),
        };
        out += &escape[..size];
        rest = &escape[size..];
    }
    out + rest
}

fn answer(reply: &Json) -> (u16, String) {
    let code = reply.find("code").and_then(|code| code.raw.parse().ok());
    let body = reply.find("body").map(|body| body.raw.clone());
    (code.unwrap_or(500), body.unwrap_or_else(|| "{}".into()))
}

/// Requests without a reply yet, or none once the helper stops answering.
type Waiting = Arc<Mutex<Option<HashMap<u64, mpsc::Sender<Json>>>>>;

/// The Node process that edits CSS files and drives a browser. It keeps the
/// reviewed batch, the undo batch and open preview frames between requests.
struct Helper {
    child: Child,
    input: ChildStdin,
    waiting: Waiting,
    sent: u64,
}

impl Helper {
    fn start(root: &Path, origin: &str) -> Option<Self> {
        let mut child = node_command()
            .args(["--input-type=module-typescript", "-e"])
            .arg(include_str!("../studio.ts"))
            .arg("--")
            .arg(env::current_exe().ok()?)
            .arg(root)
            .arg(origin)
            .arg(inspector_path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .ok()?;
        let input = child.stdin.take()?;
        let output = BufReader::new(child.stdout.take()?);
        let waiting: Waiting = Arc::new(Mutex::new(Some(HashMap::new())));
        let pending = waiting.clone();
        thread::spawn(move || {
            for line in output.lines().map_while(Result::ok) {
                // Without a readable id, there is no telling whose reply this is.
                let Ok(reply) = parse_json(&well_formed(&line), 0) else {
                    break;
                };
                let id = reply.find("id").and_then(|id| id.raw.parse().ok());
                let sender = id.and_then(|id: u64| lock(&pending).as_mut()?.remove(&id));
                if let Some(sender) = sender {
                    let _ = sender.send(reply);
                }
            }
            // Dropping the senders releases every request still waiting.
            *lock(&pending) = None;
        });
        Some(Self {
            child,
            input,
            waiting,
            sent: 0,
        })
    }

    fn stopped(&mut self) -> bool {
        lock(&self.waiting).is_none() || !matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Helper {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Serve the editor and one workspace until the process is stopped.
pub fn serve(root: &Path, html: &[u8]) -> io::Result<()> {
    let root = plain(&root.canonicalize()?);
    let selected = fs::metadata(&root)?;
    if !selected.is_dir() {
        return Err(io::Error::other("expected a workspace directory"));
    }
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let origin = format!("http://{}", listener.local_addr()?);
    let path = root.to_string_lossy();
    let name = root
        .file_name()
        .map_or(path.clone(), |n| n.to_string_lossy());
    let identity = format!(
        r#""root":{},"id":"{}","workspace":{}"#,
        quote(&path),
        hash::random(16)?,
        quote(&name)
    );
    let workspace = Arc::new(Workspace {
        selected,
        identity,
        token: hash::random(32)?,
        origin,
        html: html.into(),
        state: Mutex::new(State {
            status: "idle",
            checkout: git::checkout(&root),
            ..State::default()
        }),
        gate: Mutex::default(),
        helper: Mutex::default(),
        root,
    });
    process::stop_on_exit();
    println!("{}/#{}", workspace.origin, workspace.token);
    let open = Arc::new(AtomicUsize::new(0));
    for stream in listener.incoming() {
        let Ok(stream) = stream else {
            // For example, too many open files. Let current requests finish.
            thread::sleep(Duration::from_millis(50));
            continue;
        };
        if open.load(Ordering::Relaxed) >= 128 {
            continue;
        }
        open.fetch_add(1, Ordering::Relaxed);
        let (workspace, open) = (workspace.clone(), open.clone());
        thread::spawn(move || {
            let _ = http::handle(&workspace, stream);
            open.fetch_sub(1, Ordering::Relaxed);
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_lone_surrogates_are_replaced() {
        for (json, expected) in [
            (r#""a\ud83d""#, r#""a\ufffd""#),
            (r#""\udE00é""#, r#""\ufffdé""#),
            (r#""\ud83d\ud83d\ude00""#, r#""\ufffd\ud83d\ude00""#),
            (r#""\\ud83d \n\u0041 \"""#, r#""\\ud83d \n\u0041 \"""#),
            (r#""\ud83dé""#, r#""\ufffdé""#),
            ("\\", "\\"),
            (r"\ud8", r"\ud8"),
        ] {
            assert_eq!(well_formed(json), expected);
        }
    }

    #[test]
    #[cfg(unix)]
    fn tool_versions_are_compared_by_number() {
        let reports = |text: &str| {
            let mut command = Command::new("sh");
            command.args(["-c", &format!("echo '{text}'")]);
            command
        };
        assert!(supported(reports("v24.0.0"), (24, 0)));
        assert!(!supported(reports("v18.20.1"), (24, 0)));
        assert!(supported(reports("Python 3.11.2"), (3, 11)));
        assert!(!supported(reports("Python 3.9.2"), (3, 11)));
        assert!(!supported(reports(""), (24, 0)));
        assert!(!supported(Command::new("/missing/tool"), (24, 0)));
    }
}
