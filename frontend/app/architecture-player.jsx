"use client";

import {useEffect,useId,useMemo,useRef,useState,useSyncExternalStore} from "react";
import {ArrowUpRight, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Pause, Play, RotateCcw} from "lucide-react";
import {useLanguage} from "./language";
import {ModelLabel} from "./study-ui";
import {SERIES} from "../lib/visuals.mjs";
import {stageTitles,descriptions,layout,shapeText,stepState,speeds,trace,scopeLabel} from "../lib/architecture-trace.mjs";

function useMedia(query,fallback){
  const media=useMemo(()=>typeof window==="undefined"?null:window.matchMedia(query),[query]);
  return useSyncExternalStore(listen=>{
    media.addEventListener("change",listen);
    return ()=>media.removeEventListener("change",listen);
  },()=>media.matches,()=>fallback);
}

function Graph({row,index,playing,move}) {
  const {t}=useLanguage();
  const compact=useMedia("(max-width:760px)",false);
  const {nodes,edges,width,height}=useMemo(()=>layout(row,compact),[row,compact]);
  const selected=row.stages[index];
  const uid=useId().replace(/[^a-z0-9]/gi,"");
  function keydown(event,i) {
    if(event.key===" "||event.key==="Enter"){event.preventDefault();move(i);return;}
    const shift=({ArrowLeft:-1,ArrowUp:-1,ArrowRight:1,ArrowDown:1})[event.key];
    if(!shift)return;
    event.preventDefault();
    const next=Math.max(0,Math.min(row.stages.length-1,i+shift));
    move(next);
    event.currentTarget.ownerSVGElement.querySelector('[data-order="'+next+'"]').focus({preventScroll:true});
  }
  return <div className="at-graph">
    <svg viewBox={"0 0 "+width+" "+height} role="group" aria-label={t("Tensor flow")} data-playing={playing}>
      <defs>
        <pattern id={uid+"dots"} patternUnits="userSpaceOnUse" width="16" height="16">
          <circle cx="1" cy="1" r=".85" fill="currentColor" opacity=".14"/>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={"url(#"+uid+"dots)"}/>
      {edges.map(({source,target,d,skip,arrow})=><g key={source+"-"+target} aria-hidden="true">
        <path className="at-link" d={d} data-skip={skip} data-active={selected.id===target}/>
        {selected.id===target&&<path className="at-flow" d={d}/>}
        {arrow&&<path className="at-arrow" data-active={selected.id===target} d="M-4 -4 L4 0 L-4 4Z"
          transform={"translate("+arrow[0]+" "+arrow[1]+") rotate("+arrow[2]+")"}/>}
      </g>)}
      {row.stages.map((s,i)=>{
        const {x,y,w,h}=nodes[s.id];
        const active=index===i;
        const small=["upsample","skip","gate"].includes(s.role);
        const name=t(stageTitles[s.role]);
        const short=s.role==="skip"?t("Skip"):s.role==="gate"?t("Gate"):s.role==="upsample"?"↑":null;
        return <g key={s.id} transform={"translate("+x+" "+y+")"} role="button"
          className="at-node" data-role={s.role} data-order={i} data-small={small}
          aria-pressed={active} tabIndex={active?0:-1} onClick={()=>move(i)} onKeyDown={e=>keydown(e,i)}
          aria-label={s.id+" · "+name+" · "+shapeText(s.output)}>
          <title>{name+" · "+shapeText(s.output)}</title>
          <rect x={-w/2} y={-h/2} width={w} height={h} rx={small?h/2:6}/>
          {compact||small?<text className="at-id" textAnchor="middle" dy=".35em">{(!compact||s.role==="upsample")&&short?short+" ":""}{s.id}</text>:
            <>
              <text className="at-id" x={-w/2+12} dy=".35em">{s.id}</text>
              <text className="at-dims" textAnchor="end" x={w/2-12} dy=".35em">{shapeText(s.output)}</text>
            </>}
        </g>;
      })}
    </svg>
  </div>;
}

function Shape({label,dims}) {
  return <div className="at-value"><dt>{label}</dt><dd>{shapeText(dims)}</dd></div>;
}

function Inspector({model,row,stage,playing,details,canvas}) {
  const {t,integer}=useLanguage();
  const s=stage;
  const extra=s.merged?["After concatenation",s.merged]:s.pooled?["After pooling",s.pooled]:
    s.projected?["Before resizing",s.projected]:null;
  const text=s.role==="skip"&&s.inputs[0].source==="I"?
    t("The final skip passes the input pixels directly to the decoder."):
    t(descriptions[s.role],{source:s.inputs[0].source});
  return <section ref={details} tabIndex={-1} className="at-inspector" aria-live={playing?"off":"polite"} aria-atomic="true">
    <div className="at-mini">
      <div><ModelLabel name={model}/><span className="at-scope">{scopeLabel(row,t)}</span></div>
      <button type="button" aria-label={t("Back to the diagram")} onClick={()=>{
        canvas.current.querySelector(".at-node[aria-pressed=true]").focus({preventScroll:true});
        canvas.current.scrollIntoView({block:"center",behavior:"instant"});
      }}><ChevronUp size={18}/></button>
    </div>
    <div className="at-stage"><b>{s.id}</b><h2>{t(stageTitles[s.role])}</h2></div>
    <p>{text}</p>
    <dl>
      {s.inputs.map(item=><Shape key={item.source} label={t("Input tensor")+" · "+item.source} dims={item.shape}/>)}
      {extra&&<Shape label={t(extra[0])} dims={extra[1]}/>}
      <Shape label={t("Output tensor")} dims={s.output}/>
      <div className="at-value"><dt>{t("Stage parameters")}</dt><dd>{integer.format(s.parameters)}</dd></div>
      {s.blockParameters!=null&&<div className="at-value"><dt>{t("Full decoder block")}</dt><dd>{integer.format(s.blockParameters)}</dd></div>}
    </dl>
    {s.blockParameters!=null&&<small>{t("Block total includes projection, fusion and the gate when present.")}</small>}
    <small className="at-units">C × H × W · {t("channels × height × width")} (px)</small>
    <div className="at-total"><span>{t("Trainable parameters")}</span><strong>{integer.format(row.trainable)}</strong></div>
  </section>;
}

function Playback({model}) {
  const row=trace.models[model];
  const {t,number,integer}=useLanguage();
  const details=useRef(null);
  const canvas=useRef(null);
  const reduced=useMedia("(prefers-reduced-motion: reduce)",true);
  const [{index,playing},set]=useState({index:0,playing:false});
  const [speed,setSpeed]=useState(1);
  const length=row.stages.length;
  const selected=row.stages[index];
  const running=playing&&!reduced;
  const move=action=>set(current=>stepState(current,action,length));
  useEffect(()=>{
    if(reduced && playing){set(current=>stepState(current,"pause",length));return;}
    if(!playing)return;
    const timer=setTimeout(()=>set(current=>stepState(current,"tick",length)),1900/speed);
    return ()=>clearTimeout(timer);
  },[speed,reduced,playing,length,index]);
  const action=t(running?"Pause":index===length-1?"Replay":"Play");
  return <div className="at-body">
    <div className="at-canvas" ref={canvas}>
      <div className="at-controls">
        <button type="button" className="at-play" disabled={reduced} onClick={()=>move(running?"pause":"play")}>
          {running?<Pause size={16}/>:index===length-1?<RotateCcw size={16}/>:<Play size={16}/>}{action}
        </button>
        <div className="at-step">
          <button type="button" aria-label={t("Previous stage")} disabled={index===0} onClick={()=>move("previous")}><ChevronLeft size={18}/></button>
          <output aria-label={t("Stage")} aria-live="off">{index+1} / {length}</output>
          <button type="button" aria-label={t("Next stage")} disabled={index===length-1} onClick={()=>move("next")}><ChevronRight size={18}/></button>
        </div>
        <div className="at-speed" role="group" aria-label={t("Playback speed")}>
          {speeds.map(v=><button type="button" key={v} disabled={reduced} aria-pressed={v===speed}
            onClick={()=>setSpeed(v)}>{number.format(v)}×</button>)}
        </div>
      </div>
      <div className="at-track"><i style={{width:100*(index+1)/length+"%"}}/></div>
      {reduced&&<div className="at-reduced">{t("Reduced motion is on. Use the arrows or select a stage.")}</div>}
      <button type="button" className="at-readout" onClick={()=>{
        move("pause");
        details.current.focus({preventScroll:true});
        details.current.scrollIntoView({block:"center",behavior:"instant"});
      }}>
        <span><b>{selected.id} · {t(stageTitles[selected.role])}</b>
          <span className="at-stats">
            <span>{t("Output tensor")} <code>{selected.output.join("×")}</code></span>
            <span>{t("Parameters")} <code>{integer.format(selected.parameters)}</code></span>
          </span>
        </span>
        <ChevronDown size={18}/>
      </button>
      <Graph {...{row,index,playing:running,move}}/>
      <div className="at-legend">
        {Object.entries(stageTitles).filter(([key])=>row.stages.some(s=>s.role===key)).map(([key,label])=>
          <span key={key}><b>{row.stages.find(s=>s.role===key).id[0]}</b> {t(key==="input"?"Input tensor":key==="output"?"Output tensor":key==="decoder"?"Decoder":key==="upsample"?"Upsampling":label)}</span>)}
      </div>
    </div>
    <Inspector model={model} row={row} stage={selected} playing={running} details={details} canvas={canvas}/>
  </div>;
}

export function ArchitecturePlayer({digest}) {
  const {t}=useLanguage();
  const [model,setModel]=useState("unet");
  const row=trace.models[model];
  return <div className="at" style={{"--series":SERIES[model]}}>
    <div className="at-top">
      <div className="at-pick" role="group" aria-label={t("Model")}>
        {Object.keys(trace.models).map(id=><button type="button" key={id} aria-pressed={id===model}
          onClick={()=>setModel(id)}><ModelLabel name={id}/></button>)}
      </div>
      <span className="at-scope">{t(digest===trace.reportSha256?"Architecture trace":"Saved architecture trace")} · {scopeLabel(row,t)}</span>
    </div>
    <Playback key={model} model={model}/>
    <div className="at-bottom">
      <span>{row.encoderWeightsUsed?
        t("The ResNet34 U-Net encoder was pretrained on ImageNet. We cannot separate the effects of architecture and pretraining."):
        t("Select a block to inspect its tensors. The arrows follow the forward pass.")}</span>
      <a href={"#code?file=ml/models/"+model+".py"}>{model}.py <ArrowUpRight size={14}/></a>
    </div>
  </div>;
}
