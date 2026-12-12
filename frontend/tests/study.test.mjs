import assert from "node:assert/strict";
import test from "node:test";
import { getStudyArtifact } from "../lib/api.mjs";
import { auditPermutations, exampleSelection, orientedContrast, permutationProbability, probability, score } from "../lib/study.mjs";

test("a reversed two-sided contrast negates the difference and exchanges interval endpoints", () => {
  const row = { model: "unet", protocol_left: "B_matched", protocol_right: "B", alternative: "two-sided",
    n_matched: 2, mean_difference: 0.125, ci_low: -0.25, ci_high: 0.375, p_value: 0.5, p_holm: 1 };
  assert.deepEqual(orientedContrast([row], "unet", "B", "B_matched"), {
    ...row, protocol_left: "B", protocol_right: "B_matched", mean_difference: -0.125, ci_low: -0.375, ci_high: 0.25,
  });
  assert.equal(orientedContrast([row], "unet", "B_matched", "B"), row);
  assert.equal(orientedContrast([row], "attention_unet", "B", "B_matched"), null);
  assert.equal(orientedContrast([{ ...row, alternative: "greater" }], "unet", "B", "B_matched"), null);
  assert.equal(orientedContrast([{ ...row, n_matched: 0 }], "unet", "B", "B_matched"), null);
});

test("missing probabilities stay distinct from values below the display limit", () => {
  assert.notEqual(score(null), score(0));
  assert.notEqual(probability(null), probability(0));
  assert.equal(probability(0.000012), "< 0.0001");
  assert.equal(probability(0.0001), "0.0001");
  assert.equal(probability(0.0002), "0.0002");
});

test("permutation bounds retain the selected Holm family and respect the display limit", () => {
  assert.equal(permutationProbability(3 / 5000, 4999, 3), "≤ 0.0006 (permutation floor)");
  assert.equal(permutationProbability(3 / 50000, 49999, 3), "< 0.0001");
  assert.equal(permutationProbability(0.00008, 49999, 3), "< 0.0001");
  assert.equal(permutationProbability(1 / 1000, 2999, 3), "≤ 0.001 (permutation floor)");
  assert.equal(permutationProbability(3 / 100, 99, 3), "≤ 0.03 (permutation floor)");
  assert.equal(permutationProbability(1, 2, 5), "≤ 1 (permutation floor)");
  assert.equal(permutationProbability(0.03125, 319, 3), "0.03125");
  assert.equal(permutationProbability(0.03, 99, 2), "0.03");
  assert.equal(permutationProbability(0.03, null, 3), "Permutation floor unknown");
  assert.equal(permutationProbability(0.001, 99, 3), "Inconsistent with permutation count");
  assert.equal(probability(0.03), "0.030"); // The paired signed-rank test has no permutation floor.
});

test("permutation settings must belong to the displayed audit run", () => {
  const meta = { git_hash: "fixture-revision", date_utc: "fixture-date", seed: [1, 2] };
  const record = { ...meta, permutations: 99 };
  assert.equal(auditPermutations(meta, record), 99);
  for (const other of [null, { ...record, seed: 1 }, { ...record, git_hash: "other" },
    { ...record, date_utc: "other" }, { ...record, permutations: 0 }]) {
    assert.equal(auditPermutations(meta, other), null);
  }
});

test("saved examples require an explicit selection note", () => {
  assert.equal(exampleSelection("Selection rule: Recorded method."), "Recorded method.");
  for (const note of [null, "Selection rule:  ", "Cross-validation summary.", "selection rule not recorded"]) {
    assert.equal(exampleSelection(note), "selection rule not recorded");
  }
});

test("the cohort selector accepts pending artifacts and rejects mismatched or incomplete responses", async (t) => {
  const body = { dataset: "real", disclaimer: "Fixture", note: "Fixture", index: null, report: null, audit: null };
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(body));
  const path = "/study?dataset=real";
  assert.deepEqual(await getStudyArtifact(path, "real"), body);
  await assert.rejects(getStudyArtifact(path, "synthetic"), /different cohort/);
  fetch.mock.mockImplementation(async () => Response.json({ ...body, audit: {} }));
  await assert.rejects(getStudyArtifact(path, "real"), /incomplete/);
  const examplePath = "/study/example?dataset=real";
  const sample = { dataset: "real", disclaimer: "Fixture", note: "Fixture", position: 0, total: 0, sample: null };
  fetch.mock.mockImplementation(async () => Response.json(sample));
  assert.deepEqual(await getStudyArtifact(examplePath, "real"), sample);
  fetch.mock.mockImplementation(async () => Response.json({ ...sample, sample: {} }));
  await assert.rejects(getStudyArtifact(examplePath, "real"), /incomplete/);
});
