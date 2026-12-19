import { useState, useRef, useEffect, type ReactNode } from "react";
import { X, Copy, Download, Check } from "lucide-react";
import { PRESETS } from "./constants";
import { generateExport } from "./utils/export";
import { check, parse, steps, type Theme } from "./model";

export function Field({
  label,
  value,
  save,
}: {
  label: string;
  value: string;
  save: (v: string) => boolean;
}) {
  const [draft, set] = useState<string>();
  return (
    <label className="field">
      {label}
      <input
        value={draft ?? value}
        onChange={(e) => set(e.target.value)}
        onBlur={() => {
          if (draft !== undefined) save(draft.trim());
          set(undefined);
        }}
        onKeyDown={(e) => {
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
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    const trigger = document.activeElement;
    d.showModal();
    return () => {
      d.close();
      if (trigger instanceof HTMLElement)
        requestAnimationFrame(() => trigger.focus());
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
          <button className="end" aria-label="Close dialog" onClick={close}>
            <X />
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
  const [state, set] = useState("");
  useEffect(() => {
    if (state) {
      const id = setTimeout(() => set(""), 2400);
      return () => clearTimeout(id);
    }
  }, [state]);
  return (
    <button
      aria-label={label}
      title={state || label}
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
      {state === "Copied" ? <Check /> : <Copy />}
      <span aria-live="polite">{state || label}</span>
    </button>
  );
}
export function Transfer({
  title,
  t,
  apply,
}: {
  title: string;
  t: Theme;
  apply: (v: Theme) => void;
}) {
  const [text, set] = useState(""),
    [merge, toggle] = useState(true),
    [json, format] = useState(false);
  const [problem, warn] = useState("");
  if (title === "Presets")
    return (
      <>
        <p>Start from a preset. Undo brings back your current document.</p>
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
    const data = json
      ? JSON.stringify({ format: "alloy/1", theme: t }, null, 2)
      : generateExport(check(t));
    return (
      <>
        <div className="row">
          {["Tailwind CSS", "Alloy JSON"].map((l, i) => (
            <button
              key={l}
              aria-pressed={json === !!i}
              onClick={() => format(!!i)}
            >
              {l}
            </button>
          ))}
        </div>
        <textarea
          readOnly
          aria-label="Export output"
          value={data}
          onFocus={(e) => e.target.select()}
        />
        <div className="row">
          <CopyButton label="Copy output" text={data} />
          <a
            className="solid end"
            download={"alloy." + (json ? "json" : "css")}
            href={"data:text/plain;charset=utf-8," + encodeURIComponent(data)}
          >
            <Download />
            Download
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
      <div>Alloy JSON or structured color and type tokens</div>
      <input
        aria-label="JSON file"
        type="file"
        accept=".json"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f)
            try {
              set(await f.text());
              warn("");
            } catch {
              warn("Unable to read file");
              set("");
            }
        }}
      />
      <textarea
        aria-label="Token JSON"
        placeholder="Paste JSON here"
        value={text}
        onChange={(e) => {
          set(e.target.value);
          warn("");
        }}
      />
      <div className="row">
        <button aria-pressed={merge} onClick={() => toggle(true)}>
          Merge
        </button>
        <button aria-pressed={!merge} onClick={() => toggle(false)}>
          Replace
        </button>
      </div>
      {!merge && (
        <p>Missing collections in partial files use Manrope defaults.</p>
      )}
      {(issue || problem) && <p role="alert">{issue || problem}</p>}
      {next && (
        <>
          {["Colors", "Roles", "Text styles", "Breakpoints"].map((k, i) => (
            <div className="row" key={k}>
              {k}
              <code className="end">
                {count(t)[i]} → {count(next!)[i]}
              </code>
            </div>
          ))}
          <details>
            <summary>Review resulting document</summary>
            <pre>{JSON.stringify(next, null, 2)}</pre>
          </details>
        </>
      )}
      <button
        disabled={!next}
        className="solid"
        onClick={() => next && apply(next)}
      >
        Apply import
      </button>
    </>
  );
}
