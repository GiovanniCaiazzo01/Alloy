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
test("rejects invalid units and malformed portable data", () => {
  expect(() => check({ ...base, breakpoints: { sm: "bad" } })).toThrow();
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
