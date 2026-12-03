"use strict";
// Batch 10 — rigging kernel: FK, Orient Joint, IK, skinning and weight tools,
// blend shapes, clusters, constraints, driven keys, and Sentra's rig ops.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const DIR = path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum");
const R = require(path.join(DIR, "rig-kernel.js"));
const K = require(path.join(DIR, "animation-kernel.js"));
const CSG = require(path.join(DIR, "csg-engine.js"));
const Scene = require(path.join(DIR, "scene-tools.js"));
const { applyPlan } = require(path.join(DIR, "sentra-operator.js"));

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const nearV = (a, b, eps = 1e-6) => a.every((v, i) => near(v, b[i], eps));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const J = (id, p, parent, extra) => R.joint(id, id, p, parent, extra);
const arm = () => [J("sh", [0, 0, 0], null), J("el", [10, 0, 0], "sh"), J("wr", [20, 0, 0], "el")];
const rigObj = (id, kind, position, rig, extra = {}) => Object.assign({ id, name: id, primitive: "rig", position, rotation: [0, 0, 0], dimensions: [8, 8, 8], visible: true, rig: Object.assign({ kind }, rig) }, extra);

test("rotation math: Euler round trips, swing, aim", () => {
  for (let i = 0; i < 50; i += 1) {
    const e = [Math.random() * 160 - 80, Math.random() * 160 - 80, Math.random() * 340 - 170];
    assert.ok(nearV(R.toEuler(R.fromEuler(e)), e, 1e-7));
  }
  const s = R.swing([1, 0, 0], [0, 0, 1]);
  assert.ok(nearV(R.apply3(s, [1, 0, 0]), [0, 0, 1]));
  const a = R.aimMatrix([0, 3, 4], [0, 1, 0]);
  assert.ok(nearV(R.apply3(a, [1, 0, 0]), [0, 0.6, 0.8]));
  // Matches the CSG engine's object rotation.
  const e = [15, 40, -25];
  assert.ok(nearV(R.apply3(R.fromEuler(e), [0.2, 0.5, 0.9]), CSG.worldPoint([0.2, 0.5, 0.9], { position: [0, 0, 0], rotation: e, dimensions: [1, 1, 1] }), 1e-12));
});

test("FK: rotating a parent carries its children; Orient Joint keeps the rest pose", () => {
  const joints = arm(); joints[0].rotation = [0, 0, 90];
  const frames = R.poseFrames(joints, R.restFrames(arm()));
  assert.ok(nearV(frames.get("el").p, [0, 10, 0]));
  assert.ok(nearV(frames.get("wr").p, [0, 20, 0]));
  const bent = arm(); bent[2].position = [10, 10, 0];
  const orients = R.orientJoints(bent, bent.map(j => j.id));
  const oriented = bent.map(j => Object.assign({}, j, { rig: Object.assign({}, j.rig, { orient: orients.get(j.id) }) }));
  const rest = R.restFrames(oriented);
  assert.ok(nearV(R.apply3(rest.get("el").R, [1, 0, 0]), [0, 1, 0]), "elbow +X points at the wrist");
  const zero = R.poseFrames(oriented, rest);
  for (const j of oriented) assert.ok(nearV(zero.get(j.id).p, j.position), "rest pose unchanged");
  // Rotating the oriented elbow about its local Z swings the wrist in the XY plane.
  oriented[1].rotation = [0, 0, 90];
  assert.ok(nearV(R.poseFrames(oriented, rest).get("wr").p, [0, 0, 0], 1e-6));
});

test("IK: reaches the goal, keeps bone lengths, bends toward the pole, straightens when out of reach", () => {
  const scene = arm().concat([rigObj("h", "ik", [12, 8, 0], { start: "sh", end: "wr", pole: [10, 30, 0] })]);
  const { frames } = R.evaluateRig(scene, scene, K);
  assert.ok(dist(frames.get("wr").p, [12, 8, 0]) < 1e-4, "end effector on the goal");
  assert.ok(near(dist(frames.get("sh").p, frames.get("el").p), 10, 1e-6) && near(dist(frames.get("el").p, frames.get("wr").p), 10, 1e-6));
  assert.ok(frames.get("el").p[1] > 4, "elbow bends toward +Y pole");
  const flip = scene.map(o => o.id === "h" ? Object.assign({}, o, { rig: Object.assign({}, o.rig, { pole: [10, -30, 0] }) }) : o);
  const side = p => Math.sign(12 * p[1] - 8 * p[0]); // which side of the shoulder→goal line
  assert.equal(side(R.evaluateRig(flip, flip, K).frames.get("el").p), -side(frames.get("el").p), "pole on the other side flips the bend");
  const far = scene.map(o => o.id === "h" ? Object.assign({}, o, { position: [0, 50, 0] }) : o);
  const f = R.evaluateRig(far, far, K).frames;
  assert.ok(nearV(f.get("wr").p, [0, 20, 0], 1e-6), "chain points straight at an unreachable goal");
});

function skinnedTube() {
  // A frozen box mesh spanning the arm, subdivided along X so it can bend.
  const positions = [], indices = [], seg = 20;
  for (let i = 0; i <= seg; i += 1) for (const [y, z] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) positions.push(i / seg - 0.5, y, z);
  for (let i = 0; i < seg; i += 1) for (let k = 0; k < 4; k += 1) { const a = i * 4 + k, b = i * 4 + (k + 1) % 4, c = a + 4, d = b + 4; indices.push(a, b, d, a, d, c); }
  return { id: "m", name: "Arm", primitive: "mesh", position: [10, 0, 0], rotation: [0, 0, 0], dimensions: [20, 2, 2], visible: true, operation: "add", mesh: { positions, normals: positions.map(() => 0), indices } };
}

test("skin: automatic weights, bind pose is exact, joints deform, weight tools", () => {
  const joints = arm(), mesh = skinnedTube();
  mesh.skin = R.bindSkin(mesh, joints, joints.map(j => j.id));
  for (const row of mesh.skin.weights) { assert.ok(row.length <= 8); assert.ok(near(row.filter((_, k) => k % 2).reduce((s, w) => s + w, 0), 1, 1e-5)); }
  const still = R.evaluateRig([...joints, mesh], [...joints, mesh], K).scene.find(o => o.id === "m");
  assert.ok(still.mesh.positions.every((v, i) => near(v, mesh.mesh.positions[i], 1e-9)), "bind pose reproduces the mesh");
  const posed = arm(); posed[1].rotation = [0, 0, 90];
  const bent = R.evaluateRig([...joints, mesh], [...posed, mesh], K).scene.find(o => o.id === "m");
  const tip = R.toWorld(bent, bent.mesh.positions.slice(-3));
  assert.ok(tip[1] > 8 && tip[0] < 12, `the far end follows the elbow (${tip.map(v => v.toFixed(1))})`);
  const root = R.toWorld(bent, bent.mesh.positions.slice(0, 3));
  assert.ok(nearV(root, R.toWorld(mesh, mesh.mesh.positions.slice(0, 3)), 0.05), "the shoulder end stays put");
  // Prune, setWeight, mirror, copy.
  const copy = JSON.parse(JSON.stringify(mesh.skin));
  const pruned = R.pruneWeights(copy, 0.2);
  assert.ok(pruned > 0 && copy.weights.every(r => r.filter((_, k) => k % 2).every(w => w >= 0.2 - 1e-9)));
  const row = R.setWeight([0, 0.5, 1, 0.5], 0, 0.8);
  assert.ok(near(R.weightOf(row, 0), 0.8) && near(R.weightOf(row, 1), 0.2));
  const twin = Object.assign(JSON.parse(JSON.stringify(mesh)), { id: "t" });
  delete twin.skin;
  const copied = R.copyWeights(mesh, twin);
  assert.deepEqual(copied.weights, mesh.skin.weights);
});

test("mirror skin weights swaps left and right influences", () => {
  const joints = [J("c", [0, 0, 0], null), J("L", [10, 0, 0], "c"), J("R", [-10, 0, 0], "c")];
  const mesh = skinnedTube(); mesh.position = [0, 0, 0];
  mesh.skin = R.bindSkin(mesh, joints, ["c", "L", "R"]);
  const vi = mesh.skin.weights.findIndex((_, i) => mesh.mesh.positions[i * 3] > 0.4);
  const mirror = mesh.skin.weights.findIndex((_, i) => near(mesh.mesh.positions[i * 3], -mesh.mesh.positions[vi * 3]) && near(mesh.mesh.positions[i * 3 + 1], mesh.mesh.positions[vi * 3 + 1]) && near(mesh.mesh.positions[i * 3 + 2], mesh.mesh.positions[vi * 3 + 2]));
  mesh.skin.weights[mirror] = [0, 1]; // spoil the -X side
  const changed = R.mirrorWeights(mesh, joints, R.restFrames(joints), "+x-to-x");
  assert.ok(changed > 0);
  const Li = mesh.skin.joints.indexOf("L"), Ri = mesh.skin.joints.indexOf("R");
  assert.ok(near(R.weightOf(mesh.skin.weights[mirror], Ri), R.weightOf(mesh.skin.weights[vi], Li), 1e-6));
});

test("blend shapes and clusters deform in order", () => {
  const mesh = skinnedTube(), n = mesh.mesh.positions.length;
  mesh.blendShape = { targets: [{ name: "bulge", deltas: Array.from({ length: n }, (_, i) => i % 3 === 1 ? 0.5 : 0) }], weights: { bulge: 0.5 } };
  let out = R.evaluateRig([mesh], [mesh], K).scene[0];
  assert.ok(out.mesh.positions.every((v, i) => near(v, mesh.mesh.positions[i] + (i % 3 === 1 ? 0.25 : 0), 1e-9)));
  assert.ok(K.channelsFor(mesh).includes("bs:bulge"));
  const weights = {}; for (let i = 0; i < n / 3; i += 1) weights[i] = mesh.mesh.positions[i * 3] > 0 ? 1 : 0;
  const cl = rigObj("cl", "cluster", [15, 5, 0], { mesh: "m", weights, rest: { position: [15, 0, 0], rotation: [0, 0, 0], dimensions: [8, 8, 8] } });
  mesh.blendShape.weights.bulge = 0;
  out = R.evaluateRig([mesh, cl], [mesh, cl], K).scene.find(o => o.id === "m");
  for (let i = 0; i < n / 3; i += 1) { const w0 = R.toWorld(mesh, mesh.mesh.positions.slice(i * 3, i * 3 + 3)), w1 = R.toWorld(out, out.mesh.positions.slice(i * 3, i * 3 + 3)); assert.ok(near(w1[1] - w0[1], weights[i] ? 5 : 0, 1e-9)); }
});

test("constraints: point averages, parent keeps its offset, aim, orient, scale; driven keys", () => {
  const a = { id: "a", position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [10, 10, 10] }, b = { id: "b", position: [10, 20, 0], rotation: [0, 0, 0], dimensions: [10, 10, 10] };
  const d = { id: "d", primitive: "box", position: [3, 3, 3], rotation: [0, 0, 0], dimensions: [4, 4, 4], constraints: [{ type: "point", targets: [{ id: "a", weight: 1 }, { id: "b", weight: 1 }], offset: {} }] };
  assert.deepEqual(R.evaluateRig([a, b, d], [a, b, d], K).scene[2].position, [5, 10, 0]);
  const p = { id: "p", primitive: "box", position: [5, 0, 0], rotation: [0, 0, 0], dimensions: [2, 2, 2] };
  p.constraints = [{ type: "parent", targets: [{ id: "a", weight: 1 }], offset: R.constraintOffset("parent", p, [a]) }];
  const a2 = Object.assign({}, a, { rotation: [0, 90, 0] });
  const moved = R.evaluateRig([a, p], [a2, p], K).scene[1];
  assert.ok(nearV(moved.position, [0, 0, -5], 1e-9) && nearV(moved.rotation, [0, 90, 0], 1e-9), "child orbits with its parent");
  const aim = { id: "m", primitive: "box", position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [2, 2, 2], constraints: [{ type: "aim", targets: [{ id: "b", weight: 1 }], aim: [1, 0, 0], up: [0, 1, 0] }] };
  const aimed = R.evaluateRig([b, aim], [b, aim], K).scene[1];
  const dir = R.apply3(R.fromEuler(aimed.rotation), [1, 0, 0]), want = [10, 20, 0].map(v => v / Math.hypot(10, 20));
  assert.ok(nearV(dir, want, 1e-9));
  const o = { id: "o", primitive: "box", position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [2, 3, 4], constraints: [{ type: "orient", targets: [{ id: "x", weight: 1 }], offset: {} }, { type: "scale", targets: [{ id: "x", weight: 1 }], offset: { s: [0.5, 0.5, 0.5] } }] };
  const x = { id: "x", position: [0, 0, 0], rotation: [10, 20, 30], dimensions: [8, 8, 8] };
  const oriented = R.evaluateRig([x, o], [x, o], K).scene[1];
  assert.ok(nearV(oriented.rotation, [10, 20, 30], 1e-9) && nearV(oriented.dimensions, [4, 4, 4]));
  // Set Driven Key: driver tx 0→10 drives ry 0→90.
  const driver = { id: "dr", primitive: "box", position: [5, 0, 0], rotation: [0, 0, 0], dimensions: [1, 1, 1] };
  const driven = { id: "dn", primitive: "box", position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [1, 1, 1], drivenKeys: [{ driver: { id: "dr", ch: "tx" }, ch: "ry", keys: [{ t: 0, v: 0, it: "linear", ot: "linear" }, { t: 10, v: 90, it: "linear", ot: "linear" }] }] };
  assert.ok(near(R.evaluateRig([driver, driven], [driver, driven], K).scene[1].rotation[1], 45));
});

test("Sentra builds a humanoid rig and constraints", () => {
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "body", primitive: "cylinder", size: [40, 160, 30], at: [0, 80, 0] },
    { op: "skeleton", id: "bot", fit: "body" },
    { op: "camera", id: "hero", at: [200, 120, 200], target_point: [0, 80, 0] },
    { op: "constrain", type: "aim", target: "hero", targets: ["bot-Head"] }
  ] });
  const joints = scene.filter(o => o.rig?.kind === "joint"), iks = scene.filter(o => o.rig?.kind === "ik");
  assert.equal(joints.length, 24);
  assert.equal(iks.length, 4);
  const hips = joints.find(j => j.name === "Hips");
  assert.ok(hips.position[1] > 60 && hips.position[1] < 110, "hips sit mid-body");
  assert.equal(scene.find(o => o.id === "hero").constraints[0].type, "aim");
  const { frames } = R.evaluateRig(scene, scene, K);
  for (const h of iks) assert.ok(dist(frames.get(h.rig.end).p, h.position) < 1e-3, `${h.name} rests on its goal`);
  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "b", primitive: "plate", size: [10, 2, 10] }, { op: "constrain", type: "glue", target: "b", targets: ["b"] }] }), /type must/);
});
