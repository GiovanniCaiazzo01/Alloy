import { Toggle } from "@base-ui/react/toggle";
import { useState } from "react";
import type { StoryObj } from "@storybook/react-vite";
import { Modal } from "../src/Controls";
import { Panel, StudioTable } from "../src/Studio";

export default { title: "Studio/Surfaces" };

const demo = [
  { node: "Button", source: "brand.primary" },
  { node: "Label", source: "text.default" },
];
const worst = [
  { node: "Navigation", source: "background.navigation.secondary.interactive.pressed" },
  { node: "標題文字", source: null },
  { node: "A", source: "accent.500" },
  { node: "Wiśniewska-Kowalczyk 🎨", source: "foreground.inverse" },
];

function connections(fixture: string) {
  switch (fixture) {
    case "Empty": return [];
    case "One": return demo.slice(0, 1);
    case "Worst case": return worst;
    case "1000 rows": return Array.from({ length: 1000 }, (_, i) => ({
      node: `Layer ${i + 1}`, source: "surface.primary",
    }));
    default: return demo;
  }
}

export const Table: StoryObj = {
  render: (_, { globals }) => {
    const rows = connections(globals.fixture);
    return (
      <div style={{ maxWidth: "36rem" }}>
        <Panel title="Signal connections">
          <StudioTable title="Node sources">
            <thead><tr><th scope="col">Node</th><th scope="col">Source</th></tr></thead>
            <tbody>
              {rows.map(({ node, source }) => (
                <tr key={node}>
                  <th scope="row">{node}</th>
                  <td>{source ?? "Unlinked"}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={2}>No connections</td></tr>}
            </tbody>
          </StudioTable>
        </Panel>
      </div>
    );
  },
};

function GridSettings() {
  const [open, show] = useState(false);
  const [grid, setGrid] = useState(true);
  const close = () => show(false);
  return (
    <Panel title="Orbit canvas">
      <output>Grid {grid ? "visible" : "hidden"}</output>
      <button className="solid" onClick={() => show(true)}>Grid settings</button>
      {open && (
        <Modal title="Grid settings" close={close}>
          <Toggle pressed={grid} onPressedChange={setGrid}>Show grid</Toggle>
          <button className="solid" onClick={close}>Done</button>
        </Modal>
      )}
    </Panel>
  );
}

export const Dialog = { render: () => <GridSettings /> };
