"use client";

import { useId, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ScanSearch } from "lucide-react";
import { archiveState, fromPointer, initialPoint, outcomes, size, stepPixel } from "../lib/error-pixels.mjs";
import { MODELS } from "../lib/study.mjs";
import { seedScope, sourceLabel } from "../lib/overview-data.mjs";
import { useLanguage } from "./language";
import { ChartExport } from "./chart-export";
import { ModelLabel } from "./study-ui";
import { loadExample, loupeSide, paintLoupe, paintMap } from "./error-raster.mjs";

export default function ErrorAnalysis({sample, model, settings, setSettings}) {
  const { t } = useLanguage();
  const [loaded,setLoaded] = useState(null);
  useEffect(()=>{
    const abort = new AbortController();
    loadExample(sample,abort.signal).then(images=>{
      if (!abort.signal.aborted) setLoaded({sample,images});
    }).catch(e=>{
      if (!abort.signal.aborted) setLoaded({sample,error:e.message});
    });
    return ()=>abort.abort();
  },[sample]);
  if (loaded?.sample!==sample) return <p className="ea-status" role="status">{t("Checking saved masks…")}</p>;
  if (loaded.error || !loaded.images.maps[model]) return <p className="ea-status" role="alert">
    {t("Mask verification failed. Error counts are hidden.")} <code>{loaded.error}</code></p>;
  return <Inspector key={sample.original} {...{sample,model,settings,setSettings,images:loaded.images}}/>;
}

function ErrorMap({plane,point,model,onPoint}) {
  const ref = useRef(null);
  const {t} = useLanguage();
  useEffect(()=>{
    const ctx=ref.current.getContext("2d");
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(plane,0,0);
  },[plane]);
  function inspect(event) {
    onPoint(fromPointer(event.clientX,event.clientY,event.currentTarget.getBoundingClientRect()),model);
  }
  return <div className="ea-film">
    <canvas ref={ref} width={plane.width} height={plane.height} tabIndex={0} role="application"
      aria-label={MODELS[model]+" · "+t("Move the magnifier with the arrow keys.")}
      aria-keyshortcuts="ArrowDown ArrowUp ArrowLeft ArrowRight"
      onPointerDown={inspect} onPointerMove={inspect} onFocus={()=>onPoint(point,model)}
      onKeyDown={event=>{
        const next=stepPixel(point,event.key,event.shiftKey?10:1);
        if (next) {event.preventDefault();onPoint(next,model);}
      }}/>
    <i aria-hidden="true" style={{left:(point.x+.5)/size*100+"%",top:(point.y+.5)/size*100+"%"}}/>
  </div>;
}

function Magnifier({plane,map,point}) {
  const {t}=useLanguage();
  const ref=useRef(null);
  useEffect(()=>{paintLoupe(ref.current,plane,point);},[plane,point]);
  const region=outcomes[map.pixels[point.y*size+point.x]-1];
  return <div className="ea-zoom">
    <canvas width={loupeSide} height={loupeSide} ref={ref} aria-hidden="true"/>
    <div>
      <h3><ScanSearch size={16}/>{t("Magnifier")}</h3>
      <ModelLabel name={map.model}/>
      <output aria-live="polite" aria-atomic="true">
        <span>x {point.x} · y {point.y} {t("px")}</span>
        <b>{region ? region.key.toUpperCase()+" · "+t(region.short) : t("Unmarked pixel")}</b>
      </output>
    </div>
  </div>;
}

export function PixelBars({map,peak}) {
  const {t,integer}=useLanguage();
  return <figure className="ea-bars" aria-label={MODELS[map.model]+" · "+t("Pixel counts")}>
    <figcaption><ModelLabel name={map.model}/><span>{t("px")}</span></figcaption>
    {outcomes.map(({key,label,short})=><div key={key} title={t(label)} data-outcome={key}>
      <span><i className="ea-hatch"/><b>{key.toUpperCase()}</b> {t(short)}</span>
      <strong>{integer.format(map.counts[key])}</strong>
      <div aria-hidden="true"><i className="ea-hatch" style={{width:(peak ? 100*map.counts[key]/peak : 0)+"%"}}/></div>
    </div>)}
  </figure>;
}

function Inspector({images,sample,model,settings,setSettings}) {
  const { t, percent }=useLanguage();
  const {layers,opacity,second}=settings;
  const [cursor,setCursor]=useState(()=>({point:initialPoint(images.maps[model].pixels),model}));
  const {point}=cursor;
  const others=Object.keys(images.maps).filter(m=>m!==model);
  const comparison=others.includes(second) ? second : "";
  const selected=comparison ? [model,comparison] : [model];
  const active=selected.includes(cursor.model) ? cursor.model : model;
  const planes=useMemo(()=>{
    const result={[model]:paintMap(images,images.maps[model],layers,opacity)};
    if (comparison) result[comparison]=paintMap(images,images.maps[comparison],layers,opacity);
    return result;
  },[images,model,comparison,layers,opacity]);
  const peak=Math.max(...selected.flatMap(m=>Object.values(images.maps[m].counts)));
  const scope=sourceLabel(archiveState,t)+" · "+seedScope([sample.seed],t);
  return <div className="ea" data-compare={Boolean(comparison)}>
    <div className="ea-context">
      <div><strong>{sample.patient} · {t("Slice {number}",{number:sample.slice})}</strong>
        <small>{scope} · {sample.protocol} · {t("Fold {fold}",sample)}</small></div>
      {others.length>0 && <label>{t("Compare with")}
        <span><select value={comparison} onChange={e=>{setSettings({...settings,second:e.target.value});setCursor({point,model});}}>
          <option value="">{t("One model")}</option>
          {others.map(name=><option key={name} value={name}>{MODELS[name]}</option>)}
        </select><ChevronDown size={15}/></span>
      </label>}
    </div>
    <div className="ea-controls">
      <div role="group" aria-label={t("Visible layers")}>
        {[{key:"outline",label:"Reference outline"},...outcomes].map(({key,label})=>
          <button key={key} type="button" data-outcome={key} title={t(label)}
            aria-label={key==="outline"?t(label):key.toUpperCase()+" · "+t(label)}
            aria-pressed={layers[key]} onClick={()=>setSettings(prev=>({...prev,layers:{...prev.layers,[key]:!prev.layers[key]}}))}>
            <i className="ea-hatch"/>{key==="outline" ? t("Reference") : key.toUpperCase()}
          </button>)}
      </div>
      <label>{t("Opacity")}<input type="range" min="0" max="100" value={opacity}
        aria-label={t("Opacity")} aria-valuetext={percent(opacity/100)} onChange={e=>setSettings({...settings,opacity:+e.target.value})}/>
        <span>{percent(opacity/100)}</span></label>
    </div>
    <div className="ea-body">
      <div className="ea-maps">
        {selected.map(name=><div key={name} className="ea-map">
          <div><ModelLabel name={name}/><small>{size} × {size} {t("px")}</small></div>
          <ErrorMap plane={planes[name]} point={point} model={name} onPoint={(pos,m)=>setCursor({point:pos,model:m})}/>
        </div>)}
      </div>
      <Magnifier plane={planes[active]} map={images.maps[active]} point={point}/>
      <div className="ea-totals">
        {selected.map(name=><PixelBars key={name} map={images.maps[name]} peak={peak}/>)}
        <PixelDownload {...{sample,images,selected,peak,scope}}/>
        <p>{t("Counts cover the full slice, including hidden layers.")}<small>{scope}</small></p>
      </div>
    </div>
  </div>;
}

function PixelDownload({sample,images,selected,peak,scope}) {
  const {t,integer}=useLanguage();
  const uid=useId().replace(/[^a-z0-9]/gi,"");
  const caption=[scope,sample.protocol,t("Fold {fold}",sample),sample.patient,"TSS "+sample.site,t("Slice {number}",{number:sample.slice})].join(" · ");
  return <ChartExport name={"pixels-"+sample.patient+"-"+sample.slice} title={t("Pixel counts")} scope={caption}
    notes={[t("Example selection is not random."),t("Counts cover the full slice, including hidden layers.")]}>
    <svg viewBox={"0 0 820 "+selected.length*190} fill="var(--ink)" fontSize="16">
      <defs>{outcomes.map(({key,color},i)=><pattern key={key} id={uid+key} width="8" height="8" patternUnits="userSpaceOnUse"
        patternTransform={"rotate("+[-45,45,0][i]+")"}>
        <rect width="8" height="8" fill={color}/><path d="M1 0V8" stroke="black" strokeWidth="2" opacity=".75"/>
      </pattern>)}</defs>
      {selected.map((name,j)=><g key={name} transform={"translate(0 "+j*190+")"}>
        <text x="8" y="28" fontWeight="bold">{MODELS[name]}</text>
        {outcomes.map(({key,short},i)=>{
          const count=images.maps[name].counts[key], y=60+i*44;
          return <g key={key}><text x="8" y={y+7}>{key.toUpperCase()+"  ·  "+t(short)}</text>
            <rect x="320" y={y-9} width={415} height="19" fill="var(--raised)"/>
            <rect x="320" y={y-9} width={peak ? 415*count/peak : 0} height="19" fill={"url(#"+uid+key+")"}/>
            <text x="810" y={y+7} textAnchor="end">{integer.format(count)}</text></g>;
        })}
      </g>)}
    </svg>
  </ChartExport>;
}
