import { translate } from "./locale.mjs";

export const MODELS = {
  unet: "U-Net",
  resnet_unet: "ResNet34 U-Net",
  attention_unet: "Attention U-Net",
};

export const PROTOCOLS = [
  { key: "A", label: "Slice split", detail: "Slices from the same patient can cross folds." },
  { key: "B", label: "Patient split", detail: "Patients are held out within the pooled cohort." },
  { key: "B_matched", label: "Size-matched", detail: "Patient counts match each TSS holdout fold." },
  { key: "C", label: "TSS holdout", detail: "Each fold holds out one tissue source site (TSS), an institution proxy." },
];

export const CONTRASTS = [
  ["A", "B", "Slice leakage"],
  ["B", "B_matched", "Sample-size control"],
  ["B_matched", "C", "Size-matched vs TSS split"],
];

// The study uses decimal commas and grouped Latin digits in Kazakh. Some
// browsers lack Kazakh ICU data and silently fall back to English at hydration.
export const studyNumberLocale = language => language === "kk" ? "ru-RU" : language;

export function studyFormats(language) {
  const format = (options) => new Intl.NumberFormat(studyNumberLocale(language), options);
  const integer = format({ maximumFractionDigits: 0 });
  const number = format({ maximumFractionDigits: 1 });
  const decimal = format({ maximumSignificantDigits: 15, useGrouping: false });
  const fixed = format({ minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const signedPoints = format({ minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" });
  const mantissa = format({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const percentage = format({ style: "percent", maximumFractionDigits: 1 });
  const floorBound = format({ maximumSignificantDigits: 6, roundingMode: "ceil", useGrouping: false });
  const pDigits = format({ maximumSignificantDigits: 8, useGrouping: false });
  const calendar = new Intl.DateTimeFormat(language, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
  const score = (value) => Number.isFinite(value) ? fixed.format(value) : "—";
  const percent = (value) => Number.isFinite(value) ? percentage.format(value) : "—";
  const signed = (value) => Number.isFinite(value) && value > 0 ? "+" + score(value) : score(value);
  const points = (value) => Number.isFinite(value) ? signedPoints.format(value).replace(/^-/, "−") : "—";
  function probability(value) {
    if (!(value > 0 && value < 0.001)) return score(value);
    const [coefficient, exponent] = value.toExponential(2).split("e");
    const superscripts = "⁰¹²³⁴⁵⁶⁷⁸⁹";
    const power = exponent.replace(/[-+\d]/g, (c) => c === "-" ? "⁻" : c === "+" ? "⁺" : superscripts[Number(c)]);
    return `${mantissa.format(Number(coefficient))} × 10${power}`;
  }
  function permutationProbability(value, permutations, familySize) {
    if (!Number.isFinite(value)) return "—";
    if (!Number.isSafeInteger(permutations) || permutations < 1 || !Number.isSafeInteger(familySize) || familySize < 1) {
      return translate(language, "Permutation floor unknown");
    }
    const floor = Math.min(1, familySize / (permutations + 1));
    if (Math.abs(value - floor) <= 4 * Number.EPSILON * floor) {
      return floor < 0.001 ? "< " + score(0.001)
        : translate(language, "≤ {value} (permutation floor)", { value: floorBound.format(floor) });
    }
    if (value < floor) return translate(language, "Inconsistent with permutation count");
    return pDigits.format(value);
  }
  function date(value) {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? calendar.format(parsed) : value;
  }
  return { integer, number, decimal, score, percent, signed, points, probability, permutationProbability, date,
    pairSeparator: language === "en" ? ", " : "; " };
}

export const { integer, score, percent, signed, probability, permutationProbability } = studyFormats("en");

export function auditPermutations(meta, record) {
  if (!meta || !record || !record.git_hash || !record.date_utc || record.git_hash !== meta.git_hash
      || record.date_utc !== meta.date_utc || JSON.stringify(record.seed) !== JSON.stringify(meta.seed)) return null;
  return Number.isSafeInteger(record.permutations) && record.permutations > 0 ? record.permutations : null;
}

export function exampleSelection(note) {
  const prefix = "Selection rule: ";
  return typeof note === "string" && note.startsWith(prefix) && note.slice(prefix.length).trim()
    ? note.slice(prefix.length) : "selection rule not recorded";
}

export function orientedContrast(rows, model, left, right) {
  const paired = rows?.filter((r) => r.model === model && r.n_matched > 0 && r.alternative === "two-sided") || [];
  const direct = paired.find((r) => r.protocol_left === left && r.protocol_right === right);
  if (direct) return direct;
  const reverse = paired.find((r) => r.protocol_left === right && r.protocol_right === left);
  if (!reverse) return null;
  return { ...reverse, protocol_left: left, protocol_right: right,
    mean_difference: -reverse.mean_difference, ci_low: -reverse.ci_high, ci_high: -reverse.ci_low };
}
