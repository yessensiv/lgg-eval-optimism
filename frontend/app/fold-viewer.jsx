"use client";

import { validSeed } from "../lib/overview-data.mjs";
import { useState } from "react";
import { PROTOCOLS, exampleSelection } from "../lib/study.mjs";
import { exampleImage, IS_PUBLICATION } from "../lib/publication.mjs";
import Icon from "./ui-icon";
import { useLanguage } from "./language";
import { ModelLabel, Pending, ProtocolLabel, useStudyArtifact } from "./study-ui";

const ARCHIVE_ISSUES = {
  checksum_mismatch: "A saved file differs from the checksum in its fold record. Choose another example.",
  missing_source: "A source image or saved fold file is missing for this example.",
  inconsistent_example: "The recorded slice, masks and prediction could not be verified together.",
};

function Images({ sample, view, dataset }) {
  const { t, integer } = useLanguage();
  const labels = { original: dataset === "real" ? "Original FLAIR" : "Original channel", reference: "Reference mask",
    prediction: "Predicted mask", errors: "Error overlay" };
  const panels = view === "compare" ? Object.keys(labels) : [view];
  return <div className="film-frames" data-compare={view === "compare"}>
    {panels.map((key) => <figure key={key}>
      <img src={exampleImage(sample.images[key])} alt={t(sample.patient ? "{view} for {patient}, slice {slice}" : "{view}, slice {slice}", { view: t(labels[key]), patient: sample.patient, slice: integer.format(sample.slice) })}/>
      <figcaption>{t(labels[key])}</figcaption>
    </figure>)}
  </div>;
}

export function FoldViewer({ dataset, model, refreshKey }) {
  const { t, diagnostic, score, integer } = useLanguage();
  const [protocol, setProtocol] = useState("C");
  const [position, setPosition] = useState(0);
  const [view, setView] = useState("errors");
  const query = new URLSearchParams({ dataset, model, protocol, position: String(position) });
  const resource = useStudyArtifact(`/study/example?${query}`, dataset, refreshKey);
  const sample = resource.data?.sample;
  const total = resource.data?.total || 0;
  const issue = ARCHIVE_ISSUES[resource.data?.issue];
  const unverifiedFolds = resource.data?.unverified_folds || 0;
  return <section id="fold-viewer" className="figure-card archive-viewer" aria-labelledby="fold-title">
    <div className="card-intro">
      <p className="kicker">{t("Qualitative comparison")}</p>
      <div className="card-title-line"><h2 id="fold-title">{t("Held-out slice")}</h2>
        {sample && <span className="dice-badge">{t("slice-level Dice")} <b>{score(sample.dice)}</b></span>}</div>
      {IS_PUBLICATION && <p>{t("This edition includes up to the first two entries from each model and protocol archive.")}</p>}
    </div>
    <div className="archive-controls">
      <label>{t("Protocol")} <select value={protocol} onChange={(e) => { setProtocol(e.target.value); setPosition(0); }}>
        {PROTOCOLS.map(({ key }) => <option key={key}>{key}</option>)}
      </select></label>
      <label>{t("View")} <select value={view} onChange={(e) => setView(e.target.value)}>
        <option value="errors">{t("Error overlay")}</option>
        <option value="original">{t(dataset === "real" ? "Original FLAIR" : "Original channel")}</option>
        <option value="reference">{t("Reference mask")}</option><option value="prediction">{t("Predicted mask")}</option>
        <option value="compare">{t("Compare all views")}</option>
      </select></label>
    </div>
    {resource.error && <a className="lab-recover" href="#workspace">{t("Start with a saved example")} →</a>}
    <div className="film" aria-busy={Boolean(resource.loading)}>
      {sample ? <Images sample={sample} view={view} dataset={dataset}/> :
        <div className="film-empty"><Icon name="scan" size={38}/><span role="status">
          {t(resource.loading ? "Reading saved slice…" : resource.error ? "Slice archive unavailable" :
            issue ? "Example unavailable" : "No complete saved example")}
        </span></div>}
    </div>
    {sample ? <>
      {(view === "errors" || view === "compare") && <div className="error-legend">
        {Object.entries({ agreement: "Overlap", extra: "False positive", missed: "False negative" }).map(([k, label]) =>
          <span key={k}><i style={{ background: sample.colors[k] }}/>{t(label)}</span>)}
      </div>}
      <div className="case-readout">{sample.patient && <strong>{sample.patient}</strong>}<span>{t("TSS")} {sample.site}</span>
        <span>{t("Slice")} {integer.format(sample.slice)}</span><ProtocolLabel name={sample.protocol}/></div>
      <div className="case-readout secondary"><ModelLabel name={sample.model}/><span>{validSeed(sample.seed) ? t("seed {seed} · fold {fold}", sample) : t("Fold {fold}", sample)}</span></div>
      <div className="selection-note"><strong>{t("Example selection")}</strong><p>{t(exampleSelection(resource.data.note))}</p></div>
      <details className="case-source"><summary>{t("Source verification")}</summary>
        <p>{t("The run record, sample list, prediction table and saved mask match their recorded SHA-256 checksums. The displayed masks reproduce the recorded pixel counts and slice-level Dice.")}</p>
        <p><code>{sample.preset}</code>{sample.git_hash && <> · {t("revision")} <code>{sample.git_hash.slice(0, 10)}</code></>}</p>
      </details>
    </> : !resource.loading && <div className="archive-message"><Pending>
      {resource.error ? diagnostic(resource.error) : t(issue || "This selection needs a published fold, its native slice and both masks. Run the pipeline to generate.")}
    </Pending></div>}
    {unverifiedFolds > 0 && <p className="table-footnote" role="status">
      {t("Folds omitted because their records could not be verified: {count}.", { count: integer.format(unverifiedFolds) })}
    </p>}
    <div className="case-pager">
      <span>{position < total ? t("Saved example {current} of {total}", { current: integer.format(position + 1), total: integer.format(total) }) : t("Saved fold examples")}</span>
      <div><button type="button" aria-label={t("Previous saved example")} disabled={!position || resource.loading}
        onClick={() => setPosition(total ? Math.min(position, total) - 1 : 0)}>←</button>
        <button type="button" aria-label={t("Next saved example")} disabled={!total || position + 1 >= total}
          onClick={() => setPosition(position + 1)}>→</button></div>
    </div>
  </section>;
}
