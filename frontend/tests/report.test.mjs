import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { parameterCount } from "../lib/architecture.mjs";
import { assembleReport, modelSeedCount, parseCsv, protocolDrop } from "../lib/report.mjs";
import { csvExport, markdownExport, reportDocument } from "../lib/report-export.mjs";
import { importReport } from "../lib/report-import.mjs";
import { readReport } from "../lib/report-reader.mjs";
import { selectPublishedReport } from "../lib/publication.mjs";
import { fixtureManifest as log, fixtureReport, fixtureTables } from "./report-fixture.mjs";

test("Pages selects the requested publication and matches uploaded manifests by digest", () => {
  const final = { source: "final", digest: "final-digest" };
  const draft = { source: "draft", digest: "draft-digest" };
  assert.equal(selectPublishedReport([final, draft], "auto", null), final);
  assert.equal(selectPublishedReport([final, draft], "auto", draft.digest), draft);
  assert.equal(selectPublishedReport([final, draft], "final", draft.digest), null);
  assert.equal(selectPublishedReport([draft], "auto", "other"), null);
  assert.equal(selectPublishedReport([], "auto", null), null);
});

test("one active report supplies patients, slice strata, sites, observed seeds and A–C differences", () => {
  const a = fixtureReport(0.75), b = fixtureReport(0.5);
  assert.deepEqual(a.missing, []);
  assert.deepEqual(a.seedsByModel.unet,[14]);
  assert.equal(modelSeedCount(a,"unet"),1);
  assert.equal(a.index.n_slices,5);
  assert.deepEqual(a.index.sites[0], {site:"01", low_n:true,n_patients:2,n_slices:5,n_positive_slices:2,n_empty_slices:3});
  assert.equal(protocolDrop(a,"unet").drop,0.5);
  assert.equal(protocolDrop(b,"unet").drop,0.25);
});
test("partial or wrong-cohort evidence produces pending metrics, not scores from another report", () => {
  const tables = fixtureTables();
  const key = "tables/metrics_comparison.csv";
  for (const text of [undefined,tables[key].replace("real,", "synthetic,"), tables[key].split("\n").slice(0,2).join("\n")]) {
    const r=assembleReport(log,{[key]:text});
    assert.deepEqual(r.metrics,[]); assert.equal(modelSeedCount(r,"unet"),null);
    assert.equal(protocolDrop(r,"unet").drop,null);
    assert.equal(r.index.n_slices,null); assert.equal(r.index.n_patients,2);
  }
  assert.throws(()=>assembleReport({...log,models:["unknown"]}));
});
test("Markdown, printable tables and CSV preserve report-specific figures, precision and verification", () => {
  const r=fixtureReport();
  const doc=reportDocument(r);
  assert.equal(doc.metrics.rows.length,4); assert.equal(doc.contrasts.rows.length,3);
  const md=markdownExport(r);
  for (const token of ["0.750", "95%", "2.00 × 10⁻⁶", "Manifest-verified folds: 4", "a".repeat(64)]) assert.ok(md.includes(token),token);
  assert.match(markdownExport(r,"ru"),/Парные контрасты/);
  const localized = reportDocument(r, "ru");
  assert.equal(localized.metadata[0][1], "Когорта МРТ TCGA–LGG");
  assert.match(localized.contrasts.rows[0][4], /\[-0,100; 0,300\]/);
  assert.doesNotMatch(markdownExport(fixtureReport(0.4)),/0\.750/);
  const rows=[{note:'one, "two"\nthree',ci_low:-0.1,p_value:1e-17,site:"01",n_slices:0,ci_high:null}];
  assert.deepEqual(parseCsv(csvExport(rows)),rows);
  assert.equal(csvExport([]),""); assert.match(csvExport([{note:"=bad"}]),/'=bad/);
});
test("a browser can open a manifest, attach its CSVs, and replace it without retaining old tables", async () => {
  const file = new File([JSON.stringify(log)], "report.json");
  const initial = await importReport([file]);
  assert.deepEqual(initial.report.metrics,[]);
  const files=Object.entries(fixtureTables()).map(([path,text])=>new File([text],path.split("/").at(-1)));
  const complete = await importReport(files,initial);
  assert.equal(complete.report.metrics.length,4);
  assert.deepEqual((await importReport([file],complete)).report.metrics,[]);
  await assert.rejects(importReport(files));
  await assert.rejects(importReport([new File(["unrelated"], "unrelated.csv")], initial), /No listed report files/);
});
test("folder imports resolve nested tables and figures only within the selected report", async () => {
  function fileAt(path, content) {
    const file = new File([content], path.split("/").at(-1));
    Object.defineProperty(file, "webkitRelativePath", { value: path });
    return file;
  }
  const figure = "plots/prediction_grid_C.png";
  const manifest = { ...log, files: [...log.files, figure] };
  const files = [
    fileAt("package/report.json", JSON.stringify(manifest)),
    ...Object.entries(fixtureTables()).map(([path, csv]) => fileAt("package/" + path, csv)),
    fileAt("outside/tables/metrics_comparison.csv", "unrelated"),
    fileAt("package/" + figure, "test image bytes"),
  ];
  const opened = await importReport(files);
  assert.deepEqual(opened.report.missing, []);
  assert.deepEqual(opened.report.figureProtocols, ["C"]);
  assert.equal(opened.figures[figure].name, "prediction_grid_C.png");
});
test("disk discovery prefers final, honours listed files, and binds individual JSON uploads by digest", async (t) => {
  const base=path.resolve(".next");
  await mkdir(base,{recursive:true});
  const root=await mkdtemp(path.join(base,"test-reports-"));
  t.after(async()=>{ if(path.dirname(root)===base) await rm(root,{recursive:true,force:true}); });
  async function publish(dir,value) {
    const parent=path.join(root,"results","real",dir);
    await mkdir(path.join(parent,"tables"),{recursive:true});
    await writeFile(path.join(parent,"report.json"),JSON.stringify({...log,presets:[dir]}));
    for (const [file,csv] of Object.entries(fixtureTables(value))) await writeFile(path.join(parent,file),csv);
  }
  await publish("draft_stage1",0.75);
  const draft=await readReport({dataset:"real"},root);
  const finalFolder = path.join(root, "report_final");
  await mkdir(finalFolder);
  await writeFile(path.join(finalFolder, "report.json"), JSON.stringify({ ...log, presets: ["final"] }));
  const standaloneFinal = await readReport({ dataset: "real" }, root);
  assert.equal(standaloneFinal.source, "final");
  assert.deepEqual(standaloneFinal.report.metrics, []);
  await publish("report_final",0.5);
  assert.equal((await readReport({dataset:"real"},root)).source,"final");
  assert.equal((await readReport({dataset:"real",match:draft.digest},root)).source,"draft");
  assert.equal(await readReport({dataset:"real",match:"0".repeat(64)},root),null);
  await assert.rejects(readReport({dataset:"../",source:"auto"},root));
});
test("parameter counts match torch model.parameters() for the default width and a smaller width", () => {
  for (const [w,values] of [[24,[4074313,22896417,4123817]],[4,[113933,21426017,115387]]]) {
    assert.deepEqual(["unet","resnet_unet","attention_unet"].map(m=>parameterCount(m,w)),values);
  }
});
