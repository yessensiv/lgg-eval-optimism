"use client";

import { useId, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { ChartNoAxesCombined, GitCompareArrows, Table2 } from "lucide-react";
import {
  Area, AreaChart, CartesianGrid, ErrorBar, ReferenceLine, ResponsiveContainer,
  Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from "recharts";
import { MODELS } from "../lib/study.mjs";
import { hasFamily } from "../lib/overview-data.mjs";
import { chartModels, contrastRows, protocolSeries, SERIES } from "../lib/visuals.mjs";
import { useLanguage } from "./language";
import { Pending } from "./study-ui";

const grid = "var(--line-strong)";
const tick = { fill: "var(--muted)", fontSize: 11, fontFamily: "inherit" };

function ScoreTooltip({ active, label, report, models }) {
  const { t, score, signed } = useLanguage();
  if (!active || !label) return null;
  return <div className="chart-tip">
    <strong>{t("Protocol")} {label}</strong>
    <table><thead><tr><th>{t("Model")}</th><th>Dice</th><th>IoU</th><th>Δ {t("vs A")}</th></tr></thead>
      <tbody>{models.map((model) => {
        const row = report.metrics.find((r) => r.model === model && r.protocol === label);
        const base = report.metrics.find((r) => r.model === model && r.protocol === "A");
        const delta = Number.isFinite(row?.mean_patient_dice) && Number.isFinite(base?.mean_patient_dice)
          ? row.mean_patient_dice - base.mean_patient_dice : null;
        return <tr key={model}><th><i data-model={model} style={{ background: SERIES[model] }}/>{MODELS[model]}</th>
          <td>{score(row?.mean_patient_dice)}</td><td>{score(row?.mean_patient_iou)}</td><td>{signed(delta)}</td></tr>;
      })}</tbody></table>
  </div>;
}

function SeriesPoint({ cx, cy, model }) {
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return <g transform={"translate("+cx+","+cy+")"} fill={SERIES[model]} stroke="var(--surface)" strokeWidth="1.4">
    {model==="unet" ? <circle r="4.6"/> : <rect x="-4" y="-4" width="8" height="8" transform={model==="attention_unet" ? "rotate(45)" : undefined}/>}
  </g>;
}

function ProtocolTick({ x, y, payload }) {
  const width = payload.value.length > 2 ? 70 : 24;
  return <g transform={`translate(${x},${y})`} className="axis-protocol" data-protocol={payload.value}>
    <rect x={-width/2} y={0} width={width} height={17} rx={4}/><text x={0} y={12} textAnchor="middle">{payload.value}</text>
  </g>;
}

export function ProtocolChart({ report, loading, error, active = true }) {
  const { t, decimal } = useLanguage();
  const [hidden, setHidden] = useState([]);
  const reduced = useReducedMotion();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const models = chartModels(report);
  const visible = models.filter((m) => !hidden.includes(m));
  const data = protocolSeries(report);
  const values = data.flatMap((r) => models.map((m) => r[m])).filter(Number.isFinite);
  const low = Math.max(0, Math.floor((Math.min(...values) - 0.035) * 10) / 10);
  const high = Math.min(1, Math.ceil((Math.max(...values) + 0.035) * 10) / 10);
  function toggle(model) {
    setHidden((previous) => previous.includes(model) ? previous.filter((m) => m !== model) : [...previous, model]);
  }
  return <article className="figure-card chart-card">
    <header className="chart-heading"><span className="instrument-icon blue"><ChartNoAxesCombined size={20}/></span>
      <div><h2 id="stair-title">{t("Evaluation optimism staircase")}</h2><p>{t("Mean patient-level pooled Dice")}</p></div></header>
    <div className="series-legend" role="group" aria-label={t("Visible models")}>
      {models.map((m) => <button key={m} type="button" aria-pressed={!hidden.includes(m)}
        data-model={m} style={{ "--series": SERIES[m] }} onClick={() => toggle(m)}><i/>{MODELS[m]}</button>)}
    </div>
    {active && (values.length && visible.length ? <div className="protocol-plot" aria-label={t("Mean patient-level pooled Dice by protocol. Values follow in protocol order.")}>
      <ResponsiveContainer width="100%" height="100%" initialDimension={{width:600,height:230}}>
        <AreaChart data={data} margin={{top:14,right:16,bottom:4,left:0}} accessibilityLayer>
          <defs>{visible.map((m) => <linearGradient id={uid + m} key={m} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={SERIES[m]} stopOpacity={0.14}/><stop offset="100%" stopColor={SERIES[m]} stopOpacity={0.01}/>
          </linearGradient>)}</defs>
          <CartesianGrid vertical={false} stroke={grid} strokeDasharray="3 4"/>
          <XAxis dataKey="protocol" tick={<ProtocolTick/>} height={30} axisLine={{stroke:grid}} tickLine={false} interval={0} tickMargin={5} padding={{left:14,right:14}}/>
          <YAxis width={38} domain={[low, high]} tick={tick} axisLine={false} tickLine={false} tickFormatter={(v)=>decimal.format(v)} tickCount={5}/>
          <Tooltip cursor={{stroke:"#718198",strokeDasharray:"3 3"}} content={<ScoreTooltip report={report} models={visible}/>}
            wrapperStyle={{zIndex:5,maxWidth:"100%"}} isAnimationActive={false}/>
          {visible.map((m) => <Area key={m} type="linear" dataKey={m} name={MODELS[m]}
            stroke={SERIES[m]} strokeWidth={2.6} fill={"url(#"+uid+m+")"} baseValue={low}
            dot={<SeriesPoint model={m}/>} activeDot={{r:5,fill:SERIES[m],stroke:"white"}}
            isAnimationActive={!reduced} animationDuration={380}/>)}
        </AreaChart>
      </ResponsiveContainer>
    </div> : <Pending loading={loading}>{error || t(values.length ? "Choose a model to show its scores." : "Report metrics pending")}</Pending>)}
  </article>;
}

function ContrastTooltip({ active, payload }) {
  const { t, signed, score, percent, probability, pairSeparator, integer } = useLanguage();
  const r = payload?.[0]?.payload;
  if (!active || !r?.value) return null;
  const v = r.value;
  return <div className="chart-tip contrast-tip"><strong>{r.pair} · {t(r.label)}</strong>
    <dl><dt>{t("Mean difference (Dice)")}</dt><dd>{signed(v.mean_difference)}</dd>
      <dt>{percent(v.confidence_level)} {t("Bootstrap CI")}</dt><dd>[{score(v.ci_low)}{pairSeparator}{score(v.ci_high)}]</dd>
      {hasFamily(v.holm_family_size) && <>
        <dt>{t("Holm p")}</dt><dd>{probability(v.p_holm)}</dd>
        <dt>{t("Family size")}</dt><dd>{integer.format(v.holm_family_size)}</dd>
      </>}
      <dt>{t("Paired patients")}</dt><dd>{integer.format(v.n_matched)}</dd></dl></div>;
}

export function ContrastChart({ report, model, onModel, loading, active = true }) {
  const { t, score, decimal, signed, probability, percent, pairSeparator, integer } = useLanguage();
  const rows = contrastRows(report, model).map((r, i) => ({
    ...r, pair: r.left + " − " + r.right, position: i + 1, mean: r.value?.mean_difference,
    interval: r.value && [r.value.mean_difference - r.value.ci_low, r.value.ci_high - r.value.mean_difference],
  }));
  const available = rows.filter((r) => r.value);
  const pairedP = v => hasFamily(v?.holm_family_size) && Number.isFinite(v.p_holm) ? v.p_holm : null;
  const bound = Math.max(0.05, Math.ceil(20 * Math.max(0, ...available.flatMap(({value:v}) => [Math.abs(v.ci_low),Math.abs(v.ci_high),Math.abs(v.mean_difference)]))) / 20);
  return <article className="figure-card chart-card contrast-card">
    <header className="chart-heading"><span className="instrument-icon teal"><GitCompareArrows size={20}/></span>
      <div><h2>{t("Paired contrasts")}</h2><p>{t("Mean difference (Dice)")} · {t("Bootstrap CI")}</p></div>
      {onModel && <label className="model-picker"><span className="sr-only">{t("Study model")}</span>
        <select value={model} onChange={(e)=>onModel(e.target.value)}>{(report?.models || Object.keys(MODELS)).map((m)=>
          <option key={m} value={m}>{MODELS[m]}</option>)}</select></label>}</header>
    {active && (available.length ? <>
      <div className="forest-labels"><span>Δ {t("Patient-level pooled Dice")}</span><span>{t("Holm p")} · {t("Family size")}</span></div>
      <div className="forest-body"><div className="forest-plot">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{width:370,height:224}}>
          <ScatterChart margin={{top:8,bottom:0,left:0,right:9}} accessibilityLayer>
            <CartesianGrid horizontal={false} stroke={grid} strokeDasharray="3 4"/>
            <XAxis type="number" dataKey="mean" domain={[-bound,bound]} ticks={[-bound,0,bound]} tickFormatter={(n)=>decimal.format(n)}
              tickLine={false} axisLine={{stroke:grid}} tick={tick} height={26}/>
            <YAxis type="number" dataKey="position" domain={[0.5,5.5]} reversed ticks={rows.map(r=>r.position)}
              tickFormatter={(i)=>rows[i-1]?.pair || ""} tick={{...tick,fontSize:10.5}} axisLine={false} tickLine={false} width={83}/>
            <ReferenceLine x={0} stroke="#718198" strokeDasharray="3 3"/>
            <Tooltip content={<ContrastTooltip/>} cursor={false} isAnimationActive={false} wrapperStyle={{zIndex:6}}/>
            <Scatter data={available} fill={SERIES[model]} isAnimationActive={false}>
              <ErrorBar dataKey="interval" direction="x" width={4} stroke={SERIES[model]} strokeWidth={1.8} isAnimationActive={false}/>
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </div><div className="holm-values">{rows.map(({pair, value}) => {
        const p = pairedP(value);
        const significant = p !== null && p < 0.05;
        return <span key={pair} className={significant ? "significant" : ""}>
          {p === null ? "—" : <>{probability(p)}{significant && "*"} · {value.holm_family_size}</>}
        </span>;
      })}</div></div>
      <div className="forest-key"><i/> {t("Bootstrap CI")} <span>●</span> {t("Mean difference (Dice)")}
        <small>* {t("Holm p")} &lt; {decimal.format(0.05)}</small></div>
    </> : <Pending loading={loading}>{t("Report metrics pending")}</Pending>)}
    {available.length > 0 && <details className="chart-data"><summary><Table2 size={15}/>{t("Contrast estimates")}</summary>
      <div className="table-scroll"><table><thead><tr>{["Left minus right","Mean difference (Dice)","Bootstrap CI","Holm p","Family size","Paired patients"].map(c=><th key={c}>{t(c)}</th>)}</tr></thead>
        <tbody>{rows.map(({pair,value:v})=><tr key={pair}><th scope="row">{pair}</th><td>{signed(v?.mean_difference)}</td>
          <td>{v && <>{percent(v.confidence_level)} [{score(v.ci_low)}{pairSeparator}{score(v.ci_high)}]</>}</td>
          <td>{probability(pairedP(v))}</td><td>{hasFamily(v?.holm_family_size) ? v.holm_family_size : "—"}</td><td>{v ? integer.format(v.n_matched) : "—"}</td></tr>)}</tbody></table></div>
    </details>}
  </article>;
}
