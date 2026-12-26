import { useEffect, useRef, useState } from "react";
import AuditImpact from "./AuditImpact";
import type { OrbitAction, OrbitResult, Simulation, AuditItem } from "./studioProtocol";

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

export default function LocalFrame({ token, width, dark, mode }: {
  token: string; width: number; dark: boolean; mode: string;
}) {
  const [simulation, simulate] = useState<Simulation>("none");
  const [previous, remember] = useState<AuditItem[]>();
  const [patch, review] = useState("");
  const [url, setUrl] = useState("");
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

  async function update(action: OrbitAction) {
    setBusy(true);
    setStatus("Rebuilding preview…");
    try {
      const next = await send(token, action);
      if (!mounted.current) {
        if (action.action === "open") await send(token, { action: "close", id: next.id });
        return;
      }
      session.current = next.id ?? "";
      if (action.action === "open") {
        simulate("none");
        remember(undefined);
      }
      setResult(next.id ? next : undefined);
      if (action.action === "draft") setDraft(action.value ? action.name + " " + action.value : "");
      if (next.draftLost) setDraft("");
      if (action.action === "simulate") simulate(action.mode);
      if (next.report) remember(next.report.impact);
      if (action.action === "draft") review(next.detail ?? "");
      if (action.action === "close") setDraft("");
      setStatus(next.detail ?? (next.id ? "Preview rebuilt" : ""));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Cannot reach Studio.");
      if (action.action !== "open" && action.action !== "close") {
        void send(token, {action:"close", id:action.id}).catch(() => {});
        setResult(undefined);
        setDraft("");
      }
    } finally {
      setBusy(false);
    }
  }

  return <div className="orbitLocal">
    {!result ? <form className="stack" onSubmit={event => {
      event.preventDefault();
      void update({action:"open", authorized:true, url, width, theme:dark ? "dark" : "light"});
    }}>
      <label>Local page or story URL
        <input required type="url" value={url} onChange={event => setUrl(event.target.value)} />
      </label>
      <p>Run a trusted local page in isolated Chromium. Clicks and keyboard checks can change server data. Leaving the canvas view closes the session.</p>
      <button className="solid" disabled={busy}>Authorize preview</button>
    </form> : <>
      <form className="orbitTools" onSubmit={event => {
        event.preventDefault();
        void update({action:"draft", id:result.id, name, value});
      }}>
        <input aria-label="CSS variable" required pattern="--[a-zA-Z0-9_\-]+" value={name}
          onChange={event => setName(event.target.value)} />
        <input type="color" aria-label="CSS color" value={value} onChange={event => setValue(event.target.value)} />
        <button disabled={busy}>Apply CSS draft</button>
        <button type="button" disabled={busy || !draft} onClick={() =>
          update({action:"draft", id:result.id, name:draft.split(" ")[0], value:""})}>Discard CSS draft</button>
        <button type="button" disabled={busy} onClick={() => update({action:"refresh", id:result.id})}>Refresh</button>
        <button type="button" disabled={busy} onClick={() => update({action:"close", id:result.id})}>Stop</button>
        <button type="button" disabled={busy || simulation !== "none"} onClick={() =>
          update({action:"accessibility", id:result.id})}>Check accessibility</button>
        <button type="button" disabled={busy} onClick={() =>
          update({action:"escape", id:result.id})}>Check dialog Escape</button>
      </form>
      {draft && <p>Proposed patch · preview only · {draft}<br /><code dir="ltr">:root {"{"} {draft.replace(" ", ": ")} !important {"}"}</code>
        <br />{patch}<br />{previous ? "Use Check accessibility to compare with the baseline." : "Discard and check the original first to compare fixes."}</p>}
    </>}
    {result && <div className="orbitTools">
      <label>Preview simulation
        <select disabled={busy} value={simulation} onChange={e =>
          update({action:"simulate",id:result.id,mode:e.target.value as Simulation})}>
          <option value="none">Off</option>
          <option value="forced">Forced colors</option>
          <option value="reduced">Reduced motion</option>
          <optgroup label="Color vision">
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
    {result?.report && <div className="orbitTools">
      <button onClick={() => {
        findings.current?.focus({preventScroll:true});
        findings.current?.scrollIntoView({block:"start",inline:"nearest"});
      }}>View findings</button>
      <span>{result.report.stops.length} Tab {result.report.stops.length === 1 ? "stop" : "stops"} observed</span>
    </div>}
    {result && <div className="orbitImage"><img alt="Local preview" draggable={false} src={"data:image/png;base64," + result.image}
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
