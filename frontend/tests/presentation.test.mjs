import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {register} from "node:module";
import {createElement as h} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {overviewData,seedScope} from "../lib/overview-data.mjs";
import {studyFormats} from "../lib/study.mjs";
import {translate,LANGUAGES} from "../lib/locale.mjs";
import {messages} from "../lib/messages.mjs";
import {report,digest,splits} from "./presentation-data.mjs";
import {authorText,auditScope,cohortSummary,formatPoint,intervalDecision,navigate,pairedResults,
  scenes,splitRows,statusLabel,verifiedModels} from "../lib/presentation.mjs";

register("./jsx-loader.mjs",import.meta.url);
const {Slide}=await import("../app/presentation.jsx");
const {LanguageProvider}=await import("../app/language.jsx");

function render(scene,data=report,source="draft",language="en",model="unet",key=digest){
  const view=overviewData(data,source,model);
  const props={scene,report:data,digest:key,view,fold:0,asset:{data:splits}};
  const t=(k,v)=>translate(language,k,v);
  return statusLabel(props,t)+" "+renderToStaticMarkup(h(LanguageProvider,{initialLanguage:language},h(Slide,props)));
}

test("deck navigation stays within the seven scenes and Escape exits",()=>{
  assert.equal(scenes.length,7);
  assert.equal(navigate(0,"ArrowLeft"),0);
  assert.equal(navigate(6,"ArrowRight"),6);
  for(let i=0;i<7;i++){
    if(i<6)assert.equal(navigate(i,"ArrowRight"),i+1);
    if(i)assert.equal(navigate(i,"ArrowLeft"),i-1);
    assert.equal(navigate(i,"Escape"),null);
    assert.equal(navigate(i,"Tab"),i);
  }
});

test("each scene follows dashboard state without inheriting draft numbers in pending or unrelated reports",()=>{
  const synthetic={...report,dataset:"synthetic",index:null,seedsByModel:{},metrics:[],contrasts:[]};
  for(const i of scenes.keys()){
    for(const source of ["draft","published","api"]){
      const html=render(i,report,source);
      assert.ok(html.includes('data-scene="'+(i+1)+'"'));
      assert.ok(html.includes({draft:"Draft",published:"Published report",api:"Study API"}[source]));
      assert.ok(html.includes(seedScope([splits.seed],s=>s.replace("{seed}",splits.seed))));
      assert.doesNotMatch(html,/undefined|NaN|\{\w+\}/);
    }
    for(const data of [null,synthetic]){
      const html=render(i,data);
      assert.ok(html.includes(data?"Synthetic":"Report pending"));
      assert.doesNotMatch(html,/pd-protocol"|pd-estimate"|pd-model"|pd-census|pd-ci"|pd-outcomes|seed \d+ only/);
    }
  }
  const mismatched=render(2,report,"draft","en","unet","wrong");
  assert.match(mismatched,/No verified split/);
  assert.equal(verifiedModels(report,"wrong").length,0);
  assert.equal(verifiedModels({...report,config:{training:{base_channels:1}}},digest).length,0);
  assert.equal(cohortSummary({...report,seedsByModel:{}},digest,splits).plans,null);
});

test("split counts, verified parameters, observed model, Holm family and paired intervals match the exports",()=>{
  const summary=cohortSummary(report,digest,splits);
  for(const {fold} of splits.protocols.A){
    const [a,...rest]=splitRows(summary.plans,fold);
    assert.equal(a.leakage,a.patients.filter(p=>p.leaked).length);
    assert.ok(a.leakage>0 && rest.every(r=>r.leakage===0));
  }
  const {integer,score,points}=studyFormats("en");
  const parameters=verifiedModels(report,digest);
  assert.equal(parameters.length,report.models.length);
  for(const {id,count} of parameters){
    assert.ok(render(3).includes(integer.format(count)));
    const [ab,,matched]=pairedResults(report,id);
    const results=render(4,report,"draft","en",id);
    assert.ok(results.includes(points(ab.points)));
    assert.ok(results.includes(score(report.metrics.find(m=>m.protocol==="C"&&m.model===id).mean_patient_dice)));
    assert.ok(results.includes("family = "+ab.family));
    if(ab.p<1e-4)assert.ok(results.includes("&lt; 0.0001"));
    assert.ok(matched.low<=0&&matched.high>=0);
    assert.match(render(6,report,"draft","en",id),/Difference not established/);
  }
  assert.match(render(3),/individual effects cannot be separated/);
});

test("intervals touching or spanning zero never produce directional conclusions, even after reversing a pair",()=>{
  const row=report.contrasts[0];
  for(const [ci_low,ci_high] of [[0,0],[-.01,0],[0,.01],[-.1,.3]]){
    const r={...row,ci_low,ci_high};
    assert.equal(intervalDecision(r),"Difference not established");
    const reversed={...r,protocol_left:r.protocol_right,protocol_right:r.protocol_left};
    const data={...report,contrasts:[reversed]};
    for(const lang of Object.keys(LANGUAGES)){
      const text=render(6,data,"draft",lang,r.model);
      assert.ok(text.includes(translate(lang,"Difference not established")));
      for(const sign of ["Higher","Lower"])assert.ok(!text.includes(translate(lang,sign+" Dice for {protocol}",{protocol:"A"})));
    }
  }
  assert.equal(intervalDecision({...row,ci_low:-.2,ci_high:-.1}),"Lower Dice for {protocol}");
  assert.equal(intervalDecision({...row,ci_low:.1,ci_high:.2}),"Higher Dice for {protocol}");
  for(const patch of [{ci_high:NaN},{confidence_level:.9},{ci_high:-1}])assert.equal(intervalDecision({...row,...patch}),null);
  assert.match(formatPoint(.00001,studyFormats("ru")),/^\+1,00e-5$/);
});

test("limitations preserve the recorded protocol, audited fold, observed seed, small cohort, TSS and clinical scope",()=>{
  const codes=["unet","resnet_unet"].map(model=>({protocol:"A",model,seed:splits.seed,
    scope:"equivalence verified byte-for-byte on fold 0 only; remaining folds covered by extrapolation"}));
  const scoped={...report,meta:{verification:{...report.meta.verification,training_code_equivalence:codes}}};
  assert.equal(auditScope({...scoped,seedsByModel:{}}).length,0);
  assert.deepEqual(auditScope(report),[]);
  for(const lang of Object.keys(LANGUAGES)){
    const text=render(5,scoped,"draft",lang);
    for(const k of ["Only observed training seeds are covered. Stability across other seeds remains unknown.",
      "TSS identifies where tissue was collected. It is a proxy for the institution.",
      "A small cohort limits how far these results generalize.","Byte-for-byte verification on fold {fold} only.",
      "This evaluation has no clinical validation."])assert(text.includes(translate(lang,k,{fold:0})),k);
    for(const value of ["A/unet","A/resnet_unet","EZ n="+splits.sites.get("EZ"),"low n"])assert.ok(text.includes(value));
  }
});

test("all presentation keys have localized copy and author notes require an exact report and language match",async()=>{
  const dict=new Map(messages.map(row=>[row[0],row]));
  const keys=new Set(scenes);
  for(const file of ["app/presentation.jsx","app/presentation-launcher.jsx","lib/presentation.mjs"]){
    const src=await readFile(new URL("../"+file,import.meta.url),"utf8");
    for(const [,key] of src.matchAll(/\bt\("([^"]+)"/g))keys.add(key);
  }
  for(const key of keys)assert.ok(dict.get(key)?.every(s=>s.trim()),key);
  for(const lang of Object.keys(LANGUAGES))for(const i of scenes.keys()){
    const text=render(i,report,"draft",lang);
    assert(text.includes(translate(lang,scenes[i])));
    assert.doesNotMatch(text,/\{\w+\}|NaN|undefined/);
  }
  const notes={reportSha256:digest,en:" example "};
  assert.equal(authorText(notes,"en",digest),"example");
  assert.equal(authorText(notes,"ru",digest),"");
  assert.equal(authorText(notes,"en","wrong"),"");
});
