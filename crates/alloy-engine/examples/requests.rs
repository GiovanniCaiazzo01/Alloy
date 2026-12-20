//! Run the same library requests as the WASM adapter, one JSON request per line.
use std::io;

fn main() -> io::Result<()> {
    for line in io::stdin().lines() {
        println!("{}", alloy_engine::compiler::request(&line?));
    }
    Ok(())
}
