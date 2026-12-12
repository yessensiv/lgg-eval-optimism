import { messages } from "./messages.mjs";

export const LANGUAGES = { kk: "Қазақша", ru: "Русский", en: "English" };
export const LANGUAGE_COOKIE = "lgg-language";
export const PAGE_DESCRIPTION = "Explore MRI segmentation scores across evaluation protocols, tissue source site (TSS) audits and saved test predictions.";

const catalog = new Map(messages.map(([en, kk, ru]) => [en, { kk, ru }]));

export function preferredLanguage(saved, acceptLanguage = "") {
  if (Object.hasOwn(LANGUAGES, saved)) return saved;
  const preferences = (acceptLanguage || "").split(",").map((entry) => {
    const [tag, quality] = entry.trim().toLowerCase().split(/\s*;\s*/);
    const weight = quality === undefined ? 1 : Number(quality.replace(/^q=/, ""));
    return { language: tag.split("-")[0], weight };
  }).filter(({ language, weight }) => Object.hasOwn(LANGUAGES, language) && weight > 0 && weight <= 1);
  return preferences.sort((a, b) => b.weight - a.weight)[0]?.language || "en";
}

export function translate(language, source, values) {
  const message = catalog.get(source)?.[language] ?? source;
  return values ? message.replace(/\{(\w+)\}/g, (token, key) => values[key] ?? token) : message;
}

// Translate known service diagnostics at display time, so switching languages
// also updates errors already on screen. Preserve unrecognised server text.
export function serviceMessage(language, original) {
  if (language === "en" || !original) return original;
  const t = (key, values) => translate(language, key, values);
  const status = original.match(/ (\(HTTP \d{3}\))$/);
  if (status) return serviceMessage(language, original.slice(0, status.index)) + " " + status[1];
  const connection = /^Could not reach the study API at (.+)\. Check that the backend is running\.$/.exec(original);
  if (connection) return t("Could not reach the study API at {url}. Check that the backend is running.", { url: connection[1] });
  const unavailable = /^Checkpoint for (\w+) is unavailable\. ?(.*)$/.exec(original);
  if (unavailable) return [t("Checkpoint for {model} is unavailable.", { model: unavailable[1] }),
    serviceMessage(language, unavailable[2])].filter(Boolean).join(" ");
  const invalid = /^Invalid (real fold|demo) checkpoint for (\w+)\.$/.exec(original);
  if (invalid) return t(`Invalid ${invalid[1]} checkpoint for {model}.`, { model: invalid[2] });
  const warning = /^Converted (\S+) image to RGB\./.exec(original);
  if (warning) return t(original.replace(warning[0], "Converted {mode} image to RGB."), { mode: warning[1] });
  return t(original);
}
