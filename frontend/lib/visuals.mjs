import { modelSeedCount, protocolDrop } from "./report.mjs";
import { orientedContrast, PROTOCOLS } from "./study.mjs";

export const SERIES = {
  resnet_unet: "var(--model-resnet)",
  attention_unet: "var(--model-attention)",
  unet: "var(--model-unet)",
};

export const PAIRS = [
  ["A", "B", "Slice leakage"],
  ["A", "C", "Overall evaluation gap"],
  ["B", "C", "Patient vs TSS split"],
  ["B_matched", "B", "Sample-size control"],
  ["B_matched", "C", "Size-matched vs TSS split"],
];

export function chartModels(report) {
  return Object.keys(SERIES).filter((model) => report?.models.includes(model));
}

export function protocolSeries(report) {
  return PROTOCOLS.map(({ key }) => {
    const point = { protocol: key };
    for (const model of chartModels(report)) {
      const row = report.metrics.find((r) => r.model === model && r.protocol === key);
      point[model] = row?.mean_patient_dice ?? null;
    }
    return point;
  });
}

export function contrastRows(report, model) {
  return PAIRS.map(([left, right, label]) => ({
    left, right, label, value: orientedContrast(report?.contrasts, model, left, right),
  }));
}

export function studyHighlights(report) {
  const models = chartModels(report);
  const observations = models.map((model) => {
    const { c, drop } = protocolDrop(report, model);
    const leakage = orientedContrast(report.contrasts, model, "A", "B")?.mean_difference;
    return { model, c, drop, leakage };
  });
  function maximum(field) {
    if (!observations.length || !observations.every((r) => Number.isFinite(r[field]))) return null;
    const value = Math.max(...observations.map((r) => r[field]));
    return { value, models: observations.filter((r) => r[field] === value).map((r) => r.model) };
  }
  const complete = observations.length && observations.every((r) => Number.isFinite(r.drop));
  let takeaway = "The study compares slice splits and held-out TSS groups.";
  if (complete) {
    if (observations.every((r) => r.drop > 0)) takeaway = "Every reported model scored higher when slices were split individually than with a held-out TSS group.";
    else if (observations.every((r) => r.drop === 0)) takeaway = "Every reported model had equal mean Dice for slice and TSS splits.";
    else if (observations.every((r) => r.drop < 0)) takeaway = "Every reported model had higher mean Dice for TSS splits than for slice splits.";
    else takeaway = "The observed differences between slice and TSS splits differed across models.";
  }
  return { best: maximum("c"), leakage: maximum("leakage"), takeaway };
}

export function seedStatus(report) {
  const models = chartModels(report);
  if (!models.length) return null;
  const ids = models.map((m) => report.seedsByModel?.[m]);
  if (ids.every((list) => list?.length)) {
    return { ids: [...new Set(ids.flat())].sort((a, b) => a - b) };
  }
  const counts = models.map((m) => modelSeedCount(report, m));
  return counts.every(Number.isFinite) ? { min: Math.min(...counts), max: Math.max(...counts) } : null;
}

export function sortedSites(sites = []) {
  return [...sites].sort((a, b) => (b.n_patients ?? -1) - (a.n_patients ?? -1) || a.site.localeCompare(b.site));
}
