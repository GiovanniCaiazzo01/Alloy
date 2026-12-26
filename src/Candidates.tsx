import { useRef, useState } from "react";
import { EditorLink } from "./Palette";
import type { Candidates as Offer, PatchRequest, PatchResult, Review, StudioEvent } from "./studioProtocol";

type Result = Exclude<PatchResult, { error: string }>;
/** Selected uses and the token name for one candidate. */
type Choice = { name: string; uses: number[] };

/** Turn selected repeated values into tokens. Nothing changes on disk before the review is applied. */
export function Candidates({ root, ready, unavailable, post, applied }: {
  root: string
  ready: boolean
  unavailable: string
  post: (command: PatchRequest) => Promise<Result>
  applied: (result: { id?: string, index: StudioEvent }) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [offer, setOffer] = useState<Offer>();
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [file, setFile] = useState("");
  const [review, setReview] = useState<Review>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const enabled = ready && !busy;
  const picks = Object.entries(choices).filter(([, { uses }]) => uses.length)
    .map(([candidate, choice]) => ({ candidate: Number(candidate), ...choice }));

  function clear(text = "") {
    setOffer(undefined);
    setChoices({});
    setReview(undefined);
    setMessage(text);
  }

  async function send(command: PatchRequest) {
    setBusy(true);
    setMessage("");
    try {
      const result = await post(command);
      if ("candidates" in result) {
        setOffer(result);
        setFile(result.files[0] ?? "");
      } else if ("edits" in result) setReview(result);
      else {
        applied(result);
        clear("Changes verified. Use Edit source to undo them.");
      }
    } catch (error) {
      setReview(undefined);
      setMessage(error instanceof Error ? error.message : "Cannot review candidates");
    } finally {
      setBusy(false);
    }
  }

  function choose(candidate: number, choice: Choice) {
    setChoices({ ...choices, [candidate]: choice });
    setReview(undefined);
  }

  return <>
    <button disabled={!enabled} onClick={() => {
      clear();
      dialog.current?.showModal();
      void send({ type: "candidates" });
    }}>Find candidates</button>
    <dialog ref={dialog} aria-label="Review token candidates" className="source-editor">
      <button onClick={() => dialog.current?.close()}>Cancel</button>
      <h2>Token candidates</h2>
      <p>Repeated values, most used first. Similar colors and roles stay separate. Select only the uses that mean the same thing.</p>
      <p role="status">{unavailable || message || (busy ? "Working…" : "")}</p>
      {offer && !offer.candidates.length && <p>No repeated values found.</p>}
      {offer?.candidates.map(({ kind, role, name, value, contexts, uses, near }, i) => {
        const choice = choices[i] ?? { name, uses: [] };
        const title = `${role} · ${value}`;
        const editable = uses.some(use => use.editable);
        return <section key={i} aria-label={title}>
          <h3>{title}</h3>
          <p>{kind} · {uses.length} {uses.length === 1 ? "use" : "uses"} in {contexts} {contexts === 1 ? "context" : "contexts"}</p>
          {near.length > 0 && <p>Similar: {near.map(({ candidate, deltaEOK }) => {
            const other = offer.candidates[candidate];
            return `${other.role} · ${other.value} (ΔEOK ${deltaEOK.toFixed(3)})`;
          }).join(", ")}</p>}
          {uses.map((use, at) => {
            const place = `${use.file}${use.line ? ":" + use.line : ""}`;
            return <div className="choice" key={at}>
              {use.editable && <input type="checkbox" disabled={busy} checked={choice.uses.includes(at)}
                aria-label={`${use.context} ${use.property} in ${place}`}
                onChange={e => choose(i, { ...choice, uses: e.target.checked
                  ? [...choice.uses, at] : choice.uses.filter(item => item !== at) })} />}
              <span>{use.context} · {use.property}: {use.value}</span>
              {use.line && use.column
                ? <EditorLink root={root} source={{ file: use.file, line: use.line, column: use.column }} label={place} />
                : <span>{place}</span>}
            </div>;
          })}
          {!editable && <p>Review only. Studio can replace single values in .css files.</p>}
          {choice.uses.length > 0 && <label>Token name for {title}
            <input disabled={busy} value={choice.name} onChange={e => choose(i, { ...choice, name: e.target.value })} />
          </label>}
        </section>;
      })}
      {offer && offer.similar.length > 0 && <section aria-label="Similar components">
        <h3>Similar components</h3>
        <p>Review only. Studio never merges components.</p>
        {offer.similar.map(({ names, uses, structure, sharedProps }, i) => <p key={i}>
          {names.join(" / ")} · {uses} uses · {Math.round(structure * 100)}% same structure
          {sharedProps.length > 0 && ` · shared props: ${sharedProps.join(", ")}`}
        </p>)}
      </section>}
      {offer?.incomplete.map(name => <p key={name}>Not fully analyzed: {name}</p>)}
      {picks.length > 0 && <label>Add tokens to
        <select disabled={busy} value={file} onChange={e => {
          setFile(e.target.value);
          setReview(undefined);
        }}>{offer?.files.map(name => <option key={name}>{name}</option>)}</select>
        Every page that uses the tokens must load this stylesheet.
      </label>}
      {review?.edits.map(({ file, name, context, before, after }, i) => <section key={i} aria-label={`Change ${name} in ${file}`}>
        <strong>{file} · {context} · {name}</strong>
        <pre>{before && <><del>- {before}</del>{"\n"}</>}<ins>+ {after}</ins></pre>
      </section>)}
      {offer && picks.length > 0 && (review
        ? <button disabled={!enabled} onClick={() => send({ type: "apply", id: review.id })}>Apply reviewed changes</button>
        : <button disabled={!enabled || !file} onClick={() => send({ type: "extract", id: offer.id, file, picks })}>Preview changes</button>)}
    </dialog>
  </>;
}
