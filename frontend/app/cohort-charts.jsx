"use client";

import { useState } from "react";
import { useReducedMotion } from "framer-motion";
import { ChartColumn, CircleDot, Layers3 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Pie, PieChart, Rectangle, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { sortedSites } from "../lib/visuals.mjs";
import { useLanguage } from "./language";
import { Pending } from "./study-ui";

const columns = [
  ["Patients","n_patients"],["Slices","n_slices"],["Positive slices","n_positive_slices"],["Empty slices","n_empty_slices"],
];

function SiteTooltip({ active, payload }) {
  const { t, integer } = useLanguage();
  const site = payload?.[0]?.payload;
  if (!active || !site) return null;
  return <div className="chart-tip"><strong>{t("TSS")} {site.site} {site.low_n && <span className="low-n">{t("low n")}</span>}</strong>
    <dl>{columns.map(([label,key])=><div key={key}><dt>{t(label)}</dt><dd>{Number.isFinite(site[key]) ? integer.format(site[key]) : "—"}</dd></div>)}</dl>
  </div>;
}

export function SiteDistribution({ index }) {
  const { t, integer } = useLanguage();
  const reduced = useReducedMotion();
  const [measure,setMeasure] = useState("n_patients");
  const [highlight,setHighlight] = useState(null);
  const sites = sortedSites(index?.sites);
  return <article className="figure-card chart-card eda-sites">
    <header className="chart-heading"><span className="instrument-icon blue"><ChartColumn size={20}/></span>
      <div><h2>{t("Distribution by TSS")}</h2><p>{t("Tissue source site (TSS), an institution proxy")}</p></div></header>
    <div className="chart-switch" role="group" aria-label={t("Bar measure")}>{columns.slice(0,2).map(([label,key])=>
      <button key={key} type="button" aria-pressed={key===measure} onClick={()=>setMeasure(key)}>{t(label)}</button>)}</div>
    {sites.length ? <>
      {sites.some((s)=>Number.isFinite(s[measure])) ? <div className="site-plot">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{width:520,height:212}}>
          <BarChart data={sites} accessibilityLayer margin={{top:10,left:0,right:10,bottom:2}}>
            <CartesianGrid vertical={false} stroke="#e2e8f0" strokeDasharray="3 4"/>
            <XAxis dataKey="site" tick={{fill:"#475569",fontSize:12}} axisLine={{stroke:"#dbe3ec"}} tickLine={false}/>
            <YAxis width={40} allowDecimals={false} axisLine={false} tickLine={false} tick={{fill:"#64748b",fontSize:11}} tickFormatter={(n)=>integer.format(n)}/>
            <Tooltip content={<SiteTooltip/>} cursor={{fill:"#f1f5f9"}} isAnimationActive={false}/>
            <Bar dataKey={measure} maxBarSize={48} animationDuration={330} isAnimationActive={!reduced}
              shape={(props)=><Rectangle x={props.x} y={props.y} width={props.width} height={props.height} radius={[5,5,0,0]}
                fill={props.payload.low_n ? "#c48819" : "#3971d8"} opacity={highlight && highlight!==props.payload.site ? 0.48 : 1}/>}/>
          </BarChart>
        </ResponsiveContainer></div> : <Pending>{t("This report has no TSS distribution.")}</Pending>}
      <div className="table-scroll"><table><thead><tr><th>{t("TSS")}</th>{columns.map(([label,key])=><th key={key}>{t(label)}</th>)}</tr></thead>
        <tbody>{sites.map((site)=><tr key={site.site} onMouseEnter={()=>setHighlight(site.site)} onMouseLeave={()=>setHighlight(null)}>
          <th scope="row">{site.site} {site.low_n && <span className="low-n">{t("low n")}</span>}</th>
          {columns.map(([,key])=><td key={key}>{Number.isFinite(site[key]) ? integer.format(site[key]) : "—"}</td>)}
        </tr>)}</tbody></table></div>
      {sites.some((s)=>s.low_n) && <p className="table-footnote">{t("Small TSS groups contribute to the pooled estimate. Their individual results are descriptive.")}</p>}
    </> : <Pending>{t("This report has no TSS distribution.")}</Pending>}
  </article>;
}

export function SliceMix({ index }) {
  const { t, integer, percent } = useLanguage();
  const reduced = useReducedMotion();
  const [choice,setChoice] = useState(null);
  const [preview,setPreview] = useState(null);
  const positive = index?.n_positive_slices, empty = index?.n_empty_slices, total = index?.n_slices;
  const known = Number.isFinite(positive) && Number.isFinite(empty) && total > 0 && total === positive + empty;
  const slices = [{key:"positive",label:t("Positive slices"),value:positive,fill:"#0d9488"},
    {key:"empty",label:t("Empty slices"),value:empty,fill:"#a5b8d2"}];
  const selected = slices.find((s)=>s.key===(preview ?? choice));
  return <article className="figure-card chart-card mix-card"><header className="chart-heading">
    <span className="instrument-icon teal"><CircleDot size={20}/></span><div><h2>{t("Slice composition")}</h2><p>{t("Reference mask status")}</p></div></header>
    {known ? <><div className="mix-chart"><ResponsiveContainer width="100%" height="100%" initialDimension={{width:320,height:205}}>
      <PieChart accessibilityLayer><Pie data={slices} dataKey="value" nameKey="label" innerRadius="67%" outerRadius="91%"
        startAngle={90} endAngle={-270} paddingAngle={positive && empty ? 2 : 0} stroke="none"
        onMouseEnter={(s)=>setPreview(s.payload.key)} onMouseLeave={()=>setPreview(null)} onClick={(s)=>setChoice(s.payload.key)}
        isAnimationActive={!reduced} animationBegin={0} animationDuration={360}/>
        <Tooltip isAnimationActive={false} content={({active,payload})=>active && payload?.length ?
          <div className="chart-tip"><strong>{payload[0].name}</strong>{integer.format(payload[0].value)} · {percent(payload[0].value / total)}</div> : null}/>
      </PieChart></ResponsiveContainer>
      <div className="mix-center"><strong>{integer.format(selected ? selected.value : total)}</strong><span>{selected ? percent(selected.value / total) : t("2D slices")}</span></div>
    </div><div className="mix-legend">{slices.map((s)=><button key={s.key} type="button" aria-pressed={choice===s.key}
      onMouseEnter={()=>setPreview(s.key)} onMouseLeave={()=>setPreview(null)}
      onFocus={()=>setPreview(s.key)} onBlur={()=>setPreview(null)}
      onClick={()=>setChoice(choice===s.key ? null : s.key)}><i style={{background:s.fill}}/><span>{s.label}</span>
      <strong>{integer.format(s.value)}</strong><small>{percent(s.value / total)}</small></button>)}</div></> :
      <Pending>{t("Slice counts are pending for this report.")}</Pending>}
    <div className="mix-patients"><Layers3 size={15}/>{t("Patients")} <b>{Number.isFinite(index?.n_patients) ? integer.format(index.n_patients) : "—"}</b></div>
  </article>;
}
