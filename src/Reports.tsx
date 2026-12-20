import { useLayoutEffect, useRef } from "react";
import { fixtures, reports, type Dashboard, type Focus, type Step } from "./scenario";

function rows(report:Dashboard["report"], sample:number) {
  if (import.meta.env.DEV && sample===1) return [
    "Aleksandra Wiśniewska-Kowalczyk · $1,284,500.99",
    "bartholomew.fitzgerald@northwind-industries-holdings.example.com · $0",
    "李 · −$1", "Nguyễn Thị Minh Anh · $42", "Jo 📦 · $1",
  ];
  const count = import.meta.env.DEV ? [24,5,0,1,1000][sample] ?? 24 : 24;
  return Array.from({length:count},(_,i) => `Entry ${i+1} · $${(report==="Revenue" ? 120 : 40)+i}`);
}

export default function Reports({state, send, sample}: {sample:number; state: Dashboard; send:(step:Step)=>void}) {
  const data = rows(state.report,sample);
  const entries = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (entries.current) entries.current.scrollTop = state.scroll;
  }, [state.scroll, state.fixture]);
  const focus = (value: Focus) => ({
    "data-focused":state.focus===value,
    onFocus:() => send({kind:"focus",value}),
  });
  return <section className="orbitReports">
    <button type="button" {...focus("Reports")} aria-expanded={state.menu}
      onClick={() => send({kind:"menu",value:!state.menu})}>Reports</button>
    {state.menu && reports.map(value => <button key={value} type="button" {...focus(value)}
      onClick={() => send({kind:"report",value})}>{value}</button>)}
    <select aria-label="Report fixture" {...focus("Report fixture")} value={state.fixture}
      onChange={event => {
        const value = fixtures.find(f => f===event.target.value);
        if (value) send({kind:"fixture",value});
      }}>
      {fixtures.map(f => <option key={f}>{f}</option>)}
    </select>
    <h3>{state.report}</h3>
    {state.fixture==="Success" ? !data.length ? <p>No entries</p> :
      <div role="region" aria-label="Report entries" tabIndex={0} {...focus("Report entries")}
        ref={entries} onScroll={event => {
          const value = Math.round(event.currentTarget.scrollTop);
          if (value!==state.scroll) send({kind:"scroll",value});
        }}>
        {data.map((text,i) => <div key={i}>{text}</div>)}
      </div> :
      <p role="status">{{Loading:"Loading entries…",Empty:"No entries",Error:"Could not load entries"}[state.fixture]}</p>}
  </section>;
}
