//! Commands that discover a workspace and pass the inventory to an analyzer.
use crate::{
    discover::{discover, pretty, reprint, Detail},
    node_command, script,
    server::hash::sha256,
    source::{
        deep,
        graph::{self, build, Graph},
        index::Index,
        lint::{self, lint},
        modules::Parsed,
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
    let has = |flag: &str| text.iter().any(|arg| arg == flag);
    let (watching, incremental) = (has("--watch"), has("--incremental"));
    let mut query = None;
    if command == "analyze" {
        if let Some(query) = Query::parse(&text) {
            return finish(registry(&root, &query).and_then(|report| {
                print(report.as_bytes())?;
                Ok(true)
            }));
        }
        let mut text = text.clone();
        text.retain(|arg| arg != "--watch" && arg != "--incremental");
        query = graph::Query::parse(&text);
        if (watching || incremental) && query.is_none() {
            return finish(Err("--watch and --incremental need one graph query".into()));
        }
    }
    let studio = env::var_os("ALLOY_STUDIO_SCAN").is_some_and(|value| value == "1");
    let stable = studio || has("--snapshot");
    let Ok(exe) = env::current_exe() else {
        eprintln!("Cannot locate the CSS indexer");
        return ExitCode::FAILURE;
    };
    let scan = Scan {
        root,
        script: script("analyze.mjs"),
        args: [exe.into(), command.clone()]
            .into_iter()
            .chain(args)
            .collect(),
    };
    let Some(query) = query else {
        return finish(if stable {
            scan.stable(false, |report| {
                let output = scan.analyze(report, true)?;
                Ok((output.status.success(), output.stdout))
            })
        } else {
            let output = scan
                .report()
                .and_then(|report| scan.analyze(&report, false));
            output.map(|output| output.status.success())
        });
    };
    finish(if watching {
        // Parsed files stay on the thread that reads them.
        deep(|| scan.watch(&query))
    } else if incremental {
        scan.incremental(&query)
    } else if stable {
        scan.stable(studio, |report| {
            let graph = scan.graph(report, &query, studio)?;
            Ok((true, pretty_line(&graph.report(&query))?))
        })
    } else {
        scan.report().and_then(|report| {
            let graph = scan.graph(&report, &query, false)?;
            print(&pretty_line(&graph.report(&query))?)?;
            Ok(true)
        })
    })
}

fn pretty_line(json: &str) -> Result<Vec<u8>> {
    Ok((reprint(json)? + "\n").into_bytes())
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

    /// Run the analyzer that still needs Node.js.
    fn analyze(&self, report: &str, capture: bool) -> Result<Output> {
        let failed = |error: io::Error| format!("cannot run the analyzer with Node.js: {error}");
        let mut child = node_command()
            .arg(&self.script)
            .arg(&self.root)
            .args(&self.args)
            .stdin(Stdio::piped())
            .stdout(if capture {
                Stdio::piped()
            } else {
                Stdio::inherit()
            })
            .spawn()
            .map_err(failed)?;
        let mut input = child.stdin.take().unwrap();
        thread::scope(|scope| {
            // The analyzer may stop before it reads everything.
            scope.spawn(move || input.write_all(report.as_bytes()));
            child.wait_with_output().map_err(failed)
        })
    }

    /// Progress for Studio goes to stderr.
    fn graph(&self, report: &str, query: &graph::Query, studio: bool) -> Result<Graph> {
        let inventory = parse_json(report, 0).map_err(|e| e.message.to_string())?;
        let show = |found: &str| eprintln!("studio:linking {found}");
        let show: Option<&(dyn Fn(&str) + Sync)> = if studio { Some(&show) } else { None };
        let graph = deep(|| build(&self.root, &inventory, query, show, None))?;
        // Tests interrupt a scan here, or save files before it finishes.
        #[cfg(debug_assertions)]
        if let Some(hold) = env::var_os("ALLOY_TEST_HOLD").filter(|_| studio) {
            thread::sleep(Duration::from_millis(100));
            while std::path::Path::new(&hold).exists() {
                thread::sleep(Duration::from_millis(20));
            }
        }
        Ok(graph)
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
    fn stable(
        &self,
        studio: bool,
        result: impl Fn(&str) -> Result<(bool, Vec<u8>)>,
    ) -> Result<bool> {
        for _ in 0..2 {
            let (report, key) = self.snapshot(None)?;
            // Hold back the result, but not the progress.
            let (success, output) = result(&report)?;
            if self.snapshot(None)?.1 == key {
                print(&output)?;
                return Ok(success);
            }
        }
        if studio {
            eprintln!("studio:unstable");
        }
        Err(CHANGED.into())
    }

    /// Analyze only when something changed since the last scan.
    fn incremental(&self, query: &graph::Query) -> Result<bool> {
        let index = Index::open(&self.root).map_err(|error| format!(".cache/alloy: {error}"))?;
        for _ in 0..2 {
            let (report, key) = self.snapshot(query.tokens.as_deref())?;
            let inputs = sha256(&[&key, query.theme().as_bytes()].concat());
            let known = index.read(&inputs).and_then(|graph| Graph::parse(&graph));
            let graph = match known {
                Some(graph) => graph,
                None => {
                    let graph = self.graph(&report, query, false)?;
                    if self.snapshot(query.tokens.as_deref())?.1 != key {
                        continue;
                    }
                    let written = index.write(&inputs, &graph.json());
                    written.map_err(|error| format!(".cache/alloy: {error}"))?;
                    graph
                }
            };
            print(&pretty_line(&graph.report(query))?)?;
            return Ok(true);
        }
        Err(CHANGED.into())
    }

    /// Poll the inventory, so that replacements, directory moves and changes to
    /// ignore rules all follow the same path as a clean scan.
    fn watch(&self, query: &graph::Query) -> Result<bool> {
        if !fs::symlink_metadata(&self.root).is_ok_and(|m| m.is_dir()) {
            return Err("expected a workspace directory, not a symlink".into());
        }
        let mut watch = Watch::default();
        let mut warning = None;
        loop {
            match self.settle(query, &mut watch) {
                Ok(true) => warning = None,
                Ok(false) => {}
                // The options cannot work, so there is nothing to wait for.
                Err(Failure::Analysis(error)) if watch.published.is_none() => return Err(error),
                Err(Failure::Analysis(error) | Failure::Workspace(error)) => {
                    watch.previous = None;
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
    /// result is current.
    fn settle(
        &self,
        query: &graph::Query,
        watch: &mut Watch,
    ) -> std::result::Result<bool, Failure> {
        let tokens = query.tokens.as_deref();
        let (report, key) = self.snapshot(tokens).map_err(Failure::Workspace)?;
        let current = |watch: &Watch| watch.published.as_ref().is_some_and(|(k, _)| *k == key);
        if watch.previous == Some(key) && !current(watch) {
            let inventory = parse_json(&report, 0);
            let inventory = inventory.map_err(|e| Failure::Workspace(e.message.into()))?;
            let parsed = Some(&mut watch.parsed);
            let graph = build(&self.root, &inventory, query, None, parsed);
            // Never publish a mixed generation, nor an error caused by one.
            if self.snapshot(tokens).map_err(Failure::Workspace)?.1 == key {
                let graph = graph.map_err(Failure::Analysis)?;
                let mut line = graph.report(query);
                if let Some((_, before)) = &watch.published {
                    line.pop();
                    line += &format!(r#","changed":{}}}"#, graph.changes(before));
                }
                print((line + "\n").as_bytes()).map_err(Failure::Workspace)?;
                watch.published = Some((key, graph));
            }
        }
        watch.previous = Some(key);
        Ok(current(watch))
    }
}

const CHANGED: &str = "workspace changed during analysis";

/// What a watcher remembers between observations.
#[derive(Default)]
struct Watch {
    previous: Option<[u8; 32]>,
    published: Option<([u8; 32], Graph)>,
    parsed: Parsed,
}

enum Failure {
    /// The files are being changed or cannot be read.
    Workspace(String),
    Analysis(String),
}

fn names<'a>(package: &'a Json, key: &str) -> Vec<&'a str> {
    let files = package.find(key).and_then(|files| files.array().ok());
    let files = files.into_iter().flatten();
    files.filter_map(|file| file.text().ok()).collect()
}
