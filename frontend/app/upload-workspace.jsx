"use client";

import { validSeed } from "../lib/overview-data.mjs";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ImageUp, Image as ImageIcon, Layers3, ScanLine } from "lucide-react";
import { MODEL_NAMES, validateFile } from "../lib/api.mjs";
import { checkpointSites, runSliceModels, uploadWarnings, weightLabel } from "../lib/predictions.mjs";
import { MODELS as LABELS } from "../lib/study.mjs";
import { decodeTiffFile } from "../lib/tiff-preview.mjs";
import Icon from "./ui-icon";
import { IS_PUBLICATION } from "../lib/publication.mjs";
import { archiveCases } from "../lib/archive-cases.mjs";
import { paintUploadedSlice } from "./error-raster.mjs";
import { Examples, UploadAvailability, SliceViewer, resolveModelColor, useThemeLight, useUploadedRasters } from "./slice-viewer";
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
    title={meta.purpose === "evaluation" ? `${meta.preset} · ${t(validSeed(meta.seed) ? "seed {seed} · Validation threshold {threshold}" : "Validation threshold {threshold}", { seed: meta.seed, threshold: decimal.format(meta.threshold) })}` : undefined}>
    <strong>{weightLabel(meta, language)}</strong>
    <span>{t("training TSS codes: {sites}", { sites: t(sites.training) })}</span>
    <span>{t("held-out TSS: {site}", { site: t(sites.heldOut) })}</span>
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
        <div className="metric-card"><span>{t("Mask centroid (x, y)")}</span>
          <strong>{area_px ? <>{number.format(centroid.x)}{pairSeparator}{number.format(centroid.y)} <small>{t("px")}</small></> : t("No mask pixels")}</strong></div>
      </div>
    </section>
  );
}

const COMPARISON_VIEWS = { overlay:"Overlay", original:"Original", mask:"Mask" };
const useClientLayoutEffect = typeof document !== "undefined" ? useLayoutEffect : useEffect;

export function ComparisonPreview({ model, original = "", mask, view = "overlay", opacity = 85 }) {
  const { t } = useLanguage();
  const light = useThemeLight();
  const canvasRef = useRef(null);
  const { scanState, maskState } = useUploadedRasters(original, mask);
  const hasOriginal = Boolean(original);
  const effectiveView = !hasOriginal && view !== "mask" ? "mask" : view;

  const ready = effectiveView === "mask"
    ? Boolean(maskState?.binary && maskState.src === mask)
    : effectiveView === "original"
      ? Boolean(scanState?.canvas && original)
      : Boolean(scanState?.canvas && original && maskState?.binary && maskState.src === mask);

  const plane = useMemo(() => {
    if (!ready) return null;
    return paintUploadedSlice({
      scanCanvas: scanState?.canvas || null,
      maskData: maskState,
      view: effectiveView,
      showPrediction: true,
      opacity,
      color: resolveModelColor(model) || "#38BDF8",
      animateTrace: false,
    });
  }, [ready, scanState, maskState, effectiveView, opacity, model, light]);

  useClientLayoutEffect(() => {
    if (!plane || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, plane.width, plane.height);
    ctx.drawImage(plane, 0, 0);
  }, [plane]);

  const alt = effectiveView === "mask"
    ? t("Binary mask from {model}", { model: LABELS[model] })
    : effectiveView === "original"
      ? t("Uploaded MRI slice")
      : t("Segmentation contour from {model}", { model: LABELS[model] });

  if (plane) {
    return (
      <div className="comparison-frame" data-view={effectiveView} data-model={model}>
        <canvas ref={canvasRef} className="comparison-image" width={plane.width} height={plane.height} role="img" aria-label={alt} />
      </div>
    );
  }

  return (
    <div className="comparison-frame" data-view={effectiveView} data-model={model}>
      {effectiveView === "mask" ? (
        <img className="comparison-image" src={mask} alt={alt} />
      ) : effectiveView === "original" ? (
        <img className="comparison-image" src={original} alt={alt} />
      ) : (
        <>
          <img className="comparison-image" src={original} alt={t("Uploaded MRI slice")} />
          <div
            className="comparison-mask-layer"
            role="img"
            aria-label={alt}
            style={{
              opacity: opacity / 100,
              WebkitMaskImage: `url(${mask})`,
              maskImage: `url(${mask})`,
            }}
          />
        </>
      )}
    </div>
  );
}

export function Comparison({ runs, selected, selectModel, original = "", view, onView, opacity = 85, onOpacity }) {
  const { t, number, percent, diagnostic } = useLanguage();
  const [localView, setLocalView] = useState("overlay");
  const activeView = view ?? localView;
  const changeView = onView ?? setLocalView;
  const comparisonView = activeView === "mask" ? "mask" : activeView === "original" ? "original" : "overlay";
  const hasAnyResult = MODEL_NAMES.some((model) => runs[model]?.result);
  return (
    <section className="comparison-section" aria-labelledby="comparison-heading">
      <div className="section-heading">
        <h2 id="comparison-heading">{t("Model comparison")}</h2>
        <div className="comparison-controls">
          <div className="comparison-modes" role="group" aria-label={t("Uploaded slice view")}>
            {Object.entries(COMPARISON_VIEWS).map(([key, label]) => (
              <button key={key} type="button" data-mode={key} aria-pressed={comparisonView === key}
                onClick={() => changeView(key)}>{t(label)}</button>
            ))}
          </div>
          {hasAnyResult && comparisonView === "overlay" && onOpacity && (
            <label className="comparison-opacity">
              {t("Opacity")}
              <input type="range" min="0" max="100" value={opacity} aria-label={t("Opacity")}
                onChange={(e) => onOpacity(+e.target.value)} />
              <span>{percent(opacity / 100)}</span>
            </label>
          )}
        </div>
      </div>
      <div className="comparison-grid">
        {MODEL_NAMES.map((model) => {
          const run = runs[model];
          const cardOriginal = original || run?.images?.original || "";
          return (
            <article className="comparison-card" key={model} data-selected={selected === model}>
              <div className="comparison-title"><h3><ModelLabel name={model}/></h3>
                {run?.result && <details><summary>{t("Model details")}</summary><WeightBadge meta={run.result} model={model}/></details>}
              </div>
              {run?.result ? <>
                <ComparisonPreview model={model} original={cardOriginal} mask={run.images.mask}
                  view={comparisonView} opacity={opacity} />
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

export default function UploadWorkspace({ health, retry }) {
  const { t, diagnostic, decimal, language } = useLanguage();
  const [example, setExample] = useState(true);
  const [sample, setSample] = useState(archiveCases[0]);
  const [exampleModel, setExampleModel] = useState("unet");
  const [sampleView, setSampleView] = useState("wipe");
  const [uploadView, setUploadView] = useState("overlay");
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState("");
  const [fileError, setFileError] = useState("");
  const [selected, setSelected] = useState("unet");
  const [exampleOpacity, setExampleOpacity] = useState(85);
  const [uploadOpacity, setUploadOpacity] = useState(85);
  const [runs, setRuns] = useState({});
  const [comparison, setComparison] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);
  const viewerRef = useRef(null);
  const comparing = useRef(null);
  function revealScan() {
    if (window.matchMedia("(max-width:855px)").matches)
      viewerRef.current?.scrollIntoView({block:"start"});
  }
  const active = useRef(null);
  const dragDepth = useRef(0);
  const previewToken = useRef(0);


  useEffect(() => {
    if (health.data) {
      const available = health.data.loaded_models;
      setSelected(previous => available.includes(previous)
        ? previous : MODEL_NAMES.find(name => available.includes(name)) || previous);
    }
  }, [health.data]);

  useEffect(() => () => { active.current?.abort(); previewToken.current++; }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function chooseFile(candidate) {
    setFileError("");
    if (candidate) {
      try { validateFile(candidate); }
      catch (error) { setFileError(error.message); return; }
    }
    const token = ++previewToken.current;
    active.current?.abort();
    active.current = null;
    setRuns({});
    setBusy(false);
    setComparison(false);
    setUploadView("overlay");
    setFile(candidate);
    dragDepth.current = 0; setDragging(false);
    if (!candidate) {
      setPreview("");
      return;
    }
    const isTiff = /^image\/(tiff?|x-tiff)$/i.test(candidate.type) || /\.tiff?$/i.test(candidate.name);
    if (isTiff) {
      setPreview("");
      decodeTiffFile(candidate).then((url) => {
        if (previewToken.current === token) setPreview(url);
        else if (url) URL.revokeObjectURL(url);
      });
      return;
    }
    const browserReadable = /^image\/(png|jpe?g|pjpeg)$/i.test(candidate.type) || /\.(png|jpe?g)$/i.test(candidate.name);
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
    await runSliceModels(file, names, {
      loaded, cached: compare ? runs : {}, inventory, unavailable: health.data.unavailable_models, signal: controller.signal,
      onChange: (name, state) => setRuns((current) => ({ ...current, [name]: state })),
    });
    if (active.current === controller) {
      active.current = null;
      setBusy(false);
      if (compare) comparing.current?.scrollIntoView({block:"start"});
      else revealScan();
    }
  }

  const firstOriginal = Object.values(runs).find((run) => run.images?.original)?.images?.original || "";
  const original = images?.original || preview || firstOriginal;
  const showing = example ? sample : null;
  const visibleView = example ? sampleView : result ? uploadView : "original";
  const instructions = {
    grid:"Compare views of the same slice. Zoom and drag any view to move them together.",
    errors:"Point to a pixel or focus the image and use the arrow keys. The white outline marks the reference.",
    wipe:"Move the divider to see what the model marked. Switch models to compare their masks on the same slice.",
    mask:"White pixels belong to the predicted mask. Black pixels are outside it.",
    original:"Show the scan without markings.",
    reference:"The white outline follows the reference annotation from the dataset.",
    overlay:"The white line outlines the reference. The coloured area shows what the selected model predicted."
  };
  const selectExample = next => {
    setSample(next);
    setExampleOpacity(85);
    revealScan();
  };

  return <section id="workspace" className="lab" aria-labelledby="workspace-title">
    <header className="lab-head">
      <h1 id="workspace-title">{t("MRI segmentation")}</h1>
      {!IS_PUBLICATION && <div className="lab-modes" role="group" aria-label={t("Slice input")}>
        <button type="button" aria-pressed={example} onClick={()=>setExample(true)}><Layers3 size={16}/>{t("Saved examples")}</button>
        <button type="button" aria-pressed={!example} onClick={()=>setExample(false)}><ImageUp size={16}/>{t("Your scan")}</button>
      </div>}
    </header>
    <p className="lab-deck">{t(example ? instructions[sampleView] :
        "Choose one anonymized MRI slice. The image is sent to the study server only when you run a model.")}</p>
    <div className="lab-layout" data-example={example}>
      <SliceViewer key={example?sample.original:"upload"} sample={showing} original={example ? null : original}
        model={example ? exampleModel : selected} images={example?null:images} file={example?null:file} result={example?null:result}
        view={visibleView} onView={example ? setSampleView : setUploadView}
        opacity={example ? exampleOpacity : uploadOpacity} onOpacity={example ? setExampleOpacity : setUploadOpacity}
        viewerRef={viewerRef} pending={!example && Object.values(runs).some(run=>run.pending)} onPick={()=>inputRef.current?.click()}
        onPreviewError={()=>{if(!result && preview)setPreview("");}}/>
      <aside className="lab-panel" key={example?"saved":"new"}>
        {example ? <>
          <Examples served={loaded.includes(exampleModel) ? inventory?.[exampleModel] : null} sample={sample} onSample={selectExample} model={exampleModel}
            onModel={name=>{setExampleModel(name);revealScan();if(["original","reference"].includes(sampleView))setSampleView("overlay");}}/>
          {IS_PUBLICATION && <UploadAvailability/>}
        </> : <>
          <div className="lab-step"><span>01</span><h2>{t("Slice input")}</h2></div>
          <p id="ea-upload-note">{t("Error analysis requires a reference mask. For uploads, only the prediction is available.")}</p>
          <input className="sr-only" type="file" ref={inputRef} tabIndex={-1}
            aria-label={t("Choose a PNG, JPEG or TIFF slice")} accept="image/png,image/jpeg,image/tiff,.png,.jpg,.jpeg,.tif,.tiff"
            onChange={e=>{receiveFiles(e.target.files);e.target.value="";}}/>
          <button type="button" className="lab-drop" data-dragging={dragging} onClick={()=>inputRef.current?.click()}
            onDragEnter={e=>{e.preventDefault(); dragDepth.current++; setDragging(true);}}
            onDragOver={e=>{e.preventDefault(); e.dataTransfer.dropEffect="copy";}}
            onDragLeave={e=>{e.preventDefault();if(--dragDepth.current<=0)setDragging(false);}}
            onDrop={e=>{e.preventDefault();dragDepth.current=0;setDragging(false);receiveFiles(e.dataTransfer.files);}}>
            <ImageUp size={23}/>
            <strong>{t(dragging ? "Drop to upload" : file ? "Replace slice" : "Select an image or drop it here")}</strong>
            {t("PNG, JPEG or TIFF · Up to 10 MiB")}
          </button>
          {file && <div className="lab-file"><span>{file.name}</span><button type="button"
            aria-label={t("Remove selected slice")} onClick={()=>chooseFile(null)}>×</button></div>}
          {fileError && <p role="alert">{diagnostic(fileError)}</p>}
          <div className="lab-step"><span>02</span><h2><label htmlFor="model-select">{t("Choose a model")}</label></h2></div>
          <div className="lab-select">
            <select id="model-select" value={selected} disabled={busy} onChange={e=>setSelected(e.target.value)}>
              {MODEL_NAMES.map(name=><option key={name} value={name}>{LABELS[name]}</option>)}
            </select>
            <ChevronDown aria-hidden="true" size={17}/>
          </div>
          <UploadAvailability health={health} retry={retry}/>
          {meta?.purpose==="demo" && <p>{weightLabel(meta,language)}</p>}
          {meta?.dataset==="synthetic" && <p>{t("Trained on artificial images. A real MRI may produce an inaccurate contour.")}</p>}
          {health.data && !loaded.includes(selected) && <p role="status">{diagnostic(health.data.unavailable_models?.[selected] || "Checkpoint unavailable.")}</p>}
          {health.data && <>
            <button className="lab-process" type="button" disabled={!file || !loaded.includes(selected) || busy}
              onClick={()=>runModels(false)}><ScanLine size={18}/>{t(runs[selected]?.pending?"Segmenting…":"Run segmentation")}</button>
            <button className="lab-compare" type="button" disabled={!file || !loaded.length || busy}
              onClick={()=>runModels(true)}>{t("Compare all models")} →</button>
          </>}
          {currentError && <p role="alert">{diagnostic(currentError)}</p>}
          {uploadWarnings(runs).map(warning=><div role="status" key={warning}>
            <p>{diagnostic(warning)}</p>{diagnostic(warning)!==warning && <details><summary>{t("Original API warning")}</summary><p lang="en">{warning}</p></details>}
          </div>)}
          {result && <><div className="lab-step"><span>03</span><h2>{t("Check the result")}</h2></div>
            <p>{t("White pixels show the prediction. Without a reference mask, slice-level Dice is unavailable.")}</p></>}
          {meta && <details><summary>{t("Model details")}</summary><WeightBadge meta={result||meta} model={selected}/>
            {meta.purpose==="evaluation" && <p>{t(validSeed(meta.seed) ? "seed {seed} · Validation threshold {threshold}" : "Validation threshold {threshold}", {seed:meta.seed,threshold:decimal.format(meta.threshold)})}</p>}
          </details>}
        </>}
      </aside>
    </div>
    {example && visibleView!=="errors" && <p className="lab-note">{t("The mask shows the pixels selected by the model. The reference is the annotation supplied with the MRI.")}</p>}
    {!example && <Measurements result={result}/>}
    {!example && comparison && <div ref={comparing}><Comparison runs={runs} selected={selected} original={original}
      view={uploadView} onView={setUploadView} opacity={uploadOpacity} onOpacity={setUploadOpacity}
      selectModel={name=>{
        setSelected(name);viewerRef.current?.focus();
      }}/></div>}
  </section>;
}
