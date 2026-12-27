import type { VisualCause as Cause } from "./studioProtocol";
import { IconChevronRight } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { usePreference } from "./preferences";
import "./changes.css";

type Translate = (en:string,it:string) => string;
type Box = [number,number,number,number];
type Pair = [string|null,string|null];
type Finding = {
  causes?:Cause[];
  element:string;
  before?:Box;
  after?:Box;
  pixels:number;
  tokens:Record<string,Pair>;
  paint?:Pair;
};
type Report = {
  version:number;
  reason?:string;
  browser?:string;
  unavailable?:string[];
  unstable?:boolean;
  masked?:{selector:string;boxes:Box[]}[];
  width:number;
  height:number;
  pixels:number;
  original:string;
  current:string;
  heatmap:string;
  findings:Finding[];
};

async function readReport(file:File) {
  const bytes = await file.arrayBuffer();
  const data:Report = JSON.parse(new TextDecoder().decode(bytes));
  const box = (b?:Box) => b === undefined || (Array.isArray(b) && b.length === 4 && b.every(Number.isFinite));
  const pair = (p:Pair) => Array.isArray(p) && p.length === 2 && p.every(v => v === null || typeof v === "string");
  const strings = (list:string[]) => Array.isArray(list) && list.length > 0 && list.every(v => typeof v === "string" && v.length);
  const cause = (c:Cause) => ["confirmed","probable"].includes(c.confidence) && strings(c.path)
    && strings(c.ranges) && c.ranges.length === c.path.length+1;
  if ((data.reason !== undefined && typeof data.reason !== "string")
    || (data.browser !== undefined && typeof data.browser !== "string")
    || (data.unavailable !== undefined && !strings(data.unavailable))
    || (data.unstable !== undefined && typeof data.unstable !== "boolean")
    || (data.masked !== undefined && !(Array.isArray(data.masked) && data.masked.every(m => typeof m.selector === "string"
      && Array.isArray(m.boxes) && m.boxes.every(b => Array.isArray(b) && box(b)))))
    || data.version !== 1 || ![data.width,data.height].every(n => Number.isInteger(n) && n>0 && n<=4096)
    || !Number.isInteger(data.pixels) || !Array.isArray(data.findings)
    || !data.findings.every(f => typeof f.element === "string" && Number.isInteger(f.pixels)
      && (f.causes === undefined || (Array.isArray(f.causes) && f.causes.every(cause)))
      && box(f.before) && box(f.after) && typeof f.tokens === "object"
      && Object.values(f.tokens).every(pair) && (f.paint === undefined || pair(f.paint)))) throw Error();
  for (const src of [data.original,data.current,data.heatmap]) {
    if (typeof src !== "string" || !src.startsWith("data:image/png;base64,iVBORw0KGgo")) throw Error();
    const image = new Image();
    image.src = src;
    await image.decode();
    if (image.width !== data.width || image.height !== data.height) throw Error();
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  return {data,id:Array.from(hash,b => b.toString(16).padStart(2,"0")).join("")};
}

function Comparison({data,selected,tr}:{data:Report;selected?:Finding;tr:Translate}) {
  const layer = useRef<HTMLImageElement>(null);
  const [mode,setMode] = useState(0);
  const modes = [tr("Side by side","Affiancate"),tr("Slider","Cursore"),tr("Overlay","Sovrapposte"),tr("Heatmap","Mappa di calore")];
  const baseline = data.unstable ? tr("First visit","Prima visita") : tr("Baseline","Iniziale");
  const current = data.unstable ? tr("Second visit","Seconda visita") : tr("Current","Attuale");
  function mark(b?:Box) {
    if (!b) return null;
    const [x,y,w,h] = b;
    return <span className="changeMark" style={{left:x/data.width*100+"%",top:y/data.height*100+"%",
      width:w/data.width*100+"%",height:h/data.height*100+"%"}} />;
  }
  const adjustable = mode === 1 || mode === 2;
  const control = mode === 1 ? tr("Reveal current","Mostra attuale") : tr("Current opacity","Opacità attuale");
  return <>
    <div className="changeModes">{modes.map((name,i) =>
      <button key={i} aria-pressed={i===mode} onClick={() => setMode(i)}>{name}</button>)}</div>
    {mode === 0 ? <div className="changePair">
      <div>{baseline}<div className="changeImage"><img alt={baseline} src={data.original}/>{mark(selected?.before)}</div></div>
      <div>{current}<div className="changeImage"><img alt={current} src={data.current}/>{mark(selected?.after)}</div></div>
    </div> : <div key={mode}>
      <div className="changeImage">
        <img alt={baseline} src={data.original} style={{opacity:mode===3 ? 0.3 : 1}}/>
        {adjustable ? <img ref={layer} alt={current} src={data.current} style={mode===1 ? {clipPath:"inset(0 50% 0 0)"} : {opacity:0.5}}/>
          : <img alt={modes[3]} src={data.heatmap}/>}
        {mark(selected?.before)}{mark(selected?.after)}
      </div>
      {adjustable ? <label>{control}
        <input type="range" min="0" max="100" defaultValue="50" onInput={e => {
          const image = layer.current!;
          const value = e.currentTarget.valueAsNumber;
          if (mode===1) image.style.clipPath = `inset(0 ${100-value}% 0 0)`;
          else image.style.opacity = String(value/100);
        }}/>
      </label> : <p>{tr("Yellow to red · small to large color differences","Dal giallo al rosso · differenze di colore crescenti")}</p>}
    </div>}
  </>;
}

function useApprovals(id:string,tr:Translate) {
  const [approved,save] = usePreference<string[]>("changes:"+id,[],
    v => Array.isArray(v) && v.every(key => typeof key === "string"));
  function control(key:string,name:string) {
    const done = approved.includes(key);
    const action = done ? tr("Reopen","Riapri") : tr("Approve","Approva");
    return <button className={done ? "" : "solid"} aria-label={action+" "+name}
      onClick={() => save(done ? approved.filter(n => n!==key) : [...approved,key])}>{action}</button>;
  }
  return {approved,control};
}

function Review({data,id,tr}:{data:Report;id:string;tr:Translate}) {
  const {approved,control} = useApprovals(id,tr);
  const [index,select] = useState<number>();
  const pending = data.findings.filter((_,i) => !approved.includes(String(i))).length;
  return <section className="changeReview">
    <div className="changeSummary"><strong role="status">{data.unstable ? tr("Unstable capture","Acquisizione instabile")
      : <>{pending} {tr("unresolved","da verificare")}</>}</strong>
      <span>{data.width} × {data.height} · {data.pixels} {tr("changed pixels","pixel modificati")}</span></div>
    {data.reason && <p>{tr("Included because","Motivo di inclusione")} · {data.reason}</p>}
    {data.browser && <p>{tr("Captured with","Acquisito con")} · {data.browser}</p>}
    {data.unavailable && <p>{tr("Not available in this browser","Non disponibile in questo browser")} · {data.unavailable.map(name =>
      name === "cause attribution" ? tr("cause attribution","attribuzione della causa") : name).join(", ")}</p>}
    {data.unstable && <p>{tr("Two visits to the same page disagreed, so nothing was compared with the baseline. Pin the data or mask the region, then run the check again.",
      "Due visite alla stessa pagina non coincidono, quindi nulla è stato confrontato con l’iniziale. Fissa i dati o maschera la regione, poi ripeti il controllo.")}</p>}
    {data.masked?.map(({selector,boxes}) => <p key={selector}>{tr("Excluded from comparison","Escluso dal confronto")} · <code>{selector}</code> · {boxes.map(b => b.join(", ")).join(" · ")}</p>)}
    <Comparison data={data} selected={index===undefined ? undefined : data.findings[index]} tr={tr}/>
    <p>{tr("Position and size in pixels (x, y, width, height)","Posizione e dimensioni in pixel (x, y, larghezza, altezza)")}</p>
    {data.findings.map(({element,before,after,tokens,pixels,paint,causes},i) => {
      return <div key={i} className="changeFinding">
        <div>
          <button aria-pressed={index===i} onClick={() => select(index===i ? undefined : i)}>{element} · {pixels} px</button>
          {(before || after) && <code>{before?.join(", ") ?? "—"} → {after?.join(", ") ?? "—"}</code>}
          {Object.entries(tokens).map(([name,[a,b]]) => <code key={name}>{name} · {a ?? "—"} → {b ?? "—"}</code>)}
          {causes?.map(({confidence,path,ranges},j) => <div key={j}>
            <strong>{confidence === "confirmed" ? tr("Confirmed by isolated replay","Confermata da riproduzione isolata")
              : tr("Probable cause","Causa probabile")}</strong>
            <code>{path.join(" → ")}</code>
            {ranges.map((range,k) => <code key={k}>{k ? path[k-1] : tr("Use","Uso")} · {range}</code>)}
          </div>)}
          {paint && paint[0] !== paint[1] && <details>
            <summary><IconChevronRight aria-hidden="true"/>{tr("Background, text, border, opacity","Sfondo, testo, bordo, opacità")}</summary>
            <code>{paint[0] ?? "—"} → {paint[1] ?? "—"}</code></details>}
        </div>
        {!data.unstable && control(String(i),element)}
      </div>;
    })}
  </section>;
}

export function Changes({branch,tr,start,now}:{
  branch:string;tr:Translate;start:Record<string,string>;now:Record<string,string>;
}) {
  const {control} = useApprovals(branch+":theme",tr);
  const changed = [...new Set([...Object.keys(start),...Object.keys(now)])].filter(k => start[k] !== now[k]);
  const [report,setReport] = useState<Awaited<ReturnType<typeof readReport>>>();
  const [error,setError] = useState(false);
  return <>
    <label className="changeFile">{tr("Open visual report","Apri rapporto visivo")}
      <input type="file" accept=".json" onChange={async e => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          setReport(await readReport(file));
          setError(false);
        } catch { setError(true); }
      }}/>
    </label>
    {error && <p role="alert">{tr("Cannot open this report. Choose a .changes.json file.","Impossibile aprire il rapporto. Scegli un file .changes.json.")}</p>}
    {report && <Review key={report.id} data={report.data} id={branch+":"+report.id} tr={tr}/>}
    <h3>{tr("Theme tokens","Token del tema")}</h3>
    {!changed.length && <p>{tr("No changes since the starting point.","Nessuna modifica rispetto all’inizio.")}</p>}
    {changed.map(k => <div className="changeFinding" key={k}>
      <div>{k}<code>{start[k] ?? "—"} → {now[k] ?? "—"}</code></div>
      {control(JSON.stringify([k,start[k],now[k]]),k)}
    </div>)}
  </>;
}
