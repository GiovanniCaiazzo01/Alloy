//! The last graph of a workspace, kept on disk so that an unchanged project
//! needs no analysis. Records are disposable: anything unexpected in one is
//! ignored and replaced.
use crate::server::hash::{hex, random, sha256};
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
};

/// Everything besides the workspace that decides a result, as text.
fn engine() -> io::Result<String> {
    // A rebuilt executable can analyze the same files differently.
    let file = fs::metadata(std::env::current_exe()?)?;
    let built = file.modified()?.duration_since(std::time::UNIX_EPOCH);
    Ok(format!(
        "{} {} {}",
        env!("CARGO_PKG_VERSION"),
        file.len(),
        built.unwrap_or_default().as_nanos()
    ))
}

/// Prepare a private folder in `.cache/alloy` in the workspace, or that folder
/// itself. Links could lead outside it.
pub fn folder(root: &Path, inside: Option<&str>) -> io::Result<PathBuf> {
    let mut path = root.to_path_buf();
    for part in [".cache", "alloy"].into_iter().chain(inside) {
        path.push(part);
        let mut folder = fs::DirBuilder::new();
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut folder, 0o700);
        match folder.create(&path) {
            Err(error) if error.kind() != io::ErrorKind::AlreadyExists => return Err(error),
            _ => {}
        }
        if !fs::symlink_metadata(&path)?.is_dir() {
            return Err(io::Error::other("expected a local cache directory"));
        }
    }
    Ok(path)
}

/// Replace a private file in one step, so that an interrupted write or another
/// process can never leave half of one.
pub fn replace(path: &Path, parts: &[&str]) -> io::Result<()> {
    let temporary = path.with_extension(random(8)?);
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let written = options.open(&temporary).and_then(|mut file| {
        for part in parts {
            file.write_all(part.as_bytes())?;
        }
        drop(file);
        fs::rename(&temporary, path)
    });
    if written.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    written
}

pub struct Index {
    path: PathBuf,
    engine: String,
}

impl Index {
    pub fn open(root: &Path) -> io::Result<Self> {
        Ok(Self {
            path: folder(root, None)?.join("graph"),
            engine: engine()?,
        })
    }

    /// The first line of the record that belongs to these inputs and this data.
    fn header(&self, inputs: &[u8; 32], data: &str) -> String {
        let text = format!("{}\n{}\n{data}", self.engine, hex(inputs));
        format!("alloy graph 1 {}", hex(&sha256(text.as_bytes())))
    }

    /// The stored graph, if it was made from the same inputs.
    pub fn read(&self, inputs: &[u8; 32]) -> Option<String> {
        if !fs::symlink_metadata(&self.path).ok()?.is_file() {
            return None;
        }
        let record = fs::read_to_string(&self.path).ok()?;
        let (header, data) = record.split_once('\n')?;
        (header == self.header(inputs, data)).then(|| data.into())
    }

    pub fn write(&self, inputs: &[u8; 32], data: &str) -> io::Result<()> {
        replace(&self.path, &[&self.header(inputs, data), "\n", data])
    }
}
