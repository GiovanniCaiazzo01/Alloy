import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { IconGripHorizontal, IconMinus, IconPlus } from "@tabler/icons-react";
import { DARK_PRESET, DEFAULT_PRESET } from "./constants";
import { color, steps, type Theme } from "./model";
import { scenes } from "./preferences";
import Scene from "./Scene";
import LocalFrame, { type RoleDraft } from "./LocalFrame";
import type { Draft } from "./draft";
import { useText } from "./language";
import { attempt, frameTheme, layoutKey, limit, local, rowEnd, widths, type Frame, type Layout } from "./orbitLayout";
import ReportData from "./ReportData";
import Reports from "./Reports";
import { advance, divergence, exportScenario, name as nameStep, initialDashboard, themes, type Dashboard, type Step } from "./scenario";
import type { StudioEvent } from "./studioProtocol";
import "./orbit.css";

type Text = ReturnType<typeof useText>;
function title(f: Frame, index: number, txt: Text) {
  return [index+1, txt(f.scene), txt(f.theme), f.width+"px", f.completed && txt("Done")].filter(Boolean).join(" · ");
}

function VisiblePreview({ children }: {children: (visible:boolean) => React.ReactNode}) {
  const box = useRef<HTMLDivElement>(null);
  const [visible, show] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => show(entry.isIntersecting));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const txt = useText();
  return <div ref={box} className="orbitPreview">{!visible && <p>{txt("Suspended")}</p>}{children(visible)}</div>;
}

export default function Orbit({ theme, origin, prefix, token, workspace, back, layout: arrangement, change: layout,
  frame, choose: focus, place, trial, attempt: tryColor, shared, pick }: {
  back:() => void; theme:Theme; origin:Theme; prefix:string; token?:string; workspace?:StudioEvent;
  layout:Layout; change:(next:Layout | ((prev:Layout) => Layout)) => void;
  /** Identifier of the selected frame. */
  frame:string; choose:(id:string) => void;
  /** Scroll position, kept while another view is open. */
  place:RefObject<number[] | undefined>;
  trial?:Draft; attempt:(trial?:Draft) => void;
  shared?:RoleDraft;
  /** Select a token in the inspector. */
  pick:(key:string) => void;
}) {
  const txt = useText();
  const {frames,zoom,pan} = arrangement;
  const selected = Math.max(0,frames.findIndex(f => f.id===frame));
  const select = (index:number) => focus(frames[index].id);
  const [mode, setMode] = useState("Design");
  const [message, report] = useState("");
  const [name, choose] = useState(trial?.token ?? "primary.500");
  const [value, change] = useState(trial?.after ?? "#028470");
  const [trying, setTrying] = useState(!!trial);
  const canvas = useRef<HTMLDivElement>(null);
  const [start] = useState(() => ({pan, selected}));
  useLayoutEffect(() => {
    const box = canvas.current!;
    const [x,y] = place.current ?? start.pan ?? [];
    if (x!==undefined) box.scrollTo(x,y);
    // Another window size can leave the selected frame outside.
    const view = box.getBoundingClientRect();
    const item = box.children[0].children[start.selected].getBoundingClientRect();
    if ((x===undefined && start.selected>0) || item.right<=view.left || item.left>=view.right || item.bottom<=view.top || item.top>=view.bottom)
      box.scrollTo(box.scrollLeft+item.left-view.left-24,box.scrollTop+item.top-view.top-24);
  }, [start,place]);
  const drag = useRef<{index:number; x:number; y:number; left:number; top:number} | null>(null);
  const current = frames[selected];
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
    report(txt("Replaying…"));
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
        report(txt("Replay complete")+(hidden ? ` · ${txt("Not compared offscreen")}: ${hidden}` : ""));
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

  function update(patch: Partial<Frame>, index = selected) {
    layout({zoom, frames:frames.map((f,i) => i === index ? {...f,...patch} : f)});
    report("");
  }
  function reveal(index:number) {
    select(index);
    canvas.current?.children[0].children[index]?.scrollIntoView({block:"nearest",inline:"nearest"});
  }
  function press(event:PointerEvent<HTMLDivElement>) {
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

  return <section className="orbit" aria-label="Orbit">
    <div className="orbitTools" inert={playing}>
      {["Design","Interact","Inspect"].map(m =>
        <button key={m} aria-pressed={mode===m} onClick={() => {setMode(m); if (m!=="Interact") record(undefined); report("");}}>{txt(m)}</button>)}
      <div className="row">
      <button aria-label={txt("Zoom out")} disabled={zoom<=.25} onClick={() => {layout({frames,zoom:zoom-.25}); report("");}}><IconMinus /></button>
      {Math.round(zoom*100)}%
      <button aria-label={txt("Zoom in")} disabled={zoom>=2} onClick={() => {layout({frames,zoom:zoom+.25}); report("");}}><IconPlus /></button>
      </div>
      <button onClick={() => {
        let x = 24;
        layout({zoom,frames:frames.map(f => {
          const next = {...f,x,y:24};
          x += f.width+32;
          return next;
        })});
        canvas.current?.scrollTo(0,0);
        report(txt("Frames aligned"));
      }}>{txt("Align row")}</button>
      <button disabled={frames.length>=limit} onClick={() => {
        const id = crypto.randomUUID();
        layout({zoom,frames:[...frames,{...current,id,x:rowEnd(frames)}]});
        focus(id);
        requestAnimationFrame(() => canvas.current?.children[0].children[frames.length]?.scrollIntoView({block:"nearest",inline:"nearest"}));
        report("");
      }}>{txt("Add frame")}</button>
      <button disabled={frames.length===1} onClick={() => {
        forget(current.id);
        layout({zoom,frames:frames.filter((_,i) => i!==selected)});
        focus("");
        report("");
      }}>{txt("Remove")}</button>
      <button aria-expanded={trying} onClick={() => setTrying(!trying)}>{txt("Scene color")}</button>
      <button className="solid" onClick={() => {
        try {
          localStorage.setItem(layoutKey(prefix),JSON.stringify({frames,zoom,
            pan:[canvas.current?.scrollLeft ?? 0,canvas.current?.scrollTop ?? 0]}));
          report(txt("Layout saved"));
        } catch { report(txt("Storage unavailable. Layout not saved.")); }
      }}>{txt("Save layout")}</button>
    </div>
    <div className="orbitTools" inert={playing}>
      <select aria-label={txt("Frame list")} value={selected} onChange={e => reveal(Number(e.target.value))}>
        {frames.map((f,i) => <option key={i} value={i}>{title(f,i,txt)}</option>)}
      </select>
      <button onClick={() => reveal(selected)}>{txt("Locate")}</button>
      <select aria-label={txt("Frame scene")} value={current.scene} onChange={e => {forget(current.id); update({scene:e.target.value,
        completed:false, theme:e.target.value===local && current.theme==="Current" ? "Light" : current.theme});}}>
        {[...scenes,...(token || current.scene===local ? [local] : [])].map(s => <option key={s} value={s}>{txt(s)}</option>)}
      </select>
      <select aria-label={txt("Frame theme")} value={current.theme} onChange={e => {
        const value = themes.find(t => t===e.target.value);
        if (!value) return;
        if (interactive && current.scene==="Dashboard") send(current,{kind:"theme",value});
        else update({theme:value});
      }}>
        {themes.filter(t => t!=="Current" || current.scene!==local).map(t => <option key={t} value={t}>{txt(t)}</option>)}
      </select>
      <select aria-label={txt("Frame viewport")} value={current.width} onChange={e => update({width:Number(e.target.value)})}>
        {widths.map(w => <option key={w} value={w}>{w} × 640</option>)}
      </select>
      {current.scene!==local && <select aria-label={txt("Component state")} value={Number(current.completed)}
        onChange={e => update({completed:e.target.value==="1"})}>
        <option value="0">{txt("Default")}</option><option value="1">{txt("Done")}</option>
      </select>}
    </div>
    {trying && <div className="orbitTools" inert={playing}>
      <select aria-label={txt("Draft token")} value={name} onChange={e => choose(e.target.value)}>
        {options.map(k => <option key={k}>{k}</option>)}
      </select>
      <input type="color" aria-label={txt("Draft color")} value={value} onChange={e => change(e.target.value)} />
      <button onClick={() => {
        tryColor({token:name,before:color(theme,name) ?? "—",after:value});
        report(txt("Previews rebuilt"));
      }}>{txt("Apply draft")}</button>
      <button disabled={!trial} onClick={() => {tryColor(undefined); report(txt("Original colors restored"));}}>{txt("Discard")}</button>
    </div>}
    {playing && <div className="orbitTools">
      <span role="status">{message}</span>
      <button onClick={() => {
        clearTimeout(timer.current);
        play(false);
        report(txt("Replay stopped"));
      }}>{txt("Stop replay")}</button>
    </div>}
    {interactive && !playing && <div className="orbitTools">
      <strong>{txt("Dashboard scenarios")}</strong>
      <label><input type="checkbox" disabled={current.scene!=="Dashboard"} checked={included.includes(current.id)}
        onChange={e => include(e.target.checked ? [...included,current.id] : included.filter(id => id!==current.id))} />
        {txt("Include frame")} ({included.length})</label>
      <label><input type="checkbox" checked={sync} onChange={e => synchronize(e.target.checked)} />{txt("Sync selected")}</label>
      {recording!==undefined && <span>{txt("Recording frame")} {frames.findIndex(f => f.id===recording)+1}</span>}
      {recording!==undefined ?
        <button onClick={() => {record(undefined); report(txt("Recording stopped"));}}>{txt("Stop recording")}</button> :
        <button disabled={current.scene!=="Dashboard"} onClick={() => {
          reset(sync && included.includes(current.id) ? included : [current.id]);
          record(current.id);
          setSteps([{kind:"theme",value:current.theme}]);
          report("");
        }}>{txt("Record scenario")}</button>}
      <span>{stepsTaken.length} {txt(stepsTaken.length===1 ? "step" : "steps")}</span>
      <button disabled={recording!==undefined || !stepsTaken.length || !targets.length} onClick={replay}>{txt("Replay")}</button>
      <button disabled={recording!==undefined || !stepsTaken.length || !targets.length}
        onClick={() => exportScenario(stepsTaken,frames.filter(f => targets.includes(f.id)).map(f => f.width))}>{txt("Export Playwright")}</button>
    </div>}
    {import.meta.env.DEV && interactive && <ReportData sample={sample} change={changeSample} />}
    <div inert={playing} className="orbitCanvas" aria-label={txt("Orbit canvas")} role="region" tabIndex={0} ref={canvas}
      onScroll={e => { place.current = [e.currentTarget.scrollLeft,e.currentTarget.scrollTop]; }}
      onPointerDown={press} onPointerMove={move} onPointerUp={e => move(e,true)}
      onLostPointerCapture={e => {
        if (drag.current && drag.current.index>=0)
          (e.currentTarget.children[0].children[drag.current.index] as HTMLElement).style.transform = "";
        drag.current = null;
      }}>
      <div className="orbitWorld" style={{zoom,width:Math.max(...frames.map(f => f.x+f.width))+800,
        height:Math.max(...frames.map(f => f.y))+1400}}>
        {frames.map((f,i) => {
          const t = attempt(frameTheme(f,origin,theme),trial);
          return <section className="orbitFrame" key={f.id} aria-label={title(f,i,txt)} data-frame-theme={f.theme} data-selected={i===selected}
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
              }}><IconGripHorizontal />{title(f,i,txt)}</button>
            <VisiblePreview>{visible =>
              f.scene===local ? token ? <LocalFrame key={f.theme+f.width} token={token} visible={visible} shared={shared} back={back}
                demo={() => update({scene:"Dashboard"},i)}
                workspace={workspace} width={f.width} dark={f.theme==="Dark"} mode={mode} /> : <p>{txt("Launch local Studio to authorize this frame.")}</p>
                : visible && <div inert={mode==="Design"}>
                  <Scene orbit dark={f.theme==="Dark"} key={f.scene+f.completed} t={t} scene={f.scene} narrow={f.width===360}
                    completed={f.completed} inspect={mode==="Inspect"}
                    pick={k => {
                      const type = k.startsWith("type:") && t.typography[k.slice(5)];
                      report(k+" · "+(type ? txt("weight")+" "+type.weight : color(t,k) ?? txt("Fallback")));
                      pick(k);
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
    {!playing && <div className="orbitTools orbitMessage"><span role="status">{message}</span></div>}
  </section>;
}
