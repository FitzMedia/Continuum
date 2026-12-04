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

const Gltf = load("gltf-export.js");

test("glTF: GLB export is spec-conformant and keeps one node per part", () => {
  const objects = [
    { id: "a", name: "Base", primitive: "box", position: [0, 10, 0], rotation: [0, 0, 0], dimensions: [40, 20, 30], color: [0.4, 0.6, 0.9, 1], material: { metalness: 0.2, roughness: 0.5 }, visible: true },
    { id: "b", name: "Post", primitive: "cylinder", position: [0, 30, 0], rotation: [0, 0.5, 0], dimensions: [10, 20, 10], color: [0.9, 0.5, 0.2, 0.5], visible: true },
    { id: "c", name: "Hidden", primitive: "box", position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [1, 1, 1], visible: false }
  ];
  const glb = Gltf.glbFromObjects(objects, { CSG, name: "Test" });
  const { json, binary, totalLength } = Gltf.parseGlb(glb);

  assert.equal(totalLength, glb.byteLength, "header length matches file length");
  assert.equal(glb.byteLength % 4, 0, "GLB is 4-byte aligned");
  assert.equal(json.asset.version, "2.0");
  assert.deepEqual(json.nodes.map(node => node.name), ["Base", "Post"], "hidden parts are skipped, names kept");
  assert.equal(json.buffers[0].byteLength, binary.byteLength);

  const sizes = { SCALAR: 1, VEC3: 3 };
  for (const view of json.bufferViews) {
    assert.equal(view.byteOffset % 4, 0, "buffer views are aligned");
    assert.ok(view.byteOffset + view.byteLength <= binary.byteLength, "buffer view inside buffer");
  }
  const read = accessor => {
    const view = json.bufferViews[accessor.bufferView];
    const Type = accessor.componentType === 5126 ? Float32Array : Uint32Array;
    assert.equal(view.byteLength, accessor.count * sizes[accessor.type] * 4, "accessor fills its view exactly");
    return new Type(binary.buffer.slice(binary.byteOffset + view.byteOffset, binary.byteOffset + view.byteOffset + view.byteLength));
  };
  for (const mesh of json.meshes) {
    const primitive = mesh.primitives[0];
    assert.equal(primitive.mode, 4, "triangles");
    assert.ok(primitive.material < json.materials.length);
    const position = json.accessors[primitive.attributes.POSITION];
    const values = read(position);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < values.length; i += 3) for (let a = 0; a < 3; a += 1) { min[a] = Math.min(min[a], values[i + a]); max[a] = Math.max(max[a], values[i + a]); }
    for (let a = 0; a < 3; a += 1) {
      assert.ok(Math.abs(position.min[a] - min[a]) < 1e-6 && Math.abs(position.max[a] - max[a]) < 1e-6, "POSITION min/max match the data");
    }
    const normals = read(json.accessors[primitive.attributes.NORMAL]);
    for (let i = 0; i < normals.length; i += 3) assert.ok(Math.abs(Math.hypot(normals[i], normals[i + 1], normals[i + 2]) - 1) < 1e-4, "normals are unit length");
    const indices = read(json.accessors[primitive.indices]);
    assert.equal(indices.length % 3, 0);
    for (const index of indices) assert.ok(index < position.count, "indices are in range");
  }
  // 40 x 20 x 30 mm box centered at y=10 mm → meters.
  const base = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
  assert.deepEqual(base.min.map(v => +v.toFixed(6)), [-0.02, 0, -0.015]);
  assert.deepEqual(base.max.map(v => +v.toFixed(6)), [0.02, 0.02, 0.015]);
  assert.equal(json.materials[1].alphaMode, "BLEND", "translucent parts blend");
  assert.equal(json.materials[0].pbrMetallicRoughness.metallicFactor, 0.2);
});

test("glTF: exporting nothing visible is a clear error", () => {
  assert.throws(() => Gltf.glbFromObjects([{ primitive: "box", visible: false }], { CSG }), /no visible geometry/);
});

test("CSG: clockwise sketch profiles extrude right-side out", () => {
  const SketchKernel = require(path.join(SYSTEM_DIR, "continuum", "sketch-kernel.js"));
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
  for (const loop of [square, [...square].reverse()]) {
    const entities = loop.map((p, i) => SketchKernel.normalizeEntity({ type: "line", p1: p, p2: loop[(i + 1) % 4] }));
    const geometry = CSG.entitySketchGeometry(null, { sketch: { entities }, operation: "new_body", depth: 5, normal: [0, 1, 0] });
    assert.ok(Math.abs(worldVolume(geometry) - 500) < 1e-6, `volume ${worldVolume(geometry)} for ${loop === square ? "CCW" : "CW"} loop`);
  }
});

test("CSG: multi-feature booleans finish quickly and export sealed", () => {
  const { applyPlan } = require(path.join(SYSTEM_DIR, "continuum", "sentra-operator.js"));
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "base", primitive: "plate", size: [120, 4, 80], at: [0, 2, 0] },
    { op: "extrude", id: "slot", profile: { kind: "slot", length: 30, width: 6 }, plane: "xz", at: [30, -1, 25], depth: 8, operation: "cut" },
    { op: "extrude", id: "ell", profile: { kind: "ellipse", width: 20, height: 10 }, plane: "xz", at: [-35, 4, -20], depth: 6 },
    { op: "add", id: "dome", primitive: "sphere", size: [30, 30, 30], at: [-35, 10, 20] }
  ] });
  const started = Date.now();
  const repaired = CSG.watertightTriangles(CSG.sceneGeometry(scene));
  assert.ok(Date.now() - started < 10000, "previously ran out of memory");
  assert.equal(repaired.integrity.watertight, true);
});
