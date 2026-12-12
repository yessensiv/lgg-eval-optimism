export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL ||
  (typeof window !== "undefined" ? "/api/backend" : (process.env.BACKEND_URL || "http://127.0.0.1:8000"))
).replace(/\/+$/, "");
export const MODEL_NAMES = Object.freeze(["unet", "resnet_unet", "attention_unet"]);
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const imageTypes = new Set([
  "image/png", "image/jpeg", "image/jpg", "image/pjpeg",
  "image/tiff", "image/tif", "image/x-tiff",
]);

export function validateFile(file) {
  if (!file || typeof file.name !== "string" || !Number.isSafeInteger(file.size) || file.size < 1) {
    throw new Error("Choose a nonempty PNG, JPEG or TIFF image.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("The image exceeds the 10 MiB upload limit.");
  }
  const mime = (file.type || "").toLowerCase();
  const unknownMime = !mime || mime === "application/octet-stream";
  if (unknownMime ? !/\.(png|jpe?g|tiff?)$/i.test(file.name) : !imageTypes.has(mime)) {
    throw new Error("Choose a PNG, JPEG or TIFF image.");
  }
  return file;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonempty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isPng(value) {
  return typeof value === "string" && value.startsWith("iVBORw0KGgo")
    && value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export function imageDataUrl(base64) {
  if (!isPng(base64)) throw new Error("The API returned an invalid PNG preview.");
  return `data:image/png;base64,${base64}`;
}

function httpDetail(payload) {
  if (nonempty(payload?.detail)) return payload.detail;
  if (Array.isArray(payload?.detail)) {
    return payload.detail.map((item) => item?.msg).filter(nonempty).join(". ");
  }
  return "";
}

async function request(path, options) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, { cache: "no-store", ...options });
  } catch (error) {
    if (error.name === "AbortError" || options.signal?.aborted) throw error;
    throw new Error(`Could not reach the study API at ${API_BASE}. Check that the backend is running.`, { cause: error });
  }
  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    if (error.name === "AbortError" || options.signal?.aborted) throw error;
    if (response.ok) throw new Error("The study API returned unreadable JSON.", { cause: error });
  }
  if (!response.ok) {
    const detail = httpDetail(payload) || response.statusText || "Request failed";
    throw new Error(`${detail} (HTTP ${response.status})`);
  }
  if (!isObject(payload) || !nonempty(payload.disclaimer) || !nonempty(payload.note)) {
    throw new Error("The study API response is incomplete.");
  }
  return payload;
}

function validWeightProvenance(meta) {
  if (!isObject(meta) || meta.weight_source !== meta.dataset || !["real", "synthetic"].includes(meta.dataset)
      || !Number.isSafeInteger(meta.seed) || !Number.isSafeInteger(meta.image_size) || meta.image_size <= 0
      || meta.normalization !== "per_slice" || !Number.isFinite(meta.threshold) || meta.threshold < 0 || meta.threshold > 1
      || !/^[a-f0-9]{64}$/.test(meta.checkpoint_sha256)) return false;
  if (meta.purpose === "demo") return meta.protocol === "final" && meta.fold === null && meta.preset === null;
  return meta.purpose === "evaluation" && meta.dataset === "real" && nonempty(meta.protocol)
    && nonempty(meta.preset) && Number.isSafeInteger(meta.fold) && meta.fold >= 0;
}

export async function getHealth(signal) {
  const body = await request("/health", { signal });
  const inventory = body.model_provenance;
  const validModel = (name) => {
    if (!MODEL_NAMES.includes(name)) return false;
    if (inventory !== undefined) return validWeightProvenance(inventory[name]);
    const legacy = body.demo_models[name];
    return legacy?.purpose === "demo" && ["real", "synthetic"].includes(legacy.dataset);
  };
  if (body.status !== "ok" || !Array.isArray(body.loaded_models) || !isObject(body.demo_models)
      || !isObject(body.unavailable_models) || (inventory !== undefined && !isObject(inventory))
      || !body.loaded_models.every(validModel)) {
    throw new Error("The study API returned an invalid checkpoint inventory.");
  }
  return body;
}

export async function getStudyArtifact(path, dataset, signal) {
  const body = await request(path, { signal });
  if (body.dataset !== dataset) throw new Error("The study response belongs to a different cohort.");
  if (path.startsWith("/study/example?")) {
    const sample = body.sample;
    if (!Number.isSafeInteger(body.total) || body.total < 0 || !Number.isSafeInteger(body.position)
        || body.position < 0 || (sample !== null && (!isObject(sample) || body.position >= body.total
          || !nonempty(sample.patient) || !nonempty(sample.site) || !MODEL_NAMES.includes(sample.model)
          || !Number.isFinite(sample.dice) || !isObject(sample.colors)
          || !["original", "reference", "prediction", "errors"].every((key) => isPng(sample.images?.[key]))))) {
      throw new Error("The saved example is incomplete.");
    }
  } else {
    const { index, report, audit } = body;
    if ((index !== null && (!Array.isArray(index?.sites) || !Number.isSafeInteger(index.n_patients)
          || !Number.isSafeInteger(index.n_slices)))
        || (report !== null && (!Array.isArray(report?.models) || !report.models.length
          || ![report.metrics, report.sites, report.contrasts].every(Array.isArray)))
        || (audit !== null && (!Array.isArray(audit?.sites) || !Array.isArray(audit?.rows)))) {
      throw new Error("The study response is incomplete.");
    }
  }
  return body;
}

export async function getMetrics(signal) {
  const body = await request("/metrics", { signal });
  if (typeof body.generated !== "boolean" || !Array.isArray(body.metrics)
      || body.generated !== (body.metrics.length > 0)
      || (!body.generated && !nonempty(body.message))
      || !body.metrics.every((row) => isObject(row) && MODEL_NAMES.includes(row.model)
          && ["A", "B", "C", "B_matched"].includes(row.protocol)
          && (row.dataset === undefined || row.dataset === "real"))) {
    throw new Error("The study API returned invalid evaluation metrics.");
  }
  return body;
}

function validAnalytics(a) {
  if (!isObject(a) || !isObject(a.centroid) || !isObject(a.bounding_box)) return false;
  return ["area_px", "brain_area_px", "overlap_px", "outside_brain_px"].every(
    (key) => Number.isSafeInteger(a[key]) && a[key] >= 0,
  ) && Number.isFinite(a.percent_of_brain) && a.percent_of_brain >= 0 && a.percent_of_brain <= 100
    && ["x", "y"].every((key) => Number.isFinite(a.centroid[key]))
    && ["x_min", "y_min", "x_max", "y_max"].every((key) => Number.isSafeInteger(a.bounding_box[key]))
    && (a.area_mm2 === undefined || (Number.isFinite(a.area_mm2) && a.area_mm2 >= 0));
}

export async function predictSlice(file, modelName, signal) {
  validateFile(file);
  if (!MODEL_NAMES.includes(modelName)) throw new Error("Choose one of the available study or demo models.");
  const form = new FormData();
  form.append("file", file, file.name);
  const result = await request(`/predict?model=${encodeURIComponent(modelName)}`, {
    method: "POST", body: form, signal,
  });
  const hasProvenance = ["weight_source", "purpose", "fold", "preset", "protocol"].some((key) => key in result);
  if (result.model !== modelName || !["real", "synthetic"].includes(result.dataset)
      || (hasProvenance && !validWeightProvenance(result))
      || ![result.width, result.height].every((value) => Number.isSafeInteger(value) && value > 0)
      || ![result.original_png, result.mask_png, result.overlay_png].every(isPng)
      || !validAnalytics(result.analytics)
      || (result.warning !== undefined && !nonempty(result.warning))) {
    throw new Error("The prediction response is incomplete or belongs to a different model.");
  }
  return result;
}
