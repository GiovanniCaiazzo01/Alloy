//! The checked-out branch and revision, read from Git's files.
//! Running `git` could start hooks or a file monitor configured by the project.
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Checkout {
    pub branch: Option<String>,
    pub revision: Option<String>,
}

fn line(path: &Path) -> Option<String> {
    let metadata = fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > 4096 {
        return None;
    }
    Some(fs::read_to_string(path).ok()?.trim().to_string())
}

fn object(text: &str) -> Option<String> {
    let valid = matches!(text.len(), 40 | 64) && text.bytes().all(|b| b.is_ascii_hexdigit());
    valid.then(|| text.to_string())
}

/// Find the Git directory for a folder, which can be a package inside a repository.
fn directory(root: &Path) -> Option<PathBuf> {
    let folder = root
        .ancestors()
        .find(|folder| folder.join(".git").exists())?;
    let git = folder.join(".git");
    if git.is_dir() {
        return Some(git);
    }
    // Worktrees and submodules point to their data elsewhere.
    let target = line(&git)?;
    Some(folder.join(target.strip_prefix("gitdir:")?.trim()))
}

pub fn checkout(root: &Path) -> Checkout {
    let mut found = Checkout::default();
    let Some(git) = directory(root) else {
        return found;
    };
    let Some(head) = line(&git.join("HEAD")) else {
        return found;
    };
    let Some(name) = head.strip_prefix("ref: ") else {
        found.revision = object(&head);
        return found;
    };
    // Never follow a crafted reference out of the Git directory.
    if !name.starts_with("refs/") || name.split('/').any(|part| part.is_empty() || part == "..") {
        return found;
    }
    // Refs stored as a reftable leave this placeholder in HEAD.
    if name == "refs/heads/.invalid" {
        return found;
    }
    found.branch = Some(name.strip_prefix("refs/heads/").unwrap_or(name).into());
    let common = line(&git.join("commondir")).map_or(git.clone(), |path| git.join(path));
    found.revision = [&git, &common]
        .iter()
        .find_map(|base| object(&line(&base.join(name))?))
        .or_else(|| {
            let path = common.join("packed-refs");
            // Opening a pipe would block.
            if !fs::metadata(&path).ok()?.is_file() {
                return None;
            }
            let packed = fs::read_to_string(path).ok()?;
            packed.lines().find_map(|entry| {
                let (id, reference) = entry.split_once(' ')?;
                (reference == name).then(|| object(id))?
            })
        });
    found
}
