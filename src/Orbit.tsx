import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { IconGripHorizontal, IconMinus, IconPlus } from "@tabler/icons-react";
import { DARK_PRESET, DEFAULT_PRESET } from "./constants";
import { color, steps, type Theme } from "./model";
import { scenes } from "./preferences";
import Scene from "./Scene";
import LocalFrame, { type RoleDraft } from "./LocalFrame";
import { binding } from "./definitions";
import ReportData from "./ReportData";
import Reports from "./Reports";
import { advance, divergence, exportScenario, name as nameStep, initialDashboard, themes, type Dashboard, type Step } from "./scenario";
import type { StudioEvent } from "./studioProtocol";
import "./orbit.css";

const local = "Local page";
const widths = [360, 768, 1280];

type Frame = {
  id:string; x: number; y: number; width: number; scene: string; theme: typeof themes[number]; completed: boolean;
};
type Layout = { frames: Frame[]; zoom: number; pan?: number[] };
const first: Frame = {id:"first", x:24, y:24, width:360, scene:"Dashboard", theme:"Light", completed:false};
const initial: Layout = {frames:[first, {...first, id:"second", theme:"Dark", x:416}], zoom:1};

function restore(key: string): Layout {
  try {
    const data: Layout = JSON.parse(localStorage.getItem(key) ?? "null");
    if (data && Number.isFinite(data.zoom) && data.zoom >= .25 && data.zoom <= 2 &&
      (!data.pan || (Array.isArray(data.pan) && data.pan.every(Number.isFinite))) &&
      Array.isArray(data.frames) && data.frames.length && data.frames.length <= 24 &&
      new Set(data.frames.map(f => f.id)).size === data.frames.length &&
      data.frames.every(f => typeof f.id === "string" && [f.x,f.y].every(n => Number.isFinite(n) && n >= 0 && n <= 50000)
        && widths.includes(f.width) && [...scenes,local].includes(f.scene)
        && themes.includes(f.theme) && typeof f.completed === "boolean")) return data;
  } catch { /* Start in memory if browser storage is unavailable. */ }
  return initial;
}

function title(f: Frame, index: number) {
  return `${index+1} · ${f.scene} · ${f.theme} · ${f.width}px${f.completed ? " · Done" : ""}`;
}

function preview(theme: Theme, draft?: [string,string]) {
  if (!draft) return theme;
  const [key,value] = draft;
  const dot = key.lastIndexOf(".");
  const scale = key.slice(0,dot);
  return {...theme, primitives:{...theme.primitives,
    [scale]:{...theme.primitives[scale], [key.slice(dot+1)]:value}}};
}

function VisiblePreview({ children }: {children: (visible:boolean) => React.ReactNode}) {
  const box = useRef<HTMLDivElement>(null);
  const [visible, show] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => show(entry.isIntersecting));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  return <div ref={box} className="orbitPreview">{!visible && <p>Suspended</p>}{children(visible)}</div>;
}

export default function Orbit({theme, prefix, token, workspace, hidden, back}: {
  hidden:boolean; back:() => void;
  theme:Theme; prefix:string; token?:string; workspace?:StudioEvent;
}) {
  const key = "alloy:workspace:" + prefix + "orbit:1";
  const [{frames,zoom,pan}, layout] = useState(() => restore(key));
  const [selected, select] = useState(0);
  const [mode, setMode] = useState("Design");
  const [message, report] = useState("");
  const [draft, apply] = useState<[string,string]>();
  const [name, choose] = useState("primary.500");
  const [value, change] = useState("#028470");
  const canvas = useRef<HTMLDivElement>(null);
  const [origin] = useState(pan);
  useLayoutEffect(() => { if (origin) canvas.current?.scrollTo(origin[0],origin[1]); }, [origin]);
  const drag = useRef<{index:number; x:number; y:number; left:number; top:number} | null>(null);
  const current = frames[selected];
  const registry = workspace?.registry;
  const roles = useMemo(() => [...new Set(registry?.flatMap(({kind,name}) => {
    const {value} = binding(registry,name);
    return kind === "token" && value && !value.includes("var(") && CSS.supports("color",value) ? [name] : [];
  }))], [registry]);
  const [picked, setRole] = useState("");
  const role = roles.includes(picked) ? picked : roles[0];
  const bound = binding(registry,role);
  const [roleColor, setRoleColor] = useState("#028470");
  const [shared, share] = useState<RoleDraft>();
  const [included, include] = useState<string[]>([]);
  const [sync, synchronize] = useState(false);
  const [states, setStates] = useState(new Map<string,Dashboard>());
  const [sample, changeSample] = useState(() => import.meta.env.DEV ? Number(new URLSearchParams(location.search).get("data")) : 0);
  const interactive = mode==="Interact";

  const [recording, record] = useState<string>();
  const [stepsTaken, setSteps] = useState<Step[]>([]);
  const [playing, play] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const targets = included.length ? included : current.scene==="Dashboard" ? [current.id] : [];

  function reset(ids:string[]) {
    setStates(prev => {
      const next = new Map(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
  }
  function replay() {
    reset(targets);
    play(true);
    report("Replaying…");
    function run(i:number) {
      const step = stepsTaken[i];
      dispatch(targets,step);
      report(step.kind+" "+step.value);
      timer.current = window.setTimeout(() => {
        const last = i===stepsTaken.length-1;
        let hidden = 0;
        for (const [index,{id}] of frames.entries()) {
          const node = canvas.current?.children[0].children[index];
          if (!node || !targets.includes(id)) continue;
          // Suspended dashboards have no rendered result to compare.
          if (!node.querySelector(".orbitReports")) {
            hidden++;
            continue;
          }
          const found = divergence(node,step);
          if (found===undefined) continue;
          play(false);
          report(`${nameStep(step,i)} diverged in frame ${index+1}. Found: ${found}.${last ? "" : " Later steps did not run."}`);
          return;
        }
        if (!last) return run(i+1);
        play(false);
        report("Replay complete"+(hidden ? ` · Not compared offscreen: ${hidden}` : ""));
      },step.kind==="fixture" ? 900 : 200);
    }
    run(0);
  }
  function dispatch(ids:string[], step:Step) {
    if (step.kind==="theme") {
      layout(prev => ({...prev, frames:prev.frames.map(f =>
        ids.includes(f.id) && f.scene==="Dashboard" ? {...f, theme:step.value} : f)}));
    } else {
      setStates(prev => {
        const next = new Map(prev);
        for (const id of ids) next.set(id,advance(prev.get(id) ?? initialDashboard,step));
        return next;
      });
    }
  }
  function send(frame:Frame, step:Step) {
    if (playing) return;
    // Keep other frames from changing the source behind the recorder.
    const broadcast = sync && included.includes(frame.id) && (recording===undefined || recording===frame.id);
    const ids = broadcast ? included : [frame.id];
    dispatch(ids,step);
    if (recording===frame.id) {
      setSteps(prev => step.kind==="scroll" && prev.at(-1)?.kind==="scroll"
        ? [...prev.slice(0,-1),step] : [...prev,step]);
      report(step.kind+" "+step.value);
    }
  }
  function forget(id:string) {
    include(included.filter(item => item!==id));
    reset([id]);
    if (recording===id) record(undefined);
  }
  const options = [...new Set([DEFAULT_PRESET,DARK_PRESET,theme].flatMap(steps))];
  const previews = [DEFAULT_PRESET,DARK_PRESET,theme].map(t => preview(t,draft));

  function update(patch: Partial<Frame>, index = selected) {
    layout({zoom, frames:frames.map((f,i) => i === index ? {...f,...patch} : f)});
    report("");
  }
  function reveal(index:number) {
    select(index);
    canvas.current?.children[0].children[index]?.scrollIntoView({block:"nearest",inline:"nearest"});
  }
  function start(event:PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return;
    const target = event.target as HTMLElement;
    const handle = target.closest<HTMLElement>("[data-handle]");
    // Native touch scrolling also works when a wide preview fills the canvas.
    if (!handle && (event.pointerType === "touch" || target.closest(".orbitFrame"))) return;
    const index = handle ? Number(handle.dataset.handle) : -1;
    const box = event.currentTarget;
    if (index >= 0) select(index);
    drag.current = {index, x:event.clientX, y:event.clientY,
      left:frames[index]?.x ?? box.scrollLeft, top:frames[index]?.y ?? box.scrollTop};
    box.setPointerCapture(event.pointerId);
  }
  function move(event:PointerEvent<HTMLDivElement>, end = false) {
    const box = event.currentTarget;
    const d = drag.current;
    if (!d || !box.hasPointerCapture(event.pointerId)) return;
    const dx = event.clientX-d.x, dy = event.clientY-d.y;
    if (d.index < 0) box.scrollTo(d.left-dx,d.top-dy);
    else {
      const node = box.children[0].children[d.index] as HTMLElement;
      const clamp = (n:number) => Math.round(Math.max(0,Math.min(50000,n)));
      const x = clamp(d.left+dx/zoom), y = clamp(d.top+dy/zoom);
      node.style.transform = end ? "" : `translate(${x-d.left}px,${y-d.top}px)`;
      if (end) update({x,y}, d.index);
    }
    if (end) drag.current = null;
  }

  return <main className="orbit" style={hidden ? {display:"none"} : undefined}>
    <div className="orbitTools" inert={playing}>
      <strong>Orbit</strong>
      {["Design","Interact","Inspect"].map(m =>
        <button key={m} aria-pressed={mode===m} onClick={() => {setMode(m); if (m!=="Interact") record(undefined); report("");}}>{m}</button>)}
      <div className="row">
      <button aria-label="Zoom out" disabled={zoom<=.25} onClick={() => {layout({frames,zoom:zoom-.25}); report("");}}><IconMinus /></button>
      {Math.round(zoom*100)}%
      <button aria-label="Zoom in" disabled={zoom>=2} onClick={() => {layout({frames,zoom:zoom+.25}); report("");}}><IconPlus /></button>
      </div>
      <button onClick={() => {
        let x = 24;
        layout({zoom,frames:frames.map(f => {
          const next = {...f,x,y:24};
          x += f.width+32;
          return next;
        })});
        canvas.current?.scrollTo(0,0);
        report("Frames aligned");
      }}>Align row</button>
      <button disabled={frames.length>=24} onClick={() => {
        const x = Math.max(...frames.map(f => f.x+f.width+32));
        layout({zoom,frames:[...frames,{...current,id:crypto.randomUUID(),x:Math.min(x,50000)}]});
        select(frames.length);
        requestAnimationFrame(() => reveal(frames.length));
        report("");
      }}>Add frame</button>
      <button disabled={frames.length===1} onClick={() => {
        forget(current.id);
        layout({zoom,frames:frames.filter((_,i) => i!==selected)});
        select(0);
        report("");
      }}>Remove</button>
      <button className="solid" onClick={() => {
        try {
          localStorage.setItem(key,JSON.stringify({frames,zoom,
            pan:[canvas.current?.scrollLeft ?? 0,canvas.current?.scrollTop ?? 0]}));
          report("Layout saved");
        } catch { report("Storage unavailable. Layout not saved."); }
      }}>Save layout</button>
    </div>
    <div className="orbitTools" inert={playing}>
      <select aria-label="Frame list" value={selected} onChange={e => reveal(Number(e.target.value))}>
        {frames.map((f,i) => <option key={i} value={i}>{title(f,i)}</option>)}
      </select>
      <button onClick={() => reveal(selected)}>Locate</button>
      <select aria-label="Frame scene" value={current.scene} onChange={e => {forget(current.id); update({scene:e.target.value,
        completed:false, theme:e.target.value===local && current.theme==="Current" ? "Light" : current.theme});}}>
        {[...scenes,...(token || current.scene===local ? [local] : [])].map(s => <option key={s}>{s}</option>)}
      </select>
      <select aria-label="Frame theme" value={current.theme} onChange={e => {
        const value = themes.find(t => t===e.target.value);
        if (!value) return;
        if (interactive && current.scene==="Dashboard") send(current,{kind:"theme",value});
        else update({theme:value});
      }}>
        {themes.filter(t => t!=="Current" || current.scene!==local).map(t => <option key={t}>{t}</option>)}
      </select>
      <select aria-label="Frame viewport" value={current.width} onChange={e => update({width:Number(e.target.value)})}>
        {widths.map(w => <option key={w} value={w}>{w} × 640</option>)}
      </select>
      {current.scene!==local && <select aria-label="Component state" value={Number(current.completed)}
        onChange={e => update({completed:e.target.value==="1"})}>
        <option value="0">Default</option><option value="1">Done</option>
      </select>}
    </div>
    <div className="orbitTools" inert={playing}>
      <strong>Scene color</strong>
      <select aria-label="Draft token" value={name} onChange={e => choose(e.target.value)}>
        {options.map(k => <option key={k}>{k}</option>)}
      </select>
      <input type="color" aria-label="Draft color" value={value} onChange={e => change(e.target.value)} />
      <button onClick={() => {apply([name,value]); report("Previews rebuilt");}}>Apply draft</button>
      <button disabled={!draft} onClick={() => {apply(undefined); report("Original colors restored");}}>Discard</button>
      {draft && <code>{draft.join(" ")}</code>}
      {!playing && <span role="status">{message}</span>}
    </div>
    {token && !!roles.length && frames.some(f => f.scene===local) && <div className="orbitTools" inert={playing}>
      <strong>Project</strong>
      <select aria-label="Project role" value={role} onChange={e => setRole(e.target.value)}>
        {roles.map(name => <option key={name}>{name}</option>)}
      </select>
      <input type="color" aria-label="Project role color" value={roleColor} onChange={e => setRoleColor(e.target.value)} />
      <button onClick={() => share({name:role,value:roleColor})}>Preview in local frames</button>
      <button disabled={!shared} onClick={() => share(undefined)}>Discard project draft</button>
      {shared && <code>{shared.name} {shared.value}</code>}
      <span>{bound.path.join(" → ")} · {bound.definitions.map(d =>
        [d.source.file+":"+d.source.line,d.context].filter(Boolean).join(" · ")).join(", ")}</span>
      {bound.definitions.some(d => d.context?.includes("@theme inline")) &&
        <span>Tailwind can fix this value at build time. If a frame does not change, edit the source, rebuild, then select Reload page.</span>}
    </div>}
    {playing && <div className="orbitTools">
      <span role="status">{message}</span>
      <button onClick={() => {
        clearTimeout(timer.current);
        play(false);
        report("Replay stopped");
      }}>Stop replay</button>
    </div>}
    {interactive && !playing && <div className="orbitTools">
      <strong>Dashboard scenarios</strong>
      <label><input type="checkbox" disabled={current.scene!=="Dashboard"} checked={included.includes(current.id)}
        onChange={e => include(e.target.checked ? [...included,current.id] : included.filter(id => id!==current.id))} />
        Include frame ({included.length})</label>
      <label><input type="checkbox" checked={sync} onChange={e => synchronize(e.target.checked)} />Sync selected</label>
      {recording!==undefined && <span>Recording frame {frames.findIndex(f => f.id===recording)+1}</span>}
      {recording!==undefined ?
        <button onClick={() => {record(undefined); report("Recording stopped");}}>Stop recording</button> :
        <button disabled={current.scene!=="Dashboard"} onClick={() => {
          reset(sync && included.includes(current.id) ? included : [current.id]);
          record(current.id);
          setSteps([{kind:"theme",value:current.theme}]);
          report("");
        }}>Record scenario</button>}
      <span>{stepsTaken.length} {stepsTaken.length===1 ? "step" : "steps"}</span>
      <button disabled={recording!==undefined || !stepsTaken.length || !targets.length} onClick={replay}>Replay</button>
      <button disabled={recording!==undefined || !stepsTaken.length || !targets.length}
        onClick={() => exportScenario(stepsTaken,frames.filter(f => targets.includes(f.id)).map(f => f.width))}>Export Playwright</button>
    </div>}
    {import.meta.env.DEV && interactive && <ReportData sample={sample} change={changeSample} />}
    <div inert={playing} className="orbitCanvas" aria-label="Orbit canvas" role="region" tabIndex={0} ref={canvas}
      onPointerDown={start} onPointerMove={move} onPointerUp={e => move(e,true)}
      onLostPointerCapture={e => {
        if (drag.current && drag.current.index>=0)
          (e.currentTarget.children[0].children[drag.current.index] as HTMLElement).style.transform = "";
        drag.current = null;
      }}>
      <div className="orbitWorld" style={{zoom,width:Math.max(...frames.map(f => f.x+f.width))+800,
        height:Math.max(...frames.map(f => f.y))+1400}}>
        {frames.map((f,i) => {
          const t = previews[themes.indexOf(f.theme)];
          return <section className="orbitFrame" key={f.id} aria-label={title(f,i)} data-selected={i===selected}
            style={{left:f.x,top:f.y,width:f.width}} onFocus={() => select(i)} onClickCapture={() => select(i)}>
            <button data-handle={mode==="Design" ? i : undefined} onClick={() => select(i)}
              onKeyDown={event => {
                if (mode!=="Design") return;
                const keys = ["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"];
                const n = keys.indexOf(event.key);
                if (n<0) return;
                event.preventDefault();
                const step = event.shiftKey ? 40 : 8;
                update({x:Math.min(50000,Math.max(0,f.x+[ -step,step,0,0 ][n])),
                  y:Math.min(50000,Math.max(0,f.y+[0,0,-step,step][n]))},i);
              }}><IconGripHorizontal />{title(f,i)}</button>
            <VisiblePreview>{visible =>
              f.scene===local ? token ? <LocalFrame key={f.theme+f.width} token={token} visible={visible} shared={shared} back={back}
                workspace={workspace} width={f.width} dark={f.theme==="Dark"} mode={mode} /> : <p>Launch local Studio to authorize this frame.</p>
                : visible && <div inert={mode==="Design"}>
                  <Scene orbit key={f.scene+f.completed} t={t} scene={f.scene} narrow={f.width===360}
                    completed={f.completed} inspect={mode==="Inspect"}
                    pick={k => {
                      const type = k.startsWith("type:") && t.typography[k.slice(5)];
                      report(k+" · "+(type ? "Weight "+type.weight : color(t,k) ?? "Fallback"));
                    }}>
                    {interactive && f.scene==="Dashboard" &&
                      <Reports sample={sample} state={states.get(f.id) ?? initialDashboard} send={step => send(f,step)} />}
                  </Scene>
                </div>
            }</VisiblePreview>
          </section>;
        })}
      </div>
    </div>
  </main>;
}
