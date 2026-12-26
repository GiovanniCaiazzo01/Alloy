import type { Definition } from "./studioProtocol";

/** Follow single `var()` references from a token to its literal value. */
export function binding(registry: Definition[] = [], name: string) {
  const path = [name];
  const find = (token: string) => registry.filter(item => item.kind === "token" && item.name === token);
  const definitions = find(name);
  for (let next = definitions; ;) {
    const value = next[0]?.range?.value.trim() ?? "";
    const token = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value)?.[1];
    if (!token || path.includes(token)) return { path, definitions, value };
    path.push(token);
    next = find(token);
  }
}

// Edits can move a definition. Follow it while its name, context and file still
// identify one entry, but never guess between duplicates.
export function locate(registry: Definition[] = [], target?: Definition) {
  const same = registry.filter(item => target && item.kind === target.kind && item.name === target.name &&
    item.context === target.context && item.source.file === target.source.file);
  return same.find(item => item.source.line === target?.source.line && item.source.column === target.source.column) ??
    (same.length === 1 ? same[0] : undefined);
}
