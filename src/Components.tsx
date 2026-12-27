import { useState, type ReactNode } from "react";
import { IconSearch } from "@tabler/icons-react";
import { brand, color, type Theme } from "./model";
import { RouteCard } from "./RouteCard";
import { parts, samples, variants, type Part } from "./samples";
import { Segments, StudioTable } from "./Studio";
import type { Definition } from "./studioProtocol";
import styles from "./Components.module.css";

type Translate = (english: string, italian: string) => string;
/** A definition from the project, or the name of a sample. */
export type Choice = Definition | string;

const limit = 100;

export function Components({ t, registry, component, choose, source, selected, pick, tr }: {
  t: Theme;
  registry?: Definition[];
  component: Choice;
  choose: (component: Choice) => void;
  /** Location of the chosen project component. */
  source?: ReactNode;
  selected: string;
  pick: (key: string) => void;
  tr: Translate;
}) {
  const [query, search] = useState("");
  const [paper, turn] = useState("light");
  const names: Record<string, string> = {
    "Primary button": tr("Primary button", "Pulsante principale"),
    "Text styles": tr("Text styles", "Stili di testo"),
  };
  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const project = registry?.filter(item => item.kind === "component") ?? [];
  const found = project.filter(item => matches(item.name + " " + item.source.file));
  const shown = samples.filter(name => matches(names[name] ?? name));
  const own = typeof component === "string" ? undefined : component;
  const title = typeof component === "string" ? names[component] ?? component : component.name;

  const row = (key: string, item: Choice, name: string, note?: string) =>
    <li key={key}>
      <button className="item" aria-pressed={component === item} onClick={() => choose(item)}>
        <span>{name}{note && <small>{note}</small>}</span>
      </button>
    </li>;

  return <div className={styles.atelier}>
    <section className={styles.list} aria-label={tr("Component library", "Libreria componenti")}>
      <h2>{tr("Components", "Componenti")}</h2>
      <label className="search">
        <IconSearch aria-hidden />
        <input type="search" value={query} onChange={e => search(e.target.value)}
          aria-label={tr("Search components", "Cerca componenti")}
          placeholder={tr("Search components", "Cerca componenti")} />
      </label>
      <div className={styles.results}>
        {found.length > 0 && <>
          <h3>{tr("Project", "Progetto")}</h3>
          <ul>{found.slice(0, limit).map((item, i) => row("project " + i, item, item.name, item.source.file))}</ul>
        </>}
        {shown.length > 0 && <>
          <h3>{tr("Samples", "Esempi")}</h3>
          <ul>{shown.map(name => row(name, name, names[name] ?? name))}</ul>
        </>}
      </div>
      <p role="status">{found.length > limit
        ? tr(`Showing ${limit} of ${found.length}. Search to narrow the list.`, `${limit} di ${found.length} visibili. Cerca per restringere l’elenco.`)
        : !found.length && !shown.length && tr("No component has that name.", "Nessun componente ha questo nome.")}</p>
    </section>

    <section className={styles.variants} aria-label={title}>
      <div className={styles.head}>
        <h3>{title}</h3>
        {component === "RouteCard" && <Segments title={tr("Sample background", "Sfondo dell’esempio")} value={paper} onChange={turn}
          options={[{ value: "light", label: tr("Light", "Chiaro") }, { value: "dark", label: tr("Dark", "Scuro") }]} />}
      </div>
      {component === "RouteCard" && variants.map(variant => <div key={variant}>
        <h4>{tr(variant, { Standard: "Standard", Saved: "Salvato", Closed: "Chiuso", Compact: "Compatto" }[variant])}</h4>
        <RouteCard t={t} variant={variant} dark={paper === "dark"} tr={tr} />
      </div>)}
      {component === "Primary button" && <button className="solid"
        style={{ background: color(t, brand) ?? undefined, color: color(t, "text-brand-primary") ?? undefined }}
        onClick={() => pick(brand)}>{tr("Edit background", "Modifica sfondo")}</button>}
      {component === "Text styles" && <div className={styles.wide}>
        {["title-large", "body", "caption"].filter(key => t.typography[key]).map(key =>
          <button key={key} className="reportRow" onClick={() => pick("type:" + key)}>
            <span style={{ ...t.typography[key], fontFamily: `"${t.fontFamily}", Inter, sans-serif` }}>{key}</span>
            <code>{t.typography[key].size}</code>
          </button>)}
      </div>}
      {own && <Variants key={own.source.file + own.name} item={own} tr={tr} />}
    </section>

    <aside className={styles.details} aria-label={tr("Component details", "Dettagli componente")}>
      {source}
      {(component === "RouteCard" || component === "Primary button") &&
        <Roles t={t} shown={component === "RouteCard" ? parts : parts.slice(0, 2)} selected={selected} pick={pick} tr={tr} />}
      {component === "RouteCard" && <p>{tr(
        "Closed has no filled button. Compact uses the brand color only for the status mark.",
        "Chiuso non ha il pulsante pieno. Compatto usa il colore del marchio solo per il segno di stato.")}</p>}
      {component === "Text styles" && <p>{tr("Select a style to edit it in Studio.", "Seleziona uno stile per modificarlo in Studio.")}</p>}
    </aside>
  </div>;
}

function Variants({ item, tr }: { item: Definition; tr: Translate }) {
  const axes = [
    ...Object.entries(item.variants ?? {}).map(([name, values]) => ({ name, values, inferred: false })),
    ...Object.entries(item.inferred ?? {}).map(([name, values]) => ({ name, values, inferred: true })),
  ];
  return <div className={styles.wide}>
    {axes.length ? <StudioTable title={tr("Variants", "Varianti")}>
      <thead><tr>
        <th scope="col">{tr("Variant", "Variante")}</th><th scope="col">{tr("Values", "Valori")}</th>
      </tr></thead>
      <tbody>{axes.map(({ name, values, inferred }) => <tr key={name + inferred}>
        <th scope="row"><code>{name}</code>{inferred && <small> {tr("Inferred", "Dedotto")}</small>}</th>
        <td>{values.join(", ")}</td>
      </tr>)}</tbody>
    </StudioTable> : <p>{tr("No variants found in the source.", "Nessuna variante trovata nel codice.")}</p>}
    <p>{tr("This list comes from the source. To see the component rendered, open its page in Orbit.",
      "L’elenco proviene dal codice. Per vedere il componente, apri la sua pagina in Orbit.")}</p>
  </div>;
}

function Roles({ t, shown, selected, pick, tr }: {
  t: Theme; shown: Part[]; selected: string; pick: (key: string) => void; tr: Translate;
}) {
  const rows = shown.map(part => {
    const value = t.semantics.find(role => role.name === part.role)?.value;
    return { ...part, value, uses: part.role === selected || value === selected };
  });
  const uses = rows.some(row => row.uses);
  return <>
    <h3>{uses ? tr("Uses ", "Usa ") : tr("Does not use ", "Non usa ")}<code>{selected}</code></h3>
    <ul className={styles.roles}>{rows.map(({ name, role, value, uses }) => {
      const shade = color(t, role);
      return <li key={name[0]} data-selected={uses || undefined}>
        <span>{tr(...name)}</span>
        {value ? <button onClick={() => pick(role)} aria-label={tr("Edit ", "Modifica ") + role + " · " + tr(...name)}>
          <code>{role}</code>
        </button> : <span>{tr("Role missing", "Ruolo mancante")}</span>}
        {value && <code className={styles.value}><i className="chip" style={{ background: shade ?? undefined }} />
          {value}{shade !== value && " " + shade}</code>}
      </li>;
    })}</ul>
  </>;
}
