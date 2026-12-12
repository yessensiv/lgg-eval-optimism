import assert from "node:assert/strict";
import fs, { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test from "node:test";
import { parameterCount } from "../lib/architecture.mjs";
import { assembleReport, modelSeedCount, parseCsv, protocolDrop } from "../lib/report.mjs";
import { csvExport, markdownExport, reportDocument } from "../lib/report-export.mjs";
import { importReport } from "../lib/report-import.mjs";
import { readReport } from "../lib/report-reader.mjs";
import { loadReport, selectPublishedReport } from "../lib/publication.mjs";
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
test("revision keeps explicit clean and dirty states distinct from an absent flag", () => {
  for (const flag of [true, false, undefined]) {
    const report = assembleReport({ ...log, git_hash: "abc123", git_dirty: flag }, fixtureTables());
    const revision = "abc123 · " + (flag === undefined ? "dirty state not recorded" : "git_dirty = " + flag);
    assert.deepEqual(reportDocument(report).metadata.at(-1), ["Revision", revision]);
    assert.ok(markdownExport(report).includes(revision));
  }
});

test("Markdown, printable tables and CSV preserve report-specific figures, precision and verification", () => {
  const r=fixtureReport();
  for (const language of ["en", "ru", "kk"]) {
    const partial = reportDocument({...r, seedsByModel:{}}, language, "draft");
    assert.doesNotMatch(partial.summary.join(" "), /seed|undefined|NaN|\{\w+\}/i);
    assert.doesNotMatch(partial.metrics.headers.join(" "), /seed/i);
    assert.deepEqual(partial.contrasts.rows[0].slice(-3), ["—", "—", "—"]);
    const scoped = reportDocument(r, language, "draft");
    assert.match(scoped.summary[0], /seed 14/);
    assert.doesNotMatch(scoped.summary[0], /seed 1(?:5|6)|\{\w+\}/);
  }
  r.contrasts = r.contrasts.map(row => ({...row, holm_family_size: r.contrasts.length}));
  const doc=reportDocument(r);
  assert.equal(doc.metrics.rows.length,4); assert.equal(doc.contrasts.rows.length,3);
  const md=markdownExport(r);
  for (const token of ["0.750", "95%", "< 0.0001", "Manifest-verified folds: 4", "a".repeat(64)]) assert.ok(md.includes(token),token);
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

test("the route confines an external checkout to draft, final and synthetic report folders", async (t) => {
  const { GET } = await import("../app/api/study-report/route.js");
  const workspace = path.resolve(".next");
  await mkdir(workspace, {recursive: true});
  const root = await mkdtemp(path.join(workspace, "report-checkout-"));
  const saved = process.env.LGG_REPORT_ROOT;
  t.after(async () => {
    if (saved === undefined) delete process.env.LGG_REPORT_ROOT;
    else process.env.LGG_REPORT_ROOT = saved;
    await rm(root, {recursive: true, force: true});
  });
  process.env.LGG_REPORT_ROOT = root;

  async function publish(relative, manifest = log) {
    const dir = path.join(root, relative);
    await mkdir(dir, {recursive: true});
    await writeFile(path.join(dir, "report.json"), JSON.stringify(manifest));
  }
  async function get(query) {
    return GET(new Request("http://localhost/api/study-report?" + new URLSearchParams(query)));
  }
  for (const dir of ["results", "report_final", "results/report_final", "results/real/runs"]) await publish(dir);
  assert.deepEqual(await (await get({dataset: "real"})).json(), {bundle: null});
  await publish("results/real/draft_review");
  const draft = (await (await get({source: "draft"})).json()).bundle;
  assert.equal(draft.source, "draft");
  await publish("results/real/report_final", {...log, presets: ["final"]});
  assert.equal((await (await get({dataset: "real"})).json()).bundle.source, "final");
  assert.equal((await (await get({match: draft.digest})).json()).bundle.source, "draft");
  await publish("results/synthetic", {...log, dataset: "synthetic"});
  assert.equal((await (await get({dataset: "synthetic"})).json()).bundle.report.dataset, "synthetic");
  assert.equal((await get({source: "../runs"})).status, 422);

  process.env.LGG_REPORT_ROOT = "relative";
  assert.equal((await get({})).status, 422);
  process.env.LGG_REPORT_ROOT = root;
  await t.test("rejects links in a manifest-listed table path", async (linkTest) => {
    const other = path.join(root, "non-report-directory");
    const link = path.join(root, "results/real/draft_review/tables");
    await mkdir(other);
    try {
      await symlink(other, link, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if (error.code !== "EPERM") throw error;
      // Restricted Windows accounts cannot create junctions. Exercise the
      // same canonical-path comparison with the OS answer for this fixture.
      const canonical = fs.realpath;
      const resolver = linkTest.mock.method(fs, "realpath", name =>
        canonical(name.startsWith(link + path.sep) ? path.join(other, path.basename(name)) : name));
      syncBuiltinESMExports();
      linkTest.after(() => { resolver.mock.restore(); syncBuiltinESMExports(); });
    }
    await writeFile(path.join(other, "metrics_comparison.csv"), fixtureTables()["tables/metrics_comparison.csv"]);
    assert.equal((await get({source: "draft"})).status, 422);
  });
});

test("report loading preserves HTTP status to distinguish an unreadable report from pending evidence", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({error: "Invalid or unreadable report"}, {status: 422}));
  await assert.rejects(loadReport("real", "auto"), error => error.status === 422);
});

test("the first server render honors the initial report, pending result or HTTP failure", async () => {
  const { register } = await import("node:module");
  register("./jsx-loader.mjs", import.meta.url);
  const { useReportSelection } = await import("../app/report-source.jsx");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");

  function Selection({ initial, refreshKey = 0 }) {
    const view = useReportSelection(refreshKey, initial);
    return [view.activeSource ?? "-", view.loading, view.error, view.errorStatus ?? "-", view.report?.dataset ?? "-"].join("/");
  }
  function render(initial, refreshKey) {
    return renderToStaticMarkup(createElement(Selection, {initial, refreshKey}));
  }
  const draft = {bundle: {source: "draft", report: fixtureReport()}};
  assert.equal(render(draft), "draft/false/false/-/real");
  assert.equal(render({bundle: null}), "-/false/false/-/-");
  assert.equal(render({error: true, errorStatus: 422}), "-/false/true/422/-");
  assert.equal(render(null), "-/true/false/-/-");
  assert.equal(render(draft, 1), "-/true/false/-/-");
});
