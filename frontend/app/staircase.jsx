import { Table2 } from "lucide-react";
import { trainingSeeds } from "../lib/overview-data.mjs";
import { PROTOCOLS } from "../lib/study.mjs";
import { ProtocolChart, ContrastChart } from "./evaluation-charts";
import { useLanguage } from "./language";
import { ModelLabel, ProtocolLabel } from "./study-ui";

export function Staircase({ report, loading, model, error, onModel, active = true }) {
  const { t, integer, percent, score } = useLanguage();
  const showSeeds = report?.models.some(name => trainingSeeds(report, name).length);
  return <section className="evaluation-results" id="study-metrics" aria-labelledby="stair-title">
    <div className="chart-pair"><ProtocolChart report={report} loading={loading} error={error} active={active}/>
      <ContrastChart report={report} model={model} onModel={onModel} loading={loading} active={active}/></div>
    <details className="figure-card metrics-table chart-data"><summary><Table2 size={17}/>{t("Cross-validation table")}</summary>
      {report?.metrics?.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label={t("Cross-validation results")}>
        <table><thead><tr>{["Model","Protocol","Patients",...(showSeeds ? ["Training seed IDs"] : []),"Patient-level pooled Dice","Patient-level IoU","Positive-slice Dice","Empty-slice FP rate"]
          .map((name)=><th key={name}>{t(name)}</th>)}</tr></thead>
          <tbody>{report.models.flatMap((name) => PROTOCOLS.map(({key}) => {
            const row = report.metrics.find((r)=>r.model === name && r.protocol === key);
            return row && <tr key={name+key}><th scope="row"><ModelLabel name={name}/></th><td><ProtocolLabel name={key}/></td>
              <td>{integer.format(row.n_patients)}</td>{showSeeds && <td>{trainingSeeds(report, name).join(", ") || "—"}</td>}<td>{score(row.mean_patient_dice)}</td>
              <td>{score(row.mean_patient_iou)}</td><td>{score(row.tumor_positive_slice_dice)}</td><td>{percent(row.empty_slice_fp_rate)}</td></tr>;
          }))}</tbody>
        </table></div> : <p className="disclosure-note">{t("Awaiting the published cross-validation report.")}</p>}
    </details>
  </section>;
}
