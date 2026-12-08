import { assembleReport, PROTOCOL_KEYS, TABLE_PATHS, validateManifest } from "./report.mjs";

const csvPaths = Object.values(TABLE_PATHS).flat();
const figurePaths = PROTOCOL_KEYS.map((protocol) => "plots/prediction_grid_" + protocol + ".png");
export const REPORT_LIMIT = 24 * 1024 * 1024;

async function manifestDigest(file) {
  if (!globalThis.crypto?.subtle) return null;
  const bytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
}

export async function importReport(files, previous = null) {
  const list = Array.from(files);
  const manifests = list.filter((f) => f.name === "report.json" || (!f.webkitRelativePath && f.name.endsWith(".json")));
  if (manifests.length > 1 || (!manifests.length && !previous)) throw new Error("Select one report.json");
  const manifestFile = manifests[0];
  if (manifestFile && manifestFile.size > 1024 * 1024) throw new Error("Report file too large");
  const manifest = manifestFile ? validateManifest(JSON.parse(await manifestFile.text())) : previous.manifest;
  const tables = manifestFile ? {} : { ...previous.tables };
  const figures = manifestFile ? {} : { ...previous.figures };
  const digest = manifestFile ? await manifestDigest(manifestFile) : previous.digest;
  const folder = manifestFile?.webkitRelativePath?.split("/").slice(0, -1).join("/");
  const allowed = [...csvPaths, ...figurePaths].filter((p) => manifest.files.includes(p));
  const seen = new Set();
  for (const f of list) {
    if (f === manifestFile) continue;
    let relative;
    if (folder) {
      if (!f.webkitRelativePath.startsWith(folder + "/")) continue;
      relative = f.webkitRelativePath.slice(folder.length + 1);
      if (!allowed.includes(relative)) continue;
    } else {
      relative = allowed.find((p) => p.split("/").at(-1) === f.name);
      if (!relative) continue;
    }
    if (seen.has(relative)) throw new Error("Duplicate report table");
    seen.add(relative);
    if (f.size > REPORT_LIMIT) throw new Error("Report file too large");
    if (relative.endsWith(".csv")) tables[relative] = await f.text();
    else figures[relative] = f;
  }
  if (!manifestFile && !seen.size) throw new Error("No listed report files selected");
  return { manifest, tables, figures, digest, report: assembleReport(manifest, tables) };
}
