"use client";

import { useReducedMotion } from "framer-motion";
import { Bar, BarChart, CartesianGrid, Pie, PieChart, Rectangle, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useLanguage } from "./language";

function SiteTooltip({ active, payload, columns }) {
  const { t, integer } = useLanguage();
  const site = payload?.[0]?.payload;
  if (!active || !site) return null;
  return <div className="chart-tip"><strong>{t("TSS")} {site.site} {site.low_n && <span className="low-n">{t("low n")}</span>}</strong>
    <dl>{columns.map(([label,key])=><div key={key}><dt>{t(label)}</dt><dd>{Number.isFinite(site[key]) ? integer.format(site[key]) : "—"}</dd></div>)}</dl>
  </div>;
}

export function SitePlot({ sites, measure, highlight, columns }) {
  const { integer } = useLanguage();
  const reduced = useReducedMotion();
  return <ResponsiveContainer width="100%" height="100%" initialDimension={{width:520,height:212}}>
    <BarChart data={sites} accessibilityLayer margin={{top:10,left:0,right:10,bottom:2}}>
      <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4"/>
      <XAxis dataKey="site" tick={{fill:"var(--muted)",fontSize:12}} axisLine={{stroke:"var(--line-strong)"}} tickLine={false}/>
      <YAxis width={40} allowDecimals={false} axisLine={false} tickLine={false} tick={{fill:"var(--muted)",fontSize:11}} tickFormatter={(n)=>integer.format(n)}/>
      <Tooltip content={<SiteTooltip columns={columns}/>} cursor={{fill:"var(--raised)"}} isAnimationActive={false}/>
      <Bar dataKey={measure} maxBarSize={48} animationDuration={330} isAnimationActive={!reduced}
        shape={(props)=><Rectangle x={props.x} y={props.y} width={props.width} height={props.height} radius={[5,5,0,0]}
          fill={props.payload.low_n ? "var(--ink)" : "var(--eda-mid)"} opacity={highlight && highlight!==props.payload.site ? 0.48 : 1}/>}/>
    </BarChart>
  </ResponsiveContainer>;
}

export function SlicePlot({ slices, total, setPreview, setChoice }) {
  const { integer, percent } = useLanguage();
  const reduced = useReducedMotion();
  return <ResponsiveContainer width="100%" height="100%" initialDimension={{width:320,height:205}}>
    <PieChart accessibilityLayer><Pie data={slices} dataKey="value" nameKey="label" innerRadius="67%" outerRadius="91%"
      startAngle={90} endAngle={-270} paddingAngle={slices.every(s=>s.value > 0) ? 2 : 0} stroke="none"
      onMouseEnter={(s)=>setPreview(s.payload.key)} onMouseLeave={()=>setPreview(null)} onClick={(s)=>setChoice(s.payload.key)}
      isAnimationActive={!reduced} animationBegin={0} animationDuration={360}/>
      <Tooltip isAnimationActive={false} content={({active,payload})=>active && payload?.length ?
        <div className="chart-tip"><strong>{payload[0].name}</strong>{integer.format(payload[0].value)} · {percent(payload[0].value / total)}</div> : null}/>
    </PieChart></ResponsiveContainer>;
}
