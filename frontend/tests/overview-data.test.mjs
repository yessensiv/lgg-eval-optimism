import assert from "node:assert/strict";
import test from "node:test";
import { overviewData, formatHolm, reportSeedScope, seedScope } from "../lib/overview-data.mjs";
import { translate } from "../lib/locale.mjs";
import { assembleReport, PROTOCOL_KEYS } from "../lib/report.mjs";
import { fixtureManifest, fixtureReport, fixtureTables } from "./report-fixture.mjs";

const en = (key, params) => translate("en", key, params);

test("the shared index labels only a seed scope verified across the displayed models", () => {
  const report = { models: ["unet", "attention_unet"], seedsByModel: { unet:[42], attention_unet:[42] } };
  assert.equal(reportSeedScope(report, en), "seed 42 only");
  report.seedsByModel.attention_unet = [43];
  assert.equal(reportSeedScope(report, en), "Training seeds vary by model");
  delete report.seedsByModel.attention_unet;
  assert.equal(reportSeedScope(report, en), null);
});

test("pending and unreadable reports retain the protocol scale without results or training seeds", () => {
  for (const error of [false, true]) {
    const view = overviewData(null, "draft", "unet", { error });
    assert.equal(view.state, error ? "error" : "pending");
    assert.equal(view.model, null);
    assert.equal(view.contrast, null);
    assert.deepEqual(view.seeds, []);
    assert.deepEqual(view.staircase, PROTOCOL_KEYS.map((protocol) => ({ protocol, dice: null })));
  }
});

test("the bundle source and actual dataset determine the status", () => {
  const report = fixtureReport();
  for (const source of ["draft", "final", "published", "uploaded", "api"]) {
    assert.equal(overviewData(report, source, "unet").state, source);
  }
  assert.equal(overviewData(report, "auto", "unet").state, "available");
  assert.equal(overviewData({ ...report, dataset: "synthetic" }, "published", "unet").state, "synthetic");
  assert.equal(overviewData(report, "draft", "unet", { error: true }).state, "draft");
});

test("only verified training seeds appear in the selected model's scope", () => {
  const tables = fixtureTables();
  const start = overviewData(assembleReport(fixtureManifest, tables), "draft", "unet");
  assert.deepEqual(start.seeds, [14]);
  assert.equal(seedScope(start.seeds, en), "seed 14 only");

  const key = "tables/patient_seed.csv";
  const [header, ...rows] = tables[key].split("\n");
  tables[key] = [header, ...[14, 15, 16].flatMap((seed) => rows.map((r) => r.replace(/,14$/, "," + seed)))].join("\n");
  const metrics = "tables/metrics_comparison.csv";
  tables[metrics] = tables[metrics].replaceAll(",2,1,5,", ",2,3,5,");
  const multiple = overviewData(assembleReport(fixtureManifest, tables), "draft", "unet");
  assert.equal(seedScope(multiple.seeds, en), "mean of seeds 14–16");
  assert.equal(seedScope([14, 16, 19], en), "mean of seeds 14, 16, 19");

  delete tables[key];
  const unknown = overviewData(assembleReport(fixtureManifest, tables), "draft", "unet");
  assert.equal(seedScope(unknown.seeds, en), null);
});

test("A minus B uses the paired estimate and interval even when the filed contrast is reversed", () => {
  const report = fixtureReport();
  const row = report.contrasts[0];
  report.contrasts = [{ ...row, protocol_left: "B", protocol_right: "A", mean_difference: -0.125,
    ci_low: -0.2, ci_high: -0.03, holm_family_size: 7 }];
  const view = overviewData(report, "draft", "unet");
  assert.deepEqual(view.contrast, { points: 12.5, low: 3, high: 20, confidence: row.confidence_level,
    pHolm: row.p_holm, familySize: 7, pairedPatients: row.n_matched, includesZero: false });
  assert.deepEqual(view.staircase.map((p) => p.dice), [0.75, 0.25, 0.25, 0.25]);
  report.contrasts = [];
  assert.equal(overviewData(report, "draft", "unet").contrast, null);
});

test("intervals touching or crossing zero are neutral and a missing family size remains unknown", () => {
  const report = fixtureReport();
  for (const [ci_low, ci_high] of [[-0.1, 0.25], [-0.25, 0], [0, 0.25]]) {
    report.contrasts[0] = { ...report.contrasts[0], ci_low, ci_high };
    const { contrast } = overviewData(report, "published", "unet");
    assert.equal(contrast.includesZero, true);
    assert.equal(contrast.familySize, null);
  }
});

test("small signed-rank p values use a strict display bound, including reported zero", () => {
  assert.equal(formatHolm(2.123456e-17, "en"), "< 0.0001");
  assert.match(formatHolm(0.0012345, "ru"), /0,001235/);
  assert.equal(formatHolm(null, "en"), "—");
  assert.equal(formatHolm(0, "en"), "< 0.0001");
  assert.equal(formatHolm(0.0001, "en"), "0.0001");
  assert.equal(formatHolm(1, "en"), "1");
});
