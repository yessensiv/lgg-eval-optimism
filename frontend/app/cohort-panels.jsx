"use client";

import { validSeed } from "../lib/overview-data.mjs";
import { useState } from "react";
import { useLanguage } from "./language";
import { auditPermutations } from "../lib/study.mjs";
import { ModelLabel, Pending, ProtocolLabel, useDashboardRecords } from "./study-ui";

export function SitePanel({ index, report, model, loading }) {
  const { t, integer, percent, score, pairSeparator } = useLanguage();
  const sites = index?.sites || [];
  const lowSites = sites.filter((s) => s.low_n);
  return <section className="figure-card site-panel" aria-labelledby="site-title">
    <div className="card-intro">
      <p className="kicker">{t("Tissue source site (TSS), an institution proxy")}</p>
      <div className="card-title-line"><h2 id="site-title">{t("Performance by TSS")}</h2>
        <span className="site-context"><ModelLabel name={model}/><ProtocolLabel name="C"/></span></div>
      <p>{t("Each test patient has equal weight within a TSS group. Intervals use patient resampling.")}</p>
    </div>
    {sites.length ? <><div className="table-scroll" tabIndex={0} role="region" aria-label={t("Results for held-out TSS groups")}>
      <table><thead><tr><th>{t("TSS")}</th><th>{t("Patients")}</th><th>{t("Slices")}</th><th>{t("Patient-level pooled Dice")}</th><th>{t("Interval")}</th></tr></thead>
        <tbody>{sites.map((site) => {
          const outcome = report?.sites.find((r) => r.site === site.site && r.model === model);
          return <tr key={site.site}><th scope="row"><span className="site-name">{site.site}</span>
            {site.low_n && <span className="low-n">{t("low n")}</span>}</th>
            <td>{integer.format(site.n_patients)}</td><td>{Number.isFinite(site.n_slices) ? integer.format(site.n_slices) : "—"}</td>
            <td>{score(outcome?.mean_patient_dice)}</td>
            <td>{site.low_n ? t("Descriptive") : Number.isFinite(outcome?.ci_low) && Number.isFinite(outcome?.ci_high)
              ? `${percent(outcome.confidence_level)} [${score(outcome.ci_low)}${pairSeparator}${score(outcome.ci_high)}]` : "—"}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {!report && <p className="table-footnote">{t("TSS scores await the protocol C report.")}</p>}
      {lowSites.length > 0 && <p className="small-site-note"><span className="low-n">{t("low n")}</span>
        {lowSites.map((site) => `${site.site} (${t("patients: {count}", { count: integer.format(site.n_patients) })})`).join(", ")}.
        {" "}{t("Small TSS groups contribute to the pooled estimate. Their individual results are descriptive.")}</p>}
    </> : <div className="card-state"><Pending loading={loading}>{t("The cohort index is pending. Run the pipeline to generate.")}</Pending></div>}
  </section>;
}

const REGION = { full: "Full image", tumor_zeroed: "Tumor zeroed", mask_only: "Mask only" };
const NORMALIZATION = { raw: "raw intensity", per_slice: "per slice", per_patient: "per patient", none: "shape" };
const CLASSIFIER = { nearest_centroid: "Nearest centroid", logistic_regression: "Logistic regression" };

export function ShortcutPanel({ audit, dataset, loading }) {
  const { t, integer, percent, permutationProbability } = useLanguage();
  const records = useDashboardRecords();
  const permutations = auditPermutations(audit?.meta, records?.audits[dataset]);
  const [choice, setChoice] = useState("");
  const [seedChoice, setSeedChoice] = useState("");
  const rows = audit?.rows || [];
  const classifiers = [...new Set(rows.map((r) => r.classifier))];
  const classifier = classifiers.includes(choice) ? choice : classifiers[0];
  const seeds = [...new Set(rows.filter((r) => r.classifier === classifier && validSeed(r.seed)).map((r) => String(r.seed)))];
  const seed = seeds.includes(seedChoice) ? seedChoice : seeds[0];
  const series = rows.filter((r) => r.classifier === classifier && (seed === undefined || String(r.seed) === seed));
  const exclusions = audit?.sites.filter((s) => !s.eligible).map((s) => s.site) || [];
  return <section className="figure-card audit-panel" aria-labelledby="audit-title">
    <div className="card-intro">
      <p className="kicker">{t("Independent cohort audit")}</p>
      <h2 id="audit-title">{t("TSS shortcut audit")}</h2>
      <p>{t("Can image features predict the TSS code? Balanced accuracy weights each eligible TSS group equally.")}</p>
    </div>
    {series.length ? <>
      <div className="audit-controls">
        <label>{t("Classifier")} <select value={classifier} onChange={(e) => setChoice(e.target.value)}>
          {classifiers.map((c) => <option key={c} value={c}>{t(CLASSIFIER[c] || c)}</option>)}
        </select></label>
        {seed !== undefined && <label>{t("seed")} <select value={seed} onChange={(e) => setSeedChoice(e.target.value)}>
          {seeds.map((s) => <option key={s}>{s}</option>)}
        </select></label>}
      </div>
      <div className="audit-legend"><span><i/>{t("Observed")}</span><span><i/>{t("Chance")} {percent(series[0].chance)}</span></div>
      <div className="table-scroll" tabIndex={0} role="region" aria-label={t("Shortcut audit by feature set")}>
        <table className="audit-table"><thead><tr><th>{t("Feature set")}</th><th>{t("Balanced accuracy")}</th><th>{t("Holm")} <i>p</i> · {t("family = {count}", {count: series.length})}</th></tr></thead>
          <tbody>{series.map((r) => <tr key={r.region + r.normalization}>
            <th scope="row">{t(REGION[r.region] || r.region)}<small>{t(NORMALIZATION[r.normalization] || r.normalization)}</small></th>
            <td><div className="audit-value"><span className="audit-track" aria-hidden="true">
              <span style={{ width: `${r.balanced_accuracy * 100}%` }}/><i style={{ left: `${r.chance * 100}%` }}/>
            </span>{percent(r.balanced_accuracy)}</div></td><td>{seed === undefined ? "—" : permutationProbability(r.p_holm, permutations, series.length)}</td>
          </tr>)}</tbody></table>
      </div>
      <p className="table-footnote">{t("Eligible patients: {count}.", { count: integer.format(series[0].n_patients) })}{" "}
        {permutations && seed !== undefined ? t("For this classifier and seed, the Holm correction covers {settings} feature settings. Number of permutations: {count}.", {
          settings: integer.format(series.length), count: integer.format(permutations),
        }) : t("The permutation count for this audit could not be verified.")}
        {exclusions.length > 0 && " " + t("Excluded TSS codes: {sites}.", { sites: exclusions.join(", ") })}</p>
    </> : <div className="card-state"><Pending loading={loading}>{t("The TSS classification audit is pending. Run the pipeline to generate.")}</Pending></div>}
  </section>;
}

function Metadata({ title, data, children }) {
  const { t, date } = useLanguage();
  const observed = (Array.isArray(data?.seed) ? data.seed : [data?.seed]).filter(validSeed);
  return <div className="meta-group"><h3>{t(title)}</h3>
    {data ? <dl>
      {data.date_utc && <><dt>{t("Recorded (UTC)")}</dt><dd><time dateTime={data.date_utc}>{date(data.date_utc)}</time></dd></>}
      {data.git_hash && <><dt>{t("Revision")}</dt><dd title={data.git_hash}><code>{data.git_hash.slice(0, 12)}</code>
        {data.git_dirty === true && " · " + t("uncommitted changes")}</dd></>}
      {observed.length > 0 && <><dt>{t(observed.length > 1 ? "Analysis seeds" : "Analysis seed")}</dt>
        <dd>{observed.join(", ")}</dd></>}
      {children}
    </dl> : <p>{t("Awaiting the run manifest.")}</p>}
  </div>;
}

export function Provenance({ data, dataset }) {
  const { t } = useLanguage();
  const report = data?.report?.meta;
  const verification = report?.verification;
  return <section id="methods" className="figure-card methods" aria-labelledby="methods-title">
    <details open><summary><div><span className="kicker">{t("Reproducibility")}</span><h2 id="methods-title">{t("Methods & provenance")}</h2></div>
      <span className="disclosure-arrow" aria-hidden="true">⌄</span></summary>
      <div className="methods-body">
        <p>{t("Study data")}: <strong>{t(dataset === "real" ? "TCGA–LGG MRI cohort" : "Synthetic fixture")}</strong>.{" "}
          {t("Validation selects the checkpoint and threshold. For each patient and seed, Dice pools pixel counts across held-out slices. The report averages these scores across seeds for each patient, then across patients. Intervals resample patients conditional on the fitted models.")}</p>
        <div className="metadata-grid"><Metadata title="Cohort index" data={data?.index?.meta}/>
          <Metadata title="Evaluation report" data={report}>
            {report?.presets && <><dt>{t("Presets")}</dt><dd>{report.presets.join(", ")}</dd></>}
            {report?.normalization && <><dt>{t("Normalization")}</dt><dd>{report.normalization}</dd></>}
          </Metadata>
          <Metadata title="Shortcut audit" data={data?.audit?.meta}/>
        </div>
        <h3>{t("Cohort verification")}</h3>
        {verification?.current_dataset_sha256 ? <div className="verification-record">
          <span className="source-chip">{t("Recorded cohort SHA-256")}</span>
          <code>{verification.current_dataset_sha256}</code>
          <p>{t("Folds verified by manifest: {manifest}. Earlier folds verified by signature: {signature}. Earlier folds checked by counts alone: {counts}.", {
            manifest: verification.manifest_verified ?? "—", signature: verification.legacy_signature_verified ?? "—",
            counts: verification.legacy_counts_only ?? "—",
          })}</p>
        </div> : <p>{t("Verification status will appear with the cohort evaluation report.")}</p>}
      </div>
    </details>
  </section>;
}
