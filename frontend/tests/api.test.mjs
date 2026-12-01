import assert from "node:assert/strict";
import test from "node:test";
import {
  API_BASE, MAX_FILE_BYTES, MODEL_NAMES, getHealth, getMetrics, imageDataUrl, predictSlice, validateFile,
} from "../lib/api.mjs";

const common = { disclaimer: "Fixture disclaimer.", note: "Fixture demo-model distinction." };
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8r9AAAAABJRU5ErkJggg==";
const file = new File([Buffer.from(png, "base64")], "lgg.tif.png", { type: "image/png" });
const prediction = {
  ...common, model: "unet", dataset: "synthetic", width: 1, height: 1,
  original_png: png, mask_png: png, overlay_png: png,
  analytics: {
    area_px: 1, brain_area_px: 1, overlap_px: 1, outside_brain_px: 0,
    percent_of_brain: 100, centroid: { x: 0, y: 0 },
    bounding_box: { x_min: 0, y_min: 0, x_max: 0, y_max: 0 },
  },
};

test("file validation respects backend size and browser MIME variations", () => {
  assert.deepEqual(MODEL_NAMES, ["unet", "resnet_unet", "attention_unet"]);
  assert.equal(validateFile(file), file);
  for (const name of ["slice.TIF", "scan.tiff", "scan.JPEG", "scan.jpg", "brain.png"]) {
    const upload = new File(["x"], name);
    assert.equal(validateFile(upload), upload);
  }
  assert.throws(() => validateFile({ ...file, name: "empty.png", size: 0 }), /nonempty/);
  assert.throws(() => validateFile({ name: "scan.png", size: MAX_FILE_BYTES + 1 }), /10 MiB/);
  assert.throws(() => validateFile(new File(["x"], "scan.svg", { type: "image/svg+xml" })), /PNG/);
  assert.throws(() => validateFile(new File(["x"], "scan.png", { type: "text/plain" })), /PNG/);
});

test("health passes through the real inventory, including zero loaded models", async (t) => {
  const empty = { ...common, status: "ok", loaded_models: [], unavailable_models: {}, demo_models: {} };
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, `${API_BASE}/health`);
    assert.equal(options.signal, signal);
    return Response.json(empty);
  });
  assert.deepEqual(await getHealth(signal), empty);
  fetch.mock.mockImplementation(async () => Response.json({ ...empty, loaded_models: ["unet"] }));
  await assert.rejects(getHealth(), /checkpoint inventory/);
});

test("generated and pending study results are distinct, including source validation", async (t) => {
  const pending = { ...common, generated: false, metrics: [], message: "Study metrics not generated yet." };
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, `${API_BASE}/metrics`);
    return Response.json(pending);
  });
  assert.deepEqual(await getMetrics(), pending);
  const row = { model: "unet", protocol: "C", dataset: "real" };
  const available = { ...common, generated: true, metrics: [row] };
  fetch.mock.mockImplementation(async () => Response.json(available));
  assert.deepEqual(await getMetrics(), available);
  fetch.mock.mockImplementation(async () => Response.json({ ...available, generated: false }));
  await assert.rejects(getMetrics(), /invalid evaluation/);
  fetch.mock.mockImplementation(async () => Response.json({ ...available, metrics: [{ ...row, dataset: "synthetic" }] }));
  await assert.rejects(getMetrics(), /invalid evaluation/);
});

test("health and predictions preserve the selected fold and reject conflicting weight provenance", async (t) => {
  const meta = { purpose: "evaluation", dataset: "real", weight_source: "real", preset: "paper_stage1",
    protocol: "C", seed: 42, fold: 0, image_size: 32, normalization: "per_slice", threshold: 0.6,
    checkpoint_sha256: "a".repeat(64) };
  const health = { ...common, status: "ok", loaded_models: ["unet"], demo_models: {}, unavailable_models: {},
    model_provenance: { unet: meta } };
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(health));
  assert.deepEqual(await getHealth(), health);
  const real = { ...prediction, ...meta };
  fetch.mock.mockImplementation(async () => Response.json(real));
  assert.deepEqual(await predictSlice(file, "unet"), real);
  fetch.mock.mockImplementation(async () => Response.json({ ...real, weight_source: "synthetic" }));
  await assert.rejects(predictSlice(file, "unet"), /incomplete/);
  fetch.mock.mockImplementation(async () => Response.json({ ...health, model_provenance: { unet: { ...meta, fold: null } } }));
  await assert.rejects(getHealth(), /checkpoint inventory/);
});

test("predict posts original file, supports cancellation, and returns native outputs", async (t) => {
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, `${API_BASE}/predict?model=unet`);
    assert.equal(options.method, "POST");
    assert.equal(options.signal, signal);
    const uploaded = options.body.get("file");
    assert.deepEqual(await uploaded.arrayBuffer(), await file.arrayBuffer());
    assert.equal(uploaded.name, file.name);
    assert.equal(options.headers, undefined); // The browser supplies the multipart boundary.
    return Response.json(prediction);
  });
  assert.deepEqual(await predictSlice(file, "unet", signal), prediction);
  assert.equal(imageDataUrl(png), `data:image/png;base64,${png}`);
  assert.throws(() => imageDataUrl("data:text/html,wrong"), /invalid PNG/);
  await assert.rejects(predictSlice(file, "unknown"), /demo models/);
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => Response.json({ ...prediction, model: "attention_unet" }));
  await assert.rejects(predictSlice(file, "unet"), /different model/);
  fetch.mock.mockImplementation(async () => Response.json({ ...prediction, analytics: {} }));
  await assert.rejects(predictSlice(file, "unet"), /incomplete/);
});

test("transport, validation, response decoding and missing checkpoints give clear errors", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(
    { detail: "Demo checkpoint for unet is unavailable." }, { status: 503 },
  ));
  await assert.rejects(predictSlice(file, "unet"), /checkpoint for unet is unavailable.*503/);
  fetch.mock.mockImplementation(async () => Response.json(
    { detail: [{ msg: "Field required" }] }, { status: 422 },
  ));
  await assert.rejects(getHealth(), /Field required.*422/);
  fetch.mock.mockImplementation(async () => { throw new TypeError("fetch failed"); });
  await assert.rejects(getMetrics(), /Could not reach the study API/);
  fetch.mock.mockImplementation(async () => new Response("invalid JSON"));
  await assert.rejects(getMetrics(), /unreadable JSON/);
  const abort = new DOMException("Canceled", "AbortError");
  fetch.mock.mockImplementation(async () => { throw abort; });
  await assert.rejects(getHealth(), (error) => error === abort);
});
