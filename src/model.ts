import { evaluateContrast, portable, run } from "./engine";
import { DEFAULT_PRESET } from "./constants";
import type { DesignTheme as Theme } from "./types";
import { resolveToken } from "./utils/tokens";
import { importThemeFromJson } from "./utils/import";
export type { Theme };
export const brand = "background-brand-primary";
export const steps = (t: Theme) =>
  Object.entries(t.primitives).flatMap(([s, p]) =>
    Object.keys(p).map((k) => s + "." + k),
  );
export function color(t: Theme, key: string) {
  return resolveToken(
    t.semantics.find((x) => x.name === key)?.value ?? key,
    t.primitives,
  );
}
export function check(t: Theme) {
  return read(run({ op: "import", source: portable(t) }));
}

function read(content: string): Theme {
  const { format, theme } = JSON.parse(content);
  if (format !== "alloy/1") throw Error("Expected an Alloy document");
  return theme;
}

export function parse(text: string, base: Theme, merge: boolean) {
  let structured = false;
  const raw = JSON.parse(text, (key, value) => {
    if (key === "$value" || key === "fontSize" || key === "fontWeight") structured = true;
    return value;
  });
  if (raw?.format !== undefined && raw.format !== "alloy/1")
    throw Error("Unsupported document version");
  if (raw?.resolutionOrder) throw Error("Resolver documents can be inspected but not imported.");
  if (raw?.format && !merge) return read(run({ op: "import", source: text }));
  if (merge && (raw?.format || !structured)) {
    return read(run({ op: "merge", source: portable(base), patch: text }));
  }

  // Adapt structured token trees and partial replacements to Studio collections.
  const { theme, summary } = importThemeFromJson(text, merge ? base : DEFAULT_PRESET);
  if (!(summary.primitiveTokens + summary.semantics + summary.typography + summary.breakpoints))
    throw Error("No supported tokens.");
  if (!merge) return check(theme);
  const patch = {
    primitives: summary.primitiveTokens ? theme.primitives : undefined,
    semantics: summary.semantics ? theme.semantics : undefined,
    typography: summary.typography ? theme.typography : undefined,
    breakpoints: summary.breakpoints ? theme.breakpoints : undefined,
    scaleSources: raw.scaleSources ? theme.scaleSources : undefined,
    fontFamily: raw.fontFamily ? theme.fontFamily : undefined,
  };
  return read(run({ op: "merge", source: portable(base), patch: JSON.stringify(patch) }));
}
export function contrast(text: string, background: string) {
  return evaluateContrast(text, [background], "A", 16, 400, "")?.ratio ?? NaN;
}

export function previewSize(t: Theme, style: string, narrow: boolean) {
  const token = t.typography[style];
  let size = token.size;
  let active = -1;
  for (const [at, override] of Object.entries(token.sizes ?? {})) {
    const width = t.breakpoints[at];
    const px = parseFloat(width) * (width.endsWith("px") ? 1 : 16);
    if (px >= active && px <= (narrow ? 360 : 1280)) {
      size = override;
      active = px;
    }
  }
  return size;
}
