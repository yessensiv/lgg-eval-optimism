import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants.js";

export default function nextConfig(phase) {
  if (phase === PHASE_PRODUCTION_BUILD && process.platform === "win32") {
    // Parallel webpack writes can race to create the same .next directory on Windows.
    process.env.UV_THREADPOOL_SIZE ??= "1";
  }
  if (phase === PHASE_DEVELOPMENT_SERVER && process.env.LGG_DASHBOARD_LAUNCHER === "1") {
    return { distDir: ".next-dashboard" };
  }

  return {};
}
