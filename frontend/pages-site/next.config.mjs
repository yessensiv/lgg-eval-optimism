import sharedConfig from "../next.config.mjs";
import { REPOSITORY } from "../lib/source-catalog.mjs";

const basePath = process.env.PAGES_BASE_PATH || "/" + new URL(REPOSITORY).pathname.split("/").at(-1);

export default function nextConfig(phase) {
  return { ...sharedConfig(phase), output: "export", trailingSlash: true, basePath,
    env: { NEXT_PUBLIC_PAGES_BASE: basePath } };
}
