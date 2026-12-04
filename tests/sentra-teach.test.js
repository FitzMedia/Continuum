"use strict";
// Sentra's knowledge of the owner's tools: every guide points at working
// menu commands, and the new ops (freeze, combine, bind) build correctly.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const DIR = path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum");
const { GUIDES } = require(path.join(DIR, "sentra-guides.js"));
const { applyPlan } = require(path.join(DIR, "sentra-operator.js"));
const R = require(path.join(DIR, "rig-kernel.js"));
const K = require(path.join(DIR, "animation-kernel.js"));
const { readEmbeddedProfiles, listCommands } = require("../scripts/menu-profiles");

function implementedPaths(profileId) {
  const out = new Set();
  for (const { profile, path: p, item } of listCommands(readEmbeddedProfiles())) {
    if (profile !== profileId || item.status !== "implemented") continue;
    out.add(p);
    // Persistent menus are listed with every menu set; also accept the path without the set prefix.
    out.add(p.replace(/^(Modeling|Rigging|Animation|FX|Rendering) › (File|Edit|Create|Select|Modify|Display|Windows) › /, "$2 › "));
  }
  return out;
}

test("every owner guide names working menu commands", () => {
  const main = implementedPaths("main-3d"), sketch = implementedPaths("sketch");
  const missing = [];
  for (const guide of GUIDES) {
    assert.ok(guide.title && guide.steps.length >= 2, guide.id);
    for (const p of guide.menu) if (!main.has(p)) missing.push(`${guide.id}: ${p}`);
    for (const p of guide.menu_paths_in_studio?.sketch || []) if (!sketch.has(p)) missing.push(`${guide.id}: sketch ${p}`);
  }
  assert.deepEqual(missing, []);
  assert.ok(GUIDES.some(g => g.id === "custom-shape"), "the custom-shape (pen tool) workflow is taught");
});

test("Sentra freezes, combines, and binds", () => {
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "body", primitive: "cylinder", size: [40, 160, 30], at: [0, 80, 0] },
    { op: "skeleton", id: "bot", fit: "body" },
    { op: "bind", target: "body", skeleton: "bot-LeftHand" },
    { op: "add", id: "a", primitive: "plate", size: [20, 4, 20], at: [100, 2, 0], rotate: [0, 30, 0] },
    { op: "freeze", target: "a" },
    { op: "add", id: "b", primitive: "sphere", size: [10, 10, 10], at: [100, 10, 0] },
    { op: "combine", id: "ab", targets: ["a", "b"] }
  ] });
  const body = scene.find(o => o.id === "body");
  assert.equal(body.primitive, "mesh");
  assert.equal(body.skin.joints.length, 24, "binding any joint binds the whole skeleton");
  assert.ok(!scene.some(o => o.id === "a" || o.id === "b"), "combine consumes its targets");
  const ab = scene.find(o => o.id === "ab");
  assert.deepEqual(ab.rotation, [0, 0, 0]);
  assert.deepEqual(ab.source_ids, ["a", "b"]);
  // Posing an IK handle deforms the bound body.
  const posed = scene.map(o => o.id === "bot-LeftLeg-ik" ? Object.assign({}, o, { position: [o.position[0], o.position[1] + 30, o.position[2] + 20] }) : o);
  const before = R.evaluateRig(scene, scene, K).scene.find(o => o.id === "body").mesh.positions;
  const after = R.evaluateRig(scene, posed, K).scene.find(o => o.id === "body").mesh.positions;
  assert.ok(after.some((v, i) => Math.abs(v - before[i]) > 1e-3));
  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "b", primitive: "plate", size: [10, 2, 10] }, { op: "bind", target: "b", skeleton: "b" }] }), /joint id/);
  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "b", primitive: "plate", size: [10, 2, 10] }, { op: "combine", targets: ["b"] }] }), /at least two/);
});

test("scene documents merge into a project: ids that clash are renamed along with every reference", () => {
  const T = require(path.join(DIR, "scene-tools.js"));
  const current = [{ id: "cam", primitive: "rig", position: [0, 0, 0], rig: { kind: "camera" } }, { id: "box", primitive: "box", position: [0, 0, 0] }];
  const doc = { format: "continuum.scene.v1", title: "Drop test", scene: [
    { id: "box", name: "Crate", primitive: "box", position: [0, 100, 0], rotation: [0, 0, 0], dimensions: [40, 40, 40], fx: { rigid: { type: "active" } } },
    { id: "cam", name: "Hero", primitive: "rig", position: [200, 100, 200], rig: { kind: "camera", target: [0, 0, 0] } },
    { id: "ps", name: "Dust", primitive: "rig", position: [0, 0, 0], rig: { kind: "particles", look: { instance: "box" }, emitter: { surface: "box" } } },
    { id: "continuum-scene-settings", primitive: "rig", rig: { kind: "scene-settings", animation: { start: 1, end: 96, fps: 24, shots: [{ id: "s1", cameraId: "cam", start: 1, end: 48 }] } } }
  ] };
  const m = T.mergeSceneDocument(current, doc);
  assert.deepEqual(m.objects.map(o => o.id), ["box-2", "cam-2", "ps"]);
  assert.deepEqual(m.renamed, { box: "box-2", cam: "cam-2" });
  const ps = m.objects.find(o => o.id === "ps");
  assert.equal(ps.rig.look.instance, "box-2"); assert.equal(ps.rig.emitter.surface, "box-2");
  assert.equal(m.settings.shots[0].cameraId, "cam-2");
  assert.equal(m.settings.end, 96); assert.equal(m.title, "Drop test");
  assert.throws(() => T.mergeSceneDocument([], { scene: [{ id: "x", primitive: "teapot" }] }), /unknown shape/);
  assert.throws(() => T.mergeSceneDocument([], { nope: 1 }), /not a Continuum scene/);
  assert.throws(() => T.mergeSceneDocument([], [{ id: "x", primitive: "box", position: [0, "a", 0] }]), /invalid position/);
});
