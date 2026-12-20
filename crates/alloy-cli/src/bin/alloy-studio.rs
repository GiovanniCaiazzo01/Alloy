use std::{
    env,
    io::{self, Write},
    path::PathBuf,
    process::{ExitCode, Stdio},
};

fn main() -> ExitCode {
    let mut args = env::args_os().skip(1);
    let root = match args.next() {
        None => PathBuf::from("."),
        Some(cmd) if cmd == "studio" && args.len() <= 1 => {
            args.next().map(PathBuf::from).unwrap_or_else(|| ".".into())
        }
        _ => return alloy_cli::run(),
    };
    match serve(root) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(error) => {
            eprintln!("Cannot launch Studio: {error}");
            ExitCode::FAILURE
        }
    }
}

fn serve(root: PathBuf) -> io::Result<bool> {
    #[cfg(feature = "studio")]
    let html: &[u8] = include_bytes!("../../../../portable/index.html");
    #[cfg(not(feature = "studio"))]
    let html: &[u8] = b"";
    if html.is_empty() {
        return Err(io::Error::other("run npm run build:studio to embed Studio"));
    }
    let root = root.canonicalize()?;
    if !root.is_dir() {
        return Err(io::Error::other("expected a workspace directory"));
    }
    let mut server = alloy_cli::node_command()
        .args([
            "--input-type=module-typescript",
            "-e",
            include_str!("../studio.ts"),
            "--",
        ])
        .arg(env::current_exe()?)
        .arg(root)
        .arg(html.len().to_string())
        .arg(alloy_cli::inspector_path())
        .stdin(Stdio::piped())
        .spawn()?;
    // Keep the pipe open so the server also shuts down if the launcher exits.
    let mut pipe = server.stdin.take().unwrap();
    pipe.write_all(html)?;
    Ok(server.wait()?.success())
}
