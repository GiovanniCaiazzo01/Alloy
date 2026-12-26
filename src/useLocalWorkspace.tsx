import { SourceEditor } from "./SourceEditor";
import { LocalInspector } from "./LocalInspector";
import { useEffect, useReducer, useRef, useState } from "react";
import { FolderOpen } from "lucide-react";
import type { StudioEvent, StudioRequest } from "./studioProtocol";

const token = location.hostname === "127.0.0.1" && /^#[a-f0-9]{64}$/.test(location.hash)
  ? location.hash.slice(1) : "";
if (token) history.replaceState(null, "", location.pathname);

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

// HTTP and WebSocket updates can arrive in either order.
function newest(current: StudioEvent | undefined, next: StudioEvent) {
  return current?.id === next.id && (current.sequence ?? 0) > (next.sequence ?? 0)
    ? current : next;
}

export function useLocalWorkspace() {
  const [event, acceptIndex] = useReducer(newest, undefined);
  const [offline, setOffline] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const socket = useRef<WebSocket | null>(null);
  useEffect(() => {
    if (!token) return;
    const client = new WebSocket("ws://" + location.host + "/events", token);
    socket.current = client;
    client.onmessage = ({ data }) => {
      const next: StudioEvent = JSON.parse(data);
      setOffline(false);
      acceptIndex(next);
      if (next.status === "idle") {
        client.send(JSON.stringify({ type: "index" } satisfies StudioRequest));
      }
    };
    client.onclose = () => setOffline(true);
    return () => {
      client.onclose = client.onmessage = null;
      client.close();
    };
  }, [attempt]);

  if (!token) return null;
  const running = event?.status === "indexing" || event?.status === "linking";
  const request: StudioRequest = { type: running ? "cancel" : "index" };
  const issues = event?.snapshot?.incomplete ?? [];
  const seen = new Set<string>();
  const conflicts = new Set<string>();
  for (const item of event?.registry ?? []) {
    const key = [item.kind, item.name, item.context].filter(Boolean).join(" · ");
    if (seen.has(key)) conflicts.add(key);
    seen.add(key);
  }
  const toolbar = (
    <section className="local-workspace" aria-label="Local workspace">
      <FolderOpen size={16} />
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
        <button onClick={() => setAttempt(attempt + 1)}>Reconnect</button>
      ) : (
        <button disabled={!event} onClick={() => socket.current?.send(JSON.stringify(request))}>
          {running ? "Cancel indexing" : event?.status === "error" ? "Retry indexing" : "Reindex"}
        </button>
      )}
      {/* The first event replaces this toolbar, which would close an open dialog. */}
      {event && <LocalInspector token={token} workspace={offline ? undefined : event} />}
    </section>
  );
  const editor = event && <SourceEditor key={event.id} offline={offline} event={event} token={token}
    onIndex={acceptIndex}
  />;
  return { event, toolbar, token, editor };
}
