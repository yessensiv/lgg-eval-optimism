import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants.js";

export default function nextConfig(phase) {
  if (phase === PHASE_PRODUCTION_BUILD && process.platform === "win32") {
    // Parallel webpack writes can race to create the same .next directory on Windows.
    process.env.UV_THREADPOOL_SIZE ??= "1";
  }
  if (phase === PHASE_DEVELOPMENT_SERVER && process.env.LGG_DASHBOARD_LAUNCHER === "1") {
    const port = Number(process.env.LGG_LOCAL_API_PORT);
    const api = Number.isInteger(port) && port > 0 && port <= 65535;
    return {
      distDir: ".next-dashboard",
      async rewrites() {
        return api ? ["health", "study", "study/example", "metrics", "predict"].map(endpoint => ({
          source: "/api/local-study/" + endpoint,
          destination: "http://127.0.0.1:" + port + "/" + endpoint,
        })) : [];
      },
    };
  }

  return {};
}
