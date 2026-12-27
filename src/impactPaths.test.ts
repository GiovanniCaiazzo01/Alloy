import { describe, expect, test } from "vitest";
import { arrange, between, connect, describer, impact, shortest } from "./impactPaths";
import type { Snapshot } from "./studioProtocol";

function graph(pairs: [string, string][], extra: Partial<Snapshot> = {}): Snapshot {
  return {
    nodes: [...new Set(pairs.flat())], incomplete: [],
    edges: pairs.map(([from, to]) => ({from, to, type: "uses", evidence: "confirmed"})), ...extra,
  };
}
const size = {width: 10, height: 4, gapX: 4, gapY: 1};
const names = (steps: {from: string; to: string}[]) => steps.map(step => step.from + ">" + step.to);

describe("impact", () => {
  test("a diamond keeps one source, one destination and every link", () => {
    const result = impact(graph([["a","b"],["a","c"],["b","d"],["c","d"],["x","route:/help"]]), "a", false);
    expect(result.nodes).toEqual(["a","b","c","d"]);
    expect(names(between(result, "d"))).toEqual(["a>b","a>c","b>d","c>d"]);
    expect(names(between(result, "b"))).toEqual(["a>b"]);
    expect(result.unaffected).toEqual(["route:/help"]);
    expect(names(shortest(result.steps, "a", "d"))).toHaveLength(2);
  });

  test("dependencies run the other way and keep the edge direction", () => {
    const result = impact(graph([["a","b"],["b","route:/"]]), "route:/", true);
    expect(names(result.steps).sort()).toEqual(["b>a","route:/>b"]);
    expect(result.steps.every(({edge, from}) => edge.to === from)).toBe(true);
    expect(result.unaffected).toEqual([]);
  });

  test("a cycle marks only its members and leaves other paths alone", () => {
    const result = impact(graph([["a","b"],["b","c"],["c","b"],["b","d"],["d","d"]]), "a", false);
    expect([...result.cycles.keys()].sort()).toEqual(["b","c","d"]);
    expect(names(between(result, "c")).sort()).toEqual(["a>b","b>c","c>b"]);
    expect(names(between(result, "b"))).toEqual(["a>b","b>c","c>b"]);
    const {boxes, lines} = arrange(result.nodes, result.steps.filter(s => s.from !== s.to), size);
    expect(boxes).toHaveLength(4);
    expect(names(lines.filter(line => line.back).map(line => line.link))).toEqual(["c>b"]);
  });

  test("filtering keeps the paths that lead to a match", () => {
    const result = impact(graph([["a","b"],["b","c"],["a","d"]]), "a", false);
    expect(connect(result, ["c"])).toEqual(["a","b","c"]);
    expect(connect(result, [])).toEqual([]);
    const looped = impact(graph([["a","b"],["b","loop"],["loop","b"],["b","c"]]), "a", false);
    expect(connect(looped, ["c"])).toEqual(["a","b","c"]);
    expect(connect(looped, ["b"])).toEqual(["a","b","loop"]);
  });

  test("a chain of diamonds stays complete past the path limit", () => {
    const pairs: [string, string][] = [];
    for (let i = 0; i < 40; i++) for (const side of ["l","r"])
      pairs.push(["n"+i, side+i], [side+i, "n"+(i+1)]);
    const result = impact(graph(pairs), "n0", false);
    expect(result.issues.size).toBe(0);
    expect(between(result, "n40")).toHaveLength(160);
  });
});

test("columns follow links, and long links avoid the nodes between", () => {
  const links = [["a","b"],["b","c"],["a","c"],["b","d"]].map(([from, to]) => ({from, to}));
  const {boxes, lines} = arrange(["a","b","c","d"], links, size, ["off"]);
  expect(Object.fromEntries(boxes.map(box => [box.id, box.column]))).toEqual({a:0, b:1, c:2, d:2, off:2});
  const [, lane] = lines[2].points;
  const middle = boxes.find(box => box.id === "b")!;
  expect(lane.y < middle.y || lane.y > middle.y + size.height).toBe(true);
  for (const box of boxes) for (const other of boxes) if (box !== other && box.x === other.x)
    expect(Math.abs(box.y - other.y)).toBeGreaterThanOrEqual(size.height + size.gapY);
  const alone = arrange(["a"], [], size, ["off"]);
  expect(alone.boxes.map(box => box.column)).toEqual([0, 1]);
});

test("ids are described by kind and area", () => {
  const describeId = describer(graph([], {edges: [
    {from:"--brand", to:"--action", type:"alias", evidence:"confirmed"},
    {from:"Root@app/layout.tsx:2:1", to:"Page@app/shop/page.tsx:1:1", type:"layout", evidence:"inferred"},
  ]}));
  const short = (id: string) => {
    const {kind, name, domain} = describeId(id);
    return [kind, name, domain];
  };
  expect(short("primary.500")).toEqual(["Primitive","primary.500","primary"]);
  expect(short("--brand")).toEqual(["Token","--brand","--brand"]);
  expect(short("--action")).toEqual(["Role","--action","--action"]);
  expect(short("route:/shop/cart")).toEqual(["Route","/shop/cart","/shop"]);
  expect(short("Root@app/layout.tsx:2:1")).toEqual(["Layout","Root","app"]);
  expect(short("Card@src/features/shop/ui/Card.tsx:2:1")).toEqual(["Component","Card","features/shop"]);
  expect(short("context:[data-theme=\"dark\"]:--ink@a.css:9")).toEqual(["Theme context","--ink · [data-theme=\"dark\"]","[data-theme=\"dark\"]"]);
});
