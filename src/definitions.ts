import type { Definition } from "./studioProtocol";

// Edits can move a definition. Follow it while its name, context and file still
// identify one entry, but never guess between duplicates.
export function locate(registry: Definition[] = [], target?: Definition) {
  const same = registry.filter(item => target && item.kind === target.kind && item.name === target.name &&
    item.context === target.context && item.source.file === target.source.file);
  return same.find(item => item.source.line === target?.source.line && item.source.column === target.source.column) ??
    (same.length === 1 ? same[0] : undefined);
}
