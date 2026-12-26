import { expect, test } from "vitest";
import { PRESETS, DEFAULT_PRESET as base } from "./constants";
import { check, parse, contrast, brand, color } from "./model";
import { generateExport } from "./utils/export";
import { compile } from "tailwindcss";
for (const t of PRESETS)
  test("round trip " + t.name, () => {
    expect(
      parse(JSON.stringify({ format: "alloy/1", theme: t }), base, false),
    ).toEqual(t);
  });
test("merge patches one value and preserves neighbors", () => {
  const t = parse('{"primitives":{"primary":{"500":"#111111"}}}', base, true);
  expect(color(t, brand)).toBe("#111111");
  expect(t.primitives.primary[400]).toBe(base.primitives.primary[400]);
  expect(color(base, brand)).toBe("#ffc404");
});
test("invalid input and missing references", () => {
  for (const text of [
    "{",
    '{"name":"only"}',
    '{"primitives":{"test":{"100":"#"}}}',
    '{"semantics":[{"name":"abc","value":"x.300"}]}',
  ])
    expect(() => parse(text, base, true)).toThrow();
});
test("detect duplicate output variables", () => {
  for (const name of ["primary-500", brand])
    expect(() =>
      check({
        ...base,
        semantics: [...base.semantics, { type: "color", name, value: "#fff" }],
      }),
    ).toThrow();
});
test("contrast endpoints", () => expect(contrast("#fff", "#000")).toEqual(21));
test("Tailwind compiles every preset and emits role bindings", async () => {
  for (const t of PRESETS) {
    const css = generateExport(t).replace(/^@import.*$/gm, "");
    const compiler = await compile(css + "@tailwind utilities;");
    const output = compiler.build([
      "bg-background-neutral-primary",
      "type-body",
    ]);
    expect(output).toContain(".type-body");
    expect(output).toContain(
      "background-color: var(--color-background-neutral-primary)",
    );
  }
});
test("Tailwind v3 presets load with every alias resolved", async () => {
  for (const t of PRESETS) {
    const source = generateExport(t, "tailwind-v3");
    const { default: preset } = await import(
      /* @vite-ignore */ "data:text/javascript," + encodeURIComponent(source)
    );
    const { screens, extend } = preset.theme;
    for (const { name } of t.semantics) {
      expect(extend.colors[name]).toBe(color(t, name));
    }
    expect(Object.keys(extend.fontSize)).toEqual(Object.keys(t.typography));
    expect(Object.keys(screens).sort()).toEqual(Object.keys(t.breakpoints).sort());
  }
});
test("rejects invalid units and malformed portable data", () => {
  expect(() => check({ ...base, breakpoints: { sm: "bad" } })).toThrow();
  for (const wrong of [{ size: "16ms" }, { lineHeight: "2deg" }, { letterSpacing: "1s" }]) {
    expect(() => check({ ...base, typography: { body: { ...base.typography.body, ...wrong } } })).toThrow("invalid dimension");
  }
  expect(() =>
    parse(
      JSON.stringify({
        format: "alloy/1",
        theme: { ...base, semantics: "oops" },
      }),
      base,
      false,
    ),
  ).toThrow();
  expect(() =>
    parse(
      JSON.stringify({ semantics: [base.semantics[0], base.semantics[0]] }),
      base,
      true,
    ),
  ).toThrow();
});
test("contrast is symmetric and equivalent hex colors have unit contrast", () => {
  expect(contrast("#abc", "#AABBCC")).toBe(1);
  expect(contrast("#f00", "#fff")).toBeCloseTo(4, 2);
  expect(contrast("#fff", "#f00")).toBeCloseTo(4, 2);
});
test("merge rejects ambiguous duplicate steps before JSON normalization", () => {
  expect(() => parse('{"primitives":{"primary":{"500":"#111","500":"#222"}}}', base, true)).toThrow();
});
test("structured primitive trees and responsive type patches keep their data", () => {
  const tree = { primitives: { brand: { 500: { $type: "color", $value: "#fa0" } } } };
  const themed = parse(JSON.stringify(tree), base, true);
  expect(themed.primitives.brand[500]).toBe("#fa0");
  const patch = { typography: { body: { ...base.typography.body, sizes: { md: "21px", sm: "17px" } } } };
  const merged = parse(JSON.stringify(patch), themed, true);
  expect(merged.typography.body.sizes).toEqual(patch.typography.body.sizes);
  expect(generateExport(merged)).toMatch(/--text-body: 17px;[\s\S]*--text-body: 21px;/);
  expect(() => check({ ...merged, breakpoints: {} })).toThrow();
});

test("theoretical contrast composites text and leaves a missing backdrop unknown", () => {
  expect(contrast("#0008", "#fff")).toBeCloseTo(4.478, 3);
  expect(contrast("#111", "#fff8")).toBeNaN();
});
