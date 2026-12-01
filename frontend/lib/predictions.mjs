import { imageDataUrl, predictSlice } from "./api.mjs";
import { translate } from "./locale.mjs";

export function weightLabel(meta, language = "en") {
  if (meta.purpose === "evaluation") return translate(language, "Real TCGA-LGG · Protocol {protocol} (fold {fold})", meta);
  return translate(language, meta.dataset === "synthetic" ? "Synthetic demo" : "Real-data demo");
}

function recordedSites(values) {
  return Array.isArray(values) && values.length > 0 && new Set(values).size === values.length
    && values.every((site) => typeof site === "string" && site.trim()) ? values : [];
}

export function checkpointSites(meta, record, model) {
  const unknown = "not recorded";
  if (!record || meta?.purpose !== "evaluation" || meta.dataset !== "real" || record.model !== model
      || !meta.checkpoint_sha256 || ["checkpoint_sha256", "protocol", "preset", "seed", "fold"].some(
        (key) => record[key] !== meta[key],
      )) return { training: unknown, heldOut: unknown };
  const training = recordedSites(record.train_sites);
  const heldOut = recordedSites(record.test_sites);
  if (training.some((site) => heldOut.includes(site))) return { training: unknown, heldOut: unknown };
  return { training: training.join(", ") || unknown, heldOut: heldOut.join(", ") || unknown };
}

export function uploadWarnings(runs) {
  return [...new Set(Object.values(runs).map((run) => run.result?.warning).filter(Boolean))];
}

/** Publish each model's outcome independently while the same uploaded file remains selected. */
export async function runSliceModels(file, names, {
  loaded, cached, inventory, unavailable, signal, onChange, predict = predictSlice,
}) {
  await Promise.all(names.map(async (name) => {
    if (signal.aborted) return;
    if (!loaded.includes(name)) {
      onChange(name, { error: unavailable?.[name] || "Demo checkpoint unavailable." });
      return;
    }
    const previous = cached[name]?.result;
    const checksum = inventory?.[name]?.checkpoint_sha256;
    if (previous && (!checksum || previous.checkpoint_sha256 === checksum)) return;
    onChange(name, { pending: true });
    try {
      const result = await predict(file, name, signal);
      if (!signal.aborted) {
        const images = {
          original: imageDataUrl(result.original_png),
          mask: imageDataUrl(result.mask_png),
          overlay: imageDataUrl(result.overlay_png),
        };
        onChange(name, { result, images });
      }
    } catch (error) {
      if (!signal.aborted) onChange(name, { error: error.message });
    }
  }));
}
