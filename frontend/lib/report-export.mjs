import { translate } from "./locale.mjs";
import { hasContrastInterval, hasFamily, overviewData, seedScope, sourceLabel, trainingSeeds, validSeed } from "./overview-data.mjs";
import { PROTOCOL_KEYS } from "./report.mjs";
import { MODELS, studyFormats } from "./study.mjs";

export function csvExport(rows) {
  if (!rows?.length) return "";
  const columns = [...new Set(rows.flatMap(Object.keys))];
  const cell = (value) => {
    if (value == null) return "";
    let s = String(value);
    if (typeof value === "string" && /^[\s]*[=+@-]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
  };
  return [columns, ...rows.map((r) => columns.map((c) => r[c]))].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function reportDocument(report, language = "en", source) {
  const t = (key, values) => translate(language, key, values);
  const { score, percent, points, signed, probability, integer, pairSeparator } = studyFormats(language);
  const count = (v) => Number.isFinite(v) ? integer.format(v) : "—";
  const verification = report.meta?.verification;
  const dirty = report.meta?.git_dirty;
  const revision = [report.meta?.git_hash || "—", typeof dirty === "boolean"
    ? "git_dirty = " + dirty : t("dirty state not recorded")].join(" · ");
  const formatTable = (headers, rows) => ({ headers: headers.map((h) => t(h)), rows });
  const showSeeds = report.models.some(model => trainingSeeds(report, model).length);
  const metrics = report.models.flatMap((model) => PROTOCOL_KEYS.flatMap((protocol) => {
    const r = report.metrics.find((row) => row.model === model && row.protocol === protocol);
    return r ? [[MODELS[model], protocol, count(r.n_patients), ...(showSeeds ? [trainingSeeds(report, model).join(", ") || "—"] : []), score(r.mean_patient_dice),
      score(r.mean_patient_iou), score(r.tumor_positive_slice_dice), percent(r.empty_slice_fp_rate)]] : [];
  }));
  return {
    title: t("Segmentation evaluation report"),
    disclaimer: t("Research/educational prototype. Not a medical device. Not for diagnosis."),
    metadata: [[t("Study data"), t(report.dataset === "real" ? "TCGA–LGG MRI cohort" : "Synthetic fixture")],
      [t("Patients"), count(report.index?.n_patients)], [t("Presets"), report.meta?.presets?.join(", ") || "—"],
      [t("Recorded (UTC)"), report.meta?.date_utc || "—"], [t("Revision"), revision]],
    summary: report.models.map((model) => {
      const { state, contrast: c, seeds } = overviewData(report, source, model);
      const estimate = Number.isFinite(c?.points)
        ? `A − B ${points(c.points)} ${t("Dice points")}`
        : t("The selected report has no paired A − B estimate.");
      const ci = hasContrastInterval(c)
        ? `${percent(c.confidence)} ${t("Bootstrap CI")} [${points(c.low)} … ${points(c.high)}]` : null;
      return [MODELS[model], estimate, ci, sourceLabel(state, t), seedScope(seeds, t)].filter(Boolean).join(" · ");
    }),
    metrics: formatTable(["Model", "Protocol", "Patients", ...(showSeeds ? ["Training seed IDs"] : []), "Patient-level pooled Dice", "Patient-level IoU",
      "Positive-slice Dice", "Empty-slice FP rate"], metrics),
    contrasts: formatTable(["Model", "Left minus right", "Paired patients", "Mean difference (Dice)", "Bootstrap CI", "Family size", "p", "Holm p"],
      report.contrasts.map((r) => [MODELS[r.model], `${r.protocol_left} − ${r.protocol_right}`, count(r.n_matched),
        signed(r.mean_difference), `${percent(r.confidence_level)} [${score(r.ci_low)}${pairSeparator}${score(r.ci_high)}]`,
        ...(hasFamily(r.holm_family_size) ? [count(r.holm_family_size), probability(r.p_value), probability(r.p_holm)] : ["—", "—", "—"])])),
    verification: verification ? [
      [t("Recorded cohort SHA-256"), verification.current_dataset_sha256 || "—"],
      [t("Manifest-verified folds"), count(verification.manifest_verified)],
      [t("Legacy signature checks"), count(verification.legacy_signature_verified)],
      [t("Counts-only checks"), count(verification.legacy_counts_only)],
    ] : [],
    scope: (verification?.training_code_equivalence || []).map((r) => `${r.protocol}/${MODELS[r.model]} · ${validSeed(r.seed) ? t("seed") + " " + r.seed + " · " : ""}${t(r.scope)}`),
  };
}

function markdownCell(value) {
  return String(value).replaceAll("\\", "\\\\").replaceAll("|", "\\|").replace(/[\r\n]+/g, " ");
}

export function markdownExport(report, language = "en", source) {
  const t = (key) => translate(language, key);
  const d = reportDocument(report, language, source);
  const table = ({ headers, rows }) => rows.length ? [
    headers, headers.map(() => "---"), ...rows,
  ].map((row) => "| " + row.map(markdownCell).join(" | ") + " |").join("\n") : t("Pending");
  const list = (rows) => rows.map(([key, value]) => `- ${key}: ${markdownCell(value)}`).join("\n");
  return [`# ${d.title}`, list(d.metadata), `## ${t("Executive summary")}`, d.summary.map((s) => "- " + s).join("\n"),
    `## ${t("Patient-level metrics")}`, table(d.metrics), `## ${t("Paired contrasts")}`, table(d.contrasts),
    `## ${t("Cohort verification")}`, list(d.verification) || t("Pending"), ...d.scope, d.disclaimer].join("\n\n") + "\n";
}

export function downloadText(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
