import { AxialView } from "./atlas";
import { ArrowUpRight, Blend, Expand, FlipHorizontal2, Layers3 } from "lucide-react";
import { SiteDistribution, SliceMix } from "./cohort-charts";
import { useLanguage } from "./language";
import { SectionHeading } from "./section-ui";
import { ProtocolLabel } from "./study-ui";

const splitRules = [
  ["A", "Slice-level holdout", "Slices are shuffled across folds. The same patient can contribute to training, validation and test."],
  ["B", "Patient-level holdout", "Folds account for TSS. All slices from a patient stay in one split."],
  ["B_matched", "Size-matched patients", "Patients are shuffled to match training, validation and test counts in each C fold. TSS codes can overlap."],
  ["C", "Hold out one TSS", "All patients with one TSS code form the test set. Training and validation use other TSS codes."],
];
const assignments = {
  A: [[0,1,2],[2,0,0],[0,2,1]], B: [[0,0,0],[1,1,1],[2,2,2]],
  B_matched: [[0,2,1],[2,0,0],[1,0,2]], C: [[0,0,0],[0,1,1],[2,2,2]],
};
function SplitGraphic({ protocol }) {
  const groups = assignments[protocol];
  return <svg className="split-graphic" viewBox="0 0 200 38" aria-hidden="true">
    {groups.map((units, i) => {
      const width = 190/groups.length;
      return <g key={i} transform={`translate(${5+i*width},4)`}>
        <rect x="0" y="0" width={width-4} height="28" rx="3" fill="none" stroke="var(--line-strong)"/>
        {units.map((role, j) => <rect key={j} x={4+j*(width-12)/units.length} y="5"
          width={(width-12)/units.length-2} height="18" rx="1" className={["train","val","test"][role]} fill="currentColor"/>)}</g>;
    })}
  </svg>;
}
export function DataSection({ report, index }) {
  const { t } = useLanguage();
  const stages = [Layers3, Expand, FlipHorizontal2, Blend];
  const size = report?.config?.image_size;
  const norm = report?.config?.normalization || report?.meta?.normalization;
  const pipeline = [
    ["Pair slices and masks", "Each three-channel MRI slice is paired with its binary annotation by patient and slice."],
    ["Resize", "Bilinear interpolation for images, nearest neighbour for masks and the brain footprint."],
    ["Training augmentation", "Horizontal flip with 50% probability, then an affine transform with 35% probability (scale 0.97–1.03, rotation ±7°). Neither is used in validation or testing."],
    ["Normalize", norm === "per_patient" ? "Per-channel z-scores use brain pixels from that patient within the same split role. Background stays zero." :
      norm === "per_slice" ? "Per-channel z-scores use nonzero brain pixels in each slice. Background stays zero." : "Brain pixels are standardized per channel according to the recorded normalization mode."],
  ];
  return <section><div className="data-stage"><SectionHeading title="Data Prep & EDA" description="Cohort composition, image preparation and the units held out during evaluation."/>
    <figure aria-label={t("Saved MRI slices from the TCGA–LGG study")}><AxialView/><figcaption>{t("Saved MRI slices from the TCGA–LGG study")}</figcaption></figure></div>
    <div className="eda-grid"><SiteDistribution index={index}/><SliceMix index={index}/></div>
    <section className="figure-card editorial-card pipeline-card"><header className="panel-cap"><h2>{t("Preprocessing pipeline")}</h2>
      <a href="#code?file=ml/dataset.py" className="source-link">ml/dataset.py <ArrowUpRight size={14}/></a></header>
      <ol className="pipeline-steps">{pipeline.map(([label,detail],i)=>{
        const Glyph = stages[i];
        return <li key={label}><span className="pipeline-symbol"><Glyph size={20}/></span><h3>{t(label)}</h3>
          {label === "Resize" && size > 0 && <code>{size} × {size} {t("px")}</code>}<p>{t(detail)}</p></li>;
      })}</ol>
    </section>
    <section className="figure-card editorial-card"><h2>{t("Splitting protocols")}</h2>
      <p className="diagram-legend">{t("Schematic split assignments")} <i className="train"/>{t("Training")} <i className="val"/>{t("Validation")} <i className="test"/>{t("Test")}</p>
      <div className="split-grid">{splitRules.map(([p,title,detail])=><article key={p}><ProtocolLabel name={p}/><SplitGraphic protocol={p}/>
        <small>{t(p==="A" || p==="B" ? "Boxes group slices by patient." : "Boxes group patients by TSS.")}</small>
        <h3>{t(title)}</h3><p>{t(detail)}</p></article>)}</div><a className="source-link" href="#code?file=ml/splits.py">ml/splits.py ↗</a>
    </section></section>;
}
