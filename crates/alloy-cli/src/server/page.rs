//! The address of the project's own app, kept so that Studio can suggest it the
//! next time. Every launch has a new origin, so browser storage cannot hold it.
//! It is only a suggestion: opening a page always needs new consent.
use crate::source::index::{folder, replace};
use std::{fs, io, path::Path};

const LIMIT: u64 = 1024;

/// The page without its query and fragment, which can hold credentials. Stories
/// are left out, because their address means nothing without the query.
pub fn address(url: &str) -> Option<String> {
    let page = url.split(['?', '#']).next()?;
    let (host, path) = page.strip_prefix("http://")?.split_once('/')?;
    let (name, port) = match host.strip_prefix("[::1]") {
        Some("") => ("[::1]", None),
        Some(rest) => ("[::1]", Some(rest.strip_prefix(':')?)),
        None => match host.split_once(':') {
            Some((name, port)) => (name, Some(port)),
            None => (host, None),
        },
    };
    let safe = matches!(name, "localhost" | "127.0.0.1" | "[::1]")
        && port.is_none_or(|port| port.parse::<u16>().is_ok())
        && path.bytes().all(|b| b.is_ascii_graphic() && b != b'\\')
        && !path.ends_with("iframe.html")
        && page.len() as u64 <= LIMIT;
    safe.then(|| page.into())
}

pub fn read(root: &Path) -> Option<String> {
    let path = root.join(".cache/alloy/studio/page");
    let file = fs::symlink_metadata(&path).ok()?;
    if !file.is_file() || file.len() > LIMIT {
        return None;
    }
    let url = fs::read_to_string(path).ok()?;
    address(&url).filter(|page| *page == url)
}

pub fn write(root: &Path, page: &str) -> io::Result<()> {
    let folder = folder(root, Some("studio"))?;
    // Keep one person's address out of the project's version control.
    replace(&folder.join(".gitignore"), &["*\n"])?;
    replace(&folder.join("page"), &[page])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_local_pages_are_kept_and_without_credentials() {
        for (url, expected) in [
            ("http://localhost:5173/", Some("http://localhost:5173/")),
            ("http://[::1]:80/shop", Some("http://[::1]:80/shop")),
            ("http://127.0.0.1/a?token=1#b", Some("http://127.0.0.1/a")),
            ("http://localhost/#/reset?key=1", Some("http://localhost/")),
            ("http://localhost:6006/iframe.html?id=button", None),
            ("http://example.invalid/", None),
            ("http://localhost.example.invalid/", None),
            ("http://me:secret@localhost/", None),
            ("http://localhost:99999/", None),
            ("http://localhost/a b", None),
            ("https://localhost/", None),
        ] {
            assert_eq!(address(url).as_deref(), expected, "{url}");
        }
    }
}
