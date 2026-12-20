import { useState, useEffect, useCallback } from "react";
import { DEFAULT_PRESET } from "./constants";
import { check, type Theme } from "./model";

type Snapshot = { theme: Theme; origin: Theme };
function snapshot(raw: string): Snapshot {
  const { theme, origin } = JSON.parse(raw);
  return { theme: check(theme), origin: check(origin) };
}

// Keep the v1 document portable. A tab's history only applies to its exact saved revision.
function readHistory(key: string, raw: string) {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (data?.current === raw && Array.isArray(data.past) && Array.isArray(data.future)
      && data.past.length + data.future.length <= 50) {
      const restore = (entry: Snapshot) => snapshot(JSON.stringify(entry));
      return { past: data.past.map(restore), future: data.future.map(restore) };
    }
  } catch { /* Invalid history must never prevent opening the document. */ }
}

function initial(key: string, seed: Theme) {
  const fallback = { theme: seed, origin: seed };
  try {
    const raw = localStorage.getItem(key);
    const previous = localStorage.getItem(key + ":backup");
    if (raw === null) return { doc: fallback, backup: previous, writable: true };
    try {
      return { doc: snapshot(raw), history: readHistory(key, raw), backup: previous, writable: true };
    } catch {
      return { doc: fallback, backup: raw, writable: false };
    }
  } catch {
    return { doc: fallback, backup: null, writable: false };
  }
}

function preserve(key: string, raw: string) {
  const name = key + ":backup";
  const previous = localStorage.getItem(name);
  if (previous === raw) return;
  if (previous !== null) {
    let index = 1;
    while (localStorage.getItem(name + ":" + index) !== null) index++;
    localStorage.setItem(name + ":" + index, previous);
  }
  localStorage.setItem(name, raw);
}

export function useSession(id: string, seed = DEFAULT_PRESET) {
  const key = "alloy:studio:" + id;
  const [first] = useState(() => initial(key, seed));
  const [doc, set] = useState(first.doc);
  const [writable, enable] = useState(first.writable);
  const [saved, status] = useState(first.writable);
  const [past, back] = useState<Snapshot[]>(first.history?.past ?? []),
    [future, forward] = useState<Snapshot[]>(first.history?.future ?? []);
  const [error, warn] = useState("");
  function recover(raw?: string) {
    try {
      const restored = raw === undefined ? doc : snapshot(raw);
      if (!writable && first.backup !== null) preserve(key, first.backup);
      if (restored !== doc) {
        back([...past.slice(-49), doc]);
        forward([]);
        set(restored);
      }
      enable(true);
      warn("");
      return true;
    } catch (e) {
      warn(String(e));
      return false;
    }
  }
  const commit = (next: Theme, replace = false) => {
    try {
      next = check(next);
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
    if (!writable) {
      if (first.backup !== null) {
        try { preserve(key, first.backup); }
        catch { queueMicrotask(() => status(false)); }
      }
      return;
    }
    try {
      const current = JSON.stringify(doc);
      localStorage.setItem(key, current);
      sessionStorage.removeItem(key);
      if (past.length || future.length)
        sessionStorage.setItem(key, JSON.stringify({ current, past, future }));
      queueMicrotask(() => status(true));
    } catch {
      queueMicrotask(() => status(false));
    }
  }, [doc, first, key, writable, past, future]);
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
    backup: first.backup,
    needsRecovery: !writable && first.backup !== null,
    recover,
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
