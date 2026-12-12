import { createHash } from "node:crypto";
import { readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { readRepositoryFile, repositoryRoot, resolveRepositoryPath } from "./repository.mjs";
import { assembleReport, PROTOCOL_KEYS, TABLE_PATHS, validateManifest } from "./report.mjs";

const folders = {
  real: {
    final: ["results/real/report_final", "results/report_final", "report_final"],
    draft: ["results/real/draft_stage1"],
    published: ["results"],
  },
  synthetic: { published: ["results/synthetic"] },
};

// LGG_REPORT_ROOT is a server-configured checkout, never a URL parameter.
// Legacy publication paths remain available only in the local checkout.
async function externalFolders(root, dataset, source) {
  if (dataset === "synthetic") return folders.synthetic;
  const paths = { final: ["results/real/report_final"], draft: [], published: [] };
  if (source === "auto" || source === "draft") {
    try {
      const directory = await resolveRepositoryPath(root, "results/real");
      const entries = await readdir(directory, { withFileTypes: true });
      paths.draft = entries.filter(entry => (entry.isDirectory() || entry.isSymbolicLink())
          && entry.name.startsWith("draft_"))
        .map(entry => "results/real/" + entry.name).sort();
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return paths;
}

export async function readReport({ dataset, source = "auto", match, figure }, localRoot) {
  if (!Object.hasOwn(folders, dataset) || (source !== "auto" && !Object.hasOwn(folders[dataset], source)) ||
      (match != null && !/^[a-f0-9]{64}$/.test(match)) || (figure != null && (!match || !PROTOCOL_KEYS.includes(figure)))) {
    throw new Error("Invalid report selection");
  }
  const configuredRoot = localRoot === undefined ? process.env.LGG_REPORT_ROOT : null;
  let root = localRoot ?? repositoryRoot();
  let candidates = folders[dataset];
  if (configuredRoot) {
    if (!path.isAbsolute(configuredRoot)) throw new Error("LGG_REPORT_ROOT requires an absolute checkout path");
    root = await realpath(path.resolve(configuredRoot));
    candidates = await externalFolders(root, dataset, source);
  }
  const sources = source === "auto" ? Object.entries(candidates) : [[source, candidates[source]]];
  for (const [id, paths] of sources) {
    for (const dir of paths) {
      const read = (name, limit) => readRepositoryFile(root, dir + "/" + name, limit);
      let bytes;
      try { bytes = await read("report.json", 1024 * 1024); }
      catch (e) { if (e.code === "ENOENT") continue; throw e; }
      const digest = createHash("sha256").update(bytes).digest("hex");
      if (match && match !== digest) continue;
      const manifest = validateManifest(JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")));
      if (manifest.dataset !== dataset) throw new Error("Report cohort mismatch");
      if (figure) {
        const file = "plots/prediction_grid_" + figure + ".png";
        if (!manifest.files.includes(file)) return null;
        const png = await read(file, 12 * 1024 * 1024);
        if (!png.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) throw new Error("Invalid report figure");
        return png;
      }
      const tables = {};
      await Promise.all(Object.values(TABLE_PATHS).map(async (candidates) => {
        for (const file of candidates) {
          if (!manifest.files.includes(file)) continue;
          try { tables[file] = (await read(file, 24 * 1024 * 1024)).toString("utf8"); return; }
          catch (e) { if (e.code !== "ENOENT") throw e; }
        }
      }));
      return { report: assembleReport(manifest, tables), source: id, digest };
    }
  }
  return null;
}
