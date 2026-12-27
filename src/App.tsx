import { useLocalWorkspace } from "./useLocalWorkspace";
import { FollowToken } from "./follow";
import { SceneSample, TokenSample } from "./GraphSample";
import { createContext, useContext } from "react";
import { Language, useText } from "./language";
import {
  memo,
  useCallback,
  lazy,
  Suspense,
  useState,
  useRef,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { HexColorPicker } from "react-colorful";
import {
  IconSearch,
  IconChevronDown,
  IconChevronRight,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconUpload,
  IconDownload,
  IconPlus,
  IconTrash,
  IconArrowUpRight,
  IconPointer,
  IconPlayerPlay,
  IconColumns2,
  IconLayoutColumns,
  IconLayoutGrid,
  IconStack2,
  IconTypography,
  IconPalette,
  IconDeviceDesktop,
  IconDeviceMobile,
  IconLayoutSidebar,
  IconAdjustmentsHorizontal,
  IconCloudCheck,
  IconRotate,
  IconArrowLeft,
  IconLink,
  IconArrowsMaximize,
} from "@tabler/icons-react";
import { createDefaultScale, createDefaultTypographyToken } from "./constants";
import { brand, steps, color, contrast, previewSize } from "./model";
import { CommandPalette, SourceSelection } from "./Palette";
import { Components } from "./Components";
import { samples } from "./samples";
import type { Definition } from "./studioProtocol";
import { Navigation, ProjectView, Contents, Divider, DraftBadge } from "./Workspace";
import { active, changes, type Draft } from "./draft";
import { binding, locate } from "./definitions";
import { ProjectRole } from "./ProjectRole";
import { Original } from "./Original";
import { Segments } from "./Studio";
import type { RoleDraft } from "./LocalFrame";
import { layoutKey, local as localPage, restore, withRouteCard } from "./orbitLayout";
import { appearances, demo, home, migrate, panels, scenes, seconds, stages, usePreference, validRegistry, views, type Branch } from "./preferences";
import type { Theme } from "./model";
import { useSession } from "./session";
import { Field, Modal, PaletteEditor, Transfer, CopyButton } from "./Controls";
import { generateExport } from "./utils/export";

const Orbit = lazy(() => import("./Orbit"));
const Scene = lazy(() => import("./Scene"));
// A phone shows one pane at a time and starts from the product.
const phone = matchMedia("(max-width: 760px)");
// Room for one panel beside the product. A wider window shows both.
const middle = matchMedia("(min-width: 761px) and (max-width: 1099px)");
function usePhone() {
  return useSyncExternalStore(changed => {
    phone.addEventListener("change", changed);
    return () => phone.removeEventListener("change", changed);
  }, () => phone.matches);
}
const groups = ["Colors", "Roles", "Typography", "Breakpoints"];
const icons = [IconPalette, IconStack2, IconTypography, IconDeviceDesktop];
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
          <IconChevronRight />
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

/** Enough of a saved definition to find it again in the index. */
function validSource(item: Definition | null) {
  return item === null || (typeof item.name === "string" && typeof item.source?.file === "string");
}

const Local = createContext<ReturnType<typeof useLocalWorkspace>>(null);

export default function App() {
  const local = useLocalWorkspace();
  const [appearance, changeAppearance] = usePreference("appearance", "light", a => appearances.includes(a));
  useLayoutEffect(() => { document.documentElement.dataset.studioTheme = appearance; }, [appearance]);
  if (local && !local.event) return local.toolbar;
  return <Local.Provider value={local}><Projects appearance={appearance} changeAppearance={changeAppearance} /></Local.Provider>;
}

type Appearance = { appearance: string; changeAppearance: (value: string) => void };

function Projects(look: Appearance) {
  const workspace = useContext(Local)?.event;
  const initial = workspace ? { ...home, project: workspace.workspace, id: workspace.id } : home;
  const [registry, update] = usePreference(workspace ? "projects:" + workspace.id : "projects", {
    active: initial.id, branches: [initial, demo],
  }, validRegistry);
  const [seed, setSeed] = useState<Theme>();
  const current = registry.branches.find(b => b.id === registry.active)!;
  function switchTo(branch: Branch, snapshot?: Theme) {
    setSeed(snapshot);
    update({
      active: branch.id,
      branches: registry.branches.some(b => b.id === branch.id)
        ? registry.branches : [...registry.branches, branch],
    });
  }
  const [language, changeLanguage] = usePreference("language", "en", l => ["en","it"].includes(l));
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  return <Language value={language}>
    <Editor {...look} language={language} changeLanguage={changeLanguage} key={current.id} current={current} branches={registry.branches}
    seed={seed} switchTo={switchTo} />
  </Language>;
}

function Editor({ current, branches, seed, switchTo, language, changeLanguage, appearance, changeAppearance }: Appearance & {
  language: string;
  changeLanguage: (value: string) => void;
  current: Branch;
  branches: Branch[];
  seed?: Theme;
  switchTo: (branch: Branch, snapshot?: Theme) => void;
}) {
  const {
    theme: t,
    origin,
    backup, needsRecovery, recover,
    edit,
    commit,
    undo,
    redo,
    saved,
    error,
    warn,
    canUndo,
    canRedo,
  } = useSession(current.id, seed);
  const local = useContext(Local);
  const prefix = current.id + ":";
  const txt = useText();
  const tr = (en: string, it: string) => language === "it" ? it : en;
  useState(() => migrate(prefix));
  const [page, setPage] = usePreference(prefix+"page", "Studio", v => views.includes(v));
  const [selection, select] = usePreference<string>(prefix+"selection", "primary.500", Boolean);
  const [group, tab] = usePreference(prefix+"group", 0, i => Number.isInteger(i) && !!groups[i]);
  const [query, search] = useState("");
  const [scene, show] = usePreference(prefix+"scene", scenes[0], s => scenes.includes(s));
  const [inspect, mode] = usePreference(prefix+"inspect", true, () => true);
  const [matrix, grid] = usePreference(prefix+"matrix", false, () => true);
  const [before, compare] = useState(false);
  const [narrow, width] = usePreference(prefix+"narrow", false, () => true);
  const [panel, view] = usePreference(prefix+"panel", middle.matches ? "inspector" : "canvas", p => panels.includes(p));
  const [stage, setStage] = usePreference(prefix+"stage", stages[0], s => stages.includes(s));
  const [split, divide] = usePreference(prefix+"split", false, () => true);
  const [splitAt, moveSplit] = usePreference(prefix+"ratio", 50, n => n >= 30 && n <= 70);
  const [second, setSecond] = usePreference(prefix+"second", seconds[0], s => seconds.includes(s));
  const small = usePhone();
  const paired = split && (!small || panel === "second");
  const [layout, arrange] = useState(() => restore(layoutKey(prefix), local?.event?.id === current.id));
  const [frame, chooseFrame] = usePreference(prefix+"frame", "", () => true);
  const place = useRef<number[]>(undefined);
  const [trial, attempt] = useState<Draft>();
  const [projectDraft, setProjectDraft] = useState<RoleDraft>();
  const navigate = useCallback((next: string) => {
    if (next === "Orbit") {
      setStage("Orbit");
      if (phone.matches) view("canvas");
    }
    setPage(next === "Orbit" ? "Studio" : next);
  }, [setPage, setStage, view]);
  const [opener, cameFrom] = useState("canvas");
  const [hide, collapse] = usePreference(prefix+"hide", false, () => true);
  const [focus, concentrate] = usePreference(prefix+"focus", false, () => true);
  const [modal, setModal] = useState(needsRecovery ? "Recover session" : "");
  function open(next: string) {
    warn("");
    setModal(next);
  }
  const recovery = useRef<HTMLTextAreaElement>(null);
  const [draft, tint] = useState<string>(),
    [name, setName] = useState("");
  const [left, size] = usePreference(prefix+"left", 254, n => n >= 220 && n <= 330);
  const [right, resize] = usePreference(prefix+"right", 308, n => n >= 270 && n <= 380);
  const [impactStart, setImpactStart] = usePreference(prefix+"node", "", () => true);
  const [selectionSource, remember] = usePreference<Definition | null>(prefix+"source", null, validSource);
  const setSource = (item?: Definition) => remember(item ?
    { kind: item.kind, name: item.name, context: item.context, source: item.source } : null);
  const [sample, showSample] = usePreference(prefix+"component", samples[0], s => samples.includes(s));
  const workspace = local?.event?.id === current.id ? local.event : undefined;
  // Following a token from Orbit keeps its sessions until the user returns.
  const [trail, setTrail] = useState<{ back: () => void; orbit: boolean }>();
  if (trail && page !== "Graph") setTrail(undefined);
  const source = locate(workspace?.registry, selectionSource ?? undefined);
  const details = source && workspace?.root &&
    <SourceSelection key={source.kind + source.name + source.source.file} item={source} root={workspace.root} tr={tr} />;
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
  const drafts = changes(origin, live);
  const draftShown = active(drafts, key, live);
  const uses = t.semantics.filter((s) => s.value === key);
  const ratio = contrast(color(live, "text-brand-primary") ?? "", color(live, brand) ?? "");
  const known = Number.isFinite(ratio);
  const [font, changeFont] = useState(false);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.key === "Escape") tint(undefined);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const activate = useCallback((id: string, category = 0) => {
    if (!workspace) setImpactStart("");
    tint(undefined);
    select(id);
    if (panel !== "inspector") cameFrom(panel);
    view("inspector");
    compare(false);
    tab(category);
    navigate("Studio");
    concentrate(false);
  }, [select, view, tab, navigate, concentrate, workspace, setImpactStart, panel]);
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
      warn(txt("Choose a unique name."));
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
        else if (bp) {
          delete d.breakpoints[bp];
          for (const token of Object.values(d.typography)) delete token.sizes?.[bp];
        }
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
  function follow(item: Definition, back: () => void) {
    setSource(item);
    setImpactStart(item.name);
    setTrail({ back, orbit: page === "Studio" && stage === "Orbit" });
    navigate("Graph");
  }
  // A second pane that is closed leaves the product on a phone.
  const pane = panel === "second" && !split ? "canvas" : panel;
  const main = page === "Preview" ? "Scene" : stage;
  const inStage = page === "Studio" || page === "Preview";
  const chosen = layout.frames.find(f => f.id === frame) ?? layout.frames[0];
  // A local page has no scene that Studio can draw itself.
  const shown = main === "Orbit" && chosen.scene !== localPage ? chosen
    : { scene, theme: "Current" as const, width: narrow ? 360 : 1280, completed: false };
  const projectRole = workspace && <ProjectRole registry={workspace.registry} value={draft || value}
    shared={projectDraft} share={setProjectDraft} open={layout.frames.some(f => f.scene === localPage)} tr={tr} />;
  function toggleSplit() {
    divide(!paired);
    if (small) view(paired ? "canvas" : "second");
  }
  const title =
    modal === "Add"
      ? "New " + ["scale", "role", "text style", "breakpoint"][group]
      : modal;
  const direct = !type && !role && !bp;
  return (
    <div
      className={"studio " + (hide ? "collapsed " : "") + (focus ? "focused" : "")}
      data-page={page}
      data-panel={pane}
      style={{ "--left": left + "px", "--right": right + "px" } as CSSProperties}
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
          <IconChevronDown />
        </button>
        <button
          title={txt("Rename or reset document")}
          className="save"
          onClick={() => open("Document")}
        >
          <IconCloudCheck />
          {saved ? txt("Saved locally") : txt("Not saved")}
        </button>
        {(draftShown || trial || projectDraft) && <div className="drafts">
          {projectDraft && <DraftBadge note={tr("Local frames only", "Solo riquadri locali")} open={() => navigate("Orbit")} tr={tr}
            draft={{ token: projectDraft.name, before: binding(workspace?.registry, projectDraft.name).value || "—", after: projectDraft.value }} />}
          {trial && <DraftBadge note={tr("Orbit frames only", "Solo riquadri Orbit")} open={() => navigate("Orbit")} tr={tr} draft={trial} />}
          {draftShown && <DraftBadge draft={draftShown} more={drafts.length - 1} open={() => navigate("Changes")} tr={tr} />}
        </div>}
        <div className="row end">
          <button
            title={txt("Undo")}
            aria-label={txt("Undo")}
            disabled={!canUndo}
            onClick={undo}
          >
            <IconArrowBackUp />
          </button>
          <button aria-label={txt("Redo")} disabled={!canRedo} onClick={redo}>
            <IconArrowForwardUp />
          </button>
          <button
            className="import"
            aria-label={txt("Import")}
            onClick={() => open("Import")}
          >
            <IconUpload />
            <span>{txt("Import")}</span>
          </button>
          <button
            className="solid"
            aria-label={txt("Export")}
            onClick={() => open("Export")}
          >
            <IconDownload />
            <span>{txt("Export")}</span>
          </button>
        </div>
      </header>
      <Navigation palette={<CommandPalette tr={tr} tokens={entries.flat()} registry={workspace?.registry}
        activity={workspace && local?.toolbar} navigate={navigate} pick={pick} choose={item => {
          setSource(item);
          if (!item) showSample("Primary button");
          if (item?.kind === "token") setImpactStart(item.name);
          navigate(item?.kind === "token" ? "Graph" : "Components");
        }} />} current={current} branches={branches}
        switchTo={(b, fork) => switchTo(b, fork ? t : undefined)}
        page={page} navigate={navigate} focus={focus} toggle={() => concentrate(!focus)}
        language={language} changeLanguage={changeLanguage}
        appearance={appearance} changeAppearance={changeAppearance} tr={tr} />
      {page === "Studio" && <nav className="mobile" aria-label={tr("Panels","Pannelli")}>
        {["canvas", "library", "inspector", ...(small && split ? ["second"] : [])].map((x, i) => (
          <button key={x} aria-pressed={pane === x} onClick={() => {
            if (panel !== "inspector") cameFrom(panel);
            view(x);
          }}>
            {txt(["Preview", "Tokens", "Inspector", "Compare"][i])}
          </button>
        ))}
        <button aria-label={txt("Document settings")} onClick={() => open("Document")}>
          <IconAdjustmentsHorizontal />
        </button>
      </nav>}
      {!inStage && <ProjectView back={trail?.back} source={source?.kind === "token" && details}
          components={<Components t={t} registry={workspace?.registry} selected={key} pick={pick} tr={tr}
            source={source?.kind === "component" && details}
            component={source?.kind === "component" ? source : sample}
            choose={item => {
              if (typeof item !== "string") setSource(item);
              else {
                showSample(item);
                if (source?.kind === "component") setSource(undefined);
              }
            }} />}
          workspace={workspace} start={impactStart}
          change={node => {
            setImpactStart(node);
            setSource(undefined);
            if (!workspace && valid(node)) select(node);
          }}
          sample={node => workspace
            ? <TokenSample registry={workspace.registry} node={node} openOrbit={() => navigate("Orbit")} tr={tr} />
            : <SceneSample t={live} component={shown.scene === "RouteCard" ? "" : sample} scene={shown.scene}
                narrow={shown.width === 360} node={node} pick={pick} tr={tr} />}
          page={page} selected={key} current={current} t={live} origin={origin}
          edit={() => {
            const next = withRouteCard(layout);
            arrange(next.layout);
            chooseFrame(next.id);
            place.current = undefined;
            navigate("Orbit");
          }}
          pick={pick} tr={tr} />}
      {(inStage || trail?.orbit) && <div className="space" role="main" style={inStage ? undefined : { display: "none" }}>
        <aside aria-label={txt("Token library")} className="library">
          <div className="row heading">
            {txt("Tokens")}
            <button
              className="end"
              title={txt("Add token")}
              aria-label={txt("Add token")}
              onClick={() => {
                setName("");
                open("Add");
              }}
            >
              <IconPlus />
            </button>
          </div>
          <label className="search">
            <IconSearch />
            <input
              type="search"
              placeholder={txt("Search tokens")}
              aria-label={txt("Search tokens")}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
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
                {txt(label)}
                <small className="end">{entries[i].length}</small>
              </button>
            );
          })}
          <hr />
          <div className="row heading">
            {txt(query
              ? "Results"
              : [
                  "Color scales",
                  "Semantic roles",
                  "Text styles",
                  "Viewport sizes",
                ][group])}
            <button
              className="end"
              aria-label={txt("View matrix")}
              onClick={() => {
                grid(true);
                setStage("Scene");
                view("canvas");
              }}
            >
              <IconLayoutGrid />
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
          {!found.length && <p>{txt("No tokens found.")}</p>}
        </aside>
        <Divider side="left" label={txt("Library width")} value={left} change={size} />
        <Divider side="right" label={tr("Inspector width","Larghezza proprietà")} value={right} change={resize} />
        <section className="workspace">
          <div className="toolbar row">
            <button
              className="desktop"
              aria-label={txt("Toggle library")}
              onClick={() => collapse(!hide)}
            >
              <IconLayoutSidebar />
            </button>
            {page === "Studio" && <Segments title={tr("Main area", "Area principale")} value={stage} onChange={setStage}
              options={stages.map(value => ({ value, label: tr(value, value === "Scene" ? "Scena" : value) }))} />}
            {main === "Scene" && <select
              aria-label={txt("Preview scene")}
              value={matrix ? "Matrix" : scene}
              onChange={(e) => {
                grid(e.target.value === "Matrix");
                if (e.target.value !== "Matrix") show(e.target.value);
              }}
            >
              {[...scenes, "Matrix"].map((x) => (
                <option key={x} value={x}>{txt(x)}</option>
              ))}
            </select>}
            <div className="row end">
              {main === "Scene" && !matrix && (
                <>
                  <button
                    aria-label={txt("Mobile width")}
                    title={txt("Mobile width")}
                    aria-pressed={narrow}
                    onClick={() => width(!narrow)}
                  >
                    {narrow ? <IconDeviceMobile /> : <IconDeviceDesktop />}
                  </button>
                  <button
                    aria-label={txt("Compare original")}
                    title={txt("Compare original")}
                    aria-pressed={before}
                    onClick={() => compare(!before)}
                  >
                    <IconColumns2 />
                    <span>{txt("Compare")}</span>
                  </button>
                </>
              )}
              {main === "Scene" && <button
                aria-label={txt("Toggle matrix")}
                aria-pressed={matrix}
                onClick={() => grid(!matrix)}
              >
                <IconLayoutGrid />
              </button>}
              <button aria-label={tr("Second pane", "Secondo riquadro")} title={tr("Second pane", "Secondo riquadro")}
                aria-pressed={paired} onClick={toggleSplit}>
                <IconLayoutColumns />
              </button>
            </div>
          </div>
          <div className="panes" data-split={split || undefined} style={{ "--split": splitAt + "%" } as CSSProperties}>
          {main === "Orbit" ? <Suspense fallback={<p>{tr("Loading Orbit…", "Caricamento Orbit…")}</p>}>
            <FollowToken value={follow}>
              <Orbit theme={live} origin={origin} prefix={prefix} token={local?.token} workspace={workspace}
                layout={layout} change={arrange} frame={frame} choose={chooseFrame} place={place}
                trial={trial} attempt={attempt} shared={projectDraft} pick={pick} back={() => navigate("Orbit")} />
            </FollowToken>
          </Suspense> : matrix ? (
            <div className="matrix">
              <h2>{txt("Color matrix")}</h2>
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
                  <IconPointer />
                  {txt("Inspect")}
                </button>
                <button aria-pressed={!inspect} onClick={() => mode(false)}>
                  <IconPlayerPlay />
                  {txt("Interact")}
                </button>
              </div>
              <div className="stage" style={{ maxWidth: narrow ? 360 : 452 }}>
                <div className="row caption">
                  <IconArrowsMaximize />
                  {txt(before ? "Original" : scene)}{" "}
                  <span className="end">{before ? origin.name : t.name}</span>
                </div>
                <Suspense fallback={<p>{txt("Loading scene…")}</p>}>
                  <Scene
                    key={scene + inspect}
                    t={before ? origin : live}
                    inspect={inspect}
                    scene={scene}
                    narrow={narrow}
                    pick={(id) => (before ? compare(false) : pick(id))}
                  />
                </Suspense>
              </div>
              <div className="row status">
                {before
                  ? txt("Original snapshot · Compare to return")
                  : inspect
                    ? txt("Select a button or title to inspect")
                    : txt("Interactive demo · No data sent")}
              </div>
            </div>
          )}
          {split && <>
            <Divider side="split" label={tr("Second pane width", "Larghezza secondo riquadro")} value={splitAt} change={moveSplit} />
            <section className="second" aria-label={tr("Second pane", "Secondo riquadro")}>
              <div className="toolbar row">
                <button className="return" onClick={() => view("canvas")}>
                  <IconArrowLeft />{txt("Back to preview")}
                </button>
                <Segments title={tr("Second pane content", "Contenuto del secondo riquadro")} value={second} onChange={setSecond}
                  options={[["Original", "Originale"], ["Audit", "Verifica"], ["Changes", "Modifiche"]].map(([value, label]) =>
                    ({ value, label: tr(value, label) }))} />
              </div>
              {second === "Original" ? <Original origin={origin} frame={main === "Orbit" ? chosen : shown} /> :
                <div className="report"><Contents page={second} current={current} t={live} origin={origin} tr={tr} /></div>}
            </section>
          </>}
          </div>
        </section>
        <aside aria-label={txt("Inspector")} className="inspector">
          <div className="heading row">
            <button
              className="back"
              aria-label={txt(opener === "library" ? "Back to library" : "Back to preview")}
              onClick={() => view(opener)}
            >
              <IconArrowLeft />
            </button>
            {txt("Inspector")}
            <button
              aria-label={txt("Delete selection")}
              className="end"
              onClick={() => open("Remove")}
            >
              <IconTrash />
            </button>
          </div>
          <div className="selected row">
            {direct || role ? (
              <i style={{ background: draft || value }} />
            ) : (
              <IconTypography />
            )}
            <div>
              <small>
                {type
                  ? txt("Typography")
                  : bp
                    ? txt("Breakpoint")
                    : role
                      ? txt("Semantic role")
                      : txt("Color primitive")}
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
                  label={txt("HEX")}
                  value={(draft || value).toUpperCase()}
                  save={setColor}
                />
                <CopyButton label={txt("Copy hex")} text={draft || value} />
              </div>
              {projectRole}
              <button className="palette-action" onClick={() => open("Edit palette")}>
                <IconPalette />{txt("Edit palette")}
              </button>
              <hr />
              <div className="row heading">
                {txt("Used by")} <small>{uses.length}</small>
              </div>
              {!uses.length && <p>{txt("No linked roles yet.")}</p>}
              {uses.map((s) => (
                <button
                  className="item"
                  key={s.name}
                  onClick={() => pick(s.name)}
                >
                  <IconLink />
                  {s.name}
                  <IconArrowUpRight className="end" />
                </button>
              ))}
            </>
          )}
          {role && (
            <section className="stack">
              <Field
                label={txt("Role name")}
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
                {txt("Source")}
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
                label={txt("Reference or HEX")}
                value={role.value}
                save={(v) =>
                  edit((d) => {
                    d.semantics.find((x) => x.name === key)!.value = v;
                  })
                }
              />
              {refs.includes(role.value) && (
                <button className="solid" onClick={() => pick(role.value)}>
                  {txt("Edit")} {role.value}
                  <IconArrowUpRight />
                </button>
              )}
              <p>
                {tr("Remap this role here, or edit the source to change all linked roles.",
                  "Modifica questo ruolo o cambia l’origine per aggiornare tutti i ruoli collegati.")}
              </p>
            </section>
          )}
          {type && (
            <section className="stack">
              <Field
                label={txt("Font family")}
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
                    numeric
                    label={txt(k)}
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
              <details>
                <summary><IconChevronRight />{tr("Responsive sizes", "Dimensioni responsive")}</summary>
                <div className="stack">
                  <p>{tr("Minimum widths. Leave blank to inherit. Preview at 360 or 1280 px.",
                    "Larghezze minime. Lascia vuoto per ereditare. Anteprima a 360 o 1280 px.")}</p>
                  {Object.entries(t.breakpoints).map(([at, width]) => (
                    <div key={at}>
                      <small>{width}</small>
                      <Field numeric label={tr("Size at ", "Dimensione a ") + at}
                        value={t.typography[type].sizes?.[at] ?? ""}
                        save={v => edit(d => {
                          const token = d.typography[type];
                          const sizes = { ...token.sizes };
                          if (v) sizes[at] = v;
                          else delete sizes[at];
                          if (Object.keys(sizes).length) token.sizes = sizes;
                          else delete token.sizes;
                        })} />
                    </div>
                  ))}
                </div>
              </details>
              <button onClick={() => changeFont(!font)}>{txt("Change sample")}</button>
              <div
                style={{
                  fontFamily: `"${t.fontFamily}", Inter, sans-serif`,
                  fontSize: previewSize(t, type, narrow),
                  fontWeight: t.typography[type].weight,
                  lineHeight: t.typography[type].lineHeight,
                  letterSpacing: t.typography[type].letterSpacing,
                }}
              >
                {font ? "0123456789" : "Aa Bb Cc"}
              </div>
              <p>
                {tr("Scenes use title-large, caption, body and display-small. Other styles appear here.",
                  "Le scene usano title-large, caption, body e display-small. Gli altri stili appaiono qui.")}
              </p>
            </section>
          )}
          {bp && (
            <section className="stack">
              <Field
                numeric
                label={txt("Viewport threshold")}
                value={t.breakpoints[bp]}
                save={(v) =>
                  edit((d) => {
                    d.breakpoints[bp] = v;
                  })
                }
              />
              <p>
                {tr("Exported as", "Esportato come")} --breakpoint-{bp}.
                {tr(" Scene width is controlled independently.", " La larghezza della scena è indipendente.")}
              </p>
            </section>
          )}
          {!direct && projectRole}
          <hr />
          <div className="heading row">{tr("Theoretical button contrast", "Contrasto teorico pulsante")}</div>
          <div className="contrast row">
            <strong
              style={{
                background: color(live, brand) || "#ffc404",
                color: color(live, "text-brand-primary") || "#111",
              }}
            >
              Aa
            </strong>
            <b>{known ? ratio.toFixed(3) + " : 1" : "—"}</b>
            <small className="end">
              {!known ? txt("Review") : ratio >= 4.5 ? "✓ AA" : txt("Low")}
            </small>
          </div>
          {ratio < 4.5 && (
            <p>{txt("Adjust text-brand-primary for stronger contrast.")}</p>
          )}
          <footer>
            <CopyButton label={txt("Copy CSS")} text={() => generateExport(t)} />
          </footer>
        </aside>
      </div>}
      {modal && (
        <Modal title={txt(title)} close={() => open("")}>
          {modal === "Edit palette" ? (
            <PaletteEditor scale={t.primitives[scale]} stored={t.scaleSources?.[scale]} apply={(values, source) => {
              if (edit(d => {
                d.primitives[scale] = values;
                if (source) d.scaleSources = { ...d.scaleSources, [scale]: source };
              })) {
                warn("");
                open("");
              }
            }} />
          ) : modal === "Recover session" && backup !== null ? (
            <>
              <p>{tr("Repair the saved theme and origin below or download the original data. Restoring replaces the current session.",
                "Correggi tema e origine o scarica i dati originali. Il ripristino sostituisce la sessione corrente.")}</p>
              <textarea aria-label={tr("Session JSON","JSON sessione")} ref={recovery} defaultValue={backup} />
              <a download="alloy-session.json" href={"data:application/json," + encodeURIComponent(backup)}>
                {tr("Download original","Scarica originale")}
              </a>
              <button className="solid" onClick={() => {
                if (recover(recovery.current!.value)) open("");
              }}>{tr("Restore session","Ripristina sessione")}</button>
              {needsRecovery && <button onClick={() => {
                if (recover()) open("");
              }}>{tr("Keep backup and save current theme","Conserva il backup e salva il tema corrente")}</button>}
            </>
          ) : modal === "Document" ? (
            <>
              {backup !== null && <button onClick={() => open("Recover session")}>{txt("Recover session")}</button>}
              <Field
                label={txt("Document name")}
                value={t.name}
                save={(v) =>
                  edit((d) => {
                    d.name = v;
                  })
                }
              />
              <p>
                {saved
                  ? txt("Saved in this browser")
                  : txt("Save unavailable. Export Alloy JSON to keep your work.")}
              </p>
              <button
                onClick={() => {
                  commit(origin);
                  open("");
                }}
              >
                <IconRotate />
                {txt("Reset to starting point")}
              </button>
            </>
          ) : modal === "Add" ? (
            <>
              <input
                aria-label={txt("Name")}
                placeholder={txt("Name")}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button className="solid" onClick={add}>
                {txt("Create")}
              </button>
            </>
          ) : modal === "Remove" ? (
            <>
              <p>
                {txt("Remove")} {direct ? tr("scale ", "scala ") + scale : key}?{" "}
                {direct && txt("Linked roles will keep their current HEX values.")}
              </p>
              {direct &&
                t.semantics
                  .filter((x) => x.value.startsWith(scale + "."))
                  .map((s) => <code key={s.name}>{s.name}</code>)}
              <button className="solid" onClick={remove}>
                {txt("Confirm removal")}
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
      {local && <div className="activity">
        <FollowToken value={follow}>{local.toolbar}</FollowToken>
        {local.editor}
      </div>}
    </div>
  );
}
