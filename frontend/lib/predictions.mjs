import { imageDataUrl, predictSlice } from "./api.mjs";

/** Publish each model's outcome independently while the same uploaded file remains selected. */
export async function runSliceModels(file, names, {
  loaded, cached, signal, onChange, predict = predictSlice,
}) {
  await Promise.all(names.map(async (name) => {
    if (signal.aborted || cached[name]?.result) return;
    if (!loaded.includes(name)) {
      onChange(name, { error: "Demo checkpoint unavailable." });
      return;
    }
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
