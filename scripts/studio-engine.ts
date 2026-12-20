import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Inline identical bytes in Studio, the single-file build and parity fixtures.
export function studioDefines() {
  execFileSync("cargo", [
    "rustc", "--frozen", "--release", "-p", "alloy-wasm", "--lib",
    "--crate-type", "cdylib", "--target", "wasm32-unknown-unknown",
  ]);
  const bytes = readFileSync("target/wasm32-unknown-unknown/release/alloy_wasm.wasm");
  return { __ALLOY_WASM__: JSON.stringify(bytes.toString("base64")) };
}
