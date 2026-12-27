import { expect, test } from "vitest";
import { DARK_PRESET, DEFAULT_PRESET } from "./constants";
import { carry, frameTheme, restore, withRouteCard } from "./orbitLayout";
import { brand, color } from "./model";

test("an edit reaches light and dark frames without replacing their other colors", () => {
  const origin = DEFAULT_PRESET;
  const now = structuredClone(origin);
  now.primitives.primary[500] = "#123456";
  now.semantics.find(role => role.name === "text-brand-primary")!.value = "#ffffff";
  now.typography.body.size = "20px";
  const dark = carry(DARK_PRESET, origin, now);
  expect(dark.primitives.primary[500]).toBe("#123456");
  expect(color(dark, "text-brand-primary")).toBe("#ffffff");
  expect(dark.typography.body.size).toBe("20px");
  expect(color(dark, "background-neutral-primary")).toBe(color(DARK_PRESET, "background-neutral-primary"));
  expect(carry(DARK_PRESET, origin, origin)).toEqual(DARK_PRESET);
  for (const theme of ["Light", "Current"] as const)
    expect(color(frameTheme({ theme, scene: "Dashboard" }, origin, now), brand)).toBe("#123456");
  expect(frameTheme({ theme: "Dark", scene: "RouteCard" }, origin, now)).toBe(now);
});

test("a project starts with its own app instead of the demo", () => {
  expect(restore("nothing", true).frames.map(({ scene, theme, width, x }) => [scene, theme, width, x])).toEqual([
    ["Local page", "Light", 360, 24], ["Local page", "Dark", 360, 416],
  ]);
});

test("RouteCard frames are added once and aligned", () => {
  const added = withRouteCard(restore("nothing"));
  expect(added.layout.frames.map(({ scene, theme, x, y }) => [scene, theme, x, y])).toEqual([
    ["Dashboard", "Light", 24, 24], ["Dashboard", "Dark", 416, 24],
    ["RouteCard", "Light", 808, 24], ["RouteCard", "Dark", 1200, 24],
  ]);
  expect(added.id).toBe(added.layout.frames[2].id);
  expect(withRouteCard(added.layout)).toEqual(added);
  const frames = Array.from({ length: 24 }, (_, i) => ({ ...added.layout.frames[0], id: String(i) }));
  expect(withRouteCard({ frames, zoom: 1 })).toEqual({ layout: { frames, zoom: 1 }, id: "0" });
});
