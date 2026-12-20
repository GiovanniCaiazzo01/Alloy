import { useLayoutEffect, useRef, useState } from "react";
import { List, Network, Minus, Plus, RotateCcw } from "lucide-react";
import { EditorLink } from "./Palette";
import { impact, type Path } from "./impactPaths";
import type { Definition, Site, Snapshot } from "./studioProtocol";
import "./impact.css";

type Translate = (en: string, it: string) => string;

function Location({site, root, tr}: {site: Site; root?: string; tr: Translate}) {
  const {file, line, column, byteStart, byteEnd} = site;
  return <>
    <div className="impactLocation">
      <code>{file}{line ? ":" + line + (column ? ":" + column : "")
        : byteStart != null ? " · bytes " + byteStart + "–" + byteEnd : ""}</code>
      {root && line && column && <EditorLink root={root} source={{file,line,column}}
        label={tr("Open in VS Code","Apri in VS Code")} />}
    </div>
    {site.selectorReference && <Location site={site.selectorReference} root={root} tr={tr} />}
  </>;
}

function Evidence({path, root, tr, reverse, pick}: {
  path: Path; root?: string; tr: Translate; reverse: boolean; pick?: (id: string) => void;
}) {
  return <section className="impactEvidence" aria-label={tr("Path evidence","Prove del percorso")}>
    <h3>{tr("Path evidence","Prove del percorso")}</h3>
    {path.group === "cycles" && <p>{tr("Cycle stops at","Il ciclo termina su")} {path.nodes.at(-1)}</p>}
    {path.issues.map((issue,i) => <div key={i}>
      <strong>{issue.node && issue.node + " · "}{issue.reason}</strong>
      {issue.source && <Location site={issue.source} root={root} tr={tr} />}
    </div>)}
    <ol>
      {path.edges.map((edge,i) => <li key={i}>
        <strong>{path.nodes[i]} {reverse ? "←" : "→"} {path.nodes[i+1]}</strong>
        <p>{edge.type} · {edge.evidence}</p>
        {edge.source && <Location site={edge.source} root={root} tr={tr} />}
        {edge.additionalSources?.map((site,j) => <Location key={j} site={site} root={root} tr={tr} />)}
        {pick && !path.nodes[i+1].startsWith("#") && <button onClick={() => pick(path.nodes[i+1])}>{tr("Edit","Modifica")} {path.nodes[i+1]}</button>}
      </li>)}
    </ol>
    {!path.edges.length && !path.issues.length && <p>{tr("No links in this direction.","Nessun collegamento in questa direzione.")}</p>}
  </section>;
}

function shortName(node: string) {
  return node.startsWith("context:") ? node : node.split("@")[0];
}

export function Impact({graph, start, change, root, definitions, tr, pick}: {
  graph: Snapshot; start: string; change: (node: string) => void; root?: string;
  definitions: Definition[]; tr: Translate; pick?: (id: string) => void;
}) {
  const [list, setList] = useState(false);
  const [reverse, setReverse] = useState(false);
  const [query, search] = useState("");
  const [group, filter] = useState("");
  const [zoom, scale] = useState(100);
  const [selection, select] = useState("");
  const evidence = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const position = useRef({left:0,top:0});
  useLayoutEffect(() => {
    viewport.current?.scrollTo(list ? {left:0,top:0} : position.current);
    if (list) viewport.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:"nearest"});
  }, [list]);
  const drag = useRef<{x:number; y:number; left:number; top:number} | null>(null);
  const groups = {
    paths: tr("Paths","Percorsi"), incomplete: tr("Incomplete","Incompleti"), cycles: tr("Cycles","Cicli"),
  };
  const rows = impact(graph,start,reverse);
  const needle = query.trim().toLowerCase();
  const results = rows.filter(path =>
    (!group || path.group === group || (group === "incomplete" && path.issues.length)) &&
    (!needle || [...path.nodes, ...path.edges.flatMap(e => [e.type,e.evidence,e.source?.file]),
      ...path.issues.flatMap(i => [i.reason,i.source?.file])].some(s => s?.toLowerCase().includes(needle))));
  const id = (path: Path) => JSON.stringify([path.nodes,path.edges.map(e => [e.type,e.evidence])]);
  const active = results.find(p => id(p) === selection) ?? results[0];
  const arrow = reverse ? "←" : "→";
  function label(path: Path) {
    return path.nodes.map((node,i) => {
      const edge = path.edges[i-1];
      return [zoom >= 100 && edge?.type, edge && arrow, node,
        zoom >= 125 && edge?.evidence].filter(Boolean).join(" ");
    }).join(" ") || tr("Workspace gaps","Lacune del progetto");
  }
  function reset() {
    position.current = {left:0,top:0};
    viewport.current?.scrollTo(0,0);
    scale(100);
  }

  return <section className="impact" aria-label={tr("Impact explorer","Esplora impatto")}>
    <div className="impactControls">
      <label>{tr("Start node","Nodo iniziale")}
        <select value={start} onChange={e => {change(e.target.value); reset();}}>
          {[...new Set([start,...graph.nodes])].map(node => <option key={node} value={node} label={node} />)}
        </select>
      </label>
      <label>{tr("Direction","Direzione")}
        <select value={reverse ? "reverse" : "forward"} onChange={e => {setReverse(e.target.value === "reverse"); reset();}}>
          <option value="forward">{tr("Consumers","Utilizzatori")}</option>
          <option value="reverse">{tr("Dependencies","Dipendenze")}</option>
        </select>
      </label>
      <label>{tr("Filter paths","Filtra percorsi")}
        <input type="search" value={query} onChange={e => search(e.target.value)} />
      </label>
      <label>{tr("Result type","Tipo di risultato")}
        <select value={group} onChange={e => filter(e.target.value)}>
          <option value="">{tr("All results","Tutti i risultati")}</option>
          {Object.entries(groups).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
    </div>
    <div className="impactTools">
      <button aria-pressed={!list} onClick={() => setList(false)}><Network />{tr("Map","Mappa")}</button>
      <button aria-pressed={list} onClick={() => {
        const el = viewport.current;
        if (!list && el) position.current = {left:el.scrollLeft,top:el.scrollTop};
        setList(true);
      }}><List />{tr("List","Elenco")}</button>
      <span role="status">{results.length} / {rows.length}</span>
      {active && <button onClick={() => evidence.current?.focus()}>{tr("View evidence","Mostra prove")} ↓</button>}
      {!list && <div className="row">
        <button aria-label={tr("Zoom out","Riduci")} disabled={zoom <= 75} onClick={() => scale(zoom-25)}><Minus /></button>
        {zoom}%
        <button aria-label={tr("Zoom in","Ingrandisci")} disabled={zoom >= 150} onClick={() => scale(zoom+25)}><Plus /></button>
        <button aria-label={tr("Reset view","Ripristina vista")} onClick={reset}><RotateCcw /></button>
      </div>}
    </div>
    {!active && <p role="status">{tr("No matching paths.","Nessun percorso corrispondente.")}</p>}
    <div className={list ? "impactList" : "impactMap"} ref={viewport}
      onPointerDown={e => {
        if (list || e.pointerType !== "mouse" || e.button !== 0) return;
        drag.current = {x:e.clientX,y:e.clientY,left:e.currentTarget.scrollLeft,top:e.currentTarget.scrollTop};
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!d || e.buttons !== 1) return;
        const dx = e.clientX-d.x, dy = e.clientY-d.y;
        if (Math.hypot(dx,dy) < 3 && !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.scrollTo(d.left-dx,d.top-dy);
      }}
      onPointerLeave={() => {drag.current = null;}}
      onPointerCancel={() => {drag.current = null;}}
      onPointerUp={() => {drag.current = null;}}>
      <div style={{fontSize:list ? undefined : zoom + "%"}}>
        {Object.entries(groups).map(([key,name]) => {
          const paths = results.filter(path => path.group === key);
          return paths.length > 0 && <section key={key}>
            <h3>{name} · {paths.length}</h3>
            <ol>
              {paths.map(path => <li key={id(path)}>
                <button aria-pressed={active === path} onClick={() => select(id(path))}>
                  {list || !path.nodes.length ? label(path) : path.nodes.map((node,i) =>
                    <span className="impactStep" key={i}>
                      {i > 0 && <span className="impactEdge">{zoom >= 100 && path.edges[i-1].type}<b>{arrow}</b></span>}
                      <span className="impactNode" title={node}>{zoom >= 125 ? node : shortName(node)}
                        {zoom >= 125 && i > 0 && <small>{path.edges[i-1].evidence}</small>}
                      </span>
                    </span>)}
                </button>
              </li>)}
            </ol>
          </section>;
        })}
      </div>
    </div>
    {definitions.map((item,i) => <div key={i}>
      <strong>{item.name} {item.context}</strong>
      <Location site={item.source} root={root} tr={tr} />
    </div>)}
    {active && <div ref={evidence} tabIndex={-1}>
      <Evidence path={active} root={root} tr={tr} reverse={reverse} pick={pick} />
    </div>}
  </section>;
}
