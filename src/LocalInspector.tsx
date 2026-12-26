import { useContext, useRef, useState } from "react";
import { FollowToken } from "./follow";
import { SourceSelection } from "./Palette";
import type { Inspection, InspectRequest, StudioEvent } from "./studioProtocol";
import { Contrast } from "./Contrast";

// Chromium serializes computed sRGB as rgb() or rgba(). Other spaces
// need explicit gamut mapping and are left for review.
function hex(css: string) {
  const match = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(css);
  if (!match) return;
  const bytes = match.slice(1, 4).map(Number);
  if (match[4]) bytes.push(Math.round(255 * Number(match[4])));
  return "#" + bytes.map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Explain why pixels rule out a ratio. Allow for rounding in Chromium's compositing. */
function conflict({ computedBackground: computed, observedBackground: observed }: Inspection) {
  if (observed === "mixed") return "More than one color is painted behind the text.";
  if (observed === "covered") return "Something else is painted between the element’s background and its text, or over both.";
  if (!computed || !observed) return;
  const channels = (color: string) => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const other = channels(observed);
  if (channels(computed).some((n, i) => Math.abs(n - other[i]) > 2))
    return "The painted background differs from computed styles. Check overlapping elements.";
}

type EvidenceProps = {
  capture: Inspection; workspace?: StudioEvent;
  /** The element changed after this capture, so nothing here can be confirmed. */
  lost?: boolean;
  back: () => void;
};

function Provenance({ capture, workspace, lost, back }: EvidenceProps) {
  const follow = useContext(FollowToken);
  const { attributes, styles, computed } = capture;
  const root = workspace?.root;
  const ready = workspace?.status === "ready" && !workspace.stale;
  const registry = ready ? workspace.registry ?? [] : [];
  const components = registry.filter(d => d.kind === "component" && d.name === attributes["data-component"]);
  const component = components.length === 1 ? components[0] : undefined;
  const variants = Object.entries(component?.variants ?? {}).flatMap(([axis, options]) => {
    const value = attributes["data-" + axis.toLowerCase()];
    return options.includes(value) ? [axis + ": " + value] : [];
  });
  const aliases = workspace?.snapshot?.edges.filter(edge => edge.type === "alias") ?? [];
  return <>
    <h3>Rendered styles</h3>
    {lost && <p role="alert">Unknown provenance. The inspected element was removed or replaced. These values describe it before the change. Inspect it again.</p>}
    {component && root ? <details className="componentTrace">
      <summary>Component hint · {component.name} · {variants.join(", ") || "Unknown variant"}</summary>
      <p>Data attributes match the index. They cannot confirm which component rendered this element.</p>
      <SourceSelection item={component} root={root} tr={en => en} />
    </details> : <p>Unknown component and variant. No unique indexed component matches the element metadata.</p>}
    {!styles.length && <p>Unknown provenance. No direct token style or inline override was captured.</p>}
    {styles.map(style => {
      const { property, declaration, inline, path } = style;
      const definitions = path.map(name => registry.filter(d => d.kind === "token" && d.name === name));
      const links = path.map(name => aliases.filter(edge => edge.to === name));
      const mismatch = links.findIndex((edges,i) => edges.length !== (path[i+1] ? 1 : 0) ||
        edges[0]?.from !== path[i+1]);
      let reason = "";
      if (lost) reason = "This element is no longer on the page.";
      else if (inline !== undefined) reason = inline === declaration
        ? "Inline style " + inline + " has no confirmed workspace source."
        : "Inline style " + inline + " overrides " + declaration + ".";
      else if (style.inlineToken) reason = style.overriddenTokenValue !== undefined
        ? "Inline definition " + style.inlineToken + " overrides " + style.overriddenTokenValue + "."
        : "Inline definition " + style.inlineToken + " supplies the token value.";
      else if (!style.computedMatch) reason = "The cascade or computed value does not confirm a single token path.";
      else if (!ready) reason = "A current workspace index is unavailable.";
      else if (mismatch !== -1) reason = "Indexed dependency for " + path[mismatch] + " is " +
        (links[mismatch].map(edge => edge.from).join(", ") || "absent") + ", observed " + (path[mismatch+1] ?? "a literal") + ".";
      else if (definitions.some(items => items.length !== 1)) reason = "A token definition is missing or ambiguous in the index.";
      else if (definitions.some(([item],i) => !item.stylesheet || item.stylesheet !== style.stylesheets[i]))
        reason = "The loaded token stylesheet differs from the index or could not be compared.";
      return <section className="styleTrace" key={property}>
        <h4>{reason ? "Unknown provenance" : "Verified"} · {property} · {computed[property] ?? "unavailable"}</h4>
        {reason && <p>{reason}</p>}
        <code>{declaration} · {style.source}{style.line && ":" + style.line + ":" + style.column}</code>
        {path.length > 0 && !inline && <p>Matched references · {path.join(" → ")}</p>}
        {root && definitions.map((items,i) => items.length === 1 && <details key={path[i]}>
          <summary>Open token {path[i]}</summary>
          <SourceSelection item={items[0]} root={root} tr={en => en} />
          {follow && <button onClick={event => {
            event.currentTarget.closest("dialog")?.close();
            follow(items[0],back);
          }}>Show in graph</button>}
          {links[i].map(({from,to,source},j) => <p key={j}>
            Indexed · {from} → {to} · {source?.file}
            {source?.byteStart != null && " · bytes " + source.byteStart + "–" + source.byteEnd}
          </p>)}
        </details>)}
      </section>;
    })}
  </>;
}

export function Evidence(props: EvidenceProps) {
  const { capture } = props;
  const { url, selector, capturedAt, viewport, dom, tokens, computed, theme } = capture;
  const reason = conflict(capture);
  return (
    <section className="stack" aria-label="Last successful inspection">
      <h3>Last successful inspection</h3>
      <p><span>{url}</span><br />{selector} · {viewport.width} × {viewport.height} · {theme}<br />{capturedAt}</p>
      <Contrast rendered text={hex(computed["-webkit-text-fill-color"] || computed.color)}
        layers={reason ? [] : capture.backgrounds?.map(hex) ?? []}
        sizePx={Number.parseFloat(computed["font-size"])} weight={Number(computed["font-weight"])} />
      <p>Computed background · {capture.computedBackground ?? "unknown"}<br />
        Observed background · {capture.observedBackground ?? "not measured"}{reason && <><br />{reason}</>}</p>
      <code>{dom}</code>
      <Provenance {...props} />
      <h3>Token references in matching styles</h3>
      {tokens.length === 0 && <p>No token references found.</p>}
      {tokens.map((item, index) => (
        <div key={index}>
          <strong>{item.name}</strong> = {item.value ?? "unresolved"}
          <p>{item.inheritedFrom && `Inherited (ancestor ${item.inheritedFrom}) · `}{item.rule} · {item.property}: {item.declaration}</p>
          <p>{item.source}{item.line && `:${item.line}`}</p>
        </div>
      ))}
      <details>
        <summary>Computed styles</summary>
        <pre>{JSON.stringify(computed, null, 2)}</pre>
      </details>
    </section>
  );
}

export function LocalInspector({ token, workspace }: { token: string; workspace?: StudioEvent }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState("");
  const [selector, setSelector] = useState("button");
  const [capture, setCapture] = useState<Inspection>();
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function inspect() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ type: "inspect", authorized: true, url, selector, theme } satisfies InspectRequest),
      });
      if (response.status === 413) return setError("Shorten the URL or selector and retry.");
      const result = await response.json();
      if (response.ok) setCapture(result);
      else setError(result.error);
    } catch {
      setError("Cannot reach Studio. Check the launcher and retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button onClick={() => dialog.current?.showModal()}>Inspect local page</button>
      <dialog ref={dialog} aria-label="Inspect local page">
        <div className="stack">
          <button onClick={() => dialog.current?.close()}>Close</button>
          <label>Page or story URL
            <input type="url" placeholder="http://localhost:5173/" disabled={busy}
              value={url} onChange={event => setUrl(event.target.value)} />
          </label>
          <label>CSS selector
            <input disabled={busy} value={selector} onChange={event => setSelector(event.target.value)} />
          </label>
          <label>Preferred color scheme
            <select disabled={busy} value={theme} onChange={event => setTheme(event.target.value as typeof theme)}>
              <option value="light">Light</option><option value="dark">Dark</option>
            </select>
          </label>
          <p>Only inspect servers you trust. This runs project code once in a fresh Chromium session and captures the first matching element. For Storybook, use the iframe.html story URL.</p>
          <button disabled={busy || !url.trim() || !selector.trim()} onClick={inspect}>
            {busy ? "Inspecting…" : "Authorize and inspect"}
          </button>
          {error && <div role="alert">{error}</div>}
          {capture && <Evidence key={capture.capturedAt} capture={capture} workspace={workspace}
            back={() => dialog.current?.showModal()} />}
        </div>
      </dialog>
    </>
  );
}
