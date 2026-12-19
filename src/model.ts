import { DEFAULT_PRESET } from "./constants";
import type { DesignTheme as Theme } from "./types";
import { resolveToken } from "./utils/tokens";
import { importThemeFromJson } from "./utils/import";
export type { Theme };
export const hex = /^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i;
const unit = /^(?:0|(?:\d+\.?\d*|\.\d+)(?:px|rem|em|%))$/;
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
  const names = new Set<string>();
  function name(n: string) {
    if (
      typeof n !== "string" ||
      !/^[a-z][a-z0-9_-]*$/i.test(n) ||
      n in Object.prototype
    )
      throw Error(
        "Use letters, numbers, underscores or dashes. Check “" + n + "”.",
      );
  }
  function unique(n: string) {
    if (names.has(n)) throw Error("Duplicate token: " + n);
    names.add(n);
  }
  if (
    !Array.isArray(t.semantics) ||
    [t.primitives, t.typography, t.breakpoints].some(
      (v) => !v || typeof v !== "object" || Array.isArray(v),
    )
  )
    throw Error("Invalid collection");
  if (
    typeof t.fontFamily !== "string" ||
    !t.name.trim() ||
    !/^[\w -]+$/.test(t.fontFamily)
  )
    throw Error("Check document and font names.");
  if (!steps(t).length) throw Error("Keep at least one color.");
  for (const [scale, values] of Object.entries(t.primitives)) {
    name(scale);
    if (
      typeof values !== "object" ||
      Array.isArray(values) ||
      !Object.keys(values).length
    )
      throw Error("Empty scale");
    for (const [k, v] of Object.entries(values)) {
      if (
        !/^(0|[1-9]\d*)$/.test(k) ||
        !Number.isSafeInteger(+k) ||
        typeof v !== "string" ||
        !hex.test(v)
      )
        throw Error("Invalid color " + scale + "." + k);
      unique(scale + "-" + k);
    }
  }
  for (const x of t.semantics) {
    name(x.name);
    unique(x.name);
    if (
      typeof x.value !== "string" ||
      (!hex.test(x.value) &&
        (!/^[a-z][a-z0-9_-]*\.(0|[1-9]\d*)$/i.test(x.value) ||
          !resolveToken(x.value, t.primitives)))
    )
      throw Error("Unresolved color: " + x.value);
  }
  for (const [k, v] of Object.entries(t.typography)) {
    name(k);
    if (
      typeof v.size !== "string" ||
      typeof v.lineHeight !== "string" ||
      !unit.test(v.size) ||
      !unit.test(v.letterSpacing.replace(/^-/, "")) ||
      !(unit.test(v.lineHeight) || /^\d*\.?\d+$/.test(v.lineHeight)) ||
      !Number.isFinite(v.weight) ||
      v.weight < 1 ||
      v.weight > 1000
    )
      throw Error("Check typography units and weight for " + k);
  }
  for (const [k, v] of Object.entries(t.breakpoints)) {
    name(k);
    if (typeof v !== "string" || !/^\d*\.?\d+(px|rem|em)$/.test(v))
      throw Error("Expected px, rem or em.");
  }
  return t;
}
export function parse(text: string, base: Theme, merge: boolean) {
  const raw = JSON.parse(text);
  if (raw?.format === "alloy/1") {
    const incoming = check(raw.theme);
    if (!merge) return incoming;
  }
  if (raw?.format && raw.format !== "alloy/1")
    throw Error("Unsupported document version");
  const source = raw?.format === "alloy/1" ? raw.theme : raw;
  const { theme, summary } = importThemeFromJson(
    JSON.stringify(source),
    merge ? base : DEFAULT_PRESET,
  );
  if (
    !(
      summary.primitiveTokens +
      summary.semantics +
      summary.typography +
      summary.breakpoints
    )
  )
    throw Error("No supported tokens.");
  if (!merge) return check(theme);
  if (
    summary.semantics &&
    new Set(theme.semantics.map((s) => s.name)).size !== theme.semantics.length
  )
    throw Error("Duplicate roles");
  const next = structuredClone(base);
  if (summary.primitiveTokens)
    for (const [k, v] of Object.entries(theme.primitives))
      next.primitives[k] = { ...next.primitives[k], ...v };
  if (summary.semantics)
    next.semantics = [
      ...new Map(
        [...base.semantics, ...theme.semantics].map((x) => [x.name, x]),
      ).values(),
    ];
  if (summary.typography) Object.assign(next.typography, theme.typography);
  if (summary.breakpoints) Object.assign(next.breakpoints, theme.breakpoints);
  if (source.fontFamily) next.fontFamily = theme.fontFamily;
  return check(next);
}
export function contrast(a: string, b: string) {
  const lum = (v: string) => {
    const h = v.length === 4 ? v.slice(1).replace(/./g, "$&$&") : v.slice(1);
    return [0.2126, 0.7152, 0.0722].reduce((s, w, i) => {
      const c = parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255;
      return s + w * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    }, 0.05);
  };
  return Math.max(lum(a), lum(b)) / Math.min(lum(a), lum(b));
}
