//! Internal visual check adapter. Input is two concatenated RGB frames.
use std::io::{self, Read, Write};

fn main() -> io::Result<()> {
    let mut frames = Vec::new();
    io::stdin().read_to_end(&mut frames)?;
    let (before, after) = frames.split_at(frames.len() / 2);
    let heat = alloy_engine::pixel_difference(before, after).ok_or(io::ErrorKind::InvalidData)?;
    io::stdout().write_all(&heat)
}
