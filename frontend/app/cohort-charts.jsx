"use client";

import { useEffect, useRef, useState } from "react";
import { ChartColumn, CircleDot, Layers3 } from "lucide-react";
import { sortedSites } from "../lib/visuals.mjs";
import { useLanguage } from "./language";
import { Pending } from "./study-ui";

const columns = [
  ["Patients","n_patients"],["Slices","n_slices"],["Positive slices","n_positive_slices"],["Empty slices","n_empty_slices"],
];

// Keep the summary tables available while the much larger chart library
// waits for the reader to approach the EDA section.
export function EdaCharts({ index }) {
  const grid = useRef(null);
  const [plots, setPlots] = useState(null);
  const hasData = Boolean(index?.sites?.length || index?.n_slices);
  useEffect(() => {
    if (!hasData || plots) return;
    let active = true;
    const load = () => import("./eda-plots").then(module => {
      if (active) setPlots(module);
    }).catch(error => console.warn("EDA plots unavailable", error));
    if (!window.IntersectionObserver) {
      load();
      return () => { active = false; };
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    }, {rootMargin: "120px 0px"});
    observer.observe(grid.current);
    return () => { active = false; observer.disconnect(); };
  }, [hasData, plots]);
  return <div className="eda-grid" ref={grid}>
    <SiteDistribution index={index} Plot={plots?.SitePlot}/>
    <SliceMix index={index} Plot={plots?.SlicePlot}/>
  </div>;
}

function SiteDistribution({ index, Plot }) {
  const { t, integer } = useLanguage();
  const [measure,setMeasure] = useState("n_patients");
  const [highlight,setHighlight] = useState(null);
  const sites = sortedSites(index?.sites);
  return <article className="figure-card chart-card eda-sites">
    <header className="chart-heading"><span className="instrument-icon"><ChartColumn size={20}/></span>
      <div><h2>{t("Distribution by TSS")}</h2><p>{t("Tissue source site (TSS), an institution proxy")}</p></div></header>
    <div className="chart-switch" role="group" aria-label={t("Bar measure")}>{columns.slice(0,2).map(([label,key])=>
      <button key={key} type="button" aria-pressed={key===measure} onClick={()=>setMeasure(key)}>{t(label)}</button>)}</div>
    {sites.length ? <>
      {sites.some((s)=>Number.isFinite(s[measure])) ? <div className="site-plot">
        {Plot && <Plot {...{sites,measure,highlight,columns}}/>}</div> : <Pending>{t("This report has no TSS distribution.")}</Pending>}
      <div className="table-scroll"><table><thead><tr><th>{t("TSS")}</th>{columns.map(([label,key])=><th key={key}>{t(label)}</th>)}</tr></thead>
        <tbody>{sites.map((site)=><tr key={site.site} onMouseEnter={()=>setHighlight(site.site)} onMouseLeave={()=>setHighlight(null)}>
          <th scope="row">{site.site} {site.low_n && <span className="low-n">{t("low n")}</span>}</th>
          {columns.map(([,key])=><td key={key}>{Number.isFinite(site[key]) ? integer.format(site[key]) : "—"}</td>)}
        </tr>)}</tbody></table></div>
      {sites.some((s)=>s.low_n) && <p className="table-footnote">{t("Small TSS groups contribute to the pooled estimate. Their individual results are descriptive.")}</p>}
    </> : <Pending>{t("This report has no TSS distribution.")}</Pending>}
  </article>;
}

function SliceMix({ index, Plot }) {
  const { t, integer, percent } = useLanguage();
  const [choice,setChoice] = useState(null);
  const [preview,setPreview] = useState(null);
  const positive = index?.n_positive_slices, empty = index?.n_empty_slices, total = index?.n_slices;
  const known = Number.isFinite(positive) && Number.isFinite(empty) && total > 0 && total === positive + empty;
  const slices = [{key:"positive",label:t("Positive slices"),value:positive,fill:"var(--ink)"},
    {key:"empty",label:t("Empty slices"),value:empty,fill:"var(--eda-mid)"}];
  const selected = slices.find((s)=>s.key===(preview ?? choice));
  return <article className="figure-card chart-card mix-card"><header className="chart-heading">
    <span className="instrument-icon"><CircleDot size={20}/></span><div><h2>{t("Slice composition")}</h2><p>{t("Reference mask status")}</p></div></header>
    {known ? <><div className="mix-chart">{Plot && <Plot {...{slices,total,setPreview,setChoice}}/>}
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
