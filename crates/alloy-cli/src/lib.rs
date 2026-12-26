mod mcp;
mod server;
use alloy_engine::PRIMITIVE_STEPS;
pub use server::serve;
use std::{
    env,
    process::{Command, ExitCode},
};

// Candidate builds resolve their private runtimes beside the installed executable.
fn runtime() -> Option<std::path::PathBuf> {
    option_env!("ALLOY_BUNDLE")?;
    Some(
        env::current_exe()
            .expect("locate Alloy")
            .with_file_name("runtime"),
    )
}

// Write text as a JSON string.
fn quote(text: &str) -> String {
    use std::fmt::Write;
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            '\0'..='\x1f' => write!(out, "\\u{:04x}", c as u32).unwrap(),
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

fn script(name: &str) -> std::path::PathBuf {
    runtime()
        .unwrap_or_else(|| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src"))
        .join(name)
}

fn inspector_path() -> std::path::PathBuf {
    match runtime() {
        Some(dir) => dir.join("inspect.mjs"),
        None => script("inspect.ts"),
    }
}

fn bundled_command(dir: &std::path::Path, executable: &str) -> Command {
    let mut command = Command::new(dir.join(executable));
    #[cfg(target_os = "linux")]
    command.env("LD_LIBRARY_PATH", dir.join("lib"));
    command
}

const NODE: &str = if cfg!(windows) {
    "node.exe"
} else {
    "bin/node"
};

fn node_command() -> Command {
    match runtime() {
        Some(dir) => bundled_command(&dir, NODE),
        None => Command::new("node"),
    }
}

fn python_command() -> Command {
    let Some(dir) = runtime() else {
        let mut command = Command::new(if cfg!(windows) { "python" } else { "python3" });
        command.env_remove("ALLOY_NODE");
        return command;
    };
    let mut command = bundled_command(
        &dir,
        if cfg!(windows) {
            "python.exe"
        } else {
            "bin/python3"
        },
    );
    command.env("ALLOY_NODE", dir.join(NODE));
    command
}

pub fn run() -> ExitCode {
    let mut args = env::args_os().skip(1);
    match args.next() {
        Some(command) if command == "--version" && args.len() == 0 => {
            println!("alloy-studio {}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        Some(command) if command == "lsp" && args.len() == 0 => {
            let Ok(exe) = env::current_exe() else {
                return ExitCode::FAILURE;
            };
            let mut server = node_command();
            server.arg(script("lsp.mjs")).arg(exe);
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                eprintln!("Cannot start language server: {}", server.exec());
            }
            #[cfg(not(unix))]
            if server.status().is_ok_and(|status| status.success()) {
                return ExitCode::SUCCESS;
            }
            return ExitCode::FAILURE;
        }
        Some(command) if command == "mcp" => {
            let mut server = node_command();
            server
                .args([
                    "--input-type=module",
                    "-e",
                    include_str!("mcp/transport.mjs"),
                    "--",
                ])
                .arg(env::current_exe().expect("MCP executable"))
                .arg(script("verify.mjs"))
                .args(args);
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                eprintln!("Cannot start MCP server: {}", server.exec());
            }
            #[cfg(not(unix))]
            if server.status().is_ok_and(|status| status.success()) {
                return ExitCode::SUCCESS;
            }
            return ExitCode::FAILURE;
        }
        Some(command) if command == "__mcp" && args.len() == 1 => {
            return match mcp::respond(args.next().unwrap().into()) {
                Ok(()) => ExitCode::SUCCESS,
                Err(error) => {
                    eprintln!("alloy mcp: {error}");
                    ExitCode::FAILURE
                }
            };
        }
        Some(command) if command == "__tokens" => {
            return match token_records(env::args().skip(2).collect()) {
                Ok(()) => ExitCode::SUCCESS,
                Err(error) => {
                    eprintln!("{error}");
                    ExitCode::FAILURE
                }
            };
        }
        Some(command) if command == "__colors" && args.len() == 0 => return color_records(),
        Some(command) if command == "__styles" && args.len() == 0 => return css_records(true),
        Some(command) if command == "__css" && args.len() == 0 => return css_records(false),
        Some(command)
            if command == "analyze"
                || command == "lint"
                || command == "conventions"
                || ((command == "discover" || command == "styles") && args.len() <= 1) =>
        {
            let mut args = args.peekable();
            let root = match args.peek() {
                Some(path)
                    if (command == "discover" || command == "styles")
                        || !path.to_string_lossy().starts_with('-') =>
                {
                    args.next().unwrap()
                }
                _ => ".".into(),
            };
            // Isolated mode excludes the scanned directory, user site and PYTHONPATH.
            let mut scan = python_command();
            scan.args(["-I", "-BS", "-X", "utf8", "-c", include_str!("discover.py")])
                .arg(root);
            if command == "styles" {
                scan.arg(script("styles.mjs"));
            } else if command == "analyze" || command == "lint" || command == "conventions" {
                let Ok(exe) = env::current_exe() else {
                    eprintln!("Cannot locate the CSS indexer");
                    return ExitCode::FAILURE;
                };
                scan.arg(script("analyze.mjs"))
                    .arg(exe)
                    .arg(&command)
                    .args(args);
            }
            // Let the watcher receive termination signals directly.
            #[cfg(unix)]
            if command == "analyze" && scan.get_args().skip(8).any(|arg| arg == "--watch") {
                use std::os::unix::process::CommandExt;
                eprintln!("Cannot start watcher: {}", scan.exec());
                return ExitCode::FAILURE;
            }
            return match scan.status() {
                Ok(status) if status.success() => ExitCode::SUCCESS,
                Ok(_) => ExitCode::FAILURE,
                Err(error) => {
                    eprintln!("Discovery requires Python 3.11 or newer ({error})");
                    ExitCode::FAILURE
                }
            };
        }
        Some(command) if command == "diff" => {
            let result = env::current_exe().and_then(|exe| {
                node_command()
                    .arg(script("diff.mjs"))
                    .arg(exe)
                    .args(args)
                    .status()
            });
            return match result {
                Ok(status) if status.success() => ExitCode::SUCCESS,
                Ok(_) => ExitCode::FAILURE,
                Err(error) => {
                    eprintln!("Cannot run token diff with Node.js: {error}");
                    ExitCode::FAILURE
                }
            };
        }
        Some(command) if command == "build" => {
            return match build(args.collect()) {
                Ok(()) => ExitCode::SUCCESS,
                Err(e) => {
                    eprintln!("alloy build: {e}");
                    ExitCode::FAILURE
                }
            }
        }
        None => (),
        Some(flag) if (flag == "-h" || flag == "--help") && args.next().is_none() => (),
        _ => {
            eprintln!("Unexpected arguments. Try 'alloy --help'.");
            return ExitCode::FAILURE;
        }
    }

    println!(
        "Alloy design tokens ({}-step color scales)\n\nUsage: alloy [OPTIONS]\n       alloy diff BEFORE AFTER [--graph FILE]  Report API and visual changes, version bump, changelog and dry-run migration as JSON\n       alloy build FILE|- [--from INPUT] [--format OUTPUT]  Write tokens to stdout\n       alloy-studio [studio [DIRECTORY]]  Launch local Studio\n       alloy-studio analyze [DIRECTORY] [--json] [--suggest] [--name QUERY] [--usage QUERY]\n       alloy-studio analyze [DIRECTORY] (--graph | --forward ID | --reverse ID) [--incremental | --watch]\n       alloy-studio lsp  Serve CSS tokens over stdio\n       alloy-studio mcp [DIRECTORY]  Serve read-only design tools over stdio without a provider key\n       alloy-studio mcp --http PORT  Serve loopback Streamable HTTP (requires ALLOY_MCP_ACCESS)\n       alloy-studio conventions [DIRECTORY] --target agents|claude|cursor|copilot [--apply HASH]  Preview or apply design instructions\n       alloy-studio lint [DIRECTORY] [--config FILE] [--init-baseline FILE | --baseline FILE]\n       alloy discover [DIRECTORY]  Print static workspace metadata as JSON\n       alloy styles [DIRECTORY]    Map JSX and Vue style expressions as JSON\n\nMCP uses stdio by default. Set ALLOY_MCP_VERIFY to enable fixture checks. Pass --http PORT to enable HTTP.\n\nBuild formats:\n  INPUT   json, js, ts, style-dictionary (JS and TS inferred by extension, otherwise json)\n  OUTPUT  css (default), tailwind, tailwind-v3, json, js, ts, style-dictionary, scss\n\nOptions:\n      --version  Print version\n  -h, --help  Print help",
        PRIMITIVE_STEPS.len()
    );
    ExitCode::SUCCESS
}

// Private pipe to the registry. Only CSS text crosses stdin, never file paths.
// Each row carries the byte range and a single whitespace-normalized selector.
fn css_records(styles: bool) -> ExitCode {
    let Ok(css) = std::io::read_to_string(std::io::stdin()) else {
        return ExitCode::FAILURE;
    };
    let mut index = alloy_engine::css::Index::default();
    index.add("input.css", &css);
    for error in index.diagnostics {
        println!(
            "error\t{}\t{}\t{}",
            error.span.start, error.span.end, error.message
        );
    }
    // Names, selectors and values borrow slices of the indexed CSS buffer.
    let offset = |slice: &str| slice.as_ptr() as usize - css.as_ptr() as usize;
    for declaration in index.declarations {
        if styles {
            let context = declaration
                .context
                .join(" ")
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            let block = declaration.context.last().map_or(0, |rule| offset(rule));
            let start = offset(declaration.value);
            println!(
                "style\t{}\t{}\t{}\t{}\t{block}\t{start}\t{}",
                declaration.span.start,
                declaration.span.end,
                declaration.name,
                context,
                start + declaration.value.len()
            );
        }
        if declaration.name.starts_with("--") {
            println!(
                "def\t{}\t{}\t{}\t{}",
                declaration.span.start,
                declaration.span.end,
                declaration.name,
                declaration
                    .context
                    .join(" ")
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
            );
        }
    }
    for reference in index.references {
        let selector = reference
            .context
            .iter()
            .rev()
            .find(|context| !context.starts_with('@'))
            .copied()
            .unwrap_or_default()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        println!(
            "ref\t{}\t{}\t{}\t{}\t{}\t{}",
            reference.span.start,
            reference.span.end,
            reference.name,
            selector,
            reference.fallback.is_some(),
            offset(reference.name)
        );
    }
    ExitCode::SUCCESS
}

// Return offsets into the original input so the graph can retain source
// evidence even for unresolved references and cyclic definitions.
fn token_records(args: Vec<String>) -> Result<(), String> {
    let source = std::io::read_to_string(std::io::stdin()).map_err(|e| e.to_string())?;
    let resolver = if args.first().is_some_and(|s| s == "manifest") {
        alloy_engine::Resolver::parse(&source)?
    } else {
        alloy_engine::Resolver::from_tokens(&source)?
    };
    let context = args
        .iter()
        .skip(1)
        .map(|s| s.split_once('=').ok_or("expected axis=choice"))
        .collect::<Result<Vec<_>, _>>()?;
    if args.first().is_some_and(|s| s == "snapshot") {
        for (path, (span, value)) in resolver.snapshot(&context)? {
            if path.is_empty() || path.contains(['\n', '\r', '\t']) {
                return Err("expected a named token without control characters".into());
            }
            println!(
                "{}\t{}\t{}\t{}\t{}",
                span.start, span.end, path, value.token_type, value.json
            );
        }
        return Ok(());
    }
    for (path, span) in resolver.selected_values(&context)? {
        if path.contains(['\n', '\r', '\t']) {
            return Err("unsupported control character in token path".into());
        }
        println!("{}\t{}\t{}", span.start, span.end, path);
    }
    Ok(())
}

fn build(args: Vec<std::ffi::OsString>) -> Result<(), String> {
    use alloy_engine::compiler::{compile, Format};
    use std::io::{self, Write};
    let (file, options) = args.split_first().ok_or("expected build FILE|-")?;
    let mut from = None;
    let mut target = None;
    for pair in options.chunks(2) {
        match pair {
            [flag, value] if flag == "--from" && from.is_none() => {
                from = Some(value.to_str().ok_or("invalid input format")?)
            }
            [flag, value] if flag == "--format" && target.is_none() => {
                target = Some(value.to_str().ok_or("invalid format")?)
            }
            _ => return Err("expected --from INPUT and/or --format OUTPUT".into()),
        }
    }
    let from = from.unwrap_or_else(|| {
        match std::path::Path::new(file)
            .extension()
            .and_then(|e| e.to_str())
        {
            Some("js" | "mjs") => "js",
            Some("ts" | "mts") => "ts",
            _ => "json",
        }
    });
    let target = target.unwrap_or("css");
    let format = match target {
        "css" => Format::Css,
        "scss" => Format::Scss,
        "tailwind" => Format::Tailwind,
        "tailwind-v3" => Format::TailwindV3,
        "json" | "js" | "ts" | "style-dictionary" => Format::Json,
        _ => return Err("unknown output format".into()),
    };
    let input = if file == "-" {
        io::read_to_string(io::stdin())
    } else {
        std::fs::read_to_string(file)
    }
    .map_err(|e| format!("{file:?}: {e}"))?;
    let input = match from {
        "json" => input,
        "js" | "ts" | "style-dictionary" => adapt(from, &input)?,
        _ => return Err("unknown input format".into()),
    };
    let output = compile(&input, format).map_err(|e| {
        // Adapters compile generated JSON, so its positions are not positions in the file.
        let origin = if from == "json" { "" } else { " as JSON" };
        format!("{file:?}{origin}: {e}")
    })?;
    for warning in output.warnings {
        eprintln!("warning: {warning}");
    }
    let content = match target {
        "style-dictionary" => adapt("to-dictionary", &output.content)?,
        "js" => adapt("to-js", &output.content)?,
        "ts" => adapt("to-ts", &output.content)?,
        _ => output.content,
    };
    io::stdout()
        .write_all(content.as_bytes())
        .map_err(|e| e.to_string())
}

fn adapt(mode: &str, input: &str) -> Result<String, String> {
    use std::{io::Write, process::Stdio};
    let mut child = node_command()
        .arg(script("interchange.mjs"))
        .arg(mode)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot start data adapter: {e}"))?;
    let written = child.stdin.take().unwrap().write_all(input.as_bytes());
    let result = child.wait_with_output().map_err(|e| e.to_string())?;
    if !result.status.success() {
        return Err("token conversion failed".into());
    }
    written.map_err(|e| e.to_string())?;
    String::from_utf8(result.stdout).map_err(|e| e.to_string())
}

// One normalized CSS color per line. Preserve alpha and avoid quantizing to hex.
fn color_records() -> ExitCode {
    use alloy_engine::color::{Color, Space};
    let Ok(input) = std::io::read_to_string(std::io::stdin()) else {
        return ExitCode::FAILURE;
    };
    for line in input.lines() {
        let color = match line.split_once(' ') {
            None => Color::hex(line),
            Some((model, args)) => {
                let space = match model {
                    "rgb" => Space::Rgb,
                    "hsl" => Space::Hsl,
                    "oklab" => Space::Oklab,
                    _ => return ExitCode::FAILURE,
                };
                let Ok(values) = args
                    .split_whitespace()
                    .map(str::parse::<f64>)
                    .collect::<Result<Vec<_>, _>>()
                else {
                    return ExitCode::FAILURE;
                };
                let [a, b, c, alpha] = values[..] else {
                    return ExitCode::FAILURE;
                };
                Color::new(space, [a, b, c], alpha)
            }
        };
        let Some(color) = color else {
            return ExitCode::FAILURE;
        };
        let [l, a, b] = color.convert(Space::Oklab).coordinates();
        println!("{l:.9} {a:.9} {b:.9} {}", color.alpha());
    }
    ExitCode::SUCCESS
}
