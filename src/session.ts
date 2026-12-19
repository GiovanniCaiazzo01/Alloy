import { useState, useEffect, useCallback } from "react";
import { DEFAULT_PRESET } from "./constants";
import { check, type Theme } from "./model";
const key = "alloy:studio:v1";
type Snapshot = { theme: Theme; origin: Theme };
function initial() {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const { theme, origin } = JSON.parse(raw);
      return { theme: check(theme), origin: check(origin) };
    }
  } catch {
    return null;
  }
  return { theme: DEFAULT_PRESET, origin: DEFAULT_PRESET };
}
export function useSession() {
  const [first] = useState(initial);
  const [doc, set] = useState<Snapshot>(
    first ?? { theme: DEFAULT_PRESET, origin: DEFAULT_PRESET },
  );
  const [saved, status] = useState(Boolean(first));
  const [past, back] = useState<Snapshot[]>([]),
    [future, forward] = useState<Snapshot[]>([]);
  const [error, warn] = useState("");
  const commit = (next: Theme, replace = false) => {
    try {
      check(next);
      if (!replace && JSON.stringify(doc.theme) === JSON.stringify(next))
        return true;
      back([...past.slice(-49), doc]);
      forward([]);
      set({ theme: next, origin: replace ? next : doc.origin });
      return true;
    } catch (e) {
      warn(String(e));
      return false;
    }
  };
  function edit(fn: (copy: Theme) => void) {
    const copy = structuredClone(doc.theme);
    fn(copy);
    return commit(copy);
  }
  const undo = useCallback(() => {
    if (past.length) {
      set(past[past.length - 1]);
      back(past.slice(0, -1));
      forward([...future, doc]);
    }
  }, [past, future, doc]);
  const redo = useCallback(() => {
    if (future.length) {
      set(future[future.length - 1]);
      forward(future.slice(0, -1));
      back([...past, doc]);
    }
  }, [past, future, doc]);
  useEffect(() => {
    if (!first) return;
    try {
      localStorage.setItem(key, JSON.stringify(doc));
      queueMicrotask(() => status(true));
    } catch {
      queueMicrotask(() => status(false));
    }
  }, [doc, first]);
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (
        !(e.ctrlKey || e.metaKey) ||
        e.key.toLowerCase() !== "z" ||
        document.querySelector("dialog[open]") ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [undo, redo]);
  return {
    ...doc,
    commit,
    edit,
    saved,
    undo,
    redo,
    canUndo: !!past.length,
    canRedo: !!future.length,
    error,
    warn,
  };
}
