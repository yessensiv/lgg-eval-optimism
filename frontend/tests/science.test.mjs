import {strict as assert} from "node:assert";
import {readFile} from "node:fs/promises";
import {register} from "node:module";
import test from "node:test";
import {createElement as h} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {decodeCharts, heatColor, lowDice, models, patientsFor, pointScale, protocols, quartiles, sameStudy, swarm} from "../lib/science.mjs";
import {messages} from "../lib/messages.mjs";
import {translate,LANGUAGES} from "../lib/locale.mjs";
import {seedScope,sourceLabel} from "../lib/overview-data.mjs";

register("./jsx-loader.mjs", import.meta.url);
const {LanguageProvider}=await import("../app/language.jsx");
const {Forest,Heatmap,PatientChart,Learning}=await import("../app/science-plots.jsx");
const {ProtocolScale}=await import("../app/protocol-scale.jsx");
const raw=await readFile(new URL("../public/study/scientific-charts.json",import.meta.url));
const data=await decodeCharts(raw);
const active={
  models, dataset:"real",index:{n_patients:data.nPatients,n_slices:data.nSlices},
  meta:{verification:{current_dataset_sha256:data.cohortSha256}},
  seedsByModel:Object.fromEntries(models.map(m=>[m,[data.seed]])),
  metrics:data.series,contrasts:data.contrasts
};

test("verified charts never attach patient data to a different report, seed, score or cohort",async()=>{
  const digest=data.reportSha256;
  assert.ok(sameStudy(data,active,digest));
  assert.equal(sameStudy(data,active,null),false);
  for(const patch of [{dataset:"synthetic"},{seedsByModel:{}},{meta:{}},{contrasts:[]},
    {metrics:active.metrics.map(x=>({...x,mean_patient_dice:x.mean_patient_dice/2}))}])
    assert.equal(sameStudy(data,{...active,...patch},digest),false);
  await assert.rejects(decodeCharts(raw.subarray(1)),/SHA-256/);
});

test("all 12 cells have complete patient scores, matched contrasts and best validation epochs",()=>{
  assert.equal(data.series.length,12);
  assert.equal(data.people.length,data.nPatients);
  assert.equal(new Set(data.people.map(p=>p.id)).size,data.nPatients);
  for (const model of models) {
    const rows=data.contrasts.filter(r=>r.model===model);
    assert.equal(rows.length,5);
    for(const row of rows) {
      assert.equal(row.holm_family_size,rows.length);
      assert.ok(row.ci_low<=row.ci_high && row.confidence_level===.95);
      const score=p=>data.series.find(r=>r.model===model&&r.protocol===p).mean_patient_dice;
      assert.ok(Math.abs(score(row.protocol_left)-score(row.protocol_right)-row.mean_difference)<1e-12);
    }
    for(const protocol of protocols) {
      const list=patientsFor(data,model,protocol);
      assert.equal(list.length,data.nPatients);
      assert.ok(list.every(p=>p.dice>=0&&p.dice<=1&&Number.isSafeInteger(p.size)&&p.size>0));
      const mean=list.reduce((a,p)=>a+p.dice,0)/list.length;
      assert.ok(Math.abs(mean-data.series.find(s=>s.protocol===protocol&&s.model===model).mean_patient_dice)<1e-12);
      const runs=data.runs.filter(r=>r.model===model&&r.protocol===protocol);
      assert.deepEqual(runs.map(r=>r.fold),[0,1,2,3,4]);
      for(const run of runs) {
        assert.equal(run.epochs[run.best-1][1],Math.max(...run.epochs.map(row=>row[1])));
        assert.ok(run.epochs.every(([loss,v])=>Number.isFinite(loss)&&loss>=0&&v>=0&&v<=1));
      }
    }
  }
  assert.ok(patientsFor(data,models[0],"C").some(p=>p.site==="FG"&&p.dice<lowDice));
});

test("distribution uses linear quartiles and bounded horizontal Dice positions",()=>{
  assert.deepEqual(quartiles([1,.5,.25,0,.75]),[.25,.5,.75]);
  assert.deepEqual(quartiles([0,1]),[.25,.5,.75]);
  assert.throws(()=>quartiles([1.1]));
  assert.throws(()=>quartiles([]));
  for(const row of data.series) {
    const offsets=swarm(row.dice,300,23);
    assert.ok(offsets.every(x=>Math.abs(x)<=23));
    assert.deepEqual(offsets,swarm(row.dice,300,23));
  }
  const axis=pointScale(-.3,.7);
  assert.ok(axis[0]<=-.3&&axis.at(-1)>=.7&&axis.includes(0));
  for(let i=0;i<=1000;i++)assert.ok(heatColor(i/1000).contrast>=4.5);
});

test("every scientific view renders localized scope and export controls on both layouts",async()=>{
  const catalog=new Set(messages.map(([en])=>en));
  for(const f of ["scientific-charts","science-plots","chart-export"]) {
    const source=await readFile(new URL("../app/"+f+".jsx",import.meta.url),"utf8");
    for(const [,key] of source.matchAll(/\bt\("([^"]+)"/g))assert.ok(catalog.has(key),key);
  }
  for(const lang of Object.keys(LANGUAGES)) for(const w of [320,1100]) {
    const t=(s,v)=>translate(lang,s,v);
    const scope=sourceLabel(data.state,t)+" · "+seedScope([data.seed],t);
    const props={w,compact:w<660,scope,data,series:data.series,contrasts:data.contrasts,
      protocol:"C",model:models[0],report:active,view:{model:models[0],state:data.state},
      run:data.runs.find(r=>r.model===models[0]&&r.protocol==="C")};
    for(const [comp,plot] of [[ProtocolScale,"ladder"],[Forest,"forest"],[Heatmap,"heatmap"],
      [PatientChart,"scatter"],[PatientChart,"distribution"],[Learning,"learning"]]) {
      const html=renderToStaticMarkup(h(LanguageProvider,{initialLanguage:lang},h(comp,{...props,plot})));
      assert.ok(html.includes(scope),plot);
      assert.ok(html.includes(">SVG<")&&html.includes(">PNG<"),plot);
      assert.doesNotMatch(html,/NaN|undefined|Infinity|\{\w+\}/);
      if(plot==="heatmap")assert.equal((html.match(/role="button"/g)||[]).length,12);
      if(plot==="forest")assert.match(html,/&lt; 0[.,]0001/);
      if(plot==="scatter")assert.ok(html.includes("FG")&&html.includes("TP + FN"));
      if(plot==="distribution")assert.equal((html.match(/<title>/g)||[]).length,data.nPatients*protocols.length);
      if(plot==="learning")assert.match(html,/0[.,]64/);
    }
  }
});
