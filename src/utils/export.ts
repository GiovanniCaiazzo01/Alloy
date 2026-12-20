import type { DesignTheme } from "../types";
import { portable, run } from "../engine";

export function generateExport(theme: DesignTheme, format: "tailwind" | "json" = "tailwind") {
  return run({ op: "compile", source: portable(theme), format }).trimEnd();
}
