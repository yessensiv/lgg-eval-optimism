"use client";

import { useEffect, useRef, useState } from "react";
import { Columns3, Image as ImageIcon, Layers3, ScanLine } from "lucide-react";
import { MODEL_NAMES, validateFile } from "../lib/api.mjs";
import { checkpointSites, runSliceModels, uploadWarnings, weightLabel } from "../lib/predictions.mjs";
import { MODELS as LABELS } from "../lib/study.mjs";
import Icon from "./ui-icon";
import { useLanguage } from "./language";
import { ModelLabel, useDashboardRecords } from "./study-ui";

const VIEWS = { compare:"All views", original:"Original", mask:"Mask", overlay:"Overlay" };
const FRAME_ICONS = { original:ImageIcon, mask:ScanLine, overlay:Layers3 };

export function ScanFrames({ view, images, original, opacity, file, model, pending, onFocusView, onPreviewError }) {
  const { t } = useLanguage();
  const views = view === "compare" ? ["original","mask","overlay"] : [view];
  return <div className="scan-frames" data-count={views.length} aria-busy={pending}>
    {views.map((key)=>{
      const Glyph = FRAME_ICONS[key];
      const src = key === "original" ? original : images?.[key];
      return <figure className="scan-frame" key={key}>
        <figcaption><Glyph size={14}/>{t(VIEWS[key])}</figcaption>
        {src ? <button type="button" className="scan-image" aria-label={view === "compare" ? t("Focus {view}",{view:t(VIEWS[key])}) : t("All views")}
          onClick={()=>onFocusView(view === "compare" ? key : "compare")}>
          <img src={key === "overlay" ? original : src}
            alt={key === "mask" ? t("Binary mask from {model}",{model:LABELS[model]}) : t("Uploaded MRI slice")}
            onError={key === "original" ? onPreviewError : undefined}/>
          {key === "overlay" && <img className="contour-layer" src={src} style={{opacity:opacity/100}}
            alt={t("Segmentation contour from {model}",{model:LABELS[model]})}/>}
        </button> : <div className="waiting-scan"><Glyph size={24}/><span>{t(pending ? "Segmenting…" : key === "original"
          ? file ? "Run segmentation to preview this file." : "No MRI slice loaded" : "Awaiting segmentation")}</span></div>}
      </figure>;
    })}
  </div>;
}

function WeightBadge({ meta, model }) {
  const { t, language, decimal } = useLanguage();
  const records = useDashboardRecords();
  if (!meta) return null;
  const sites = checkpointSites(meta, records?.folds[model], model);
  return <span className="dataset-badge" data-dataset={meta.dataset}
    title={meta.purpose === "evaluation" ? `${meta.preset} · ${t("Seed {seed} · Validation threshold {threshold}", { seed: meta.seed, threshold: decimal.format(meta.threshold) })}` : undefined}>
    <strong>{weightLabel(meta, language)}</strong>
    <span>{t("training sites: {sites}", { sites: t(sites.training) })}</span>
    <span>{t("held-out site: {site}", { site: t(sites.heldOut) })}</span>
  </span>;
}

function Measurements({ result }) {
  const { t, number, percent, pairSeparator } = useLanguage();
  if (!result) return null;
  const { area_px, percent_of_brain, centroid } = result.analytics;
  return (
    <section className="measurements-section" aria-labelledby="measurements-heading">
      <div className="section-heading">
        <h2 id="measurements-heading">{t("Mask measurements")}</h2>
        <span className="section-context">{LABELS[result.model]}</span>
      </div>
      <div className="analytics-grid">
        <div className="metric-card"><span>{t("Mask area")}</span>
          <strong>{number.format(area_px)} <small>{t("px")}</small></strong></div>
        <div className="metric-card" title={t("Share of nonzero image pixels covered by the predicted mask")}><span>{t("Foreground covered")}</span>
          <strong>{percent(percent_of_brain / 100)}</strong></div>
        <div className="metric-card"><span>{t("Centroid (x, y)")}</span>
          <strong>{area_px ? <>{number.format(centroid.x)}{pairSeparator}{number.format(centroid.y)} <small>{t("px")}</small></> : t("No mask pixels")}</strong></div>
      </div>
    </section>
  );
}

function Comparison({ runs, selected, selectModel }) {
  const { t, number, diagnostic } = useLanguage();
  return (
    <section className="comparison-section" aria-labelledby="comparison-heading">
      <div className="section-heading"><h2 id="comparison-heading">{t("Model comparison")}</h2>
        <span className="section-context"><span className="contour-key"/> {t("Predicted contours")}</span>
      </div>
      <div className="comparison-grid">
        {MODEL_NAMES.map((model) => {
          const run = runs[model];
          return (
            <article className="comparison-card" key={model} data-selected={selected === model}>
              <div className="comparison-title"><h3><ModelLabel name={model}/></h3>
                <WeightBadge meta={run?.result} model={model}/>
              </div>
              {run?.result ? <>
                <img className="comparison-image" src={run.images.overlay}
                  alt={t("Predicted contour from {model}", { model: LABELS[model] })} />
                <div className="comparison-meta">
                  <span>{t("Mask area")}</span><strong>{number.format(run.result.analytics.area_px)} {t("px")}</strong>
                </div>
                <button type="button" className="text-button" aria-pressed={selected === model}
                  onClick={() => selectModel(model)}>{t("Open in viewer")} <Icon name="arrow" size={14}/></button>
              </> : <p className={run?.error ? "inline-error" : "muted"} role="status">
                {run?.error ? diagnostic(run.error) : t(run?.pending ? "Segmenting slice…" : "No prediction for this slice.")}
              </p>}
            </article>
          );
        })}
      </div>
    </section>
  );
}

export default function UploadWorkspace({ health }) {
  const { t, diagnostic, decimal, percent } = useLanguage();
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState("");
  const [fileError, setFileError] = useState("");
  const [selected, setSelected] = useState("unet");
  const [view, setView] = useState("compare");
  const [opacity, setOpacity] = useState(100);
  const [runs, setRuns] = useState({});
  const [comparison, setComparison] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);
  const viewerRef = useRef(null);
  const active = useRef(null);
  const dragDepth = useRef(0);


  useEffect(() => {
    if (health.data) {
      const available = health.data.loaded_models;
      setSelected(previous => available.includes(previous)
        ? previous : MODEL_NAMES.find(name => available.includes(name)) || previous);
    }
  }, [health.data]);

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function chooseFile(candidate) {
    setFileError("");
    if (candidate) {
      try { validateFile(candidate); }
      catch (error) { setFileError(error.message); return; }
    }
    active.current?.abort();
    active.current = null;
    setRuns({});
    setBusy(false);
    setComparison(false);
    setFile(candidate);
    setView("compare");
    setOpacity(100);
    const browserReadable = candidate && (
      /^image\/(png|jpeg)$/i.test(candidate.type) || /\.(png|jpe?g)$/i.test(candidate.name)
    );
    setPreview(browserReadable ? URL.createObjectURL(candidate) : "");
  }

  function receiveFiles(files) {
    if (files.length > 1) { setFileError("Choose one MRI slice at a time."); return; }
    if (files[0]) chooseFile(files[0]);
  }

  const loaded = health.data?.loaded_models || [];
  const result = runs[selected]?.result;
  const images = runs[selected]?.images;
  const currentError = runs[selected]?.error;
  const inventory = health.data?.model_provenance ?? health.data?.demo_models;
  const meta = inventory?.[selected];

  async function runModels(compare) {
    if (!file || !health.data || busy) return;
    const names = compare ? MODEL_NAMES : [selected];
    const controller = new AbortController();
    active.current?.abort();
    active.current = controller;
    setBusy(true);
    if (compare) setComparison(true);
    setView("compare");
    await runSliceModels(file, names, {
      loaded, cached: compare ? runs : {}, inventory, unavailable: health.data.unavailable_models, signal: controller.signal,
      onChange: (name, state) => setRuns((current) => ({ ...current, [name]: state })),
    });
    if (active.current === controller) {
      active.current = null;
      setBusy(false);
    }
  }

  const original = images?.original || preview;
  const displayedView = !result && (view === "mask" || view === "overlay") ? "compare" : view;

  return (
    <section id="workspace" className="workspace-section" aria-labelledby="workspace-title">
      <div className="section-intro"><div>
        <p className="kicker">{t("Single-slice inference")}</p>
        <h2 id="workspace-title">{t("Segmentation workspace")}</h2>
      </div><p>{t("Upload an MRI slice to inspect a predicted mask or compare model contours.")}</p></div>
        <div className="workspace-grid">
          <aside className="sidebar">
            <section className="upload-panel panel" aria-labelledby="input-heading">
              <div className="panel-heading"><h2 id="input-heading">{t("Slice input")}</h2><Icon name="file"/></div>
              <input className="sr-only" type="file" ref={inputRef} tabIndex={-1}
                aria-label={t("Choose a PNG, JPEG or TIFF slice")}
                accept="image/png,image/jpeg,image/tiff,.png,.jpg,.jpeg,.tif,.tiff"
                onChange={(event) => { receiveFiles(event.target.files); event.target.value = ""; }}/>
              <button type="button" className="dropzone" data-dragging={dragging}
                onClick={() => inputRef.current?.click()}
                onDragEnter={(e) => { e.preventDefault(); dragDepth.current++; setDragging(true); }}
                onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }}
                onDragLeave={(e) => { e.preventDefault(); if (--dragDepth.current <= 0) setDragging(false); }}
                onDrop={(e) => {
                  e.preventDefault(); dragDepth.current = 0; setDragging(false); receiveFiles(e.dataTransfer.files);
                }}>
                <span className="upload-icon"><Icon name="upload" size={25}/></span>
                <strong>{t(dragging ? "Drop to upload" : file ? "Replace slice" : "Drop an MRI slice")}</strong>
                <span>{t("or")} <span className="browse-link">{t("browse files")}</span></span>
              </button>
              <p className="file-hint">{t("PNG, JPEG or TIFF · Up to 10 MiB")}</p>
              {file && <div className="file-summary"><Icon name="file" size={16}/>
                <span className="file-name" title={file.name}>{file.name}</span><button className="icon-button" type="button"
                  aria-label={t("Remove selected slice")} onClick={() => chooseFile(null)}><Icon name="remove" size={15}/></button>
              </div>}
              {fileError && <p className="inline-error" role="alert">{diagnostic(fileError)}</p>}
              {uploadWarnings(runs).map((warning) => {
                const message = diagnostic(warning);
                return <div className="inference-warning" role="status" key={warning}><Icon name="warning" size={16}/>
                  <div>{message}{message !== warning && <details><summary>{t("Original API warning")}</summary>
                    <p lang="en">{warning}</p></details>}</div>
                </div>;
              })}
              <div className="model-controls">
                <label htmlFor="model-select">{t("Segmentation model")}</label>
                <select id="model-select" className="model-select" value={selected}
                  onChange={(e) => setSelected(e.target.value)}>
                  {MODEL_NAMES.map((name) => <option key={name} value={name}>{LABELS[name]}</option>)}
                </select>
                <WeightBadge meta={meta} model={selected}/>
                {meta?.purpose === "evaluation" && <p className="model-provenance">{t("Seed {seed} · Validation threshold {threshold}", { seed: meta.seed, threshold: decimal.format(meta.threshold) })}</p>}
                {meta?.dataset === "synthetic" && <p className="model-provenance">{t("Trained on artificial images. A real MRI may produce an inaccurate contour.")}</p>}
                {health.error ? <p role="status" className="inline-error">{diagnostic(health.error)}</p>
                  : health.data && !loaded.includes(selected)
                    ? <p className="model-status" role="status">{diagnostic(health.data.unavailable_models?.[selected] || "Checkpoint unavailable.")}</p>
                    : null}
              </div>
              <button type="button" className="primary-button" disabled={!file || !loaded.includes(selected) || busy}
                onClick={() => runModels(false)}>
                <Icon name="play" size={15}/>{t(runs[selected]?.pending ? "Segmenting…" : "Run segmentation")}
              </button>
              <button type="button" className="compare-button" disabled={!file || !loaded.length || busy}
                onClick={() => runModels(true)}><Icon name="compare" size={17}/>{t("Compare all models")}</button>
            </section>
          </aside>
          <div className="viewer-column">
            <section className="viewer-panel panel" aria-labelledby="viewer-heading">
              <div className="panel-heading viewer-toolbar"><h2 id="viewer-heading" ref={viewerRef} tabIndex={-1}>
                <Icon name="scan" size={19}/> {t("Scan viewer")}</h2>
                <div className="view-tabs" role="group" aria-label={t("Uploaded slice view")}>
                  {Object.entries(VIEWS).map(([key, label]) => <button key={key} type="button"
                    aria-pressed={displayedView === key} disabled={(key === "mask" || key === "overlay") && !result}
                    onClick={() => setView(key)}>{key === "compare" && <Columns3 size={13}/>} {t(label)}</button>)}
                </div>
              </div>
              <ScanFrames view={displayedView} images={images} original={original} opacity={opacity} file={file} model={selected}
                pending={Boolean(runs[selected]?.pending)} onFocusView={setView} onPreviewError={()=>{if(!result && preview)setPreview("");}}/>
              <div className="viewer-footer">
                <div className="viewer-details">
                  <span className="viewer-caption"><Icon name="crosshair" size={15}/>
                  {result ? `${result.width} × ${result.height} ${t("px")} · ${LABELS[selected]}`
                    : file ? file.name : t("Native slice view")}</span>
                  <WeightBadge meta={result} model={result?.model}/>
                  {result && (displayedView === "overlay" || displayedView === "compare") && <span className="contour-legend">
                    <span className="contour-key"/> {t("Predicted contour")}
                  </span>}
                </div>
                {result && (displayedView === "overlay" || displayedView === "compare") && <label className="opacity-control">
                  {t("Opacity")} <input type="range" aria-label={t("Contour opacity")} min={0} max={100}
                    value={opacity} onChange={(e) => setOpacity(Number(e.target.value))}/><output>{percent(opacity / 100)}</output>
                </label>}
              </div>
              {runs[selected]?.pending && <p className="viewer-status" role="status">{t("Running {model}…", { model: LABELS[selected] })}</p>}
              {currentError && <p className="inline-error" role="alert">{diagnostic(currentError)}</p>}
            </section>
            <Measurements result={result}/>
          </div>
        </div>
        {comparison && <Comparison runs={runs} selected={selected} selectModel={(name) => {
          setSelected(name); setView("overlay");
          viewerRef.current?.focus();
        }}/>}
    </section>
  );
}
