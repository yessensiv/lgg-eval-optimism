import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodeMembership, matchesReport, roles, validateMembership } from "../lib/cohort.mjs";
import { cohortMessages } from "../lib/cohort-messages.mjs";
import { LANGUAGES, translate } from "../lib/locale.mjs";
import { overviewData } from "../lib/overview-data.mjs";
import { fixtureReport } from "./report-fixture.mjs";

register("./jsx-loader.mjs",import.meta.url);
const { LanguageProvider } = await import("../app/language.jsx");
const { CohortStage, CohortExperiment } = await import("../app/cohort-stage.jsx");
const bytes = await readFile(new URL("../public/study/split-membership.json",import.meta.url));
const raw = JSON.parse(bytes);
const data = await decodeMembership(bytes);
const render = (component,props,language) => renderToStaticMarkup(
  h(LanguageProvider,{initialLanguage:language},h(component,props)));

test("the real cohort covers every slice exactly once in test in all four protocols",()=>{
  assert.equal(data.nSlices,3929);
  assert.equal(data.nPatients,110);
  assert.equal(data.sites.size,5);
  assert.deepEqual(Object.keys(data.protocols),["A","B","B_matched","C"]);
  for (const [protocol,folds] of Object.entries(data.protocols)) {
    assert.equal(folds.length,5);
    const tests = new Set();
    for (const split of folds) {
      const assignment = raw.plans[0].protocols[protocol][split.fold].roles;
      const sets = roles.map(({code},i)=>{
        const members = raw.slices.filter((_,j)=>assignment[j]===code);
        const ids = new Set(members.map(([idx])=>idx));
        assert.equal(split.counts[i].slices,members.length);
        assert.equal(split.counts[i].patients,ids.size);
        if (code==="X") for(const pair of members) {
          assert.ok(!tests.has(pair));
          tests.add(pair);
        }
        return ids;
      });
      const [train,val,tested] = sets;
      const leaks = [...train].filter(id=>val.has(id)||tested.has(id)).length;
      assert.equal(split.leakage,leaks);
      assert.equal(split.trainTest,[...train].filter(id=>tested.has(id)).length);
      if (protocol==="A") assert.ok(leaks>0 && split.trainTest>0);
      else {
        assert.equal(leaks,0);
        assert.ok([...val].every(id=>!tested.has(id)));
      }
      assert.equal(split.counts.reduce((sum,r)=>sum+r.slices,0),data.nSlices);
      for (const p of split.patients) for (const {pos,number} of p.slices) {
        assert.ok(p.parts[assignment[pos]].includes(number));
      }
    }
    assert.equal(tests.size,data.nSlices);
  }
});

test("B_matched reproduces C role sizes with pseudo-sites while C isolates a complete TSS",()=>{
  for(const c of data.protocols.C) {
    const b = data.protocols.B_matched[c.fold];
    assert.equal(c.matchingSite,b.matchingSite);
    assert.equal(c.lowN,c.matchingSite==="EZ");
    assert.equal(b.lowN,c.lowN);
    assert.deepEqual(c.counts.map(r=>r.patients), b.counts.map(r=>r.patients));
    for(const p of c.patients) {
      assert.equal(p.parts.X.length>0,p.site===c.matchingSite);
      assert.equal(b.patients[p.index].parts.X.length>0,data.pseudo[p.index]===c.matchingSite);
    }
  }
});

test("changed bytes, duplicate slice IDs, bad TSS codes, role collisions and invalid coverage fail closed",async()=>{
  await assert.rejects(decodeMembership(Buffer.concat([bytes,Buffer.from(" ")])),/SHA-256/);
  function corrupt(change,reason) {
    const copy = structuredClone(raw);
    change(copy,copy.plans[0].protocols);
    assert.throws(()=>validateMembership(copy),reason);
  }
  corrupt(x=>{x.slices[0]=x.slices[1];},/duplicate/);
  corrupt(x=>{x.patients[0][1]="XX";},/TSS/);
  corrupt((_,p)=>{p.B[0].roles=p.B[0].roles.replace("T","X");},/across roles/);
  corrupt((_,p)=>{p.A[1].roles=p.A[0].roles;},/exactly once/);
  corrupt((_,p)=>{p.C[0].matchingSite=p.C[1].matchingSite;},/holdout/);
  corrupt((_,p)=>{p.B_matched[0].matchingSite=p.C[1].matchingSite;},/do not match/);
});

test("report identity, actual training seeds and metrics must all agree",()=>{
  const fixture=fixtureReport();
  const report={...fixture,models:data.models,
    meta:{ verification:{current_dataset_sha256:data.cohortSha256} },
    index:{ n_slices:data.nSlices,n_patients:data.nPatients },
    seedsByModel:Object.fromEntries(data.models.map(m=>[m,[data.seed]])),
    metrics:data.models.flatMap(model=>fixture.metrics.map(r=>({...r,model})))};
  const matches=extra=>matchesReport(data,{...report,...extra},data.reportSha256);
  assert.ok(matches({}));
  assert.ok(!matchesReport(data,report,"other"));
  for (const extra of [{dataset:"synthetic"},{meta:{}},{index:{}},{metrics:undefined},{metrics:[null]},{metrics:[]},{seedsByModel:{}}]) assert.ok(!matches(extra));
  const pending=render(CohortExperiment,{report:{...report,dataset:"synthetic"}},"en");
  assert.match(pending,/no matching verified split/);
  assert.doesNotMatch(pending,/cs-raster|TCGA_/);
});

test("the SVG fallback renders every slice, typed role counts and localized controls without WebGL",()=>{
  const report=fixtureReport();
  const view=overviewData(report,"draft","unet");
  for (const lang of Object.keys(LANGUAGES)) {
    for (const [key,kk,ru] of cohortMessages) {
      assert.equal(translate(lang,key),{en:key,kk,ru}[lang]);
      if (lang!=="en") assert.notEqual(translate(lang,key),key);
    }
    for(const [protocol,folds] of Object.entries(data.protocols)) {
      const selected=folds.find(s=>s.lowN) || folds[0];
      const page=render(CohortStage,{data,view,protocol,fold:selected.fold},lang);
      assert.match(page,/<svg class="cs-raster"/);
      assert.doesNotMatch(page,/<canvas|NaN|undefined|\{\w+\}/);
      assert.equal(page.match(/class="cs-column"/g).length,data.nPatients);
      assert.equal(page.match(/M1\.5 /g).length,data.nSlices);
      assert.match(page,/<table class="cs-counts">/);
      assert.ok(page.match(/<caption>.*?<\/caption>/)[0].includes(translate(lang,"Draft")));
      for(const label of ["Cohort split","All folds","Patient inspector","Patient ID","Training","Test","Validation","Draft"]) {
        assert.ok(page.includes(translate(lang,label)),lang+" "+label);
      }
      if (selected.lowN) assert.ok(page.includes("EZ")&&page.includes("low n"));
      assert.equal(page.includes('data-leak="true"'),protocol==="A");
    }
  }
});
