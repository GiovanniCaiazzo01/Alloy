import { expect, test } from "vitest";
import { PRESETS, DEFAULT_PRESET as base } from "./constants";
import { check, parse, contrast, brand, color } from "./model";
import { generateExport } from "./utils/export";
import { generateShades } from "./engine";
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

const { color: p3, ...settings } = {
  color: "color(display-p3 1 0 0 / 0.5)", anchor: 600, light: 0.96, dark: 0.24, hue: 12, chroma: 0.04,
};
const sourced = {
  ...base,
  primitives: { ...base.primitives, primary: generateShades({ source: p3, ...settings }).shades },
  scaleSources: { primary: { color: p3, ...settings } },
};
const portable = (theme: object) => JSON.stringify({ format: "alloy/1", theme });

test("a scale source never changes an export and themes without one stay the same", () => {
  const { scaleSources, ...plain } = sourced;
  expect(check(sourced)).toEqual(sourced);
  for (const format of ["tailwind", "tailwind-v3"] as const)
    expect(generateExport(sourced, format)).toBe(generateExport(plain, format));
  expect(generateExport(plain, "json")).toBe(portable(plain));
  expect(JSON.parse(generateExport(sourced, "json")).theme.scaleSources).toEqual(scaleSources);
});
test("editing any generated shade or removing the scale drops its source", () => {
  for (const step of [50, 600, 950]) {
    const edited = structuredClone(sourced);
    edited.primitives.primary[step] = "#123456";
    expect(check(edited).scaleSources).toBeUndefined();
  }
  const others = Object.fromEntries(Object.entries(base.primitives).filter(([name]) => name !== "primary"));
  expect(check({ ...sourced, primitives: { ...others, renamed: sourced.primitives.primary }, semantics: [] })
    .scaleSources).toBeUndefined();
  const neighbor = structuredClone(sourced);
  neighbor.primitives.primary[725] = "#123456";
  expect(check(neighbor).scaleSources).toEqual(sourced.scaleSources);
});
test("imports carry a source only next to the shades it produced", () => {
  const { primitives: { primary }, scaleSources } = sourced;
  expect(parse(portable(sourced), base, false).scaleSources).toEqual(scaleSources);
  expect(parse(portable(sourced), base, true).scaleSources).toEqual(scaleSources);
  const partial = JSON.stringify({ primitives: { primary }, scaleSources });
  for (const merge of [true, false])
    expect(parse(partial, base, merge).scaleSources).toEqual(scaleSources);

  // DTCG tokens hold colors, not generation settings, so new shades arrive without a source.
  const tokens = (name: string, shades: object) => JSON.stringify({ primitives: { [name]:
    Object.fromEntries(Object.entries(shades).map(([step, $value]) => [step, { $type: "color", $value }])) } });
  expect(parse(tokens("primary", base.primitives.primary), sourced, true).scaleSources).toBeUndefined();
  expect(parse(tokens("primary", primary), base, false).scaleSources).toBeUndefined();
  // Shades that the import leaves alone keep theirs.
  expect(parse(tokens("other", primary), sourced, true).scaleSources).toEqual(scaleSources);
  for (const preset of PRESETS) expect(check(preset).scaleSources).toBeUndefined();
});
test("malformed scale sources are rejected on every import path", () => {
  const { primary } = sourced.scaleSources;
  for (const wrong of [
    { color: "url(x)" }, { color: 5 }, { anchor: 601 }, { light: 2 }, { dark: "0.2" }, { hue: null }, { chroma: 1 },
    { color: undefined }, { light: undefined }, { lock: { step: 400, background: "#0000", minimum: 3 } },
    { note: "x".repeat(1024) },
  ]) {
    const theme = { ...sourced, scaleSources: { primary: { ...primary, ...wrong } } };
    const partial = JSON.stringify({ primitives: sourced.primitives, scaleSources: theme.scaleSources });
    for (const merge of [true, false]) {
      expect(() => parse(portable(theme), base, merge)).toThrow();
      expect(() => parse(partial, base, merge)).toThrow();
    }
  }
});
