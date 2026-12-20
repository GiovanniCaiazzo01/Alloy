//! Read a compact alloy/1 document and optional patches, one JSON value per line.
use alloy_engine::Document;
use std::io;

fn main() {
    let mut lines = io::stdin().lines();
    let mut doc = Document::parse(&lines.next().unwrap().unwrap()).unwrap();
    for line in lines {
        doc = doc.merge(&line.unwrap()).unwrap();
    }
    println!("{}", doc.export());
}
