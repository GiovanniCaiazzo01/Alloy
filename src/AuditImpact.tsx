import { useState } from "react";
import type { AuditItem } from "./studioProtocol";

const dimensions = {
  component:"Component", token:"Affected token", severity:"Severity",
  coverage:"Coverage", change:"New or existing",
};
type Dimension = keyof typeof dimensions;

export default function AuditImpact({items}:{items:AuditItem[]}) {
  const [dimension,group] = useState<Dimension>("component");
  return <section className="orbitAudit" aria-label="Accessibility impact">
    <h3>Accessibility impact</h3>
    <label>Group by <select value={dimension} onChange={e => group(e.target.value as Dimension)}>
      {Object.entries(dimensions).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <p>Compared with the first scan of this frame. Token links reflect observed color changes. Component labels come from page metadata.</p>
    {["Verified fixes","Suggested changes","Manual review"].map(status => {
      const groups = new Map<string,AuditItem[]>();
      for (const item of items) {
        if (item.status !== status) continue;
        const key = item[dimension] || "Unmapped token";
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key)!.push(item);
      }
      return <section key={status}>
        <h4>{status}</h4>
        {!groups.size && <span>None recorded</span>}
        {Array.from(groups,([key,rows]) => <section key={key}>
          <strong><bdi>{key}</bdi> · {rows.length}</strong>
          {rows.map((row,i) => <div key={i}>
            <b>{row.rule}</b> · {row.severity} · {row.coverage} · {row.change}
            <br /><bdi>{row.component}</bdi> · <code dir="ltr">{row.target}</code>
            {row.token && <> · <code dir="ltr">{row.token}</code></>}
            <br />{row.help}
          </div>)}
        </section>)}
      </section>;
    })}
  </section>;
}
