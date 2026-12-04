"use strict";
// Render worker: holds one compiled scene and renders bands of rows on request.
// Served from the assets route with a policy that allows same-origin scripts only.
importScripts("/api/sentra/continuum/assets/render-nodes.js", "/api/sentra/continuum/assets/render-kernel.js");
const K = self.ContinuumRenderKernel;
let scene = null;
let sceneVersion = -1;

self.onmessage = event => {
  const msg = event.data || {};
  try {
    if (msg.type === "scene") {
      scene = msg.scene;
      sceneVersion = msg.version;
      self.postMessage({ type: "ready", version: sceneVersion });
      return;
    }
    if (msg.type === "render") {
      if (!scene || msg.version !== sceneVersion) return self.postMessage({ type: "stale", job: msg.job });
      const rows = msg.y1 - msg.y0;
      const band = K.createFrame(msg.settings.width, msg.settings.height, msg.settings.aovs, msg.y0, rows);
      const started = performance.now();
      K.renderRows(scene, msg.settings, band, msg.y0, msg.y1, msg.sampleStart, msg.passes);
      const buffers = [band.samples.buffer, band.beauty.buffer];
      for (const key of ["albedo", "normal", "depth", "objectId"]) if (band[key]) buffers.push(band[key].buffer);
      self.postMessage({ type: "band", job: msg.job, version: msg.version, band, ms: performance.now() - started }, buffers);
    }
  } catch (error) {
    self.postMessage({ type: "error", job: msg.job, message: String(error && error.message || error) });
  }
};
