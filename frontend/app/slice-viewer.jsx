"use client";

import { archiveState } from "../lib/error-pixels.mjs";
import { sourceLabel, validSeed, seedScope } from "../lib/overview-data.mjs";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useReducer } from "react";
import { Maximize2, Minimize2, ImageUp, ScanLine, FileText, Minus, Plus, Download, Layers3, Ruler, RotateCcw, SlidersHorizontal } from "lucide-react";
import { IS_PUBLICATION, PAGES_BASE } from "../lib/publication.mjs";
import { REPOSITORY } from "../lib/source-catalog.mjs";
import { archiveCases } from "../lib/archive-cases.mjs";
import { useLanguage } from "./language";
import { ModelLabel, useDashboardRecords } from "./study-ui";
import { checkpointSites } from "../lib/predictions.mjs";
import { MODELS } from "../lib/study.mjs";

import { Viewport } from "./viewport";
import { adjustScan, extractBinaryMask, loadImageElement, loadExample, paintSlice, paintUploadedSlice, squareRasterFromImage } from "./error-raster.mjs";
import { modelInk } from "./chart-export";
import { size } from "../lib/error-pixels.mjs";
import { camera, composePng, describe, disclaimer, homeView, measureLabel, neutral, screenState, selectionNote, toggleView, viewsFor } from "../lib/workstation.mjs";

const ErrorAnalysis = lazy(()=>import("./error-analysis"));

function archiveFile(name) {
  return PAGES_BASE + "/atlas/" + name;
}

export function Examples({ sample, onSample, model, onModel, served }) {
  const { t, score } = useLanguage();
  const fold = useDashboardRecords()?.folds?.[model];
  const sites = checkpointSites(served, fold, model);
  const trained = sites.training === "not recorded" ? null : fold.train_sites.includes(sample.site);
  return <div className="lab-examples">
    <div className="lab-step"><span>01</span><h2>{t("Choose a slice")}</h2></div>
    <div className="lab-thumbs" role="group" aria-label={t("Examples use one patient per thumbnail.")}>
      {archiveCases.map((item,i)=><button key={item.original} type="button" aria-label={t("Patient example {n}",{n:i+1})}
        aria-pressed={item===sample} onClick={()=>onSample(item)}>
        <img src={archiveFile(item.original)} alt=""/><small>{String(i+1).padStart(2,"0")}</small>
      </button>)}
    </div>
    <div className="lab-step"><span>02</span><h2>{t("Compare models")}</h2><b>{t("slice-level Dice")}</b></div>
    <div className="lab-models">
      {Object.entries(sample.models).map(([name,record])=>
        <button key={name} type="button" data-model={name} aria-pressed={model===name} onClick={()=>onModel(name)}>
          <ModelLabel name={name}/><strong>{score(record.dice)}</strong>
          <i aria-hidden="true"><i style={{transform:"scaleX("+record.dice+")"}}/></i>
        </button>)}
    </div>
    <div className="lab-sample-context" aria-live="polite">
      <p>{t("Saved examples")} · {sourceLabel(archiveState,t)} · {t("Protocol")} {sample.protocol} · {validSeed(sample.seed) ? t("seed {seed} · fold {fold}", sample) : t("Fold {fold}", sample)}</p>
      <p><code>{sample.patient}</code> · {t("Slice {number}",{number:sample.slice})}</p>
      <p>{t("Tissue source site (TSS) {site} was held out for this fold.", sample)}</p>
      <p><b>{t("Example selection is not random.")}</b> {t("In each fold, the first test slice with a nonempty reference mask and the first with an empty reference mask are saved in test-loader order.")} {t("This gallery shows the slices with nonempty references.")}</p>
      <p className="lab-training" data-seen={trained}>
        {MODELS[model]} · {t("Checkpoint for uploads")}<br/>
        {trained === null ? t("Training sites: not recorded") : trained
          ? t("TSS {site} was in this checkpoint’s training data.", sample)
          : t("training TSS codes: {sites}", { sites: sites.training })}
      </p>
    </div>
    <p>{t("Dice measures overlap with the reference. 1 means a perfect match, 0 means no overlap.")}</p>
    <details><summary>{t("Where did these examples come from?")}</summary>
      <p>{t("Saved predictions from the TCGA–LGG test set. Each thumbnail shows a different patient. These examples stay the same when you change reports.")}</p>
      <p><code>{sample.preset}</code></p>
      <p><a href="https://www.kaggle.com/datasets/mateuszbuda/lgg-mri-segmentation">Buda, Saha &amp; Mazurowski</a> · <a href="https://doi.org/10.7937/K9/TCIA.2016.L4LTD3TK">TCIA / TCGA</a> · <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" rel="license">CC BY-NC-SA 4.0</a></p>
    </details>
  </div>;
}

export function UploadAvailability({health,retry}) {
  const { t, diagnostic } = useLanguage();
  if (IS_PUBLICATION) return <p>{t("Viewing saved examples only. Open the local app to process your own file.")} <a href={REPOSITORY+"#dashboard"}>{t("Local setup instructions")}</a></p>;
  if (health.loading) return <p role="status">{t("Checking models…")}</p>;
  if (!health.error) return null;
  return <div className="lab-offline" role="status">
    <p>{t("The model server is offline. Restart Start-LGG.cmd and open the new tab, or explore saved examples.")}</p>
    <button type="button" title={diagnostic(health.error)} onClick={retry}>{t("Check connection")} ↻</button>
  </div>;
}

const modes={wipe:"Curtain",original:"Original",overlay:"Overlay",mask:"Mask",reference:"Reference",grid:"Side by side"};
const uploadModes={wipe:"Curtain",original:"Original",overlay:"Overlay",mask:"Mask"};
const allViews=["original","unet","attention_unet","resnet_unet"];

export function uploadViews(hasOriginal, hasMask) {
  if (!hasMask) return [];
  return hasOriginal ? ["wipe", "original", "overlay", "mask"] : ["mask"];
}

export function effectiveUploadView(requested, hasOriginal, hasMask) {
  if (!hasMask) return "original";
  const allowed = uploadViews(hasOriginal, true);
  return allowed.includes(requested) ? requested : (hasOriginal ? "overlay" : "mask");
}

export function useThemeLight() {
  const [light,setLight]=useState(()=>typeof document!=="undefined" && document.documentElement.dataset.theme==="light");
  useEffect(()=>{
    const observer=new MutationObserver(()=>setLight(document.documentElement.dataset.theme==="light"));
    observer.observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
    return ()=>observer.disconnect();
  },[]);
  return light;
}

export function resolveModelColor(model) {
  if (typeof document==="undefined" || !modelInk[model]) return "";
  return getComputedStyle(document.documentElement).getPropertyValue(modelInk[model].slice(4,-1)).trim();
}

function useExam(sample,levels) {
  const [loaded,set]=useState(null);
  useEffect(()=>{
    if(!sample) return;
    const controller=new AbortController();
    loadExample(sample,controller.signal).then(data=>{
      if(!controller.signal.aborted)set({sample,data});
    }).catch(e=>{
      if(!controller.signal.aborted)set({sample,error:e.message});
    });
    return ()=>controller.abort();
  },[sample]);
  const data=loaded?.sample===sample && loaded?.data;
  const images=useMemo(()=>data && {...data,scan:adjustScan(data.scan,levels)},[data,levels]);
  return {images,error:loaded?.sample===sample && loaded?.error};
}

function useScreen() {
  const [mode,dispatch]=useReducer(screenState,"inline");
  const root=useRef(null),dialog=useRef(null),trigger=useRef(null);
  useEffect(()=>{
    const change=()=>dispatch(document.fullscreenElement===root.current?"enter":"exit");
    document.addEventListener("fullscreenchange",change);
    return ()=>document.removeEventListener("fullscreenchange",change);
  },[]);
  const exit=()=>{
    if(dialog.current?.open) dialog.current.close();
    if(document.fullscreenElement===root.current) document.exitFullscreen().catch(()=>dispatch("exit"));
    else dispatch("exit");
    trigger.current?.focus({preventScroll:true});
  };
  useEffect(()=>{
    if(mode==="inline")return;
    const onKey=e=>{if(e.key==="Escape"){e.preventDefault();exit();}};
    document.addEventListener("keydown",onKey);
    return ()=>document.removeEventListener("keydown",onKey);
  },[mode]);
  async function enter() {
    if(document.fullscreenEnabled && root.current.requestFullscreen) {
      try {await root.current.requestFullscreen();return;} catch { /* Embedded windows can deny fullscreen. */ }
    }
    if(dialog.current){dialog.current.showModal();dispatch("fallback");}
  }
  return {root,dialog,trigger,exit,enter,mode,close:()=>dispatch("exit")};
}

function useStation(){
  const [view,setView]=useState(homeView);
  const [ruler,setRuler]=useState(false);
  const [pair,setPair]=useState([]);
  const goal=useRef(1),raf=useRef(null);
  useEffect(()=>()=>cancelAnimationFrame(raf.current),[]);
  const pan=next=>{
    cancelAnimationFrame(raf.current);goal.current=next.zoom;setView(next);
  };
  function zoom(factor) {
    cancelAnimationFrame(raf.current);
    goal.current=Math.min(16,Math.max(1,goal.current*factor));
    const start=performance.now();
    const update=f=>setView(camera(view.zoom+(goal.current-view.zoom)*f,view.x,view.y));
    if(window.matchMedia("(prefers-reduced-motion: reduce)").matches){update(1);return;}
    function tick(time) {
      const t=Math.min(1,Math.max(0,(time-start)/160));
      update(1-(1-t)**3);
      if(t<1)raf.current=requestAnimationFrame(tick);
    }
    raf.current=requestAnimationFrame(tick);
  }
  return {view,pan,zoom,ruler,setRuler,pair,setPair};
}

function Planes({images,ids,view,station,split,move,layers,opacity}) {
  const {t}=useLanguage();
  const light=useThemeLight();
  const planes=useMemo(()=> {
    return Object.fromEntries(ids.map(id=>{
      const type=id==="original"?"original":view;
      const color=id==="original"?"":resolveModelColor(id);
      return [id,paintSlice(images,id,type,layers,opacity,color)];
    }));
  },[images,ids,view,layers,opacity,light]);
  return <div className="ws-planes" data-count={ids.length}>
    {ids.map(id=>{
      const title=id==="original"||view==="original"?t("Original"):view==="reference"?t("Reference"):MODELS[id];
      return <div className="ws-plane" key={id}>
        {view==="grid" && <div className="ws-label">{id==="original"?title:<ModelLabel name={id}/>}</div>}
        <Viewport key={view+id} station={station} plane={planes[id]} base={images.scan}
          label={title+(view==="grid"?"":" · "+t(modes[view]))} split={view==="wipe"?split:undefined} onSplit={move}
          animate={id!=="original" && !["original","mask"].includes(view)}/>
      </div>;
    })}
  </div>;
}

export function useUploadedRasters(originalSrc, maskSrc, onPreviewError) {
  const [scanState,setScanState]=useState(null);
  const [maskState,setMaskState]=useState(null);
  const onErrorRef=useRef(onPreviewError);
  onErrorRef.current=onPreviewError;

  useEffect(()=>{
    if(!originalSrc){setScanState(null);return;}
    let cancelled=false;
    loadImageElement(originalSrc).then(img=>{
      if(!cancelled)setScanState({src:originalSrc,...squareRasterFromImage(img)});
    }).catch(()=>{
      if(!cancelled){
        setScanState(null);
        onErrorRef.current?.();
      }
    });
    return ()=>{cancelled=true;};
  },[originalSrc]);

  useEffect(()=>{
    if(!maskSrc){setMaskState(null);return;}
    let cancelled=false;
    loadImageElement(maskSrc).then(img=>{
      if(cancelled)return;
      const raster=squareRasterFromImage(img);
      setMaskState({src:maskSrc,binary:extractBinaryMask(raster.canvas),dim:raster.dim});
    }).catch(()=>{
      if(!cancelled)setMaskState(null);
    });
    return ()=>{cancelled=true;};
  },[maskSrc]);

  return {scanState,maskState};
}

function UploadedFrame({
  originalSrc,
  maskSrc,
  view,
  opacity=85,
  predictionVisible=true,
  model,
  station,
  levels,
  split,
  onSplit,
  onPreviewError,
  onStatus,
}) {
  const {t}=useLanguage();
  const light=useThemeLight();
  const {scanState,maskState}=useUploadedRasters(originalSrc,maskSrc,onPreviewError);

  const hasScan=Boolean(scanState?.canvas && originalSrc);
  const hasMask=Boolean(maskState?.binary && maskSrc && maskState.src===maskSrc);
  const ready=view==="mask" ? hasMask : view==="original" ? hasScan : Boolean(hasScan && hasMask);

  useEffect(()=>{
    onStatus?.({ready,native:Boolean(scanState?.native)});
  },[ready,scanState?.native,onStatus]);

  const baseCanvas=useMemo(()=>(scanState?.canvas?adjustScan(scanState.canvas,levels):null),[scanState,levels]);
  const plane=useMemo(()=>{
    if(!ready)return null;
    return paintUploadedSlice({
      scanCanvas:scanState?.canvas||null,
      maskData:maskState,
      view,
      showPrediction:predictionVisible,
      opacity,
      color:resolveModelColor(model)||"#38BDF8",
      levels,
      baseCanvas,
    });
  },[ready,scanState,maskState,view,predictionVisible,opacity,model,levels,baseCanvas,light]);

  const label=view==="mask"
    ? MODELS[model]+" · "+t("Model mask")
    : view==="overlay"
      ? MODELS[model]+" · "+t("Overlay")
      : view==="wipe"
        ? MODELS[model]+" · "+t("Curtain")
        : t("Uploaded MRI slice");
  const dim=scanState?.dim||maskState?.dim||size;

  return <div className="ws-planes" data-count="1">
    <div className="ws-plane">
      {plane ? <Viewport key={view+":"+model} plane={plane} base={view==="wipe"||view==="overlay"?baseCanvas:undefined}
        station={station} label={label} split={view==="wipe"?split:undefined} onSplit={onSplit}
        animate={Boolean(predictionVisible && baseCanvas && ["overlay","wipe"].includes(view) && dim<=512)}/> :
        view==="mask" && maskSrc ?
          <img src={maskSrc} alt={t("Binary mask from {model}",{model:MODELS[model]})}/> :
        (view==="overlay" || view==="wipe") && originalSrc && maskSrc ?
          <div className="ws-stack" data-view={view} data-model={model}>
            <img src={originalSrc} alt={t("Uploaded MRI slice")} onError={onPreviewError}/>
            {predictionVisible && <div className="ws-stack-mask" role="img"
              aria-label={t("Segmentation contour from {model}",{model:MODELS[model]})}
              style={{opacity:opacity/100,WebkitMaskImage:`url(${maskSrc})`,maskImage:`url(${maskSrc})`}}/>}
          </div> :
        originalSrc ?
          <img src={originalSrc} alt={t("Uploaded MRI slice")} onError={onPreviewError}/> :
        maskSrc ?
          <img src={maskSrc} alt={t("Binary mask from {model}",{model:MODELS[model]})}/> : null}
    </div>
  </div>;
}

function Explanation({sample,images,ids}) {
  const lang=useLanguage();
  return <section className="ws-explanation" id="ws-explanation" aria-live="polite">
    {ids.map((id,i)=>{
      const [source,site,dice,counts]=describe(sample,id,images.maps[id].counts,lang);
      return <article key={id}>
        {i===0 && <><strong>{source}</strong><p>{site}</p></>}
        <h3><ModelLabel name={id}/></h3><p>{dice}</p><p>{counts}</p>
      </article>;
    })}
    {describe(sample,ids[0],images.maps[ids[0]].counts,lang).slice(4).map(p=><p key={p}>{p}</p>)}
  </section>;
}
export function SliceViewer({sample,file,model,images:uploaded,result,original,view,onView,opacity=85,onOpacity,
  pending,onPreviewError,onPick,viewerRef}) {
  const {t,percent,language}=useLanguage();
  const [split,move]=useState(30);
  const [levels,setLevels]=useState(neutral);
  const [adjust,setAdjust]=useState(false);
  const [explain,setExplain]=useState(false);
  const [grid,setGrid]=useState(allViews);
  const [layers,setLayers]=useState({outline:true,prediction:true});
  const [settings,setSettings]=useState({layers:{outline:true,tp:true,fp:true,fn:true},opacity:85,second:""});
  const [uploadStatus,setUploadStatus]=useState({ready:false,native:false});
  const [exportError,setExportError]=useState(false);
  const station=useStation();
  const {view:cameraView,zoom,pan,ruler,setRuler,pair,setPair}=station;
  const screen=useScreen(),expanded=screen.mode!=="inline";
  const {images,error}=useExam(sample,levels);
  const saved=sample?.models[model];
  const hasOriginal=Boolean(original);
  const hasMask=Boolean(result && uploaded?.mask);
  const uploadModeList=!sample ? uploadViews(hasOriginal,hasMask) : [];
  if(!sample) view=effectiveUploadView(view,hasOriginal,hasMask);
  const hasUploadContent=!sample && Boolean((view==="mask" && uploaded?.mask) || original || uploaded?.mask);
  const uploadResetKey=file ? `${file.name}:${file.size ?? ""}:${file.lastModified ?? ""}` : (original || "");
  const errors=view==="errors" && Boolean(saved);
  const multi=view==="grid";
  const ids=useMemo(()=>sample?viewsFor(sample,multi?grid:[model]):[],[sample,multi,grid,model]);
  const active=errors?[model,...(settings.second && settings.second!==model && images?.maps[settings.second]?[settings.second]:[])]:
    multi?ids.filter(x=>x!=="original"):[model];
  useEffect(()=>{if(!sample){setPair([]);setRuler(false);pan(homeView);setLevels(neutral);}},[sample,uploadResetKey]);
  const ready=sample ? Boolean(images&&ids.length) : Boolean(hasUploadContent && uploadStatus.ready);
  const canMeasure=sample || uploadStatus.native;
  const showLevels=view!=="mask";
  const scope=sample?[sourceLabel(archiveState,t),seedScope([sample.seed],t),sample.protocol,t("Fold {fold}",sample),
    sample.patient,t("Slice {number}",{number:sample.slice}),"TSS "+sample.site].join(" · "):
    [t("Your scan"),t("Outside the study report"),result?.dataset==="synthetic"?t("Synthetic"):null,
      validSeed(result?.seed)?"seed "+result.seed:null].filter(Boolean).join(" · ");
  const hasLayers=(saved && ["wipe","overlay","grid"].includes(view)) || (!sample && hasMask && hasOriginal && ["wipe","overlay"].includes(view));
  const emptyPrediction=saved?.empty || (result && result.analytics?.area_px===0);
  const distance=measureLabel(pair,language);
  const title=t("Scan viewer");
  async function save(){
    setExportError(false);
    try {
      const root=screen.root.current;
      const frames=Array.from(root.querySelectorAll("canvas[data-frame]"));
      if(frames.some(f=>f.dataset.animating==="true")) {
        // A download always uses the fully drawn contours.
        while(frames.some(f=>f.isConnected && f.dataset.animating==="true"))
          await new Promise(resolve=>requestAnimationFrame(resolve));
        if(!frames.every(f=>f.isConnected))return;
      }
      const canvas=composePng(document.createElement("canvas"),frames,scope+(distance?" · "+distance:""),t(disclaimer),sample?selectionNote(t):"");
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
      if(!blob)throw Error("PNG");
      const link=document.createElement("a");
      link.download="lgg-"+view+".png";link.href=URL.createObjectURL(blob);
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }catch{setExportError(true);}
  }
  function switchTo(mode) {
    onView?.(mode);
    setExplain(false);
    if(!expanded && typeof window!=="undefined" && window.matchMedia?.("(max-width:855px)")?.matches)
      viewerRef?.current?.scrollIntoView({block:"start",behavior:"instant"});
  }
  const controls=<div className="ws-tools">
    <div className="ws-group">
      <button type="button" title={t("Zoom out")} aria-label={t("Zoom out")} onClick={()=>zoom(.5)} disabled={cameraView.zoom===1}><Minus size={16}/></button>
      <output>{percent(cameraView.zoom)}</output>
      <button type="button" title={t("Zoom in")} aria-label={t("Zoom in")} onClick={()=>zoom(2)} disabled={cameraView.zoom===16}><Plus size={16}/></button>
      <button type="button" title={t("Reset view")} aria-label={t("Reset view")} onClick={()=>pan(homeView)}><RotateCcw size={15}/></button>
    </div>
    {canMeasure && <button type="button" className="ws-rule" aria-pressed={ruler} onClick={()=>setRuler(!ruler)}><Ruler size={16}/>{t("Ruler")}</button>}
    {showLevels && <button type="button" aria-expanded={adjust} onClick={()=>setAdjust(!adjust)}><SlidersHorizontal size={16}/>{t("Window / level")}</button>}
    {sample && active.length>0 && <button type="button" className="ws-explain" aria-expanded={explain}
      onClick={()=>setExplain(!explain)}><FileText size={16}/>{t("Explain result")}</button>}
    <button type="button" className="ws-save" aria-label={t("Download viewport PNG")} title={t("Download viewport PNG")} onClick={save}><Download size={16}/>PNG</button>
  </div>;
  const frame=<>
    <header className="ws-header">
      {expanded && <div className="ws-warning">{t(disclaimer)}</div>}
      <div className="lab-tools" data-saved={Boolean(saved)} data-modes={Boolean(saved || uploadModeList.length)} ref={viewerRef} tabIndex={-1}>
        <div role="group" aria-label={t("View")}>
          {saved ? Object.entries(modes).map(([key,label])=>
            <button type="button" key={key} data-mode={key} aria-pressed={key===view} onClick={()=>switchTo(key)}>{t(label)}</button>) :
            uploadModeList.length ? uploadModeList.map(key=>
              <button type="button" key={key} data-mode={key} aria-pressed={key===view} onClick={()=>switchTo(key)}>{t(uploadModes[key])}</button>) :
            <span>{t(hasMask?"Model mask":file?"Uploaded MRI slice":"Slice input")}</span>}
          <button type="button" className="ea-tab" disabled={!saved} aria-pressed={errors}
            aria-describedby={!saved?"ea-upload-note":undefined} onClick={()=>switchTo("errors")}>{t("Error analysis")}</button>
        </div>
        {(sample||hasUploadContent) && <button type="button" ref={screen.trigger} className="lab-expand"
          aria-label={t(expanded?"Exit fullscreen":"Expand viewer")} title={t(expanded?"Exit fullscreen":"Expand viewer")}
          onClick={expanded?screen.exit:screen.enter}>
          {expanded?<><Minimize2 size={16}/>{t("Exit")}</>:<Maximize2 size={18}/>}
        </button>}
      </div>
    </header>
    {ready && <>
      {controls}
      {exportError && <p role="alert">{t("Could not save the viewport.")}</p>}
      {adjust && showLevels && <div className="ws-levels">
        <label>{t("Window · contrast")}<input type="range" min="1" max="510" value={levels.width} onChange={e=>setLevels({...levels,width:+e.target.value})}/><output>{levels.width}</output></label>
        <label>{t("Level · brightness")}<input type="range" min="0" max="255" step=".5" value={levels.level} onChange={e=>setLevels({...levels,level:+e.target.value})}/><output>{levels.level}</output></label>
        <button type="button" onClick={()=>setLevels(neutral)}>{t("Reset levels")}</button>
      </div>}
      {canMeasure && (ruler||pair.length>0) && <div className="ws-measure">
        <span>{t("Mark two pixels or drag between them.")}</span>
        <output aria-live="polite">{distance|| (pair.length===1?"("+pair[0].x+", "+pair[0].y+") px":"— px")}</output>
        <button type="button" onClick={()=>setPair([])} disabled={!pair.length}>{t("Clear ruler")}</button>
      </div>}
      {multi && <div className="ws-grid-options" role="group" aria-label={t("Visible views")}>
        {allViews.map(id=><button key={id} type="button" aria-pressed={ids.includes(id)} disabled={ids.length===1&&ids[0]===id}
          onClick={()=>setGrid(toggleView(grid,id))}>{id==="original"?t("Original"):<ModelLabel name={id}/>}</button>)}
      </div>}
      {sample && explain && active.length>0 && <Explanation sample={sample} images={images} ids={active}/>}
    </>}
    {!errors && (hasUploadContent||sample) && <div className="ws-source"><span>{scope}</span>
      {(saved || hasMask) && !multi && <ModelLabel name={model}/>}
    </div>}
    {sample && (error||!ids.length) ? <p className="ea-status" role="alert">{t("Mask verification failed. Error counts are hidden.")} <code>{error}</code></p> :
      errors && ready ? <Suspense fallback={<p className="ea-status" role="status">{t("Checking saved masks…")}</p>}>
        <ErrorAnalysis sample={sample} images={images} model={model} station={station} settings={settings} setSettings={setSettings}/>
      </Suspense> :
      <div className="lab-screen" data-model={model} data-busy={Boolean(pending)}>
        {sample ? ready ? <Planes {...{images,model,ids,view,station,split,move,layers,opacity}}/> :
          <p role="status">{t("Checking saved masks…")}</p> : hasUploadContent ?
          <UploadedFrame key={uploadResetKey||"upload"} originalSrc={original} maskSrc={uploaded?.mask}
            view={view} opacity={opacity} predictionVisible={layers.prediction}
            model={model} station={station} levels={levels} split={split} onSplit={move}
            onPreviewError={onPreviewError} onStatus={setUploadStatus}/> :
          file?<p role="status"><ScanLine size={32}/>{t(pending?"Segmenting…":"Run segmentation to preview this file.")}</p> :
          !IS_PUBLICATION && <button type="button" className="lab-pick" onClick={onPick}><ImageUp size={38}/>{t("Choose a PNG, JPEG or TIFF slice")}</button>}
        {pending && <span className="ws-pending" role="status">{t("Segmenting…")}</span>}
      </div>}
    {hasLayers && <div className="ws-layers">
      <button type="button" data-mask={saved?.mask ?? uploaded?.mask} aria-pressed={layers.prediction} onClick={()=>setLayers({...layers,prediction:!layers.prediction})}>
        <Layers3 size={15}/>{t("Predicted mask")}</button>
      {saved && <button type="button" aria-pressed={layers.outline} onClick={()=>setLayers({...layers,outline:!layers.outline})}>
        <i className="ws-outline"/>{t("Reference outline")}</button>}
      <label>{t("Opacity")}<input type="range" min="0" max="100" value={opacity} onChange={e=>onOpacity?.(+e.target.value)}/>{percent(opacity/100)}</label>
    </div>}
    {expanded && sample && !explain && <p className="ws-message">{selectionNote(t)}</p>}
    {view==="wipe" && !ready && <p className="sr-only">{t("Move the comparison divider")}</p>}
    {emptyPrediction && ready && !["original","reference","grid","errors"].includes(view) && <p className="ws-message" role="status">{t("The model selected no pixels on this slice.")}</p>}
  </>;
  return <div className="lab-viewer ws" data-errors={errors} data-expanded={expanded} ref={screen.root} aria-busy={Boolean(pending)}>
    {screen.mode!=="dialog" && frame}
    <dialog className="lab-full" data-errors={errors} ref={screen.dialog} aria-label={title} onClose={screen.close}>{screen.mode==="dialog"&&frame}</dialog>
  </div>;
}
