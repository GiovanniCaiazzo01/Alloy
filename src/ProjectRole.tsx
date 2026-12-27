import { useMemo, useState } from "react";
import { binding } from "./definitions";
import type { RoleDraft } from "./LocalFrame";
import type { Definition } from "./studioProtocol";

/** Tries the selected value on one color variable of the project, in every local frame. */
export function ProjectRole({ registry, value, shared, share, open, tr }: {
  registry?: Definition[];
  /** Value of the selected token. */
  value: string;
  shared?: RoleDraft;
  share: (draft?: RoleDraft) => void;
  /** Whether a frame shows a local page. */
  open: boolean;
  tr: (english: string, italian: string) => string;
}) {
  const roles = useMemo(() => [...new Set(registry?.flatMap(({ kind, name }) => {
    const { value } = binding(registry, name);
    return kind === "token" && value && !value.includes("var(") && CSS.supports("color", value) ? [name] : [];
  }))], [registry]);
  const [picked, choose] = useState(shared?.name ?? "");
  const [typed, type] = useState(shared?.value);
  if (!roles.length) return null;
  const role = roles.includes(picked) ? picked : roles[0];
  const color = typed ?? value.slice(0, 7);
  const bound = binding(registry, role);
  return <section className="projectRole stack">
    <label className="field">{tr("Project role", "Ruolo del progetto")}
      <select aria-label={tr("Project role", "Ruolo del progetto")} value={role} onChange={e => choose(e.target.value)}>
        {roles.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    <p>{bound.path.join(" → ")} · {bound.definitions.map(d =>
      [d.source.file + ":" + d.source.line, d.context].filter(Boolean).join(" · ")).join(", ")}</p>
    <div className="row">
      <input type="color" aria-label={tr("Project role color", "Colore del ruolo")} value={color} onChange={e => type(e.target.value)} />
      <button disabled={!open} onClick={() => share({ name: role, value: color })}>
        {tr("Preview in local frames", "Prova nei riquadri locali")}
      </button>
    </div>
    {!open && <p>{tr("To try it, choose Local page as the scene of an Orbit frame.",
      "Per provarlo, scegli Pagina locale come scena di un riquadro Orbit.")}</p>}
    {shared && <button onClick={() => share(undefined)}>{tr("Discard project draft", "Scarta bozza del progetto")}</button>}
    {bound.definitions.some(d => d.context?.includes("@theme inline")) && <p>{tr(
      "Tailwind can fix this value at build time. If a frame does not change, edit the source, rebuild, then select Reload page.",
      "Tailwind può fissare questo valore durante la build. Se un riquadro non cambia, modifica il codice, ricompila e scegli Ricarica pagina.")}</p>}
  </section>;
}
