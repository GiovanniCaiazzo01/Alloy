import { useEffect, useState } from "react";

export const views = ["Overview", "Studio", "Components", "Graph", "Preview", "Audit", "Changes"];
export const scenes = ["Sign in", "Dashboard", "Marketing", "Command", "RouteCard"];
/** What the main area and the second pane of Studio show. */
export const stages = ["Orbit", "Scene"];
export const seconds = ["Original", "Audit", "Changes"];
export const panels = ["library", "canvas", "inspector", "second"];

/** Titanium, Graphite and High Contrast, as the values of `data-studio-theme`. */
export const appearances = ["light", "dark", "contrast"];

export function usePreference<T>(name: string, fallback: T, valid: (value: T) => boolean) {
  const key = "alloy:workspace:" + name;
  const [value, set] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        const stored = JSON.parse(raw);
        if (typeof stored === typeof fallback && valid(stored)) return stored;
      }
    } catch { /* Preferences are optional in private browsing. */ }
    return fallback;
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch { /* Keep working in memory. */ }
  }, [key, value]);
  return [value, set] as const;
}

/** Orbit was a view of its own before it became the main area of Studio. */
export function migrate(prefix: string) {
  const key = "alloy:workspace:" + prefix;
  try {
    if (localStorage.getItem(key + "page") !== '"Orbit"') return;
    localStorage.setItem(key + "page", '"Studio"');
    localStorage.setItem(key + "panel", '"canvas"');
  } catch { /* Preferences are optional in private browsing. */ }
}

export type Branch = { id: string; project: string; branch: string };
export const home = { id: "v1", project: "My project", branch: "main" };
export const demo = { id: "demo", project: "Alloy demo", branch: "main" };
export type Registry = { active: string; branches: Branch[] };
export function validRegistry(data: Registry) {
  return Array.isArray(data.branches) &&
    data.branches.every(b => typeof b.id === "string" && typeof b.project === "string" && typeof b.branch === "string") &&
    data.branches.some(b => b.id === data.active);
}
