import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { MODEL_NAMES } from "./api.mjs";

// Only small display annotations cross the server/client boundary. The API
// remains authoritative for which checkpoint and audit the browser is showing.
async function foldRecord(results, model) {
  const directory = path.join(results, "real", "runs", "paper_stage1", "C", model, "seed_42", "fold_0");
  try {
    const [marker, bytes] = await Promise.all([
      readFile(path.join(directory, "complete.json"), "utf8"), readFile(path.join(directory, "run.json")),
    ]);
    const { artifacts } = JSON.parse(marker);
    const run = JSON.parse(bytes);
    if (artifacts["run.json"] !== createHash("sha256").update(bytes).digest("hex")
        || !/^[0-9a-f]{64}$/.test(artifacts["best.pth"]) || run.status !== "complete" || run.demo !== false
        || run.config?.dataset !== "real" || run.model_name !== model || run.protocol !== "C"
        || run.seed !== 42 || run.fold !== 0 || !run.fold_summary
        || (run.fold_summary.fold != null && run.fold_summary.fold !== run.fold)) return null;
    const { train_sites, test_sites } = run.fold_summary;
    return { model, preset: "paper_stage1", protocol: run.protocol, seed: run.seed, fold: run.fold,
      checkpoint_sha256: artifacts["best.pth"], train_sites, test_sites };
  } catch {
    return null;
  }
}

async function auditRecord(results, dataset) {
  const directory = dataset === "real" ? results : path.join(results, "synthetic");
  try {
    const manifest = JSON.parse(await readFile(path.join(directory, "tables", "shortcut_audit_run.json"), "utf8"));
    if (manifest.dataset !== dataset || !manifest.date_utc || !manifest.git_hash) return null;
    const { date_utc, git_hash, seed } = manifest;
    return { date_utc, git_hash, seed, permutations: manifest.config?.permutations };
  } catch {
    return null;
  }
}

export async function readDashboardRecords(results = path.resolve(
  process.cwd(), path.basename(process.cwd()) === "frontend" ? "../results" : "results",
)) {
  const [folds, real, synthetic] = await Promise.all([
    Promise.all(MODEL_NAMES.map((model) => foldRecord(results, model))),
    auditRecord(results, "real"), auditRecord(results, "synthetic"),
  ]);
  return { folds: Object.fromEntries(folds.filter(Boolean).map((fold) => [fold.model, fold])), audits: { real, synthetic } };
}
