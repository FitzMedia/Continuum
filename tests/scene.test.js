"use strict";
// Batch 8 — 3D scene tools: rigs (cameras/lights), text outlines, Freeze
// Transforms, Center Pivot, Combine, Select Similar, docs, glTF rigs.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const DIR = path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum");
const CSG = require(path.join(DIR, "csg-engine.js"));
const Text = require(path.join(DIR, "text-geometry.js"));
const Scene = require(path.join(DIR, "scene-tools.js"));
const Gltf = require(path.join(DIR, "gltf-export.js"));
const { applyPlan } = require(path.join(DIR, "sentra-operator.js"));
const { readEmbeddedProfiles } = require("../scripts/menu-profiles");

const box = (id, extra = {}) => Object.assign({ id, name: id, primitive: "box", position: [0, 10, 0], rotation: [0, 0, 0], dimensions: [20, 20, 20], visible: true, operation: "add" }, extra);
const camera = Scene.cameraFromView({ eye: [100, 80, 100], target: [0, 10, 0], fov: Math.PI / 4 }, "cam", "Camera 1");
const light = Scene.lightRig("spot", "lamp", "Spot", [0, 100, 0], [0, 0, 0]);

function worldVertices(object) {
  const w = Scene.worldMeshOf(object, CSG), out = [];
  for (let i = 0; i < w.positions.length; i += 3) out.push(w.positions.slice(i, i + 3).map(v => Math.round(v * 1000) / 1000).join(","));
  return out.sort();
}
function bbox(object) {
  const w = Scene.worldMeshOf(object, CSG), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < w.positions.length; i += 3) for (let a = 0; a < 3; a += 1) { min[a] = Math.min(min[a], w.positions[i + a]); max[a] = Math.max(max[a], w.positions[i + a]); }
  return { min, max };
}
const close = (a, b, eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) <= eps);

test("cameras and lights never reach solid geometry, exports, or the operator's bounds", () => {
  const scene = [box("a"), camera, light];
  const solidOnly = CSG.sceneGeometry([box("a")]), withRigs = CSG.sceneGeometry(scene);
  assert.deepEqual(withRigs.dimensions, solidOnly.dimensions);
  assert.equal(CSG.trianglesFromObjects(scene).length, CSG.trianglesFromObjects([box("a")]).length);
  assert.throws(() => CSG.solidFromObject(camera), /no solid geometry/);
  assert.throws(() => CSG.combineObjects([box("a"), camera], "union"), /at least two solid/);
  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "light", id: "l" }] }), /no solid/);
});

test("glTF export writes cameras and KHR_lights_punctual lights aimed at their targets", () => {
  const { json } = Gltf.buildGltf([box("a"), camera, light], { CSG });
  assert.equal(json.meshes.length, 1, "rigs carry no mesh");
  assert.equal(json.cameras.length, 1);
  assert.ok(Math.abs(json.cameras[0].perspective.yfov - Math.PI / 4) < 1e-9);
  assert.ok(json.extensionsUsed.includes("KHR_lights_punctual"));
  const lightDef = json.extensions.KHR_lights_punctual.lights[0];
  assert.equal(lightDef.type, "spot");
  assert.ok(Math.abs(lightDef.spot.outerConeAngle - 20 * Math.PI / 180) < 1e-9);
  // Rotating the node's -Z axis by its quaternion must point at the target.
  const rotate = ([x, y, z, w], v) => { const u = [x, y, z], uv = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], uuv = [u[1] * uv[2] - u[2] * uv[1], u[2] * uv[0] - u[0] * uv[2], u[0] * uv[1] - u[1] * uv[0]]; return v.map((c, i) => c + 2 * (w * uv[i] + uuv[i])); };
  for (const [node, rig] of [[json.nodes.find(n => n.camera === 0), camera], [json.nodes.find(n => n.extensions), light]]) {
    const forward = rotate(node.rotation, [0, 0, -1]);
    const want = rig.rig.target.map((t, i) => t - rig.position[i]), len = Math.hypot(...want);
    assert.ok(close(forward, want.map(v => v / len), 1e-9), `${rig.name} faces its target`);
    assert.ok(close(node.translation, rig.position.map(v => v / 1000)), "translation in meters");
    assert.ok(Math.abs(Math.hypot(...node.rotation) - 1) < 1e-12, "unit quaternion");
  }
  // Straight down (a sun overhead) still yields a valid orientation.
  const q = Gltf.lookQuaternion([0, 10, 0], [0, 0, 0]);
  assert.ok(close(rotate(q, [0, 0, -1]), [0, -1, 0], 1e-9));
});

test("text outlines: marching squares keeps holes and islands, and extrudes watertight", () => {
  // A ring with a dot in the middle: outer boundary, hole, island.
  const w = 40, h = 40, values = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const d = Math.hypot(x - 19.5, y - 19.5); values[y * w + x] = (d < 16 && d > 9) || d < 4 ? 1 : 0; }
  const loops = Text.outlinesFromCoverage(values, w, h, { pxPerMm: 2, baselinePx: h });
  const areas = loops.map(Text.signedArea).sort((a, b) => Math.abs(b) - Math.abs(a));
  assert.equal(loops.length, 3);
  assert.ok(areas[0] > 0 && areas[1] < 0 && areas[2] > 0, "outer CCW, hole CW, island CCW");
  const expected = Math.PI * (8 * 8 - 4.5 * 4.5 + 2 * 2); // mm², radii halved by pxPerMm
  const net = areas.reduce((s, a) => s + a, 0);
  assert.ok(Math.abs(net - expected) / expected < 0.06, `net area ${net.toFixed(1)} ≈ ${expected.toFixed(1)}`);
  const geometry = CSG.loopsGeometry(loops, { depth: 3 });
  assert.ok(Math.abs(geometry.dimensions[2] - 3) < 1e-6, "extruded along +Z by the depth");
  assert.equal(CSG.exportIntegrity(geometry).watertight, true);
  // Saddle cells (diagonal pixels) resolve without broken loops.
  const s = new Float32Array(16); s[5] = 1; s[10] = 1;
  for (const loop of Text.traceContours(s, 4, 4)) assert.ok(loop.length >= 3);
});

test("Freeze Transforms bakes rotation without moving a single vertex", () => {
  const rotated = box("r", { position: [5, 12, -3], rotation: [10, 35, 20], dimensions: [30, 8, 14] });
  const frozen = Scene.freezeTransforms(rotated, CSG);
  assert.deepEqual(frozen.rotation, [0, 0, 0]);
  assert.equal(frozen.primitive, "mesh");
  assert.ok(close(bbox(frozen).min, bbox(rotated).min, 1e-6) && close(bbox(frozen).max, bbox(rotated).max, 1e-6));
  assert.deepEqual(worldVertices(frozen), worldVertices(rotated));
  assert.throws(() => Scene.freezeTransforms(camera, CSG), /no geometry/);
});

test("Center Pivot moves the pivot to the geometry center and keeps the world shape", () => {
  const mesh = Scene.freezeTransforms(box("m", { rotation: [0, 30, 0] }), CSG);
  mesh.rotation = [0, 25, 0];
  mesh.mesh.positions = mesh.mesh.positions.map((v, i) => i % 3 === 0 ? v * 0.5 + 0.25 : v); // pivot off-center
  const before = worldVertices(mesh);
  const { object, changed } = Scene.centerPivot(mesh, CSG);
  assert.equal(changed, true);
  assert.deepEqual(worldVertices(object), before);
  const b = bbox(object), center = b.min.map((v, a) => (v + b.max[a]) / 2);
  const local = object.mesh.positions, lb = [0, 1, 2].map(a => { let lo = Infinity, hi = -Infinity; for (let i = a; i < local.length; i += 3) { lo = Math.min(lo, local[i]); hi = Math.max(hi, local[i]); } return [lo, hi]; });
  assert.ok(lb.every(([lo, hi]) => Math.abs(lo + 0.5) < 1e-9 && Math.abs(hi - 0.5) < 1e-9), "local mesh is centered and unit-sized");
  assert.ok(Math.abs(object.position[1] - center[1]) < 1e-6);
  assert.equal(Scene.centerPivot(object, CSG).changed, false, "already centered");
});

test("Combine keeps every shell (no boolean) and Select Similar matches type, size, and color", () => {
  const a = box("a", { position: [-30, 10, 0] }), b = box("b", { position: [30, 10, 0], rotation: [0, 45, 0] }), c = Object.assign(box("c"), { primitive: "cylinder", dimensions: [10, 20, 10] });
  const combined = Scene.combineMeshes([a, b, c, camera], CSG, "abc");
  const parts = [a, b, c].reduce((n, o) => n + Scene.worldMeshOf(o, CSG).indices.length, 0);
  assert.equal(combined.mesh.indices.length, parts, "triangles of every shell are kept");
  assert.deepEqual(combined.source_ids, ["a", "b", "c"]);
  assert.deepEqual(worldVertices(combined), [a, b, c].flatMap(worldVertices).sort());
  assert.throws(() => Scene.combineMeshes([a, camera], CSG), /at least two/);
  assert.throws(() => Scene.combineMeshes([a, box("cut", { operation: "subtract" })], CSG), /Cut/);

  const scene = [a, b, c, box("d", { dimensions: [20.5, 19.8, 20], color: [1, 0, 0, 1] }), Object.assign(box("e"), { color: [1, 0, 0, 1] }), camera, light];
  assert.deepEqual(Scene.similarIds(scene, [a], "type"), ["a", "b", "d", "e"]);
  assert.deepEqual(Scene.similarIds(scene, [c], "type"), ["c"]);
  assert.deepEqual(Scene.similarIds(scene, [camera], "type"), ["cam"]);
  assert.deepEqual(Scene.similarIds(scene, [a], "size"), ["a", "b", "d", "e"]);
  assert.deepEqual(Scene.similarIds(scene, [scene[3]], "color"), ["d", "e"]);
});

test("documentation is generated from the live menus and every Help docs item works", () => {
  const profiles = readEmbeddedProfiles();
  const docs = Scene.documentationModel(profiles, {});
  assert.equal(docs.length, Object.keys(profiles).length);
  for (const studio of docs) assert.ok(studio.implemented > 0 && studio.sections.length > 0, studio.id);
  const rigging = Scene.documentationModel(profiles, { profile: "main-3d", set: "Rigging" })[0];
  assert.ok(rigging.sections.some(s => s.title.startsWith("Rigging › Skeleton")));
  assert.ok(!rigging.sections.some(s => s.title.startsWith("Modeling")));
  const docItems = [];
  const walk = items => { for (const item of items || []) { if (item.children) walk(item.children); else if (/Documentation/.test(item.label || "")) docItems.push(item); } };
  for (const p of Object.values(profiles)) { for (const m of [...(p.persistent_menus || []), ...(p.menus || [])]) walk(m.items); for (const ms of Object.values(p.menu_sets || {})) for (const m of ms) walk(m.items); }
  assert.ok(docItems.length >= 10);
  assert.deepEqual(docItems.filter(i => i.status !== "implemented").map(i => i.label), []);
});

test("Sentra sets render depth of field on cameras and soft-shadow size on lights", () => {
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "base", primitive: "plate", size: [60, 4, 40], at: [0, 2, 0] },
    { op: "camera", id: "hero", at: [120, 90, 120], target_point: [0, 2, 0], f_stop: 2.8, focus_distance: 180 },
    { op: "light", id: "key", type: "point", at: [40, 120, 40], radius: 15 }
  ] });
  const cam = scene.find(o => o.id === "hero"), lamp = scene.find(o => o.id === "key");
  assert.equal(cam.rig.fStop, 2.8);
  assert.equal(cam.rig.focusDistance, 180);
  assert.equal(lamp.rig.radius, 15);
  for (const bad of [{ op: "camera", f_stop: -1 }, { op: "camera", f_stop: 99 }, { op: "camera", focus_distance: -5 }, { op: "light", radius: 900 }]) {
    assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "b", primitive: "plate", size: [10, 2, 10] }, Object.assign({ id: "x" }, bad)] }), /must/);
  }
});

test("Sentra gives materials procedural textures from the shader-graph presets", () => {
  const Nodes = require("../CONTINUUM SYSTEM/continuum/render-nodes.js");
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "top", primitive: "plate", size: [60, 4, 40] },
    { op: "material", target: "top", roughness: 0.3, texture: "wood" }
  ] });
  const top = scene.find(o => o.id === "top");
  assert.deepEqual(Nodes.validateGraph(top.material.graph), []);
  assert.ok(Object.values(top.material.graph.nodes).some(n => n.type === "wave" && n.params.kind === "rings"), "wood uses rings");
  const cleared = applyPlan(scene, { units: "mm", ops: [{ op: "material", target: "top", texture: "none" }] }).scene;
  assert.equal(cleared.find(o => o.id === "top").material.graph, undefined);
  assert.throws(() => applyPlan(scene, { units: "mm", ops: [{ op: "material", target: "top", texture: "plaid" }] }), /texture must be one of/);
});

test("Sentra's operator places cameras and lights, validated", () => {
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "base", primitive: "plate", size: [60, 4, 40], at: [0, 2, 0] },
    { op: "camera", id: "hero", at: [120, 90, 120], target_point: [0, 2, 0], fov: 35 },
    { op: "light", id: "key", type: "spot", at: [40, 120, 40], color: "#ffeecc", intensity: 1.5, cone: 50 }
  ] });
  const cam = scene.find(o => o.id === "hero"), lamp = scene.find(o => o.id === "key");
  assert.equal(cam.primitive, "rig");
  assert.deepEqual(cam.rig, { kind: "camera", target: [0, 2, 0], fov: 35 });
  assert.equal(lamp.rig.type, "spot");
  assert.ok(close(lamp.rig.color, [1, 0xee / 255, 0xcc / 255]));
  for (const bad of [{ op: "camera", fov: 200 }, { op: "light", type: "laser" }, { op: "light", intensity: 99 }, { op: "camera", at: [0, 0, 0], target_point: [0, 0, 0] }]) {
    assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "b", primitive: "plate", size: [10, 2, 10] }, Object.assign({ id: "x" }, bad)] }), /CONTINUUM|must|differ/i);
  }
});
