"use strict";
// Round Edges / Chamfer Edges: exact rounding on primitives, the rolling-ball
// rounding engine for any solid, the scene command and Sentra's ops.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const DIR = path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum");
const CSG = require(path.join(DIR, "csg-engine.js"));
const Fillet = require(path.join(DIR, "fillet-engine.js"));
const Scene = require(path.join(DIR, "scene-tools.js"));
const { applyPlan } = require(path.join(DIR, "sentra-operator.js"));
const { GUIDES } = require(path.join(DIR, "sentra-guides.js"));

function volume(P, I) {
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    v += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
  }
  return v;
}
// Every directed edge used once and matched by its reverse: closed and consistently wound.
function openEdges(I) {
  const m = new Map();
  for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) { const k = I[t + e] + "," + I[t + (e + 1) % 3]; m.set(k, (m.get(k) || 0) + 1); }
  let bad = 0;
  for (const [k, n] of m) { const [a, b] = k.split(","); if (n !== 1 || m.get(b + "," + a) !== 1) bad++; }
  return bad;
}
function boxMesh(h) {
  const P = [], I = [];
  for (let i = 0; i < 8; i++) P.push(i & 1 ? h[0] : -h[0], i & 2 ? h[1] : -h[1], i & 4 ? h[2] : -h[2]);
  for (const q of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) I.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  return { positions: P, indices: I };
}
const roundedBoxSdf = (p, h, r) => { const q = p.map((v, k) => Math.abs(v) - (h[k] - r)); return Math.hypot(...q.map(v => Math.max(v, 0))) + Math.min(Math.max(...q), 0) - r; };
const worldOf = geometry => { const w = []; for (let i = 0; i < geometry.mesh.positions.length; i++) w.push(geometry.mesh.positions[i] * geometry.dimensions[i % 3] + geometry.position[i % 3]); return { positions: w, indices: geometry.mesh.indices }; };
const obj = (id, primitive, dimensions, extra = {}) => Object.assign({ id, name: id, primitive, position: [0, 0, 0], rotation: [0, 0, 0], dimensions, visible: true, operation: "add" }, extra);

test("exact rounded and chamfered primitives have the right volume and are sealed", () => {
  const r = 4, d = [40, 30, 20];
  const rounded = CSG.edgedPrimitiveMesh("box", d, { kind: "round", size: r, segments: 12 });
  // Minkowski sum of a box with a ball: inner box + faces + quarter cylinders + sphere.
  const a = d.map(v => v - 2 * r);
  const exact = a[0] * a[1] * a[2] + 2 * r * (a[0] * a[1] + a[1] * a[2] + a[0] * a[2]) + Math.PI * r * r * (a[0] + a[1] + a[2]) + 4 / 3 * Math.PI * r ** 3;
  assert.ok(Math.abs(volume(rounded.positions, rounded.indices) - exact) / exact < 0.002);
  const chamfered = CSG.edgedPrimitiveMesh("box", d, { kind: "chamfer", size: r });
  const exactChamfer = a[0] * a[1] * a[2] + 2 * r * (a[0] * a[1] + a[1] * a[2] + a[0] * a[2]) + 2 * r * r * (a[0] + a[1] + a[2]) + 4 / 3 * r ** 3;
  assert.ok(Math.abs(volume(chamfered.positions, chamfered.indices) - exactChamfer) < 1);
  for (const primitive of ["box", "plate", "cylinder", "tube", "cone"]) {
    const mesh = CSG.edgedPrimitiveMesh(primitive, [30, 24, 30], { kind: "round", size: 3, segments: 6 });
    const solid = CSG.solidFromObject(obj("p", primitive, [30, 24, 30], { edge: { kind: "round", size: 3 } }));
    assert.ok(solid.polygons.length > 20, primitive);
    assert.ok(volume(mesh.positions, mesh.indices) > 0, primitive);
  }
  // Oversized edges are capped so faces never turn inside out.
  assert.ok(CSG.maxEdgeSize("box", [10, 4, 10]) < 2);
});

test("the rounding engine reproduces an exactly rounded box to a fraction of a millimetre", () => {
  const h = [20, 15, 10], r = 4;
  const out = Fillet.roundMesh(boxMesh(h), { radius: r, quality: "standard" });
  assert.equal(openEdges(out.indices), 0);
  let worst = 0;
  for (let i = 0; i < out.positions.length; i += 3) worst = Math.max(worst, Math.abs(roundedBoxSdf(out.positions.slice(i, i + 3), h, r)));
  assert.ok(worst < 0.25, `max deviation ${worst} mm`);
  const a = h.map(v => 2 * v - 2 * r);
  const exact = a[0] * a[1] * a[2] + 2 * r * (a[0] * a[1] + a[1] * a[2] + a[0] * a[2]) + Math.PI * r * r * (a[0] + a[1] + a[2]) + 4 / 3 * Math.PI * r ** 3;
  assert.ok(Math.abs(volume(out.positions, out.indices) - exact) / exact < 0.01);
});

test("inside corners get a true fillet and untouched faces stay where they were", () => {
  const L = worldOf(CSG.sceneGeometry([obj("a", "box", [40, 10, 20]), obj("b", "box", [10, 40, 20], { position: [-15, 15, 0] })]));
  const r = 3, out = Fillet.roundMesh(L, { radius: r, mode: "inner" });
  assert.equal(openEdges(out.indices), 0);
  // The concave edge runs along Z at x = -10, y = 5; the fillet is a circle centred r away from both faces.
  const onFillet = [];
  for (let i = 0; i < out.positions.length; i += 3) {
    const [x, y, z] = out.positions.slice(i, i + 3);
    if (Math.abs(z) < 8 && x > -9.9 && y > 5.1 && x < -10 + r && y < 5 + r) onFillet.push(Math.hypot(x - (-10 + r), y - (5 + r)));
  }
  assert.ok(onFillet.length > 5);
  for (const d of onFillet) assert.ok(Math.abs(d - r) < 0.2, `fillet radius ${d}`);
  assert.ok(volume(out.positions, out.indices) > 14000, "a fillet adds material");
  const outer = Fillet.roundMesh(L, { radius: r, mode: "outer" });
  assert.ok(volume(outer.positions, outer.indices) < 14000 - 500, "rounding outside edges removes material");
  assert.throws(() => Fillet.roundMesh(L, { radius: 0 }), /more than 0/);
});

test("Round Edges on a boolean result (plate with a hole) is sealed and keeps the hole", () => {
  const plate = worldOf(CSG.sceneGeometry([obj("p", "box", [60, 8, 40]), obj("h", "cylinder", [16, 20, 16], { operation: "subtract" })]));
  const out = Fillet.roundMesh(plate, { radius: 1.5, mode: "both", quality: "draft" });
  assert.equal(openEdges(out.indices), 0);
  // Nothing remains at the hole's axis.
  for (let i = 0; i < out.positions.length; i += 3) assert.ok(Math.hypot(out.positions[i], out.positions[i + 2]) > 7.5);
});

test("roundObject: exact on primitives, rebuilt on meshes, chamfer limited to primitives", () => {
  const box = obj("b", "box", [40, 20, 30], { position: [5, 10, 0] });
  const exact = Scene.roundObject(box, { kind: "round", size: 3 }, CSG, Fillet);
  assert.equal(exact.exact, true);
  assert.deepEqual(exact.object.edge, { kind: "round", size: 3, segments: 8 });
  assert.equal(Scene.roundObject(exact.object, { size: 0 }, CSG, Fillet).object.edge, undefined);
  const capped = Scene.roundObject(box, { kind: "chamfer", size: 50 }, CSG, Fillet);
  assert.ok(capped.clamped && capped.object.edge.size < 10);
  assert.throws(() => Scene.roundObject(box, { size: 2, edges: "inner" }, CSG, Fillet), /no inside corners/);
  const sphere = obj("s", "sphere", [20, 20, 20]);
  assert.throws(() => Scene.roundObject(sphere, { kind: "chamfer", size: 2 }, CSG, Fillet), /Chamfer works on/);
  const frozen = Scene.freezeTransforms(box, CSG);
  const rebuilt = Scene.roundObject(frozen, { kind: "round", size: 2, quality: "draft" }, CSG, Fillet);
  assert.equal(rebuilt.exact, false);
  assert.equal(rebuilt.object.primitive, "mesh");
  assert.equal(rebuilt.object.feature.type, "round_edges");
  // Same place and size as before (rounding never grows the outside).
  rebuilt.object.position.forEach((v, k) => assert.ok(Math.abs(v - box.position[k]) < 0.3));
  rebuilt.object.dimensions.forEach((v, k) => assert.ok(Math.abs(v - box.dimensions[k]) < 0.3));
  assert.throws(() => Scene.roundObject(Scene.lightRig("point", "l", "L"), { size: 2 }, CSG, Fillet), /no edges/);
});

test("Sentra can add rounded primitives and round any solid", () => {
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "case", primitive: "plate", size: [80, 30, 50], at: [0, 15, 0], round: 4 },
    { op: "add", id: "puck", primitive: "cylinder", size: [30, 10, 30], at: [80, 5, 0], chamfer: 1 },
    { op: "add", id: "base", primitive: "plate", size: [40, 6, 30], at: [0, 3, 80] },
    { op: "add", id: "boss", primitive: "cylinder", size: [12, 20, 12], at: [0, 10, 80] },
    { op: "boolean", mode: "union", targets: ["base", "boss"], id: "bracket" },
    { op: "round", target: "bracket", radius: 2, edges: "inner", quality: "draft" }
  ] });
  const byId = id => scene.find(o => o.id === id);
  assert.deepEqual(byId("case").edge, { kind: "round", size: 4, segments: 8 });
  assert.equal(byId("puck").edge.kind, "chamfer");
  assert.equal(byId("bracket").feature.type, "round_edges");
  assert.equal(byId("bracket").feature.edges, "inner");
  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "s", primitive: "sphere", size: [10, 10, 10], round: 2 }] }), /round and chamfer on add/);
  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "b", primitive: "plate", size: [10, 2, 10] }, { op: "round", target: "b", radius: 2, edges: "sideways" }] }), /edges must be/);
  assert.ok(GUIDES.some(g => g.id === "round-edges"));
});
