export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED_ENDPOINTS = new Set(["health", "metrics", "study", "study/example", "predict"]);
const DEFAULT_LOCAL_BACKEND = "http://127.0.0.1:8000";
const MAX_PROXY_BODY_BYTES = 11 * 1024 * 1024;
const GET_TIMEOUT_MS = 25000;
const PREDICT_TIMEOUT_MS = 55000;

function trimUrl(value) {
  return typeof value === "string" ? value.trim().replace(/\/+$/, "") : "";
}

function isAbsoluteHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function resolveBackendUrl(env = process.env) {
  const explicit = trimUrl(env.BACKEND_URL);
  const publicUrl = trimUrl(env.NEXT_PUBLIC_API_URL);
  const candidate = explicit || (isAbsoluteHttpUrl(publicUrl) ? publicUrl : "");

  if (candidate) {
    if (!isAbsoluteHttpUrl(candidate)) {
      return {
        configured: false,
        url: null,
        status: 500,
        detail: "Invalid BACKEND_URL configuration. Must start with http:// or https://.",
      };
    }
    return { configured: true, url: candidate, status: 200, detail: null };
  }

  if (env.VERCEL === "1" || env.VERCEL === "true") {
    return {
      configured: false,
      url: null,
      status: 503,
      detail: "Live inference backend is not configured. Set BACKEND_URL in your Vercel environment variables.",
    };
  }

  return { configured: true, url: DEFAULT_LOCAL_BACKEND, status: 200, detail: null };
}

function jsonError(detail, status) {
  return Response.json(
    { detail, error: detail },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function endpointFromContext(context) {
  const parts = context?.params?.path;
  if (!Array.isArray(parts) || parts.length === 0) return "";
  return parts.join("/");
}

async function resolveEndpoint(context) {
  const resolved = context && typeof context.params?.then === "function"
    ? { params: await context.params }
    : context;
  return endpointFromContext(resolved);
}

async function forwardJsonResponse(upstream) {
  const contentType = upstream.headers.get("content-type") || "";
  const raw = await upstream.text();
  if (contentType.toLowerCase().includes("application/json")) {
    try {
      const payload = JSON.parse(raw);
      return Response.json(payload, {
        status: upstream.status,
        headers: { "Cache-Control": "no-store" },
      });
    } catch {
      return jsonError(
        `The remote study backend returned unreadable JSON (HTTP ${upstream.status}).`,
        upstream.status >= 500 ? upstream.status : 502,
      );
    }
  }
  return jsonError(
    `The remote study backend returned an unexpected response (HTTP ${upstream.status}). It may still be starting up.`,
    upstream.status >= 500 ? upstream.status : 502,
  );
}

async function proxyRequest(request, context, method) {
  const endpoint = await resolveEndpoint(context);
  if (!ALLOWED_ENDPOINTS.has(endpoint)) {
    return jsonError("Unknown backend endpoint.", 404);
  }
  if (method === "POST" && endpoint !== "predict") {
    return jsonError("Method not allowed for this backend endpoint.", 405);
  }
  if (method === "GET" && endpoint === "predict") {
    return jsonError("Use POST to run inference on /predict.", 405);
  }

  const backend = resolveBackendUrl();
  if (!backend.configured) {
    return jsonError(backend.detail, backend.status);
  }

  const incomingUrl = new URL(request.url);
  const targetUrl = `${backend.url}/${endpoint}${incomingUrl.search}`;
  const timeoutMs = method === "POST" ? PREDICT_TIMEOUT_MS : GET_TIMEOUT_MS;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = request.signal && typeof AbortSignal.any === "function"
    ? AbortSignal.any([request.signal, timeoutSignal])
    : timeoutSignal;

  const init = {
    method,
    cache: "no-store",
    signal,
    headers: { Accept: "application/json" },
  };

  if (method === "POST") {
    const declaredLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_PROXY_BODY_BYTES) {
      return jsonError("Image upload exceeds the maximum proxy size limit.", 413);
    }
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_PROXY_BODY_BYTES) {
      return jsonError("Image upload exceeds the maximum proxy size limit.", 413);
    }
    const contentType = request.headers.get("content-type");
    if (contentType) {
      init.headers["Content-Type"] = contentType;
    }
    init.body = body;
  }

  try {
    const upstream = await fetch(targetUrl, init);
    return await forwardJsonResponse(upstream);
  } catch (error) {
    if (error?.name === "TimeoutError" || timeoutSignal.aborted) {
      return jsonError(
        `The study API at ${backend.url} timed out while responding. Check that the backend is awake.`,
        504,
      );
    }
    if (error?.name === "AbortError" || request.signal?.aborted) {
      return jsonError("Request canceled by the client.", 499);
    }
    return jsonError(
      `Could not reach the study API at ${backend.url}. Check that the backend is running.`,
      503,
    );
  }
}

export async function GET(request, context) {
  return proxyRequest(request, context, "GET");
}

export async function POST(request, context) {
  return proxyRequest(request, context, "POST");
}
