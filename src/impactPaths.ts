import { trace } from "../crates/alloy-cli/src/trace.mjs";
import type { Edge, Site, Snapshot } from "./studioProtocol";

export type Path = {
  nodes: string[];
  edges: Edge[];
  issues: {node?: string; reason: string; source?: Site}[];
  group: "paths" | "cycles" | "incomplete";
};

export function impact(graph: Snapshot, start: string, reverse: boolean) {
  const report = trace(graph, start, reverse ? "reverse" : "forward");
  const byNode = new Map<string, Path["issues"]>();
  const rows: Path[] = [];
  const gaps: Path["issues"] = [];
  for (const issue of report.incomplete) {
    if (!issue.node) {
      // Workspace-wide gaps are not evidence of a dependency on the start.
      gaps.push(issue);
      continue;
    }
    const items = byNode.get(issue.node) ?? [];
    items.push(issue);
    byNode.set(issue.node, items);
  }
  function append(indices: number[], cycle: boolean) {
    const edges = indices.map(i => report.edges[i]);
    const nodes = [start, ...edges.map(edge => reverse ? edge.from : edge.to)];
    const issues = [...new Set(nodes)].flatMap(node => byNode.get(node) ?? []);
    rows.push({nodes, edges, issues, group: cycle ? "cycles" : issues.length ? "incomplete" : "paths"});
  }
  report.paths.forEach(path => append(path, false));
  report.cycles.forEach(path => append(path, true));
  if (!report.paths.length && !report.cycles.length) append([], false);
  if (gaps.length) rows.push({nodes: [], edges: [], issues: gaps, group: "incomplete"});
  return rows;
}
