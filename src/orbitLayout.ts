import { DARK_PRESET, DEFAULT_PRESET } from "./constants";
import type { Draft } from "./draft";
import type { Theme } from "./model";
import { scenes } from "./preferences";
import { themes } from "./scenario";

export const local = "Local page";
export const widths = [360, 768, 1280];
export const limit = 24;

export type Frame = {
  id: string; x: number; y: number; width: number; scene: string; theme: typeof themes[number]; completed: boolean;
};
export type Layout = { frames: Frame[]; zoom: number; pan?: number[] };
const first: Frame = { id: "first", x: 24, y: 24, width: 360, scene: "Dashboard", theme: "Light", completed: false };
const initial: Layout = { frames: [first, { ...first, id: "second", theme: "Dark", x: 416 }], zoom: 1 };
/** A project starts with its own app in the same arrangement. */
const project: Layout = { ...initial, frames: initial.frames.map(f => ({ ...f, scene: local })) };

export const layoutKey = (prefix: string) => "alloy:workspace:" + prefix + "orbit:1";

export function restore(key: string, connected = false): Layout {
  try {
    const data: Layout = JSON.parse(localStorage.getItem(key) ?? "null");
    if (data && Number.isFinite(data.zoom) && data.zoom >= .25 && data.zoom <= 2 &&
      (!data.pan || (Array.isArray(data.pan) && data.pan.every(Number.isFinite))) &&
      Array.isArray(data.frames) && data.frames.length && data.frames.length <= limit &&
      new Set(data.frames.map(f => f.id)).size === data.frames.length &&
      data.frames.every(f => typeof f.id === "string" && [f.x,f.y].every(n => Number.isFinite(n) && n >= 0 && n <= 50000)
        && widths.includes(f.width) && [...scenes,local].includes(f.scene)
        && themes.includes(f.theme) && typeof f.completed === "boolean")) return data;
  } catch { /* Start in memory if browser storage is unavailable. */ }
  return connected ? project : initial;
}

/** Where a new frame goes: the end of the row. */
export function rowEnd(frames: Frame[]) {
  return Math.min(50000, Math.max(...frames.map(f => f.x + f.width + 32)));
}

/** Select the RouteCard frames, or add a light and a dark one beside the others. */
export function withRouteCard(layout: Layout): { layout: Layout; id: string } {
  const found = layout.frames.find(f => f.scene === "RouteCard");
  if (found) return { layout, id: found.id };
  const x = rowEnd(layout.frames);
  const added = (["Light", "Dark"] as const).map((theme, i): Frame =>
    ({ ...first, id: crypto.randomUUID(), scene: "RouteCard", theme, x: Math.min(50000, x + i * 392) }))
    .slice(0, limit - layout.frames.length);
  return { layout: { zoom: layout.zoom, frames: [...layout.frames, ...added] }, id: added[0]?.id ?? layout.frames[0].id };
}

/** Repeat on another theme the edits made since `origin`. */
export function carry(base: Theme, origin: Theme, now: Theme): Theme {
  const result = structuredClone(base);
  for (const [scale, shades] of Object.entries(now.primitives))
    for (const [step, value] of Object.entries(shades))
      if (origin.primitives[scale]?.[Number(step)] !== value)
        result.primitives[scale] = { ...result.primitives[scale], [step]: value };
  for (const role of now.semantics) {
    if (origin.semantics.find(item => item.name === role.name)?.value === role.value) continue;
    result.semantics = [...result.semantics.filter(item => item.name !== role.name), role];
  }
  for (const [name, token] of Object.entries(now.typography))
    if (JSON.stringify(origin.typography[name]) !== JSON.stringify(token)) result.typography[name] = token;
  for (const [name, value] of Object.entries(now.breakpoints))
    if (origin.breakpoints[name] !== value) result.breakpoints[name] = value;
  if (origin.fontFamily !== now.fontFamily) result.fontFamily = now.fontFamily;
  return result;
}

/** The theme that a frame draws. RouteCard uses your theme on a light or dark background. */
export function frameTheme({ theme, scene }: Pick<Frame, "theme" | "scene">, origin: Theme, now: Theme): Theme {
  if (theme === "Current" || scene === "RouteCard") return now;
  return carry(theme === "Dark" ? DARK_PRESET : DEFAULT_PRESET, origin, now);
}

/** Try one primitive color without changing the theme. */
export function attempt(theme: Theme, trial?: Draft): Theme {
  if (!trial) return theme;
  const dot = trial.token.lastIndexOf(".");
  const scale = trial.token.slice(0, dot);
  return { ...theme, primitives: { ...theme.primitives,
    [scale]: { ...theme.primitives[scale], [trial.token.slice(dot + 1)]: trial.after } } };
}
