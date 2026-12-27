import { useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { IconMinus, IconPlus, IconRotate, IconX } from "@tabler/icons-react";
import { EditorLink } from "./Palette";
import { Segments } from "./Studio";
import { arrange, between, connect, describer, impact, shortest,
  type Impact as Result, type Kind, type Line, type Pair, type Step } from "./impactPaths";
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

const italian: Record<string, string> = {
  Primitive: "Primitiva", Role: "Ruolo", Token: "Token", Color: "Colore", "Theme context": "Contesto tema",
  Component: "Componente", Layout: "Layout", "Route file": "File di route", Route: "Route",
  confirmed: "confermato", observed: "osservato", inferred: "dedotto", unknown: "sconosciuto",
};
const evidences = ["confirmed", "observed", "inferred", "unknown"];
/** The least certain evidence decides how a line looks. */
function certainty(steps: Step[]) {
  return evidences[Math.max(...steps.map(({edge}) => {
    const rank = evidences.indexOf(edge.evidence);
    return rank < 0 ? 3 : rank;
  }))];
}

function Steps({steps, root, tr, pick}: {
  steps: Step[]; root?: string; tr: Translate; pick?: (id: string) => void;
}) {
  return <ol>
    {steps.map(({edge, from, to}, i) => <li key={i}>
      <div>
        <strong>{from} {edge.from === from ? "→" : "←"} {to}</strong>
        <p>{edge.type} · {tr(edge.evidence, italian[edge.evidence] ?? edge.evidence)}</p>
      </div>
      <div>
        {edge.source ? <Location site={edge.source} root={root} tr={tr} />
          : <p>{tr("No source location","Nessuna posizione nel codice")}</p>}
        {edge.additionalSources?.map((site,j) => <Location key={j} site={site} root={root} tr={tr} />)}
      </div>
      {pick && !to.startsWith("#") && <button onClick={() => pick(to)}>{tr("Edit","Modifica")} {to}</button>}
    </li>)}
  </ol>;
}

function Evidence({result, active, name, root, tr, pick}: {
  result: Result; active: string; name: string; root?: string; tr: Translate; pick?: (id: string) => void;
}) {
  const steps = between(result, active);
  // A widely shared node can have hundreds of links. Lead with one full path.
  const lead = steps.length > 12 ? shortest(steps, result.start, active) : steps;
  const rest = steps.filter(step => !lead.includes(step));
  const issues = [...new Set([...steps.flatMap(step => [step.from, step.to]), active])]
    .flatMap(node => result.issues.get(node) ?? []);
  const cycle = result.cycles.get(active);
  return <section className="impactEvidence" aria-label={tr("Path evidence","Prove del percorso")}>
    <h3>{tr("Evidence for","Prove per")} {name}</h3>
    {cycle && <p>{tr("In a cycle with","In un ciclo con")} {cycle.filter(id => id !== active).join(", ") || tr("itself","sé stesso")}</p>}
    {issues.map((issue,i) => <div key={i}>
      <strong>{issue.node} · {issue.reason}</strong>
      {issue.source && <Location site={issue.source} root={root} tr={tr} />}
    </div>)}
    <Steps steps={lead} root={root} tr={tr} pick={pick} />
    {rest.length > 0 && <details key={active}>
      <summary>{tr("Other links on the way","Altri collegamenti lungo il percorso")} · {rest.length}</summary>
      <Steps steps={rest} root={root} tr={tr} pick={pick} />
    </details>}
    {!steps.length && !issues.length && <p>{tr("No links in this direction.","Nessun collegamento in questa direzione.")}</p>}
  </section>;
}

const phone = matchMedia("(max-width: 600px)");
function usePhone() {
  return useSyncExternalStore(update => {
    phone.addEventListener("change", update);
    return () => phone.removeEventListener("change", update);
  }, () => phone.matches);
}

/** A node, or every node of one kind in one area while zoomed out. */
type Unit = {id: string; kind: Kind; name: string; detail?: string; members: string[]; group: boolean};
type Link = Pair & {steps: Step[]};
const zooms = [50, 75, 100, 125, 150];
/** Start from groups above this many nodes. */
const crowded = 80;
const outside = "unaffected";

export function Impact({graph, start, change, root, definitions, tr, pick, sample}: {
  graph: Snapshot; start: string; change: (node: string) => void; root?: string;
  definitions: Definition[]; tr: Translate; pick?: (id: string) => void; sample?: ReactNode;
}) {
  const small = usePhone();
  const [layout, setLayout] = useState<"map" | "list">();
  const list = (layout ?? (small ? "list" : "map")) === "list";
  const [reverse, setReverse] = useState(false);
  const [query, search] = useState("");
  const [group, filter] = useState("");
  const [scale, setScale] = useState<number>();
  const [opened, open] = useState<string[]>([]);
  const [selection, select] = useState("");
  const [cursor, moveCursor] = useState("");
  const evidence = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const position = useRef({left:0,top:0});
  const pending = useRef("");
  const drag = useRef<{x:number; y:number; left:number; top:number} | null>(null);
  useLayoutEffect(() => {
    viewport.current?.scrollTo(list ? {left:0,top:0} : position.current);
    if (list) viewport.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:"nearest"});
  }, [list]);
  function find(id: string) {
    return viewport.current?.querySelector<HTMLElement>(`[data-unit="${CSS.escape(id)}"]`);
  }
  // Opening or closing a group replaces the focused button.
  useLayoutEffect(() => {
    if (!pending.current) return;
    find(pending.current)?.focus();
    pending.current = "";
  });

  const describe = describer(graph);
  const result = impact(graph,start,reverse);
  const needle = query.trim().toLowerCase();
  const incoming = new Map<string, Step[]>();
  for (const step of result.steps) {
    const steps = incoming.get(step.to);
    if (steps) steps.push(step);
    else incoming.set(step.to, [step]);
  }
  const has = (...texts: (string | undefined)[]) => !needle || texts.some(text => text?.toLowerCase().includes(needle));
  const matches = result.nodes.filter(id => {
    const issues = result.issues.get(id) ?? [];
    if (group === "incomplete" ? !issues.length : group === "cycles" ? !result.cycles.has(id)
      : group === "paths" && (issues.length || result.cycles.has(id))) return false;
    return has(id, describe(id).kind, ...issues.flatMap(issue => [issue.reason, issue.source?.file]),
      ...(incoming.get(id) ?? []).flatMap(({edge}) => [edge.type, edge.evidence, edge.source?.file]));
  });
  const visible = connect(result, matches);
  const zoom = scale ?? (visible.length > crowded ? 50 : 100);
  const isRoute = (id: string) => id.startsWith("route:");
  // Prefer nodes named by the search over nodes whose evidence mentions it.
  const named = matches.filter(id => id.toLowerCase().includes(needle));
  const best = [named, matches].flatMap(ids => [ids.find(isRoute), ids.find(id => id !== start)]).find(Boolean) ?? matches[0];
  const active = visible.includes(selection) ? selection : best;

  const domains = new Map<string, string[]>();
  const key = (id: string) => {
    const {kind, domain} = describe(id);
    return kind + " " + domain;
  };
  if (zoom <= 50) for (const id of visible) if (id !== start) {
    const members = domains.get(key(id));
    if (members) members.push(id);
    else domains.set(key(id), [id]);
  }
  const names = new Map<string, number>();
  for (const id of visible) names.set(describe(id).name, (names.get(describe(id).name) ?? 0) + 1);
  const units = new Map<string, Unit>();
  const unitOf = new Map<string, string>();
  for (const id of visible) {
    const {kind, name, domain, file} = describe(id);
    const members = domains.get(key(id)) ?? [];
    const grouped = id !== start && members.length > 1 && !opened.includes(key(id));
    const unit = grouped ? key(id) : id;
    unitOf.set(id, unit);
    if (!units.has(unit)) units.set(unit, grouped ? {id:unit,kind,name:domain,members,group:true}
      : {id,kind,name,members:[id],group:false,detail:list || zoom >= 125 ? file
        : names.get(name)! > 1 ? file?.split("/").at(-2) : undefined});
  }
  const joined = new Map<string, Link>();
  for (const step of result.steps) {
    const from = unitOf.get(step.from), to = unitOf.get(step.to);
    if (!from || !to || from === to) continue;
    const pair = JSON.stringify([from,to]);
    const link = joined.get(pair);
    if (link) link.steps.push(step);
    else joined.set(pair, {from,to,steps:[step]});
  }
  const links = [...joined.values()];
  // Say so when gaps in the index mean a missing path proves nothing.
  const certain = !graph.incomplete.length;
  const others = group ? [] : result.unaffected.filter(id => has(id));
  const folded = others.length > 3 && !opened.includes(outside);
  // Widen the boxes for long names, up to a limit that keeps several columns in view.
  const longest = Math.max(...[...units.values()].map(unit => unit.name.length));
  const size = {width:zoom >= 125 ? 17 : Math.min(16, Math.max(12.5, longest * .55 + 2)), height:zoom === 75 ? 3.1 : zoom >= 125 ? 5.4 : 3.9, gapX:4.2, gapY:1};
  const drawing = arrange([...units.keys()], links, size, folded ? [outside] : others);
  const shown = drawing.boxes.filter(box => units.has(box.id))
    .sort((a,b) => a.column - b.column || a.y - b.y);
  const focusable = units.has(cursor) || cursor === outside && folded ? cursor
    : (active && unitOf.get(active)) ?? shown[0]?.id;
  const trail = new Set(active ? between(result, active) : []);
  const present = evidences.filter(level => result.steps.some(step => certainty([step]) === level));

  const kindName = (kind: Kind) => tr(kind, italian[kind]);
  function via(id: string) {
    const steps = links.filter(link => link.to === id).flatMap(link => link.steps);
    if (!steps.length) return "";
    const list = (values: string[]) => [...new Set(values)];
    const from = list(links.filter(link => link.to === id).map(link => units.get(link.from)!.name));
    return [list(steps.map(({edge}) => edge.type)).join(", "),
      list(steps.map(({edge}) => tr(edge.evidence, italian[edge.evidence] ?? edge.evidence))).join(", "),
      tr("via ","tramite ") + from.slice(0,3).join(", ") + (from.length > 3 ? " +" + (from.length-3) : "")].join(" · ");
  }
  function reset() {
    position.current = {left:0,top:0};
    viewport.current?.scrollTo(0,0);
    setScale(undefined);
    open([]);
  }
  function rescale(by: number) {
    const next = zooms[zooms.indexOf(zoom) + by];
    if (next) setScale(next);
  }
  function choose(unit: Unit) {
    if (unit.group) {
      open([...opened, unit.id]);
      pending.current = active && unit.members.includes(active) ? active : unit.members[0];
    } else select(unit.id);
  }
  function close(id: string) {
    open(opened.filter(other => other !== id));
    pending.current = id;
  }
  function jump() {
    const id = best;
    if (!id) return;
    select(id);
    if (units.get(unitOf.get(id)!)?.group) open([...opened, key(id)]);
    pending.current = id;
    moveCursor(id);
  }
  function press(e: KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const id = (e.target as HTMLElement).dataset.unit;
    const zoomed = {"+":1, "=":1, "-":-1}[e.key];
    if (zoomed) rescale(zoomed);
    else if (e.key === "0") reset();
    else if (!id) return;
    else if (e.key === "Escape" && units.has(id) && opened.includes(key(id))) close(key(id));
    else {
      const at = shown.findIndex(box => box.id === id);
      const box = shown[at];
      const beside = (step: number) => list ? shown[at+step]
        : shown[at+step]?.column === box?.column ? shown[at+step] : undefined;
      const linked = (from: "from" | "to", to: "from" | "to") => {
        const ends = links.filter(link => link[from] === id);
        return shown.find(other => other.id === (ends.find(link => link.steps.some(step => trail.has(step))) ?? ends[0])?.[to]);
      };
      const next = {
        ArrowUp: () => beside(-1), ArrowDown: () => beside(1),
        ArrowLeft: () => linked("to","from"), ArrowRight: () => linked("from","to"),
        Home: () => shown[0], End: () => shown.at(-1),
      }[e.key];
      if (!next) return;
      const target = next();
      if (target) find(target.id)?.focus();
    }
    e.preventDefault();
  }
  function trace({points, back}: Line<Link>) {
    const {width, height, gapX} = size;
    const [first, end] = [points[0], points.at(-1)!];
    if (back) {
      const drop = Math.max(first.y, end.y) + height / 2 + 1.6;
      return `M${first.x+width/2} ${first.y+height/2}C${first.x+width/2} ${drop} ${end.x+width/2} ${drop} ${end.x+width/2} ${end.y+height/2}`;
    }
    return points.slice(1).map((to, i) => {
      const from = points[i], x = from.x + width, bend = gapX / 2;
      return `${i ? "L" : "M"}${x} ${from.y}C${x+bend} ${from.y} ${to.x-bend} ${to.y} ${to.x} ${to.y}`;
    }).join("");
  }

  const routes = result.nodes.filter(id => isRoute(id) && id !== start).length;
  const count = routes || result.nodes.length - 1;
  const title = reverse
    ? count === 1 && !routes ? tr(`${start} depends on one node`,`${start} dipende da un nodo`)
      : tr(`${start} depends on ${result.nodes.length-1} nodes`,`${start} dipende da ${result.nodes.length-1} nodi`)
    : routes ? count === 1 ? tr(`One route follows ${start}`,`Una route segue ${start}`)
      : tr(`${count} routes follow ${start}`,`${count} route seguono ${start}`)
    : count === 1 ? tr(`One node follows ${start}`,`Un nodo segue ${start}`)
      : tr(`${count} nodes follow ${start}`,`${count} nodi seguono ${start}`);
  const absent = certain ? tr("Not affected","Non interessata") : tr("No path found","Nessun percorso trovato");

  const items = shown.map(box => {
    const unit = units.get(box.id)!;
    const holds = active !== undefined && unit.members.includes(active);
    const marks = [
      unit.members.some(id => result.issues.has(id)) && tr("Incomplete","Incompleto"),
      unit.members.some(id => result.cycles.has(id)) && tr("Cycle","Ciclo"),
    ].filter(Boolean);
    const link = list || zoom >= 125 ? via(box.id) : "";
    return <li key={box.id} style={list ? {paddingLeft:`calc(${box.column} * var(--indent))`}
      : {left:box.x+"em",top:box.y+"em",width:size.width+"em"}}>
      <button className={"impactNode" + (unit.group ? " group" : "") + (holds ? " holds" : "")} title={unit.group ? undefined : box.id}
        data-unit={box.id} style={list ? undefined : {height:size.height+"em"}}
        tabIndex={box.id === focusable ? 0 : -1} onFocus={() => moveCursor(box.id)}
        aria-pressed={unit.group ? undefined : box.id === active} aria-expanded={unit.group ? false : undefined}
        onClick={() => choose(unit)}>
        <span>{unit.name}</span>
        {(list || zoom !== 75 || unit.group) && <small>{[kindName(unit.kind) + (unit.group ? " × " + unit.members.length : ""),
          ...marks, unit.detail].filter(Boolean).join(" · ")}</small>}
        {link && <small>{link}</small>}
      </button>
    </li>;
  });
  const quiet = drawing.boxes.filter(box => !units.has(box.id)).map(box =>
    <li key={box.id} style={list ? undefined : {left:box.x+"em",top:box.y+"em",width:size.width+"em"}}>
      {box.id === outside ? <button className="impactNode off" data-unit={outside} aria-expanded={false}
        tabIndex={focusable === outside || list ? 0 : -1} onFocus={() => moveCursor(outside)}
        style={list ? undefined : {height:size.height+"em"}} onClick={() => open([...opened,outside])}>
        <span>{others.length} {tr("routes","route")}</span><small>{absent}</small>
      </button> : <div className="impactNode off" style={list ? undefined : {height:size.height+"em"}}>
        <span>{describe(box.id).name}</span><small>{absent}</small>
      </div>}
    </li>);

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
        <input type="search" value={query} onChange={e => search(e.target.value)}
          onKeyDown={e => {if (e.key === "Enter") jump();}} />
      </label>
      <label>{tr("Result type","Tipo di risultato")}
        <select value={group} onChange={e => filter(e.target.value)}>
          <option value="">{tr("All results","Tutti i risultati")}</option>
          <option value="paths">{tr("Paths","Percorsi")}</option>
          <option value="incomplete">{tr("Incomplete","Incompleti")}</option>
          <option value="cycles">{tr("Cycles","Cicli")}</option>
        </select>
      </label>
    </div>
    <div className={"impactSplit" + (sample ? " sampled" : "")}>
      <div className="impactField">
        <h3>{title}</h3>
        <div className="impactTools">
          <Segments title={tr("Graph layout","Vista del grafo")} value={list ? "list" : "map"}
            options={[{value:"map",label:tr("Map","Mappa")},{value:"list",label:tr("List","Elenco")}]}
            onChange={next => {
              const el = viewport.current;
              if (!list && el) position.current = {left:el.scrollLeft,top:el.scrollTop};
              setLayout(next === "list" ? "list" : "map");
            }} />
          <span role="status" className="numeric">{matches.length} / {result.nodes.length}</span>
          {active && <button onClick={() => evidence.current?.focus()}>{tr("View evidence","Mostra prove")} ↓</button>}
          <div className="row">
            <button aria-label={tr("Zoom out","Riduci")} disabled={zoom <= zooms[0]} onClick={() => rescale(-1)}><IconMinus /></button>
            <span className="numeric">{zoom}%</span>
            <button aria-label={tr("Zoom in","Ingrandisci")} disabled={zoom >= zooms.at(-1)!} onClick={() => rescale(1)}><IconPlus /></button>
            <button aria-label={tr("Reset view","Ripristina vista")} onClick={reset}><IconRotate /></button>
          </div>
        </div>
        {(zoom <= 50 || opened.includes(outside)) && opened.some(id => id === outside || domains.has(id)) &&
          <div className="impactTools">{opened.filter(id => id === outside || domains.has(id)).map(id => {
            const [first] = domains.get(id) ?? [];
            const name = first ? kindName(describe(first).kind) + " " + describe(first).domain : absent;
            return <button key={id} aria-label={tr("Close group ","Chiudi gruppo ") + name} onClick={() => close(id)}>{name}<IconX /></button>;
          })}</div>}
        {!active && !others.length && <p role="status">{tr("No matching paths.","Nessun percorso corrispondente.")}</p>}
        <div className={list ? "impactList" : "impactMap"} ref={viewport} role="group" tabIndex={0} onKeyDown={press}
          aria-label={list ? tr("Dependency list","Elenco dipendenze") : tr("Dependency map","Mappa dipendenze")}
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
          {list ? <ol>{items}{quiet}</ol> :
            <div style={{fontSize:Math.max(zoom,85) + "%"}}>
              <div className="impactDrawing" style={{width:drawing.width+"em",height:drawing.height+"em"}}>
                <svg aria-hidden="true" viewBox={`0 0 ${drawing.width} ${drawing.height}`}>
                  <defs><marker id="impactArrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth=".75" markerHeight=".75"
                    markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0 8 4 0 8z" /></marker></defs>
                  {drawing.lines.map(line => <path key={line.link.from + " " + line.link.to} d={trace(line)}
                    className={"impactLine " + certainty(line.link.steps) + (line.link.steps.some(step => trail.has(step)) ? " on" : "")}
                    markerEnd={reverse ? undefined : "url(#impactArrow)"} markerStart={reverse ? "url(#impactArrow)" : undefined} />)}
                </svg>
                <ol>{items}{quiet}</ol>
              </div>
            </div>}
        </div>
        <div className="impactLegend">
          {!list && present.map(level => <span key={level}>
            <svg viewBox="0 0 3 1" aria-hidden="true"><path className={"impactLine " + level} d="M0 .5H3" /></svg>
            {tr(level,italian[level])}
          </span>)}
          <small>{tr("Arrow keys move between nodes. Enter selects a node or opens a group, Escape closes the group. + and − zoom, 0 resets.",
            "Le frecce spostano tra i nodi. Invio seleziona un nodo o apre un gruppo, Esc chiude il gruppo. + e − cambiano lo zoom, 0 lo ripristina.")}</small>
        </div>
        {definitions.map((item,i) => <div key={i}>
          <strong>{item.name} {item.context}</strong>
          <Location site={item.source} root={root} tr={tr} />
        </div>)}
        {active && <div ref={evidence} tabIndex={-1}>
          <Evidence result={result} active={active} name={describe(active).name} root={root} tr={tr} pick={pick} />
        </div>}
        {result.gaps.length > 0 && <details>
          <summary>{tr("Workspace gaps","Lacune del progetto")} · {result.gaps.length}</summary>
          {result.gaps.map((gap,i) => <div key={i}>
            <strong>{gap.reason}</strong>
            {gap.source && <Location site={gap.source} root={root} tr={tr} />}
          </div>)}
        </details>}
      </div>
      {sample && <aside className="impactSample" aria-label={tr("Live sample","Campione dal vivo")}>{sample}</aside>}
    </div>
  </section>;
}
