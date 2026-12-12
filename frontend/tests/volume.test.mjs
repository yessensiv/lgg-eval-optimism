import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { unpackSurface, createProjection } from "../app/volume.mjs";

test("the MRI renderer rejects incomplete surface records", () => {
  assert.throws(() => unpackSurface(new Uint8Array()), /Invalid/);
  assert.throws(() => unpackSurface(new Uint8Array(15)), /Invalid/);
});

test("the shipped surface has finite normals and rotates deterministically without WebGL", async () => {
  const data = await readFile(new URL("../public/atlas/brain.bin", import.meta.url));
  const samples = unpackSurface(data);
  assert.ok(samples.every(Number.isFinite));
  for (let i=0; i<samples.length; i+=7) {
    const normal = Math.hypot(samples[i+3], samples[i+4], samples[i+5]);
    assert.ok(Math.abs(normal - 1) < .01);
    assert.ok(samples[i+6] >= 0 && samples[i+6] <= 1);
  }
  const bitmap = new Uint32Array(240*180);
  const draw = createProjection(samples,240,180,bitmap);
  draw(-.48,.49);
  const initial = bitmap.slice();
  assert.ok(initial.some(pixel=>pixel!==0));
  draw(.62,.25);
  assert.notDeepEqual(bitmap,initial);
  draw(-.48,.49);
  assert.deepEqual(bitmap,initial);
});
