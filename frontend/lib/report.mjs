import { MODELS, PROTOCOLS } from "./study.mjs";

export const TABLE_PATHS = {
  metrics: ["metrics_comparison.csv", "tables/metrics_comparison.csv"],
  contrasts: ["tables/protocol_contrasts.csv"],
  sites: ["tables/site_c_intervals.csv"],
  distribution: ["tables/site_c.csv"],
  seeds: ["tables/patient_seed.csv"],
};
export const PROTOCOL_KEYS = PROTOCOLS.map(({ key }) => key);
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const isUnit = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
const fields = new Set(("n_patients n_seeds n_sites n_low_n_sites n_low_n_patients n_slices n_positive_slices " +
  "n_empty_slices n_patients_with_positive_slices mean_patient_dice mean_patient_iou mean_patient_precision " +
  "mean_patient_recall worst_patient_dice all_slice_mean_dice tumor_positive_slice_dice mean_n_empty_fp_slices " +
  "empty_slice_fp_rate seed resamples confidence_level n_left n_right n_matched n_left_only n_right_only " +
  "mean_difference ci_low ci_high rank_biserial_effect test_statistic p_value cohort_mean_difference " +
  "cohort_ci_low cohort_ci_high p_holm holm_family_size").split(" "));

export function parseCsv(text) {
  const input = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], field = "", quoted = false, closed = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (input[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === "," || char === "\r" || char === "\n") {
      row.push(field); field = ""; closed = false;
      if (char !== ",") {
        if (char === "\r" && input[i + 1] === "\n") i++;
        if (row.some((value) => value !== "")) rows.push(row);
        row = [];
      }
    } else if (char === '"' && field === "" && !closed) quoted = true;
    else if (closed || char === '"') throw new Error("Invalid CSV quoting");
    else field += char;
  }
  if (quoted) throw new Error("Unclosed CSV field");
  if (row.length || field || closed) rows.push([...row, field]);
  const headers = rows.shift();
  if (!headers?.length || headers.includes("") || new Set(headers).size !== headers.length) throw new Error("Invalid CSV columns");
  return rows.map((values) => {
    if (values.length !== headers.length) throw new Error("Incomplete CSV row");
    return Object.fromEntries(headers.map((name, i) => {
      const s = values[i];
      if (name === "low_n") {
        if (!/^(true|false)$/i.test(s)) throw new Error("Invalid low_n");
        return [name, s.toLowerCase() === "true"];
      }
      if (!fields.has(name)) return [name, s];
      const n = s.trim() === "" ? null : Number(s);
      if (n !== null && !Number.isFinite(n)) throw new Error("Invalid report number");
      return [name, n];
    }));
  });
}

export function validateManifest(log) {
  if (!log || !["real", "synthetic"].includes(log.dataset) || !Array.isArray(log.models) || !log.models.length ||
      !log.models.every((m) => Object.hasOwn(MODELS, m)) || new Set(log.models).size !== log.models.length ||
      !isCount(log.patients) || log.patients === 0 || !Array.isArray(log.files) ||
      !log.files.every((v) => typeof v === "string") || !Array.isArray(log.presets) ||
      !log.presets.every((v) => typeof v === "string") || !log.config || typeof log.config !== "object") {
    throw new Error("Invalid report manifest");
  }
  return log;
}

function validateRows(kind, rows, log) {
  const keys = new Set();
  for (const r of rows) {
    if (r.dataset !== log.dataset || !log.models.includes(r.model)) return false;
    const p = kind === "contrasts" ? r.protocol_left : r.protocol;
    if (!PROTOCOL_KEYS.includes(p)) return false;
    const key = [r.model, p];
    if (kind === "metrics") {
      if (r.n_patients !== log.patients || !isCount(r.n_seeds) || !r.n_seeds || !isUnit(r.mean_patient_dice)) return false;
      if (![r.tumor_positive_slice_dice, r.empty_slice_fp_rate, r.mean_patient_iou].every((v) => v == null || isUnit(v))) return false;
    } else if (kind === "contrasts") {
      if (!PROTOCOL_KEYS.includes(r.protocol_right) || p === r.protocol_right || r.alternative !== "two-sided" ||
          ![r.mean_difference, r.ci_low, r.ci_high].every((v) => Number.isFinite(v) && Math.abs(v) <= 1) ||
          r.ci_low > r.ci_high || !isUnit(r.p_value) || !isUnit(r.p_holm) || r.p_holm < r.p_value ||
          !isUnit(r.confidence_level) || !r.confidence_level || r.confidence_level === 1 ||
          !isCount(r.n_matched) || !r.n_matched || r.n_matched > log.patients) return false;
      key.push(r.protocol_right);
      if (keys.has(JSON.stringify([r.model, r.protocol_right, p]))) return false;
    } else if (kind === "seeds") {
      if (!isCount(r.seed) || !r.patient) return false;
      key.push(r.seed, r.patient);
    } else {
      if (p !== "C" || !r.site || !isCount(r.n_patients) || !r.n_patients || typeof r.low_n !== "boolean") return false;
      if (kind === "sites" && (!isUnit(r.mean_patient_dice) ||
          (r.low_n ? r.ci_low != null || r.ci_high != null :
            !isUnit(r.ci_low) || !isUnit(r.ci_high) || r.ci_low > r.ci_high))) return false;
      key.push(r.site);
    }
    const id = JSON.stringify(key);
    if (keys.has(id)) return false;
    keys.add(id);
    if ((kind === "metrics" || kind === "distribution") &&
        [r.n_slices, r.n_positive_slices, r.n_empty_slices].some((v) => v != null) &&
        (![r.n_slices, r.n_positive_slices, r.n_empty_slices].every(isCount) ||
         r.n_slices !== r.n_positive_slices + r.n_empty_slices)) return false;
  }
  if (kind === "metrics") return keys.size === log.models.length * PROTOCOL_KEYS.length;
  if (kind === "contrasts") return log.models.every((model) => PROTOCOL_KEYS.slice(1).every((right,i) =>
    keys.has(JSON.stringify([model,PROTOCOL_KEYS[i],right])) || keys.has(JSON.stringify([model,right,PROTOCOL_KEYS[i]]))));
  if (kind === "distribution" || kind === "sites") return log.models.every((m) =>
    rows.filter((r) => r.model === m).reduce((sum,r) => sum+r.n_patients,0) === log.patients);
  return rows.length > 0;
}

function commonCount(rows, key) {
  const values = new Set(rows.map((r) => r[key]));
  const [value] = values;
  return values.size === 1 && isCount(value) ? value : null;
}

function cohortCounts(metrics, distribution, sites, patients) {
  const counts = (rows) => ({
    n_slices: commonCount(rows, "n_slices"),
    n_positive_slices: commonCount(rows, "n_positive_slices"),
    n_empty_slices: commonCount(rows, "n_empty_slices"),
  });
  const unit = counts(metrics);
  const siteRows = distribution.length ? distribution : sites;
  const bySite = new Map();
  for (const r of siteRows) {
    if (!bySite.has(r.site)) bySite.set(r.site, []);
    bySite.get(r.site).push(r);
  }
  let list = [...bySite].sort(([a], [b]) => a.localeCompare(b)).map(([site, rows]) => ({
    site, low_n: rows.some((r) => r.low_n), n_patients: commonCount(rows, "n_patients"), ...counts(rows),
  }));
  if (list.some((s) => s.n_patients == null) || list.reduce((n, s) => n + s.n_patients, 0) !== patients) list = [];
  for (const field of Object.keys(unit)) {
    if (unit[field] === null && list.length && list.every((s) => isCount(s[field]))) {
      unit[field] = list.reduce((n, s) => n + s[field], 0);
    }
  }
  return { n_patients: patients, ...unit, sites: list };
}

export function assembleReport(manifest, tables = {}) {
  const log = validateManifest(manifest);
  const missing = [], data = {};
  for (const [kind, paths] of Object.entries(TABLE_PATHS)) {
    const file = paths.find((p) => log.files.includes(p) && typeof tables[p] === "string");
    try {
      const rows = file ? parseCsv(tables[file]) : [];
      if (!validateRows(kind, rows, log)) throw new Error();
      data[kind] = rows;
    } catch {
      missing.push(kind);
      data[kind] = [];
    }
  }
  const seedsByModel = {};
  for (const model of log.models) {
    const groups = new Map();
    for (const r of data.seeds) {
      if (r.model !== model) continue;
      if (!groups.has(r.protocol)) groups.set(r.protocol, new Map());
      const seeds = groups.get(r.protocol);
      seeds.set(r.seed, (seeds.get(r.seed) || 0) + 1);
    }
    const ids = [...(groups.values().next().value?.keys() || [])].sort((a,b) => a-b);
    if (ids.length && PROTOCOL_KEYS.every((p) => {
      const group = groups.get(p);
      const metric = data.metrics.find((r) => r.model === model && r.protocol === p);
      return group?.size === ids.length && ids.every((i) => group.get(i) === log.patients) &&
        (!metric || metric.n_seeds === ids.length);
    })) seedsByModel[model] = ids;
  }
  const index = cohortCounts(data.metrics, data.distribution, data.sites, log.patients);
  const config = log.config;
  return { dataset: log.dataset, models: log.models, metrics: data.metrics, contrasts: data.contrasts,
    sites: data.sites, index, seedsByModel, missing,
    config: { image_size: isCount(config.image_size) ? config.image_size : null,
      normalization: typeof config.normalization === "string" ? config.normalization : null,
      training: { base_channels: config.training?.base_channels, encoder_weights: config.training?.encoder_weights } },
    meta: { date_utc: typeof log.date_utc === "string" ? log.date_utc : null,
      git_hash: typeof log.git_hash === "string" ? log.git_hash : null, git_dirty: typeof log.git_dirty === "boolean" ? log.git_dirty : null,
      presets: log.presets, seed: isCount(log.seed) ? log.seed : null,
      normalization: typeof config.normalization === "string" ? config.normalization : null,
      verification: verificationInfo(log.cohort_verification) },
    figureProtocols: PROTOCOL_KEYS.filter((p) => log.files.includes("plots/prediction_grid_" + p + ".png")) };
}

function verificationInfo(v) {
  if (!v || typeof v !== "object") return null;
  const hash = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
  return { current_dataset_sha256: hash(v.current_dataset_sha256) ? v.current_dataset_sha256 : null,
    ...Object.fromEntries(["manifest_verified", "legacy_signature_verified", "legacy_counts_only"]
      .map((k) => [k, isCount(v[k]) ? v[k] : null])),
    training_code_equivalence: Array.isArray(v.training_code_equivalence) ? v.training_code_equivalence
      .filter((r) => r && Object.hasOwn(MODELS, r.model) && PROTOCOL_KEYS.includes(r.protocol) && isCount(r.seed) &&
        typeof r.scope === "string" && hash(r.old_code_sha256) && hash(r.new_code_sha256))
      .map(({ model, protocol, seed, scope, old_code_sha256, new_code_sha256 }) =>
        ({ model, protocol, seed, scope, old_code_sha256, new_code_sha256 })) : [] };
}

export function modelSeedCount(report, model) {
  return report?.seedsByModel?.[model]?.length ??
    commonCount((report?.metrics || []).filter((r) => r.model === model), "n_seeds");
}

export function protocolDrop(report, model) {
  const rows = (report?.metrics || []).filter((r) => r.model === model);
  const a = rows.find((r) => r.protocol === "A")?.mean_patient_dice;
  const c = rows.find((r) => r.protocol === "C")?.mean_patient_dice;
  return { a, c, drop: Number.isFinite(a) && Number.isFinite(c) ? a - c : null };
}
