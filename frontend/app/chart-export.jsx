"use client";

import { useRef, useState } from "react";
import { Download } from "lucide-react";
import { useLanguage } from "./language";

// HTML-based charts provide an equivalent vector drawing. The other charts
// export their displayed SVG, including the current selection and scales.
export function ChartExport({target, children, name, title, scope, notes=[]}) {
  const {t,language}=useLanguage();
  const hidden=useRef(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  async function save(format) {
    setBusy(true);
    setError(false);
    try {
      const {downloadChart}=await import("./save-chart.mjs");
      await downloadChart(target?.current || hidden.current.querySelector("svg"),
        {format,name:name+"-"+language,title,scope,notes});
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return <div className="sc-download" role="group" aria-label={title}>
    <Download size={15} aria-hidden="true"/>
    {["svg","png"].map(ext=><button type="button" key={ext} disabled={busy}
      aria-label={t("Save {chart} as {format}",{chart:title,format:ext.toUpperCase()})}
      onClick={()=>save(ext)}>{ext.toUpperCase()}</button>)}
    {children && <div hidden ref={hidden}>{children}</div>}
    {error && <span role="alert">{t("Could not save chart.")}</span>}
  </div>;
}

export const modelInk = {unet:"var(--model-unet)",attention_unet:"var(--model-attention)",resnet_unet:"var(--model-resnet)"};

export function SymbolMark({x,y,model,r=5,...props}) {
  const ink=modelInk[model];
  if(model==="unet") return <circle cx={x} cy={y} r={r} fill={ink} {...props}/>;
  return <rect x={x-r} y={y-r} width={2*r} height={2*r} fill={ink}
    transform={model==="attention_unet" ? "rotate(45 "+x+" "+y+")" : undefined} {...props}/>;
}
