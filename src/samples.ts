import { brand } from "./model";

/** Components that Studio can draw without a project. */
export const samples = ["RouteCard", "Primary button", "Text styles"];

export const variants = ["Standard", "Saved", "Closed", "Compact"] as const;
export type Variant = typeof variants[number];

export type Part = { name: [english: string, italian: string]; role: string; fallback: string };
/** The theme role behind each RouteCard part, and the color used when a theme lacks it. */
export const parts: Part[] = [
  { name: ["Button fill", "Sfondo del pulsante"], role: brand, fallback: "#ffc404" },
  { name: ["Button text", "Testo del pulsante"], role: "text-brand-primary", fallback: "#18181b" },
  { name: ["Status mark", "Segno di stato"], role: brand, fallback: "#ffc404" },
  { name: ["Profile line", "Linea del profilo"], role: "border-neutral-active", fallback: "#ffc404" },
];
