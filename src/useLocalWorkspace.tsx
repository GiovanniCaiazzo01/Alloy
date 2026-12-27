import { SourceEditor } from "./SourceEditor";
import { LocalInspector } from "./LocalInspector";
import { useEffect, useReducer, useRef, useState } from "react";
import { WorkspaceStatus } from "./WorkspaceStatus";
import type { StudioEvent, StudioRequest } from "./studioProtocol";

const token = location.hostname === "127.0.0.1" && /^#[a-f0-9]{64}$/.test(location.hash)
  ? location.hash.slice(1) : "";
if (token) history.replaceState(null, "", location.pathname);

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
  const toolbar = (
    <WorkspaceStatus event={event} offline={offline} reconnect={() => setAttempt(attempt + 1)}
      send={type => socket.current?.send(JSON.stringify({ type } satisfies StudioRequest))}>
      {/* The first event replaces this toolbar, which would close an open dialog. */}
      {event && <LocalInspector token={token} workspace={offline ? undefined : event} />}
    </WorkspaceStatus>
  );
  const editor = event && <SourceEditor key={event.id} offline={offline} event={event} token={token}
    onIndex={acceptIndex}
  />;
  return { event, toolbar, token, editor };
}
