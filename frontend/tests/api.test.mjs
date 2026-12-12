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

test("backend proxy route resolves BACKEND_URL cleanly and handles unreachable or unconfigured backends", async (t) => {
  const { GET, POST, resolveBackendUrl } = await import("../app/api/backend/[...path]/route.js");

  assert.deepEqual(resolveBackendUrl({}), {
    configured: true,
    url: "http://127.0.0.1:8000",
    status: 200,
    detail: null,
  });
  assert.deepEqual(resolveBackendUrl({ BACKEND_URL: "https://space.hf.space/" }), {
    configured: true,
    url: "https://space.hf.space",
    status: 200,
    detail: null,
  });
  assert.equal(resolveBackendUrl({ VERCEL: "1", NEXT_PUBLIC_API_URL: "/api/backend" }).configured, false);
  assert.equal(resolveBackendUrl({ VERCEL: "1" }).status, 503);
  assert.equal(resolveBackendUrl({ BACKEND_URL: "ftp://invalid.example" }).status, 500);

  const notFound = await GET(new Request("http://localhost/api/backend/unknown"), { params: { path: ["unknown"] } });
  assert.equal(notFound.status, 404);
  assert.match((await notFound.json()).detail, /Unknown backend endpoint/);

  const wrongMethod = await POST(new Request("http://localhost/api/backend/health", { method: "POST" }), { params: { path: ["health"] } });
  assert.equal(wrongMethod.status, 405);

  const originalEnv = { ...process.env };
  t.after(() => {
    for (const key of ["BACKEND_URL", "NEXT_PUBLIC_API_URL", "VERCEL"]) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
  });

  delete process.env.BACKEND_URL;
  delete process.env.NEXT_PUBLIC_API_URL;
  process.env.VERCEL = "1";
  const unconfigured = await GET(new Request("http://localhost/api/backend/health"), { params: { path: ["health"] } });
  assert.equal(unconfigured.status, 503);
  assert.match((await unconfigured.json()).detail, /BACKEND_URL/);

  delete process.env.VERCEL;
  process.env.BACKEND_URL = "https://remote-study.example/";
  const fetchMock = t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).includes("/health")) {
      assert.equal(url, "https://remote-study.example/health?check=1");
      assert.equal(init.method, "GET");
      return Response.json({ ...common, status: "ok", loaded_models: [], unavailable_models: {}, demo_models: {} });
    }
    assert.equal(url, "https://remote-study.example/predict?model=unet");
    assert.equal(init.method, "POST");
    return Response.json(prediction);
  });

  const okHealth = await GET(new Request("http://localhost/api/backend/health?check=1"), { params: { path: ["health"] } });
  assert.equal(okHealth.status, 200);
  assert.equal((await okHealth.json()).status, "ok");

  const form = new FormData();
  form.append("file", file, file.name);
  const req = new Request("http://localhost/api/backend/predict?model=unet", { method: "POST", body: form });
  const okPredict = await POST(req, { params: { path: ["predict"] } });
  assert.equal(okPredict.status, 200);
  assert.equal((await okPredict.json()).model, "unet");

  fetchMock.mock.mockImplementation(async () => new Response("<html>Bad Gateway</html>", {
    status: 502,
    headers: { "content-type": "text/html" },
  }));
  const badGateway = await GET(new Request("http://localhost/api/backend/health"), { params: { path: ["health"] } });
  assert.equal(badGateway.status, 502);
  assert.match((await badGateway.json()).detail, /unexpected response/i);

  fetchMock.mock.mockImplementation(async () => { throw new TypeError("ECONNREFUSED"); });
  const unreachable = await GET(new Request("http://localhost/api/backend/metrics"), { params: { path: ["metrics"] } });
  assert.equal(unreachable.status, 503);
  assert.match((await unreachable.json()).detail, /Could not reach the study API/);
});
