"use strict";
// Shared test helpers: an isolated Continuum server and an optional browser.
const fs = require("fs");
const os = require("os");
const path = require("path");

const SYSTEM_DIR = path.join(__dirname, "..", "CONTINUUM SYSTEM");
const { createContinuumServer } = require(path.join(SYSTEM_DIR, "server.js"));

// Start Continuum on a random loopback port with a throwaway data directory.
async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "continuum-test-"));
  const runtime = createContinuumServer({ port: 0, dataDir });
  const address = await runtime.start();
  const port = typeof address === "object" && address ? address.port : runtime.server?.address()?.port;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    dataDir,
    async stop() {
      await runtime.stop?.();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  };
}

async function getJson(url) {
  const response = await fetch(url);
  return { status: response.status, body: await response.json() };
}

// Load Playwright if it is installed. UI tests skip cleanly when it is not.
function loadPlaywright() {
  const candidates = ["playwright", process.env.CONTINUUM_PLAYWRIGHT_PATH].filter(Boolean);
  for (const name of candidates) {
    try { return require(name); } catch (_) { /* try the next candidate */ }
  }
  return null;
}

// Prefer an explicit browser path, then the system Chrome or Edge, then
// Playwright's bundled Chromium.
async function launchBrowser(playwright) {
  const args = ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"];
  const attempts = [];
  if (process.env.CONTINUUM_BROWSER) attempts.push({ executablePath: process.env.CONTINUUM_BROWSER });
  attempts.push({ channel: "chrome" }, { channel: "msedge" }, {});
  let lastError = null;
  for (const option of attempts) {
    try { return await playwright.chromium.launch({ ...option, args }); } catch (error) { lastError = error; }
  }
  throw lastError;
}

module.exports = { SYSTEM_DIR, startServer, getJson, loadPlaywright, launchBrowser };
