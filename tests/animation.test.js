"use strict";
// Batch 9 — animation kernel, layers, exchange (glTF animation, USD), and
// Sentra's key/timeline ops.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const DIR = path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum");
const K = require(path.join(DIR, "animation-kernel.js"));
const CSG = require(path.join(DIR, "csg-engine.js"));
const Gltf = require(path.join(DIR, "gltf-export.js"));
const { applyPlan } = require(path.join(DIR, "sentra-operator.js"));

const box = (extra = {}) => Object.assign({ id: "b", name: "Box", primitive: "box", position: [0, 10, 0], rotation: [0, 0, 0], dimensions: [20, 20, 20], visible: true, operation: "add" }, extra);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test("curves: auto never overshoots, linear/step/flat/spline behave like Maya", () => {
  const keys = (it, ot) => [{ t: 0, v: 0, it, ot }, { t: 10, v: 10, it, ot }, { t: 20, v: 10, it, ot }, { t: 30, v: 0, it, ot }];
  // Auto (clamped): flat at the plateau, so 10..20 holds exactly 10.
  for (let t = 10; t <= 20; t += 1) assert.ok(near(K.evalCurve(keys("auto", "auto"), t), 10), `auto plateau at ${t}`);
  for (let t = 0; t <= 30; t += 0.5) { const v = K.evalCurve(keys("auto", "auto"), t); assert.ok(v >= -1e-9 && v <= 10 + 1e-9, `auto stays in range at ${t}: ${v}`); }
  assert.ok(K.evalCurve(keys("spline", "spline"), 15) > 10, "spline overshoots between equal keys (Catmull-Rom)");
  assert.ok(near(K.evalCurve(keys("linear", "linear"), 5), 5));
  assert.equal(K.evalCurve(keys("auto", "step"), 9.99), 0);
  assert.ok(near(K.evalCurve(keys("flat", "flat"), 5), 5), "flat tangents are symmetric ease");
  assert.equal(K.evalCurve(keys("auto", "auto"), -5), 0, "holds before the first key");
  assert.equal(K.evalCurve(keys("auto", "auto"), 99), 0, "holds after the last key");
  // Keys are hit exactly.
  for (const k of keys("spline", "spline")) assert.ok(near(K.evalCurve(keys("spline", "spline"), k.t), k.v));
});

test("set keys, layers (override and additive, weight, mute), and rest pose untouched", () => {
  const o = box();
  K.setKeys(o, 1);
  o.position = [100, 10, 0];
  K.setKeys(o, 11, { channels: ["tx"] });
  const s = K.settingsOf([]);
  assert.deepEqual(K.evaluateObject(o, 6, s).position.map(v => Math.round(v)), [50, 10, 0]);
  assert.deepEqual(o.position, [100, 10, 0], "evaluate returns a copy");
  s.layers.push({ id: "add", name: "Bob", weight: 0.5, mute: false, mode: "additive" }, { id: "ovr", name: "Fix", weight: 1, mute: true, mode: "override" });
  K.setKeys(o, 1, { layer: "add", channels: ["ty"], values: { ty: 8 } });
  assert.ok(near(K.evaluateObject(o, 6, s).position[1], 14), "additive: 10 + 0.5 × 8");
  K.setKeys(o, 1, { layer: "ovr", channels: ["ty"], values: { ty: 50 } });
  assert.ok(near(K.evaluateObject(o, 6, s).position[1], 14), "muted override has no effect");
  s.layers[2].mute = false; s.layers[2].weight = 0.25;
  assert.ok(near(K.evaluateObject(o, 6, s).position[1], 14 + 0.25 * (50 - 14)), "override blends by weight");
  assert.deepEqual(K.keyTimes([o]), [1, 11]);
  assert.equal(K.nextKey([o], 1), 11);
  assert.equal(K.prevKey([o], 11), 1);
  assert.equal(K.prevKey([o], 1), null);
});

test("editing keys: delete, move with breakdowns, tangents, Euler filter", () => {
  const o = box({ anim: { layers: { base: { tx: [{ t: 0, v: 0 }, { t: 5, v: 1, bd: true }, { t: 10, v: 2 }, { t: 30, v: 3 }], rz: [{ t: 0, v: 170 }, { t: 10, v: -170 }, { t: 20, v: 160 }] } } } });
  K.moveKeys(o, [{ layer: "base", ch: "tx", t: 10 }], 10, 0.5);
  assert.deepEqual(o.anim.layers.base.tx.map(k => [k.t, k.v]), [[0, 0], [10, 1], [20, 2.5], [30, 3]], "breakdown keeps its relative spacing");
  assert.equal(K.setTangents(o, [{ layer: "base", ch: "tx", t: 0 }], "linear"), 1);
  assert.equal(o.anim.layers.base.tx[0].ot, "linear");
  assert.throws(() => K.setTangents(o, [], "bouncy"), /Tangent type/);
  assert.equal(K.eulerFilter(o), 1);
  assert.deepEqual(o.anim.layers.base.rz.map(k => k.v), [170, 190, 160], "no 340° flip");
  assert.equal(K.deleteKeys(o, [{ layer: "base", ch: "rz", t: 0 }, { layer: "base", ch: "rz", t: 10 }, { layer: "base", ch: "rz", t: 20 }]), 3);
  assert.equal(o.anim.layers.base.rz, undefined, "an empty curve is removed");
});

test("bake and geometry cache reproduce the layered result", () => {
  const o = box();
  K.setKeys(o, 1); o.position = [0, 10, 40]; o.rotation = [0, 90, 0]; K.setKeys(o, 21);
  const s = K.settingsOf([]); s.layers.push({ id: "w", name: "Wobble", weight: 1, mute: false, mode: "additive" });
  K.setKeys(o, 11, { layer: "w", channels: ["ty"], values: { ty: 6 } });
  const want = t => K.evaluateObject(o, t, s);
  const cached = JSON.parse(JSON.stringify(o)); K.createCache(cached, s, 1, 21);
  cached.anim.layers.base.tz = [{ t: 1, v: 999 }]; // curves are ignored while cached
  for (let t = 1; t <= 21; t += 1) assert.deepEqual(K.evaluateObject(cached, t, s).position, want(t).position);
  const baked = JSON.parse(JSON.stringify(o)); K.bake(baked, s, 1, 21, 1);
  assert.deepEqual(Object.keys(baked.anim.layers), ["base"]);
  for (let t = 1; t <= 21; t += 1) { const a = K.evaluateObject(baked, t, s), b = want(t); a.position.forEach((v, i) => assert.ok(near(v, b.position[i], 1e-9))); }
});

test("quaternions match Continuum's Euler order", () => {
  const rot = [25, -40, 70], q = K.quatFromEuler(rot);
  const rotate = ([x, y, z, w], v) => { const u = [x, y, z], uv = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], uuv = [u[1] * uv[2] - u[2] * uv[1], u[2] * uv[0] - u[0] * uv[2], u[0] * uv[1] - u[1] * uv[0]]; return v.map((c, i) => c + 2 * (w * uv[i] + uuv[i])); };
  for (const p of [[1, 0, 0], [0, 1, 0], [0.3, -0.2, 0.9]]) {
    const want = CSG.worldPoint(p, { position: [0, 0, 0], rotation: rot, dimensions: [1, 1, 1] });
    rotate(q, p).forEach((v, i) => assert.ok(near(v, want[i], 1e-12)));
  }
});

test("glTF export carries the animation as TRS samplers", () => {
  const o = box();
  K.setKeys(o, 1); o.position = [100, 10, 0]; o.rotation = [0, 180, 0]; K.setKeys(o, 25);
  const still = box({ id: "s", position: [-50, 5, 0] });
  const s = K.settingsOf([]); s.start = 1; s.end = 25;
  const options = { CSG, animation: { fps: 24, start: 1, end: 25, isAnimated: K.hasAnimation, evaluate: (x, t) => K.evaluateObject(x, t, s), quat: K.quatFromEuler } };
  const { json, binary } = Gltf.buildGltf([o, still], options);
  const parsed = Gltf.parseGlb(Gltf.packGlb(json, binary));
  const anim = parsed.json.animations[0];
  assert.equal(anim.channels.length, 3);
  assert.deepEqual(anim.channels.map(c => c.target.path).sort(), ["rotation", "scale", "translation"]);
  const read = index => { const acc = parsed.json.accessors[index], view = parsed.json.bufferViews[acc.bufferView]; const width = { SCALAR: 1, VEC3: 3, VEC4: 4 }[acc.type]; return new Float32Array(parsed.binary.buffer, parsed.binary.byteOffset + view.byteOffset, acc.count * width); };
  const sampler = anim.samplers[anim.channels.find(c => c.target.path === "translation").sampler];
  const times = read(sampler.input), values = read(sampler.output);
  assert.equal(times.length, 25);
  assert.ok(near(times[24], 1, 1e-6), "25 frames at 24 fps last one second");
  assert.ok(near(values[24 * 3], 0.1, 1e-6) && near(values[0], 0, 1e-9), "translation in meters");
  const node = parsed.json.nodes[anim.channels[0].target.node];
  assert.deepEqual(node.scale.map(v => +v.toFixed(6)), [0.02, 0.02, 0.02]);
  const staticNode = parsed.json.nodes.find(n => n.name === "Box" && !n.translation && n !== node);
  assert.ok(staticNode, "static parts stay baked in place");
  for (const view of parsed.json.bufferViews) assert.ok(view.target === undefined || view.target === 34962 || view.target === 34963);
});

test("USD export writes time samples and unit meshes", () => {
  const o = box();
  K.setKeys(o, 1); o.position = [30, 10, 0]; K.setKeys(o, 3);
  const settings = Object.assign(K.settingsOf([]), { start: 1, end: 3, fps: 24 });
  const text = K.usdFromScene([o, K.settingsObject(settings)], { settings, localMesh: x => CSG.sceneGeometry([Object.assign({}, x, { position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [1, 1, 1] })]).mesh });
  assert.match(text, /^#usda 1\.0/);
  assert.match(text, /metersPerUnit = 0\.001/);
  assert.match(text, /xformOp:translate\.timeSamples = \{\s+1: \(0, 10, 0\),\s+2: \(15, 10, 0\),\s+3: \(30, 10, 0\),/);
  assert.match(text, /def Mesh "geo"/);
  assert.ok(!/Scene_Settings/.test(text), "the settings rig is not exported");
  assert.equal((text.match(/\{/g) || []).length, (text.match(/\}/g) || []).length, "braces balance");
});

test("Sentra keys an animation and sets the timeline", () => {
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "base", primitive: "plate", size: [60, 4, 40], at: [0, 2, 0] },
    { op: "timeline", start: 1, end: 48, fps: 24 },
    { op: "key", target: "base", frame: 1, tangent: "linear" },
    { op: "key", target: "base", frame: 48, at: [0, 40, 0], rotate: [0, 360, 0], tangent: "linear" }
  ] });
  const base = scene.find(o => o.id === "base"), settings = K.settingsOf(scene);
  assert.equal(settings.end, 48);
  assert.ok(near(K.evaluateObject(base, 24.5, settings).position[1], 2 + 38 / 2, 1e-9), "linear midpoint");
  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "b", primitive: "plate", size: [10, 2, 10] }, { op: "timeline", start: 10, end: 5 }] }), /after start/);
  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "b", primitive: "plate", size: [10, 2, 10] }, { op: "key", target: "b", frame: 1, tangent: "wobbly" }] }), /tangent/);
});

test("camera sequencer: shots play back to back, skip disabled ones, and map to scene frames", () => {
  const s = { fps: 24, shots: [
    { id: "a", name: "Wide", cameraId: "c1", start: 1, end: 24 },
    { id: "off", name: "Cut", cameraId: "c3", start: 1, end: 5, enabled: false },
    { id: "b", name: "Close", cameraId: "c2", start: 50, end: 59 },
    { id: "c", name: "Wide again", cameraId: "c1", start: 10, end: 12 }
  ] };
  const seq = K.sequenceOf(s);
  assert.equal(seq.length, 24 + 10 + 3);
  assert.deepEqual(seq.shots.map(x => [x.id, x.seqStart, x.seqEnd]), [["a", 1, 24], ["b", 25, 34], ["c", 35, 37]]);
  assert.deepEqual([K.shotAt(s, 24).frame, K.shotAt(s, 25).frame, K.shotAt(s, 25).shot.cameraId, K.shotAt(s, 37).frame], [24, 50, "c2", 12]);
  assert.equal(K.shotAt(s, 38), null, "past the end");
  assert.equal(K.sequenceFrames(s).length, 37);
  assert.deepEqual(K.sequenceFrames(s, 10).map(x => x.seqFrame), [1, 11, 21, 31]);
  assert.equal(K.sequenceOf({ shots: [{ id: "x", cameraId: "", start: 1, end: 9 }] }).length, 0, "shots without a camera are skipped");
});

test("camera sequencer EDL: CMX 3600 events with exclusive out points and non-drop timecode", () => {
  assert.equal(K.timecode(0, 24), "00:00:00:00");
  assert.equal(K.timecode(24 * 3661 + 5, 24), "01:01:01:05");
  const edl = K.sequenceEdl({ fps: 25, shots: [{ id: "a", name: "Wide shot!", cameraId: "c", start: 1, end: 25 }, { id: "b", name: "Close", cameraId: "d", start: 100, end: 109 }] }, { title: "Demo" });
  const lines = edl.split("\n");
  assert.equal(lines[0], "TITLE: Demo");
  assert.equal(lines[1], "FCM: NON-DROP FRAME");
  const events = lines.filter(l => /^\d{3} /.test(l));
  assert.equal(events.length, 2);
  // Event 1: source 1–25 (out 26), record 0–25.
  assert.match(events[0], /^001  WIDESHOT V {5}C {8}00:00:00:01 00:00:01:01 00:00:00:00 00:00:01:00$/);
  // Event 2 records straight after event 1: 25–35.
  assert.match(events[1], /^002  CLOSE {4}V {5}C {8}00:00:04:00 00:00:04:10 00:00:01:00 00:00:01:10$/);
  assert.ok(lines.includes("* FROM CLIP NAME: Wide shot!"));
});

test("Sentra adds camera-sequencer shots, in order or before another shot, validated", () => {
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "base", primitive: "plate", size: [60, 4, 40], at: [0, 2, 0] },
    { op: "camera", id: "wideCam", at: [200, 120, 200], target_point: [0, 0, 0] },
    { op: "camera", id: "closeCam", at: [60, 30, 60], target_point: [0, 0, 0] },
    { op: "shot", id: "wide", name: "Wide", camera: "wideCam", start: 1, end: 48 },
    { op: "shot", id: "close", camera: "closeCam" },
    { op: "shot", id: "open", name: "Opening", camera: "closeCam", start: 200, end: 210, before: "wide" }
  ] });
  const settings = K.settingsOf(scene);
  assert.deepEqual(settings.shots.map(s => [s.id, s.cameraId, s.start, s.end]), [["open", "closeCam", 200, 210], ["wide", "wideCam", 1, 48], ["close", "closeCam", 49, 96]]);
  assert.equal(settings.max, 210, "the animation range grows to cover every shot");
  const base = [{ op: "add", id: "b", primitive: "plate", size: [10, 2, 10] }, { op: "camera", id: "cam", at: [50, 50, 50] }];
  for (const bad of [{ op: "shot", camera: "b" }, { op: "shot", camera: "cam", start: 10, end: 5 }, { op: "shot", camera: "cam", before: "nope" }]) {
    assert.throws(() => applyPlan([], { units: "mm", ops: base.concat([bad]) }), /must|No shot/);
  }
});
