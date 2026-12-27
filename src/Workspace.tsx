import { Changes } from "./Changes";
import { Contrast } from "./Contrast";
import { Impact } from "./Impact";
import type { StudioEvent } from "./studioProtocol";
import { useState, type ReactNode } from "react";
import { IconContrast2, IconFocus2, IconFolder, IconGitBranch, IconPlus } from "@tabler/icons-react";
import { Modal } from "./Controls";
import { RouteCard } from "./RouteCard";
import { brand, color, steps, type Theme } from "./model";
import { demo, views, type Branch } from "./preferences";
import { tokens, type Draft } from "./draft";

type Translate = (english: string, italian: string) => string;

export function Navigation({ palette, current, branches, switchTo, page, navigate, focus, toggle, language, changeLanguage, appearance, changeAppearance, tr }: {
  appearance: string;
  changeAppearance: (appearance: string) => void;
  palette: ReactNode;
  current: Branch;
  branches: Branch[];
  switchTo: (branch: Branch, fork?: boolean) => void;
  page: string;
  navigate: (page: string) => void;
  focus: boolean;
  toggle: () => void;
  language: string;
  changeLanguage: (language: string) => void;
  tr: Translate;
}) {
  const [dialog, open] = useState("");
  const [name, rename] = useState("");
  const labels = ["Panoramica", "Studio", "Componenti", "Grafo", "Anteprima", "Verifica", "Modifiche"];
  const project = tr("Open project", "Apri progetto");
  const branch = tr("Branch", "Ramo");
  const create = tr("Create design system", "Crea sistema di design");
  const fork = tr("Create branch", "Crea ramo");
  const same = branches.filter(b => b.project === current.project);
  const projects = branches.filter(b => b.branch === "main");
  const value = name.trim();
  const duplicate = dialog === fork ? same.some(b => b.branch === value)
    : projects.some(b => b.project === value);
  function choose(b: Branch, copy = false) {
    open("");
    switchTo(b, copy);
  }
  return (
    <nav className="navigation" aria-label={tr("Workspace", "Area di lavoro")}>
      <button aria-label={project + " · " + current.project} title={current.project} onClick={() => open(project)}>
        <IconFolder /><span>{current.project}</span>
      </button>
      <label className="row branch">
        <IconGitBranch />
        <select aria-label={branch} title={current.branch} value={current.id}
          onChange={e => choose(same.find(b => b.id === e.target.value)!)}>
          {same.map(b => <option key={b.id} value={b.id}>{b.branch}</option>)}
        </select>
      </label>
      <button aria-label={fork} title={fork} onClick={() => { rename(""); open(fork); }}>
        <IconPlus />
      </button>
      <div className="row destinations">
        {views.map((v,i) => <button key={v} aria-current={page === v ? "page" : undefined}
          onClick={() => navigate(v)}>{tr(v,labels[i])}</button>)}
      </div>
      <select className="compact" aria-label={tr("View","Vista")} value={page}
        onChange={e => navigate(e.target.value)}>
        {views.map((v,i) => <option key={v} value={v}>{tr(v,labels[i])}</option>)}
      </select>
      {palette}
      <select className="language" aria-label={tr("Language", "Lingua")} value={language}
        onChange={e => changeLanguage(e.target.value)}>
        <option value="en" label="EN">English</option>
        <option value="it" label="IT">Italiano</option>
      </select>
      <label className="iconSelect" title={tr("Alloy appearance", "Aspetto di Alloy")}>
        <IconContrast2 />
        <select aria-label={tr("Alloy appearance", "Aspetto di Alloy")} value={appearance}
          onChange={e => changeAppearance(e.target.value)}>
          <option value="light">Titanium</option>
          <option value="dark">Graphite</option>
          <option value="contrast">{tr("High Contrast", "Contrasto elevato")}</option>
        </select>
      </label>
      <button aria-label={tr("Focus mode","Modalità concentrazione")} aria-pressed={focus}
        title={tr("Focus mode","Modalità concentrazione")} onClick={toggle}><IconFocus2 /></button>
      {dialog && <Modal title={dialog} close={() => open("")}>
        {dialog === project ? <>
          {projects.map(b => <button className="projectChoice" key={b.id}
            aria-pressed={b.project === current.project}
            onClick={() => choose(b.project === current.project ? current : b)}>
            <IconFolder />{b.project}
          </button>)}
          <button className="solid" onClick={() => {rename(""); open(create);}}>{create}</button>
          <button onClick={() => choose(demo)}>{tr("Explore demo","Esplora demo")}</button>
        </> : <form className="stack" onSubmit={e => {
          e.preventDefault();
          if (!value || duplicate) return;
          choose({ id: crypto.randomUUID(), project: dialog === fork ? current.project : value,
            branch: dialog === fork ? value : "main" }, dialog === fork);
        }}>
          <label className="field">{dialog === fork ? tr("Branch name","Nome ramo") : tr("Project name","Nome progetto")}
            <input required maxLength={100} value={name} onChange={e => rename(e.target.value)} />
          </label>
          {duplicate && <p role="alert">{tr("Name already in use.","Nome già in uso.")}</p>}
          <button className="solid" disabled={!value || duplicate}>{dialog}</button>
        </form>}
      </Modal>}
    </nav>
  );
}

/** The views that also fit in the second pane of Studio. */
export function Contents({ page, t, origin, current, tr }: {
  page: string; t: Theme; origin: Theme; current: Branch; tr: Translate;
}) {
  return page === "Audit" ? <>
    <h2>{tr("Audit","Verifica")}</h2>
    <h3>{tr("Button contrast","Contrasto pulsante")}</h3>
    <Contrast text={color(t,"text-brand-primary")} layers={[color(t,brand)]} />
  </> : <>
    <h2>{tr("Changes","Modifiche")}</h2>
    <Changes key={current.id} branch={current.id} tr={tr} start={tokens(origin)} now={tokens(t)}/>
  </>;
}

export function ProjectView({ back, source, components, workspace, start, change, page, t, origin, selected, current, pick, edit, sample, tr }: {
  /** Edit the sample on aligned Orbit frames. */
  edit?: () => void;
  sample?: (node: string) => ReactNode;
  back?: () => void;
  source?: ReactNode;
  components?: ReactNode;
  workspace?: StudioEvent; start: string; change: (node: string) => void;
  page: string; t: Theme; origin: Theme; selected: string; current: Branch;
  pick: (key:string) => void; tr: Translate;
}) {
  function content() {
    switch (page) {
      case "Overview":
        return <>
          <h2>{tr("Overview","Panoramica")}</h2>
          <p>{current.project} / {current.branch}</p>
          <h3>{t.name}</h3>
          <div className="samples">
            <RouteCard t={t} variant="Standard" dark={false} tr={tr} />
            <RouteCard t={t} variant="Standard" dark tr={tr} />
          </div>
          {edit && <button className="solid" onClick={edit}>{tr("Edit RouteCard in Orbit", "Modifica RouteCard in Orbit")}</button>}
          {[steps(t),t.semantics,Object.keys(t.typography),Object.keys(t.breakpoints)].map((items,i) =>
            <div className="reportRow" key={i}>
              {tr(["Colors","Roles","Typography","Breakpoints"][i],["Colori","Ruoli","Tipografia","Punti di interruzione"][i])}
              <b>{items.length.toLocaleString(tr("en","it"))}</b>
            </div>)}
        </>;
      case "Components":
        return components;
      case "Graph": {
        const links = t.semantics.map(s => ({
          from:s.value, to:s.name, type:"alias", evidence:"confirmed", source:{file:t.name},
        }));
        const graph = workspace ? workspace.snapshot : {
          nodes:[...new Set([...steps(t), ...links.flatMap(e => [e.from,e.to])])],
          edges:links, incomplete:[],
        };
        const node = (graph?.nodes.includes(start) && start) || (workspace ? graph?.nodes.find(n => n.startsWith("--")) ?? graph?.nodes[0] : selected);
        return <>
          <h2>{tr("Graph","Grafo")}</h2>
          {source}
          {graph && node ? <Impact graph={graph} start={node} change={change} root={workspace?.root}
            definitions={source ? [] : workspace?.registry?.filter(d => d.kind === "token" && d.name === node) ?? []}
            tr={tr} pick={workspace ? undefined : pick} sample={sample?.(node)} /> :
            <p>{tr("No indexed nodes yet.","Nessun nodo indicizzato.")}</p>}
        </>;
      }
      default:
        return <Contents page={page} current={current} t={t} origin={origin} tr={tr} />;
    }
  }
  return <main className="report">
    {back && <button className="solid" onClick={back}>{tr("Return to inspected element","Torna all’elemento ispezionato")}</button>}
    {!(workspace && page === "Graph") && <button onClick={() => pick(selected)}>{tr("Selection","Selezione")} · {selected}</button>}
    {content()}
  </main>;
}

/** What is being changed, before and after. It stays in the header of every view. */
export function DraftBadge({ draft, more = 0, note, open, tr }: {
  draft: Draft;
  more?: number;
  /** Where a draft that is not part of the theme shows up. */
  note?: string;
  open: () => void;
  tr: Translate;
}) {
  const { token, before, after } = draft;
  const name = token.replace(/^(type|bp):/, "");
  const others = more > 0 ? tr(`${more} more`, `altre ${more}`) : "";
  return <button className="draft" onClick={open} title={note ?? tr("Review changes", "Esamina modifiche")}
    aria-label={[tr("Draft", "Bozza") + " " + name, before + " → " + after, note, others].filter(Boolean).join(" · ")}>
    <code>{name}</code>
    <DraftValue value={before} /> → <DraftValue value={after} />
    {note && <small>{note}</small>}
    {more > 0 && <small>+{more}</small>}
  </button>;
}

function DraftValue({ value }: { value: string }) {
  const paint = CSS.supports("color", value);
  return <>
    {paint && <i className="chip" style={{ background: value }} />}
    <code className={paint ? "draftColor" : "draftText"}>{value}</code>
  </>;
}

export function Divider({ side, label, value, change }: {
  side: "left" | "right" | "split";
  label: string;
  value: number;
  change: (width: number) => void;
}) {
  const right = side === "right", split = side === "split";
  const [min, max] = { left: [220, 330], right: [270, 380], split: [30, 70] }[side];
  const clamp = (n: number) => change(Math.round(Math.min(max, Math.max(min, n))));
  return (
    <div role="separator" aria-orientation="vertical" aria-label={label}
      aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
      aria-valuetext={value + (split ? " %" : " px")} tabIndex={0} className={"resize " + side}
      onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const bounds = e.currentTarget.parentElement!.getBoundingClientRect();
        clamp(right ? bounds.right - e.clientX
          : (e.clientX - bounds.left) / (split ? bounds.width / 100 : 1));
      }}
      onKeyDown={e => {
        if (e.key === "Home") change(min);
        else if (e.key === "End") change(max);
        else if (e.key === "ArrowRight" || e.key === "ArrowLeft")
          clamp(value + ((e.key === "ArrowRight") !== right ? 1 : -1) * (split ? 5 : 10));
        else return;
        e.preventDefault();
      }}
    />
  );
}
