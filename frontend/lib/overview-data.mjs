import { formatProbability, orientedContrast, PROTOCOLS, studyNumberLocale } from "./study.mjs";

const statusLabels = {
  draft: "Draft", final: "Final report", published: "Published report", uploaded: "Opened report",
  api: "Study API", synthetic: "Synthetic", available: "Evaluation report",
  pending: "Report pending", error: "Report unavailable",
};

export function sourceLabel(state, t) {
  return t(statusLabels[state] || statusLabels.available);
}

export function validSeed(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

// Training IDs must be observed for this model. A count or analysis seed is not an ID.
export function trainingSeeds(report, model) {
  const ids = report?.seedsByModel?.[model];
  return Array.isArray(ids) && ids.every(validSeed) ? ids : [];
}

export function hasContrastInterval(c) {
  return Number.isFinite(c?.points) && Number.isFinite(c.low) && Number.isFinite(c.high) && c.low <= c.high
    && Number.isFinite(c.confidence) && c.confidence > 0 && c.confidence < 1;
}

export function hasFamily(size) {
  return Number.isSafeInteger(size) && size > 0;
}

export function overviewData(report, source, requestedModel, { error = false } = {}) {
  let state = error ? "error" : "pending";
  if (report) {
    const knownSource = ["draft", "final", "published", "uploaded", "api"].includes(source);
    state = report.dataset === "synthetic" ? "synthetic" : knownSource ? source : "available";
  }
  const models = report?.models || [];
  const model = models.includes(requestedModel) ? requestedModel : models[0] ?? null;
  const rows = report?.metrics?.filter((row) => row.model === model) || [];
  const staircase = PROTOCOLS.map(({ key: protocol }) => ({
    protocol,
    dice: rows.find((row) => row.protocol === protocol)?.mean_patient_dice ?? null,
  }));
  // Only the validated patient/seed table identifies the training seeds. The
  // manifest seed can be the resampling seed even for a multi-seed report.
  const seeds = trainingSeeds(report, model);
  const row = orientedContrast(report?.contrasts, model, "A", "B");
  const contrast = row && {
    points: 100 * row.mean_difference,
    low: 100 * row.ci_low,
    high: 100 * row.ci_high,
    confidence: row.confidence_level,
    pHolm: row.p_holm,
    familySize: hasFamily(row.holm_family_size) ? row.holm_family_size : null,
    pairedPatients: row.n_matched,
    includesZero: row.ci_low <= 0 && row.ci_high >= 0,
  };
  return { state, model, seeds, staircase, contrast };
}

export function seedScope(seeds, t) {
  if (!Array.isArray(seeds) || !seeds.length || !seeds.every(validSeed)) return null;
  if (seeds.length === 1) return t("seed {seed} only", { seed: seeds[0] });
  const consecutive = seeds.length > 2 && seeds.every((id, i) => id === seeds[0] + i);
  return t("mean of seeds {seeds}", {
    seeds: consecutive ? `${seeds[0]}–${seeds.at(-1)}` : seeds.join(", "),
  });
}

export function reportSeedScope(report, t) {
  if (!report?.models.length) return null;
  const lists = report.models.map(model => trainingSeeds(report, model));
  if (lists.some(ids => !ids?.length)) return null;
  const [first] = lists;
  return lists.every(ids => ids.length === first.length && ids.every((seed, i) => seed === first[i]))
    ? seedScope(first, t) : t("Training seeds vary by model");
}

export function formatHolm(value, language) {
  const precise = new Intl.NumberFormat(studyNumberLocale(language), { maximumSignificantDigits: 4, useGrouping: false });
  return formatProbability(value, precise.format);
}
