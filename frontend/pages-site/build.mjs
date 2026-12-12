import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readReport } from "../lib/report-reader.mjs";
import { SOURCE_FILES } from "../lib/source-catalog.mjs";
import { readSourceFile } from "../lib/source-reader.mjs";

const site = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(site, "../..");
const output = path.join(site, "out");
const data = path.join(output, "study");
const columns = new Set(("dataset model protocol site low_n status n_patients n_seeds n_sites n_low_n_sites " +
  "n_low_n_patients n_slices n_positive_slices n_empty_slices n_patients_with_positive_slices mean_patient_dice " +
  "mean_patient_iou mean_patient_precision mean_patient_recall worst_patient_dice all_slice_mean_dice all_slice_note " +
  "tumor_positive_slice_dice mean_n_empty_fp_slices empty_slice_fp_rate protocol_left protocol_right direction unit " +
  "seed resamples confidence_level ci_method alternative n_left n_right n_matched n_left_only n_right_only " +
  "method estimand mean_difference ci_low ci_high rank_biserial_effect rank_biserial_type test_statistic p_value " +
  "cohort_mean_difference cohort_ci_low cohort_ci_high note p_holm holm_family_size").split(" "));

function run(exe, args, cwd) {
  const result = spawnSync(exe, args, { cwd, stdio: "inherit", env: {
    ...process.env, NEXT_TELEMETRY_DISABLED: "1", PYTHONDONTWRITEBYTECODE: "1", NO_ALBUMENTATIONS_UPDATE: "1",
  } });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Build step failed (${result.status ?? result.signal})`);
}

async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value));
}

async function exportReports(dataset) {
  const sources = dataset === "real" ? ["final", "draft", "published"] : ["published"];
  const bundles = [];
  for (const source of sources) {
    const bundle = await readReport({ dataset, source }, root);
    if (!bundle) continue;
    for (const table of ["metrics", "contrasts", "sites"]) {
      bundle.report[table] = bundle.report[table].map((row) =>
        Object.fromEntries(Object.entries(row).filter(([field]) => columns.has(field))));
    }
    const figures = [];
    for (const protocol of bundle.report.figureProtocols) {
      try {
        const bytes = await readReport({ dataset, source, match: bundle.digest, figure: protocol }, root);
        if (!bytes) continue;
        const directory = path.join(data, dataset, bundle.digest);
        await mkdir(directory, { recursive: true });
        await writeFile(path.join(directory, protocol + ".png"), bytes);
        figures.push(protocol);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    bundle.report.figureProtocols = figures;
    bundles.push(bundle);
  }
  await writeJson(path.join(data, dataset, "reports.json"), bundles);
  console.log(`${dataset}: ${bundles.map((b) => b.source).join(", ") || "no report available"}`);
}

run(process.execPath, [path.resolve(site, "../node_modules/next/dist/bin/next"), "build", "--webpack"], site);
await cp(path.resolve(site, "../public/licences"), path.join(output, "licences"), { recursive: true });
await cp(path.resolve(site, "../public/atlas"), path.join(output, "atlas"), { recursive: true });
for (const dataset of ["real", "synthetic"]) await exportReports(dataset);
for (const file of SOURCE_FILES) {
  await writeJson(path.join(data, "code", file + ".json"), await readSourceFile(file, root));
}
const venv = path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
run(process.env.PYTHON || (existsSync(venv) ? venv : "python"), ["-B", path.join(site, "export_examples.py")], root);
await writeFile(path.join(output, ".nojekyll"), "");
