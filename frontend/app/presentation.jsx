"use client";

import {useEffect,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,X,Info} from "lucide-react";
import {PAGES_BASE} from "../lib/publication.mjs";
import {decodeMembership} from "../lib/cohort.mjs";
import {formatHolm} from "../lib/overview-data.mjs";
import {PROTOCOLS,P_DISPLAY_LIMIT} from "../lib/study.mjs";
import {ARCHITECTURES} from "../lib/architecture.mjs";
import {authorText,auditScope,cohortSummary,formatPoint,navigate,pairedResults,
  scenes,splitRows,statusLabel,verifiedModels} from "../lib/presentation.mjs";
import notes from "../../docs/presentation-notes.json" with {type:"json"};
import {ModelLabel} from "./study-ui";
import {useLanguage} from "./language";

const disclaimer="Research/educational prototype. Not a medical device. Not for diagnosis.";

function useSplits(report,digest) {
  const [asset,set]=useState(null);
  const enabled=report?.dataset==="real" && Boolean(digest);
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    const {signal}=controller;
    async function read(){
      const res=await fetch(PAGES_BASE+"/study/split-membership.json",{signal});
      if(!res.ok)throw Error("Split membership unavailable");
      return decodeMembership(await res.arrayBuffer());
    }
    read().then(data=>{if(!signal.aborted)set({digest,data});})
      .catch(()=>{if(!signal.aborted)set({digest,error:true});});
    return ()=>controller.abort();
  },[digest,enabled]);
  return enabled && asset?.digest===digest ? asset : {loading:enabled};
}

function Emblem({large=false}) {
  // Decorative study mark, without a measured scale or data encodings.
  const n=large?42:7;
  return <svg viewBox="-168 -168 336 336" aria-hidden="true" fill="none" className="pd-emblem">
    {Array.from({length:n},(_,i)=><ellipse key={i} rx="150" ry={large?74:70}
      transform={"rotate("+i*180/n+")"} stroke="currentColor" strokeWidth={large ? .68 : 12}/>)}
  </svg>;
}

function Heading({children,action}) {
  return <div className="pd-heading"><h2>{children}</h2>{action}</div>;
}

function Empty({children}) {
  const {t}=useLanguage();
  return <div role="status" className="pd-empty"><Info size={18}/>{children||t("No matching data in the active report.")}</div>;
}

function CI({row}) {
  const lang=useLanguage(),{t,percent}=lang;
  return <span className="pd-ci">{percent(row.level)} {t("Bootstrap CI")} &nbsp;
    <b>[{formatPoint(row.low,lang)} … {formatPoint(row.high,lang)}]</b></span>;
}

function Question({rows,view}){
  const {t,...fmt}=useLanguage();
  const first=rows[0];
  return <div className="pd-cover">
    <div><h1>{t("Can the split inflate Dice?")}</h1>
      <p>{t("In LGG MRI segmentation, a model can train on slices from a patient it later encounters in the test set.")}</p>
      <p>{t("We compare splitting by slice (A) with keeping every patient together (B).")}</p>
    </div>
    <div className="pd-figure">
      <Emblem large/>
      <div className="pd-hub">
        <span>A − B</span>
        {first.decision?<><strong>{formatPoint(first.points,fmt)}</strong><span>{t("Dice points")}</span>
          <ModelLabel name={view.model}/></>:<strong>?</strong>}
      </div>
      {first.decision && <div className="pd-legend"><CI row={first}/>{first.low<=0&&first.high>=0&&<b>{t(first.decision)}</b>}</div>}
    </div>
  </div>;
}

function Population({summary}) {
  const {t,integer}=useLanguage();
  const {patients,slices,sites}=summary||{};
  return <>
    <Heading>{t("Who is represented in the cohort?")}</Heading>
    {patients?<div className="pd-pop">
      <div className="pd-census">
        {[[patients,"Patients"],[slices,"Slices"],[sites.length,"TSS codes"]].map(([n,k])=>
          <div key={k}><strong>{n?integer.format(n):"—"}</strong><span>{t(k)}</span></div>)}
      </div>
      <div className="pd-sites">
        <div className="pd-caption">{t("Patients by tissue source site (TSS)")}</div>
        {sites.map(({site,n_patients:n,low_n})=><div className="pd-site" key={site}>
          <b>{site}</b>
          <div aria-hidden="true"><i style={{width:100*n/patients+"%"}}/></div>
          <span>{low_n&&<small>{t("low n")} · </small>}n={integer.format(n)}</span>
        </div>)}
        {!sites.length && <Empty/>}
      </div>
    </div>:<Empty/>}
    <p className="pd-note">{t("TSS identifies where tissue was collected. It is a proxy for the institution.")}</p>
  </>;
}

function Leakage({summary,fold,setFold,loading}) {
  const {t,integer}=useLanguage();
  const plans=summary?.plans;
  const current=plans?.A[fold]?fold:0;
  const rows=splitRows(plans,current);
  return <>
    <Heading action={plans&&<div className="pd-toggle" role="group" aria-label={t("Fold")}>
      <span>{t("Fold")}</span>{plans.A.map(({fold:i})=>
        <button type="button" key={i} aria-pressed={i===current} onClick={()=>setFold(i)}>{i}</button>)}
    </div>}>{t("Which patients cross the split?")}</Heading>
    {plans?<div className="pd-protocols">
      {rows.map(({protocol,label,patients,leakage,matchingSite,lowN})=>
        <div className="pd-protocol" key={protocol} data-leaked={leakage>0}>
          <div><b>{protocol}</b><small>{t(label)}{protocol==="C"&&" · "+matchingSite+(lowN?" · "+t("low n"):"")}</small></div>
          <div className="pd-patients" aria-hidden="true">
            {patients.map(p=><i key={p.id} data-split={p.leaked}/>)}
          </div>
          <strong>{integer.format(leakage)} <small>/ {integer.format(patients.length)}</small></strong>
        </div>)}
    </div>:<Empty>{loading?t("Checking split membership…"):t("No verified split membership for this report.")}</Empty>}
    {!plans&&!loading&&<dl className="pd-limits">{PROTOCOLS.map(p=>
      <div key={p.key}><dt>{p.key}</dt><dd>{t(p.label)}</dd></div>)}</dl>}
    {plans&&<p className="pd-note">{t("Each mark represents a patient. A hatched mark means that some slices are in training and others in validation or test.")}</p>}
  </>;
}

function Models({models}) {
  const {t,integer}=useLanguage();
  const max=Math.max(...models.map(m=>m.count));
  return <>
    <Heading>{t("What changes across models?")}</Heading>
    {models.length?<div className="pd-models">
      <div className="pd-caption">{t("Trainable parameters")}</div>
      {models.map(m=><div key={m.id} data-model={m.id} className="pd-model">
        <div><ModelLabel name={m.id}/><small>{t(ARCHITECTURES[m.id].skip)}</small></div>
        <div className="pd-bars"><i style={{width:100*m.count/max+"%"}}/><small>{t(m.initial)}</small></div>
        <strong>{integer.format(m.count)}</strong>
      </div>)}
    </div>:<Empty>{t("Parameter counts are unverified for this report.")}</Empty>}
    {!models.length&&<dl className="pd-limits">{Object.entries(ARCHITECTURES).map(([id,m])=>
      <div key={id}><dt><ModelLabel name={id}/></dt><dd>{t(m.skip)}</dd></div>)}</dl>}
    {models.some(m=>m.id==="resnet_unet"&&m.initial==="Pretrained ImageNet encoder used") &&
      <p className="pd-note">{t("ResNet34 U-Net changes both the architecture and ImageNet pretraining. Their individual effects cannot be separated.")}</p>}
  </>;
}

function Choices({report,view,onModel}) {
  const {t}=useLanguage();
  return report?.models?.length>0&&<div className="pd-toggle pd-choices" role="group" aria-label={t("Model")}>
    {report.models.map(id=><button key={id} type="button" aria-pressed={view.model===id} onClick={()=>onModel(id)}>
      <ModelLabel name={id}/></button>)}
  </div>;
}

function Results({rows,view,controls}) {
  const lang=useLanguage(),{t,score,language}=lang;
  const valid=rows.filter(r=>r.decision);
  const limit=Math.max(...valid.flatMap(r=>[Math.abs(r.low),Math.abs(r.high),Math.abs(r.points)]))||1;
  const pos=v=>50+v/limit*46+"%";
  return <>
    <Heading action={controls}>{t("Paired differences in Dice")}</Heading>
    <div className="pd-scores"><span>{t("Patient-level pooled Dice")}</span>
      {view.staircase.map(s=><span key={s.protocol}>{s.protocol} <b>{score(s.dice)}</b></span>)}
    </div>
    {valid.length?<div className="pd-forest">
      {valid.map(r=><div className="pd-estimate" data-ab={r.left==="A"} key={r.left}>
        <div><b>{r.left} − {r.right}</b><small>{t(r.label)}</small></div>
        <div className="pd-interval" aria-hidden="true">
          <i style={{left:pos(r.low),right:pos(-r.high)}}/><b style={{left:pos(r.points)}}/>
        </div>
        <div><strong>{formatPoint(r.points,lang)}</strong> <span>{t("Dice points")}</span><CI row={r}/>{r.low<=0&&r.high>=0&&<small className="pd-verdict">{t(r.decision)}</small>}</div>
        <div>{r.p!==null&&<span>p<sub>Holm</sub>{r.p<P_DISPLAY_LIMIT?" ":" = "}{formatHolm(r.p,language)}<small>{t("family = {count}",{count:r.family})}</small></span>}</div>
      </div>)}
    </div>:<Empty/>}
    {valid.length>0&&<p className="pd-note">{t("The vertical line marks zero. C evaluates patients from a held-out TSS. B_matched matches its group sizes.")}</p>}
  </>;
}

function Limitations({report,summary}){
  const {t,integer}=useLanguage();
  const ez=summary?.sites.find(s=>s.site==="EZ" && s.low_n);
  const codes=auditScope(report);
  const limits=[
    ["Training seeds",t("Only observed training seeds are covered. Stability across other seeds remains unknown.")],
    ["Study cohort",<>{summary?.patients&&<b>n={integer.format(summary.patients)} · </b>}{t("A small cohort limits how far these results generalize.")}
      {ez&&<b> EZ n={integer.format(ez.n_patients)} · {t("low n")}</b>}</>],
    ["TSS",t("TSS identifies where tissue was collected. It is a proxy for the institution.")],
    ["Code equivalence",codes.length?codes.map(({path,fold,seed})=>
      <span className="pd-code" key={path+seed}><b>{path}</b> · seed {seed} · {t("Byte-for-byte verification on fold {fold} only.",{fold})}</span>):
      t("No matching code verification in this report.")],
    ["Clinical validation",t("This evaluation has no clinical validation.")],
  ];
  return <>
    <Heading>{t("What the study cannot establish")}</Heading>
    <dl className="pd-limits">{limits.map(([title,text])=><div key={title}><dt>{t(title)}</dt><dd>{text}</dd></div>)}</dl>
  </>;
}

function Conclusions({rows,controls,digest,report}){
  const lang=useLanguage(),{language,t}=lang;
  const note=report && authorText(notes,language,digest);
  const valid=rows.filter(r=>r.decision);
  return <>
    <Heading action={controls}>{t("What do the intervals support?")}</Heading>
    {valid.length?<div className="pd-outcomes">
      {valid.map(r=><div key={r.left}>
        <span><b>{r.left} − {r.right}</b> · {t(r.label)}</span>
        <h3>{t(r.decision,{protocol:r.left})}</h3>
        <span>{formatPoint(r.points,lang)} {t("Dice points")}</span>
        <CI row={r}/>
      </div>)}
    </div>:<Empty>{t("Conclusions require paired confidence intervals from the active report.")}</Empty>}
    {valid.length>0&&<p className="pd-note">{t("An interval that includes zero does not establish a difference. It also does not prove equivalence.")}</p>}
    {note&&<aside className="pd-author"><strong>{t("Author interpretation")}</strong><p>{note}</p></aside>}
  </>;
}

export function Scene({scene,report,digest,view,asset,fold,setFold,onModel}) {
  const summary=cohortSummary(report,digest,asset?.data);
  const rows=pairedResults(report,view.model);
  const controls=<Choices {...{report,view,onModel}}/>;
  switch(scene){
    case 0:return <Question {...{rows,view}}/>;
    case 1:return <Population summary={summary}/>;
    case 2:return <Leakage {...{summary,fold,setFold}} loading={asset?.loading}/>;
    case 3:return <Models models={verifiedModels(report,digest)}/>;
    case 4:return <Results {...{rows,view,controls}}/>;
    case 5:return <Limitations {...{report,summary}}/>;
    case 6:return <Conclusions {...{rows,controls,digest,report}}/>;
  }
}

export function Slide({scene,...props}){
  const {t}=useLanguage();
  return <section key={scene} className="pd-scene" data-scene={scene+1} aria-label={t(scenes[scene])}>
    <div className="pd-inner">
      <div className="pd-kicker">{t(scenes[scene])}</div>
      <Scene {...props} scene={scene}/>
    </div>
  </section>;
}

export default function Presentation({exit,initialFold,...props}) {
  const {t}=useLanguage();
  const [scene,setScene]=useState(0);
  const [fold,setFold]=useState(initialFold);
  const asset=useSplits(props.report,props.digest);
  const close=useRef(null);
  useEffect(()=>{close.current?.focus({preventScroll:true});},[]);
  useEffect(()=>{
    function key(e) {
      if(e.altKey||e.ctrlKey||e.metaKey||!["ArrowLeft","ArrowRight","Escape"].includes(e.key))return;
      e.preventDefault();
      e.stopPropagation();
      if(e.key==="Escape")exit();
      else setScene(current=>navigate(current,e.key));
    }
    document.addEventListener("keydown",key,true);
    return ()=>document.removeEventListener("keydown",key,true);
  },[exit]);
  return <div className="pd-stage">
    <header className="pd-head">
      <div><Emblem/>LGG <span>Evaluation Study</span></div>
      <span className="pd-state">{statusLabel(props,t)}</span>
      <button type="button" ref={close} onClick={exit}><X size={17}/>{t("Exit")}</button>
    </header>
    <Slide key={scene} {...props} {...{scene,asset,fold,setFold}}/>
    <footer className="pd-foot">
      <div className="pd-nav">
        <span aria-live="polite" aria-atomic="true">{scene+1} / {scenes.length}<span className="sr-only"> {t(scenes[scene])}</span></span>
        <nav aria-label={t("Presentation")}>
          {scenes.map((title,i)=><button key={title} type="button" title={t(title)} aria-label={(i+1)+" · "+t(title)}
            aria-current={i===scene?"step":undefined} data-past={i<scene} onClick={()=>setScene(i)}>
            <i/><span>{t(title)}</span></button>)}
        </nav>
        <button type="button" aria-label={t("Previous slide")} disabled={!scene} onClick={()=>setScene(scene-1)}><ArrowLeft/></button>
        <button type="button" aria-label={t("Next slide")} disabled={scene===scenes.length-1} onClick={()=>setScene(scene+1)}><ArrowRight/></button>
      </div>
      <div className="pd-disclaimer"><Info size={14}/>{t(disclaimer)}</div>
    </footer>
  </div>;
}
