import { useState } from "react";
import { ArrowDownUp, ArrowUpRight, Binary, GitBranch } from "lucide-react";
import { ARCHITECTURES, baseWidth, parameterCount } from "../lib/architecture.mjs";
import { overviewData, seedScope, sourceLabel } from "../lib/overview-data.mjs";
import { MODELS, PROTOCOLS } from "../lib/study.mjs";
import { SERIES } from "../lib/visuals.mjs";
import { useLanguage } from "./language";
import { SectionHeading } from "./section-ui";
import { ModelLabel } from "./study-ui";

function NetworkDiagram({ model }) {
  const { t } = useLanguage();
  const residual = model === "resnet_unet", gated = model === "attention_unet";
  const depth = residual ? 5 : 4;
  const scale = (i) => Math.min(i, 2*depth - i);
  const x = (i) => 16 + i * 260 / (2*depth);
  const y = (i) => 27 + 63 * scale(i) / depth;
  const levels = Array.from({length:2*depth+1}, (_,i)=>i);
  return <div className="net-figure" role="img" aria-label={t(ARCHITECTURES[model].skip)}>
    <div className="net-legend"><span>{t("Encoder")}</span><span>{t("Decoder")}</span></div>
    <div className="net-scene">
      <svg viewBox="0 0 292 108" fill="none" aria-hidden="true">
        <polyline points={levels.map(i=>x(i)+","+y(i)).join(" ")} stroke="var(--series)" strokeWidth="1"/>
        {levels.slice(0,depth).map(i=><g key={i}>
          <line x1={x(i)} y1={y(i)} x2={x(2*depth-i)} y2={y(i)} stroke="currentColor" opacity=".45" strokeDasharray="2 3"/>
          {gated && <path transform={"translate("+(x(2*depth-i)-15)+" "+y(i)+")"} d="M0 -3 3 0 0 3 -3 0Z" fill="var(--series)"/>}
          {residual && i>0 && <path transform={"translate("+x(i)+" "+y(i)+")"} d="M-10 -6v-12h20v12" stroke="var(--series)"/>}
        </g>)}
      </svg>
      {levels.map(i=><div className="net-stack" key={i} style={{left:x(i)/292*100+"%",top:y(i)/108*100+"%",
        "--size":12-scale(i)*1.38+"%","--delay":i*.045+"s"}}>
        {[0,1,2].map(j=><i key={j} style={{transform:"translateZ("+j*4+"px)"}}/>)}
      </div>)}
    </div>
  </div>;
}

function initialization(model, report, t) {
  if (model !== "resnet_unet") return t("From scratch");
  const weights = report?.config?.training?.encoder_weights;
  if (weights === null) return t("From scratch");
  if (!weights) return t("Optional ImageNet encoder");
  return /imagenet|default/i.test(weights) ? t("ImageNet encoder requested") : String(weights);
}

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

export function ArchitectureSection({ report, source }) {
  const { t, integer } = useLanguage();
  const width = baseWidth(report);
  const all = Object.entries(ARCHITECTURES);
  const [chosen,choose]=useState("unet");
  return <section><SectionHeading title="Model Architectures" description="Three-channel MRI input, a shared decoder design and one output logit per pixel."/>
    <div className="architecture-picker" role="group" aria-label={t("Model")}>
      {all.map(([id])=><button key={id} aria-pressed={id===chosen} onClick={()=>choose(id)}><ModelLabel name={id}/></button>)}
    </div>
    {all.filter(([id])=>id===chosen).map(([model,s])=><article className="architecture-lab" key={model} style={{"--series":SERIES[model]}}>
      <NetworkDiagram model={model}/>
      <div className="model-card-body"><h2>{t(s.skip)}</h2><p>{t(s.bias)}</p>
        <div className="parameter-readout"><span><Binary size={14}/> {t("Trainable parameters")}</span><strong>{integer.format(parameterCount(model,width))}</strong></div>
        <ContrastBadge report={report} source={source} model={model}/>
      <a className="model-source" href={"#code?file=ml/models/"+model+".py"}>{model}.py <ArrowUpRight size={14}/></a></div>
    </article>)}
    <section className="figure-card editorial-card architecture-table"><h2>{t("Architecture comparison")}</h2>
      <p className="table-footnote">{t("Decoder base width")} <code>{width}</code> · {t(report?.config?.training?.base_channels ? "Report configuration" : "Implementation default")}</p>
      <div className="table-scroll"><table><thead><tr><th>{t("Design choice")}</th>{all.map(([m])=><th key={m}><ModelLabel name={m}/></th>)}</tr></thead>
        <tbody>{[["Encoder","encoder"],["Decoder","decoder"],["Skip connections","skip"],["Inductive bias","bias"]].map(([label,key])=><tr key={key}>
          <th scope="row">{t(label)}</th>{all.map(([m,s])=><td key={m}>{t(s[key])}</td>)}</tr>)}
          <tr><th scope="row">{t("Encoder channels")}</th>{all.map(([m])=><td key={m}>
            {m==="resnet_unet" ? "64 → 128 → 256 → 512" : [1,2,4,8,16].map(k=>k*width).join(" → ")}</td>)}</tr>
          <tr><th scope="row">{t("Initialization")}</th>{all.map(([m])=><td key={m}>{initialization(m,report,t)}</td>)}</tr>
          <tr><th scope="row">{t("Trainable parameters")}</th>{all.map(([m])=><td key={m}>{integer.format(parameterCount(m,width))}</td>)}</tr>
        </tbody></table></div>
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
