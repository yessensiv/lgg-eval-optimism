import assert from "node:assert/strict";
import { test } from "node:test";
import { checkpointSites, runSliceModels, uploadWarnings, weightLabel } from "../lib/predictions.mjs";

const fixturePng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6tQUAAAAASUVORK5CYII=";
const response = { original_png: fixturePng, mask_png: fixturePng, overlay_png: fixturePng };

test("only the served fold can supply training and held-out sites", () => {
  const meta = { purpose: "evaluation", dataset: "real", preset: "fixture", protocol: "C", seed: 1,
    fold: 0, checkpoint_sha256: "a".repeat(64) };
  const record = { ...meta, model: "unet", train_sites: ["TA", "TB"], test_sites: ["TC"], val_sites: ["TD"] };
  assert.deepEqual(checkpointSites(meta, record, "unet"), { training: "TA, TB", heldOut: "TC" });
  const unknown = { training: "not recorded", heldOut: "not recorded" };
  for (const other of [null, { ...record, fold: 1 }, { ...record, model: "attention_unet" },
    { ...record, checkpoint_sha256: "b".repeat(64) }, { ...record, test_sites: ["TA"] }]) {
    assert.deepEqual(checkpointSites(meta, other, "unet"), unknown);
  }
  assert.deepEqual(checkpointSites({ ...meta, purpose: "demo" }, record, "unet"), unknown);
  assert.deepEqual(checkpointSites(meta, { ...record, train_sites: null }, "unet"), { ...unknown, heldOut: "TC" });
  assert.deepEqual(checkpointSites(meta, { ...record, test_sites: null }, "unet"), { ...unknown, training: "TA, TB" });
});

test("upload warnings survive mixed comparison results and clear with a new file", () => {
  const warning = "Converted L image to RGB.";
  const runs = { unet: { error: "unavailable" }, resnet_unet: { result: { warning } },
    attention_unet: { result: { warning } } };
  assert.deepEqual(uploadWarnings(runs), [warning]);
  assert.deepEqual(uploadWarnings({ unet: { result: {} } }), []);
  assert.deepEqual(uploadWarnings({}), []);
});

test("comparison labels and cached predictions use the actual checkpoint", async () => {
  const fold = { purpose: "evaluation", dataset: "real", protocol: "C", fold: 0, checkpoint_sha256: "new" };
  assert.equal(weightLabel(fold), "Real TCGA-LGG · Protocol C (fold 0)");
  assert.equal(weightLabel({ dataset: "real", purpose: "demo" }), "Real-data demo");
  assert.equal(weightLabel({ dataset: "synthetic" }), "Synthetic demo");
  const states = [];
  await runSliceModels({}, ["unet"], {
    loaded: ["unet"], cached: { unet: { result: { ...response, checkpoint_sha256: "old" } } },
    inventory: { unet: fold }, signal: new AbortController().signal, onChange: (_, state) => states.push(state),
    predict: async () => ({ ...response, ...fold }),
  });
  assert.equal(states.at(-1).result.checkpoint_sha256, fold.checkpoint_sha256);
});

test("comparison retains prior results and records each unavailable or failed model", async () => {
  const calls = [];
  const states = [];
  await runSliceModels({}, ["unet", "resnet_unet", "attention_unet"], {
    loaded: ["unet", "attention_unet"], cached: { unet: { result: response } },
    signal: new AbortController().signal,
    onChange: (name, state) => states.push([name, state]),
    predict: async (_, name) => { calls.push(name); throw new Error("Inference interrupted"); },
  });
  assert.deepEqual(calls, ["attention_unet"]);
  assert.deepEqual(states, [
    ["resnet_unet", { error: "Demo checkpoint unavailable." }],
    ["attention_unet", { pending: true }],
    ["attention_unet", { error: "Inference interrupted" }],
  ]);
});

test("a finished response provides the three actual returned images", async () => {
  const states = [];
  await runSliceModels({}, ["unet"], {
    loaded: ["unet"], cached: {}, signal: new AbortController().signal,
    onChange: (_, state) => states.push(state), predict: async () => response,
  });
  assert.deepEqual(states[0], { pending: true });
  assert.equal(states[1].result, response);
  for (const key of ["original", "mask", "overlay"]) {
    assert.equal(states[1].images[key], `data:image/png;base64,${response[`${key}_png`]}`);
  }
});

test("replacing a file suppresses late success and failure even if transport ignores abort", async () => {
  for (const succeeds of [true, false]) {
    const controller = new AbortController();
    const states = [];
    let settle;
    const completion = runSliceModels({}, ["unet"], {
      loaded: ["unet"], cached: {}, signal: controller.signal,
      onChange: (_, state) => states.push(state),
      predict: () => new Promise((resolve, reject) => {
        settle = () => succeeds ? resolve(response) : reject(new Error("late"));
      }),
    });
    controller.abort();
    settle();
    await completion;
    assert.deepEqual(states, [{ pending: true }]);
  }
});
