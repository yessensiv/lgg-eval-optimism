import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";

export default function nextConfig(phase) {
  if (phase === PHASE_DEVELOPMENT_SERVER && process.env.LGG_DASHBOARD_LAUNCHER === "1") {
    return { distDir: ".next-dashboard" };
  }

  return {};
}
