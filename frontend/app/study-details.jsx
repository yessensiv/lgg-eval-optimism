"use client";

import { useEffect, useState } from "react";
import { getHealth } from "../lib/api.mjs";
import { IS_PUBLICATION } from "../lib/publication.mjs";
import { SectionHeading } from "./section-ui";
import { useLanguage } from "./language";
import { SitePanel, ShortcutPanel, Provenance } from "./cohort-panels";
import dynamic from "next/dynamic";
import { FoldViewer } from "./fold-viewer";
import { ReportFigure } from "./report-source";
import UploadWorkspace from "./upload-workspace";

const Staircase = dynamic(() => import("./staircase").then(m => m.Staircase));

function Workspace({ refreshKey }) {
  const [attempt, retry] = useState(0);
  const [health, setHealth] = useState({ loading: true });
  useEffect(() => {
    if (IS_PUBLICATION) return;
    const controller = new AbortController();
    setHealth({ loading: true });
    getHealth(controller.signal)
      .then(data => { if (!controller.signal.aborted) setHealth({ data }); })
      .catch(error => { if (!controller.signal.aborted) setHealth({ error: error.message }); });
    return () => controller.abort();
  }, [refreshKey, attempt]);
  return <UploadWorkspace health={health} retry={() => retry(n=>n+1)}/>;
}

function Gallery({ selection, model, archive, refreshKey }) {
  const { t } = useLanguage();
  const [mode, setMode] = useState(archive ? "archive" : "report");
  const hasReport = selection.report?.figureProtocols?.length || selection.source === "uploaded";
  return <section id="case-gallery">
    {hasReport ? <div className="figure-choice">
      {[["report","Report figure"],["archive", IS_PUBLICATION ? "Published fold examples" : "Local fold archive"]].map(([id,label]) =>
        <button key={id} type="button" onClick={() => setMode(id)} aria-pressed={mode === id}>{t(label)}</button>)}
    </div> : null}
    {hasReport && mode === "report"
      ? <><h2>{t("Saved prediction grid")}</h2>{selection.report?.figureProtocols?.length
        ? <ReportFigure selection={selection}/> : <p>{t("No qualitative figure in this report.")}</p>}</>
      : <FoldViewer key={model} dataset={selection.dataset} model={model} refreshKey={refreshKey}/>}
    {IS_PUBLICATION && selection.dataset === "real" && <p className="table-footnote">{t("MRI and reference masks")} ·
      {" "}<a href="https://www.kaggle.com/datasets/mateuszbuda/lgg-mri-segmentation">M. Buda, A. Saha &amp; M. A. Mazurowski</a> ·
      {" "}<a href="https://doi.org/10.7937/K9/TCIA.2016.L4LTD3TK">Pedano et al. / TCIA / TCGA Research Network</a>.
      {" "}{t("Study figures and overlays adapted from these data.")} <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" rel="license">CC BY-NC-SA 4.0</a>.</p>}
  </section>;
}

export default function StudyDetails({ detail, report, model, onModel, index, live, selection, refreshKey }) {
  const { t } = useLanguage();
  const sameCohort = index?.sites?.length && live.data?.index?.sites?.length === index.sites.length &&
    index.sites.every(s => live.data.index.sites.some(other => other.site === s.site && other.n_patients === s.n_patients));
  const audit = sameCohort && (selection.source !== "uploaded" || selection.bundle) ? live.data.audit : null;
  return <>
    {detail === "sites" && <SectionHeading title="Tissue source sites (TSS)" description="Compare results by TSS, an institution proxy."/>}
    {detail === "methods" && <SectionHeading title="Study methods" description="See how the scores and uncertainty were calculated."/>}
    {detail === "contrasts" && <SectionHeading title="Paired comparisons" description="A splits slices and B splits patients. B_matched matches the patient counts in C. C reserves one tissue source site (TSS) for testing. TSS is an institution proxy."/>}
    {["case-gallery","fold-viewer"].includes(detail) && <SectionHeading title="Explore predictions" description="View results by protocol and inspect saved predictions."/>}
    {detail === "workspace" && <Workspace refreshKey={refreshKey}/>}
    {["case-gallery","fold-viewer"].includes(detail) && <Gallery selection={selection} model={model} archive={detail === "fold-viewer"} refreshKey={refreshKey}/>}
    {detail === "contrasts" && <Staircase report={report} model={model} onModel={onModel} loading={selection.loading}/>}
    {detail === "sites" && <><SitePanel index={index} report={report} model={model} loading={live.loading}/>
      <ShortcutPanel audit={audit} dataset={selection.dataset} loading={live.loading}/></>}
    {detail === "methods" && <Provenance data={{ report, index, audit }} dataset={selection.dataset}/>}
  </>;
}
