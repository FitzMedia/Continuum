"use strict";
// Unit tests for the deterministic geometry engines. These run in plain Node:
// each engine is a browser module that also exports itself via module.exports.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { SYSTEM_DIR } = require("./helpers");

const load = name => require(path.join(SYSTEM_DIR, "continuum", name));
const CSG = load("csg-engine.js");
const Studio3D = load("studio3d-tools.js");
const GeometryCore = load("geometry-core.js");
const AdaptiveMount = load("adaptive-mount-engine.js");
load("sketch-kernel.js");
const SketchKernel = globalThis.ContinuumSketchKernel;

const box = (position, dimensions) => ({ primitive: "box", position, rotation: [0, 0, 0], dimensions, visible: true });

// Combined solids are stored as a unit-normalized mesh plus world dimensions,
// so the world volume is the mesh volume scaled by each axis.
const worldVolume = geometry => meshVolume(geometry.mesh) * geometry.dimensions[0] * geometry.dimensions[1] * geometry.dimensions[2];

// Signed volume of a closed triangle mesh (divergence theorem).
function meshVolume(mesh) {
  const p = mesh.positions, idx = mesh.indices;
  let volume = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
    volume += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
      - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
      + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return Math.abs(volume / 6);
}

test("CSG: overlapping box union and difference have exact volumes", () => {
  const a = box([0, 0, 0], [2, 2, 2]);
  const b = box([1, 0, 0], [2, 2, 2]);
  const union = CSG.combineObjects([a, b], "union");
  const cut = CSG.combineObjects([a, b], "subtract");
  const meet = CSG.combineObjects([a, b], "intersect");
  assert.ok(Math.abs(worldVolume(union) - 12) < 1e-6, `union volume ${worldVolume(union)}`);
  assert.ok(Math.abs(worldVolume(cut) - 4) < 1e-6, `difference volume ${worldVolume(cut)}`);
  assert.ok(Math.abs(worldVolume(meet) - 4) < 1e-6, `intersection volume ${worldVolume(meet)}`);
  assert.equal(Studio3D.topologyStats(union.mesh).closed, true, "union is watertight");
});

test("CSG: boolean results are watertight (no T-junction open edges)", () => {
  const cylinder = (position, dimensions) => ({ primitive: "cylinder", position, rotation: [0, 0, 0], dimensions, visible: true });
  const sphere = (position, dimensions) => ({ primitive: "sphere", position, rotation: [0, 0, 0], dimensions, visible: true });
  const cases = [
    ["union", [box([0, 0, 0], [2, 2, 2]), box([1, 0.5, 0.5], [2, 2, 2])]],
    ["subtract", [box([0, 0, 0], [2, 2, 2]), box([1, 0.5, 0.5], [2, 2, 2])]],
    ["subtract", [box([0, 0, 0], [4, 2, 4]), cylinder([0, 0, 0], [1, 4, 1])]],
    ["union", [cylinder([0, 0, 0], [2, 3, 2]), sphere([0, 1.5, 0], [2.2, 2.2, 2.2])]]
  ];
  for (const [mode, objects] of cases) {
    const stats = Studio3D.topologyStats(CSG.combineObjects(objects, mode).mesh);
    assert.equal(stats.boundary_edges, 0, `${mode} ${objects.map(o => o.primitive).join("+")} open edges`);
    assert.equal(stats.nonmanifold_edges, 0, `${mode} ${objects.map(o => o.primitive).join("+")} non-manifold edges`);
  }
});

test("CSG: unknown operations are rejected rather than silently unioned", () => {
  assert.throws(() => CSG.combineObjects([box([0, 0, 0], [1, 1, 1]), box([0.5, 0, 0], [1, 1, 1])], "cut"), /Unknown solid operation/);
});

test("CSG: binary STL export round-trips through import", () => {
  const geometry = CSG.combineObjects([box([0, 0, 0], [10, 4, 6]), box([5, 0, 0], [4, 4, 4])], "union");
  const stl = CSG.binaryStlFromGeometry(geometry, "round-trip");
  const bytes = stl instanceof ArrayBuffer ? stl : stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength);
  const imported = CSG.importModel("part.stl", bytes, { unit: "mm" });
  const mesh = imported.mesh || imported.objects?.[0]?.mesh || imported.geometry?.mesh || imported;
  const sourceTriangles = (geometry.mesh || geometry).indices.length / 3;
  const triangleCount = mesh.indices ? mesh.indices.length / 3 : (imported.triangles || []).length;
  assert.ok(triangleCount >= sourceTriangles, `imported ${triangleCount} of ${sourceTriangles} triangles`);
});

test("Studio3D: subdivision keeps a closed mesh closed", () => {
  const geometry = CSG.combineObjects([box([0, 0, 0], [2, 2, 2]), box([3, 0, 0], [1, 1, 1])], "union");
  const subdivided = Studio3D.subdivide(geometry.mesh || geometry, 1);
  const stats = Studio3D.topologyStats(subdivided.mesh || subdivided);
  assert.equal(stats.nonmanifold_edges, 0);
  assert.equal(stats.boundary_edges, 0);
});

test("GeometryCore exposes the professional modeling operations", () => {
  for (const op of ["extrudeFaces", "insetFaces", "bevelFaces", "bridgeBoundaryLoops", "multiCut", "sampleNurbsCurve", "topology"]) {
    assert.equal(typeof GeometryCore[op], "function", op);
  }
});

test("SketchKernel: a counter-clockwise square has positive area", () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.equal(SketchKernel.signedArea(square), 100);
  assert.equal(SketchKernel.signedArea([...square].reverse()), -100);
  assert.equal(SketchKernel.pointInPolygon([5, 5], square), true);
  assert.equal(SketchKernel.pointInPolygon([15, 5], square), false);
});

test("Adaptive Mount: every default branch produces watertight, approvable geometry", () => {
  for (const branch of AdaptiveMount.defaultBranches({})) {
    const { triangles } = AdaptiveMount.generateGeometry(branch);
    const metrics = AdaptiveMount.meshMetrics(triangles);
    assert.ok(metrics.triangle_count > 0, branch.branch_id);
    assert.equal(metrics.boundary_edge_proxy_count, 0, `${branch.branch_id} has open edges`);
    assert.equal(metrics.non_manifold_edge_proxy_count, 0, `${branch.branch_id} is non-manifold`);
    assert.equal(metrics.degenerate_triangle_count, 0, `${branch.branch_id} has degenerate triangles`);
    assert.ok(metrics.volume_mm3 > 0, `${branch.branch_id} volume`);
  }
});
