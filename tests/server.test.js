"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { SYSTEM_DIR, startServer, getJson } = require("./helpers");
const { PRODUCT_VERSION } = require(path.join(SYSTEM_DIR, "continuum", "release.js"));

const ASSET_PREFIX = "/api/sentra/continuum/assets/";

test("Continuum server", async t => {
  const server = await startServer();
  t.after(() => server.stop());

  await t.test("health reports local production at the current release", async () => {
    const { status, body } = await getJson(`${server.baseUrl}/healthz`);
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.runtime_mode, "local-production");
    assert.equal(body.version, PRODUCT_VERSION);
    assert.ok(["sealed", "live_readonly"].includes(body.sentra_core_bridge.mode));
  });

  let html = "";
  await t.test("canvas page renders and is labeled with the release", async () => {
    const response = await fetch(`${server.baseUrl}/continuum`);
    assert.equal(response.status, 200);
    html = await response.text();
    assert.match(html, /<title>Continuum/);
    assert.ok(html.includes(`v${PRODUCT_VERSION}`), "brand label should show the product version");
  });

  await t.test("every script the page loads is served", async () => {
    const sources = [...html.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]);
    assert.ok(sources.length >= 20, `expected the studio modules, found ${sources.length}`);
    for (const source of sources) {
      assert.ok(source.startsWith(ASSET_PREFIX), `unexpected script origin ${source}`);
      const response = await fetch(`${server.baseUrl}${source}`);
      assert.equal(response.status, 200, source);
      assert.match(response.headers.get("content-type") || "", /javascript/, source);
      await response.arrayBuffer();
    }
  });

  await t.test("asset route only serves allowlisted modules", async () => {
    for (const name of ["../server.js", "..%2Fserver.js", "constants.js", "release.js", "missing.js", "authority.js"]) {
      const response = await fetch(`${server.baseUrl}${ASSET_PREFIX}${name}`);
      await response.arrayBuffer();
      assert.equal(response.status, 404, name);
    }
  });

  await t.test("capability maps are valid JSON", async () => {
    for (const route of [
      "/api/sentra/continuum/professional-capabilities",
      "/api/sentra/continuum/professional-drawing-capabilities",
      "/api/sentra/continuum/professional-studio-menus",
      "/api/sentra/continuum/image-forge-capabilities",
      "/api/sentra/continuum/one/capabilities"
    ]) {
      const { status, body } = await getJson(`${server.baseUrl}${route}`);
      assert.equal(status, 200, route);
      assert.equal(typeof body, "object", route);
    }
  });

  await t.test("unknown routes return a JSON 404", async () => {
    const { status, body } = await getJson(`${server.baseUrl}/api/sentra/continuum/does-not-exist`);
    assert.equal(status, 404);
    assert.equal(body.ok, false);
  });
});

test("server refuses to bind beyond loopback", () => {
  const { createContinuumServer } = require(path.join(SYSTEM_DIR, "server.js"));
  assert.throws(() => createContinuumServer({ host: "0.0.0.0", port: 0, dataDir: fs.mkdtempSync(path.join(require("os").tmpdir(), "c-")) }), /restricted to this computer/);
});
