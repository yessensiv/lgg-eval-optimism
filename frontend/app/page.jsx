"use client";

import { useEffect, useRef, useState } from "react";
import {
  getHealth,
  getMetrics,
  MODEL_NAMES,
  validateFile,
} from "../lib/api.mjs";
import { runSliceModels } from "../lib/predictions.mjs";

const LABELS = {
  unet: "U-Net",
  resnet_unet: "ResNet34 U-Net",
  attention_unet: "Attention U-Net",
};
const VIEWS = { original: "Original", mask: "Mask", overlay: "Overlay" };
const DISCLAIMER = "Research/educational prototype. Not a medical device. Not for diagnosis.";
const NOTE = "Cross-validation metrics describe the evaluation study. The dashboard uses separate demo checkpoints.";
const number = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const score = new Intl.NumberFormat("en", { maximumFractionDigits: 3 });

const ICONS = {
  scan: <><path d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m8 0h4a1 1 0 0 0 1-1v-4"/><path d="M7 12h3l1.6-4 2 8 1.5-4H17"/></>,
  upload: <><path d="M12 16V4m-5 5 5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></>,
  file: <><path d="M5 3h9l5 5v13H5z"/><path d="M14 3v6h5M8 15h8"/></>,
  play: <path d="m8 4 12 8-12 8z"/>,
  compare: <><rect x="2.5" y="5" width="8" height="14" rx="1.5"/><rect x="13.5" y="5" width="8" height="14" rx="1.5"/></>,
  info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.3"/></>,
  refresh: <><path d="M20 10a8 8 0 1 0-.6 6M20 4v6h-6"/></>,
  image: <><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 3-3 6 6"/></>,
  crosshair: <><circle cx="12" cy="12" r="6"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/></>,
  layers: <><path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/></>,
  remove: <path d="m6 6 12 12M18 6 6 18"/>,
};

function Icon({ name, size = 18 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

function datasetLabel(dataset) {
  if (dataset === "synthetic") return "Synthetic demo";
  if (dataset === "real") return "Real-data demo";
  return "Demo";
}

function Measurements({ result }) {
  if (!result) return null;
  const { area_px, percent_of_brain, centroid } = result.analytics;
  return (
    <section className="measurements-section" aria-labelledby="measurements-heading">
      <div className="section-heading">
        <h2 id="measurements-heading">Pixel measurements</h2>
        <span className="section-context">{LABELS[result.model]}</span>
      </div>
      <div className="analytics-grid">
        <div className="metric-card"><span>Mask area</span>
          <strong>{number.format(area_px)} <small>px</small></strong></div>
        <div className="metric-card"><span>Brain area covered</span>
          <strong>{number.format(percent_of_brain)}<small>%</small></strong></div>
        <div className="metric-card"><span>Centroid (x, y)</span>
          <strong>{number.format(centroid.x)}, {number.format(centroid.y)} <small>px</small></strong></div>
      </div>
    </section>
  );
}

function Comparison({ runs, selected, selectModel }) {
  return (
    <section className="comparison-section" aria-labelledby="comparison-heading">
      <div className="section-heading"><h2 id="comparison-heading">Model comparison</h2></div>
      <div className="comparison-grid">
        {MODEL_NAMES.map((model) => {
          const run = runs[model];
          return (
            <article className="comparison-card" key={model} data-selected={selected === model}>
              <h3>{LABELS[model]}</h3>
              {run?.result ? <>
                <img className="comparison-image" src={run.images.overlay}
                  alt={`Predicted contour from ${LABELS[model]}`} />
                <div className="comparison-meta">
                  <span>{number.format(run.result.analytics.area_px)} px</span>
                  <span className="dataset-badge">{datasetLabel(run.result.dataset)}</span>
                </div>
                <button type="button" className="text-button" aria-pressed={selected === model}
                  onClick={() => selectModel(model)}>View in scan viewer</button>
              </> : <p className={run?.error ? "inline-error" : "muted"} role="status">
                {run?.error || (run?.pending ? "Segmenting slice…" : "No prediction for this slice.")}
              </p>}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function StudyMetrics({ resource, refresh }) {
  const records = resource.data?.metrics || [];
  const showValue = (value, formatter = score) => Number.isFinite(value) ? formatter.format(value) : "Unavailable";
  return (
    <section className="study-panel panel" id="study-metrics" aria-labelledby="study-heading">
      <div className="panel-heading"><div>
        <p className="eyebrow">Evaluation study</p>
        <h2 id="study-heading">Cross-validation metrics</h2>
      </div><Icon name="layers" size={24}/></div>
      <p className="study-note">{resource.data?.note || NOTE}</p>
      {resource.loading ? <p className="study-state" role="status">Loading study metrics…</p>
        : resource.error ? <div className="study-state inline-error" role="status">
          {resource.error} <button type="button" className="text-button" onClick={refresh}>Retry</button>
        </div> : resource.data?.generated && records.length ? (
          <div className="metrics-scroll" tabIndex={0} role="region" aria-label="Study results table">
            <table className="metrics-table">
              <thead><tr>{["Model", "Protocol", "Patients", "Mean patient Dice",
                "Tumor-positive slice Dice", "Empty-slice FP rate"].map((label) => <th key={label}>{label}</th>)}</tr></thead>
              <tbody>{records.map((row) => <tr key={`${row.model}-${row.protocol}`}>
                <td>{LABELS[row.model] || row.model}</td><td>{row.protocol}</td>
                <td>{showValue(row.n_patients, number)}</td><td>{showValue(row.mean_patient_dice)}</td>
                <td>{showValue(row.tumor_positive_slice_dice)}</td><td>{showValue(row.empty_slice_fp_rate)}</td>
              </tr>)}</tbody>
            </table>
          </div>
        ) : <p className="study-state">{resource.data?.message || "Run the pipeline to generate."}</p>}
    </section>
  );
}

export default function Page() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [health, setHealth] = useState({ loading: true });
  const [metrics, setMetrics] = useState({ loading: true });
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState("");
  const [fileError, setFileError] = useState("");
  const [selected, setSelected] = useState("unet");
  const [view, setView] = useState("original");
  const [opacity, setOpacity] = useState(100);
  const [runs, setRuns] = useState({});
  const [comparison, setComparison] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);
  const active = useRef(null);
  const dragDepth = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    setHealth({ loading: true });
    setMetrics({ loading: true });
    getHealth(controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      setHealth({ data });
      setSelected((previous) => data.loaded_models.includes(previous)
        ? previous : MODEL_NAMES.find((model) => data.loaded_models.includes(model)) || previous);
    }).catch((error) => {
      if (!controller.signal.aborted) setHealth({ error: error.message });
    });
    getMetrics(controller.signal).then((data) => {
      if (!controller.signal.aborted) setMetrics({ data });
    }).catch((error) => {
      if (!controller.signal.aborted) setMetrics({ error: error.message });
    });
    return () => controller.abort();
  }, [refreshKey]);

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
    setView("original");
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
  const meta = health.data?.demo_models?.[selected];
  const refresh = () => setRefreshKey((value) => value + 1);

  async function runModels(compare) {
    if (!file || !health.data || busy) return;
    const names = compare ? MODEL_NAMES : [selected];
    const controller = new AbortController();
    active.current?.abort();
    active.current = controller;
    setBusy(true);
    if (compare) setComparison(true);
    setView("overlay");
    await runSliceModels(file, names, {
      loaded, cached: compare ? runs : {}, signal: controller.signal,
      onChange: (name, state) => setRuns((current) => ({ ...current, [name]: state })),
    });
    if (active.current === controller) {
      active.current = null;
      setBusy(false);
    }
  }

  const healthLabel = health.loading ? "Connecting" : health.data ? "API connected" : "API offline";
  const original = images?.original || preview;
  const displayedView = result ? view : "original";

  return (
    <div className="dashboard">
      <header className="topbar"><div className="topbar-inner">
        <a href="#workspace" className="brand"><span className="brand-mark"><Icon name="scan" size={24}/></span>
          <span>LGG Imaging Lab</span></a>
        <nav className="topbar-nav" aria-label="Main navigation">
          <a href="#workspace">Workspace</a><a href="#study-metrics">Study metrics</a>
        </nav>
        <button type="button" className="health-pill" onClick={refresh}
          data-state={health.loading ? "loading" : health.data ? "online" : "offline"}
          aria-label={`${healthLabel}. Refresh service status.`}>
          <span className="status-dot"/>{healthLabel}<Icon name="refresh" size={13}/>
        </button>
      </div></header>
      <aside className="disclaimer-banner" aria-label="Research use disclaimer">
        <Icon name="info" size={16}/><span>{DISCLAIMER}</span>
      </aside>
      <main className="page-content" id="workspace">
        <div className="page-intro">
          <p className="eyebrow">LGG MRI evaluation study</p>
          <h1>Segmentation workspace</h1>
          <p>Inspect a single MRI slice with demo checkpoints trained separately from the cross-validation study.</p>
        </div>
        <div className="workspace-grid">
          <aside className="sidebar">
            <section className="upload-panel panel" aria-labelledby="input-heading">
              <div className="panel-heading"><h2 id="input-heading">Slice input</h2><Icon name="file"/></div>
              <input className="sr-only" type="file" ref={inputRef} tabIndex={-1}
                aria-label="Choose a PNG, JPEG or TIFF slice"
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
                <strong>{dragging ? "Drop to upload" : file ? "Replace slice" : "Drop an MRI slice"}</strong>
                <span>or <span className="browse-link">browse files</span></span>
              </button>
              <p className="file-hint">PNG, JPEG or TIFF · Up to 10 MiB</p>
              {file && <div className="file-summary"><Icon name="file" size={16}/>
                <span title={file.name}>{file.name}</span><button className="icon-button" type="button"
                  aria-label="Remove selected slice" onClick={() => chooseFile(null)}><Icon name="remove" size={15}/></button>
              </div>}
              {fileError && <p className="inline-error" role="alert">{fileError}</p>}
              <div className="model-controls">
                <label htmlFor="model-select">Demo model</label>
                <select id="model-select" className="model-select" value={selected}
                  onChange={(e) => setSelected(e.target.value)}>
                  {MODEL_NAMES.map((name) => <option key={name} value={name}>{LABELS[name]}</option>)}
                </select>
                {meta && <span className="dataset-badge">{datasetLabel(meta.dataset)}</span>}
                {health.error ? <p role="status" className="inline-error">{health.error}</p>
                  : health.data && !loaded.includes(selected)
                    ? <p className="model-status" role="status">{health.data.unavailable_models?.[selected] || "Demo checkpoint unavailable."}</p>
                    : null}
              </div>
              <button type="button" className="primary-button" disabled={!file || !loaded.includes(selected) || busy}
                onClick={() => runModels(false)}>
                <Icon name="play" size={15}/>{runs[selected]?.pending ? "Segmenting…" : "Run segmentation"}
              </button>
              <button type="button" className="compare-button" disabled={!file || !loaded.length || busy}
                onClick={() => runModels(true)}><Icon name="compare" size={17}/>Compare all models</button>
            </section>
          </aside>
          <div className="viewer-column">
            <section className="viewer-panel panel" aria-labelledby="viewer-heading">
              <div className="panel-heading"><h2 id="viewer-heading">Scan viewer</h2>
                <div className="view-tabs" role="group" aria-label="Image view">
                  {Object.entries(VIEWS).map(([key, label]) => <button key={key} type="button"
                    aria-pressed={displayedView === key} disabled={key !== "original" && !result}
                    onClick={() => setView(key)}>{label}</button>)}
                </div>
              </div>
              <div className="image-stage" aria-busy={Boolean(runs[selected]?.pending)}>
                {original ? <div className="viewer-image-stack">
                  <img className="viewer-base" src={displayedView === "mask" ? images.mask : original}
                    alt={displayedView === "mask" ? `Binary mask from ${LABELS[selected]}` : "Uploaded MRI slice"}
                    onError={() => { if (!result && preview) setPreview(""); }}/>
                  {displayedView === "overlay" && <img className="viewer-layer"
                    src={images.overlay} style={{ opacity: opacity / 100 }}
                    alt={`Segmentation contour from ${LABELS[selected]}`}/>}
                </div> : <div className="empty-view"><span className="empty-view-icon"><Icon name="scan" size={44}/></span>
                  <h3>{file ? "Slice selected" : "No slice loaded"}</h3>
                  <p>{file ? "Run segmentation to decode and preview this slice." : "Upload a slice to open it in the viewer."}</p>
                </div>}
              </div>
              <div className="viewer-footer">
                <span className="viewer-caption"><Icon name="crosshair" size={15}/>
                  {result ? `${result.width} × ${result.height} px · ${LABELS[selected]}`
                    : file ? file.name : "Native slice view"}</span>
                {result && displayedView === "overlay" && <label className="opacity-control">
                  Opacity <input type="range" aria-label="Contour opacity" min={0} max={100}
                    value={opacity} onChange={(e) => setOpacity(Number(e.target.value))}/><output>{opacity}%</output>
                </label>}
              </div>
              {runs[selected]?.pending && <p className="viewer-status" role="status">Running {LABELS[selected]}…</p>}
              {currentError && <p className="inline-error" role="alert">{currentError}</p>}
              {result?.warning && <p className="inference-warning" role="status"><Icon name="info"/>{result.warning}</p>}
            </section>
            <Measurements result={result}/>
          </div>
        </div>
        {comparison && <Comparison runs={runs} selected={selected} selectModel={(name) => {
          setSelected(name); setView("overlay");
        }}/>}
        <StudyMetrics resource={metrics} refresh={refresh}/>
      </main>
    </div>
  );
}
