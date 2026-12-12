import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire, register } from "node:module";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { messages } from "../lib/messages.mjs";
import { LANGUAGES, translate } from "../lib/locale.mjs";
import { overviewData, seedScope } from "../lib/overview-data.mjs";
import { MODELS, PROTOCOLS, studyFormats } from "../lib/study.mjs";
import { SECTIONS } from "../lib/sections.mjs";
import { fixtureReport } from "./report-fixture.mjs";

register("./jsx-loader.mjs", import.meta.url);
const { Overview } = await import("../app/overview.jsx");
const { nearestChartModel } = await import("../app/protocol-scale.jsx");
const { LanguageProvider } = await import("../app/language.jsx");
const { parse } = createRequire(import.meta.url)("next/dist/compiled/node-html-parser");

function renderOverview(report, { source = "draft", language = "en", model = "unet", errorStatus } = {}) {
  const t = (key, values) => translate(language, key, values);
  const view = overviewData(report, source, model, { error: Boolean(errorStatus) });
  const overview = h(Overview, { report, view, scope: seedScope(view.seeds, t), errorStatus });
  return parse(renderToStaticMarkup(h(LanguageProvider, { initialLanguage: language }, overview)));
}

test("Kazakh estimates use decimal commas even on browsers without Kazakh number-format data", (t) => {
  const NativeFormat = Intl.NumberFormat;
  t.mock.method(Intl, "NumberFormat", function(locale, options) {
    return new NativeFormat(locale?.startsWith("kk") ? "en-US" : locale, options);
  });
  const f = studyFormats("kk");
  assert.equal(f.points(11.02), "+11,02");
  assert.equal(f.points(-3.42), "−3,42");
  assert.equal(f.score(0.5), "0,500");
  assert.equal(f.percent(0.95), studyFormats("ru").percent(0.95));
});

test("all overview and index messages resolve in each language with no unfilled values", async () => {
  const keys = new Set(messages.map(row => row[0]));
  for (const filename of ["overview.jsx", "index-shell.jsx", "protocol-scale.jsx", "atlas.jsx", "report-section.jsx", "model-sections.jsx", "cohort-charts.jsx", "cohort-panels.jsx", "evaluation-charts.jsx", "data-section.jsx", "slice-viewer.jsx"]) {
    const source = await readFile(new URL("../app/" + filename, import.meta.url), "utf8");
    for (const [, key] of source.matchAll(/\bt\("([^"]+)"/g)) assert.ok(keys.has(key), key);
  }
  for (const key of [...SECTIONS.map(s => s[2]), ...PROTOCOLS.flatMap(p => [p.label, p.detail])]) {
    assert.ok(keys.has(key), key);
  }
  for (const row of messages) {
    assert.equal(row.length, Object.keys(LANGUAGES).length);
    const values = Object.fromEntries([...row[0].matchAll(/\{(\w+)\}/g)].map(m => [m[1], "sample"]));
    for (const language of Object.keys(LANGUAGES)) {
      assert.doesNotMatch(translate(language, row[0], values), /\{[^{}]+\}/, row[0]);
    }
  }
});

test("the visible finding distinguishes a null report, HTTP 422, synthetic data and a verified draft", () => {
  const real = fixtureReport();
  for (const language of Object.keys(LANGUAGES)) {
    const t = (key, vars) => translate(language, key, vars);
    const pending = renderOverview(null, { language });
    assert.ok(pending.textContent.includes(t("Run the pipeline to generate.")));
    const invalid = renderOverview(null, { language, errorStatus: 422 });
    assert.match(invalid.textContent, /HTTP 422/);
    for (const empty of [pending, invalid]) {
      assert.equal(empty.querySelector(".ps-line"), null);
      assert.equal(empty.querySelector(".ps-bracket"), null);
      assert.doesNotMatch(empty.textContent, /[+−]\d+[.,]\d+/);
      assert.doesNotMatch(empty.textContent, /NaN|Infinity/);
    }
    const synthetic = renderOverview({ ...real, dataset:"synthetic" }, { source:"published", language });
    assert.ok(synthetic.textContent.includes(t("Synthetic")));
    assert.ok(synthetic.textContent.includes(t("The interval includes zero.")));
    const draft = renderOverview(real, { language });
    assert.ok(draft.textContent.includes(t("Draft")));
    assert.ok(draft.textContent.includes(t("seed {seed} only", {seed:14})));
    assert.doesNotMatch(draft.textContent, /\{\w+\}/);
    for (const p of PROTOCOLS) assert.ok(draft.textContent.includes(t(p.label)));
  }
});

test("the scale plots each reported model, labels the selected series and measures its own A−B gap", () => {
  const fixture = fixtureReport();
  const scores = {
    unet: [0.78, 0.64, 0.63, 0.59],
    attention_unet: [0.85, 0.80, 0.77, 0.71],
    resnet_unet: [0.82, 0.75, 0.69, 0.65],
  };
  const report = {
    ...fixture, dataset: "synthetic", models: Object.keys(scores),
    metrics: Object.entries(scores).flatMap(([model, values]) =>
      fixture.metrics.map((row, i) => ({ ...row, model, mean_patient_dice: values[i] }))),
  };
  const format = studyFormats("en");
  for (const [model, values] of Object.entries(scores)) {
    const scale = renderOverview(report, { model }).querySelector("#study-metrics");
    const group = label => scale.querySelector(`[role="group"][aria-label="${label}"]`);
    const buttons = group("Model").querySelectorAll("button");
    assert.deepEqual(buttons.map(b => b.textContent), report.models.map(id => MODELS[id]));
    assert.deepEqual(buttons.filter(b => b.getAttribute("aria-pressed") === "true").map(b => b.textContent), [MODELS[model]]);
    assert.equal(scale.querySelectorAll(".ps-line").length, report.models.length);
    assert.deepEqual(scale.querySelectorAll(".ps-node b").map(b => b.textContent), values.map(format.score));
    // A label on a close cluster must sit beyond every marker on that side.
    for (const [i, node] of scale.querySelectorAll('.ps-series[data-active="true"] .ps-node').entries()) {
      const column = Object.values(scores).map(row => 100 * (1 - row[i]));
      const anchor = Number(node.getAttribute("style").match(/--label-y:([\d.]+)%/)[1]);
      const edge = node.getAttribute("data-below") === "true" ? Math.max(...column) : Math.min(...column);
      assert.ok(Math.abs(anchor - edge) < 1e-9);
    }
    const gap = Number(scale.querySelector(".ps-bracket").getAttribute("data-value"));
    assert.ok(Math.abs(gap - 100 * (values[0] - values[1])) < 1e-9);
    assert.equal(group("Axis range").querySelector('[aria-pressed="true"]').textContent, "0–1");
    assert.match(group("Axis range").textContent, /Focus \(0\.50–0\.95\)/);
    assert.equal(group("Display units").querySelector('[aria-pressed="true"]').textContent, "0.xxx");
    assert.deepEqual(group("Protocol").querySelectorAll("button").map(b => b.textContent), PROTOCOLS.map(p => p.key));
  }
});

test("the threshold in the KPI retains the Holm family and has no extra equality sign", () => {
  const report = fixtureReport();
  report.contrasts[0].holm_family_size = report.contrasts.length;
  const page = renderOverview(report, {language:"ru"});
  const details = page.querySelector(".ov-kpi-detail").textContent;
  assert.match(details, /Holm < 0,0001/);
  assert.ok(details.includes("семейство = " + report.contrasts.length));
  assert.match(page.querySelector(".ov-headline").textContent, /пунктов Dice/);
});

test("the hero uses paired inference while the metric strip uses the four pooled scores", () => {
  const report = fixtureReport();
  const paired = { ...report.contrasts[0], mean_difference: 0.125, ci_low: 0.0625, ci_high: 0.3125, holm_family_size: 7 };
  report.contrasts = [paired];
  const page = renderOverview(report);
  const kpi = page.querySelector(".ov-kpi");
  assert.equal(kpi.querySelector(".ov-estimate strong").textContent, "+12.50");
  assert.match(kpi.querySelector(".ov-ci").textContent, /95%.*\+6\.25.*\+31\.25/);
  assert.match(kpi.querySelector(".ov-ci-dot").getAttribute("style"), /left:25%/);
  assert.ok(kpi.textContent.includes("family = 7"));
  const headline = page.querySelector(".ov-hero .ov-headline").textContent;
  assert.match(headline, /U-Net · Draft · seed 14 only/);
  assert.match(headline, /A − B.*\+12\.50.*95%.*\+6\.25.*\+31\.25/);
  assert.equal(page.querySelector(".specimen .mode-switch"), null);
  assert.match(page.querySelector(".specimen figcaption").textContent, /slice spacing unknown/);
  assert.deepEqual(page.querySelectorAll(".ov-cell dd strong").map(e => e.textContent), ["0.750", "0.250", "0.250", "0.250"]);
  assert.match(page.querySelector(".ov-cell dd small").textContent, /\+50\.00/);
  assert.equal(page.querySelector("h1").textContent, "Glioma segmentation on MRI");
  assert.equal(page.querySelector(".result-lead h2").textContent, "Dice is higher under the slice split.");
  const title = r => renderOverview(r).querySelector(".result-lead h2").textContent;
  const neutral = "How does Dice differ between A and B?";
  assert.equal(title({ ...report, dataset: "synthetic" }), neutral);
  assert.equal(title({ ...report, contrasts: [{ ...paired, ci_low: 0 }] }), neutral);
  assert.equal(title({ ...report, contrasts: [{ ...paired, mean_difference: -0.125, ci_low: -0.3125, ci_high: -0.0625 }] }),
    "Dice is lower under the slice split.");
  const missing = renderOverview({ ...report, contrasts: [] });
  assert.equal(missing.querySelector(".result-lead h2").textContent, neutral);
  assert.equal(missing.querySelector(".ov-estimate"), null);
  assert.equal(missing.querySelector(".ov-ci"), null);
  assert.equal(missing.querySelectorAll(".ov-cell dd strong").length, 4);
});

test("a missing pooled score leaves a break in the curve and removes its measurement bracket", () => {
  const fixture = fixtureReport();
  const report = { ...fixture, metrics: fixture.metrics.filter(row => row.protocol !== "B") };
  const plot = renderOverview(report).querySelector("#study-metrics");
  assert.equal(plot.querySelector(".ps-bracket"), null);
  assert.equal(plot.querySelectorAll(".ps-node b").length, 3);
  const path = plot.querySelector(".ps-line").getAttribute("d");
  assert.equal((path.match(/M/g) || []).length, 2);
  assert.doesNotMatch(path, /NaN|Infinity/);
  // The remaining Dice of 0.25 must be visible even though it is outside the focus range.
  assert.equal(plot.querySelector('[aria-label="Axis range"] [aria-pressed="true"]').textContent, "0–1");
});

test("pointer hits select the nearest visible line in pixels, even when two traces share the hit area", () => {
  const lower = { model: "unet", values: [0.80, 0.70, 0.70, 0.65] };
  const upper = { model: "attention_unet", values: [0.81, 0.71, 0.71, 0.66] };
  for (const width of [280, 960]) {
    // x = width / 4 lies halfway along A–B. At this position the two lines
    // are four screen pixels apart, inside the eight-pixel mouse hit area.
    const hit = (series, dice) => nearestChartModel(series, {
      width, height: 180, min: 0.50, max: 0.95, x: width / 4, y: (0.95 - dice) * 400,
    }, 8);
    for (const series of [[lower, upper], [upper, lower]]) {
      assert.equal(hit(series, 0.7525), lower.model);
      assert.equal(hit(series, 0.7575), upper.model);
      assert.equal(hit(series, 0.60), null);
    }
    const tied = { ...upper, values: lower.values };
    assert.equal(hit([lower, tied], 0.75), lower.model);
    assert.equal(hit([tied, lower], 0.75), tied.model);
    assert.equal(hit([{ ...lower, values: [0.80, null, 0.60, 0.65] }], 0.75), null);
  }
});

test("the headline never substitutes a manifest seed or seed count for an observed training ID", () => {
  const report = fixtureReport();
  const absent = { ...report, seedsByModel: {} };
  for (const language of Object.keys(LANGUAGES)) {
    const page = renderOverview(absent, { language });
    assert.doesNotMatch(page.querySelector(".ov-headline").textContent, /seed|undefined|NaN|\{\w+\}/i);
    assert.doesNotMatch(page.querySelector(".ov-kpi").textContent, /Holm|Холм/);
    const withZero = renderOverview({ ...report, seedsByModel: { unet: [0] } }, { language });
    assert.match(withZero.querySelector(".ov-headline").textContent, /seed 0/);
    assert.doesNotMatch(withZero.textContent, /\{\w+\}/);
  }
});
