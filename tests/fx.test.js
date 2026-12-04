"use strict";
// FX kernel: particles, fields, rigid bodies, cloth, ropes and hair.
const test = require("node:test");
const assert = require("node:assert/strict");
const FX = require("../CONTINUUM SYSTEM/continuum/fx-kernel.js");

const obj = (id, primitive, position, dimensions, extra = {}) => Object.assign({ id, name: id, primitive, position, rotation: [0, 0, 0], dimensions, visible: true, operation: "add" }, extra);
const simulate = (scene, frames, options = {}) => { const sim = new FX.Simulation(() => scene, Object.assign({ fps: 24, start: 1 }, options)); sim.advanceTo(1 + frames); return sim; };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

test("rotations: Euler (X, then Y, then Z) ↔ matrix ↔ quaternion round trip", () => {
  for (const e of [[0, 0, 0], [30, -20, 75], [-120, 45, 10], [5, 89, -170]]) {
    const R = FX.matFromEuler(e), back = FX.matFromQuat(FX.quatFromMat(R));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) near(back[i][j], R[i][j], 1e-9, "matrix");
    const e2 = FX.eulerFromMat(R), R2 = FX.matFromEuler(e2);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) near(R2[i][j], R[i][j], 1e-9, "euler");
  }
  // Same convention as the CSG engine: X first, then Y, then Z.
  const p = FX.toWorld({ position: [0, 0, 0], rotation: [90, 0, 90], dimensions: [1, 1, 1] }, [0, 1, 0]);
  near(p[0], 0, 1e-9, "x"); near(p[1], 0, 1e-9, "y"); near(p[2], 1, 1e-9, "z");
});

test("particles: emission count follows the rate, free fall follows gravity, lifetime removes them, results repeat", () => {
  const sys = (extra = {}) => [obj("ps", "rig", [0, 1000, 0], [4, 4, 4], { rig: FX.merge({ kind: "particles" }, FX.merge({ emitter: { rate: 240, start: 1, end: 11, speed: 0, speedRandom: 0, lifetime: 100, lifetimeRandom: 0, spread: 0 }, physics: { drag: 0, collide: false } }, extra)) })];
  const a = simulate(sys(), 24), st = a.stateAt(25).particles[0];
  near(st.pos.length, 100, 2, "240/s for 10 frames at 24 fps");
  // Each particle has fallen ½ g t² for its age (to within the integration error).
  for (let i = 0; i < st.pos.length; i += 17) near(st.pos[i][1], 1000 - 0.5 * 9810 * st.age[i] ** 2, 0.03 * 9810 * st.age[i] ** 2 + 5, "fall");
  const b = simulate(sys(), 24);
  assert.deepEqual(b.stateAt(25).particles[0].pos, st.pos, "the same scene gives the same particles");
  const short = simulate(sys({ emitter: { lifetime: 0.2 } }), 24).stateAt(25).particles[0];
  assert.equal(short.pos.length, 0, "particles older than their lifetime are gone");
});

test("particles bounce off the ground and colliders and never end up inside them", () => {
  const scene = [
    obj("ps", "rig", [0, 300, 0], [4, 4, 4], { rig: FX.merge({ kind: "particles" }, { emitter: { rate: 400, end: 20, speed: 100, spread: 30 }, physics: { bounce: 0.5 }, look: { size: 4 } }) }),
    obj("ball", "sphere", [0, 120, 0], [100, 100, 100], { fx: { collider: {} } })
  ];
  const st = simulate(scene, 48).stateAt(49).particles[0];
  assert.ok(st.pos.length > 50);
  for (let i = 0; i < st.pos.length; i++) {
    const p = st.pos[i], r = st.size[i] / 2;
    assert.ok(p[1] >= r - 1e-6, "above the ground");
    assert.ok(Math.hypot(p[0], p[1] - 120, p[2]) >= 50 + r - 0.5, "outside the ball");
  }
});

test("fields: gravity, wind, vortex and radial point the right way; turbulence is divergence-free", () => {
  const f = (type, extra = {}) => FX.fieldsOf([obj("f", "rig", [0, 0, 0], [1, 1, 1], { rig: Object.assign({ kind: "field", type, strength: 100, direction: [0, -1, 0] }, extra) })])[0];
  assert.deepEqual(FX.fieldAccel(f("gravity"), [5, 5, 5], [0, 0, 0], 0), [0, -100, 0]);
  const wind = FX.fieldAccel(f("wind", { direction: [1, 0, 0] }), [0, 0, 0], [100, 0, 0], 0);
  near(wind[0], 0, 1e-9, "no push once moving with the wind");
  const vortex = FX.fieldAccel(f("vortex", { direction: [0, 1, 0] }), [10, 0, 0], [0, 0, 0], 0);
  near(vortex[0], 0, 1e-9, "vortex is tangential"); near(Math.abs(vortex[2]), 100, 1e-9, "vortex strength");
  const radial = FX.fieldAccel(f("radial"), [0, 0, 20], [0, 0, 0], 0);
  assert.ok(radial[2] > 99, "radial pushes away");
  const reach = FX.fieldAccel(f("gravity", { radius: 50 }), [0, 60, 0], [0, 0, 0], 0);
  assert.deepEqual(reach.map(Math.abs), [0, 0, 0], "nothing beyond the reach");
  // Curl noise: numerical divergence ≈ 0 compared with its size.
  let worst = 0;
  for (const p of [[0.3, 1.7, 2.2], [5.1, -2.4, 0.8], [-3.3, 0.2, 7.9]]) {
    const h = 1e-3, d = k => { const a = p.slice(), b = p.slice(); a[k] += h; b[k] -= h; return (FX.curlNoise(a)[k] - FX.curlNoise(b)[k]) / (2 * h); };
    const div = d(0) + d(1) + d(2), mag = Math.hypot(...FX.curlNoise(p));
    worst = Math.max(worst, Math.abs(div) / Math.max(1e-6, mag));
  }
  assert.ok(worst < 0.2, `turbulence divergence ${worst}`);
});

test("rigid bodies: spheres and boxes come to rest on the ground; a tilted box lands flat", () => {
  const scene = [
    obj("ball", "sphere", [0, 200, 0], [40, 40, 40], { fx: { rigid: {} } }),
    obj("box", "box", [120, 150, 0], [40, 40, 40], { fx: { rigid: {} } }),
    obj("tilt", "box", [260, 150, 0], [60, 20, 40], { rotation: [10, 20, 35], fx: { rigid: {} } })
  ];
  const st = simulate(scene, 96).stateAt(97);
  const by = Object.fromEntries(st.bodies.map(b => [b.id, b]));
  near(by.ball.x[1], 20, 1.5, "ball radius above the ground");
  near(by.box.x[1], 20, 1.5, "box half-height above the ground");
  near(by.tilt.x[1], 10, 1.5, "the thin side ends up vertical");
  const R = FX.matFromQuat(by.tilt.q), up = [R[0][1], R[1][1], R[2][1]];
  assert.ok(Math.abs(up[1]) > 0.99, `lands on its broad face (local Y ${up})`);
});

test("rigid bodies: a stack of three boxes stays standing; a ball bounces lower each time", () => {
  const stack = [0, 1, 2].map(i => obj(`s${i}`, "box", [0, 20 + i * 40.5, 0], [40, 40, 40], { fx: { rigid: {} } }));
  const st = simulate(stack, 72).stateAt(73);
  st.bodies.forEach((b, i) => { near(b.x[1], 20 + i * 40, 3, `box ${i} height`); assert.ok(Math.hypot(b.x[0], b.x[2]) < 8, `box ${i} stays over the others`); });
  // Bounce: peaks after impacts drop (restitution 0.6), never gain energy.
  const ball = [obj("b", "sphere", [0, 500, 0], [20, 20, 20], { fx: { rigid: { bounce: 0.6 } } })];
  const sim = simulate(ball, 72);
  const ys = []; for (let f = 1; f <= 73; f++) ys.push(sim.stateAt(f).bodies[0].x[1]);
  const peaks = ys.filter((y, i) => i > 0 && i < ys.length - 1 && y > ys[i - 1] && y >= ys[i + 1] && y > 20);
  assert.ok(peaks.length >= 1, "it bounces");
  assert.ok(peaks[0] < 500 * 0.6 && peaks[0] > 500 * 0.15, `first bounce height ${peaks[0]}`);
  for (let i = 1; i < peaks.length; i++) assert.ok(peaks[i] < peaks[i - 1], "each bounce is lower");
});

test("rigid bodies: a falling box hits a passive one and lands on it; baking gives one key per frame", () => {
  const scene = [
    obj("table", "box", [0, 50, 0], [200, 100, 200], { fx: { rigid: { type: "passive" } } }),
    obj("cup", "box", [0, 250, 0], [30, 30, 30], { fx: { rigid: {} } })
  ];
  const sim = simulate(scene, 60);
  const cup = sim.stateAt(61).bodies.find(b => b.id === "cup");
  near(cup.x[1], 115, 2, "resting on the table top");
  const keys = FX.bakeRigidKeys(sim, 1, 61).get("cup");
  assert.equal(keys.length, 61);
  near(keys[60].values.ty, cup.x[1], 1e-9, "baked keys match the simulation");
  assert.equal(keys[0].values.ty, 250, "frame 1 is the start pose");
});

test("cloth: a pinned sheet hangs without stretching; a dropped sheet drapes over a ball without passing through", () => {
  const grid = FX.gridMesh(16, 16);
  const hang = [obj("c", "mesh", [0, 300, 0], [200, 1, 200], { rotation: [90, 0, 0], mesh: grid, fx: { cloth: { pin: "top" } } })];
  const sim = simulate(hang, 48);
  const x = sim.stateAt(49).cloths[0].x;
  let minY = Infinity; for (let i = 1; i < x.length; i += 3) minY = Math.min(minY, x[i]);
  assert.ok(minY > 200 - 200 * 0.03 && minY < 205, `hangs its own length (lowest ${minY})`);
  for (const i of sim.cloths[0].pinned) near(x[i * 3 + 1], 400, 1e-6, "pins stay");
  const drape = [obj("c", "mesh", [0, 200, 0], [200, 1, 200], { mesh: grid, fx: { cloth: {} } }), obj("ball", "sphere", [0, 60, 0], [100, 100, 100], { fx: { collider: {} } })];
  const d = simulate(drape, 72).stateAt(73).cloths[0].x;
  let top = -Infinity;
  for (let i = 0; i < d.length; i += 3) { assert.ok(Math.hypot(d[i], d[i + 1] - 60, d[i + 2]) >= 50 + 2 - 0.6, "outside the ball"); assert.ok(d[i + 1] >= 2 - 1e-6, "above the ground"); top = Math.max(top, d[i + 1]); }
  near(top, 112, 2, "rests on top of the ball");
});

test("cloth in wind moves downwind; pins follow the object they are attached to", () => {
  const grid = FX.gridMesh(10, 10);
  const flag = extra => [obj("flag", "mesh", [0, 300, 0], [150, 1, 100], { rotation: [90, 0, 0], mesh: grid, fx: { cloth: { pin: "left", mass: 0.15 } } })].concat(extra);
  const still = simulate(flag([]), 36).stateAt(37).cloths[0].x;
  const windy = simulate(flag([obj("w", "rig", [0, 0, 0], [1, 1, 1], { rig: { kind: "field", type: "wind", strength: 6000, direction: [0, 0, 1] } })]), 36).stateAt(37).cloths[0].x;
  const meanZ = x => { let s = 0; for (let i = 2; i < x.length; i += 3) s += x[i]; return s / (x.length / 3); };
  assert.ok(meanZ(windy) - meanZ(still) > 10, `blown downwind by ${meanZ(windy) - meanZ(still)} mm`);
  // Pins attached to an animated pole travel with it.
  const pole0 = obj("pole", "box", [0, 300, 0], [10, 10, 10]), sheet = obj("s", "mesh", [0, 300, 0], [100, 1, 100], { rotation: [90, 0, 0], mesh: grid, fx: { cloth: { pin: "top", pinTo: "pole" } } });
  const sceneAt = f => [Object.assign({}, pole0, { position: [f * 2, 300, 0] }), sheet];
  const sim = new FX.Simulation(sceneAt, { fps: 24, start: 1 });
  sim.advanceTo(25);
  const xs = sim.stateAt(25).cloths[0].x, pinned = sim.cloths[0].pinned;
  for (const i of pinned) near(xs[i * 3], -50 + (i % 11) * 10 + 48, 1e-6, "pin moved with the pole (+48 mm)");
});

test("ropes keep their length and hang; attached ends follow their objects", () => {
  const rope = [obj("r", "mesh", [0, 0, 0], [1, 1, 1], { mesh: { positions: [], indices: [] }, fx: { rope: { points: [[0, 400, 0], [300, 400, 0]], pinStart: true, segments: 30 } } })];
  const x = simulate(rope, 72).stateAt(73).ropes[0].x;
  let L = 0; for (let i = 3; i < x.length; i += 3) L += Math.hypot(x[i] - x[i - 3], x[i + 1] - x[i - 2], x[i + 2] - x[i - 1]);
  near(L, 300, 300 * 0.04, "length");
  assert.deepEqual(Array.from(x.slice(0, 3)), [0, 400, 0], "pinned start");
  assert.ok(x[x.length - 2] < 150, "the free end swings down");
  const hook = obj("hook", "box", [0, 400, 0], [10, 10, 10]);
  const tied = obj("t", "mesh", [0, 0, 0], [1, 1, 1], { mesh: { positions: [], indices: [] }, fx: { rope: { points: [[0, 400, 0], [0, 250, 0]], pinStart: true, startTo: "hook" } } });
  const sim = new FX.Simulation(f => [Object.assign({}, hook, { position: [f * 3, 400, 0] }), tied], { fps: 24, start: 1 });
  sim.advanceTo(21);
  near(sim.stateAt(21).ropes[0].x[0], 60, 1e-6, "rope start rides the hook");
});

test("hair: roots stay on the surface and follow it; strands keep their length and stay outside a round head", () => {
  const head = obj("head", "sphere", [0, 100, 0], [80, 80, 80], { fx: { collider: {} } });
  const hair = obj("hair", "mesh", [0, 0, 0], [1, 1, 1], { mesh: { positions: [], indices: [] }, fx: { hair: { surface: "head", count: 120, length: 30, lengthRandom: 0, segments: 6, seed: 3 } } });
  const meshOf = o => { // a 32 × 16 UV sphere for the head
    const P = [], I = [], r = o.dimensions[0] / 2, W = 32, H = 16;
    for (let j = 0; j <= H; j++) for (let i = 0; i <= W; i++) { const th = (j / H) * Math.PI, ph = (i / W) * Math.PI * 2; P.push(o.position[0] + r * Math.sin(th) * Math.cos(ph), o.position[1] + r * Math.cos(th), o.position[2] + r * Math.sin(th) * Math.sin(ph)); }
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const a = j * (W + 1) + i, b = a + 1, c = a + W + 1, d = c + 1; I.push(a, b, c, b, d, c); }
    return { positions: P, indices: I };
  };
  const sceneAt = f => [Object.assign({}, head, { position: [f * 2, 100, 0] }), hair];
  const sim = new FX.Simulation(sceneAt, { fps: 24, start: 1, meshOf });
  sim.advanceTo(25);
  const x = sim.stateAt(25).hairs[0].x, per = 7, n = x.length / 3 / per;
  assert.equal(n, 120);
  let worstLen = 0;
  for (let s = 0; s < n; s++) {
    const root = [x[s * per * 3], x[s * per * 3 + 1], x[s * per * 3 + 2]];
    near(Math.hypot(root[0] - 50, root[1] - 100, root[2]), 0, 40.5, "root on the moved head"); // head moved +48 mm
    let L = 0;
    for (let k = 1; k < per; k++) { const a = (s * per + k - 1) * 3, b = (s * per + k) * 3; L += Math.hypot(x[b] - x[a], x[b + 1] - x[a + 1], x[b + 2] - x[a + 2]); }
    worstLen = Math.max(worstLen, Math.abs(L - 30) / 30);
    for (let k = 2; k < per; k++) { const o = (s * per + k) * 3; assert.ok(Math.hypot(x[o] - 50, x[o + 1] - 100, x[o + 2]) >= 40 - 0.6, "strand outside the head"); }
  }
  assert.ok(worstLen < 0.05, `strand length kept within ${(worstLen * 100).toFixed(1)}%`);
});

test("display: simulated objects become world-space meshes with valid triangles; particles become one mesh", () => {
  const scene = [
    obj("ps", "rig", [0, 100, 0], [4, 4, 4], { rig: { kind: "particles", emitter: { rate: 240, end: 5 } } }),
    obj("c", "mesh", [0, 200, 0], [100, 1, 100], { mesh: FX.gridMesh(4, 4), fx: { cloth: {} } }),
    obj("b", "box", [200, 100, 0], [20, 20, 20], { fx: { rigid: {} } })
  ];
  const sim = simulate(scene, 6), shown = FX.applyState(scene, sim.stateAt(7), 7);
  const check = m => { assert.equal(m.positions.length % 3, 0); assert.equal(m.normals.length, m.positions.length); for (const i of m.indices) assert.ok(i >= 0 && i < m.positions.length / 3); };
  const cloth = shown.find(o => o.id === "c"), points = shown.find(o => o.id === "ps--particles"), box = shown.find(o => o.id === "b");
  check(cloth.mesh); check(points.mesh);
  assert.deepEqual([cloth.position, cloth.dimensions], [[0, 0, 0], [1, 1, 1]], "cloth shown in world space");
  assert.equal(cloth.mesh.indices.length, FX.gridMesh(4, 4).indices.length * 2, "both sides of the cloth");
  assert.ok(points.mesh.indices.length / 60 === sim.stateAt(7).particles[0].pos.length, "20 triangles per particle");
  assert.ok(box.position[1] < 100, "rigid body moved");
  assert.equal(FX.hasFx([obj("x", "box", [0, 0, 0], [1, 1, 1])]), false);
});

test("Sentra sets up effects: rigid bodies, cloth, fields, particles, ropes and hair, validated", () => {
  const { applyPlan } = require("../CONTINUUM SYSTEM/continuum/sentra-operator.js");
  const CSG = require("../CONTINUUM SYSTEM/continuum/csg-engine.js");
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "table", primitive: "plate", size: [200, 100, 200], at: [0, 50, 0] },
    { op: "add", id: "crate", primitive: "plate", size: [30, 30, 30], at: [0, 250, 0] },
    { op: "add", id: "sheet", primitive: "plate", size: [200, 2, 200], at: [0, 400, 0] },
    { op: "add", id: "head", primitive: "sphere", size: [80, 80, 80], at: [300, 100, 0] },
    { op: "effect", kind: "passive", target: "table" },
    { op: "effect", kind: "rigid", target: "crate", settings: { mass: 2, bounce: 0.2 } },
    { op: "effect", kind: "cloth", target: "sheet", settings: { pin: "corners", resolution: 12 } },
    { op: "effect", kind: "field", id: "breeze", settings: { type: "wind", strength: 2000, direction: [1, 0, 0] } },
    { op: "effect", kind: "particles", id: "sparks", target: "crate", settings: { emitter: { rate: 50 } } },
    { op: "effect", kind: "rope", id: "line", from: [0, 300, 0], to: [150, 300, 0], settings: { segments: 12 } },
    { op: "effect", kind: "hair", id: "fur", target: "head", settings: { count: 40, length: 20 } }
  ] });
  const by = Object.fromEntries(scene.map(o => [o.id, o]));
  assert.equal(by.table.fx.rigid.type, "passive");
  assert.deepEqual([by.crate.fx.rigid.type, by.crate.fx.rigid.mass, by.crate.fx.rigid.bounce], ["active", 2, 0.2]);
  assert.equal(by.sheet.primitive, "mesh"); assert.equal(by.sheet.fx.cloth.pin, "corners"); assert.equal(by.sheet.mesh.positions.length / 3, 13 * 13);
  assert.equal(by.breeze.rig.type, "wind"); assert.equal(by.sparks.rig.emitter.surface, "crate");
  assert.ok(by.line.mesh.indices.length > 0 && by.fur.mesh.indices.length > 0, "ropes and hair carry a rest mesh");
  // Effects are not solid geometry.
  assert.deepEqual(CSG.solidObjects(scene).map(o => o.id).sort(), ["crate", "head", "table"]);
  // The whole set simulates.
  const sim = new FX.Simulation(() => scene, { fps: 24, start: 1 });
  sim.advanceTo(30);
  const st = sim.stateAt(30);
  assert.ok(st.bodies.find(b => b.id === "crate").x[1] < 200, "crate fell");
  assert.ok(st.particles[0].pos.length > 0 && st.ropes.length === 1 && st.hairs.length === 1 && st.cloths.length === 1);
  for (const bad of [{ kind: "smoke" }, { kind: "rigid", target: "nope" }, { kind: "rigid", target: "crate", settings: { bounce: 3 } }, { kind: "cloth", target: "crate", settings: { pin: "middle" } }, { kind: "field", settings: { type: "magnet" } }]) {
    assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "crate", primitive: "plate", size: [30, 30, 30] }, Object.assign({ op: "effect" }, bad)] }), /must|No object/);
  }
});

test("glTF export includes cloth, ropes and hair as plain meshes", () => {
  const CSG = require("../CONTINUUM SYSTEM/continuum/csg-engine.js");
  const G = require("../CONTINUUM SYSTEM/continuum/gltf-export.js");
  const { applyPlan } = require("../CONTINUUM SYSTEM/continuum/sentra-operator.js");
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "ball", primitive: "sphere", size: [80, 80, 80], at: [0, 40, 0] },
    { op: "add", id: "sheet", primitive: "plate", size: [200, 2, 200], at: [0, 120, 0] },
    { op: "effect", kind: "cloth", target: "sheet", settings: { resolution: 8 } },
    { op: "effect", kind: "rope", id: "line", from: [0, 200, 0], to: [100, 200, 0], settings: { segments: 6 } }
  ] });
  const { json } = G.buildGltf(scene, { CSG });
  const names = json.nodes.map(n => n.name);
  for (const n of ["ball", "sheet", "rope"]) assert.ok(names.some(x => String(x).toLowerCase().includes(n)), `${n} exported (${names})`);
});
