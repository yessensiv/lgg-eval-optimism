import assert from "node:assert/strict";
import { test } from "node:test";
import { runSliceModels } from "../lib/predictions.mjs";

const fixturePng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6tQUAAAAASUVORK5CYII=";
const response = { original_png: fixturePng, mask_png: fixturePng, overlay_png: fixturePng };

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
