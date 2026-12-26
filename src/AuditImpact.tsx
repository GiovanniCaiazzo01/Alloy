import { useState } from "react";
import type { AuditItem } from "./studioProtocol";

const dimensions = {
  component:"Component", token:"Affected token", severity:"Severity",
  coverage:"Coverage", change:"New or existing",
};
type Dimension = keyof typeof dimensions;
const levels = ["A","AA","AAA"] as const;
type Level = typeof levels[number];

// Orbit cannot perform gestures or judge moving content.
const manual: [Level,string,string][] = [
  ["A","2.5.1 Pointer gestures","Operate swipes and pinches with a single tap or click."],
  ["AA","2.5.7 Dragging movements","Complete each drag without dragging."],
  ["A","2.5.4 Motion actuation","Find a control that replaces shaking or tilting, and a way to turn motion input off."],
  ["A","2.2.2 Pause, stop, hide","Pause, stop or hide content that moves on its own for more than five seconds."],
  ["AAA","2.3.3 Animation from interactions","Request reduced motion and confirm nonessential animation stops."],
];

export default function AuditImpact({items}:{items:AuditItem[]}) {
  const [dimension,group] = useState<Dimension>("component");
  const [level,choose] = useState<Level>("AA");
  const within = (other?:Level) => !other || levels.indexOf(other) <= levels.indexOf(level);
  const shown = items.filter(item => within(item.level));
  const hidden = items.length-shown.length;
  return <section className="orbitAudit" aria-label="Accessibility impact">
    <h3>Accessibility impact</h3>
    <label>Group by <select value={dimension} onChange={e => group(e.target.value as Dimension)}>
      {Object.entries(dimensions).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <label>WCAG 2.2 level <select value={level} onChange={e => choose(e.target.value as Level)}>
      {levels.map(l => <option key={l}>{l}</option>)}
    </select></label>
    <p>{level === "A" ? "Level A" : "Levels A to "+level} and findings without a WCAG level.
      {hidden > 0 && ` ${hidden} above this level hidden.`}</p>
    <p>Compared with the first scan of this frame. Token links reflect observed color changes. Component labels come from page metadata.</p>
    {["Verified fixes","Suggested changes","Manual review"].map(status => {
      const groups = new Map<string,AuditItem[]>();
      for (const item of shown) {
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
            <b>{row.rule}</b> · {row.level ?? "No WCAG level"} · {row.severity} · {row.coverage} · {row.change}
            <br /><bdi>{row.component}</bdi> · <code dir="ltr">{row.target}</code>
            {row.token && <> · <code dir="ltr">{row.token}</code></>}
            <br />{row.help}
          </div>)}
        </section>)}
      </section>;
    })}
    <h4>Gestures and motion · not checked by Orbit</h4>
    {manual.filter(([l]) => within(l)).map(([l,name,help]) => <div key={name}><b>{name}</b> · {l}<br />{help}</div>)}
  </section>;
}
