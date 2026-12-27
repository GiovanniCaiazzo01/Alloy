import { lazy, Suspense } from "react";
import { useText } from "./language";
import { color, type Theme } from "./model";
import { RouteCard } from "./RouteCard";
import type { Definition } from "./studioProtocol";

const Scene = lazy(() => import("./Scene"));
type Translate = (english: string, italian: string) => string;

/** The component and scene chosen elsewhere in Studio, painted with the current theme. */
export function SceneSample({ t, component, scene, narrow, node, pick, tr }: {
  t: Theme; component: string; scene: string; narrow: boolean; node: string; pick: (key: string) => void; tr: Translate;
}) {
  const txt = useText();
  const value = color(t, node);
  return <>
    <h3>{component === "RouteCard" && component + " · "}{txt(scene)}</h3>
    {value && <p className="row"><i className="chip" style={{ background: value }} /><span className="numeric">{node} {value}</span></p>}
    {component === "RouteCard" && <RouteCard t={t} variant="Standard" dark={false} tr={tr} />}
    <Suspense fallback={<p>{txt("Loading scene…")}</p>}>
      <Scene t={t} scene={scene} narrow={narrow} inspect pick={pick} />
    </Suspense>
    <p>{tr("The component and scene open in Studio. Select a part of the scene to edit it.",
      "Il componente e la scena aperti in Studio. Seleziona una parte della scena per modificarla.")}</p>
  </>;
}

/** Follow whole-value references. Partial ones need the browser's cascade. */
function resolve(item: Definition, registry: Definition[]) {
  const seen = new Set<string>();
  let value = item.range?.value.trim() ?? "";
  for (;;) {
    const name = /^var\(\s*(--[^\s,)]+)\s*\)$/.exec(value)?.[1];
    if (!name || seen.has(name)) return value;
    seen.add(name);
    const found = registry.filter(d => d.name === name && d.range);
    const next = found.find(d => d.context === item.context) ?? (found.length === 1 ? found[0] : undefined);
    if (!next) return value;
    value = next.range!.value.trim();
  }
}

/** Indexed values of a project token. Studio does not run project code to show it. */
export function TokenSample({ registry = [], node, openOrbit, tr }: {
  registry?: Definition[]; node: string; openOrbit: () => void; tr: Translate;
}) {
  const items = registry.filter(item => item.kind === "token" && item.name === node && item.range);
  return <>
    <h3>{tr("Indexed value","Valore indicizzato")}</h3>
    {items.map((item, i) => {
      const value = resolve(item, registry);
      return <div className="impactValue" key={i}>
        {CSS.supports("color", value) && !value.includes("var(") && <i style={{ background: value }} />}
        <code>{item.range!.value}{value !== item.range!.value.trim() && " = " + value}</code>
        <small>{item.context || ":root"} · {item.source.file}</small>
      </div>;
    })}
    {!items.length && <p>{tr("No value is indexed for this node.","Nessun valore indicizzato per questo nodo.")}</p>}
    <p>{tr("Open a local page in Orbit to see it rendered.","Apri una pagina locale in Orbit per vederlo applicato.")}</p>
    <button className="solid" onClick={openOrbit}>{tr("Open Orbit","Apri Orbit")}</button>
  </>;
}
