"use client";

import { useEffect, useId, useRef, useState } from "react";
import { MODELS, PROTOCOLS } from "../lib/study.mjs";
import { ChartExport, modelInk, SymbolMark } from "./chart-export";
import { reportSeedScope, sourceLabel } from "../lib/overview-data.mjs";
import { useLanguage } from "./language";

const modelOrder = ["unet", "attention_unet", "resnet_unet"];
const focusRange = [0.5, 0.95];
const focusTicks = [0.95, 0.85, 0.75, 0.65, 0.55, 0.5];
const fullTicks = [1, 0.75, 0.5, 0.25, 0];
const columnX = i => 100 * (i + 0.5) / PROTOCOLS.length;

function Marker({model}) {
  return <i aria-hidden="true" className="ps-marker" data-model={model}/>;
}

function ScaleButtons({label, options, value, onChange}) {
  return <div className="ps-segment" role="group" aria-label={label}>
    {options.map(([key, name]) => <button type="button" key={String(key)}
      aria-pressed={key === value} onClick={() => onChange(key)}>{name}</button>)}
  </div>;
}

function labelAnchor(position, i, neighbors, y) {
  // Reserve space for the label and marker at the shortest supported plot height.
  const nodes = neighbors.map(row => row.values[i]).filter(Number.isFinite)
    .map(y).filter(n => n >= 0 && n <= 100).sort((a, b) => a - b);
  let top = position, bottom = position;
  for (const n of nodes) if (n >= bottom && n - bottom < 21) bottom = n;
  for (const n of nodes.reverse()) if (n <= top && top - n < 21) top = n;
  const below = top < 18 || (bottom <= 82 && bottom - position < position - top);
  return { below, anchor: below ? bottom : top };
}

function Series({series, selected, neighbors, y, min, max, format}) {
  // Beginning a new subpath after a missing measurement leaves the gap visible.
  let path = "";
  series.values.forEach((v, i) => {
    if (Number.isFinite(v)) {
      path += (Number.isFinite(series.values[i-1]) ? " L" : " M") + columnX(i) + " " + y(v);
    }
  });
  return <div className="ps-series" data-model={series.model} data-active={selected}>
    <svg className="ps-layer" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path className="ps-hit" d={path} vectorEffect="non-scaling-stroke"/>
      <path className="ps-line" d={path} vectorEffect="non-scaling-stroke"/>
    </svg>
    {series.values.map((value, i) => {
      if (!Number.isFinite(value) || value < min || value > max) return null;
      const position = y(value);
      const label = selected ? labelAnchor(position, i, neighbors, y) : null;
      return <span key={PROTOCOLS[i].key} aria-hidden="true" className="ps-node"
        data-below={label?.below} style={{left:columnX(i) + "%", "--node-y":position + "%",
          "--label-y":label ? label.anchor + "%" : undefined}}>
        <Marker model={series.model}/>
        {selected && <b>{format(value)}</b>}
      </span>;
    })}
  </div>;
}

function GapBracket({values, min, max, y}) {
  const { t, points } = useLanguage();
  const [a,b] = values;
  if (![a,b].every(v => Number.isFinite(v) && v >= min && v <= max)) return null;
  const top = Math.min(y(a), y(b));
  const height = Math.abs(y(a) - y(b));
  const bottom = top + height;
  const above = bottom > 78 && top > 24;
  const labelTop = above ? `calc(${top}% - 21px)` : `min(calc(${bottom}% + ${bottom < 13 ? 25 : 9}px), calc(100% - 26px))`;
  const gap = 100 * (a - b);
  const label = t("{value} pts", {value:points(gap)});
  return <div className="ps-gap" style={{"--ps-bracket-top":top + "%"}}
    aria-label={t("Difference between pooled scores") + " A − B " + points(gap) + " " + t("Dice points")}>
    <i aria-hidden="true" className="ps-guide ps-guide-a" style={{top:y(a) + "%"}}/>
    <i aria-hidden="true" className="ps-guide ps-guide-b" style={{top:y(b) + "%"}}/>
    <i aria-hidden="true" className="ps-caption-lead"/>
    <span aria-hidden="true" className="ps-bracket" data-value={gap} style={{top:top + "%", height:height + "%"}}/>
    <span className="ps-gap-label" data-above={above} style={{"--ps-label-y":labelTop}} title={t("Difference between pooled scores")}>
      <span>Δ A−B</span> <b>{label}</b>
    </span>
  </div>;
}

// The drawing is stretched independently on each axis. Measure hits in CSS
// pixels so a nearby curve cannot steal the click through its wider SVG stroke.
export function nearestChartModel(series, {x,y,width,height,min,max}, tolerance) {
  let nearest = null;
  let best = tolerance * tolerance;
  for (const row of series) {
    let previous = null;
    row.values.forEach((value, i) => {
      if (!Number.isFinite(value)) { previous = null; return; }
      const px = width * columnX(i) / 100;
      const py = height * (max - value) / (max - min);
      const [ax, ay] = previous ?? [px, py];
      previous = [px, py];
      if (Math.max(ay, py) < 0 || Math.min(ay, py) > height) return;
      const dx = px - ax;
      const dy = py - ay;
      const length = dx * dx + dy * dy;
      let fraction = length ? ((x - ax) * dx + (y - ay) * dy) / length : 0;
      // Clip both ends to the displayed focus range before measuring distance.
      if (dy) {
        const start = -ay / dy;
        const end = (height - ay) / dy;
        fraction = Math.max(Math.min(start, end), Math.min(Math.max(start, end), fraction));
      }
      fraction = Math.max(0, Math.min(1, fraction));
      const distance = (x - ax - dx * fraction) ** 2 + (y - ay - dy * fraction) ** 2;
      if (distance < best) { best = distance; nearest = row.model; }
    });
  }
  return nearest;
}

function ProtocolPlot({series, model, onModel, focused, asPercent, protocol, onProtocol}) {
  const { t, score, percent } = useLanguage();
  const [pointer, setPointer] = useState(null);
  const [keyboard, setKeyboard] = useState(null);
  const axisButtons = useRef([]);
  const tooltipId = useId();
  const active = pointer ?? keyboard;
  const tooltipVisible = active !== null && series.length > 0;
  const format = asPercent ? percent : score;
  const [min, max] = focused ? focusRange : [0,1];
  const y = value => 100 * (max - value) / (max - min);
  const selected = series.find(row => row.model === model);
  const ordered = series.filter(row => row !== selected);
  if (selected) ordered.push(selected);

  useEffect(() => {
    if (!tooltipVisible) return;
    function dismiss(event) {
      if (event.key === "Escape") {
        setPointer(null);
        setKeyboard(null);
      }
    }
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [tooltipVisible]);

  function pointToColumn(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - bounds.left) / bounds.width;
    setPointer(Math.min(PROTOCOLS.length - 1, Math.max(0, Math.floor(ratio * PROTOCOLS.length))));
  }
  function selectLine(event) {
    const bounds = event.currentTarget.querySelector(".ps-layer")?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    const match = nearestChartModel(ordered, {
      x:event.clientX - bounds.left, y:event.clientY - bounds.top,
      width:bounds.width, height:bounds.height, min, max,
    }, event.nativeEvent.pointerType === "touch" ? 16 : 8);
    if (match) onModel(match);
    const column = Math.floor(PROTOCOLS.length * (event.clientX - bounds.left) / bounds.width);
    if (PROTOCOLS[column]) onProtocol?.(PROTOCOLS[column].key);
  }
  function inspectKey(event, i) {
    const last = PROTOCOLS.length - 1;
    const next = { ArrowLeft:Math.max(i-1, 0), ArrowRight:Math.min(i+1, last), Home:0, End:last };
    if (Object.hasOwn(next, event.key)) {
      event.preventDefault();
      axisButtons.current[next[event.key]]?.focus();
    }
  }
  return <div className="ps-chart" onPointerLeave={() => setPointer(null)}>
    <div className="ps-plot">
      <div className="ps-axis-y" aria-hidden="true">
        {(focused ? focusTicks : fullTicks).map(n => <span key={n} style={{top:y(n) + "%"}}>
          {asPercent ? percent(n) : score(n).slice(0, -1)}
        </span>)}
      </div>
      <div className="ps-field" onPointerMove={pointToColumn} onPointerDown={pointToColumn} onClick={selectLine}>
        {(focused ? focusTicks : fullTicks).map(n => <i aria-hidden="true" className="ps-rule-y" key={n} style={{top:y(n) + "%"}}/>)}
        {PROTOCOLS.map(({key}, i) => <i aria-hidden="true" className="ps-rule-x" key={key} data-current={protocol===key} style={{left:columnX(i) + "%"}}/>)}
        {ordered.map(row => <Series key={row.model} series={row} selected={row === selected}
          neighbors={series} {...{y,min,max,format}}/>)}
        {selected && <GapBracket values={selected.values} {...{min,max,y}}/>}
        {tooltipVisible && <>
          <i aria-hidden="true" className="ps-crosshair" style={{left:columnX(active) + "%"}}/>
          <div id={tooltipId} className="ps-tooltip" role="tooltip" data-align={active < 2 ? "end" : "start"}
            style={{"--ps-focus-x":columnX(active) + "%"}}>
            <b>{PROTOCOLS[active].key} <span>· {t(PROTOCOLS[active].label)}</span></b>
            {series.map(row => <div key={row.model}><Marker model={row.model}/><span>{MODELS[row.model]}</span>
              <strong>{format(row.values[active])}</strong></div>)}
          </div>
        </>}
      </div>
    </div>
    <div className="ps-axis-x" role="group" aria-label={t("Protocol")}>
      {PROTOCOLS.map(({key,label,detail}, i) => <button type="button" key={key}
        ref={el => { axisButtons.current[i] = el; }}
        aria-label={key + " · " + t(label)} title={t(detail)}
        aria-describedby={active === i && series.length > 0 ? tooltipId : undefined} data-inspected={active === i}
        onPointerEnter={() => setPointer(i)} onFocus={() => { setPointer(null); setKeyboard(i); }}
        aria-pressed={protocol===key} onClick={() => {setKeyboard(i); onProtocol?.(key);}} onBlur={() => setKeyboard(null)} onKeyDown={event => inspectKey(event, i)}>
        {key}
      </button>)}
    </div>
  </div>;
}

export function ProtocolScale({report, view, onModel, protocol, onProtocol}) {
  const { t, score } = useLanguage();
  const [focused, setFocused] = useState(false);
  const [asPercent, setPercent] = useState(false);
  const series = modelOrder.filter(id => report?.models?.includes(id)).map(model => ({
    model,
    values: PROTOCOLS.map(({key}) => report.metrics?.find(row =>
      row.protocol === key && row.model === model)?.mean_patient_dice ?? null),
  }));
  const outsideFocus = series.some(row => row.values.some(v =>
    Number.isFinite(v) && (v < focusRange[0] || v > focusRange[1])));
  const scope = [sourceLabel(view.state,t),reportSeedScope(report,t) || t("Training seeds not recorded")].join(" · ");
  const rangeLabel = focusRange.map(n => score(n).slice(0, -1)).join("–");
  return <section className="protocol-scale" aria-labelledby="protocol-scale-title">
    <div className="ps-head">
      <div><h2 id="protocol-scale-title">{t("Protocol scale")}</h2>
        <p>{t("Patient-level pooled Dice")}</p></div>
      <div className="ps-controls">
        <ScaleButtons label={t("Axis range")} value={focused} onChange={setFocused}
          options={[[true,t("Focus") + " (" + rangeLabel + ")"],[false,"0–1"]]}/>
        <ScaleButtons label={t("Display units")} value={asPercent} onChange={setPercent}
          options={[[false,"0.xxx"],[true,"%"]]}/>
      </div>
    </div>
    {series.length > 0 && <div className="ps-models" role="group" aria-label={t("Model")}>
      {series.map(({model}) => <button type="button" key={model} data-model={model}
        aria-pressed={model === view.model} onClick={() => onModel(model)}><Marker model={model}/>{MODELS[model]}</button>)}
    </div>}
    {series.length>0 && <div className="sc-foot"><span>{scope}</span><LadderDownload {...{series,focused,asPercent,scope,protocol,model:view.model}}/></div>}
    <ProtocolPlot {...{series,model:view.model,onModel,focused,asPercent,protocol,onProtocol}}/>
    {outsideFocus && focused && <p className="ps-outside" role="status">{t("Some values lie outside the focus range.")}</p>}
  </section>;
}

function LadderDownload({series,model,scope,focused,asPercent,protocol}) {
  const {t,score,percent,points}=useLanguage();
  const fmt=asPercent ? percent : score;
  const [min,max]=focused?focusRange:[0,1];
  const x=i=>151+189*i, y=n=>36+(max-n)/(max-min)*260;
  const [a,b]=series.find(row=>row.model===model)?.values || [];
  const notes=series.map(row=>MODELS[row.model]+"   ·   "+row.values.map((v,i)=>PROTOCOLS[i].key+" "+fmt(v)).join("    /    "));
  return <ChartExport name="protocols" title={t("Protocol scale")+"  ·  "+t("Patient-level pooled Dice")}
    scope={[scope,MODELS[model],protocol].filter(Boolean).join(" · ")} notes={notes}>
    <svg viewBox="0 0 860 356" fontSize="15" fill="var(--ink)">
      {(focused?focusTicks:fullTicks).map(n=><g key={n}><text x="66" textAnchor="end" y={y(n)+5}>{fmt(n)}</text>
        <path d={"M80 "+y(n)+"H835"} stroke="var(--line-strong)"/></g>)}
      {PROTOCOLS.map(({key},i)=><g key={key}>
        <path d={"M"+x(i)+" 36V296"} stroke={key===protocol?"var(--muted)":"var(--line-strong)"} strokeDasharray="4 5"/>
        <text x={x(i)} y={330} textAnchor="middle">{key}</text></g>)}
      {[...series].sort((a,b)=>Number(a.model===model)-Number(b.model===model)).map(row=>
        <g key={row.model} opacity={row.model===model?1:.94} strokeDasharray={row.model===model?"none":"5 4"}>
          <svg x={78} y={28} width={756} height={276} viewBox="78 28 756 276" overflow="hidden">
            <path stroke={modelInk[row.model]} strokeWidth={row.model===model?3:1.6} fill="none"
              d={row.values.map((v,i)=>Number.isFinite(v)?(Number.isFinite(row.values[i-1])?"L":"M")+x(i)+" "+y(v):"").join(" ")}/>
          </svg>
          {row.values.map((v,i)=>Number.isFinite(v)&&v>=min&&v<=max&&
            <SymbolMark key={i} x={x(i)} y={y(v)} model={row.model} strokeDasharray="none"/>)}
        </g>)}
      {[a,b].every(v=>Number.isFinite(v)&&v>=min&&v<=max)&&<g>
        <path d={"M236 "+y(a)+"h18m-9 0V"+y(b)+"m-9 0h18"} stroke="var(--gap-color)" strokeWidth="2"/>
        <text x={245} textAnchor="middle" y={Math.min(y(a),y(b))-14}>Δ {points(100*(a-b))}</text></g>}
    </svg>
  </ChartExport>;
}
