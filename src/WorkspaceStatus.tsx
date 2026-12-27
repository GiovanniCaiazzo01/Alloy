import type { ReactNode } from "react";
import { IconFolderOpen } from "@tabler/icons-react";
import type { StudioEvent } from "./studioProtocol";

function describe(event: StudioEvent) {
  switch (event.status) {
    case "ready": {
      const count = event.snapshot?.nodes.length;
      return `${count} node${count === 1 ? "" : "s"} indexed`;
    }
    case "error": return event.error;
    case "linking": return "Linking dependencies…";
    case "cancelled": return "Indexing cancelled";
    default: return "Indexing…";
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
    <section className="local-workspace" aria-label="Local workspace">
      <IconFolderOpen size={16} aria-hidden />
      <strong title={event?.root}>{event?.workspace}</strong>
      {event && <span className="checkout">
        <span title={event.branch}>{event.branch ?? (event.revision ? "Detached" : "No Git branch")}</span>
        {event.revision && <code title={event.revision}>{event.revision.slice(0, 7)}</code>}
      </span>}
      <span role="status">
        {offline ? "Disconnected" : event ? describe(event) : "Connecting…"}
        {(event?.status === "linking" || !!issues.length) && " · Partial results"}
        {(event?.stale || (offline && event?.snapshot)) && " · Previous index is stale"}
      </span>
      {(issues.length > 0 || conflicts.size > 0) && <details>
        <summary>Activity · {issues.length} incomplete · {conflicts.size} {conflicts.size === 1 ? "name conflict" : "name conflicts"}</summary>
        {[...conflicts].map(key => <p key={key}>{key} — choose by source in the command palette.</p>)}
        {issues.map(({source,node,reason},i) => <p key={i}>{source.file} {node} · {reason}</p>)}
      </details>}
      {offline ? (
        <button onClick={reconnect}>Reconnect</button>
      ) : (
        <button disabled={!event} onClick={() => send(running ? "cancel" : "index")}>
          {running ? "Cancel indexing" : event?.status === "error" ? "Retry indexing" : "Reindex"}
        </button>
      )}
      {children}
    </section>
  );
}
