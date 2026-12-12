import assert from "node:assert/strict";
import test from "node:test";
import { translate } from "../lib/locale.mjs";
import { chartModels, contrastRows, protocolSeries, seedStatus, sortedSites, studyHighlights } from "../lib/visuals.mjs";
import { fixtureReport } from "./report-fixture.mjs";

function threeModels() {
  const r = fixtureReport();
  const models = ["unet","resnet_unet","attention_unet"];
  const scores = {unet:0.3,resnet_unet:0.6,attention_unet:0.6};
  const leaks = {unet:0.1,resnet_unet:-0.2,attention_unet:0.075};
  return {...r,models, metrics:models.flatMap(model=>r.metrics.map(row=>({...row,model,
    mean_patient_dice:row.protocol==="C" ? scores[model] : row.mean_patient_dice}))),
    contrasts:models.flatMap(model=>r.contrasts.map(row=>({...row,model,
      mean_difference:row.protocol_left==="A" ? leaks[model] : row.mean_difference}))),
    seedsByModel:{unet:[14],resnet_unet:[15],attention_unet:[14,16]}};
}

test("overview KPIs retain ties, rank held-out means and use the signed paired leakage contrast",()=>{
  const r=threeModels(), highlights=studyHighlights(r);
  assert.deepEqual(highlights.best,{value:0.6,models:["resnet_unet","attention_unet"]});
  assert.deepEqual(highlights.leakage,{value:0.1,models:["unet"]});
  assert.match(highlights.takeaway,/Every reported model scored higher when slices/);
  assert.equal(studyHighlights({...r,contrasts:[]}).leakage,null);
  assert.equal(studyHighlights(null).best,null);
  const mixed={...r,metrics:r.metrics.map(row=>row.model==="unet" && row.protocol==="C" ? {...row,mean_patient_dice:0.9} : row)};
  const text=studyHighlights(mixed).takeaway;
  assert.match(text,/differed across models/);
  for(const language of ["kk","ru"]) assert.notEqual(translate(language,text),text);
});
test("chart series and paired estimates follow the active report and retain orientation",()=>{
  const r=threeModels();
  assert.deepEqual(chartModels(r),["resnet_unet","attention_unet","unet"]);
  const series=protocolSeries(r);
  assert.deepEqual(series.map(x=>x.protocol),["A","B","B_matched","C"]);
  assert.equal(series[3].resnet_unet,0.6);
  const contrasts=contrastRows(r,"unet");
  assert.deepEqual(contrasts.map(x=>[x.left,x.right]),[["A","B"],["A","C"],["B","C"],["B_matched","B"],["B_matched","C"]]);
  assert.equal(contrasts[1].value,null);
  const reversed=contrasts[3].value;
  assert.deepEqual([reversed.mean_difference,reversed.ci_low,reversed.ci_high],[-0.2,-0.3,0.1]);
  assert.equal(reversed.p_holm,0.000002);
});
test("status shows observed seeds and site chart sorts a copy by the actual cohort counts",()=>{
  const r=threeModels();
  assert.deepEqual(seedStatus(r),{ids:[14,15,16]});
  assert.deepEqual(seedStatus({...r,seedsByModel:{}}),{min:1,max:1});
  assert.equal(seedStatus(null),null);
  const sites=[{site:"EZ",n_patients:1,low_n:true},{site:"DU",n_patients:4}];
  assert.deepEqual(sortedSites(sites).map(x=>x.site),["DU","EZ"]);
  assert.equal(sites[0].site,"EZ");
});
