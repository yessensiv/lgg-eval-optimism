"use client";

import { useMemo, useRef, useState } from "react";
import { MODELS, PROTOCOLS, studyNumberLocale } from "../lib/study.mjs";
import { formatHolm } from "../lib/overview-data.mjs";
import { heatColor, lowDice, models, patientsFor, pointScale, protocols, quartiles, swarm } from "../lib/science.mjs";
import { useLanguage } from "./language";
import { ChartExport, modelInk, SymbolMark } from "./chart-export";

const ink="var(--ink)", muted="var(--muted)", rule="var(--line-strong)", surface="var(--surface)";
const label="var(--mono)";
function Frame({w,h,title,scope,detail,name,notes,children,tools,readout,events}) {
  const ref=useRef(null);
  return <>
    <header className="sc-heading"><div><h2>{title}</h2><p>{detail}</p><small>{scope}</small></div>
      <ChartExport target={ref} name={name} title={title} scope={scope} notes={[detail,...notes]}/>
    </header>
    {tools}
    <svg ref={ref} className="sc-svg" viewBox={"0 0 "+w+" "+h} aria-label={title+" · "+scope} role="group"
      fill={ink} fontFamily={label} fontSize={w<660?11:14} {...events}>{children}</svg>
    <div className="sc-readout" aria-live="polite">{readout}</div>
    <div className="sc-caption">{notes.map(n=><p key={n}>{n}</p>)}</div>
  </>;
}

function control(text,activate,active) {
  return {role:"button",tabIndex:0,"aria-label":text,"aria-pressed":active,onClick:activate,
    onKeyDown:event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();activate();}}};
}

export function Forest({contrasts,scope,model,w,compact,protocol,onProtocol}) {
  const {t,points,language,percent}=useLanguage();
  const rows=contrasts.filter(r=>r.model===model);
  const row=rows.find(r=>r.protocol_left===protocol)||rows[0];
  const [key,setKey]=useState(null);
  const selected=rows.find(r=>r.protocol_left+"/"+r.protocol_right===key)||row;
  const ticks=pointScale(Math.min(0,...rows.flatMap(r=>[r.ci_low,r.mean_difference]))*100,
    Math.max(0,...rows.flatMap(r=>[r.ci_high,r.mean_difference]))*100,compact?4:6);
  const l=compact?14:Math.min(187,w*.22), r=w-(compact?14:Math.min(w*.45,410));
  const x=v=>l+(v*100-ticks[0])/(ticks.at(-1)-ticks[0])*(r-l);
  const dy=compact?76:63, top=compact?4:38, bottom=dy*rows.length+top;
  const pair=a=>a.protocol_left+" − "+a.protocol_right;
  const ci=a=>"["+points(a.ci_low*100)+" … "+points(a.ci_high*100)+"]";
  const effect=a=>points(a.mean_difference*100);
  const p=a=>formatHolm(a.p_holm,language);
  const family=t("family = {count}",{count:row.holm_family_size});
  const level=percent(row.confidence_level)+" "+t("Bootstrap CI");
  const select=a=>{setKey(a.protocol_left+"/"+a.protocol_right);onProtocol(a.protocol_left);};
  const zero=selected.ci_low<=0 && selected.ci_high>=0;
  const desc=t("Paired differences in Dice points");
  return <Frame {...{w,scope:scope+" · "+MODELS[model]}} h={bottom+38} name={"forest-"+model} title={t("Paired contrasts")}
    detail={desc+" · "+level+" · p Holm · "+family}
    notes={[t("A vertical line marks zero. Intervals that cross it are compatible with no difference.")]}
    readout={<><b>{pair(selected)}</b><strong>{effect(selected)}</strong><span>{ci(selected)}</span>
      <span>{zero?t("The interval includes zero."):t("The interval excludes zero.")}</span></>}>
    {!compact&&<g fill={muted} fontSize={12}><text x="9" y="20">{t("Protocol")}</text><text x={r+25} y="20">Δ Dice</text>
      <text x={r+102} y="20">{level}</text><text x={w-10} textAnchor="end" y="20">p Holm</text></g>}
    {ticks.map(n=><g key={n}>
      <path d={compact ? rows.map((_,i)=>"M"+x(n/100)+" "+(top+i*dy+40)+"v31").join(" ") : "M"+x(n/100)+" "+top+"V"+bottom} stroke={n===0?ink:rule} strokeDasharray={n===0?"":"2 4"}/>
      <text x={x(n/100)} y={bottom+23} textAnchor="middle" fill={n===0?ink:muted}>{n}</text></g>)}
    {rows.map((a,i)=>{
      const y=top+i*dy, mid=y+(compact?54:dy/2);
      return <g key={pair(a)} {...control([pair(a),effect(a),ci(a),"p Holm",p(a),family].join(" "),()=>select(a),selected===a)}
        onPointerEnter={()=>setKey(a.protocol_left+"/"+a.protocol_right)}>
        <rect x="2" y={y+1} width={w-4} height={dy-2} rx="5" fill={ink} opacity={a===selected ? .065 : 0}/>
        <path d={"M2 "+(y+dy)+"H"+(w-2)} stroke={rule}/>
        <text x={compact?8:10} y={compact?y+16:mid+5} fontSize={compact?12:w<860?12:15} fontWeight="600">{pair(a)}</text>
        <path d={"M"+x(a.ci_low)+" "+(mid-6)+"v12m0 -6H"+x(a.ci_high)+"m0 -6v12"} stroke={ink} strokeWidth="1.6" fill="none"/>
        <SymbolMark x={x(a.mean_difference)} y={mid} model={model} r={6} stroke={surface} strokeWidth="1.4"/>
        <g fontSize={compact?11:w<870?12:14}>
          <text x={compact?8:r+25} y={compact?y+33:mid+5} fontWeight="600">{effect(a)}</text>
          <text x={compact?65:r+96} y={compact?y+33:mid+5}>{ci(a)}</text>
          <text textAnchor="end" x={w-8} y={compact?y+16:mid+5}>{compact?"p Holm ":""}{p(a)}</text>
        </g>
      </g>;
    })}
  </Frame>;
}

export function Heatmap({series,scope,w,compact,model,protocol,onModel,onProtocol}) {
  const {t,score}=useLanguage();
  const get=(m,p)=>series.find(r=>r.model===m&&r.protocol===p).mean_patient_dice;
  const scores=series.map(r=>r.mean_patient_dice), min=Math.min(...scores),max=Math.max(...scores);
  const scale=v=>max===min?0:(v-min)/(max-min);
  const left=compact?0:Math.min(208,w*.25), gap=compact?5:9;
  const col=(w-left)/protocols.length, row=compact?99:90;
  const value=get(model,protocol);
  return <Frame {...{w,scope}} h={row*3+86} name="heatmap" title={t("Model × protocol")} detail={t("Patient-level pooled Dice")}
    notes={[t("Darker cells mark higher mean Dice. The scale covers the observed range.")]}
    readout={<><b>{MODELS[model]} · {protocol}</b><strong>{score(value)}</strong>
      <span>{t(PROTOCOLS.find(p=>p.key===protocol).detail)}</span></>}>
    {protocols.map((p,i)=><text key={p} x={left+col*(i+.5)} y="22" fontSize={compact?11:15} textAnchor="middle">{p}</text>)}
    {models.map((m,j)=>{
      const y=36+j*row;
      return <g key={m}>
        <SymbolMark model={m} x={12} y={y+(compact?12:row/2)} r={4.5}/>
        <text x="27" y={y+(compact?16:row/2+5)} fontFamily="var(--sans)" fontSize={compact?13:16} fontWeight="550">{MODELS[m]}</text>
        {protocols.map((p,i)=>{
          const v=get(m,p),a=scale(v),active=m===model&&p===protocol, x=left+i*col;
          const height=row-(compact?26:0), top=y+(compact?26:0);
          const {color,textColor}=heatColor(a);
          return <g key={p} {...control(MODELS[m]+" · "+p+" · "+score(v),()=>{onModel(m);onProtocol(p);},active)}>
            <rect x={x+1} y={top+1} width={col-2} height={height-2} fill="none" rx="8" stroke={active?ink:"none"} strokeWidth="2"/>
            <rect x={x+gap/2+2} y={top+gap/2+2} width={col-gap-4} height={height-gap-4} rx="5" fill={color}/>
            <text x={x+col/2} y={top+height/2+(compact?5:8)} textAnchor="middle" fill={textColor}
              fontSize={compact?14:23} fontWeight="600">{score(v)}</text>
          </g>;
        })}
      </g>;
    })}
    <text x={w/2-87} y={row*3+68} textAnchor="end">{score(min)}</text>
    {Array.from({length:16},(_,i)=><rect key={i} x={w/2-76+i*9.5} y={row*3+58} height={10} width={10}
      fill={heatColor(i/15).color}/>)}
    <text x={w/2+87} y={row*3+68}>{score(max)}</text>
  </Frame>;
}

const coord=(event,w,h)=>{
  const rect=event.currentTarget.getBoundingClientRect();
  return [(event.clientX-rect.left)*w/rect.width,(event.clientY-rect.top)*h/rect.height];
};

function PatientDots({points,model,pick,low=false}) {
  return points.map(p=>{
    const failure=low && p.dice<lowDice;
    return <g key={p.index} onClick={()=>pick(p)} onPointerEnter={()=>pick(p)}>
      {failure ? <g stroke={ink} strokeWidth="2" fill={surface}>
        <circle cx={p.x} cy={p.y} r="6.5"/>
        <path d={"M"+(p.x-3)+" "+(p.y-3)+"l6 6m-6 0l6 -6"}/>
      </g>:<SymbolMark x={p.x} y={p.y} model={model} r={low?4:3.1} stroke={surface} strokeWidth={low ? .7 : .35}/>}
      <circle cx={p.x} cy={p.y} r={low?6:3.5} fill="transparent"/>
      <title>{p.id+" · "+p.site+" · Dice "+p.dice.toFixed(4)}</title>
    </g>;
  });
}

function Cross({p}) {
  return <circle cx={p.x} cy={p.y} r="9" fill="none" stroke={ink} strokeWidth="1.6" pointerEvents="none"/>;
}

export function PatientChart({data,model,plot,scope,w,compact,protocol,onProtocol,patient,onPatient}) {
  const {t,integer,score,language}=useLanguage();
  const scatter=plot==="scatter";
  const rows=useMemo(()=>protocols.map(key=>patientsFor(data,model,key)),[data,model]);
  const current=rows[protocols.indexOf(protocol)];
  const failures=current.filter(p=>p.dice<lowDice).sort((a,b)=>b.size-a.size);
  const person=current[patient] || (scatter && failures[0]) || current[0];
  const pick=p=>onPatient(p.index);
  const threshold=new Intl.NumberFormat(studyNumberLocale(language)).format(lowDice);
  const criterion="Dice < "+threshold;
  const size=t("Reference area")+" · TP + FN ("+t("px")+")";
  const title=scatter?t("Tumour size vs Dice"):t("Patient Dice distribution");
  const note=scatter?t("Each cross marks Dice below {cut}. Area sums reference pixels across the patient’s test slices.",{cut:threshold}):
    t("One point per patient. The line spans Q1 to Q3 and the tick marks the median.");
  const summary=t("Patients")+" · "+data.nPatients;
  const selection=[person.id,"TSS "+person.site+(person.lowN?" · "+t("low n"):""),protocol,"Dice "+score(person.dice),
    integer.format(person.size)+" "+t("px")].join(" · ");
  const focusFG=failures.find(p=>p.site==="FG");
  const controls=<div className="sc-tools">
    <label>{t("Patient")}<select value={person.index} onChange={e=>onPatient(+e.target.value)}>
      {current.map(p=><option key={p.id} value={p.index}>{p.id} · {p.site}{p.lowN?" · "+t("low n"):""}</option>)}
    </select></label>
    {scatter && <><label>× {criterion}<select value={failures.some(p=>p===person)?person.index:""} disabled={!failures.length}
      onChange={e=>onPatient(+e.target.value)}>
      <option value="" disabled>{t("Cases")} · {failures.length}</option>
      {failures.map(p=><option key={p.id} value={p.index}>{p.id} · {integer.format(p.size)} {t("px")}</option>)}
    </select></label>
    {protocol==="C" && focusFG && <button type="button" onClick={()=>pick(focusFG)}>{t("Largest low-Dice case at FG")} ↗</button>}</>}
  </div>;
  function arrows(e) {
    if(["ArrowLeft","ArrowRight","ArrowDown","ArrowUp"].includes(e.key)) {
      e.preventDefault();
      const sign=["ArrowLeft","ArrowUp"].includes(e.key)?-1:1;
      if(!scatter && ["ArrowUp","ArrowDown"].includes(e.key))
        onProtocol(protocols[(protocols.indexOf(protocol)+sign+protocols.length)%protocols.length]);
      else onPatient((person.index+sign+current.length)%current.length);
    }
  }
  const readout=<><b>{person.id} · TSS {person.site}{person.lowN?" · "+t("low n"):""}</b>
    <span>{integer.format(person.size)} {t("px")}</span>
    <div className="sc-patient">
      {rows.map((row,i)=><button type="button" key={i} aria-pressed={protocol===protocols[i]}
        onClick={()=>onProtocol(protocols[i])}>{protocols[i]} <b>{score(row[person.index].dice)}</b></button>)}
    </div></>;
  const events={tabIndex:0,onKeyDown:arrows,"aria-label":selection+" · "+t("Use the arrow keys to inspect points.")};
  const meta={w,scope:scope+" · "+MODELS[model]+(scatter?" · "+protocol:""),title,tools:controls,
    name:plot+"-"+model+"-"+protocol,readout,events};
  const ticks=[0,.25,.5,.75,1];
  const axis=n=>n.toLocaleString(studyNumberLocale(language));
  if(!scatter) {
    const left=compact?13:128, right=w-(compact?13:260), step=compact?107:90;
    const x=n=>left+(right-left)*n, h=step*protocols.length+42;
    const median=t("Median");
    return <Frame {...meta} h={h} detail={summary+" · "+median+" / IQR"} notes={[note,selection]}>
      {ticks.map(v=><g key={v}><path d={compact ? rows.map((_,i)=>"M"+x(v)+" "+(step*i+28)+"v72").join(" ") : "M"+x(v)+" 6V"+(h-33)} stroke={rule} strokeDasharray="3 4"/>
        <text x={x(v)} y={h-11} textAnchor="middle">{axis(v)}</text></g>)}
      {rows.map((row,i)=>{
        const values=row.map(p=>p.dice), [q1,m,q3]=quartiles(values);
        const y=i*step+(compact?56:38), line=y+32;
        const offsets=swarm(values,right-left,20);
        const points=row.map((p,j)=>({...p,x:x(p.dice),y:y+offsets[j]}));
        return <g key={i}>
          <rect x={1} y={i*step+3} width={w-2} height={step-3} rx="5" fill={ink}
            opacity={protocols[i]===protocol ? .055 : 0} onClick={()=>onProtocol(protocols[i])}/>
          <text x="7" y={compact?y-36:y+5} fontWeight="600">{protocols[i]}</text>
          <text x={w-6} y={compact?y-36:y+5} textAnchor="end">{score(m)} [{score(q1)} … {score(q3)}]</text>
          <PatientDots points={points} model={model} pick={p=>{pick(p);onProtocol(protocols[i]);}}/>
          <Cross p={points[person.index]}/>
          <path d={"M"+x(q1)+" "+line+"H"+x(q3)} stroke={ink} strokeWidth="4" strokeLinecap="round"/>
          <path d={"M"+x(m)+" "+(line-6)+"v12"} stroke={ink} strokeWidth="2"/>
        </g>;
      })}
    </Frame>;
  }
  const l=compact?39:62, r=w-(compact?27:47), bottom=compact?290:327, h=bottom+63;
  const sizes=pointScale(0,Math.max(...current.map(p=>p.size)),compact?3:7);
  const x=v=>l+v/sizes.at(-1)*(r-l), y=v=>bottom-v*(bottom-22);
  const pts=current.map(p=>({...p,x:x(p.size),y:y(p.dice)}));
  const chosen=pts[person.index];
  const fg=failures.filter(p=>p.site==="FG");
  const low=criterion+" · "+failures.length+" / "+data.nPatients;
  return <Frame {...meta} h={h} detail={summary+" · "+low}
    notes={[note, ...(protocol==="C"?["TSS FG · "+criterion+" · "+fg.length]:[]),selection]}>
    {ticks.map(v=><g key={v}><path d={"M"+l+" "+y(v)+"H"+r} stroke={rule}/>
      <text x={l-9} y={y(v)+4} textAnchor="end">{axis(v)}</text></g>)}
    {sizes.map(v=><g key={v}><path d={"M"+x(v)+" 22V"+bottom} stroke={rule} strokeDasharray="3 4"/>
      <text x={x(v)} y={bottom+23} textAnchor="middle">{integer.format(v)}</text></g>)}
    <text x={l} y={12}>Dice</text>
    <text x={w/2} y={h-8} textAnchor="middle">{size}</text>
    <rect x={l} y={y(lowDice)} width={r-l} height={bottom-y(lowDice)} fill={ink} opacity=".065"/>
    <path d={"M"+l+" "+y(lowDice)+"H"+r} stroke={muted} strokeDasharray="5 4"/>
    <text x={r-4} y={y(lowDice)-8} fill={ink} textAnchor="end" stroke={surface} strokeWidth="4" paintOrder="stroke">{criterion}</text>
    <PatientDots points={pts} pick={pick} low model={model}/>
    <Cross p={chosen}/>
    {protocol==="C" && focusFG && <g pointerEvents="none">
      <path d={"M"+x(focusFG.size)+" "+(y(focusFG.dice)-10)+"v-46h-15"} stroke={ink} fill="none"/>
      <text x={x(focusFG.size)-19} y={y(focusFG.dice)-52} textAnchor="end" stroke={surface} strokeWidth="4" paintOrder="stroke">FG</text>
    </g>}
  </Frame>;
}

export function Learning({run,scope,model,protocol,data,w,compact}) {
  const {t,score,language}=useLanguage();
  const [offset,setOffset]=useState(null);
  const axis=n=>n.toLocaleString(studyNumberLocale(language));
  const [loss,dice]=[0,1].map(i=>run.epochs.map(e=>e[i]));
  const n=loss.length;
  const current=Math.min(n,offset??run.best);
  const l=compact?43:64, r=w-(compact?15:41), step=compact?168:181;
  const h=2*step+50;
  const x=i=>l+(r-l)*(i-1)/Math.max(1,n-1);
  const best=t("Best epoch")+" · "+run.best;
  const titles=[t("Training loss"),t("Validation Dice on positive slices")];
  const ticks=pointScale(0,n,compact?4:8).filter(v=>Number.isInteger(v)&&v>1 && v<n-n*.075);
  const limits=data.emptyBand.map(v=>v.toLocaleString(studyNumberLocale(language),{maximumFractionDigits:2}));
  const note=t("Training loss includes the Dice term on tumour-free slices. Its approximate floor is {floor}. Empty slices account for {range} of the training data in B, B_matched and C.",{floor:limits[0],range:limits.join("–")});
  const detail=MODELS[model]+" · "+protocol+" · "+t("Fold {fold}",run)+" · "+best;
  const change=e=>{
    const [pos]=coord(e,w,h);
    setOffset(Math.min(n,Math.max(1,Math.round((pos-l)/(r-l)*(n-1))+1)));
  };
  const events={onPointerMove:change,onPointerDown:change,onPointerLeave:()=>setOffset(null)};
  return <Frame {...{w,h,scope,events}} name={"learning-"+model+"-"+protocol+"-"+run.fold}
    title={t("Learning curves")} detail={detail}
    notes={[note,t("The vertical line marks the epoch with the highest validation Dice.")]}
    readout={<><label>{t("Epoch")} {current} / {n}<input aria-label={t("Epoch")} type="range" min={1} max={n}
      value={current} onChange={e=>setOffset(+e.target.value)}/></label>
      <span>{titles[0]} <b>{score(loss[current-1])}</b></span><span>{titles[1]} <b>{score(dice[current-1])}</b></span></>}>
    {[loss,dice].map((values,j)=>{
      const top=step*j+36,bottom=(j+1)*step-10;
      const yt=j?[0,.25,.5,.75,1]:pointScale(Math.min(...values,...data.emptyBand),Math.max(...values),4);
      const y=v=>bottom-(bottom-top)*(v-yt[0])/(yt.at(-1)-yt[0]);
      return <g key={j}>
        <text x={l} y={top-17} fontFamily="var(--sans)" fontWeight="600" fontSize={compact?12:15}>{titles[j]}</text>
        <text textAnchor="end" x={r} y={top-17}>{score(values[current-1])}</text>
        {yt.map(v=><g key={v}><path d={"M"+l+" "+y(v)+"H"+r} stroke={rule}/>
          <text x={l-9} y={y(v)+4} textAnchor="end">{axis(v)}</text></g>)}
        {[1,...ticks,n].map(i=><g key={i}>
          <path d={"M"+x(i)+" "+top+"V"+bottom} stroke={rule} strokeDasharray="3 4"/>
          {j===1&&<text x={x(i)} y={bottom+22} textAnchor="middle">{i}</text>}
        </g>)}
        <path stroke={ink} strokeDasharray="6 4" strokeWidth="1.5" d={"M"+x(run.best)+" "+top+"V"+bottom}/>
        <path d={values.map((v,i)=>(i?"L":"M")+x(i+1)+" "+y(v)).join(" ")}
          fill="none" stroke={modelInk[model]} strokeWidth="2.6" strokeLinejoin="round"/>
        <SymbolMark model={model} x={x(run.best)} y={y(values[run.best-1])} r={5.8} stroke={ink} strokeWidth="1.5"/>
        {current!==run.best && <g>
          <path d={"M"+x(current)+" "+top+"V"+bottom} stroke={muted}/>
          <circle cx={x(current)} cy={y(values[current-1])} r={4} fill={ink} stroke={surface}/>
        </g>}
      </g>;
    })}
    <text x={w/2} y={h-10} textAnchor="middle">{t("Epoch")}</text>
  </Frame>;
}
