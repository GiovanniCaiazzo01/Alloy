const samples = ["Demo data", "Worst case", "Empty", "One", "1,000 rows"];

// Only mounted by Vite development builds.
export default function ReportData({sample, change}: {sample:number; change:(n:number)=>void}) {
  return <div aria-label="Report data" role="group" style={{
    position:"fixed",bottom:8,left:"50%",transform:"translateX(-50%)",zIndex:5,
    background:"#ddd",padding:4,borderRadius:12,display:"flex",flexWrap:"wrap",width:"max-content",maxWidth:"100%",
  }}>
    {samples.map((label,i) => <button key={label} aria-pressed={i===sample}
      style={{background:i===sample?"white":"transparent",color:"#222",font:"12px system-ui"}}
      onClick={() => {
        const url = new URL(location.href);
        url.searchParams.set("data",String(i));
        history.replaceState(history.state,"",url);
        change(i);
      }}>{label}</button>)}
  </div>;
}
