import { useState } from "react";
import { IconHandStop, IconPointer, IconSquare } from "@tabler/icons-react";
import { Toggle } from "@base-ui/react/toggle";
import { Field, CopyButton } from "../src/Controls";
import { Panel, Toolbar, ToolPicker } from "../src/Studio";
import type { StoryObj } from "@storybook/react-vite";

export default { title: "Studio/Controls" };

function Inspector({ initial }: { initial: string }) {
  const [hex, setHex] = useState(initial);
  const [error, setError] = useState("");
  return (
    <div style={{ maxWidth: 230 }}>
      <Panel title="Atelier inspector">
        <Field label="HEX" value={hex} save={(next) => {
          if (!/^#[0-9a-f]{6}$/i.test(next)) {
            setError("Enter # and six hex digits.");
            return false;
          }
          setError("");
          setHex(next.toUpperCase());
          return true;
        }} />
        {error && <p role="alert">{error}</p>}
        <output aria-label="Saved color">{hex}</output>
        <CopyButton text={hex} label="Copy hex" />
      </Panel>
    </div>
  );
}

export const Narrow: StoryObj = {
  render: (_, { globals }) => {
    const initial = globals.fixture === "Worst case" ? "#000000" : "#FFC404";
    return <Inspector key={initial} initial={initial} />;
  },
};

function OrbitTools() {
  const [tool, select] = useState("Select");
  return (
    <Toolbar title="Orbit toolbar">
      <ToolPicker
        title="Canvas tool"
        tools={[
          { name: "Select", icon: <IconPointer aria-hidden /> },
          { name: "Pan", icon: <IconHandStop aria-hidden /> },
          { name: "Frame", icon: <IconSquare aria-hidden /> },
        ]}
        value={tool}
        onChange={select}
      />
      <output aria-label="Active tool">{tool}</output>
    </Toolbar>
  );
}

export const Desktop = { render: () => <OrbitTools /> };

function ControlStates() {
  return (
    <Toolbar title="Interaction states">
      <button disabled>Undo</button>
      <Toggle defaultPressed>Inspect</Toggle>
      <p role="alert">Unresolved color</p>
    </Toolbar>
  );
}
export const States = { render: () => <ControlStates /> };
