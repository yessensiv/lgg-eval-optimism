"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { SECTIONS, sectionFromHash } from "../lib/sections.mjs";
import { SOURCE_FILES } from "../lib/source-catalog.mjs";
import { overviewData, reportSeedScope, seedScope } from "../lib/overview-data.mjs";
import { PresentationLauncher } from "./presentation-launcher";
import { IndexShell } from "./index-shell";
import { Overview } from "./overview";
import { useLanguage } from "./language";
import { useReportSelection } from "./report-source";
import { useStudyArtifact } from "./study-ui";

const DataSection = dynamic(() => import("./data-section").then(m => m.DataSection));
const ArchitectureSection = dynamic(() => import("./model-sections").then(m => m.ArchitectureSection));
const RationaleSection = dynamic(() => import("./model-sections").then(m => m.RationaleSection));
const CodeExplorer = dynamic(() => import("./code-explorer").then(m => m.CodeExplorer));
const ReportSection = dynamic(() => import("./report-section").then(m => m.ReportSection));
const StudyDetails = dynamic(() => import("./study-details"));
const ScientificCharts = dynamic(() => import("./scientific-charts"));
const detailIds = ["charts", "workspace", "case-gallery", "fold-viewer", "sites", "methods", "contrasts"];

function subscribeHash(update) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

export default function StudyDashboard({ initialResource = null }) {
  const { t } = useLanguage();
  const [refreshKey, setRefreshKey] = useState(0);
  const [protocol, setProtocol] = useState("A");
  const [folds, setFolds] = useState({});
  const [patient, setPatient] = useState(null);
  const [model, setModel] = useState("unet");
  const selection = useReportSelection(refreshKey, initialResource);
  const fallback = selection.source === "auto" && !selection.report && !selection.loading && !selection.error;
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => "");
  const [anchor, query] = hash.slice(1).split("?");
  const section = sectionFromHash(hash);
  const detail = detailIds.includes(anchor);
  const charts = anchor==="charts" || anchor==="contrasts";
  const live = useStudyArtifact("/study?dataset=" + selection.dataset, selection.dataset, refreshKey,
    fallback || ["sites", "methods"].includes(anchor));
  const apiReport = fallback && live.data?.report;
  const report = selection.report || (apiReport ? { ...apiReport, dataset: selection.dataset, index: live.data.index } : null);
  const index = report?.index || (fallback ? live.data?.index : null);
  const hasUploadedTables = selection.source === "uploaded" && Object.keys(selection.upload?.tables || {}).length > 0;
  const source = hasUploadedTables ? "uploaded" : selection.bundle?.source || (apiReport ? "api" : selection.activeSource);
  const digest = hasUploadedTables ? selection.upload.digest : selection.bundle?.digest;
  const view = overviewData(report, source, model, { error: selection.error });
  const scope = seedScope(view.seeds, t);
  const busy = Boolean(selection.loading || (fallback && live.loading));
  const refresh = () => setRefreshKey(key => key + 1);
  const requested = new URLSearchParams(query).get("file");
  const file = SOURCE_FILES.includes(requested) ? requested : SOURCE_FILES[0];

  useEffect(() => {
    if (anchor === "study-metrics") document.getElementById("study-metrics")?.scrollIntoView();
    else window.scrollTo({top:0,behavior:"instant"});
  }, [anchor]);

  const overviewBadgeScope = view.seeds.length === 1 ? `seed ${view.seeds[0]}` : scope;
  const railScope = section === "evaluation" && !detail ? overviewBadgeScope : reportSeedScope(report, t);
  const next = SECTIONS[SECTIONS.findIndex(([key])=>key===section) + 1];
  const nextLink = detail ? (anchor==="workspace" ? ["study-metrics","Study results"] : ["workspace","MRI segmentation"]) :
    next ? next.slice(1) : ["workspace","MRI segmentation"];
  return <IndexShell presentation={<PresentationLauncher report={report} view={view} digest={digest} busy={busy}
    onModel={setModel} initialFold={folds[protocol] ?? 0}/>} workspace={anchor === "workspace"} section={section} selection={selection} scopeLabel={railScope}
    refresh={refresh} apiFallback={Boolean(apiReport)} busy={busy}>
    {section === "evaluation" && !detail &&
      <Overview protocol={protocol} onProtocol={setProtocol} report={report} view={view} scope={scope} onModel={setModel} busy={busy}
        errorStatus={selection.errorStatus} retry={refresh} apiError={fallback && live.error}/>}
    {(!charts && (detail || section !== "evaluation")) && <div className="lab-path"><a href="#overview">← {t("Overview")}</a><a href={"#"+nextLink[0]}>{t(nextLink[1])} →</a></div>}
    {charts && <div className="study-chapter">
      <ScientificCharts report={report} digest={digest} busy={busy} view={view} model={model} onModel={setModel}
        offline={!busy && !report && !selection.error && selection.dataset==="real" && selection.source==="auto"}
        initialPlot={anchor==="contrasts"?"forest":new URLSearchParams(query).get("plot")}
        protocol={protocol} onProtocol={setProtocol} patient={patient} onPatient={setPatient}
        fold={folds[protocol] ?? 0} onFold={n=>setFolds(prev=>({...prev,[protocol]:n}))}/>
    </div>}
    {detail && !charts && <div className="study-chapter" key={anchor}><StudyDetails key={anchor} detail={anchor} report={report}
      model={view.model || model} selection={selection} index={index} live={live} refreshKey={refreshKey}/></div>}
    {section !== "evaluation" && <div className="study-chapter" id={section}>
      {section === "data" && <DataSection report={report} index={index} digest={digest} view={view} busy={busy}
        protocol={protocol} onProtocol={setProtocol} onModel={setModel} patient={patient} onPatient={setPatient}
        fold={folds[protocol] ?? 0} onFold={n=>setFolds(prev=>({...prev,[protocol]:n}))}/>}
      {section === "architectures" && <ArchitectureSection report={report} digest={digest}/>}
      {section === "rationale" && <RationaleSection report={report} source={source}/>}
      {section === "report" && <ReportSection report={report} source={source}/>}
      {section === "code" && <CodeExplorer file={file} onFile={next => {window.location.hash = "code?file=" + next;}}/>}
    </div>}
    {(detail || section !== "evaluation") && <a className="lab-next" href={"#"+nextLink[0]}><span>{t("Next section")}</span>{t(nextLink[1])} <b>→</b></a>}
  </IndexShell>;
}
