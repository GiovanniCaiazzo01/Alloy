import { useState } from "react";
import { evaluateContrast, type Level } from "./engine";

export function Contrast({ text, layers, sizePx = 16, weight = 400, rendered = false }: {
  text?: string | null;
  layers: (string | null | undefined)[];
  sizePx?: number;
  weight?: number;
  rendered?: boolean;
}) {
  const [level, setLevel] = useState<Level>("AA");
  const [locks, setLocks] = useState("");
  const title = rendered ? "Rendered state" : "Theoretical pair";
  const check = (foreground?: string | null) =>
    evaluateContrast(foreground, layers, level, sizePx, weight, locks);
  const result = check(text);
  const next = result?.suggestion && check(result.suggestion);
  const failed = result && result.minimum !== null && result.ratio < result.minimum;
  return <section className="stack contrast-check" aria-label={title}>
    <h3>{title}</h3>
    <label>WCAG 2.2 <select value={level} onChange={event => setLevel(event.target.value as Level)}>
      <option>A</option><option>AA</option><option>AAA</option>
    </select></label>
    {!result ? <p>Unknown contrast. Check text styles and supply a solid background.</p> : <>
      <p>{text} on {layers.join(" over ")} · {sizePx}px · weight {weight}</p>
      <p aria-live="polite">{result.ratio.toFixed(3)}:1 · {result.minimum === null
        ? "No minimum text ratio at A"
        : (failed ? "Fail" : "Pass") + " · minimum " + result.minimum + ":1"}</p>
    </>}
    {failed && <>
      <p>Background and alpha fixed. Lock text channels</p>
      <div className="row">
        {["Red", "Green", "Blue"].map(name => {
          const key = name[0].toLowerCase();
          return <label key={name}><input type="checkbox" checked={locks.includes(key)}
            onChange={e => setLocks(e.target.checked ? locks + key : locks.replace(key, ""))} /> {name}</label>;
        })}
      </div>
      <p aria-live="polite">{next
        ? <>Suggested text <code>{result.suggestion}</code> · {next.ratio.toFixed(3)}:1</>
        : "No feasible text color with these locks and alpha."}</p>
    </>}
  </section>;
}
