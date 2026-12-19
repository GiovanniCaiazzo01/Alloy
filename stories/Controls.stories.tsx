import "../src/app.css";
import { Field, CopyButton } from "../src/Controls";
export default { title: "Studio/Controls" };
export const Narrow = {
  render: () => (
    <div style={{ width: 230 }}>
      <Field label="HEX" value="#FFC404" save={() => true} />
      <CopyButton text="#FFC404" label="Copy hex" />
    </div>
  ),
};
export const States = {
  render: () => (
    <div className="stack">
      <button disabled>Undo</button>
      <button aria-pressed>Inspect</button>
      <button role="alert">Unresolved color</button>
    </div>
  ),
};
