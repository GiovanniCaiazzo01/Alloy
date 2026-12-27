import { useEffect, useEffectEvent, useRef, useState } from "react";
import AuditImpact from "./AuditImpact";
import { useTranslate } from "./language";
import { Evidence } from "./LocalInspector";
import type { OrbitAction, OrbitResult, Simulation, AuditItem, Inspection, StudioEvent } from "./studioProtocol";

export type RoleDraft = { name: string; value: string };

async function send(token: string, action: OrbitAction): Promise<OrbitResult> {
  const response = await fetch("/api", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "orbit", ...action }),
    keepalive: action.action === "close",
  });
  if (response.status === 413) throw Error("Shorten the URL and retry.");
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}

export default function LocalFrame({ token, workspace, shared, back, demo, visible, width, dark, mode }: {
  /** Show a built-in scene in this frame instead. */
  demo: () => void;
  shared?: RoleDraft; back: () => void; token: string; workspace?: StudioEvent; visible: boolean; width: number; dark: boolean; mode: string;
}) {
  const tr = useTranslate();
  const [paused, pause] = useState(false);
  const [evidence, trace] = useState<{ capture: Inspection; lost?: boolean }>();
  const [applied, attach] = useState<RoleDraft>();
  const latest = useRef(shared);
  useEffect(() => { latest.current = shared; }, [shared]);
  const [simulation, simulate] = useState<Simulation>("none");
  const [previous, remember] = useState<AuditItem[]>();
  const [patch, review] = useState("");
  const [typed, setUrl] = useState<string>();
  const url = typed ?? workspace?.page ?? "";
  const [result, setResult] = useState<OrbitResult>();
  const [name, setName] = useState("--primary-500");
  const [value, setValue] = useState("#028470");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const findings = useRef<HTMLElement>(null);
  const mounted = useRef(false);
  const session = useRef("");
  useEffect(() => {
    mounted.current = true;
    const stop = () => {
      mounted.current = false;
      if (session.current) void send(token, { action: "close", id: session.current }).catch(() => {});
    };
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [token]);

  // Wait for a running update, then pause the page, continue where it was or
  // follow the draft shared by all frames.
  const follow = useEffectEvent(() => {
    if (!result) return;
    const { id } = result;
    const name = (shared ?? applied)?.name;
    if (!visible) void update({ action: "suspend", id });
    else if (shared !== applied && name) void update({ action: "draft", id, name, value: shared?.value ?? "" }, { draft: shared });
    else void update({ action: "refresh", id });
  });
  const waiting = !busy && !!result && (visible ? paused || shared !== applied : !paused);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(follow);
    return () => clearTimeout(timer);
  }, [waiting]);

  async function update(action: OrbitAction, role = { draft: applied }) {
    const id = action.action === "open" ? "" : action.id;
    setBusy(true);
    setStatus(tr("Rebuilding preview…", "Aggiornamento anteprima…"));
    if (action.action === "close") {
      // Any answer still on its way belongs to a revoked session.
      session.current = "";
      setResult(undefined);
      setDraft("");
      setStatus("");
    }
    try {
      const next = await send(token, action);
      if (action.action === "close" || (id && session.current !== id)) return;
      if (!mounted.current) {
        if (action.action === "open") await send(token, { action: "close", id: next.id });
        return;
      }
      if (action.action === "suspend") {
        pause(true);
        return;
      }
      session.current = next.id;
      pause(false);
      const kept = action.action === "open" || next.draftLost ? undefined : role.draft;
      attach(kept);
      // This image predates a discard. Keep the frame until the next one.
      if (kept && kept !== latest.current) return;
      if (action.action === "open") {
        simulate("none");
        setDraft("");
        trace(undefined);
        remember(undefined);
      }
      setResult(next);
      if (next.inspection) trace({ capture: next.inspection });
      else if (next.selectionLost) trace(last => last && { ...last, lost: true });
      if (action.action === "draft") setDraft(action.value ? action.name + " " + action.value : "");
      if (next.draftLost) setDraft("");
      if (action.action === "simulate") simulate(action.mode);
      if (next.report) remember(next.report.impact);
      if (action.action === "draft") review(next.detail ?? "");
      setStatus(next.detail ?? tr("Preview rebuilt", "Anteprima aggiornata"));
    } catch (error) {
      if (action.action === "close" || (id && session.current !== id)) return;
      setStatus(error instanceof Error ? error.message : tr("Cannot reach Studio.", "Impossibile raggiungere Studio."));
      if (action.action !== "open") {
        session.current = "";
        void send(token, {action:"close", id:action.id}).catch(() => {});
        setResult(undefined);
        setDraft("");
      }
    } finally {
      setBusy(false);
    }
  }

  return <div className="orbitLocal" hidden={!visible}>
    {!result ? <form className="stack" onSubmit={event => {
      event.preventDefault();
      void update({action:"open", authorized:true, url, width, theme:dark ? "dark" : "light"});
    }}>
      <h2>{tr("Open your app", "Apri la tua app")}</h2>
      <p>{tr("Start its development server, then enter the address it prints.",
        "Avvia il suo server di sviluppo, poi inserisci l’indirizzo che mostra.")}</p>
      <label>{tr("Local page or story URL", "URL della pagina o storia locale")}
        <input required type="url" placeholder="http://localhost:5173/" value={url} onChange={event => setUrl(event.target.value)} />
      </label>
      <p>{tr("Run a trusted local page in isolated Chromium. Clicks and keyboard checks can change server data. Moving the frame out of view pauses the page. Leaving Orbit closes the session, unless you follow a token to the graph.",
        "Apri una pagina locale attendibile in un Chromium isolato. Clic e controlli da tastiera possono modificare i dati del server. La pagina va in pausa quando il riquadro esce dalla vista. Uscire da Orbit chiude la sessione, a meno che tu non segua un token nel grafo.")}</p>
      <button className="solid" disabled={busy}>{tr("Authorize preview", "Autorizza anteprima")}</button>
      <button type="button" disabled={busy} onClick={demo}>{tr("Use a demo scene", "Usa una scena demo")}</button>
    </form> : <>
      <form className="orbitTools" onSubmit={event => {
        event.preventDefault();
        void update({action:"draft", id:result.id, name, value});
      }}>
        <input aria-label={tr("CSS variable", "Variabile CSS")} required pattern="--[a-zA-Z0-9_\-]+" value={name}
          onChange={event => setName(event.target.value)} />
        <input type="color" aria-label={tr("CSS color", "Colore CSS")} value={value} onChange={event => setValue(event.target.value)} />
        <button disabled={busy}>{tr("Apply CSS draft", "Applica bozza CSS")}</button>
        <button type="button" disabled={busy || !draft} onClick={() =>
          update({action:"draft", id:result.id, name:draft.split(" ")[0], value:""})}>{tr("Discard CSS draft", "Scarta bozza CSS")}</button>
        <button type="button" disabled={busy} onClick={() => update({action:"refresh", id:result.id})}>{tr("Refresh", "Aggiorna")}</button>
        <button type="button" disabled={busy} onClick={() => update({action:"reload", id:result.id})}>{tr("Reload page", "Ricarica pagina")}</button>
        <button type="button" onClick={() => update({action:"close", id:result.id})}>{tr("Stop", "Ferma")}</button>
        <button type="button" disabled={busy || simulation !== "none"} onClick={() =>
          update({action:"accessibility", id:result.id})}>{tr("Check accessibility", "Controlla accessibilità")}</button>
        <button type="button" disabled={busy} onClick={() =>
          update({action:"escape", id:result.id})}>{tr("Check dialog Escape", "Controlla Esc nella finestra")}</button>
      </form>
      {draft && <p>Proposed patch · preview only · {draft}<br /><code dir="ltr">:root {"{"} {draft.replace(" ", ": ")} !important {"}"}</code>
        <br />{patch}<br />{previous ? "Use Check accessibility to compare with the baseline." : "Discard and check the original first to compare fixes."}</p>}
    </>}
    {result && <div className="orbitTools">
      <label>{tr("Preview simulation", "Simulazione")}
        <select disabled={busy} value={simulation} onChange={e =>
          update({action:"simulate",id:result.id,mode:e.target.value as Simulation})}>
          <option value="none">{tr("Off", "Disattivata")}</option>
          <option value="forced">{tr("Forced colors", "Colori forzati")}</option>
          <option value="reduced">{tr("Reduced motion", "Movimento ridotto")}</option>
          <optgroup label={tr("Color vision", "Visione dei colori")}>
            <option value="protanopia">Protanopia</option>
            <option value="deuteranopia">Deuteranopia</option>
            <option value="tritanopia">Tritanopia</option>
          </optgroup>
        </select>
      </label>
      {simulation !== "none" && <span>
        <b>{simulation === "forced" || simulation === "reduced" ? "Emulated preview" : "Illustrative preview"} · not a verified result.</b>{" "}
        {simulation === "forced" ? "Chromium emulation varies from real system palettes."
          : simulation === "reduced" ? "Requests reduced motion. Pages may ignore it. Still images cannot verify motion."
          : "Approximate color vision filter. Individual perception varies."}
        {" "}Turn off to rerun checks.
      </span>}
    </div>}
    <p role="status">{status}</p>
    {result?.stopped && <p role="alert">{tr("The local server stopped, so this preview may be out of date. Restart the server, then select Reload page.",
      "Il server locale si è fermato, quindi l’anteprima potrebbe non essere aggiornata. Riavvia il server e scegli Ricarica pagina.")}</p>}
    {result?.report && <div className="orbitTools">
      <button onClick={() => {
        findings.current?.focus({preventScroll:true});
        findings.current?.scrollIntoView({block:"start",inline:"nearest"});
      }}>{tr("View findings", "Mostra risultati")}</button>
      <span>{result.report.stops.length} Tab {result.report.stops.length === 1 ? "stop" : "stops"} observed</span>
    </div>}
    {result && <div className="orbitImage"><img alt={tr("Local preview", "Anteprima locale")} draggable={false} src={"data:image/png;base64," + result.image}
      onClick={event => {
        if (busy || mode === "Design") return;
        const box = event.currentTarget.getBoundingClientRect();
        void update({action:mode === "Inspect" ? "inspect" : "click", id:result.id,
          x:(event.clientX-box.left)*width/box.width, y:(event.clientY-box.top)*640/box.height});
      }} />
      {result.report?.markers.map(({number,x,y}) =>
        <span key={number} aria-hidden="true" className="orbitMarker"
          style={{left:x/width*100+"%",top:y/640*100+"%"}}>{number}</span>)}
    </div>}
    {result && evidence && <Evidence {...evidence} workspace={workspace} back={back} />}
    {result && !result.report && previous && <section className="orbitReport">
      <b>{simulation === "none" ? "Previous scan · rerun to update"
        : "Previous scan without the simulation · nothing here was checked in this preview"}</b>
      <AuditImpact items={previous} />
    </section>}
    {result?.report && <section ref={findings} tabIndex={-1} className="orbitReport" aria-label="Accessibility findings">
      <AuditImpact items={result.report.impact} />
      <strong>Tab order</strong>
      {result.report.stops.map((stop,i) => <div key={i}>{i+1}. {stop}</div>)}
      {!result.report.stops.length && <div>No Tab stops observed.</div>}
      <details><summary>Other semantics ({result.report.others.length})</summary>
        {result.report.others.map((item,i) => <div key={i}>{item}</div>)}
      </details>

      {!result.report.findings.length && <div>No automated findings.</div>}

      <strong>Small targets accepted for their spacing</strong>
      {result.report.spaced.map((item,i) => <div key={i}>{item}</div>)}
      {!result.report.spaced.length && <div>None observed.</div>}
      <strong>Reflow</strong>
      {result.report.reflow.map((item,i) => <div key={i}>{item}</div>)}
      <strong>Human review required</strong>
      Verify meaningful names, logical order, visible focus, reverse navigation and escape from dialogs. Confirm browser zoom, actual translations and RTL reading order.
      Check target exceptions for spacing, inline text, equivalent controls, browser defaults and essential layouts.
    </section>}
  </div>;
}
