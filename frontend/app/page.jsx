"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getHealth } from "../lib/api.mjs";
import { MODELS } from "../lib/study.mjs";
import { Provenance, ShortcutPanel, SitePanel } from "./cohort-panels";
import { FoldViewer } from "./fold-viewer";
import Icon from "./ui-icon";
import { LanguageSelect, useLanguage } from "./language";
import { Staircase } from "./staircase";
import { useStudyArtifact } from "./study-ui";
import UploadWorkspace from "./upload-workspace";

const DISCLAIMER = "Research/educational prototype. Not a medical device. Not for diagnosis.";
const COHORTS = { real: "TCGA–LGG cohort", synthetic: "Synthetic fixture" };

function Study({ dataset, refreshKey, refresh }) {
  const { t, integer, diagnostic } = useLanguage();
  const [modelChoice, setModelChoice] = useState("unet");
  const resource = useStudyArtifact(`/study?dataset=${dataset}`, dataset, refreshKey);
  const data = resource.data;
  const index = data?.index;
  const report = data?.report;
  const models = report?.models || Object.keys(MODELS);
  const model = models.includes(modelChoice) ? modelChoice : models[0];
  return <>
    <section className="study-hero" aria-labelledby="study-title">
      <div className="hero-copy">
        <p className="kicker"><span className="journal-rule"/>{t("MRI segmentation study")}</p>
        <h1 id="study-title">{t("Evaluation optimism")}<br/><em>{t("in brain MRI")}</em></h1>
        <p>{t("How does reported segmentation performance change when the split is by slice, patient, or tissue source site (institution proxy)?")}</p>
      </div>
      <div className="cohort-summary">
        <div className="cohort-title"><span className="source-chip">{t(COHORTS[dataset])}</span><span>{t("Cohort index")}</span></div>
        {index ? <dl className="cohort-numbers">
          <div><dt>{t("Patients")}</dt><dd>{integer.format(index.n_patients)}</dd></div>
          <div><dt>{t(dataset === "real" ? "MRI slices" : "Synthetic slices")}</dt><dd>{integer.format(index.n_slices)}</dd></div>
          <div><dt>{t("Sites")}</dt><dd>{integer.format(index.sites.length)}</dd></div>
        </dl> : <p className="cohort-pending" role="status">{t(resource.loading ? "Reading cohort index…" : "Cohort index pending. Run the pipeline to generate.")}</p>}
      </div>
    </section>
    {resource.error && <div className="service-error" role="alert">{diagnostic(resource.error)}
      <button className="text-button" type="button" onClick={refresh}>{t("Retry study data")}</button></div>}
    <div className="analysis-heading">
      <div><span className="status-dot report-dot" data-ready={Boolean(report)}/><span>
        {t(resource.loading ? "Reading evaluation report…" : resource.error ? "Evaluation report unavailable" :
          report ? "Published evaluation report" : "Evaluation report pending")}
      </span></div>
      <label>{t("Study model")} <i className="model-mark" data-model={model}/>
        <select value={model} onChange={(event) => setModelChoice(event.target.value)}>
          {models.map((name) => <option key={name} value={name}>{MODELS[name]}</option>)}
        </select>
      </label>
    </div>
    <div className="overview-grid">
      <Staircase report={report} loading={resource.loading} model={model} error={resource.error ? t("Study report unavailable.") : null}/>
      <FoldViewer key={model} dataset={dataset} model={model} refreshKey={refreshKey}/>
    </div>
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

export default function Page() {
  const { t, language } = useLanguage();
  const router = useRouter();
  const [dataset, setDataset] = useState("real");
  const [refreshKey, setRefreshKey] = useState(0);
  const [health, setHealth] = useState({ loading: true });
  const refresh = () => {
    router.refresh();
    setRefreshKey((key) => key + 1);
  };
  useEffect(() => {
    const controller = new AbortController();
    setHealth({ loading: true });
    getHealth(controller.signal).then((data) => {
      if (!controller.signal.aborted) setHealth({ data });
    }).catch((error) => {
      if (!controller.signal.aborted) setHealth({ error: error.message });
    });
    return () => controller.abort();
  }, [refreshKey]);
  const status = t(health.loading ? "Connecting" : health.data ? "API connected" : "API offline");
  return <div className="dashboard">
    <header className="topbar"><div className="topbar-inner">
      <a className="brand" href="#overview"><span className="brand-mark"><Icon name="layers" size={22}/></span>LGG Evaluation Study</a>
      <nav className="topbar-nav" aria-label={t("Main navigation")}><a href="#study-metrics">{t("Overview")}</a>
        <a href="#sites">{t("Sites & audit")}</a><a href="#workspace">{t("Workspace")}</a><a href="#methods">{t("Methods")}</a></nav>
      <div className="header-tools">
        <LanguageSelect/>
        <label className="cohort-selector"><span className="sr-only">{t("Study data")}</span><select value={dataset}
          onChange={(e) => setDataset(e.target.value)}>{Object.entries(COHORTS).map(([key, name]) =>
            <option key={key} value={key}>{t(name)}</option>)}</select></label>
        <button type="button" className="health-pill" onClick={refresh}
          data-state={health.loading ? "loading" : health.data ? "online" : "offline"}
          aria-label={`${status}. ${t("Refresh service status")}.`}><span className="status-dot"/>{status}<Icon name="refresh" size={13}/></button>
      </div>
    </div></header>
    <aside className="disclaimer-banner" aria-label={t("Research use disclaimer")}><Icon name="info" size={14}/>{language === "en" ? <span>{DISCLAIMER}</span> : <span title={DISCLAIMER}>{t(DISCLAIMER)}</span>}</aside>
    <main id="overview" className="page-content">
      <Study key={dataset} dataset={dataset} refreshKey={refreshKey} refresh={refresh}/>
      <UploadWorkspace health={health}/>
    </main>
  </div>;
}
