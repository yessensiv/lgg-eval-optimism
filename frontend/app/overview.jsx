"use client";

import { Atlas } from "./atlas";
import { ChartNoAxesCombined, ScanLine, ArrowUpRight, Layers3, Network, GitCompare, BookOpen, Code2, FileDown, Hospital, Images } from "lucide-react";
import { PAGES_BASE } from "../lib/publication.mjs";
import { formatHolm, hasContrastInterval, sourceLabel } from "../lib/overview-data.mjs";
import { cohortUnits } from "../lib/overview-messages.mjs";
import { MODELS, PROTOCOLS } from "../lib/study.mjs";
import { useLanguage } from "./language";
import { ProtocolScale } from "./protocol-scale";

const protocolPaths = {
  A: "M2 7h9m3 0h4M2 11h4m3 0h9M2 15h9m3 0h4",
  B: "M2 5h6v11H2zM12 5h6v11h-6zM3 9h4m6 3h4",
  B_matched: "M2 5h6v10H2zM12 5h6v10h-6zM4 8h2m-2 4h2m8-4h2m-2 4h2",
  C: "M2 4h8v12H2zM4 7h4m-4 3h4m5-4h5v9h-5z",
};

function ProtocolGlyph({ protocol }) {
  return <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
    <path d={protocolPaths[protocol]} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/>
  </svg>;
}

function SourceLine({ view, index, scope, busy, errorStatus }) {
  const { t, integer, language } = useLanguage();
  const source = busy ? t("Loading report") : sourceLabel(view.state, t);
  const plurals = new Intl.PluralRules(language);
  const counts = [["patients", index?.n_patients], ["slices", index?.n_slices]]
    .filter(([, value]) => Number.isFinite(value))
    .map(([key, value]) => {
      const forms = cohortUnits[language][key];
      return integer.format(value) + " " + (forms[plurals.select(value)] || forms.other);
    });
  return <header className="ov-running">
    <div className="ov-run-context" aria-label={[source, scope].filter(Boolean).join(", ")}>
      <span className="ov-run-source"><i aria-hidden="true"/>{source}
        {view.state === "error" && Number.isInteger(errorStatus) && <> · HTTP {errorStatus}</>}
      </span>
      {counts.length > 0 && <span className="ov-run-counts">n = {counts.join(" · ")}</span>}
      {scope && <span className="ov-run-seed">{scope}</span>}
    </div>
  </header>;
}

function Interval({ contrast }) {
  const { t, percent, points } = useLanguage();
  const { low, high, points: estimate, includesZero, confidence } = contrast;
  const min = Math.min(low, estimate);
  const max = Math.max(high, estimate);
  // Percentile intervals may exclude their own point estimate.
  const position = value => max === min ? 50 : 100 * (value - min) / (max - min);
  return <div className="ov-ci" data-neutral={includesZero}>
    <div className="ov-ci-heading">
      <span>{percent(confidence)} {t("Bootstrap CI")}</span>
      <b>{points(low)} <span>…</span> {points(high)}</b>
    </div>
    <div className="ov-ci-ruler" aria-hidden="true">
      <span className="ov-ci-track"/>
      <span className="ov-ci-span" style={{left: position(low) + "%", right: (100 - position(high)) + "%"}}/>
      <i className="ov-ci-dot" style={{left: position(estimate) + "%"}}/>
    </div>
  </div>;
}

function Finding({ report, view, scope, busy, retry, apiError, onModel, errorStatus, protocol, onProtocol }) {
  const { t, language, points, integer, diagnostic, percent } = useLanguage();
  const c = view.contrast;
  const holm = formatHolm(c?.pHolm, language);
  const hasEstimate = Number.isFinite(c?.points);
  const hasInterval = hasContrastInterval(c);
  const higher = report?.dataset === "real" && hasInterval && c.low > 0 && c.points > 0;
  const lower = report?.dataset === "real" && hasInterval && c.high < 0 && c.points < 0;
  const title = higher ? "Dice is higher under the slice split."
    : lower ? "Dice is lower under the slice split." : "How does Dice differ between A and B?";
  return <>
    <section className="ov-hero">
      <Atlas/>
      <div className="ov-intro">
        <div className="lab-eyebrow"><i/>TCGA–LGG　/　{t("Evaluation study")}</div>
        <h1>{t("Glioma segmentation on MRI")}</h1>
        {hasEstimate ? <div className="ov-headline">
          <span>{[MODELS[view.model] || view.model, sourceLabel(view.state, t), scope].filter(Boolean).join(" · ")}</span>
          <strong>A − B <b data-neutral={!hasInterval || c.includesZero}>{points(c.points)}</b> {t("Dice points")}</strong>
          {hasInterval && <span>{percent(c.confidence)} {t("Bootstrap CI")} [{points(c.low)} … {points(c.high)}]</span>}
          <span>{t("Slice leakage")}</span>
        </div> : <p>{t("See how a model marks a region on MRI. Compare its prediction with the reference mask, then explore how we measured accuracy.")}</p>}
        <div className="ov-actions">
          <a href="#workspace"><ScanLine size={18}/>{t("MRI segmentation")}</a>
          <a href="#study-metrics">{t("Compare protocols")}<span aria-hidden="true">↓</span></a>
        </div>
      </div>
    </section>
    <div className="results-heading" id="study-metrics">
      <SourceLine view={view} index={report?.index} scope={scope} busy={busy} errorStatus={errorStatus}/>
      <div className="result-lead">
        <h2>{t(title)}</h2>
        <p>{t("A can put slices from one patient in both training and test. B keeps each patient in one split.")}</p>
      </div>
      <div className="ov-findings">
      <section className="ov-kpi" aria-label={t("Slice leakage")} aria-live="polite">
        <div className="ov-kpi-head">
          <div className="ov-kpi-title"><h2>{t("Paired contrast")}</h2></div>
          {view.model && <span className="ov-model" data-model={view.model}>
            <i aria-hidden="true"/>{MODELS[view.model] || view.model}
          </span>}
        </div>
        <p className="ov-gap">A − B <span>{t("Slice leakage")}</span></p>
        {hasEstimate ? <>
          <div className="ov-estimate" data-neutral={!hasInterval || c.includesZero}>
            <strong>{points(c.points)}</strong><span>{t("Dice points")}</span>
          </div>
          {hasInterval && <Interval contrast={c}/>}
          <div className="ov-kpi-detail">
            {c.familySize && Number.isFinite(c.pHolm) && <span title={t("Holm p")}>p<sub>Holm</sub>{holm.startsWith("<") ? " " : " = "}<b>{holm}</b></span>}
            {Number.isInteger(c.familySize) && <span>{t("family = {count}", {count: integer.format(c.familySize)})}</span>}
          </div>
          {Number.isFinite(c.pairedPatients) && <p className="ov-paired-n">
            {t("{count} paired patients", {count: integer.format(c.pairedPatients)})}
          </p>}
          {hasInterval && c.includesZero && <p className="ov-interval-note">{t("The interval includes zero.")}</p>}
        </> : <div className="ov-empty" role={view.state === "error" ? "alert" : "status"}>
          <p>{t(busy ? "Reading study artifacts…" : view.state === "error" ? "Could not read selected report" :
            report ? "The selected report has no paired A − B estimate." : "Run the pipeline to generate.")}</p>
          {apiError && <small>{diagnostic(apiError)}</small>}
          {(apiError || view.state === "error") && <button type="button" onClick={retry}>{t("Reload report")}</button>}
        </div>}
        {hasEstimate && <a className="ov-more" href="#contrasts">{t("See paired comparisons")} <span aria-hidden="true">↗</span></a>}
      </section>
      <ProtocolScale report={report} view={view} onModel={onModel} protocol={protocol} onProtocol={onProtocol}/>
      </div>
    </div>
  </>;
}

function ProtocolStrip({ view, protocol }) {
  const { t, score, points } = useLanguage();
  const baseline = view.staircase.find(r => r.protocol === "B")?.dice;
  return <section className="ov-strip" aria-labelledby="ov-strip-title">
    <header><h2 className="ov-kicker" id="ov-strip-title">{t("Patient-level pooled Dice")}</h2>
      <span>{t("Change from B in Dice points")}</span>
    </header>
    <dl className="ov-cells">
      {PROTOCOLS.map(({key, label}, i) => {
        const value = view.staircase[i]?.dice;
        const delta = Number.isFinite(baseline) && Number.isFinite(value) ? 100 * (value - baseline) : null;
        return <div className="ov-cell" key={key} data-current={protocol===key}>
          <dt><b>{key}</b><span>{t(label)}</span><ProtocolGlyph protocol={key}/></dt>
          <dd><strong>{score(value)}</strong>
            {Number.isFinite(delta) && <small data-gap={key === "A" && delta !== 0}>
              <span>Δ B</span> {points(delta)}
            </small>}
          </dd>
        </div>;
      })}
    </dl>
  </section>;
}

const related = [
  ["case-gallery", "Explore predictions", "View results by protocol and inspect saved predictions.", Images],
  ["data","MRI dataset","See how we grouped patients and prepared slices.",Layers3],
  ["architectures","Architectures","Follow a slice through each network.",Network],
  ["rationale","Model rationale","Find out what changes between the three models.",GitCompare],
  ["sites","Tissue source sites (TSS)","Compare results by TSS, an institution proxy.",Hospital],
  ["methods","Study methods","See how the scores and uncertainty were calculated.",BookOpen],
  ["code","Code Explorer","Browse the files behind the experiments.",Code2],
  ["report","Report & Export","Download tables or save the report as a PDF.",FileDown],
];

export function Overview({ report, view, scope, onModel, busy, errorStatus, retry, apiError, protocol, onProtocol }) {
  const { t } = useLanguage();
  return <article id="overview" className="study-overview">
    <Finding {...{report, view, scope, onModel, busy, errorStatus, retry, apiError, protocol, onProtocol}}/>
    <a className="sc-launch" href="#charts"><ChartNoAxesCombined size={21}/>{t("Scientific charts")} <ArrowUpRight size={19}/></a>
    <ProtocolStrip view={view} protocol={protocol}/>
    {report?.dataset === "real" && <a className="cohort-link" href="#data">{t("Explore the cohort split")} · {protocol} ↗</a>}
    <section className="lab-read">
      <h2>{t("How to read the results")}</h2>
      <div>
        <details><summary>Dice</summary><p>{t("Dice measures overlap with the reference. 1 means a perfect match, 0 means no overlap.")}</p></details>
        <details><summary>{t("What is a protocol?")}</summary><p>{t("A splits slices and B splits patients. B_matched matches the patient counts in C. C reserves one tissue source site (TSS) for testing. TSS is an institution proxy.")}</p></details>
        <a href="#methods">{t("Study methods")} ↗</a>
      </div>
    </section>
    <footer className="lab-directory">
      <h2>{t("Study guide")}</h2>
      <nav aria-label={t("Study records")}>
        <a className="lab-feature" href="#workspace">
          <div><ScanLine size={22}/><h3>{t("MRI segmentation")}</h3>
            <p>{t("Move the divider to see what the model marked. Switch models to compare their masks on the same slice.")}</p>
            <strong>{t("Open viewer")} <ArrowUpRight size={16}/></strong>
          </div>
          <img src={PAGES_BASE+"/atlas/case-2-original.png"} loading="lazy" alt={t("Original FLAIR")}/>
        </a>
        {related.map(([id,label,desc,Icon])=><a className="lab-link" href={"#"+id} key={id}>
          <Icon size={21}/><div><h3>{t(label)}</h3><p>{t(desc)}</p></div><ArrowUpRight size={17}/>
        </a>)}
      </nav>
    </footer>
  </article>;
}
