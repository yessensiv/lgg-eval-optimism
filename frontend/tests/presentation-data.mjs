// Local test adapter. Only the UI's pinned exports are read, never a checkout or API.
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {decodeMembership} from "../lib/cohort.mjs";
import {decodeCharts,models,sameStudy} from "../lib/science.mjs";

const bytes=file=>readFile(new URL("../public/study/"+file+".json",import.meta.url));
export const splits=await decodeMembership(await bytes("split-membership"));
const data=await decodeCharts(await bytes("scientific-charts"));
export const digest=data.reportSha256;
assert.equal(splits.reportSha256,digest);
assert.equal(data.seed,splits.seed);
assert.equal(data.nPatients,data.people.length);
assert.equal(data.nPatients,splits.nPatients);
assert.equal(data.cohortSha256,splits.cohortSha256);
assert.equal(data.nSlices,splits.nSlices);

export const report={
  models,dataset:"real",
  index:{n_patients:data.nPatients,n_slices:data.nSlices,
    sites:[...splits.sites].map(([site,n])=>({site,n_patients:n,low_n:n<splits.minN}))},
  meta:{verification:{current_dataset_sha256:data.cohortSha256}},
  seedsByModel:Object.fromEntries(models.map(id=>[id,[data.seed]])),
  metrics:data.series.map(({model,protocol,mean_patient_dice})=>({model,protocol,mean_patient_dice})),
  contrasts:data.contrasts.map(row=>{
    const scores=key=>data.series.find(r=>r.model===row.model&&r.protocol===key).dice;
    const a=scores(row.protocol_left),b=scores(row.protocol_right);
    assert.equal(a.length,data.nPatients);
    assert.equal(b.length,data.nPatients);
    assert(Math.abs(a.reduce((sum,v,i)=>sum+v-b[i],0)/a.length-row.mean_difference)<1e-12);
    return {...row,alternative:"two-sided",n_matched:a.length};
  })
};
assert(sameStudy(data,report,digest));
export const bundle={source:data.state,digest,report};
