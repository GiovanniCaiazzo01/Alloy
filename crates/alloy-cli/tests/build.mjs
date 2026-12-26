import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { studioDefines } from "../../../scripts/studio-engine.ts";
import { buildSync } from "esbuild";
import { chromium } from "@playwright/test";
import { compile } from "tailwindcss";

const bundle = buildSync({
  stdin: {
    contents: 'export { PRESETS } from "./src/constants"; export { generateExport } from "./src/utils/export";',
    resolveDir: process.cwd(),
  },
  define: studioDefines(),
  bundle: true,
  format: "esm",
  write: false,
});
const { PRESETS, generateExport } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const messages = execFileSync("cargo", ["build", "--locked", "--bin", "alloy", "--message-format=json"], {encoding:"utf8"});
const binary = messages.trim().split("\n").map(line => JSON.parse(line)).find(m => m.executable && m.target.name === "alloy").executable;
function build(format, input, path = "-") {
  const run = () => execFileSync(binary, ["build", path, "--format", format], {input});
  const result = run();
  assert.deepEqual(run(), result);
  return result.toString();
}
assert.ok(PRESETS.length);
for (const theme of PRESETS) {
  const input = JSON.stringify({format:"alloy/1", theme});
  assert.equal(build("tailwind", input), generateExport(theme) + "\n");
  assert.deepEqual(JSON.parse(build("json",input)), JSON.parse(input));
  assert.match(build("css",input), /^:root \{/);
}
const fixture = "crates/alloy-cli/tests/fixtures/composites.json";
for (const format of ["css", "tailwind"]) {
  // JSON keeps enough to produce the same stylesheet again.
  assert.equal(build(format, build("json", undefined, fixture)), build(format, undefined, fixture));
}
console.log("Matched Studio output and repeated all three builds for", PRESETS.length, "presets");

const many = Object.fromEntries(Array.from({length: 1000}, (_, i) =>
  ["workspace-navigation-item-" + i, {$value: {value:i, unit:"px"}}]
));
const spacing = build("css", JSON.stringify({spacing: {$type:"dimension", ...many}}));
assert.equal(spacing.match(/--spacing-workspace-navigation-item-/g).length, 1000);

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("**/*", route => route.abort());
  const preset = JSON.stringify({format:"alloy/1", theme:PRESETS[0]});
  for (const format of ["css","tailwind"]) {
    for (const worst of [false,true]) {
      const role = worst ? "red" : "background-neutral-primary";
      const utility = worst ? "type-label" : "type-body";
      let css = worst ? build(format, undefined, fixture) : build(format,preset);
      if (worst) {
        css += "\ndiv { border: var(--border-rule); box-shadow: var(--shadow-lift); background-image: var(--background-image-wash); }";
      }
      if (format === "tailwind") {
        // Use the installed compiler without loading remote fonts or the default theme.
        const tw = await compile(css.replace(/^@import .*$/gm,"") + "\n@tailwind utilities;");
        css = tw.build([utility, "text-"+role]);
      } else {
        css += ".text-"+role+" {color: var(--color-"+role+")}";
      }
      await page.setContent('<div class="'+utility+' text-'+role+'">日本語</div>');
      await page.addStyleTag({content:css});
      const style = await page.locator("div").evaluate(node => {
        const {color,fontSize,fontWeight,lineHeight,letterSpacing,fontFamily} = getComputedStyle(node);
        return [color,fontSize,fontWeight,lineHeight,letterSpacing,fontFamily];
      });
      assert.deepEqual(style,worst
        ? ["color(srgb 1 0 0)","18px","500","27px","normal",'"Noto Sans 日本語", sans-serif']
        : ["rgb(244, 244, 242)","16px","400","22.08px","normal","Manrope, sans-serif"]);
      console.log(format, utility, ...style);
      if (worst) {
        const updated = await page.locator("div").evaluate(node => {
          document.documentElement.style.setProperty("--dimension-size", "24px");
          const {fontSize, lineHeight, borderTopWidth, boxShadow, backgroundImage} = getComputedStyle(node);
          return {fontSize, lineHeight, borderTopWidth, boxShadow, backgroundImage};
        });
        assert.equal(updated.fontSize, "24px");
        assert.equal(updated.lineHeight, "36px");
        assert.equal(updated.borderTopWidth, "1px");
        assert.match(updated.boxShadow, /inset/);
        assert.match(updated.backgroundImage, /^linear-gradient/);
      }
    }
  }
} finally {
  await browser.close();
}
