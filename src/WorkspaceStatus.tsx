import type { ReactNode } from "react";
import { IconFolderOpen } from "@tabler/icons-react";
import { useTranslate } from "./language";
import type { StudioEvent } from "./studioProtocol";

function describe(event: StudioEvent, tr: ReturnType<typeof useTranslate>) {
  switch (event.status) {
    case "ready": {
      const count = event.snapshot?.nodes.length;
      return count === 1 ? tr("1 node indexed", "1 nodo indicizzato") : tr(`${count} nodes indexed`, `${count} nodi indicizzati`);
    }
    case "error": return event.error;
    case "linking": return tr("Linking dependencies…", "Collegamento delle dipendenze…");
    case "cancelled": return tr("Indexing cancelled", "Indicizzazione annullata");
    default: return tr("Indexing…", "Indicizzazione…");
  }
}

/** What the local index knows, what it is missing and how to recover. */
export function WorkspaceStatus({ event, offline, reconnect, send, children }: {
  event?: StudioEvent;
  offline: boolean;
  reconnect: () => void;
  send: (type: "index" | "cancel") => void;
  children?: ReactNode;
}) {
  const tr = useTranslate();
  const running = event?.status === "indexing" || event?.status === "linking";
  const issues = event?.snapshot?.incomplete ?? [];
  const seen = new Set<string>();
  const conflicts = new Set<string>();
  for (const item of event?.registry ?? []) {
    const key = [item.kind, item.name, item.context].filter(Boolean).join(" · ");
    if (seen.has(key)) conflicts.add(key);
    seen.add(key);
  }
  return (
    <section className="local-workspace" aria-label={tr("Local workspace", "Progetto locale")}>
      <IconFolderOpen size={16} aria-hidden />
      <strong title={event?.root}>{event?.workspace}</strong>
      {event && <span className="checkout">
        <span title={event.branch}>{event.branch ?? (event.revision ? tr("Detached", "Senza ramo") : tr("No Git branch", "Nessun ramo Git"))}</span>
        {event.revision && <code title={event.revision}>{event.revision.slice(0, 7)}</code>}
      </span>}
      <span role="status">
        {offline ? tr("Disconnected", "Disconnesso") : event ? describe(event, tr) : tr("Connecting…", "Connessione…")}
        {(event?.status === "linking" || !!issues.length) && tr(" · Partial results", " · Risultati parziali")}
        {(event?.stale || (offline && event?.snapshot)) && tr(" · Previous index is stale", " · L’indice precedente è superato")}
      </span>
      {(issues.length > 0 || conflicts.size > 0) && <details>
        <summary>{tr("Activity", "Attività")} · {issues.length} {tr("incomplete", "incompleti")} · {conflicts.size} {conflicts.size === 1 ? tr("name conflict", "conflitto di nomi") : tr("name conflicts", "conflitti di nomi")}</summary>
        {[...conflicts].map(key => <p key={key}>{key} — {tr("choose by source in the command palette.", "scegli in base all’origine nella tavolozza comandi.")}</p>)}
        {issues.map(({source,node,reason},i) => <p key={i}>{source.file} {node} · {reason}</p>)}
      </details>}
      {offline ? (
        <button onClick={reconnect}>{tr("Reconnect", "Riconnetti")}</button>
      ) : (
        <button disabled={!event} onClick={() => send(running ? "cancel" : "index")}>
          {running ? tr("Cancel indexing", "Annulla indicizzazione") : event?.status === "error"
            ? tr("Retry indexing", "Riprova indicizzazione") : tr("Reindex", "Indicizza di nuovo")}
        </button>
      )}
      {children}
    </section>
  );
}
