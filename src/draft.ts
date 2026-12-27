import { color, steps, type Theme } from "./model";

export type Draft = { token: string; before: string; after: string };

export function tokens(t: Theme): Record<string,string> {
  return Object.fromEntries([
    ["Document", t.name], ["Font", t.fontFamily],
    ...steps(t).map(k => [k, color(t,k)]),
    ...t.semantics.map(s => [s.name, s.value]),
    ...Object.entries(t.typography).map(([k,v]) => ["type:"+k, Object.values(v).join(" / ")]),
    ...Object.entries(t.breakpoints).map(([k,v]) => ["bp:"+k,v]),
  ]);
}

/** Every token that differs from the starting point. */
export function changes(origin: Theme, now: Theme): Draft[] {
  const start = tokens(origin), end = tokens(now);
  return [...new Set([...Object.keys(start), ...Object.keys(end)])]
    .filter(token => start[token] !== end[token])
    .map(token => ({ token, before: start[token] ?? "—", after: end[token] ?? "—" }));
}

/** The change to show for a selection: its own, the one it refers to, or the first. */
export function active(list: Draft[], selected: string, t: Theme): Draft | undefined {
  const source = t.semantics.find(role => role.name === selected)?.value;
  return list.find(draft => draft.token === selected) ??
    list.find(draft => draft.token === source) ?? list[0];
}
