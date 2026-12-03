"use strict";

const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const { createContinuumServer, RUNTIME_VERSION } = require("./server");

const systemDir = __dirname;
const dataDir = path.join(systemDir, "data");
const selfTest = process.argv.includes("--self-test");
let runtime = null;
let stopping = false;

function healthCheck(host, port) {
  return new Promise((resolve, reject) => {
    const request = http.get({
      host,
      port,
      path: "/healthz",
      timeout: 5000,
      headers: { Connection: "close" }
    }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => {
        if (response.statusCode !== 200) return reject(new Error(`Health check returned HTTP ${response.statusCode}.`));
        try {
          const parsed = JSON.parse(body);
          if (parsed?.ok !== true || parsed?.runtime_mode !== "local-production") {
            return reject(new Error("Health response did not confirm Continuum Local Production."));
          }
          if (!["sealed", "live_readonly"].includes(parsed?.sentra_core_bridge?.mode)) {
            return reject(new Error("Sentra Core bridge returned an unsupported startup mode."));
          }
          resolve(parsed);
        } catch (error) {
          reject(new Error(`Health response was invalid: ${error.message}`));
        }
      });
    });
    request.on("timeout", () => request.destroy(new Error("Health check timed out.")));
    request.on("error", reject);
  });
}

function openBrowser(url) {
  if (process.env.SENTRA_CONTINUUM_NO_BROWSER === "1") return;
  try {
    if (process.platform === "win32") {
      const child = spawn("cmd.exe", ["/d", "/s", "/c", "start", "", url], {
        detached: true,
        stdio: "ignore",
        windowsHide: true
      });
      child.unref();
      return;
    }
    const command = process.platform === "darwin" ? "open" : "xdg-open";
    const child = spawn(command, [url], { detached: true, stdio: "ignore" });
    child.unref();
  } catch (error) {
    console.warn(`Browser did not open automatically: ${error.message}`);
  }
}

async function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  try {
    if (runtime) await runtime.stop();
  } catch (error) {
    console.error(`Shutdown warning: ${error.message}`);
    exitCode = exitCode || 1;
  }
  process.exit(exitCode);
}

function explain(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || error || "Unknown startup failure.");
  console.error("");
  console.error("Continuum did not start.");
  console.error(`Error: ${message}`);
  if (code) console.error(`Code: ${code}`);
  console.error("");
  if (code === "EADDRINUSE") {
    console.error("Port 4319 is already being used. Close the older Continuum window and try again.");
  } else if (["EPERM", "EACCES"].includes(code)) {
    console.error("Windows blocked a local write inside the CONTINUUM SYSTEM folder.");
  }
  console.error("The existing Sentra build was not contacted or changed.");
  console.error("");
}

async function main() {
  const testDir = path.join(systemDir, ".startup-test");
  const options = selfTest
    ? { port: 0, dataDir: testDir, ownerActor: "continuum-startup-test", coreBridgeMode: "sealed" }
    : {
        dataDir,
        coreBridgeMode: process.env.SENTRA_CONTINUUM_CORE_BRIDGE_MODE || "sealed",
        coreBridgeSecret: process.env.SENTRA_CONTINUUM_BRIDGE_SECRET || "",
        coreBridgePinnedIdentityFingerprint: process.env.SENTRA_CONTINUUM_PINNED_IDENTITY_FINGERPRINT || "",
        coreBridgeHost: process.env.SENTRA_CONTINUUM_CORE_BRIDGE_HOST || "127.0.0.1",
        coreBridgePort: Number(process.env.SENTRA_CONTINUUM_CORE_BRIDGE_PORT || 4190),
        coreBridgeTransportLabel: process.env.SENTRA_CONTINUUM_CORE_TRANSPORT_LABEL || "local-protected-endpoint",
        coreBridgeRemoteLabel: process.env.SENTRA_CONTINUUM_CORE_REMOTE_LABEL || "Sentra protected endpoint"
      };

  if (selfTest) fs.rmSync(testDir, { recursive: true, force: true });

  try {
    runtime = createContinuumServer(options);
    const address = await runtime.start();
    const actualPort = typeof address === "object" && address ? address.port : runtime.port;
    const health = await healthCheck(runtime.host, actualPort);
    const url = `http://${runtime.host}:${actualPort}/continuum`;

    if (selfTest) {
      await runtime.stop();
      runtime = null;
      fs.rmSync(testDir, { recursive: true, force: true });
      console.log("Startup self-test passed.");
      console.log("Sentra Core bridge: SEALED");
      return;
    }

    console.log("");
    console.log(`Continuum v${RUNTIME_VERSION} is running.`);
    console.log(`Open: ${url}`);
    console.log(`Project data: ${health.data_dir}`);
    // Sentra is an optional add-on: only mention it when it is set up.
    const bridge = health.sentra_core_bridge || {};
    const sentraConfigured = Boolean(process.env.SENTRA_CONTINUUM_CORE_BRIDGE_HOST || process.env.SENTRA_CONTINUUM_CORE_BRIDGE_MODE || bridge.configured);
    if (sentraConfigured) {
      console.log(bridge.mode === "live_readonly" && bridge.configured
        ? `Sentra link (optional add-on): LIVE READ-ONLY · ${bridge.remote_target || "online target"}`
        : `Sentra link (optional add-on): discovery active · ${bridge.remote_target || "online target"} · ${bridge.transport || "protected transport"}`);
    }
    console.log("Press Ctrl+C to stop Continuum.");
    console.log("");
    openBrowser(url);
  } catch (error) {
    if (selfTest) fs.rmSync(testDir, { recursive: true, force: true });
    explain(error);
    process.exitCode = 1;
  }
}

process.on("SIGINT", () => { stop(0); });
process.on("SIGTERM", () => { stop(0); });
process.on("uncaughtException", error => { explain(error); stop(1); });
process.on("unhandledRejection", error => { explain(error); stop(1); });

main();
