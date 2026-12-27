import { generateShades } from "./engine";
import { TokenInspector } from "./TokenInspector";
import { useText } from "./language";
import { useState, useRef, useEffect, type ReactNode } from "react";
import { Button } from "@base-ui/react/button";
import { IconX, IconCopy, IconDownload, IconCheck } from "@tabler/icons-react";
import { PRESETS, PRIMITIVE_STEPS } from "./constants";
import { generateExport, type ExportFormat } from "./utils/export";
import { contrast, parse, steps, type Theme } from "./model";
import type { ScaleSource } from "./types";

export function Field({
  label,
  numeric,
  value,
  save,
}: {
  label: string;
  numeric?: boolean;
  value: string;
  save: (v: string) => boolean;
}) {
  const [draft, set] = useState<string>();
  return (
    <label className="field">
      {label}
      <input
        className={numeric ? "numeric" : undefined}
        value={draft ?? value}
        onChange={(e) => set(e.target.value)}
        onBlur={() => {
          if (draft !== undefined) save(draft.trim());
          set(undefined);
        }}
        onKeyDown={(e) => {
          if (numeric && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            const match = (draft ?? value).match(/^(-?[.0-9]+)(px|rem|em|%)?$/);
            if (!match) return;
            e.preventDefault();
            const unit = match[2] ?? "";
            const delta = e.shiftKey ? 10 : e.altKey || unit.endsWith("em") ? 0.1 : 1;
            const next = Number(match[1]) + (e.key === "ArrowUp" ? delta : -delta);
            if (save(Number(next.toFixed(5)) + unit)) set(undefined);
          }
          if (e.key === "Escape") {
            e.preventDefault();
            set(undefined);
          }
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
  );
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const txt = useText();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    const trigger = document.activeElement;
    d.showModal();
    return () => {
      d.close();
      if (trigger instanceof HTMLElement)
        // Someone may already have moved on by the next frame.
        requestAnimationFrame(() => {
          if (!document.activeElement || document.activeElement === document.body) trigger.focus();
        });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="stack">
        <div className="row">
          <h2>{title}</h2>
          <button className="end" aria-label={txt("Close dialog")} onClick={close}>
            <IconX aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function CopyButton({
  text,
  label,
}: {
  text: string | (() => string);
  label: string;
}) {
  const txt = useText();
  const [state, set] = useState("");
  useEffect(() => {
    if (state) {
      const id = setTimeout(() => set(""), 2400);
      return () => clearTimeout(id);
    }
  }, [state]);
  return (
    <Button
      aria-label={txt(state) || label}
      title={txt(state) || label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(
            typeof text === "string" ? text : text(),
          );
          set("Copied");
        } catch {
          set("Copy denied");
        }
      }}
    >
      {state === "Copied" ? <IconCheck aria-hidden /> : <IconCopy aria-hidden />}
      <span aria-live="polite">{txt(state) || label}</span>
    </Button>
  );
}
const exports: { format: ExportFormat; label: string; file: string }[] = [
  { format: "tailwind", label: "Tailwind CSS", file: "alloy.css" },
  { format: "tailwind-v3", label: "Tailwind v3", file: "alloy.tailwind.js" },
  { format: "json", label: "Alloy JSON", file: "alloy.json" },
];

export function Transfer({
  title,
  t,
  apply,
}: {
  title: string;
  t: Theme;
  apply: (v: Theme) => void;
}) {
  const txt = useText();
  const [text, set] = useState(""),
    [merge, toggle] = useState(true),
    [output, choose] = useState(exports[0]);
  const [problem, warn] = useState("");
  if (title === "Presets")
    return (
      <>
        <p>{txt("Start from a preset. Undo brings back your current document.")}</p>
        {PRESETS.map((p) => (
          <button key={p.name} className="preset" onClick={() => apply(p)}>
            {p.name}
            <span className="strip">
              {Object.values(p.primitives.primary).map((v, i) => (
                <i key={i} style={{ background: v }} />
              ))}
            </span>
          </button>
        ))}
      </>
    );
  if (title === "Export") {
    const content = generateExport(t, output.format);
    const data = output.format === "json"
      ? JSON.stringify(JSON.parse(content), null, 2)
      : content;
    return (
      <>
        <div className="row">
          {exports.map((item) => (
            <button
              key={item.format}
              aria-pressed={output === item}
              onClick={() => choose(item)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <textarea
          readOnly
          aria-label={txt("Export output")}
          value={data}
          onFocus={(e) => e.target.select()}
        />
        <div className="row">
          <CopyButton label={txt("Copy output")} text={data} />
          <a
            className="solid end"
            download={output.file}
            href={"data:text/plain;charset=utf-8," + encodeURIComponent(data)}
          >
            <IconDownload aria-hidden />
            {txt("Download")}
          </a>
        </div>
      </>
    );
  }
  let next: Theme | undefined,
    issue = "";
  if (text)
    try {
      next = parse(text, t, merge);
    } catch (e) {
      issue = String(e);
    }
  const count = (d: Theme) => [
    steps(d).length,
    d.semantics.length,
    Object.keys(d.typography).length,
    Object.keys(d.breakpoints).length,
  ];
  return (
    <>
      <div>{txt("Alloy JSON or structured color and type tokens")}</div>
      <input
        aria-label={txt("JSON file")}
        type="file"
        accept=".json"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f)
            try {
              set(await f.text());
              warn("");
            } catch {
              warn(txt("Unable to read file"));
              set("");
            }
        }}
      />
      <textarea
        aria-label={txt("Token JSON")}
        placeholder={txt("Paste JSON here")}
        value={text}
        onChange={(e) => {
          set(e.target.value);
          warn("");
        }}
      />
      <div className="row">
        <button aria-pressed={merge} onClick={() => toggle(true)}>
          {txt("Merge")}
        </button>
        <button aria-pressed={!merge} onClick={() => toggle(false)}>
          {txt("Replace")}
        </button>
      </div>
      {!merge && (
        <p>{txt("Missing collections in partial files use Manrope defaults.")}</p>
      )}
      {(issue || problem) && <p role="alert">{issue || problem}</p>}
      {text.includes('"$value"') && <TokenInspector key={text} source={text} />}
      {next && (
        <>
          {["Colors", "Roles", "Text styles", "Breakpoints"].map((k, i) => (
            <div className="row" key={k}>
              {txt(k)}
              <code className="end">
                {count(t)[i]} → {count(next!)[i]}
              </code>
            </div>
          ))}
          <details>
            <summary>{txt("Review resulting document")}</summary>
            <pre>{JSON.stringify(next, null, 2)}</pre>
          </details>
        </>
      )}
      <button
        disabled={!next}
        className="solid"
        onClick={() => next && apply(next)}
      >
        {txt("Apply import")}
      </button>
    </>
  );
}

const minimums = [3, 4.5, 7];

export function PaletteEditor({ scale, stored, apply }: {
  scale: Record<number, string>;
  stored?: ScaleSource;
  apply: (next: Record<number, string>, source?: ScaleSource) => void;
}) {
  const txt = useText();
  const [values, set] = useState(scale);
  // What generated the shades, not the settings still being edited. After a
  // manual edit it no longer matches, and the engine drops it on save.
  const [generated, remember] = useState(stored);
  const [anchor, move] = useState(stored?.anchor ?? 500);
  // Moving the anchor keeps this color. It stays as authored until export.
  const [authored, setSource] = useState(stored?.color ?? scale[500] ?? "");
  const [light, lighten] = useState(stored?.light ?? 0.96);
  const [dark, darken] = useState(stored?.dark ?? 0.24);
  const [hue, shift] = useState(stored?.hue ?? 0);
  const [chroma, adjust] = useState(stored?.chroma ?? 0.04);
  const [locked, lock] = useState(stored?.lock?.step ?? 0);
  const [background, back] = useState(stored?.lock?.background ?? "#ffffff");
  const [minimum, demand] = useState(stored?.lock?.minimum ?? 4.5);
  const [notes, note] = useState<string[]>([]);
  const [problem, warn] = useState("");
  const source = authored.trim();
  const ratio = locked && values[locked] ? contrast(values[locked], background) : NaN;
  function generate() {
    try {
      const settings = {
        anchor, light, dark, hue, chroma,
        lock: locked ? { step: locked, background: background.trim(), minimum } : undefined,
      };
      const { shades, warnings } = generateShades({ source, ...settings });
      remember({ color: source, ...settings });
      set({ ...values, ...shades, ...(source.startsWith("#") && { [anchor]: source }) });
      note(warnings);
      warn("");
    } catch (e) {
      note([]);
      warn(e instanceof Error ? e.message : String(e));
    }
  }
  const ranges = [
    ["Light end lightness", light, lighten, 0, 1, 0.01, ""],
    ["Dark end lightness", dark, darken, 0, 1, 0.01, ""],
    ["Hue shift", hue, shift, -180, 180, 1, "°"],
    ["End chroma", chroma, adjust, 0, 0.4, 0.01, ""],
  ] as const;
  return <>
    <p>{txt("Generate eleven shades around the anchor or edit individual colors.")}</p>
    <label className="field">{txt("Anchor step")}
      <select value={anchor} onChange={e => move(+e.target.value)}>
        {PRIMITIVE_STEPS.map(step => <option key={step}>{step}</option>)}
      </select>
    </label>
    <label className="field">
      <span className="row"><i className="chip" style={{ backgroundColor: source }} />{txt("Source color")}</span>
      <input value={authored} placeholder="oklch(0.6 0.2 30)"
        onChange={e => setSource(e.target.value)} />
    </label>
    {ranges.map(([name, value, change, min, max, step, unit]) => (
      <label key={name} className="field">{txt(name)} {value}{unit}
        <input type="range" min={min} max={max} step={step} value={value}
          onChange={e => change(+e.target.value)} />
      </label>
    ))}
    <label className="field">{txt("Contrast lock")}
      <select value={locked} onChange={e => lock(+e.target.value)}>
        <option value={0}>{txt("None")}</option>
        {PRIMITIVE_STEPS.map(step => <option key={step}>{step}</option>)}
      </select>
    </label>
    {!!locked && <>
      <label className="field">{txt("Lock background")}
        <input value={background} onChange={e => back(e.target.value)} />
      </label>
      <label className="field">{txt("Minimum contrast")}
        <select value={minimum} onChange={e => demand(+e.target.value)}>
          {[...new Set([...minimums, minimum])].map(value => <option key={value} value={value}>{value}:1</option>)}
        </select>
      </label>
    </>}
    <button disabled={!source} onClick={generate}>{txt("Generate shades")}</button>
    {problem && <p role="alert">{problem}</p>}
    <div role="status">
      {notes.map(text => <p key={text}>{text}</p>)}
      {Number.isFinite(ratio) && <p>{locked} / {background}: {ratio.toFixed(3)}:1</p>}
    </div>
    <div className="palette-grid">
      {Object.entries(values).map(([step, value]) => (
        <label key={step} className="field">
          <span className="row"><i className="chip" style={{ backgroundColor: value }} />{step}</span>
          <input aria-label={txt("Shade") + " " + step} value={value}
            onChange={e => {
              set({ ...values, [step]: e.target.value });
              // The notes describe the generated shades.
              note([]);
              if (+step === anchor) setSource(e.target.value);
            }} />
        </label>
      ))}
    </div>
    <button className="solid" onClick={() => apply(values, generated)}>{txt("Apply palette")}</button>
  </>;
}
