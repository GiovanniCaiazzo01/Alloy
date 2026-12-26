//! Static analysis of project source files.
mod classes;
pub mod graph;
pub mod index;
pub mod lint;
pub mod modules;
pub mod positions;
pub mod registry;
mod rows;
mod sass;
pub mod styles;
mod template;
pub mod tokens;
mod tree;

use crate::discover::{discover, Detail};
use alloy_engine::{parse_json, JsonNode as Json};
use std::{path::Path, thread};

/// Discover a workspace and analyze its packages.
fn scan(
    root: &Path,
    work: impl FnOnce(&[&Json]) -> Result<String, String> + Send,
) -> Result<String, String> {
    let inventory = discover(root, Detail::Sources)?;
    deep(|| {
        let inventory = parse_json(&inventory, 0).map_err(|e| e.message.to_string())?;
        work(&modules::packages(&inventory))
    })
}

/// Run work that follows syntax trees.
pub fn deep<T: Send>(work: impl FnOnce() -> Result<T, String> + Send) -> Result<T, String> {
    thread::scope(|scope| {
        // Syntax trees of generated code can be deeply nested.
        let worker = thread::Builder::new().stack_size(256 << 20);
        let worker = worker
            .spawn_scoped(scope, work)
            .map_err(|e| e.to_string())?;
        worker.join().map_err(|_| "analysis stopped unexpectedly")?
    })
}
