import { ArrowDownUp, ArrowRight, ArrowUpRight, Binary, GitBranch } from "lucide-react";
import { ARCHITECTURES, baseWidth, parameterCount } from "../lib/architecture.mjs";
import { protocolDrop } from "../lib/report.mjs";
import { MODELS } from "../lib/study.mjs";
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
  return <svg className="network-diagram" viewBox="0 0 292 108" role="img" aria-label={t(ARCHITECTURES[model].skip)}>
    <text x="8" y="12">{t("Encoder")}</text><text x="284" y="12" textAnchor="end">{t("Decoder")}</text>
    <polyline points={levels.map((i)=>x(i)+","+y(i)).join(" ")} fill="none" stroke="#738297" strokeWidth="1.6"/>
    {levels.slice(0,depth).map((i)=><g key={i}>
      <line x1={x(i)} y1={y(i)} x2={x(2*depth-i)} y2={y(i)} stroke="#94a3b8" strokeDasharray="3 3"/>
      {gated && <path transform={"translate("+(x(2*depth-i)-15)+" "+y(i)+")"} d="M0 -4.5 4.5 0 0 4.5 -4.5 0Z" fill={SERIES[model]}/>}</g>)}
    {levels.map((i)=><g key={i} transform={"translate("+x(i)+" "+y(i)+")"}>
      <rect x="-5" y={-5-scale(i)*.8} width="10" height={10+scale(i)*1.6} rx="2" fill={i <= depth ? SERIES[model] : "#fff"} stroke={SERIES[model]} strokeWidth="1.7"/>
      {residual && i>0 && i<depth && <path d="M-7,-6 v-5 h14 v5" stroke={SERIES[model]} fill="none"/>}</g>)}
  </svg>;
}

function initialization(model, report, t) {
  if (model !== "resnet_unet") return t("From scratch");
  const weights = report?.config?.training?.encoder_weights;
  if (weights === null) return t("From scratch");
  if (!weights) return t("Optional ImageNet encoder");
  return /imagenet|default/i.test(weights) ? t("ImageNet encoder requested") : String(weights);
}

function DropBadge({ report, model }) {
  const { t, signed } = useLanguage();
  const { drop } = protocolDrop(report, model);
  return <span className="drop-badge" title={t("Overall evaluation gap")}><ArrowDownUp size={13}/>Δ (A − C) <b>{signed(drop)}</b></span>;
}

export function ArchitectureSection({ report }) {
  const { t, integer } = useLanguage();
  const width = baseWidth(report);
  const all = Object.entries(ARCHITECTURES);
  return <section><SectionHeading title="Model Architectures" description="Three-channel MRI input, a shared decoder design and one output logit per pixel."/>
    <div className="model-grid">{all.map(([model,s])=><article className="figure-card model-card" key={model} style={{"--series":SERIES[model]}}>
      <header><ModelLabel name={model}/></header><NetworkDiagram model={model}/>
      <div className="model-card-body"><h2>{t(s.skip)}</h2><p>{t(s.bias)}</p>
        <div className="parameter-readout"><span><Binary size={14}/> {t("Trainable parameters")}</span><strong>{integer.format(parameterCount(model,width))}</strong></div>
        <DropBadge report={report} model={model}/></div>
      <a className="model-source" href={"#code?file=ml/models/"+model+".py"}>{model}.py <ArrowUpRight size={14}/></a>
    </article>)}</div>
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

export function RationaleSection({ report }) {
  const { t, score } = useLanguage();
  const titles = {unet:"Baseline", attention_unet:"Spatial gating", resnet_unet:"Residual transfer"};
  return <section><SectionHeading title="Why These 3 Models" description="Compare architecture and initialization under the same four evaluation protocols."/>
    <div className="rationale-grid">{Object.entries(ARCHITECTURES).map(([model,design])=>{
      const { a,c } = protocolDrop(report,model);
      return <article className="figure-card reason-card" key={model} style={{"--series":SERIES[model]}}>
        <header><ModelLabel name={model}/><GitBranch size={20}/></header><h2>{t(titles[model])}</h2><p>{t(design.rationale)}</p>
        <div className="reason-result"><span>{t("Patient-level pooled Dice")}</span>
          <div className="a-to-c"><div><small>A</small><b>{score(a)}</b></div><ArrowRight size={18}/><div><small>C</small><b>{score(c)}</b></div></div>
          <DropBadge report={report} model={model}/></div>
      </article>;
    })}</div></section>;
}
