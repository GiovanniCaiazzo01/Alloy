import { useEffect, useState } from "react";

export const views = ["Overview", "Studio", "Components", "Graph", "Preview", "Audit", "Changes", "Orbit"];
export const scenes = ["Sign in", "Dashboard", "Marketing", "Command"];
export const panels = ["library", "canvas", "inspector"];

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

export type Branch = { id: string; project: string; branch: string };
export const home = { id: "v1", project: "My project", branch: "main" };
export const demo = { id: "demo", project: "Alloy demo", branch: "main" };
export type Registry = { active: string; branches: Branch[] };
export function validRegistry(data: Registry) {
  return Array.isArray(data.branches) &&
    data.branches.every(b => typeof b.id === "string" && typeof b.project === "string" && typeof b.branch === "string") &&
    data.branches.some(b => b.id === data.active);
}
