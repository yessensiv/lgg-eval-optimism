"use client";

import { archiveState } from "../lib/error-pixels.mjs";
import { sourceLabel, validSeed } from "../lib/overview-data.mjs";
import { lazy, Suspense, useRef, useState } from "react";
import { Maximize2, Minimize2, ChevronsLeftRight, ImageUp, ScanLine } from "lucide-react";
import { IS_PUBLICATION, PAGES_BASE } from "../lib/publication.mjs";
import { REPOSITORY } from "../lib/source-catalog.mjs";
import { archiveCases } from "../lib/archive-cases.mjs";
import { useLanguage } from "./language";
import { ModelLabel, useDashboardRecords } from "./study-ui";
import { checkpointSites } from "../lib/predictions.mjs";
import { MODELS } from "../lib/study.mjs";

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

const modes = { wipe:"Compare", original:"Original", overlay:"Overlay", mask:"Mask", reference:"Reference" };

export function SliceViewer({ sample, file, model, images, result, original, view, onView,
  opacity, onOpacity, pending, onPreviewError, onPick, viewerRef }) {
  const { t, percent } = useLanguage();
  const [split, move] = useState(30);
  const [settings,setSettings] = useState({layers:{outline:true,tp:true,fp:true,fn:true},opacity:85,second:""});
  const [expanded, expand] = useState(false);
  const [failed, setFailed] = useState("");
  const pane = useRef(null);
  const saved = sample?.models[model];
  const hasMask = Boolean(saved || result);
  if (!sample) view = result ? "mask" : "original";
  const image = sample ? archiveFile(sample.original) : original;
  const mask = saved ? archiveFile(saved.mask) : images?.mask;
  const reference = sample && archiveFile(sample.reference);
  const errors = Boolean(saved && view==="errors");
  const wipe = view==="wipe";
  const showPrediction = wipe || view==="overlay";
  const empty = saved?.empty || result?.analytics.area_px===0;
  const identity = sample?.original + model;
  const showReference = sample && (view==="reference" || view==="overlay");
  const frame = <>
    <div className="lab-tools" data-saved={Boolean(saved)} ref={viewerRef} tabIndex={-1}>
      <div role="group" aria-label={t("View")}>
        {saved ? Object.entries(modes).map(([key,label])=>
          <button type="button" key={key} aria-pressed={key===view} onClick={()=>onView(key)}>{t(label)}</button>) :
          <span>{t(result ? "Model mask" : file ? "Uploaded MRI slice" : "Slice input")}</span>}
        <button type="button" className="ea-tab" disabled={!saved} aria-pressed={errors}
          aria-describedby={!saved?"ea-upload-note":undefined} onClick={()=>{onView("errors"); if (!expanded) requestAnimationFrame(()=>viewerRef?.current?.scrollIntoView({block:"start",behavior:"instant"}));}}>{t("Error analysis")}</button>
      </div>
      {image && <button type="button" className="lab-expand" aria-label={t(expanded?"Collapse viewer":"Expand viewer")}
        onClick={()=>{if(expanded) pane.current.close();else{pane.current.showModal();expand(true);}}}>
        {expanded ? <Minimize2 size={17}/> : <Maximize2 size={17}/>}
      </button>}
    </div>
    {errors ? <Suspense fallback={<p className="ea-status" role="status">{t("Checking saved masks…")}</p>}>
      <ErrorAnalysis sample={sample} model={model} settings={settings} setSettings={setSettings}/>
    </Suspense> : <div className="lab-screen" data-model={model} data-busy={pending}>
      <div className="lab-grid" aria-hidden="true"/>
      {image && failed!==identity ? <div className="lab-film" style={{"--cut":split+"%"}}>
        <img className="lab-mri" key={image} src={view==="mask"?mask:image} draggable={false}
          alt={t(view==="mask" ? "Model mask" : sample ? "Original FLAIR" : "Uploaded MRI slice")}
          onError={()=>sample?setFailed(identity):onPreviewError()}/>
        {showPrediction && hasMask && <div className="lab-layer" style={{clipPath:wipe?"inset(0 0 0 var(--cut))":"none",opacity:opacity/100}}>
          <div className="lab-ink" key={identity} role="img" aria-label={t("Model mask")}
            style={{maskImage:"url("+mask+")"}}/>
        </div>}
        {showReference && <div className="lab-boundary" role="img" aria-label={t("Reference outline")}>
          <div className="lab-ink" style={{maskImage:"url("+reference+")"}}/>
        </div>}
        {wipe && hasMask && <>
          <span className="lab-divider" aria-hidden="true"><ChevronsLeftRight size={20}/></span>
          <input type="range" min="0" max="100" value={split} onChange={e=>move(+e.target.value)}
            aria-label={t("Move the comparison divider")} aria-valuetext={percent(split/100)}/>
        </>}
      </div> : sample ? <p role="alert">{t("Example unavailable")}</p> : file ?
        <p role="status"><ScanLine size={32}/>{t(pending?"Segmenting…":"Run segmentation to preview this file.")}</p> :
        !IS_PUBLICATION && <button type="button" className="lab-pick" onClick={onPick}><ImageUp size={38}/>{t("Choose a PNG, JPEG or TIFF slice")}</button>}
      {image && <div className="lab-hud">
        <span>{sample ? "TCGA–LGG" : file?.name}</span>
        <span>{sample ? t("Slice {number}",{number:sample.slice}) : result && result.width+" × "+result.height+" "+t("px")}</span>
      </div>}
      {empty && view!=="original" && view!=="reference" && <p className="lab-empty" role="status">{t("The model selected no pixels on this slice.")}</p>}
    </div>}
    {hasMask && !errors && <div className="lab-key">
      {view==="original" ? t("MRI without markings") : <>
        {view!=="reference" && <span><ModelLabel name={model}/> · {t(view==="mask"?"Model mask":"Model output")}</span>}
        {showReference && <span><i/>{t("Reference outline")}</span>}
        {wipe ? <span>{t("Scan on the left, prediction on the right.")}</span> : view==="overlay" && <label>
          {t("Opacity")}<input type="range" min="0" max="100" value={opacity} onChange={e=>onOpacity(+e.target.value)}/>
          {percent(opacity/100)}</label>}
      </>}
    </div>}
  </>;
  return <div className="lab-viewer" data-errors={errors} aria-busy={pending}>
    {!expanded && frame}
    <dialog className="lab-full" data-errors={errors} ref={pane} aria-label={t("Scan viewer")} onClose={()=>expand(false)}>{expanded && frame}</dialog>
  </div>;
}
