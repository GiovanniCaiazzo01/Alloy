import { createEngine, type Request } from "../crates/alloy-wasm";
import type { DesignTheme } from "./types";

declare const __ALLOY_WASM__: string;
const engine = await createEngine(Uint8Array.from(atob(__ALLOY_WASM__), c => c.charCodeAt(0)));

export function run(request: Request) {
  const result = engine(request);
  if (!result.ok) throw Error(result.message + " (byte " + result.span.start + ")");
  return result.content;
}

type PaletteRequest = Omit<Extract<Request, { op: "palette" }>, "op">;

/** Shades as exported hex. The source color itself is never converted here. */
export function generateShades({ source, ...settings }: PaletteRequest) {
  const result = engine({ op: "palette", source: JSON.stringify(source), ...settings });
  if (!result.ok) throw Error(result.message);
  return { shades: JSON.parse(result.content) as Record<number, string>, warnings: result.warnings };
}

export function portable(theme: DesignTheme) {
  return JSON.stringify({ format: "alloy/1", theme });
}

export type Level = "A" | "AA" | "AAA";
type Evaluation = { ratio: number; minimum: number | null; suggestion: string | null };

export function evaluateContrast(
  foreground: string | null | undefined,
  layers: (string | null | undefined)[],
  level: Level, sizePx: number, weight: number, locks: string,
): Evaluation | null {
  if (![foreground, ...layers].every(c => c && /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(c))
    || !Number.isFinite(sizePx) || !Number.isFinite(weight) || sizePx <= 0 || weight <= 0) return null;
  return JSON.parse(run({ op: "contrast", source: JSON.stringify([foreground, ...layers]), level, locks, sizePx, weight }));
}
