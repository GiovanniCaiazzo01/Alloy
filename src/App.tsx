import {
  memo,
  useCallback,
  lazy,
  Suspense,
  useState,
  useRef,
  useEffect,
  useEffectEvent,
  type CSSProperties,
} from "react";
import { HexColorPicker } from "react-colorful";
import {
  Search,
  ChevronDown,
  ChevronRight,
  Undo2,
  Redo2,
  Upload,
  Download,
  Plus,
  Trash2,
  ArrowUpRight,
  MousePointer2,
  Play,
  Columns2,
  Grid2x2,
  Layers,
  Type,
  Palette,
  Monitor,
  Smartphone,
  PanelLeft,
  SlidersHorizontal,
  CloudCheck,
  RotateCcw,
  ArrowLeft,
  Link2,
  Maximize2,
} from "lucide-react";
import { createDefaultScale, createDefaultTypographyToken } from "./constants";
import { useDynamicGoogleFont } from "./hooks/useDynamicGoogleFont";
import { brand, steps, color, contrast } from "./model";
import { useSession } from "./session";
import { Field, Modal, Transfer, CopyButton } from "./Controls";
import { generateExport } from "./utils/export";

const Scene = lazy(() => import("./Scene"));
const groups = ["Colors", "Roles", "Typography", "Breakpoints"];
const icons = [Palette, Layers, Type, Monitor];
const scenes = ["Sign in", "Dashboard", "Marketing", "Command"];
const storage = "alloy:selection";
function initialSelection() {
  try {
    return sessionStorage.getItem(storage) || "primary.500";
  } catch {
    return "primary.500";
  }
}

type ScaleProps = {
  s: string;
  values: Record<number, string>;
  selected: string;
  pick: (key: string) => void;
};
function Swatches({
  s,
  values,
  selected,
  pick,
  matrix = false,
}: ScaleProps & { matrix?: boolean }) {
  return (
    <div className="strip">
      {Object.entries(values).map(([k, v]) => (
        <button
          key={k}
          aria-label={s + "." + k}
          title={s + "." + k + " " + v}
          aria-pressed={selected === s + "." + k}
          style={{ background: v }}
          onClick={() => pick(s + "." + k)}
        >
          {matrix && <span>{k}</span>}
        </button>
      ))}
    </div>
  );
}

const ScaleRow = memo(
  function ScaleRow(props: ScaleProps) {
    const { s, values, selected, pick } = props;
    return (
      <details open={!!selected}>
        <summary>
          <ChevronRight />
          {s}
          <small className="end">{Object.keys(values).length}</small>
        </summary>
        <Swatches {...props} />
        <div className="steps">
          {Object.entries(values).map(([k, v]) => (
            <button
              key={k}
              aria-pressed={selected === s + "." + k}
              onClick={() => pick(s + "." + k)}
            >
              <i className="chip" style={{ background: v }} />
              {k}
              <code className="end">{v.toUpperCase()}</code>
            </button>
          ))}
        </div>
      </details>
    );
  },
  (a, b) =>
    a.s === b.s &&
    a.selected === b.selected &&
    a.pick === b.pick &&
    (a.values === b.values ||
      JSON.stringify(a.values) === JSON.stringify(b.values)),
);

export default function App() {
  const {
    theme: t,
    origin,
    edit,
    commit,
    undo,
    redo,
    saved,
    error,
    warn,
    canUndo,
    canRedo,
  } = useSession();
  const [selection, select] = useState(initialSelection);
  const [group, tab] = useState(0),
    [query, search] = useState("");
  const [scene, show] = useState(scenes[0]),
    [inspect, mode] = useState(true),
    [matrix, grid] = useState(false);
  const [before, compare] = useState(false),
    [narrow, width] = useState(false);
  const [panel, view] = useState("library"),
    [hide, collapse] = useState(false),
    [modal, open] = useState("");
  const [draft, tint] = useState<string>(),
    [name, setName] = useState("");
  const [left, size] = useState(254);
  const input = useRef<HTMLInputElement>(null);
  const refs = steps(t);
  const valid = (key: string) =>
    key.startsWith("type:")
      ? Object.hasOwn(t.typography, key.slice(5))
      : key.startsWith("bp:")
        ? Object.hasOwn(t.breakpoints, key.slice(3))
        : !!color(t, key) &&
          (refs.includes(key) || t.semantics.some((s) => s.name === key));
  const key = valid(selection)
    ? selection
    : refs.includes("primary.500")
      ? "primary.500"
      : refs[0];
  const role = t.semantics.find((x) => x.name === key);
  const type = key.startsWith("type:") ? key.slice(5) : "",
    bp = key.startsWith("bp:") ? key.slice(3) : "";
  const [scale, step] = key.split(".");
  const value = color(t, key) || "#ffffff";
  const live =
    draft && !role && !type && !bp
      ? {
          ...t,
          primitives: {
            ...t.primitives,
            [scale]: { ...t.primitives[scale], [step]: draft },
          },
        }
      : t;
  const uses = t.semantics.filter((s) => s.value === key);
  const opaque = [color(live, brand), color(live, "text-brand-primary")].every(
    (v) => v?.length !== 9,
  );
  const ratio = contrast(
    color(live, brand) || "#ffc404",
    color(live, "text-brand-primary") || "#111",
  );
  const [font, changeFont] = useState(false);
  useDynamicGoogleFont(t.fontFamily);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        collapse(false);
        view("library");
        requestAnimationFrame(() => input.current?.focus());
      }
      if (e.key === "Escape") tint(undefined);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const activate = useCallback((id: string, category = 0) => {
    tint(undefined);
    select(id);
    view("inspector");
    compare(false);
    tab(category);
    try {
      sessionStorage.setItem(storage, id);
    } catch {
      /* storage disabled */
    }
  }, []);
  function pick(id: string) {
    if (!valid(id)) {
      warn("This scene uses a fallback. Add " + id + " to edit it.");
      return;
    }
    const category = id.startsWith("type:")
      ? 2
      : id.startsWith("bp:")
        ? 3
        : refs.includes(id)
          ? 0
          : 1;
    activate(id, category);
  }
  const matches = (s: string) =>
    s.toLowerCase().includes(query.trim().toLowerCase());
  const entries = [
    refs,
    t.semantics.map((s) => s.name),
    Object.keys(t.typography).map((s) => "type:" + s),
    Object.keys(t.breakpoints).map((s) => "bp:" + s),
  ];
  const found = !query
    ? entries[group]
    : entries
        .flat()
        .filter((k) =>
          matches(
            k +
              " " +
              color(t, k) +
              " " +
              (t.semantics.find((x) => x.name === k)?.value || ""),
          ),
        );
  const scales = Object.keys(t.primitives).sort((a, b) =>
    a === "primary" ? -1 : b === "primary" ? 1 : 0,
  );
  function add() {
    const n = name.trim().toLowerCase();
    if (
      !n ||
      entries[group].some(
        (x) => x.replace(/^(type|bp):/, "").split(".")[0] === n,
      ) ||
      n in Object.prototype
    ) {
      warn("Choose a unique name.");
      return;
    }
    const ok = edit((d) => {
      if (group === 0) d.primitives[n] = createDefaultScale();
      if (group === 1)
        d.semantics.push({ type: "color", name: n, value: refs[0] });
      if (group === 2) d.typography[n] = createDefaultTypographyToken();
      if (group === 3) d.breakpoints[n] = "800px";
    });
    if (ok) {
      open("");
      select([n + ".500", n, "type:" + n, "bp:" + n][group]);
      view("inspector");
      search("");
    }
  }
  const setColor = (v: string) =>
    edit((d) => {
      d.primitives[scale][Number(step)] = v;
    });
  const finishDrag = useEffectEvent(() => {
    if (draft) {
      setColor(draft);
      tint(undefined);
    }
  });
  useEffect(() => {
    const finish = () => finishDrag();
    const cancel = () => tint(undefined);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
    };
  }, []);
  const remove = () => {
    if (
      edit((d) => {
        if (type) delete d.typography[type];
        else if (bp) delete d.breakpoints[bp];
        else if (role) d.semantics = d.semantics.filter((x) => x.name !== key);
        else {
          for (const s of d.semantics)
            if (s.value.startsWith(scale + ".")) s.value = color(d, s.value)!;
          delete d.primitives[scale];
        }
      })
    )
      open("");
  };
  const title =
    modal === "Add"
      ? "New " + ["scale", "role", "text style", "breakpoint"][group]
      : modal;
  const direct = !type && !role && !bp;
  return (
    <div
      className={"studio " + (hide ? "collapsed" : "")}
      data-panel={panel}
      style={{ "--left": left + "px" } as CSSProperties}
    >
      <header>
        <h1>
          <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
            <path
              fill="currentColor"
              d="M1 22 11 3h5L6 22zm8 0 8-15 3 5-5 10zm8 0 4-8 4 8z"
            />
          </svg>
          Alloy
        </h1>
        <button className="document" onClick={() => open("Presets")}>
          <span>{t.name}</span>
          <ChevronDown />
        </button>
        <button
          title="Rename or reset document"
          className="save"
          onClick={() => open("Document")}
        >
          <CloudCheck />
          {saved ? "Saved locally" : "Not saved"}
        </button>
        <div className="row end">
          <button
            title="Undo"
            aria-label="Undo"
            disabled={!canUndo}
            onClick={undo}
          >
            <Undo2 />
          </button>
          <button aria-label="Redo" disabled={!canRedo} onClick={redo}>
            <Redo2 />
          </button>
          <button
            className="import"
            aria-label="Import"
            onClick={() => open("Import")}
          >
            <Upload />
            <span>Import</span>
          </button>
          <button
            className="solid"
            aria-label="Export"
            onClick={() => open("Export")}
          >
            <Download />
            <span>Export</span>
          </button>
        </div>
      </header>
      <nav className="mobile">
        {["library", "canvas", "inspector"].map((x, i) => (
          <button key={x} aria-pressed={panel === x} onClick={() => view(x)}>
            {["Tokens", "Preview", "Inspector"][i]}
          </button>
        ))}
        <button aria-label="Document settings" onClick={() => open("Document")}>
          <SlidersHorizontal />
        </button>
      </nav>
      <div className="space" role="main">
        <aside aria-label="Token library" className="library">
          <div className="row heading">
            Tokens
            <button
              className="end"
              title="Add token"
              aria-label="Add token"
              onClick={() => {
                setName("");
                open("Add");
              }}
            >
              <Plus />
            </button>
          </div>
          <label className="search">
            <Search />
            <input
              ref={input}
              type="search"
              placeholder="Search tokens"
              aria-label="Search tokens"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <kbd>⌘ K</kbd>
          </label>
          {groups.map((label, i) => {
            const Icon = icons[i];
            return (
              <button
                key={label}
                className="group"
                aria-pressed={group === i}
                onClick={() => {
                  tab(i);
                  search("");
                }}
              >
                <Icon />
                {label}
                <small className="end">{entries[i].length}</small>
              </button>
            );
          })}
          <hr />
          <div className="row heading">
            {query
              ? "Results"
              : [
                  "Color scales",
                  "Semantic roles",
                  "Text styles",
                  "Viewport sizes",
                ][group]}
            <button
              className="end"
              aria-label="View matrix"
              onClick={() => {
                grid(true);
                view("canvas");
              }}
            >
              <Grid2x2 />
            </button>
          </div>
          {group === 0 && !query
            ? scales.map((s) => (
                <ScaleRow
                  key={s}
                  s={s}
                  values={live.primitives[s]}
                  selected={scale === s ? key : ""}
                  pick={activate}
                />
              ))
            : found.map((k) => (
                <button
                  className="item"
                  key={k}
                  aria-pressed={key === k}
                  onClick={() => pick(k)}
                >
                  {!k.includes(":") && (
                    <i
                      className="chip"
                      style={{ background: color(t, k) || "" }}
                    />
                  )}
                  {k.replace(/^(type|bp):/, "")}
                </button>
              ))}
          {!found.length && <p>No tokens found.</p>}
          <input
            aria-label="Library width"
            className="resize"
            type="range"
            min="220"
            max="330"
            value={left}
            onChange={(e) => size(+e.target.value)}
          />
        </aside>
        <section className="workspace">
          <div className="toolbar row">
            <button
              className="desktop"
              aria-label="Toggle library"
              onClick={() => collapse(!hide)}
            >
              <PanelLeft />
            </button>
            <select
              aria-label="Preview scene"
              value={matrix ? "Matrix" : scene}
              onChange={(e) => {
                grid(e.target.value === "Matrix");
                if (e.target.value !== "Matrix") show(e.target.value);
              }}
            >
              {[...scenes, "Matrix"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <div className="row end">
              {!matrix && (
                <>
                  <button
                    aria-label="Mobile width"
                    title="Mobile width"
                    aria-pressed={narrow}
                    onClick={() => width(!narrow)}
                  >
                    {narrow ? <Smartphone /> : <Monitor />}
                  </button>
                  <button
                    aria-label="Compare original"
                    title="Compare original"
                    aria-pressed={before}
                    onClick={() => compare(!before)}
                  >
                    <Columns2 />
                    <span>Compare</span>
                  </button>
                </>
              )}
              <button
                aria-label="Toggle matrix"
                aria-pressed={matrix}
                onClick={() => grid(!matrix)}
              >
                <Grid2x2 />
              </button>
            </div>
          </div>
          {matrix ? (
            <div className="matrix">
              <h2>Color matrix</h2>
              {scales.map((s) => (
                <section key={s}>
                  <h3>{s}</h3>
                  <Swatches
                    s={s}
                    values={live.primitives[s]}
                    selected={key}
                    pick={activate}
                    matrix
                  />
                </section>
              ))}
            </div>
          ) : (
            <div className="canvas">
              <div className="mode row">
                <button aria-pressed={inspect} onClick={() => mode(true)}>
                  <MousePointer2 />
                  Inspect
                </button>
                <button aria-pressed={!inspect} onClick={() => mode(false)}>
                  <Play />
                  Interact
                </button>
              </div>
              <div className="stage" style={{ maxWidth: narrow ? 360 : 452 }}>
                <div className="row caption">
                  <Maximize2 />
                  {before ? "Original" : scene}{" "}
                  <span className="end">{before ? origin.name : t.name}</span>
                </div>
                <Suspense fallback={<p>Loading scene…</p>}>
                  <Scene
                    key={scene + inspect}
                    t={before ? origin : live}
                    inspect={inspect}
                    scene={scene}
                    pick={(id) => (before ? compare(false) : pick(id))}
                  />
                </Suspense>
              </div>
              <div className="row status">
                {before
                  ? "Original snapshot · Compare to return"
                  : inspect
                    ? "Select a button or title to inspect"
                    : "Interactive demo · No data sent"}
              </div>
            </div>
          )}
        </section>
        <aside aria-label="Inspector" className="inspector">
          <div className="heading row">
            <button
              className="back"
              aria-label="Back to library"
              onClick={() => view("library")}
            >
              <ArrowLeft />
            </button>
            Inspector
            <button
              aria-label="Delete selection"
              className="end"
              onClick={() => open("Remove")}
            >
              <Trash2 />
            </button>
          </div>
          <div className="selected row">
            {direct || role ? (
              <i style={{ background: draft || value }} />
            ) : (
              <Type />
            )}
            <div>
              <small>
                {type
                  ? "Typography"
                  : bp
                    ? "Breakpoint"
                    : role
                      ? "Semantic role"
                      : "Color primitive"}
              </small>
              <h2>{type || bp || key}</h2>
            </div>
          </div>
          {direct && (
            <>
              <div
                className="picker"
                key={key}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget) && draft) {
                    setColor(draft);
                    tint(undefined);
                  }
                }}
                onKeyUp={() => {
                  if (draft) {
                    setColor(draft);
                    tint(undefined);
                  }
                }}
              >
                <HexColorPicker
                  color={draft || value.slice(0, 7)}
                  onChange={(v) =>
                    tint(v + (value.length === 9 ? value.slice(7) : ""))
                  }
                />
              </div>
              <div className="hex row">
                <Field
                  label="HEX"
                  value={(draft || value).toUpperCase()}
                  save={setColor}
                />
                <CopyButton label="Copy hex" text={draft || value} />
              </div>
              <hr />
              <div className="row heading">
                Used by <small>{uses.length}</small>
              </div>
              {!uses.length && <p>No linked roles yet.</p>}
              {uses.map((s) => (
                <button
                  className="item"
                  key={s.name}
                  onClick={() => pick(s.name)}
                >
                  <Link2 />
                  {s.name}
                  <ArrowUpRight className="end" />
                </button>
              ))}
            </>
          )}
          {role && (
            <section className="stack">
              <Field
                label="Role name"
                value={key}
                save={(v) => {
                  const ok = edit((d) => {
                    d.semantics.find((x) => x.name === key)!.name = v;
                  });
                  if (ok) select(v);
                  return ok;
                }}
              />
              <label className="field">
                Source
                <select
                  value={role.value}
                  onChange={(e) =>
                    edit((d) => {
                      d.semantics.find((x) => x.name === key)!.value =
                        e.target.value;
                    })
                  }
                >
                  {[...new Set([role.value, ...refs])].map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <Field
                label="Reference or HEX"
                value={role.value}
                save={(v) =>
                  edit((d) => {
                    d.semantics.find((x) => x.name === key)!.value = v;
                  })
                }
              />
              {refs.includes(role.value) && (
                <button className="solid" onClick={() => pick(role.value)}>
                  Edit {role.value}
                  <ArrowUpRight />
                </button>
              )}
              <p>
                Remap this role here, or edit the source to change all linked
                roles.
              </p>
            </section>
          )}
          {type && (
            <section className="stack">
              <Field
                label="Font family"
                value={t.fontFamily}
                save={(v) =>
                  edit((d) => {
                    d.fontFamily = v;
                  })
                }
              />
              {(["size", "weight", "lineHeight", "letterSpacing"] as const).map(
                (k) => (
                  <Field
                    key={k}
                    label={k}
                    value={String(t.typography[type][k])}
                    save={(v) =>
                      edit((d) => {
                        Object.assign(d.typography[type], {
                          [k]: k === "weight" ? Number(v) : v,
                        });
                      })
                    }
                  />
                ),
              )}
              <button onClick={() => changeFont(!font)}>Change sample</button>
              <div
                style={{
                  fontFamily: t.fontFamily,
                  fontSize: t.typography[type].size,
                  fontWeight: t.typography[type].weight,
                  lineHeight: t.typography[type].lineHeight,
                  letterSpacing: t.typography[type].letterSpacing,
                }}
              >
                {font ? "0123456789" : "Aa Bb Cc"}
              </div>
              <p>
                Scenes use title-large, caption, body and display-small. Other
                styles appear here.
              </p>
            </section>
          )}
          {bp && (
            <section className="stack">
              <Field
                label="Viewport threshold"
                value={t.breakpoints[bp]}
                save={(v) =>
                  edit((d) => {
                    d.breakpoints[bp] = v;
                  })
                }
              />
              <p>
                Exported as --breakpoint-{bp}. Scene width is controlled
                independently.
              </p>
            </section>
          )}
          <hr />
          <div className="heading row">Button contrast</div>
          <div className="contrast row">
            <strong
              style={{
                background: color(live, brand) || "#ffc404",
                color: color(live, "text-brand-primary") || "#111",
              }}
            >
              Aa
            </strong>
            <b>{opaque ? ratio.toFixed(2) + " : 1" : "Alpha"}</b>
            <small className="end">
              {!opaque ? "Review" : ratio >= 4.5 ? "✓ AA" : "Low"}
            </small>
          </div>
          {ratio < 4.5 && (
            <p>Adjust text-brand-primary for stronger contrast.</p>
          )}
          <footer>
            <CopyButton label="Copy CSS" text={() => generateExport(t)} />
          </footer>
        </aside>
      </div>
      {modal && (
        <Modal title={title} close={() => open("")}>
          {modal === "Document" ? (
            <>
              <Field
                label="Document name"
                value={t.name}
                save={(v) =>
                  edit((d) => {
                    d.name = v;
                  })
                }
              />
              <p>
                {saved
                  ? "Saved in this browser"
                  : "Save unavailable. Export Alloy JSON to keep your work."}
              </p>
              <button
                onClick={() => {
                  commit(origin);
                  open("");
                }}
              >
                <RotateCcw />
                Reset to starting point
              </button>
            </>
          ) : modal === "Add" ? (
            <>
              <input
                aria-label="Name"
                placeholder="Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button className="solid" onClick={add}>
                Create
              </button>
            </>
          ) : modal === "Remove" ? (
            <>
              <p>
                Remove {direct ? "scale " + scale : key}?{" "}
                {direct && "Linked roles will keep their current HEX values."}
              </p>
              {direct &&
                t.semantics
                  .filter((x) => x.value.startsWith(scale + "."))
                  .map((s) => <code key={s.name}>{s.name}</code>)}
              <button className="solid" onClick={remove}>
                Confirm removal
              </button>
            </>
          ) : (
            <Transfer
              title={modal}
              t={t}
              apply={(v) => {
                if (commit(v, true)) {
                  open("");
                  select("primary.500");
                  tab(0);
                  search("");
                  compare(false);
                }
              }}
            />
          )}
          {error && (
            <button role="alert" onClick={() => warn("")}>
              {error}
            </button>
          )}
        </Modal>
      )}
      {error && !modal && (
        <button className="toast" role="alert" onClick={() => warn("")}>
          {error} ×
        </button>
      )}
    </div>
  );
}
