import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { archiveCases } from "../lib/archive-cases.mjs";
import { decodeMembership } from "../lib/cohort.mjs";
import { classify, fromPointer, initialPoint, modelsForSlice, outcomes, size, stepPixel } from "../lib/error-pixels.mjs";
import { LANGUAGES, translate } from "../lib/locale.mjs";
import { messages } from "../lib/messages.mjs";
import { assertPixels, binary, destination, extractRows, hash } from "./export-error-rows.mjs";

register("./jsx-loader.mjs", import.meta.url);
const { LanguageProvider } = await import("../app/language.jsx");
const { SliceViewer } = await import("../app/slice-viewer.jsx");
const { PixelBars } = await import("../app/error-analysis.jsx");
const render = (C, props, lang) => renderToStaticMarkup(h(LanguageProvider,{initialLanguage:lang},h(C,props)));
const asset = JSON.parse(await readFile(destination));
const split = await decodeMembership(await readFile(new URL("../public/study/split-membership.json",import.meta.url)));
const file = name => readFile(new URL("../public/atlas/"+name,import.meta.url));
const root = process.env.LGG_ERROR_TEST_ROOT;

test("PNG <-> predictions.csv parity for every saved model and fold (" + (root ? "direct source + export" : "verified row export") + ")", async t=>{
  if (root) assert.deepEqual(await extractRows(root),asset);
  assert.equal(asset.reportSha256,split.reportSha256);
  assert.equal(asset.cohortSha256,split.cohortSha256);
  assert.equal(asset.state,split.state);
  const covered=new Set();
  for(const example of archiveCases) {
    const records=modelsForSlice(example);
    assert.deepEqual(records.map(r=>r.model).sort(),[...split.models].sort());
    const truthBytes=await file(example.reference);
    const truth=await binary(truthBytes, example.reference);
    for(const row of records) {
      const saved=example.models[row.model];
      const maskBytes=await file(saved.mask);
      assert.equal(hash(maskBytes),row.predictionSha256);
      assert.equal(hash(truthBytes),row.referenceSha256);
      assert.equal(hash(await file(example.original)),row.originalSha256);
      assert.match(row.csvSha256,/^[a-f0-9]{64}$/);
      assert.equal(row.seed,split.seed);
      const fold=split.protocols.C[row.fold];
      assert.equal(row.site,fold.matchingSite);
      assert.ok(fold.patients.find(p=>p.id===row.patient).parts.X.includes(row.slice));
      const pred=await binary(maskBytes,saved.mask);
      assertPixels(truth,pred,row);
      const {counts,pixels}=classify(truth,pred,row);
      assert.deepEqual(counts,{tp:row.tp,fp:row.fp,fn:row.fn});
      assert.equal(pixels.length,size*size);
      assert.equal(saved.empty,counts.tp+counts.fp===0);
      const point=initialPoint(pixels);
      if (counts.fp+counts.fn) assert.ok(pixels[point.y*size+point.x]>=2);
      covered.add(row.model+"/"+row.fold);
      t.diagnostic([asset.report,"seed",row.seed,row.model,row.protocol,row.fold,row.patient,row.slice,"TP/FP/FN",counts.tp,counts.fp,counts.fn].join(" "));
    }
  }
  assert.equal(covered.size,split.models.length*split.protocols.C.length);
  assert.equal(covered.size,asset.rows.length);
});

test("mismatched rows, dimensions, masks and slice identities cannot enter the comparison",async()=>{
  const sample=archiveCases[0], [row,other]=modelsForSlice(sample);
  const ref=await binary(await file(sample.reference),"reference");
  const pred=await binary(await file(sample.models[row.model].mask),"prediction");
  const wrong={...row,fn:row.fn+1};
  assert.throws(()=>assertPixels(ref,pred,wrong),/FN PNG=\d+ CSV=\d+/);
  assert.throws(()=>classify(ref,pred,wrong),/fn PNG/);
  assert.throws(()=>classify(ref,pred.slice(1),row),/dimensions/);
  pred[0]=4;
  assert.throws(()=>classify(ref,pred,row),/not binary/);
  for(const key of ["patient","site","slice","protocol","fold","seed","model","role","preset","width","height","dice"]) {
    assert.deepEqual(modelsForSlice(sample,[{...row,[key]:null}]),[],key);
  }
  for (const key of ["referenceSha256","originalSha256"]) {
    assert.deepEqual(modelsForSlice(sample,[row,{...other,[key]:"different"}]),[]);
  }
  assert.deepEqual(modelsForSlice(sample,[row,row]),[]);
  assert.deepEqual(modelsForSlice(null),[]);
});

test("loupe follows the native grid including corners and keyboard boundaries",()=>{
  const box={left:40,top:70,width:size*2,height:size*2};
  assert.deepEqual(fromPointer(40,70,box),{x:0,y:0});
  const last={x:size-1,y:size-1};
  assert.deepEqual(fromPointer(40+box.width,70+box.height,box),last);
  assert.deepEqual(stepPixel(last,"ArrowRight"),last);
  assert.deepEqual(stepPixel(last,"ArrowUp"),{...last,y:size-2});
  assert.deepEqual(stepPixel({x:1,y:0},"ArrowLeft",10),{x:0,y:0});
  assert.equal(stepPixel(last,"Tab"),null);
});

test("localized error bars contain exactly TP, FP and FN, and uploads cannot enable analysis",async()=>{
  assert.deepEqual(outcomes.map(o=>o.key),["tp","fp","fn"]);
  const keys=new Set(messages.map(m=>m[0]));
  const source=await readFile(new URL("../app/error-analysis.jsx",import.meta.url),"utf8");
  for(const [,key] of source.matchAll(/\bt\("([^"]+)"/g)) assert.ok(keys.has(key),key);
  const {model,tp,fp,fn}=asset.rows[0];
  for(const lang of Object.keys(LANGUAGES)) {
    const html=render(PixelBars,{map:{counts:{tp,fp,fn},model},peak:Math.max(tp,fp,fn)},lang);
    assert.equal((html.match(/data-outcome=/g)||[]).length,3);
    assert.doesNotMatch(html,/\bTN\b|NaN|undefined|\{\w+\}/);
    for(const o of outcomes) assert.ok(html.includes(translate(lang,o.short)));
    const upload=render(SliceViewer,{sample:null,file:{name:"upload.png"},view:"errors",model},lang);
    assert.match(upload,/class="ea-tab" disabled="" aria-pressed="false"/);
    assert.ok(upload.includes(translate(lang,"Error analysis")));
    assert.doesNotMatch(upload,/ea-bars|ea-film|lab-boundary|TCGA_/);
    const uploadResult={result:{width:size,height:size,analytics:{area_px:tp+fp}},
      images:{mask:"/predicted.png",overlay:"/overlay.png"},original:"/original.png"};
    const fallback=render(SliceViewer,{sample:null,file:{name:"upload.png"},model,view:"errors",...uploadResult},lang);
    assert.match(fallback,/class="ea-tab" disabled="" aria-pressed="false"/);
    assert.match(fallback,/src="\/original.png"/);
    assert.ok(fallback.includes("/predicted.png"));
    assert.doesNotMatch(fallback,/ea-film|ea-bars|lab-boundary|data-mode="reference"|Dice|\bTP\b|\bFP\b|\bFN\b|TCGA_/);
    const mask=render(SliceViewer,{sample:null,file:{name:"upload.png"},model,view:"mask",...uploadResult},lang);
    assert.match(mask,/src="\/predicted.png"/);
    assert.doesNotMatch(mask,/ea-film|ea-bars|original.png|lab-boundary|Dice/);
  }
});
