import { useRef, useState } from "react";
import { Candidates } from "./Candidates";
import type { Definition, PatchRequest, PatchResult, Review, SourceEdit, StudioEvent } from "./studioProtocol";

function drafts(registry: Definition[] = []): SourceEdit[] {
  return registry.flatMap(({ name, context, source, range }) => range ? [{
    file: source.file, name, context, revision: range.revision,
    before: range.value, after: range.value,
  }] : []);
}

export function SourceEditor({ event, token, offline, onIndex }: {
  offline: boolean
  event: StudioEvent
  token: string
  onIndex: (index: StudioEvent) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<SourceEdit[]>([]);
  const [review, setReview] = useState<Review>();
  const undoKey = "alloy:source-undo:" + event.id;
  const [undo, setUndo] = useState<string | undefined>(() => {
    try { return sessionStorage.getItem(undoKey) ?? undefined; }
    catch { return undefined; }
  });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const edits = rows.filter(row => row.before !== row.after);
  const unavailable = offline ? "Disconnected. Close and reconnect to continue."
    : event.stale || event.status !== "ready" ? "Waiting for a fresh index." : "";
  const ready = !unavailable && !busy;

  function reset() {
    setRows(drafts(event.registry));
    setReview(undefined);
    setMessage("");
  }

  async function post(command: PatchRequest) {
    const response = await fetch("/patch", {
      method: "POST", headers: { authorization: "Bearer " + token },
      body: JSON.stringify(command),
    });
    if (response.status === 413) throw Error("Draft too large");
    const result: PatchResult = await response.json();
    if ("error" in result) {
      if (result.index) onIndex(result.index);
      throw Error(result.error);
    }
    return result;
  }

  function applied({ id, index }: { id?: string, index: StudioEvent }) {
    onIndex(index);
    setUndo(id);
    try {
      if (id) sessionStorage.setItem(undoKey, id);
      else sessionStorage.removeItem(undoKey);
    } catch { /* Undo remains available in memory. */ }
  }

  async function send(command: PatchRequest) {
    setBusy(true);
    setMessage("");
    try {
      const result = await post(command);
      if ("edits" in result) {
        if (result.registry) {
          if (result.index) onIndex({ ...result.index, registry: result.registry });
          setRows(drafts(result.registry).map(row => result.edits.find(edit =>
            edit.name === row.name && edit.file === row.file && edit.context === row.context
          ) ?? row));
        }
        setReview(result);
      } else if ("index" in result) {
        applied(result);
        setReview(undefined);
        setRows([]);
        setMessage(command.type === "apply" ? "Changes verified" : "Undo verified");
      }
    } catch (error) {
      setReview(undefined);
      setMessage(error instanceof Error ? error.message : "Source update failed");
    } finally {
      setBusy(false);
    }
  }

  const editable = edits.length > 0 || undo || event.registry?.some(item => item.range);
  return <>
    <Candidates root={event.root ?? ""} ready={ready} unavailable={unavailable} post={post} applied={result => {
      applied(result);
      setReview(undefined);
      setRows([]);
    }} />
    {editable && <button disabled={!ready} onClick={() => {
      if (!edits.length) reset();
      dialog.current?.showModal();
    }}>Edit source</button>}
    <dialog ref={dialog} aria-label="Edit CSS source" className="source-editor">
      <button onClick={() => dialog.current?.close()}>Close</button>
      <h2>CSS source</h2>
      <p role="status">{unavailable || message}</p>
      {rows.map((row, i) => <label key={i}>
        {row.name} in {row.file} · {row.context}
        <input disabled={busy} value={row.after} onChange={e => {
          const after = e.target.value;
          setRows(rows.map(item => item === row ? { ...item, after } : item));
          setReview(undefined);
          setMessage("");
        }} />
      </label>)}
      {review?.edits?.map(({file, name, context, before, after}, i) => <section key={i}>
        <strong>{file} · {context} · {name}</strong>
        <pre><del>- {before}</del>{"\n"}<ins>+ {after}</ins></pre>
      </section>)}
      {edits.length > 0 && <>
        {review ? <button disabled={!ready} onClick={() => send({type:"apply", id:review.id})}>Apply reviewed changes</button>
          : <button disabled={!ready} onClick={() => send({type:"preview", edits})}>Preview changes</button>}
        <button disabled={!ready} onClick={() => send({type:"rebase", edits})}>Rebase draft</button>
      </>}
      <button disabled={!ready} onClick={reset}>{edits.length ? "Discard draft" : "Load indexed values"}</button>
      {undo && !edits.length && <button disabled={!ready} onClick={() => send({type:"undo", id:undo})}>Undo source changes</button>}
    </dialog>
  </>;
}
