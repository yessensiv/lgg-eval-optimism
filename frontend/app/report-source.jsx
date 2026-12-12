"use client";

import { useEffect, useRef, useState } from "react";
import { importReport } from "../lib/report-import.mjs";
import { IS_PUBLICATION, loadReport, reportFigureUrl } from "../lib/publication.mjs";
import { useLanguage } from "./language";
import Icon from "./ui-icon";

const SOURCES = { auto: "Automatic selection", final: "Final report", draft: "Draft",
  published: "Published report", uploaded: "Opened report", api: "Study API" };

const initialReportKey = "real/auto/0/";

export function useReportSelection(refreshKey, initialResource = null) {
  const [{dataset, source, revision}, setSelection] = useState({dataset: "real", source: "auto", revision: 0});
  const [upload, setUpload] = useState(null);
  const initial = useRef(initialResource);
  const [resource, setResource] = useState(() => initialResource && {
    key: initialReportKey, bundle: initialResource.bundle, error: initialResource.error, status: initialResource.errorStatus,
  });
  const [feedback, setFeedback] = useState("");
  const version = useRef(0);
  const selectionKey = [dataset, source, refreshKey, source === "uploaded" ? upload?.digest : ""].join("/");
  const key = revision ? selectionKey + "/" + revision : selectionKey;
  useEffect(() => {
    if (initial.current && key === initialReportKey) return;
    if (source === "uploaded" && !upload?.digest) return;
    const controller = new AbortController();
    loadReport(dataset, source === "uploaded" ? "auto" : source, source === "uploaded" ? upload.digest : null,
      controller.signal).then((bundle) => {
      if (!controller.signal.aborted) setResource({ key, bundle });
    }).catch((error) => {
      if (!controller.signal.aborted) setResource({ key, error: true, status: error.status });
    });
    return () => controller.abort();
  }, [key, dataset, source, upload?.digest]);
  const current = resource?.key === key ? resource : { loading: true };
  const isUpload = source === "uploaded" && upload?.manifest.dataset === dataset;
  const importing = feedback === "Reading report files";
  const preferFiles = isUpload && Object.keys(upload.tables).length > 0;
  const report = importing ? null :
    (preferFiles ? upload.report : current.bundle?.report) || (isUpload ? upload.report : null);
  function choose(value, nextDataset = dataset) {
    const revision = ++version.current;
    setSelection({dataset: nextDataset, source: value, revision});
    setFeedback("");
  }
  async function open(files, append) {
    if (!files.length) return;
    const token = ++version.current;
    setFeedback("Reading report files");
    try {
      const next = await importReport(files, append ? upload : null);
      if (version.current !== token) return;
      setUpload(next);
      setSelection({dataset: next.manifest.dataset, source: "uploaded", revision: token});
      setFeedback("");
    } catch (e) {
      if (version.current === token) setFeedback(["Report file too large", "No listed report files selected"].includes(e.message)
        ? e.message : "Could not open report files");
    }
  }
  return { dataset, source, upload, report, bundle: importing ? null : current.bundle,
    loading: importing || Boolean(!report && current.loading),
    error: Boolean(!importing && current.error && !isUpload),
    errorStatus: !importing && !isUpload ? current.status ?? null : null, feedback, choose, open,
    changeDataset(value) { choose("auto", value); },
    activeSource: importing ? null : isUpload ? "uploaded" : current.bundle?.source,
  };
}

export function ReportControls({ selection, apiFallback, refresh }) {
  const { t } = useLanguage();
  const { source, dataset, upload, feedback, choose, open } = selection;
  function pick(event, append = false) {
    const files = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = "";
    open(files, append);
  }
  return <div className="report-controls">
    <label className="report-select">{t("Report source")}
      <select value={source} onChange={(e) => choose(e.target.value)}>
        {(dataset === "real" ? ["auto", "final", "draft", "published"] : ["auto", "published"]).map((s) =>
          <option value={s} key={s}>{t(SOURCES[s])}</option>)}
        {upload?.manifest.dataset === dataset && <option value="uploaded">{t(SOURCES.uploaded)}</option>}
      </select>
    </label>
    <span className="source-readout" aria-live="polite">{t(SOURCES[selection.activeSource] ||
      (apiFallback ? SOURCES.api : selection.error ? "Report unavailable" : selection.loading ? "Loading report" : "Report pending"))}</span>
    <div className="report-actions">
      <label className="file-action"><Icon name="file" size={14}/>{t("Open JSON")}
        <input type="file" accept=".json,application/json" onChange={pick}/></label>
      <label className="file-action"><Icon name="folder" size={15}/>{t("Open report folder")}
        <input type="file" webkitdirectory="" multiple onChange={pick}/></label>
      {source === "uploaded" && <label className="file-action">{t("Add report tables")}
        <input type="file" accept=".csv,.png" multiple onChange={(e) => pick(e, true)}/></label>}
      <button type="button" className="refresh-report" onClick={refresh} aria-label={t("Reload report")} title={t("Reload report")}><Icon name="refresh" size={15}/></button>
    </div>
    {(feedback || selection.error) && <p role="status">{t(feedback || "Could not read selected report")}</p>}
    {source === "uploaded" && selection.report?.missing?.some((k) => ["metrics","contrasts","sites"].includes(k)) &&
      <p role="status">{t("Open the report folder or add its published CSV tables to display missing results.")}</p>}
  </div>;
}

export function ReportFigure({ selection }) {
  const { t } = useLanguage();
  const [choice, setChoice] = useState("C");
  const protocols = selection.report?.figureProtocols || [];
  const protocol = protocols.includes(choice) ? choice : protocols[0];
  const file = selection.source === "uploaded" ? selection.upload?.figures["plots/prediction_grid_" + protocol + ".png"] : null;
  const [local, setLocal] = useState(null);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setLocal({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (!protocol) return null;
  const bundle = selection.bundle;
  const url = file && local?.file === file ? local.url : reportFigureUrl(selection.dataset, bundle, protocol);
  return <div className="report-film"><div className="archive-controls"><label>{t("Protocol")} <select value={protocol}
    onChange={(e) => setChoice(e.target.value)}>{protocols.map((p) => <option key={p}>{p}</option>)}</select></label></div>
    {url && url !== failed ? <a href={url} target="_blank" rel="noreferrer" className="report-image">
      <img alt={t("Saved report comparison for protocol {protocol}", { protocol })} src={url} onError={() => setFailed(url)}/></a>
      : <p className="pending-state">{t("Open the report folder to view its saved figure.")}</p>}
    <div className="grid-caption">
      <p>{t("The grid uses the lowest seed and fold shared by all models and aligns examples by patient, TSS and slice.")}</p>
      <p>{t("Slice selection in report.json")}: {t("selection rule not recorded")}. {t(IS_PUBLICATION ? "Published fold examples include their recorded selection notes." : "Per-example records are available in the local fold archive when present.")}</p>
    </div>
  </div>;
}
