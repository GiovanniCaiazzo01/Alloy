import { expect, test } from "vitest";
import { run } from "./engine";

test("Studio can recheck a constrained suggestion using the same WCAG level", () => {
  const assess = (text: string, backgrounds: string[], locks = "") => JSON.parse(run({
    op: "contrast", source: JSON.stringify([text, ...backgrounds]),
    sizePx: 16, weight: 400, level: "AA", locks,
  }));
  expect(assess("#777", ["#fff8"])).toBeNull();
  const result = assess("#777", ["#fff"]);
  expect(result).toMatchObject({ minimum: 4.5, suggestion: "#767676" });
  expect(assess(result.suggestion, ["#fff"]).ratio).toBeGreaterThanOrEqual(4.5);
  expect(assess("#777", ["#fff"], "rgb").suggestion).toBeNull();
});
