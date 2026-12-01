import { CONTRASTS, PROTOCOLS, orientedContrast } from "../lib/study.mjs";
import { useLanguage } from "./language";
import { ModelLabel, Pending, ProtocolLabel } from "./study-ui";

function DiceChart({ rows }) {
  const { t, decimal } = useLanguage();
  const values = PROTOCOLS.map(({ key }) => rows.find((row) => row.protocol === key)?.mean_patient_dice);
  if (!values.every(Number.isFinite)) return null;
  const points = values.map((value, i) => [i + 0.5, 1 - value]);
  const line = points.map(([x, y], i) => i ? `H ${x} V ${y}` : `M ${x} ${y}`).join(" ");
  return <div className="dice-chart" aria-label={t("Mean patient-level pooled Dice by protocol. Values follow in protocol order.")}>
    <div className="chart-axis" aria-hidden="true"><span>1</span><span>{decimal.format(0.5)}</span><span>0</span></div>
    <div className="plot-area">
      <svg viewBox="0 0 4 1" preserveAspectRatio="none" aria-hidden="true">
        <path d={line} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
      </svg>
      {points.map(([x, y], i) => <i key={PROTOCOLS[i].key} data-protocol={PROTOCOLS[i].key}
        style={{ left: `${x / points.length * 100}%`, top: `${y * 100}%` }}/>)}
    </div>
  </div>;
}

export function Staircase({ report, loading, model, error }) {
  const { t, integer, percent, probability, score, signed, pairSeparator } = useLanguage();
  const rows = report?.metrics.filter((row) => row.model === model) || [];
  return <section className="figure-card staircase" id="study-metrics" aria-labelledby="stair-title">
    <div className="card-intro">
      <p className="kicker">{t("Protocol comparison")}</p>
      <h2 id="stair-title">{t("Evaluation optimism staircase")}</h2>
      <p>{t("Compare segmentation performance as the unit of holdout and the training-set size change.")}</p>
    </div>
    <div className="stair-body">
      <div className="figure-caption"><span>{t("Mean patient-level pooled Dice")}</span><ModelLabel name={model}/></div>
      {rows.length > 0 && <DiceChart rows={rows}/>}
      <ol className="protocol-flow">
        {PROTOCOLS.map(({ key, label, detail }) => {
          const row = rows.find((r) => r.protocol === key);
          return <li key={key} data-protocol={key}>
            <ProtocolLabel name={key}/>
            <strong>{t(label)}</strong>
            {row ? <span className="step-score">{score(row.mean_patient_dice)}</span> : <small>{t(detail)}</small>}
          </li>;
        })}
      </ol>
      {!rows.length && <Pending loading={loading}>{error || t("Cohort scores are pending. Run the pipeline to generate.")}</Pending>}
      <div className="subsection-heading"><h3>{t("Paired differences")}</h3><span>{t("Left minus right")}</span></div>
      <div className="contrast-list">{CONTRASTS.map(([left, right, label]) => {
        const row = orientedContrast(report?.contrasts, model, left, right);
        return <div className="contrast-entry" key={label}>
          <div><span className="contrast-direction">{left} − {right}</span><strong>{t(label)}</strong></div>
          {row ? <div className="contrast-values">
            <strong>Δ {signed(row.mean_difference)}</strong>
            <span>{percent(row.confidence_level)} {t("CI")} [{score(row.ci_low)}{pairSeparator}{score(row.ci_high)}]</span>
            <span><i>p</i> {probability(row.p_value)} · {t("Holm")} <i>p</i> {probability(row.p_holm)}</span>
            <span>{t("{count} paired patients", { count: integer.format(row.n_matched) })}</span>
          </div> : <span className="quiet">{t("Pending")}</span>}
        </div>;
      })}</div>
    </div>
    <details className="data-disclosure"><summary>{t("Cross-validation table")}</summary>
      {report ? <div className="table-scroll" tabIndex={0} role="region" aria-label={t("Cross-validation results")}>
        <table><thead><tr><th>{t("Model")}</th><th>{t("Protocol")}</th><th>{t("Patients")}</th><th>{t("Seeds")}</th><th>{t("Patient-level pooled Dice")}</th>
          <th>{t("Positive-slice Dice")}</th><th>{t("Empty-slice FP rate")}</th></tr></thead>
          <tbody>{report.models.flatMap((name) => PROTOCOLS.map(({ key }) => {
            const row = report.metrics.find((r) => r.model === name && r.protocol === key);
            if (!row) return null;
            return <tr key={name + key}><th scope="row"><ModelLabel name={name}/></th><td><ProtocolLabel name={key}/></td>
              <td>{integer.format(row.n_patients)}</td><td>{integer.format(row.n_seeds)}</td>
              <td>{score(row.mean_patient_dice)}</td><td>{score(row.tumor_positive_slice_dice)}</td>
              <td>{percent(row.empty_slice_fp_rate)}</td></tr>;
          }))}</tbody>
        </table></div> : <p className="disclosure-note">{t("Awaiting the published cross-validation report.")}</p>}
    </details>
  </section>;
}
