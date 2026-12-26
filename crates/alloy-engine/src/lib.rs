#![no_std]

//! Pure design token definitions shared by Alloy clients.

/// Ordered shade keys for a primitive color scale.
pub const PRIMITIVE_STEPS: [u16; 11] = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

extern crate alloc;
mod document;
mod json;
pub use document::*;
pub use json::{parse as parse_json, parse_config, Error, Node as JsonNode, Span};
pub mod css;
mod dtcg;
pub use dtcg::{Resolved, ResolvedExport, Resolver};
pub mod color;
pub mod graph;
pub use dtcg::compiler;
pub mod contrast;

/// Maximum absolute channel change per pixel in equally sized RGB images.
pub fn pixel_difference(before: &[u8], after: &[u8]) -> Option<alloc::vec::Vec<u8>> {
    if before.len() != after.len() || before.len() % 3 != 0 {
        return None;
    }
    Some(
        before
            .chunks_exact(3)
            .zip(after.chunks_exact(3))
            .map(|(a, b)| a.iter().zip(b).map(|(&x, &y)| x.abs_diff(y)).max().unwrap())
            .collect(),
    )
}
