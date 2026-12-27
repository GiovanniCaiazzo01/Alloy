import { trace } from "../crates/alloy-cli/src/trace.mjs";
import type { Edge, Site, Snapshot } from "./studioProtocol";

export type Issue = {node?: string; reason: string; source?: Site};
/** Two connected ids in traversal order, away from the start in either direction. */
export type Pair = {from: string; to: string};
/** One indexed edge. `edge` keeps its own dependency to consumer order. */
export type Step = Pair & {edge: Edge};

export type Impact = {
  start: string;
  /** Everything reached, with the start first. */
  nodes: string[];
  steps: Step[];
  issues: Map<string, Issue[]>;
  /** Nodes that reach themselves, with the members of their cycle. */
  cycles: Map<string, string[]>;
  /** Issues that name no node, so they are not evidence for this start. */
  gaps: Issue[];
  /** Routes outside the consumers. Empty when following dependencies. */
  unaffected: string[];
};

function by<T extends Pair>(pairs: T[], end: "from" | "to") {
  const map = new Map<string, T[]>();
  for (const pair of pairs) {
    const list = map.get(pair[end]);
    if (list) list.push(pair);
    else map.set(pair[end], [pair]);
  }
  return map;
}

/** Order ids before what they lead to, and find the pairs that close a cycle. */
function sort<T extends Pair>(ids: string[], pairs: T[]) {
  const next = by(pairs, "from");
  const back = new Set<T>(), active = new Set<string>(), seen = new Set<string>();
  const order: string[] = [];
  for (const root of ids) {
    if (seen.has(root)) continue;
    seen.add(root);
    active.add(root);
    const stack = [{id: root, index: 0}];
    while (stack.length) {
      const top = stack.at(-1)!;
      // Take the last branch first, so the reversed order keeps siblings as listed.
      const pair = next.get(top.id)?.at(--top.index);
      if (!pair) {
        active.delete(top.id);
        order.push(top.id);
        stack.pop();
      } else if (active.has(pair.to)) back.add(pair);
      else if (!seen.has(pair.to)) {
        seen.add(pair.to);
        active.add(pair.to);
        stack.push({id: pair.to, index: 0});
      }
    }
  }
  return {order: order.reverse(), back};
}

/** Everything that leads to `targets`, including them. */
function leading(targets: Iterable<string>, pairs: Pair[]) {
  const before = by(pairs, "to");
  const found = new Set(targets);
  for (const id of found) for (const pair of before.get(id) ?? []) found.add(pair.from);
  return found;
}

export function impact(graph: Snapshot, start: string, reverse: boolean): Impact {
  const report = trace(graph, start, reverse ? "reverse" : "forward");
  const steps = report.edges.map(edge => reverse
    ? {from: edge.to, to: edge.from, edge} : {from: edge.from, to: edge.to, edge});
  const nodes = [...new Set([start, ...steps.map(step => step.to)])];
  const reached = new Set(nodes);
  const issues: Impact["issues"] = new Map();
  const gaps: Issue[] = [];
  for (const issue of report.incomplete) {
    // The graph stays complete when there are too many paths to list one by one.
    if (issue.reason === "path enumeration limit reached") continue;
    if (issue.node) issues.set(issue.node, [...issues.get(issue.node) ?? [], issue]);
    else gaps.push(issue);
  }
  const cycles: Impact["cycles"] = new Map();
  const before = by(steps, "to");
  const grouped = new Set<string>();
  for (const root of sort(nodes, steps).order) {
    if (grouped.has(root)) continue;
    grouped.add(root);
    const members = [root];
    for (const id of members) for (const {from} of before.get(id) ?? []) {
      if (grouped.has(from)) continue;
      grouped.add(from);
      members.push(from);
    }
    if (members.length > 1 || before.get(root)?.some(step => step.from === root))
      for (const id of members) cycles.set(id, members);
  }
  return {start, nodes, steps, issues, cycles, gaps,
    unaffected: reverse ? [] : graph.nodes.filter(id => id.startsWith("route:") && !reached.has(id))};
}

/** Matching nodes together with the paths that connect them to the start. */
export function connect(result: Impact, matches: string[]) {
  const {back} = sort(result.nodes, result.steps);
  const kept = leading(matches.flatMap(id => [id, ...result.cycles.get(id) ?? []]), result.steps.filter(step => !back.has(step)));
  return result.nodes.filter(id => kept.has(id));
}

/** Every step between the start and one node, nearest first, then its cycle. */
export function between(result: Impact, target: string) {
  const {order, back} = sort(result.nodes, result.steps);
  const forward = result.steps.filter(step => !back.has(step));
  const kept = leading([target], forward);
  const cycle = new Set(result.cycles.get(target));
  const rank = new Map(order.map((id, i) => [id, i]));
  return result.steps.filter(step => kept.has(step.from) && kept.has(step.to) && !back.has(step)
    || cycle.has(step.from) && cycle.has(step.to))
    .sort((a, b) => Number(back.has(a)) - Number(back.has(b))
      || rank.get(a.from)! - rank.get(b.from)! || rank.get(a.to)! - rank.get(b.to)!);
}

/** The fewest steps from the start to one node. */
export function shortest(steps: Step[], start: string, target: string) {
  const next = by(steps, "from");
  const via = new Map<string, Step | undefined>([[start, undefined]]);
  for (const [id] of via) for (const step of next.get(id) ?? [])
    if (!via.has(step.to)) via.set(step.to, step);
  const path: Step[] = [];
  for (let step = via.get(target); step; step = via.get(step.from)) path.unshift(step);
  return path;
}

export type Kind = "Primitive" | "Role" | "Token" | "Color" | "Theme context" | "Component" | "Layout" | "Route file" | "Route";

/** Describe ids by the forms the analyzer and portable themes use. */
export function describer(graph: Snapshot) {
  const aliases = new Set<string>(), layouts = new Set<string>();
  for (const {from, to, type} of graph.edges) {
    if (type === "alias" || type === "context") aliases.add(to);
    if (type === "layout") layouts.add(from);
  }
  function folder(file: string) {
    return file.split("/").slice(0, -1).filter((part, i) => i || part !== "src").slice(0, 2).join("/") || ".";
  }
  return (id: string): {kind: Kind; name: string; domain: string; file?: string} => {
    if (id.startsWith("route:")) {
      const name = id.slice(6);
      return {kind: "Route", name, domain: "/" + name.split("/")[1]};
    }
    if (id.startsWith("mount:")) return {kind: "Route file", name: id.slice(6), domain: folder(id.slice(6))};
    const [, place, scoped] = /^context:(.*?):((?:token:|--).*)$/.exec(id) ?? [];
    if (scoped) return {kind: "Theme context", name: scoped.split("@")[0] + " · " + place, domain: place};
    const at = id.lastIndexOf("@");
    if (at > 0) {
      const file = id.slice(at + 1);
      return {kind: id.startsWith("$") ? "Token" : layouts.has(id) ? "Layout" : "Component",
        name: id.slice(0, at), domain: folder(file), file};
    }
    const name = id.replace(/^token:/, "");
    const kind = name.startsWith("#") ? "Color" : aliases.has(id) ? "Role"
      : /^[^-.]\S*\.\d+$/.test(name) ? "Primitive" : "Token";
    return {kind, name, domain: /^(--)?[^-./]*/.exec(name)![0]};
  };
}

export type Box = {id: string; column: number; x: number; y: number};
export type Line<T> = {link: T; points: {x: number; y: number}[]; back: boolean};
export type Size = {width: number; height: number; gapX: number; gapY: number};

/**
 * Place each id once, in the column after everything that leads to it.
 * Long links reserve a lane in the columns they cross, so no line runs behind
 * an unrelated node. `last` goes below the final column, without links.
 */
export function arrange<T extends Pair>(ids: string[], links: T[], size: Size, last: string[] = []) {
  const {order, back} = sort(ids, links);
  const next = by(links, "from");
  const column = new Map(ids.map(id => [id, 0]));
  for (const id of order) for (const link of next.get(id) ?? [])
    if (!back.has(link)) column.set(link.to, Math.max(column.get(link.to)!, column.get(id)! + 1));

  type Slot = {id: string; lane: boolean; before: Slot[]; after: Slot[]; row: number};
  const columns: Slot[][] = Array.from({length: Math.max(0, ...column.values()) + 1}, () => []);
  if (last.length && columns.length === 1) columns.push([]);
  const slots = new Map<string, Slot>();
  function slot(id: string, at: number, lane = false) {
    const key = lane ? JSON.stringify([id, at]) : id;
    let found = slots.get(key);
    if (!found) {
      found = {id, lane, before: [], after: [], row: columns[at].length};
      slots.set(key, found);
      columns[at].push(found);
    }
    return found;
  }
  ids.forEach(id => slot(id, column.get(id)!));
  const routes = links.map(link => {
    const from = column.get(link.from)!, to = column.get(link.to)!;
    const route = [slot(link.from, from)];
    if (!back.has(link)) for (let at = from + 1; at < to; at++) route.push(slot(link.from, at, true));
    route.push(slot(link.to, to));
    if (!back.has(link)) route.slice(1).forEach((stop, i) => {
      stop.before.push(route[i]);
      route[i].after.push(stop);
    });
    return route;
  });
  // Sort each column by the average row of its neighbors to reduce crossings.
  for (let pass = 0; pass < 4; pass++) for (const list of pass % 2 ? columns.toReversed() : columns) {
    const side = pass % 2 ? "after" : "before";
    const rank = new Map(list.map(item => [item, item[side].length
      ? item[side].reduce((sum, other) => sum + other.row, 0) / item[side].length : item.row]));
    list.sort((a, b) => rank.get(a)! - rank.get(b)!).forEach((item, row) => {item.row = row;});
  }

  const lane = size.gapY;
  const heights = columns.map((list, i) => list.reduce((sum, item) =>
    sum + (item.lane ? lane : size.height) + size.gapY, -size.gapY)
    + (i === columns.length - 1 ? last.length * (size.height + size.gapY) : 0));
  const height = Math.max(0, ...heights);
  const boxes: Box[] = [];
  const middle = new Map<Slot, {x: number; y: number}>();
  columns.forEach((list, i) => {
    const x = i * (size.width + size.gapX);
    // Center short graphs. In tall ones, keep the start near the top.
    let y = Math.min((height - heights[i]) / 2, size.height * 3);
    for (const item of list) {
      const tall = item.lane ? lane : size.height;
      middle.set(item, {x, y: y + tall / 2});
      if (!item.lane) boxes.push({id: item.id, column: i, x, y});
      y += tall + size.gapY;
    }
    if (i === columns.length - 1) for (const id of last) {
      boxes.push({id, column: i, x, y});
      y += size.height + size.gapY;
    }
  });
  const lines: Line<T>[] = links.map((link, i) => ({link, back: back.has(link), points: routes[i].map(stop => middle.get(stop)!)}));
  return {boxes, lines, height, width: columns.length * (size.width + size.gapX) - size.gapX};
}
