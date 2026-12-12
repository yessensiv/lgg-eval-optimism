import { ArchitecturePlayer } from "./architecture-player";
import { scopeLabel, trace } from "../lib/architecture-trace.mjs";
import { ArrowDownUp, GitBranch } from "lucide-react";
import { ARCHITECTURES, encoderInitialization } from "../lib/architecture.mjs";
import { overviewData, seedScope, sourceLabel } from "../lib/overview-data.mjs";
import { MODELS, PROTOCOLS } from "../lib/study.mjs";
import { SERIES } from "../lib/visuals.mjs";
import { useLanguage } from "./language";
import { SectionHeading } from "./section-ui";
import { ModelLabel } from "./study-ui";

function ContrastBadge({ report, model, source }) {
  const { t, points } = useLanguage();
  if (!report?.models.includes(model)) return null;
  const { contrast, state, seeds } = overviewData(report, source, model);
  if (!Number.isFinite(contrast?.points)) return null;
  return <div className="contrast-badge">
    <span className="drop-badge" title={t("Slice leakage")}><ArrowDownUp size={13}/>Δ (A − B) <b>{points(contrast.points)}</b> {t("Dice points")}</span>
    <small>{[sourceLabel(state, t), seedScope(seeds, t)].filter(Boolean).join(" · ")}</small>
  </div>;
}

export function ArchitectureSection({ digest }) {
  const { t, integer } = useLanguage();
  const all=Object.entries(ARCHITECTURES);
  return <section className="at-section">
    <SectionHeading title="Model Architectures"/>
    <ArchitecturePlayer digest={digest}/>
    <section className="figure-card editorial-card architecture-table"><h2>{t("Architecture comparison")}</h2>
      <p className="table-footnote">{t("Saved architecture trace")} · {scopeLabel(trace.models.unet,t)}</p>
      <div className="table-scroll"><table><thead><tr><th>{t("Design choice")}</th>{all.map(([m])=><th key={m}><ModelLabel name={m}/></th>)}</tr></thead>
        <tbody>{[["Encoder","encoder"],["Decoder","decoder"],["Skip connections","skip"],["Inductive bias","bias"]].map(([label,key])=><tr key={key}>
          <th scope="row">{t(label)}</th>{all.map(([m,s])=><td key={m}>{t(s[key])}</td>)}</tr>)}
          <tr><th scope="row">{t("Encoder channels")}</th>{all.map(([m])=><td key={m}>
            {trace.models[m].stages.filter(s=>["encoder","bottleneck"].includes(s.role)).map(s=>s.output[0]).join(" → ")}</td>)}</tr>
          <tr><th scope="row">{t("Initialization")}</th>{all.map(([m])=><td key={m}>{t(encoderInitialization(m,digest))}</td>)}</tr>
          <tr><th scope="row">{t("Trainable parameters")}</th>{all.map(([m])=><td key={m}>{integer.format(trace.models[m].trainable)}</td>)}</tr>
        </tbody></table></div>
      {encoderInitialization("resnet_unet",digest) === "Pretrained ImageNet encoder used" &&
        <p className="table-footnote">{t("ResNet34 U-Net changes both the architecture and ImageNet pretraining. Their individual effects cannot be separated.")}</p>}
      <p className="table-footnote">{t("Each decoder block projects with a 1×1 convolution, resizes to the skip grid by nearest neighbour, concatenates features and applies two 3×3 convolutions.")}</p>
      <p className="table-footnote">{t("Attention gates add projected skip and decoder features, then use ReLU and a sigmoid to weight each skip location.")}</p>
    </section></section>;
}

export function RationaleSection({ report, source }) {
  const { t, score } = useLanguage();
  const titles = {unet:"Baseline", attention_unet:"Spatial gating", resnet_unet:"Residual transfer"};
  return <section><SectionHeading title="Why These 3 Models" description="Compare architecture and initialization under the same four evaluation protocols."/>
    <div className="rationale-grid">{Object.entries(ARCHITECTURES).map(([model,design])=>{
      const rows = report?.metrics?.filter(r=>r.model===model) || [];
      return <article className="figure-card reason-card" key={model} style={{"--series":SERIES[model]}}>
        <header><ModelLabel name={model}/><GitBranch size={20}/></header><h2>{t(titles[model])}</h2><p>{t(design.rationale)}</p>
        <div className="reason-result"><span>{t("Patient-level pooled Dice")}</span>
          <div className="lab-mini-bars">{PROTOCOLS.map(({key,label})=>{
            const dice = rows.find(row=>row.protocol===key)?.mean_patient_dice;
            return <div key={key} title={t(label)}>
              <small>{key}</small><span>{Number.isFinite(dice) && <i style={{width:dice*100+"%"}}/>}</span><b>{score(dice)}</b>
            </div>;
          })}</div>
          <ContrastBadge report={report} source={source} model={model}/></div>
      </article>;
    })}</div></section>;
}
