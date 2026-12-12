const { execFile, spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { createServer } = require("node:net");
const { once } = require("node:events");
const { existsSync } = require("node:fs");
const path = require("node:path");

const host = "127.0.0.1";
const checkout = path.resolve(__dirname, "../../lgg-eval-optimism");
async function availablePort(preferred = 0) {
  const probe = createServer();
  try {
    probe.listen(preferred, host);
    await once(probe, "listening");
  } catch (error) {
    if (preferred && error.code === "EADDRINUSE") return availablePort();
    throw error;
  }
  const { port } = probe.address();
  probe.close();
  return port;
}

async function waitFor(child, url, validate) {
  for (let i = 0; i < 180 && child.exitCode === null && !child.signalCode; i++) {
    await delay(500);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!response.ok || !(await validate(response))) throw Error("Invalid response from " + url);
      return;
    } catch (error) {
      if (error.cause?.code !== "ECONNREFUSED") throw error;
    }
  }
  throw Error("No response from " + url);
}

async function start() {
  const port = await availablePort(53780);
  const url = `http://${host}:${port}/`;
  const python = path.join(checkout, ".venv/Scripts/python.exe");
  let backend;
  const env = { ...process.env };
  if (existsSync(python) && path.resolve(env.LGG_REPORT_ROOT || "") === checkout && !env.NEXT_PUBLIC_API_URL) {
    const apiPort = await availablePort();
    console.log("Starting the local LGG study API on", apiPort);
    backend = spawn(python, ["-B", "-m", "uvicorn", "backend.main:app", "--app-dir", checkout,
      "--host", host, "--port", String(apiPort)], { cwd: __dirname, stdio:"inherit" });
    backend.on("error", error => console.error(error.message));
    process.on("exit", () => backend.kill());
    env.LGG_LOCAL_API_PORT = String(apiPort);
    env.NEXT_PUBLIC_API_URL = "/api/local-study";
  }
  const dev = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "--webpack",
    "--hostname", host, "--port", String(port)], {cwd:__dirname, stdio:"inherit", env});
  dev.on("exit", code => { backend?.kill(); process.exitCode = code ?? 0; });
  console.log("LGG Evaluation Study", url);
  const ready = waitFor(dev, url, async response => (await response.text()).includes("ov-intro"));
  if (backend) {
    await Promise.all([ready, waitFor(backend, "http://" + host + ":" + env.LGG_LOCAL_API_PORT + "/health",
      async response => (await response.json()).status === "ok")
      .catch(error => console.error("Archive and inference unavailable:", error.message))]);
  } else await ready;
  console.log("Keep this window open. Press Ctrl+C to stop.");
  execFile("explorer.exe", [url], error => { if (error) console.log("Open",url); });
}
start().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
