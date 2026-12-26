//! Commands that discover a workspace and pass the inventory to an analyzer.
use crate::{
    discover::{discover, pretty, Detail},
    node_command, script,
    server::hash::sha256,
    source::{
        graph::{self, graph},
        lint::{self, lint},
        registry::{registry, Query},
        styles::styles,
    },
    workspace_file,
};
use alloy_engine::{parse_json, JsonNode as Json};
use std::{
    env,
    ffi::OsString,
    fs,
    io::{self, Write},
    path::PathBuf,
    process::{ExitCode, Output, Stdio},
    thread,
    time::Duration,
};

type Result<T> = std::result::Result<T, String>;

struct Scan {
    root: PathBuf,
    /// A query that needs no other program.
    graph: Option<graph::Query>,
    /// The analyzer and everything after its root argument.
    script: PathBuf,
    args: Vec<OsString>,
}

pub fn run(command: &OsString, root: PathBuf, args: Vec<OsString>) -> ExitCode {
    if command == "discover" {
        return finish(discover(&root, Detail::Summary).and_then(|report| {
            let node = parse_json(&report, 0).map_err(|e| e.message.to_string())?;
            print(format!("{}\n", pretty(&node, 0)).as_bytes())?;
            Ok(true)
        }));
    }
    if command == "styles" {
        return finish(styles(&root).and_then(|report| {
            print(format!("{report}\n").as_bytes())?;
            Ok(true)
        }));
    }
    let text: Vec<_> = args.iter().map(|a| a.to_string_lossy().into()).collect();
    if command == "lint" {
        return finish(lint::Options::parse(&text).and_then(|options| {
            let (report, failed) = lint(&root, &options)?;
            print(report.as_bytes())?;
            Ok(!failed)
        }));
    }
    let mut graph = None;
    if command == "analyze" {
        graph = graph::Query::parse(&text);
        if let Some(query) = Query::parse(&text) {
            return finish(registry(&root, &query).and_then(|report| {
                print(report.as_bytes())?;
                Ok(true)
            }));
        }
    }
    let has = |flag: &str| args.iter().any(|arg| arg == flag);
    let watching = command == "analyze" && has("--watch");
    let studio = env::var_os("ALLOY_STUDIO_SCAN").is_some_and(|value| value == "1");
    let stable = studio || has("--snapshot");
    let Ok(exe) = env::current_exe() else {
        eprintln!("Cannot locate the CSS indexer");
        return ExitCode::FAILURE;
    };
    let scan = Scan {
        root,
        graph,
        script: script("analyze.mjs"),
        args: [exe.into(), command.clone()]
            .into_iter()
            .chain(args)
            .collect(),
    };
    if watching {
        return finish(scan.watch());
    }
    if stable {
        return finish(scan.stable(studio));
    }
    finish(scan.report().and_then(|report| {
        if scan.graph.is_none() {
            let output = scan.analyze(&report, false, false)?;
            return Ok(output.status.success());
        }
        print(&scan.result(&report, false)?.1)?;
        Ok(true)
    }))
}

fn finish(result: Result<bool>) -> ExitCode {
    match result {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(error) => {
            eprintln!("Discovery failed: {error}");
            ExitCode::FAILURE
        }
    }
}

/// Print without panicking when the reader has gone away.
fn print(data: &[u8]) -> Result<()> {
    let mut out = io::stdout().lock();
    match out.write_all(data).and_then(|()| out.flush()) {
        Err(error) if error.kind() == io::ErrorKind::BrokenPipe => std::process::exit(0),
        result => result.map_err(|error| error.to_string()),
    }
}

impl Scan {
    fn report(&self) -> Result<String> {
        discover(&self.root, Detail::SourcesAndJson)
    }

    fn analyze(&self, report: &str, output: bool, errors: bool) -> Result<Output> {
        let failed = |error: io::Error| format!("cannot run the analyzer with Node.js: {error}");
        let pipe = |capture| {
            if capture {
                Stdio::piped()
            } else {
                Stdio::inherit()
            }
        };
        let mut child = node_command()
            .arg(&self.script)
            .arg(&self.root)
            .args(&self.args)
            .stdin(Stdio::piped())
            .stdout(pipe(output))
            .stderr(pipe(errors))
            .spawn()
            .map_err(failed)?;
        let mut input = child.stdin.take().unwrap();
        thread::scope(|scope| {
            // The analyzer may stop before it reads everything.
            scope.spawn(move || input.write_all(report.as_bytes()));
            child.wait_with_output().map_err(failed)
        })
    }

    /// Whether the analysis succeeded, and its output. Progress goes to stderr.
    fn result(&self, report: &str, studio: bool) -> Result<(bool, Vec<u8>)> {
        let Some(query) = &self.graph else {
            let output = self.analyze(report, true, false)?;
            return Ok((output.status.success(), output.stdout));
        };
        let show = |found: &str| eprintln!("studio:linking {found}");
        let show: Option<&(dyn Fn(&str) + Sync)> = if studio { Some(&show) } else { None };
        let graph = graph(&self.root, report, query, show)?;
        // Tests interrupt a scan here, or save files before it finishes.
        #[cfg(debug_assertions)]
        if let Some(hold) = env::var_os("ALLOY_TEST_HOLD").filter(|_| studio) {
            thread::sleep(Duration::from_millis(100));
            while std::path::Path::new(&hold).exists() {
                thread::sleep(Duration::from_millis(20));
            }
        }
        Ok((true, (graph + "\n").into_bytes()))
    }

    /// The inventory, and a digest of everything the analyzer will read.
    fn snapshot(&self, tokens: Option<&str>) -> Result<(String, [u8; 32])> {
        let report = self.report()?;
        let inventory = parse_json(&report, 0).map_err(|e| e.message.to_string())?;
        let mut digest = sha256(report.as_bytes()).to_vec();
        let mut include = |file: &str| -> Result<Vec<u8>> {
            let data = workspace_file(&self.root, file).map_err(|e| format!("{file}: {e}"))?;
            digest.extend(sha256(&data));
            Ok(data)
        };
        let packages = inventory.find("packages").and_then(|p| p.array().ok());
        for package in inventory
            .find("workspace")
            .into_iter()
            .chain(packages.into_iter().flatten())
        {
            for file in names(package, "styleSources") {
                include(file)?;
            }
            for file in names(package, "jsonFiles") {
                if Some(file) == tokens {
                    let data = include(file)?;
                    let text = std::str::from_utf8(&data).map_err(|e| format!("{file}: {e}"))?;
                    parse_json(text, 0).map_err(|e| format!("{file}: {}", e.message))?;
                }
            }
        }
        Ok((report, sha256(&digest)))
    }

    /// Discard a result if the workspace changed during analysis.
    fn stable(&self, studio: bool) -> Result<bool> {
        for _ in 0..2 {
            let (report, key) = self.snapshot(None)?;
            // Hold back the result, but not the progress.
            let (success, output) = self.result(&report, studio)?;
            if self.snapshot(None)?.1 == key {
                print(&output)?;
                return Ok(success);
            }
        }
        if studio {
            eprintln!("studio:unstable");
        }
        Err("workspace changed during analysis".into())
    }

    /// Poll the inventory, so that replacements, directory moves and changes to
    /// ignore rules all follow the same path as a clean scan.
    fn watch(&self) -> Result<bool> {
        if !fs::symlink_metadata(&self.root).is_ok_and(|m| m.is_dir()) {
            return Err("expected a workspace directory, not a symlink".into());
        }
        let args: Vec<_> = self.args.iter().map(|arg| arg.to_string_lossy()).collect();
        let mut tokens = None;
        for (i, arg) in args.iter().enumerate() {
            if arg == "--tokens" {
                tokens = args.get(i + 1).map(|file| file.as_ref()).or(tokens);
            } else if let Some(file) = arg.strip_prefix("--tokens=") {
                tokens = Some(file);
            }
        }
        let (mut previous, mut published, mut warning) = (None, None, None);
        loop {
            match self.settle(tokens, &mut previous, &mut published) {
                Ok(true) => warning = None,
                Ok(false) => {}
                Err(Failure::First(output)) => {
                    eprint!("{output}");
                    return Ok(false);
                }
                Err(Failure::Retry(error)) => {
                    previous = None;
                    if warning.as_ref() != Some(&error) {
                        eprintln!("Waiting for a stable workspace: {error}");
                        warning = Some(error);
                    }
                }
            }
            thread::sleep(Duration::from_millis(150));
        }
    }

    /// Analyze once two observations match. Returns whether the published
    /// result is current. One worker runs at a time.
    fn settle(
        &self,
        tokens: Option<&str>,
        previous: &mut Option<[u8; 32]>,
        published: &mut Option<[u8; 32]>,
    ) -> std::result::Result<bool, Failure> {
        let (report, key) = self.snapshot(tokens)?;
        if *previous == Some(key) && *published != Some(key) {
            let result = self.analyze(&report, true, true)?;
            // Never publish a mixed generation.
            if self.snapshot(tokens)?.1 == key {
                if !result.status.success() {
                    let output = String::from_utf8_lossy(&result.stderr).into_owned();
                    return Err(match published {
                        None => Failure::First(output),
                        Some(_) => Failure::Retry(output.trim().into()),
                    });
                }
                print(&result.stdout)?;
                *published = Some(key);
            }
        }
        *previous = Some(key);
        Ok(*published == Some(key))
    }
}

enum Failure {
    /// The first analysis failed, so there is nothing to keep watching.
    First(String),
    Retry(String),
}

impl From<String> for Failure {
    fn from(error: String) -> Self {
        Self::Retry(error)
    }
}

fn names<'a>(package: &'a Json, key: &str) -> Vec<&'a str> {
    let files = package.find(key).and_then(|files| files.array().ok());
    let files = files.into_iter().flatten();
    files.filter_map(|file| file.text().ok()).collect()
}
