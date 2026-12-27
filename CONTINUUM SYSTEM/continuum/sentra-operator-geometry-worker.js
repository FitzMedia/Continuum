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
  // The same measurements the owner sees in File › Check for printing.
  let print = null;
  try {
    const info = require("./everyday-tools.js").triangleBounds(triangles);
    print = { bed_contact_mm2: round(info.contact, 1), steep_overhang_mm2: round(info.overhang, 1), solid_pla_g: round(info.volume / 1000 * 1.24, 1), needs_supports: info.overhang >= 5 };
  } catch (_) { /* measurements are extra; the build itself still counts */ }
  parentPort.postMessage({
    ok: true,
    facts: {
      size_mm: [0, 1, 2].map(i => round(max[i] - min[i])),
      bounds_mm: { min: min.map(v => round(v)), max: max.map(v => round(v)) },
      volume_mm3: round(Math.abs(volume), 2),
      triangles: triangles.length,
      integrity: repaired.integrity,
      ...(print ? { print } : {}),
      build_ms: Date.now() - started
    }
  });
} catch (error) {
  parentPort.postMessage({ ok: false, error: String(error && error.message || error) });
}
