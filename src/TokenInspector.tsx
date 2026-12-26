import { useState } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import { inspect } from "./engine";
import { useText } from "./language";

const origins = {
  token: "Type declared on the token",
  group: "Type inherited from a group",
  reference: "Type taken from the reference",
};

/** Read-only values of a DTCG document for one choice per context axis. */
export function TokenInspector({ source }: { source: string }) {
  const txt = useText();
  const [shown, show] = useState(false);
  const [context, choose] = useState<Record<string, string>>({});
  const result = shown ? inspect(source, context) : undefined;
  return (
    <details className="tokenInspector" onToggle={e => show(e.currentTarget.open)}>
      <summary className="row"><IconChevronRight />{txt("Inspect resolved tokens")}</summary>
      {result && ("issue" in result ? <p>{result.issue}</p> : <>
        <div className="palette-grid">{result.axes.map(({ name, contexts, default: initial }) => (
          <label key={name} className="field">{name}
            <select value={context[name] ?? initial ?? ""} onChange={e => {
              const next = { ...context, [name]: e.target.value };
              if (!e.target.value) delete next[name];
              choose(next);
            }}>
              {initial === null && <option value="">{txt("None")}</option>}
              {contexts.map(choice => <option key={choice}>{choice}</option>)}
            </select>
          </label>
        ))}</div>
        <p role="status">
          {result.tokens.length} {txt("tokens")} · {result.tokens.filter(token => "message" in token).length} {txt("with problems")}
        </p>
        {result.warnings.map(text => <p key={text}>{text}</p>)}
        <ul>
          {result.tokens.map(token => (
            <li key={token.path}>
              <b>{token.path}</b>
              <code>{JSON.stringify(token.authored)}</code>
              {"message" in token ? <p>{token.message} ({txt("line")} {token.line})</p> : <>
                <code>→ {JSON.stringify(token.value)}</code>
                <small>{token.type} · {txt(origins[token.typeFrom])}</small>
              </>}
              {token.extensions && <code>$extensions {JSON.stringify(token.extensions)}</code>}
            </li>
          ))}
        </ul>
      </>)}
    </details>
  );
}
