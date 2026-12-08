"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { motion, MotionConfig } from "framer-motion";
import { BrainCircuit, ScanLine } from "lucide-react";
import { getHealth } from "../lib/api.mjs";
import { MODELS } from "../lib/study.mjs";
import { SECTIONS, sectionFromHash } from "../lib/sections.mjs";
import { REPOSITORY, SOURCE_FILES } from "../lib/source-catalog.mjs";
import { IS_PUBLICATION } from "../lib/publication.mjs";
import { CodeExplorer } from "./code-explorer";
import { DataSection } from "./data-section";
import { ArchitectureSection, RationaleSection } from "./model-sections";
import { ReportSection } from "./report-section";
import { ReportControls, ReportFigure, useReportSelection } from "./report-source";
import { SectionNav } from "./section-ui";
import { CohortSwitch, StudyHero } from "./overview";
import { Provenance, ShortcutPanel, SitePanel } from "./cohort-panels";
import { FoldViewer } from "./fold-viewer";
import Icon from "./ui-icon";
import { LanguageSelect, useLanguage } from "./language";
import { Staircase } from "./staircase";
import { useStudyArtifact } from "./study-ui";
import UploadWorkspace from "./upload-workspace";

const DISCLAIMER = "Research/educational prototype. Not a medical device. Not for diagnosis.";

function Study({ dataset, refreshKey, refresh, resource, data, selection, visible }) {
  const { t, diagnostic } = useLanguage();
  const [modelChoice, setModelChoice] = useState("unet");
  const [imageMode, setImageMode] = useState("report");
  const index = data?.index;
  const report = data?.report;
  const models = report?.models || Object.keys(MODELS);
  const model = models.includes(modelChoice) ? modelChoice : models[0];
  const figures = selection.report?.figureProtocols?.length > 0;
  return <>
    <StudyHero report={report} index={index} model={model} dataset={dataset} refreshKey={refreshKey}
      archive={Boolean(selection.bundle || (selection.source === "auto" && report && !selection.report))}
      openArchive={()=>setImageMode("archive")}/>
    {resource.error && <div className="service-error" role="alert">{diagnostic(resource.error)}
      <button className="text-button" type="button" onClick={refresh}>{t("Retry study data")}</button></div>}
    <Staircase active={visible} report={report} loading={resource.loading} model={model} onModel={setModelChoice}
      error={resource.error ? t("Study report unavailable.") : null}/>
    <section id="case-gallery" className="case-gallery">
        {(figures || selection.source === "uploaded") && <div className="figure-choice">{[["report","Report figure"],["archive",IS_PUBLICATION ? "Published fold examples" : "Local fold archive"]].map(([id,label])=>
          <button type="button" key={id} aria-pressed={imageMode===id} onClick={()=>setImageMode(id)}>{t(label)}</button>)}</div>}
        {(figures || selection.source === "uploaded") && imageMode==="report" ? <section className="figure-card">
          <div className="card-intro"><p className="kicker">{t("Qualitative comparison")}</p><h2>{t("Saved prediction grid")}</h2></div>
          {figures ? <ReportFigure selection={selection}/> : <p className="card-state">{t("No qualitative figure in this report.")}</p>}
        </section> : <FoldViewer key={model} dataset={dataset} model={model} refreshKey={refreshKey}/>}
        {IS_PUBLICATION && dataset === "real" && (selection.source !== "uploaded" || selection.bundle || imageMode === "archive") &&
          <p className="table-footnote">{t("MRI and reference masks")} · <a href="https://www.kaggle.com/datasets/mateuszbuda/lgg-mri-segmentation">M. Buda, A. Saha &amp; M. A. Mazurowski</a> · <a href="https://doi.org/10.7937/K9/TCIA.2016.L4LTD3TK">Pedano et al. / TCIA / TCGA Research Network</a>.
            {" "}{t("Study figures and overlays adapted from these data.")} <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" rel="license">CC BY-NC-SA 4.0</a>.</p>}
    </section>
    <section className="cohort-section" id="sites" aria-labelledby="cohort-title">
      <div className="section-intro"><div><p className="kicker">{t("Cohort evidence")}</p>
        <h2 id="cohort-title">{t("Sites & shortcut signals")}</h2></div></div>
      <div className="cohort-grid">
        <SitePanel index={index} report={report} model={model} loading={resource.loading}/>
        <ShortcutPanel audit={data?.audit} dataset={dataset} loading={resource.loading}/>
      </div>
    </section>
    <Provenance data={data} dataset={dataset}/>
  </>;
}

function subscribeHash(listener) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export default function Page() {
  const { t, language } = useLanguage();
  const router = useRouter();
  const [refreshKey, setRefreshKey] = useState(0);
  const selection = useReportSelection(refreshKey);
  const { dataset } = selection;
  const live = useStudyArtifact(`/study?dataset=${dataset}`, dataset, refreshKey);
  const fallback = selection.source === "auto" && !selection.report && !selection.loading && !selection.error;
  const report = selection.report || (fallback && live.data?.report
    ? { ...live.data.report, dataset, index: live.data.index } : null);
  const index = report?.index || (fallback ? live.data?.index : null);
  const sameCohort = index?.sites?.length && live.data?.index?.sites?.length === index.sites.length &&
    index.sites.every((s) => live.data.index.sites.some((other) => other.site === s.site && other.n_patients === s.n_patients));
  const data = { report, index, audit: sameCohort && (selection.source !== "uploaded" || selection.bundle) ? live.data.audit : null };
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => "");
  const section = sectionFromHash(hash);
  const requestedFile = new URLSearchParams(hash.split("?")[1]).get("file");
  const file = SOURCE_FILES.includes(requestedFile) ? requestedFile : SOURCE_FILES[0];
  useEffect(() => {
    if (!hash) return;
    const anchor = document.getElementById(hash.slice(1).split("?")[0]);
    if (section === "evaluation" && anchor && !["#evaluation", "#overview"].includes(hash)) anchor.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [hash, section]);
  const [health, setHealth] = useState({ loading: true });
  const refresh = () => {
    if (!IS_PUBLICATION) router.refresh();
    setRefreshKey((key) => key + 1);
  };
  useEffect(() => {
    if (IS_PUBLICATION) return;
    const controller = new AbortController();
    setHealth({ loading: true });
    getHealth(controller.signal).then((data) => {
      if (!controller.signal.aborted) setHealth({ data });
    }).catch((error) => {
      if (!controller.signal.aborted) setHealth({ error: error.message });
    });
    return () => controller.abort();
  }, [refreshKey]);
  const status = t(IS_PUBLICATION ? "Published edition" : health.loading ? "Connecting" : health.data ? "API connected" : "API offline");
  return <MotionConfig reducedMotion="user"><div className="dashboard">
    <header className="topbar"><div className="topbar-inner">
      <a className="brand" href="#overview"><span className="brand-mark"><BrainCircuit size={23}/></span>LGG Evaluation Study</a>
      <CohortSwitch report={report} dataset={dataset} changeDataset={selection.changeDataset}/>
      <div className="header-tools">
        <a className="workspace-shortcut" href="#workspace"><ScanLine size={15}/>{t("Workspace")}</a>
        <LanguageSelect/>
        <button type="button" className="health-pill" onClick={refresh}
          data-state={IS_PUBLICATION ? "online" : health.loading ? "loading" : health.data ? "online" : "offline"}
          title={status} aria-label={`${status}. ${t(IS_PUBLICATION ? "Reload report" : "Refresh service status")}.`}><span className="status-dot"/>
          <span className="health-full">{status}</span><span className="health-short">{IS_PUBLICATION ? "Pages" : "API"}</span><Icon name="refresh" size={13}/></button>
      </div>
    </div><SectionNav sections={SECTIONS} active={section}/></header>
    <aside className="disclaimer-banner" aria-label={t("Research use disclaimer")}><Icon name="info" size={14}/>{language === "en" ? <span>{DISCLAIMER}</span> : <span title={DISCLAIMER}>{t(DISCLAIMER)}</span>}</aside>
    <main id="overview" className="page-content">
      <ReportControls selection={selection} apiFallback={fallback && Boolean(report)} refresh={refresh}/>
      <div hidden={section !== "evaluation"} id="evaluation">
        <Study key={dataset} visible={section === "evaluation"} dataset={dataset} refreshKey={refreshKey} refresh={refresh} data={data} selection={selection}
          resource={{loading: selection.loading || (fallback && live.loading), error: fallback ? live.error : null}}/>
        {IS_PUBLICATION ? <section id="workspace" className="figure-card" aria-labelledby="workspace-title">
          <div className="card-intro"><h2 id="workspace-title">{t("Segmentation workspace")}</h2>
            <p>{t("Explore saved predictions above. To segment your own MRI, run the local workspace with its model checkpoints.")}</p></div>
          <a className="action-link" href={REPOSITORY + "#dashboard"}>{t("Local setup instructions")} ↗</a>
        </section> : <UploadWorkspace health={health}/>}
      </div>
      {section !== "evaluation" && <motion.div key={section} className="section-entry"
        initial={{opacity:0.7,y:8}} animate={{opacity:1,y:0}} transition={{duration:0.23}}>
      {section === "data" && <DataSection report={report} index={index}/>}
      {section === "architectures" && <ArchitectureSection report={report}/>}
      {section === "rationale" && <RationaleSection report={report}/>}
      {section === "code" && <CodeExplorer file={file} onFile={(next)=>{window.location.hash="code?file="+next;}}/>}
      {section === "report" && <ReportSection report={report}/>}
      </motion.div>}
    </main>
  </div></MotionConfig>;
}
