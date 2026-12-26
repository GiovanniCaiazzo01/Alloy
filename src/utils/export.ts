import type { DesignTheme } from "../types";
import { portable, run } from "../engine";

export type ExportFormat = "tailwind" | "tailwind-v3" | "json";

export function generateExport(theme: DesignTheme, format: ExportFormat = "tailwind") {
  return run({ op: "compile", source: portable(theme), format }).trimEnd();
}
