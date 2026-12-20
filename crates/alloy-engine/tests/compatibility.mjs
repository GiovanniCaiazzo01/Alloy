import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { studioDefines } from "../../../scripts/studio-engine.ts";
import { buildSync } from "esbuild";

// Use the live studio model as the oracle, including its import helpers.
const bundle = buildSync({
  stdin: {
    contents: 'export { PRESETS } from "./src/constants"; export { parse } from "./src/model";',
    resolveDir: process.cwd(),
  },
  define: studioDefines(),
  bundle: true,
  format: "esm",
  write: false,
});
const { PRESETS, parse } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);

function compare(theme, patch) {
  const document = { format: "alloy/1", theme, extension: { revision: 3 } };
  const lines = [JSON.stringify(document)];
  let expected = parse(lines[0], theme, false);
  if (patch) {
    lines.push(JSON.stringify(patch));
    expected = parse(lines[1], expected, true);
  }
  const output = execFileSync("cargo", ["run", "--quiet", "--frozen", "-p", "alloy-engine", "--example", "roundtrip"], {
    input: lines.join("\n"),
    encoding: "utf8",
  });
  assert.deepEqual(JSON.parse(output), { ...document, theme: expected });
  assert.deepEqual(parse(output, theme, false), expected);
}

assert.ok(PRESETS.length);
for (const theme of PRESETS) compare(theme);
const base = PRESETS[0];
compare({
  ...base,
  primitives: { ink: { 0: "#aBc", 725: "#12345678" } },
  semantics: [
    { type: "color", name: "link", value: "ink.725", note: "keep" },
    { type: "color", name: "literal", value: "#FFF" },
  ],
});
compare(base, { primitives: { primary: { 500: "#111111" } } });
compare(base, {
  name: "Ignored",
  fontFamily: "Inter",
  primitives: { brandBlue: { 35: "#aBc" } },
  semantics: [
    { name: base.semantics[0].name, type: "color", value: "#fff" },
    { name: "link", type: "color", value: "{colors.brandBlue.35}" },
  ],
  typography: { smallLabel: { size: "1rem", lineHeight: "1.2", letterSpacing: "0", weight: 500 } },
  breakpoints: { wide_screen: "80em" },
});
compare(base, { semantics: [{ name: "accent", value: "primary.500" }] });
compare(base, { typography: { caption: { size: "12px" } } });
console.log(`Matched ${PRESETS.length} presets, a custom scale and four partial merges`);
