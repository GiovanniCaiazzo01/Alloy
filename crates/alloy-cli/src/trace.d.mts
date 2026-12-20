import type { Snapshot } from "../../../src/studioProtocol";

export function trace(graph: Snapshot, start: string, direction: "forward" | "reverse"): {
  paths: number[][];
  cycles: number[][];
  edges: Snapshot["edges"];
  incomplete: {node?: string; reason: string; source?: Snapshot["incomplete"][number]["source"]}[];
};
