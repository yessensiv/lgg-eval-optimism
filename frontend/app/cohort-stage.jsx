"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, ChevronDown, ScanLine, UsersRound } from "lucide-react";
import { decodeMembership, matchesReport, roles } from "../lib/cohort.mjs";
import { PAGES_BASE } from "../lib/publication.mjs";
import { MODELS, PROTOCOLS } from "../lib/study.mjs";
import { seedScope, sourceLabel } from "../lib/overview-data.mjs";
import { useLanguage } from "./language";

const explanation = {
  A: "A separates slices. A patient can appear in training and in validation or test.",
  B: "B keeps each patient’s slices together. A TSS can appear in several splits.",
  B_matched: "Pseudo-sites match C by patient count. Their members can come from different TSS codes.",
  C: "All patients from the held-out TSS go to test. Training and validation exclude that TSS.",
};

export function CohortExperiment({ report, digest, busy, ...props }) {
  const { t } = useLanguage();
  const [result, setResult] = useState(null);
  const enabled = report?.dataset === "real" && Boolean(digest);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const res = await fetch(PAGES_BASE + "/study/split-membership.json", { signal });
      if (!res.ok) throw new Error("Membership HTTP " + res.status);
      const data = await decodeMembership(await res.arrayBuffer());
      if (!signal.aborted) setResult({ data });
    }
    load().catch(error => {
      if (!signal.aborted) setResult({ error: error.message });
    });
    return () => controller.abort();
  }, [enabled, digest]);
  if (enabled && result?.data && matchesReport(result.data, report, digest)) {
    return <CohortStage data={result.data} {...props}/>;
  }
  const checking = busy || (enabled && !result);
  return <section className="cs-pending" aria-busy={checking}><h1>{t("Cohort split")}</h1>
    <p role="status">{checking ? t("Checking split membership…") :
      enabled && result?.error ? t("Split verification failed. No assignments are shown.") :
      t("This report has no matching verified split. Select the original real-data draft.")}</p>
    {enabled && result?.error && <code>{result.error}</code>}
  </section>;
}

// Each vertical column is one patient. All three paths have one subpath
// per slice. Grouping by role affects only the display, never membership.
const step = 9;
const groupGap = 11;
const roleOrder = p => p.parts.T.length ? 0 : p.parts.V.length ? 1 : 2;
function arrange(data, split) {
  const byRole = split.protocol === "B";
  const groups = byRole ? roles.map(r => r.code) : [...data.sites.keys()];
  const buckets = new Map(groups.map(key => [key, []]));
  for (const p of split.patients) {
    const group = byRole ? roles[roleOrder(p)].code :
      split.protocol === "B_matched" ? data.pseudo[p.index] : p.site;
    buckets.get(group).push(p);
  }
  let x = 0;
  const columns = [];
  const bands = groups.map(key => {
    const people = buckets.get(key);
    if (split.protocol !== "A") people.sort((a,b) => roleOrder(a) - roleOrder(b));
    const width = Math.max(people.length * step, byRole ? 0 : 132);
    const start = x + (width - people.length * step) / 2;
    people.forEach((p,j) => {
      let y = 0;
      const layers = roles.map(({ code, key }) => {
        const n = p.parts[code].length;
        const path = Array.from({length:n},(_,i)=>"M1.5 "+(-i*3-2.2)+"h6v2.2h-6Z").join("");
        const layer = { key, y, path };
        if (n) y += n * 3 + 4;
        return layer;
      });
      columns.push({ p, x:start + j * step, layers, height:y });
    });
    const band = { key, left:x, width, n:people.length, low:!byRole && people.length < data.minN };
    x += width + groupGap;
    return band;
  });
  return { width:x-groupGap, height:data.maxSlices*3+22, columns, bands };
}

function PatientPlot({ split, data, selected, onPatient, onPreview }) {
  const { t } = useLanguage();
  const uid = useId().replaceAll(":", "");
  const { width, height, columns, bands } = useMemo(() => arrange(data, split), [data,split]);
  const baseline = height - 13;
  const pseudo = split.protocol === "B_matched";
  const byRole = split.protocol === "B";
  return <div className="cs-plot" onPointerLeave={()=>onPreview(null)}>
    <p className="sr-only">{bands.map(({key,n,low},i)=>(byRole?t(roles[i].name):(pseudo?"≈ ":"TSS ")+key)+" "+n+(low?" "+t("low n"):"")).join(", ")}</p>
    <div className="cs-bands" aria-hidden="true">
      {bands.map(({key,left,width:w,n,low},i) =>
        <div key={key} style={{left:left/width*100+"%",width:w/width*100+"%"}} data-target={key===split.matchingSite}>
          <span>{byRole ? <><i className={"cs-swatch "+roles[i].key}/><em>{t(roles[i].name)}</em></> :
            (pseudo ? "≈" : "")+key}</span><b>{n}</b>{low && <small>{t("low n")}</small>}
        </div>)}
    </div>
    <svg className="cs-raster" viewBox={"0 0 "+width+" "+height} preserveAspectRatio="none"
      role="img" aria-label={t("Each column is one patient. Each tick is one slice.")}>
      <defs>
        <pattern id={uid+"val"} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <rect width="2.4" height="4" fill="var(--cs-high)"/>
        </pattern>
        <pattern id={uid+"test"} width="6" height="3" patternUnits="userSpaceOnUse">
          <rect width="6" height="3" fill="var(--cs-high)"/>
          <circle cx="3" cy="1.1" r="1.05" fill="var(--cs-back)"/>
        </pattern>
      </defs>
      {bands.map(({key,left,width:w}) => <rect key={key} x={left} width={w} height={baseline+2}
        fill={key===split.matchingSite ? "var(--cs-active)" : "var(--cs-back)"}/>)}
      {[.25,.5,.75,1].map(y=><path key={y} d={"M0 "+baseline*y+"h"+width} stroke="var(--line)" strokeDasharray="3 4"/>)}
      {columns.map(({p,x,layers,height:h})=>
        <g className="cs-column" key={p.id} data-patient={p.id} data-selected={p===selected}
          style={{transform:"translateX("+x+"px)"}} aria-hidden="true"
          onPointerEnter={e=>{if(e.pointerType==="mouse") onPreview(p.index);}}
          onClick={()=>onPatient(p.index)}>
          <rect width={step} height={height} fill="transparent"/>
          {layers.map(({key,y,path})=><path key={key} className="cs-layer" data-role={key}
            style={{transform:"translateY("+(baseline-y)+ "px)"}}
            fill={key==="train" ? "var(--cs-mid)" : "url(#"+uid+key+")"}
            d={path}/>)}
          {p.leaked && <rect x="1.5" y={baseline+6} width="6" height="5" rx="1" fill="var(--gap-color)"/>}
          {p===selected && <rect className="cs-selected" x="0" y={baseline-h} width={step} height={h+3}
            fill="none" stroke={p.leaked?"var(--gap-color)":"var(--ink)"} strokeWidth="1.6" vectorEffect="non-scaling-stroke"/>}
        </g>)}
    </svg>
  </div>;
}

function PatientInspector({ data, person, choose }) {
  const { t, integer } = useLanguage();
  const stepBy = offset => choose((person.index + offset + data.nPatients) % data.nPatients);
  return <aside className="cs-inspector">
    <span className="sr-only" role="status">{person.id} · TSS {person.site} · {roles.map(r=>t(r.name)+" "+person.parts[r.code].length).join(", ")}</span>
    <header><span><ScanLine size={17}/>{t("Patient inspector")}</span>
      <div><button type="button" aria-label={t("Previous patient")} onClick={()=>stepBy(-1)}><ChevronLeft size={17}/></button>
        <button type="button" aria-label={t("Next patient")} onClick={()=>stepBy(1)}><ChevronRight size={17}/></button></div>
    </header>
    <label className="cs-select">
      <select aria-label={t("Patient ID")} value={person.index} onChange={e=>choose(Number(e.target.value))}>
        {data.protocols.A[0].patients.map(({id,index})=><option key={id} value={index}>{id}</option>)}
      </select><ChevronDown size={17}/>
    </label>
    <div className="cs-meta"><span>TSS {person.site} {data.sites.get(person.site)<data.minN && t("low n")}</span>
      <span>{t("Slices")} · {integer.format(person.slices.length)}</span></div>
    <div className="cs-sequence" aria-hidden="true">
      {person.slices.map(({number})=>{
        const role = roles.find(r=>person.parts[r.code].includes(number));
        return <i className={"cs-swatch "+role.key} key={number}
          title={t("Slice {number}",{number})+" · "+t(role.name)}/>;
      })}
    </div>
    <div className="cs-breakdown">
      {roles.map(({name,key,code})=><div key={code}>
        <i className={"cs-swatch "+key}/>{t(name)}<b>{integer.format(person.parts[code].length)}</b>
      </div>)}
    </div>
    <p data-leak={person.leaked}>{t(person.leaked ? "This patient appears in training and another split." :
      "All slices from this patient stay together.")}</p>
    <details><summary>{t("Slice indices by split")}</summary>
      {roles.map(({name,code})=><div key={code}><b>{t(name)}</b> · {person.parts[code].join(", ") || "—"}</div>)}
    </details>
  </aside>;
}

function SplitTable({ split, scope }) {
  const { t, integer } = useLanguage();
  return <table className="cs-counts">
    <caption><span>{split.protocol} · {t("Fold {fold}",split)}</span> <span>{scope}</span></caption>
    <thead><tr><th scope="col">{t("Split")}</th>{split.counts.map(r=>
      <th scope="col" key={r.code}><i className={"cs-swatch "+r.key}/>{t(r.name)}</th>)}</tr></thead>
    <tbody>{[["slices","Slices"],["patients","Patients"]].map(([key,label])=>
      <tr key={key}><th scope="row">{t(label)}</th>{split.counts.map(r=><td key={r.code}>{integer.format(r[key])}</td>)}</tr>)}</tbody>
  </table>;
}

export function CohortStage({ data, view, protocol, onProtocol, onModel, fold, onFold, patient, onPatient }) {
  const { t, integer, score } = useLanguage();
  const [preview,setPreview] = useState(null);
  const split = data.protocols[protocol][fold];
  const person = split.patients[preview ?? patient ?? 0];
  const choose = i => {setPreview(null);onPatient(i);};
  const scope = [sourceLabel(view.state === "uploaded" ? data.state : view.state,t), seedScope(view.seeds,t)].filter(Boolean).join(" · ");
  const compare = protocol==="B_matched";
  return <section className="cohort-stage" aria-labelledby="cohort-title">
    <header className="cs-title">
      <h1 id="cohort-title">{t("Cohort split")}</h1>
      <div><span>{scope}</span><b>{t("Patients")} {integer.format(data.nPatients)} · {t("Slices")} {integer.format(data.nSlices)}</b></div>
    </header>
    <div className="cs-frame">
      <div className="cs-settings">
        <span className="cs-mobile-score">{MODELS[view.model]} · Dice · {t("All folds")}</span>
        <div className="cs-protocols" role="group" aria-label={t("Protocol")}>
          {PROTOCOLS.map(({key,label},i)=><button type="button" aria-pressed={key===protocol} key={key}
            title={t(label)} onClick={()=>onProtocol(key)}>{key}<span>{t(label)}</span><b>{score(view.staircase[i].dice)}</b></button>)}
        </div>
        <div className="cs-folds" role="group" aria-label={t("Fold")}><span>{t("Fold")}</span>
          {data.protocols[protocol].map(({fold:n})=><button type="button" key={n} aria-pressed={n===fold}
            aria-label={t("Fold {fold}",{fold:n})} onClick={()=>onFold(n)}>{n}</button>)}
        </div>
      </div>
      <div className="cs-body">
        <div className="cs-field">
          <div className="cs-readout" aria-live="polite" aria-atomic="true">
            <div className="cs-main-stat" data-leak={split.leakage>0}>
              <strong>{integer.format(split.leakage)}</strong>
              <span>{t("Patients in training and validation or test")}<small>{t("Training and test")} · {integer.format(split.trainTest)}</small></span>
            </div>
            {split.matchingSite && <div className="cs-holdout">{t(compare ? "Matched to C" : "Held-out TSS")} <b>{split.matchingSite}</b> {split.lowN && t("low n")}</div>}
          </div>
          <p className="cs-desc">{t(explanation[protocol])}</p>
          <PatientPlot {...{data,split}} selected={person} onPatient={choose} onPreview={setPreview}/>
          <div className="cs-caption"><span>{t("Each column is one patient. Each tick is one slice.")}</span>
            {protocol==="A" && <span className="cs-leak-key">{t("Split patient")}</span>}</div>
          <SplitTable split={split} scope={scope}/>
        </div>
        <PatientInspector data={data} person={person} choose={choose}/>
      </div>
      <div className="cs-ladder">
        <div className="cs-score-head">
          <label className="cs-select">
            <i className="model-mark" data-model={view.model}/>
            <select aria-label={t("Model")} value={view.model} onChange={e=>onModel(e.target.value)}>
              {data.models.map(m=><option key={m} value={m}>{MODELS[m]}</option>)}
            </select><ChevronDown size={15}/>
          </label>
          <div><span>{t("Patient-level pooled Dice")}</span><small>{t("All folds")} · {scope}</small></div>
        </div>
        <div className="cs-scores" role="group" aria-label={t("Protocol scale")}>
          {view.staircase.map(({protocol:key,dice})=><button type="button" key={key} aria-pressed={key===protocol} onClick={()=>onProtocol(key)}>
            <span>{key}</span><b>{score(dice)}</b></button>)}
        </div>
        <a href="#study-metrics">{t("Protocol scale")} <ArrowUpRight size={16}/></a>
      </div>
    </div>
    <p className="cs-note"><UsersRound size={16}/>{t("TSS is a tissue source site, an institution proxy. Select a column to inspect a patient.")}</p>
  </section>;
}
