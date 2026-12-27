import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconSearch } from "@tabler/icons-react";
import { CopyButton, Modal } from "./Controls";
import { usePreference, views } from "./preferences";
import type { Definition } from "./studioProtocol";

type Translate = (en: string, it: string) => string;

function address({ source }: Definition) {
  return [source.file, source.line, source.column].join(":");
}

function details(item: Definition, tr: Translate) {
  const format = (map: Definition["variants"]) =>
    Object.entries(map ?? {}).map(([axis, values]) => axis + ": " + values.join(", ")).join(" · ");
  const inferred = format(item.inferred);
  return [item.context, format(item.variants), inferred && tr("Inferred","Dedotto") + " · " + inferred]
    .filter(Boolean).join(" · ");
}

export function EditorLink({root, source, label, opened}: {
  root: string; source: Definition["source"]; label: string; opened?: () => void
}) {
  const { file, line, column } = source;
  const path = [root.replaceAll("\\", "/").replace(/\/$/, ""), file].join("/")
    .split("/").map(encodeURIComponent).join("/");
  return <a className="solid" onClick={opened} href={"vscode://file" + (path.startsWith("/") ? "" : "/") + path + ":" + line + ":" + column}>
      {label}
    </a>;
}

export function SourceSelection({ item, root, tr }: { item: Definition; root: string; tr: Translate }) {
  const [opened, open] = useState(false);
  return <section className="sourceSelection stack" aria-label={tr("Selected source","Origine selezionata")}>
    <h3>{item.name}</h3>
    <code>{address(item)}</code>
    {details(item,tr) && <p>{details(item,tr)}</p>}
    <EditorLink root={root} source={item.source} label={tr("Open in VS Code","Apri in VS Code")} opened={() => open(true)} />
    <CopyButton text={address(item)} label={tr("Copy location","Copia posizione")} />
    {/* Browsers do not report whether an application handled the link. */}
    <p role="status">{opened && tr(
      "If nothing opened, install VS Code and allow this page to open it. You can also copy the location and go to it in another editor.",
      "Se non si è aperto nulla, installa VS Code e consenti a questa pagina di aprirlo. Puoi anche copiare la posizione e raggiungerla in un altro editor.")}</p>
  </section>;
}

const shortcuts = ["K", "Shift+K", "Shift+J"];

type Props = {
  tokens: string[];
  registry?: Definition[];
  activity?: ReactNode;
  navigate: (page: string) => void;
  pick: (key: string) => void;
  choose: (item: Definition | undefined) => void;
  tr: Translate;
};

export function CommandPalette(props: Props) {
  const { tr } = props;
  const [open, show] = useState(false);
  const [shortcut, configure] = usePreference("palette", "K", key => shortcuts.includes(key));
  const title = tr("Command palette","Tavolozza comandi");
  useLayoutEffect(() => {
    function listen(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing ||
          (e.shiftKey ? "Shift+" : "") + e.key.toUpperCase() !== shortcut ||
          document.querySelector("dialog[open]")) return;
      e.preventDefault();
      show(true);
    }
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [shortcut]);
  return <>
    <button aria-label={title} title={title + " · Ctrl/Cmd+" + shortcut} onClick={() => show(true)}>
      <IconSearch size={16} />
    </button>
    {open && <Modal title={title} close={() => show(false)}>
      <Results {...props} close={() => show(false)} />
      <label className="row shortcut">{tr("Shortcut","Scorciatoia")}
        <select value={shortcut} onChange={e => configure(e.target.value)}>
          {shortcuts.map(key => <option key={key} value={key}>Ctrl/Cmd+{key}</option>)}
        </select>
      </label>
    </Modal>}
  </>;
}

function Results({ tokens, registry, activity, navigate, pick, choose, tr, close }: Props & {close: () => void}) {
  const [query, search] = useState("");
  const [position, setPosition] = useState(0);
  const [chosen, setChosen] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // The dialog focuses this field as it opens, so no typed key is lost. React's
  // autoFocus runs too early and does not set the attribute.
  useLayoutEffect(() => input.current?.setAttribute("autofocus", ""), []);
  const component = tr("Component","Componente");
  const labels = ["Panoramica","Studio","Componenti","Grafo","Anteprima","Verifica","Modifiche"];
  // Indexing can insert, remove or move definitions. Identify each row without
  // its position, so that the highlight stays on the same item.
  const seen = new Map<string, number>();
  function identify(item: Definition) {
    const id = JSON.stringify([item.kind, item.name, item.context, item.source.file]);
    const copy = seen.get(id) ?? 0;
    seen.set(id, copy + 1);
    return id + copy;
  }
  const rows = [
    ...views.map((view,i) => ({
      id: view, name: tr(view,labels[i]), description: tr("Go to","Vai a"), run: () => navigate(view),
    })),
    { id: "Orbit", name: "Orbit", description: tr("Go to","Vai a"), run: () => navigate("Orbit") },
    ...(registry ?? []).map(item => ({
      id: identify(item), name: item.name, description: [item.kind === "token" ? "Token" : component, address(item), details(item,tr)].filter(Boolean).join(" · "),
      run: () => choose(item),
    })),
    { id: "button", name: tr("Primary button","Pulsante principale"), description: component, run: () => choose(undefined) },
    ...tokens.map(name => ({ id: "studio " + name, name, description: "Token · Studio", run: () => pick(name) })),
  ];
  const term = query.trim().toLowerCase();
  const matches = rows.filter(row => (row.name + " " + row.description).toLowerCase().includes(term));
  const found = matches.findIndex(row => row.id === chosen);
  const active = found < 0 ? Math.min(position, matches.length - 1) : found;
  function move(index: number) {
    setPosition(index);
    setChosen(matches[index]?.id ?? "");
  }
  const start = Math.floor(Math.max(0,active) / 30) * 30;
  useEffect(() => {
    document.getElementById("result-" + active)?.scrollIntoView({block:"nearest"});
  }, [active, query]);
  function select(index: number) {
    close();
    matches[index].run();
  }
  const label = tr("Search commands, tokens and components","Cerca comandi, token e componenti");
  return <>
    <input ref={input} role="combobox" aria-label={label} placeholder={tr("Find a command or item","Cerca un comando o una voce")} aria-expanded="true"
      aria-controls="results" aria-activedescendant={active >= 0 ? "result-" + active : undefined}
      value={query} onChange={e => {search(e.target.value); setPosition(0); setChosen("");}}
      onKeyDown={e => {
        if (active < 0 || e.nativeEvent.isComposing) return;
        if (e.key === "Enter") select(active);
        else if (e.key === "ArrowDown") move((active + 1) % matches.length);
        else if (e.key === "ArrowUp") move((active + matches.length - 1) % matches.length);
        else return;
        e.preventDefault();
      }} />
    <div role="listbox" aria-label={label} id="results" className="results">
      {matches.slice(start,start+30).map((row,i) =>
        <div role="option" key={start+i} id={"result-" + (start+i)} aria-selected={active === start+i}
          aria-posinset={start+i+1} aria-setsize={matches.length} onClick={() => select(start+i)}>
          <strong>{row.name}</strong><small>{row.description}</small>
        </div>)}
    </div>
    {!matches.length && <p role="status">{tr("No results","Nessun risultato")}</p>}
    {matches.length > 30 && <div className="row">
      <button disabled={!start} onClick={() => move(start-30)}>{tr("Previous","Precedenti")}</button>
      {active+1} / {matches.length}
      <button disabled={start+30 >= matches.length} onClick={() => move(start+30)}>{tr("Next","Successivi")}</button>
    </div>}
    {activity}
  </>;
}
