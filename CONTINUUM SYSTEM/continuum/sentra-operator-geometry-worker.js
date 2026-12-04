"use strict";

// Runs the CSG build for an operator plan off the main thread so a heavy
// part can be stopped without freezing Continuum.
const { parentPort, workerData } = require("worker_threads");
const CSG = require("./csg-engine");

function round(value, places = 3) {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

try {
  const started = Date.now();
  const geometry = CSG.sceneGeometry(workerData.scene);
  const repaired = CSG.watertightTriangles(geometry);
  const triangles = repaired.triangles;
  let volume = 0;
  for (const [a, b, c] of triangles) {
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1])
             - a[1] * (b[0] * c[2] - b[2] * c[0])
             + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  const { min, max } = geometry.world_bounds;
  parentPort.postMessage({
    ok: true,
    facts: {
      size_mm: [0, 1, 2].map(i => round(max[i] - min[i])),
      bounds_mm: { min: min.map(v => round(v)), max: max.map(v => round(v)) },
      volume_mm3: round(Math.abs(volume), 2),
      triangles: triangles.length,
      integrity: repaired.integrity,
      build_ms: Date.now() - started
    }
  });
} catch (error) {
  parentPort.postMessage({ ok: false, error: String(error && error.message || error) });
}
