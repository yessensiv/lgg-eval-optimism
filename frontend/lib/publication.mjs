import { PROTOCOL_KEYS } from "./report.mjs";
import { SOURCE_FILES } from "./source-catalog.mjs";
import { MODELS } from "./study.mjs";

export const PAGES_BASE = process.env.NEXT_PUBLIC_PAGES_BASE || "";
export const IS_PUBLICATION = Boolean(PAGES_BASE);

async function readJson(url, signal) {
  const response = await fetch(url, { signal, cache: "no-cache" });
  if (!response.ok) {
    const error = new Error("Study resource unavailable");
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export function selectPublishedReport(bundles, source, digest) {
  return bundles.find((bundle) => (source === "auto" || source === bundle.source)
    && (!digest || digest === bundle.digest)) ?? null;
}

export async function loadReport(dataset, source, digest, signal) {
  if (IS_PUBLICATION) {
    const bundles = await readJson(`${PAGES_BASE}/study/${dataset}/reports.json`, signal);
    return selectPublishedReport(bundles, source, digest);
  }
  const params = new URLSearchParams({ dataset, source });
  if (digest) params.set("match", digest);
  return (await readJson("/api/study-report?" + params, signal)).bundle;
}

export function reportFigureUrl(dataset, bundle, protocol) {
  if (!bundle || !PROTOCOL_KEYS.includes(protocol)) return null;
  if (IS_PUBLICATION) return `${PAGES_BASE}/study/${dataset}/${bundle.digest}/${protocol}.png`;
  return "/api/study-report?" + new URLSearchParams({ dataset, source: bundle.source, match: bundle.digest, figure: protocol });
}

export function sourceUrl(file) {
  if (!SOURCE_FILES.includes(file)) throw new Error("Unknown source file");
  return IS_PUBLICATION ? `${PAGES_BASE}/study/code/${file}.json` : "/api/source?" + new URLSearchParams({ file });
}

export function exampleImage(value) {
  return IS_PUBLICATION ? `${PAGES_BASE}/study/images/${value}.png` : "data:image/png;base64," + value;
}

export async function publishedStudy(path, dataset, signal) {
  if (!["real", "synthetic"].includes(dataset)) throw new Error("Unknown cohort");
  const directory = `${PAGES_BASE}/study/${dataset}`;
  if (!path.startsWith("/study/example?")) return readJson(directory + "/study.json", signal);
  const query = new URLSearchParams(path.split("?")[1]);
  const model = query.get("model"), protocol = query.get("protocol"), position = Number(query.get("position"));
  if (!Object.hasOwn(MODELS, model) || !PROTOCOL_KEYS.includes(protocol)
      || !Number.isSafeInteger(position) || position < 0) throw new Error("Unknown example");
  const examples = await readJson(`${directory}/examples/${model}-${protocol}.json`, signal);
  return { dataset, position, total: examples.length, sample: null, ...examples[position] };
}
