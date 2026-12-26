//! Static analysis of project source files.
mod classes;
pub mod graph;
pub mod lint;
mod modules;
mod positions;
pub mod registry;
mod rows;
mod sass;
pub mod styles;
mod template;
mod tokens;
mod tree;

use crate::discover::{discover, Detail};
use alloy_engine::{parse_json, JsonNode as Json};
use std::{path::Path, thread};

/// Discover a workspace and analyze its packages.
fn scan(
    root: &Path,
    work: impl FnOnce(&[&Json]) -> Result<String, String> + Send,
) -> Result<String, String> {
    analyze(&discover(root, Detail::Sources)?, work)
}

/// Analyze the packages in an inventory.
fn analyze(
    inventory: &str,
    work: impl FnOnce(&[&Json]) -> Result<String, String> + Send,
) -> Result<String, String> {
    let work = || {
        let inventory = parse_json(inventory, 0).map_err(|e| e.message.to_string())?;
        work(&modules::packages(&inventory))
    };
    thread::scope(|scope| {
        // Syntax trees of generated code can be deeply nested.
        let worker = thread::Builder::new().stack_size(256 << 20);
        let worker = worker
            .spawn_scoped(scope, work)
            .map_err(|e| e.to_string())?;
        worker.join().map_err(|_| "analysis stopped unexpectedly")?
    })
}
