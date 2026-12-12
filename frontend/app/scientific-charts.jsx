"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChartNoAxesCombined, ChartScatter, ChartSpline, Grid2X2, Rows3, SlidersHorizontal } from "lucide-react";
import { PAGES_BASE } from "../lib/publication.mjs";
import { MODELS } from "../lib/study.mjs";
import { decodeCharts, models, protocols, sameStudy } from "../lib/science.mjs";
import { reportSeedScope, seedScope, sourceLabel } from "../lib/overview-data.mjs";
import { ModelLabel } from "./study-ui";
import { useLanguage } from "./language";
import { Staircase } from "./staircase";
import { ProtocolScale } from "./protocol-scale";
import { Forest, Heatmap, PatientChart, Learning } from "./science-plots";

const pages=[
  ["ladder","Protocol scale",ChartNoAxesCombined],
  ["forest","Contrasts",SlidersHorizontal],
  ["heatmap","Heatmap",Grid2X2],
  ["distribution","Distribution",Rows3],
  ["scatter","Size and Dice",ChartScatter],
  ["learning","Learning",ChartSpline],
];

function supportsReport(report,plot) {
  if (!report || !report.models?.every(m=>models.includes(m)) || report.models.length!==models.length ||
      !report.metrics || !models.every(m=>protocols.every(p=>report.metrics.filter(r=>r.model===m &&
        r.protocol===p && Number.isFinite(r.mean_patient_dice) && r.mean_patient_dice>=0 && r.mean_patient_dice<=1).length===1))) return false;
  if (plot==="ladder" || plot==="heatmap") return true;
  return plot==="forest" && models.every(m=>{
    const family=report.contrasts?.filter(r=>r.model===m);
    return family?.length && family.every(r=>r.holm_family_size===family.length && r.confidence_level===.95 &&
      [r.mean_difference,r.ci_low,r.ci_high,r.p_holm].every(Number.isFinite) && r.ci_low<=r.ci_high &&
      r.p_holm>=0 && r.p_holm<=1 && protocols.includes(r.protocol_left) && protocols.includes(r.protocol_right));
  });
}

export default function ScientificCharts({report,view,digest,busy,offline,initialPlot,...settings}) {
  const {t}=useLanguage();
  const [result,setResult]=useState(null);
  const plot=pages.some(([id])=>id===initialPlot)?initialPlot:"forest";
  const allowed=offline || (report?.dataset==="real" && Boolean(digest));
  useEffect(()=>{
    if(!allowed) return;
    const controller=new AbortController();
    const {signal}=controller;
    async function load(){
      const res=await fetch(PAGES_BASE+"/study/scientific-charts.json",{signal});
      if(!res.ok) throw Error("Missing chart asset");
      return decodeCharts(await res.arrayBuffer());
    }
    load().then(data=>{if(!signal.aborted)setResult({data});})
      .catch(()=>{if(!signal.aborted)setResult({error:true});});
    return ()=>controller.abort();
  },[allowed]);
  const asset=allowed && result?.data;
  const data=asset && (offline || sameStudy(asset,report,digest)) ? asset : null;
  const loading=busy || (allowed && !result);
  const ok=!!data || (!result?.error && supportsReport(report,plot));
  const state=data?data.state:view.state;
  const scope=[sourceLabel(state,t),data?seedScope([data.seed],t):reportSeedScope(report,t)||t("Training seeds not recorded")].join(" · ");
  const context={...settings,plot,scope,model:view.model||settings.model,data,
    series:data?.series||report?.metrics,contrasts:data?.contrasts||report?.contrasts};
  return <section className="sc" id="charts">
    <header className="sc-title">
      <h1>{t("Scientific charts")}</h1>
      {!loading && ok && <div><strong>{scope}</strong>
        {data && <span>{offline?t("Verified export"):t("Verified report")} · {data.report}</span>}</div>}
    </header>
    <nav className="sc-tabs" aria-label={t("Scientific charts")}>
      {pages.map(([id,key,Icon])=><a key={id} href={"#charts?plot="+id} aria-current={plot===id?"page":undefined}>
        <Icon aria-hidden="true" size={17}/>{t(key)}</a>)}
    </nav>
    {loading ? <p role="status">{t("Checking chart data…")}</p> : !ok ?
      <p role="alert">{t(result?.error?"Chart verification failed. Values are hidden.":"No matching data for this chart. Select the original real-data draft.")}</p> :
      plot==="ladder" ? <ProtocolScale report={data ? {models,metrics:data.series,seedsByModel:Object.fromEntries(models.map(m=>[m,[data.seed]]))}:report}
        view={{...view,state,model:context.model}} {...settings}/> : <ChartPanel key={plot} {...context}/>}
    {ok && report && <Staircase report={report} scope={scope}/>}
    <footer><a href="#study-metrics">{t("Study results")} <ArrowUpRight size={15}/></a><a href="#data">{t("Cohort split")} <ArrowUpRight size={15}/></a>
      <a href="#workspace">{t("Error analysis")} · TP / FP / FN <ArrowUpRight size={15}/></a></footer>
  </section>;
}

function ChartPanel(props) {
  const {plot,model,onModel,protocol,onProtocol,fold,onFold,data}=props;
  const {t}=useLanguage();
  const region=useRef(null);
  const [width,setWidth]=useState(820);
  useEffect(()=>{
    const obs=new ResizeObserver(([entry])=>setWidth(Math.max(260,Math.floor(entry.contentRect.width))));
    obs.observe(region.current);
    return ()=>obs.disconnect();
  },[]);
  const Chart={forest:Forest,heatmap:Heatmap,distribution:PatientChart,scatter:PatientChart,learning:Learning}[plot];
  const runs=data?.runs.filter(r=>r.protocol===protocol&&r.model===model);
  const hasProtocol=plot==="learning"||plot==="scatter";
  return <div className="sc-panel" data-chart={plot}>
    <div className="sc-settings">
      {plot!=="heatmap" ? <div className="sc-models" role="group" aria-label={t("Model")}>
        {models.map(m=><button key={m} type="button" aria-pressed={m===model} onClick={()=>onModel(m)}><ModelLabel name={m}/></button>)}
      </div> : <span>{t("Select a cell to change the model and protocol.")}</span>}
      {hasProtocol && <div className="sc-protocols" role="group" aria-label={t("Protocol")}>
        {protocols.map(p=><button key={p} type="button" aria-pressed={p===protocol} onClick={()=>onProtocol(p)}>{p}</button>)}
      </div>}
      {plot==="learning" && <label>{t("Fold")}<select value={fold} onChange={e=>onFold(Number(e.target.value))}>
        {runs.map(r=><option key={r.fold} value={r.fold}>{r.fold}</option>)}</select></label>}

    </div>
    <div className="sc-main" ref={region}>
      <Chart key={plot==="learning"?[model,protocol,fold].join("/"):plot} {...props} w={width} compact={width<660} run={runs?.find(r=>r.fold===fold)}/>
    </div>
  </div>;
}
