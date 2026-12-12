// node frontend/tests/export-error-rows.mjs --project-root <read-only checkout> [--check]
// Only this repository's workspace examples are exported, never the full CSV.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { archiveCases } from "../lib/archive-cases.mjs";
import { decodeMembership } from "../lib/cohort.mjs";
import { parseCsv } from "../lib/report.mjs";

const atlas = new URL("../public/atlas/", import.meta.url);
export const destination = new URL("../lib/error-rows.json", import.meta.url);
export const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const json = bytes => JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
const readAtlas = name => readFile(new URL(name, atlas));
const integer = (v, key) => {
  assert.match(String(v), /^(0|[1-9]\d*)$/, key);
  assert.ok(Number.isSafeInteger(+v), key);
  return +v;
};

export async function binary(bytes, label) {
  const img = sharp(bytes);
  const meta = await img.metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.channels], ["png",256,256,1], label);
  const pixels = await img.greyscale().raw().toBuffer();
  assert.ok(pixels.every(p => p === 0 || p === 255 || p === 1), label + " is not binary");
  return pixels.map(v => Number(v > 0));
}

// Independent of the interactive renderer. Count the three intersections from PNG bytes.
export function assertPixels(reference, prediction, row) {
  const id = [row.protocol, row.model, "seed", row.seed, "fold", row.fold, row.patient, "slice", row.slice].join(" ");
  assert.equal(reference.length, row.width * row.height, id);
  assert.equal(prediction.length, reference.length, id);
  const actual = {tp:0, fp:0, fn:0};
  for (let i=0; i<reference.length; i++) {
    if (reference[i] && prediction[i]) actual.tp++;
    if (prediction[i] && !reference[i]) actual.fp++;
    if (reference[i] && !prediction[i]) actual.fn++;
  }
  const errors = Object.keys(actual).filter(k => actual[k] !== row[k])
    .map(k => k.toUpperCase() + " PNG=" + actual[k] + " CSV=" + row[k]);
  assert.equal(errors.length, 0, id + " " + errors.join(", "));
  const den = 2 * actual.tp + actual.fp + actual.fn;
  assert.ok(Math.abs((den ? 2 * actual.tp / den : 1) - row.dice) < 1e-12, id + " Dice mismatch");
}

export async function extractRows(projectRoot) {
  const membership = await readFile(new URL("../public/study/split-membership.json", import.meta.url));
  const split = await decodeMembership(membership);
  const source = join(resolve(projectRoot), "results", "real");
  const { report } = json(membership);
  const manifest = await readFile(join(source, report, "report.json"));
  assert.equal(hash(manifest), split.reportSha256, "Report does not match the verified cohort");
  const pub = json(manifest);
  assert.equal(pub.dataset, "real");
  assert.equal(pub.cohort_verification.current_dataset_sha256, split.cohortSha256);
  const rows = [];
  for (const sample of archiveCases) {
    const {protocol, preset, seed, fold, site, patient, slice} = sample;
    assert.equal(protocol, "C");
    assert.match(preset, /^[a-zA-Z0-9_-]+$/);
    assert.ok(pub.presets.includes(preset));
    assert.equal(seed, split.seed);
    const group = split.protocols.C[fold];
    assert.equal(group.matchingSite, site);
    const member = group.patients.find(p => p.id === patient);
    assert.ok(member?.site === site && member.parts.X.includes(slice), patient + " is not in the test fold");
    const truth = await readAtlas(sample.reference);
    const reference = await binary(truth, sample.reference);
    const originalHash = hash(await readAtlas(sample.original));
    assert.deepEqual(Object.keys(sample.models).sort(), [...split.models].sort());
    for (const [model, saved] of Object.entries(sample.models)) {
      assert.ok(pub.models.includes(model));
      const dir = join(source, "runs", preset, protocol, model, "seed_"+seed, "fold_"+fold);
      const id = [model, protocol, seed, fold, patient, slice].join("/");
      const marker = json(await readFile(join(dir, "complete.json")));
      assert.equal(marker.dataset_sha256, split.cohortSha256, id);
      async function checked(name) {
        const bytes = await readFile(join(dir, name));
        assert.equal(hash(bytes), marker.artifacts[name], id + " checksum: " + name);
        return bytes;
      }
      const run = json(await checked("run.json"));
      assert.deepEqual([run.status,run.demo,run.config.dataset,run.model_name,run.protocol,run.seed,run.fold],
        ["complete",false,"real",model,protocol,seed,fold], id);
      const csv = await checked("predictions.csv");
      const records = parseCsv(csv.toString("utf8"));
      const matches = records.filter(r => r.patient === patient && +r.slice === slice);
      assert.equal(matches.length, 1, id + " missing or ambiguous predictions.csv row");
      const [r] = matches;
      assert.deepEqual([r.model,r.protocol,r.seed,+r.fold,r.site,r.role], [model,protocol,seed,fold,site,"test"], id);
      const samples = json(await checked("samples.json"));
      for (const positive of [true,false]) {
        const first = records.find(x => x.role === "test" && (integer(x.tp, id) + integer(x.fn, id) > 0) === positive);
        const selected = samples.filter(s => s.mask === (positive ? "prediction_positive.png" : "prediction_empty.png"));
        assert.equal(selected.length, first ? 1 : 0, id + " saved selection count");
        if (first) assert.deepEqual([selected[0].patient,selected[0].site,+selected[0].slice],
          [first.patient,first.site,+first.slice], id + " unexpected saved selection");
        if (positive) assert.equal(first === r, true, id + " not the first positive slice");
      }
      const values = Object.fromEntries(["width","height","tp","fp","fn"].map(k => [k,integer(r[k],id+" "+k)]));
      assert.deepEqual([values.width,values.height],[256,256],id);
      const prediction = await readAtlas(saved.mask);
      const row = {preset, protocol:r.protocol, seed:r.seed, fold:+r.fold, patient:r.patient, site:r.site, slice:+r.slice,
        model:r.model, role:r.role, ...values, dice:+r.dice, csvSha256:hash(csv),
        originalSha256:originalHash, referenceSha256:hash(truth), predictionSha256:hash(prediction)};
      const png = await binary(prediction, id);
      assertPixels(reference, png, row);
      assert.ok(r.dice.trim() && Number(r.dice) === saved.dice, id + " archive Dice mismatch");
      const runMask = await binary(await checked("prediction_positive.png"), id);
      assertPixels(reference, runMask, row);
      assert.ok(runMask.equals(png), id + " saved prediction differs from workspace PNG");
      rows.push(row);
    }
  }
  assert.equal(rows.length, split.protocols.C.length * split.models.length);
  assert.equal(new Set(rows.map(r => r.fold + "/" + r.model)).size, rows.length);
  return { report, reportSha256:split.reportSha256, cohortSha256:split.cohortSha256, state:split.state, rows };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({options:{"project-root":{type:"string"},check:{type:"boolean"}}});
  assert.ok(values["project-root"], "Specify --project-root for the read-only CSV source");
  const data = await extractRows(values["project-root"]);
  if (values.check) assert.deepEqual(data, json(await readFile(destination)));
  else await writeFile(destination, JSON.stringify(data,null,2)+"\n");
  console.log(data.report, data.rows.length, "PNG <-> predictions.csv rows matched. Seed", data.rows[0].seed);
}
