use std::{env, io, path::PathBuf, process::ExitCode};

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
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Cannot launch Studio: {error}");
            ExitCode::FAILURE
        }
    }
}

fn serve(root: PathBuf) -> io::Result<()> {
    #[cfg(feature = "studio")]
    let html: &[u8] = include_bytes!("../../../../portable/index.html");
    #[cfg(not(feature = "studio"))]
    let html: &[u8] = b"";
    if html.is_empty() {
        return Err(io::Error::other("run npm run build:studio to embed Studio"));
    }
    alloy_cli::serve(&root, html)
}
