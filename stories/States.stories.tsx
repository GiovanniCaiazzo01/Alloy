import type { ReactNode } from "react";
import type { StoryObj } from "@storybook/react-vite";
import { Button } from "@base-ui/react/button";
import { Toggle } from "@base-ui/react/toggle";
import { IconDownload } from "@tabler/icons-react";
import { Contrast } from "../src/Contrast";
import { CopyButton, Field } from "../src/Controls";
import { Panel, StudioTable } from "../src/Studio";
import type { Definition, StudioEvent } from "../src/studioProtocol";
import { WorkspaceStatus } from "../src/WorkspaceStatus";

export default { title: "Studio/States" };

const card: Definition = {
  kind: "component", name: "RouteCard", source: { file: "src/RouteCard.tsx", line: 12, column: 1 },
};
const ready: StudioEvent = {
  version: 1, id: "alpine", workspace: "alpine-web", branch: "main", revision: "1446bd5c0ffee",
  status: "ready", stale: false, registry: [card],
  snapshot: { nodes: ["--primary-500", "RouteCard"], edges: [], incomplete: [] },
};
const incomplete = [{ source: { file: "src/Map.tsx" }, reason: "dynamic class name" }];

// The component is the one Studio uses. The index events are synthetic.
const index: { name: string; next: string; event?: StudioEvent; offline?: boolean }[] = [
  { name: "Busy", next: "Wait or cancel. The controls stay available.",
    event: { ...ready, status: "indexing", snapshot: undefined, registry: [] } },
  { name: "Partial", next: "Results are usable. Open Activity to see what is missing.",
    event: { ...ready, status: "linking", snapshot: { ...ready.snapshot!, incomplete } } },
  { name: "Stale", next: "Values may be old. Reindex before you apply a change.",
    event: { ...ready, status: "cancelled", stale: true } },
  { name: "Offline", next: "The last index stays readable. Reconnect to edit.", event: ready, offline: true },
  { name: "Conflict", next: "Two sources define the same name. Choose one by its file.",
    event: { ...ready, registry: [card, { ...card, source: { ...card.source, file: "src/legacy/RouteCard.tsx" } }] } },
  { name: "Error", next: "Nothing was written. Fix the cause, then retry.",
    event: { ...ready, status: "error", stale: true, error: "Scan failed" } },
  { name: "Permission", next: "Allow access to the file, then retry.",
    event: { ...ready, status: "error", stale: true, error: "EACCES: permission denied, open 'theme.css'" } },
];

function State({ name, next, children }: { name: string; next?: string; children: ReactNode }) {
  return <Panel title={name}>
    {children}
    {next && <p>{next}</p>}
  </Panel>;
}

function Grid({ children }: { children: ReactNode }) {
  return <div style={{ display: "grid", gap: "1rem", alignItems: "start",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(17rem, 100%), 1fr))" }}>{children}</div>;
}

const ignore = () => {};

function AllStates() {
  return <Grid>
    <State name="Available" next="Hover, press and Tab through these to compare the pointer, press and focus feedback.">
      <div className="row">
        <Button className="solid"><IconDownload aria-hidden />Export</Button>
        <Button>Import</Button>
      </div>
    </State>
    <State name="Selected" next="Yellow marks the selection. Focus adds a separate ring.">
      <div className="row">
        <Toggle defaultPressed>Inspect</Toggle>
        <Toggle>Interact</Toggle>
      </div>
    </State>
    <State name="Disabled">
      <div className="row">
        <Button className="solid" disabled>Apply import</Button>
        <Button disabled>Undo</Button>
      </div>
    </State>
    {index.map(({ name, next, event, offline = false }) => <State key={name} name={name} next={next}>
      <WorkspaceStatus event={event} offline={offline} reconnect={ignore} send={ignore} />
    </State>)}
    <State name="Clipboard permission" next="Press the button to see the denied state. The value stays selectable.">
      <Field label="HEX" value="#B4441F" save={() => true} />
      <CopyButton label="Copy hex" text={() => { throw new DOMException("Write permission denied.", "NotAllowedError"); }} />
    </State>
    <State name="Invalid input"><p role="alert">Enter # and six hex digits.</p></State>
    <State name="Unsupported"><p role="alert">Unsupported document version</p></State>
    <State name="Unknown"><Contrast text="#ffffff" layers={[undefined]} /></State>
    <State name="Empty">
      <StudioTable title="Node sources">
        <thead><tr><th scope="col">Node</th><th scope="col">Source</th></tr></thead>
        <tbody><tr><td colSpan={2}>No connections</td></tr></tbody>
      </StudioTable>
    </State>
  </Grid>;
}

export const All: StoryObj = { render: () => <AllStates /> };

/** The same states in the three appearances, whatever the toolbar says. */
export const Appearances: StoryObj = {
  render: () => <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(20rem, 100%), 1fr))" }}>
    {[["light", "Titanium"], ["dark", "Graphite"], ["contrast", "High Contrast"]].map(([theme, name]) =>
      <section key={theme} data-studio-theme={theme} aria-label={name} style={{ padding: "1rem", minWidth: 0 }}>
        <h2 style={{ marginBottom: "1rem" }}>{name}</h2>
        <AllStates />
      </section>)}
  </div>,
};
