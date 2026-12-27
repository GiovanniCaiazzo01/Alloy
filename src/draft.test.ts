import { expect, test } from "vitest";
import { DEFAULT_PRESET } from "./constants";
import { active, changes } from "./draft";

test("the active draft follows the selection and its source", () => {
  expect(changes(DEFAULT_PRESET, DEFAULT_PRESET)).toEqual([]);
  const now = structuredClone(DEFAULT_PRESET);
  now.breakpoints.wide = "1600px";
  now.primitives.primary[500] = "#123456";
  now.primitives.primary[700] = "#654321";
  const list = changes(DEFAULT_PRESET, now);
  expect(list.map(draft => draft.token)).toEqual(["primary.500", "primary.700", "bp:wide"]);
  expect(active(list, "primary.700", now)?.after).toBe("#654321");
  expect(active(list, "background-brand-primary", now)).toEqual({ token: "primary.500", before: "#ffc404", after: "#123456" });
  expect(active(list, "type:body", now)?.token).toBe("primary.500");
  expect(active(list, "bp:wide", now)?.before).toBe("—");
});
