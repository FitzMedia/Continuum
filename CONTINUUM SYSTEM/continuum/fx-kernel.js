"use strict";
/*
 * Continuum FX kernel: particles, fields, rigid bodies, cloth, ropes and hair,
 * simulated together frame by frame. Pure (no DOM): runs in the page, in workers
 * and in Node tests.
 *
 * Units: millimetres, seconds, kilograms. Gravity 9810 mm/s² pointing down (-Y).
 *
 * Scene data it reads
 *   particle system  rig { kind: "particles", emitter, look, physics }      (a rig object)
 *   field            rig { kind: "field", type, strength, direction, radius, size, speed }
 *   rigid body       object.fx.rigid    { type: "active" | "passive", mass, bounce, friction, shape }
 *   collider         object.fx.collider { bounce, friction }   (collides, never moves by itself)
 *   cloth            object.fx.cloth    { stretch, bend, damping, mass, pin, pinTo, thickness, friction }
 *   rope             object.fx.rope     { points, segments, radius, stiffness, pinStart, pinEnd, startTo, endTo }
 *   hair             object.fx.hair     { surface, count, length, lengthRandom, segments, thickness, stiffness, curl, seed }
 *   liquid           rig { kind: "liquid", source, size, spacing, viscosity, tension, ... }  (fx-fluids.js)
 *   smoke / fire     rig { kind: "smoke", size, resolution, source, fuel, ... }             (fx-fluids.js)
 *   solver settings  scene settings .fx { gravity, ground, groundHeight, substeps }
 *
 * The simulation is deterministic: the same scene always gives the same result,
 * so nothing but these settings needs to be saved with a project.
 */
(function (root) {
  const Fluids = () => root.ContinuumFluids || (typeof require === "function" ? require("./fx-fluids.js") : null);
  // ---------- vectors ----------
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const norm = a => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0]; };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const clone = v => JSON.parse(JSON.stringify(v));
  const DEG = Math.PI / 180;

  // ---------- random numbers (seeded) ----------
  function rng(seed) {
    let a = (Number(seed) | 0) ^ 0x9e3779b9;
    return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const hashString = s => { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h | 0; };

  // ---------- rotations (Continuum: X, then Y, then Z, degrees) ----------
  function matFromEuler(deg) {
    const [x, y, z] = (deg || [0, 0, 0]).map(v => num(v, 0) * DEG);
    const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
    // R = Rz · Ry · Rx (rows)
    return [
      [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
      [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
      [-sy, cy * sx, cy * cx]
    ];
  }
  function eulerFromMat(R) {
    const sy = clamp(-R[2][0], -1, 1), y = Math.asin(sy);
    let x, z;
    if (Math.abs(sy) < 0.99999) { x = Math.atan2(R[2][1], R[2][2]); z = Math.atan2(R[1][0], R[0][0]); }
    else { x = Math.atan2(-R[1][2], R[1][1]); z = 0; }
    return [x / DEG, y / DEG, z / DEG];
  }
  const mv = (R, v) => [R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2], R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2], R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2]];
  const mtv = (R, v) => [R[0][0] * v[0] + R[1][0] * v[1] + R[2][0] * v[2], R[0][1] * v[0] + R[1][1] * v[1] + R[2][1] * v[2], R[0][2] * v[0] + R[1][2] * v[1] + R[2][2] * v[2]];
  const col = (R, i) => [R[0][i], R[1][i], R[2][i]];
  // Quaternions [x, y, z, w]
  function quatFromMat(R) {
    const t = R[0][0] + R[1][1] + R[2][2];
    let q;
    if (t > 0) { const s = Math.sqrt(t + 1) * 2; q = [(R[2][1] - R[1][2]) / s, (R[0][2] - R[2][0]) / s, (R[1][0] - R[0][1]) / s, 0.25 * s]; }
    else if (R[0][0] > R[1][1] && R[0][0] > R[2][2]) { const s = Math.sqrt(1 + R[0][0] - R[1][1] - R[2][2]) * 2; q = [0.25 * s, (R[0][1] + R[1][0]) / s, (R[0][2] + R[2][0]) / s, (R[2][1] - R[1][2]) / s]; }
    else if (R[1][1] > R[2][2]) { const s = Math.sqrt(1 + R[1][1] - R[0][0] - R[2][2]) * 2; q = [(R[0][1] + R[1][0]) / s, 0.25 * s, (R[1][2] + R[2][1]) / s, (R[0][2] - R[2][0]) / s]; }
    else { const s = Math.sqrt(1 + R[2][2] - R[0][0] - R[1][1]) * 2; q = [(R[0][2] + R[2][0]) / s, (R[1][2] + R[2][1]) / s, 0.25 * s, (R[1][0] - R[0][1]) / s]; }
    return qnorm(q);
  }
  function matFromQuat(q) {
    const [x, y, z, w] = q;
    return [
      [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
      [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
      [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]
    ];
  }
  function qnorm(q) { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; }
  // q += 0.5 * (w, 0) * q * dt
  function qintegrate(q, w, dt) {
    const [x, y, z, s] = q, hx = w[0] * dt * 0.5, hy = w[1] * dt * 0.5, hz = w[2] * dt * 0.5;
    return qnorm([x + hx * s + hy * z - hz * y, y + hy * s + hz * x - hx * z, z + hz * s + hx * y - hy * x, s - hx * x - hy * y - hz * z]);
  }
  // Continuum's object transform: world = R · (local × dimensions) + position.
  const toWorld = (o, p) => add(mv(matFromEuler(o.rotation), [p[0] * num(o.dimensions?.[0], 1), p[1] * num(o.dimensions?.[1], 1), p[2] * num(o.dimensions?.[2], 1)]), o.position || [0, 0, 0]);

  // ---------- noise for turbulence ----------
  function hash3(x, y, z) {
    let h = Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841) ^ Math.imul(z | 0, 0xcb1ab31f);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  }
  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  function valueNoise(x, y, z, salt) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
    const u = fade(xf), v = fade(yf), w = fade(zf), h = (i, j, k) => hash3(xi + i + salt * 131, yi + j, zi + k) * 2 - 1;
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v), l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v), w);
  }
  // Divergence-free (curl) noise: swirls without sources or sinks.
  function curlNoise(p) {
    const e = 0.05, n = (q, s) => valueNoise(q[0], q[1], q[2], s);
    const d = (s, axis) => { const a = p.slice(), b = p.slice(); a[axis] += e; b[axis] -= e; return (n(a, s) - n(b, s)) / (2 * e); };
    return [d(2, 1) - d(1, 2), d(0, 2) - d(2, 0), d(1, 0) - d(0, 1)];
  }

  // ---------- settings ----------
  const SOLVER_DEFAULTS = { gravity: 9810, ground: true, groundHeight: 0, substeps: 4 };
  const DEFAULTS = {
    particles: {
      emitter: { shape: "point", size: 20, rate: 200, start: 1, end: 60, lifetime: 2, lifetimeRandom: 0.3, speed: 400, speedRandom: 0.3, spread: 25, direction: [0, 1, 0], seed: 1, surface: null, max: 5000 },
      look: { size: 4, sizeRandom: 0.3, instance: null, alignToVelocity: true },
      physics: { mass: 0.001, drag: 0.05, bounce: 0.4, friction: 0.2, collide: true }
    },
    field: { type: "turbulence", strength: 2000, direction: [0, -1, 0], radius: 0, size: 80, speed: 0.5 },
    rigid: { type: "active", mass: 1, bounce: 0.3, friction: 0.5, shape: "auto" },
    collider: { bounce: 0.3, friction: 0.5 },
    cloth: { stretch: 1, bend: 0.2, damping: 0.4, mass: 0.3, pin: "none", pinTo: null, thickness: 2, friction: 0.5 },
    rope: { segments: 24, radius: 2, stiffness: 0.1, pinStart: true, pinEnd: false, startTo: null, endTo: null },
    hair: { surface: null, count: 300, length: 40, lengthRandom: 0.3, segments: 8, thickness: 0.6, stiffness: 0.5, curl: 0, seed: 7 }
  };
  const FIELD_TYPES = ["gravity", "wind", "turbulence", "vortex", "radial", "drag"];
  const merge = (base, over) => {
    const out = clone(base);
    for (const [k, v] of Object.entries(over || {})) out[k] = v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k]) ? merge(out[k], v) : v;
    return out;
  };
  const isKind = (o, kind) => o?.primitive === "rig" && o.rig?.kind === kind;
  function hasFx(scene) {
    return (scene || []).some(o => isKind(o, "particles") || isKind(o, "field") || isKind(o, "liquid") || isKind(o, "smoke") || o?.fx?.rigid || o?.fx?.collider || o?.fx?.cloth || o?.fx?.rope || o?.fx?.hair);
  }

  // ---------- collision shapes ----------
  // Spheres stay spheres; everything else uses its oriented bounding box.
  function localBounds(o) {
    const P = o.mesh?.positions;
    if (o.primitive === "mesh" && P?.length) {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { const v = P[i + k] * num(o.dimensions?.[k], 1); if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
      return { center: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], half: [(hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, (hi[2] - lo[2]) / 2] };
    }
    const d = (o.dimensions || [10, 10, 10]).map(v => Math.abs(num(v, 10)));
    return { center: [0, 0, 0], half: [d[0] / 2, d[1] / 2, d[2] / 2] };
  }
  function shapeOf(o, wanted = "auto") {
    const b = localBounds(o);
    const d = b.half;
    const roundish = Math.max(...d) - Math.min(...d) < 0.08 * Math.max(...d);
    const sphere = wanted === "sphere" || (wanted === "auto" && o.primitive === "sphere" && roundish);
    const R = matFromEuler(o.rotation);
    const center = add(o.position || [0, 0, 0], mv(R, b.center));
    return sphere ? { kind: "sphere", center, radius: Math.max(...d), R, offset: b.center } : { kind: "box", center, half: d.map(v => Math.max(0.05, v)), R, offset: b.center };
  }
  // Push point p (radius r) out of a shape. Returns { p, n } or null.
  function pushOut(shape, p, r) {
    if (shape.kind === "sphere") {
      const d = sub(p, shape.center), dist = len(d), min = shape.radius + r;
      if (dist >= min) return null;
      const n = dist > 1e-9 ? mul(d, 1 / dist) : [0, 1, 0];
      return { p: add(shape.center, mul(n, min)), n };
    }
    const q = mtv(shape.R, sub(p, shape.center)), h = shape.half;
    const out = [h[0] + r - Math.abs(q[0]), h[1] + r - Math.abs(q[1]), h[2] + r - Math.abs(q[2])];
    if (out[0] <= 0 || out[1] <= 0 || out[2] <= 0) return null;
    const axis = out[0] < out[1] ? (out[0] < out[2] ? 0 : 2) : (out[1] < out[2] ? 1 : 2);
    const s = q[axis] >= 0 ? 1 : -1, local = q.slice(), nl = [0, 0, 0];
    local[axis] = s * (h[axis] + r); nl[axis] = s;
    return { p: add(shape.center, mv(shape.R, local)), n: mv(shape.R, nl) };
  }

  // ---------- fields ----------
  function fieldsOf(scene) {
    return scene.filter(o => isKind(o, "field") && o.visible !== false).map(o => {
      const f = merge(DEFAULTS.field, o.rig);
      return { id: o.id, type: FIELD_TYPES.includes(f.type) ? f.type : "turbulence", strength: num(f.strength, 0), dir: norm((f.direction || [0, -1, 0]).map(Number)), radius: Math.max(0, num(f.radius, 0)), size: Math.max(1, num(f.size, 80)), speed: num(f.speed, 0.5), pos: (o.position || [0, 0, 0]).map(Number) };
    });
  }
  // Acceleration a field gives a point with velocity v at time t (wind returns its air velocity separately).
  function fieldAccel(f, p, v, t) {
    let k = 1;
    if (f.radius > 0) { k = Math.max(0, 1 - len(sub(p, f.pos)) / f.radius); if (k <= 0) return [0, 0, 0]; }
    switch (f.type) {
      case "gravity": return mul(f.dir, f.strength * k);
      case "wind": return mul(sub(mul(f.dir, f.strength), v), 2 * k); // pulls toward the wind's speed
      case "drag": return mul(v, -f.strength * k * 1e-3);
      case "turbulence": return mul(curlNoise([p[0] / f.size + t * f.speed, p[1] / f.size, p[2] / f.size - t * f.speed * 0.7]), f.strength * k);
      case "vortex": { const r = sub(p, f.pos), axial = mul(f.dir, dot(r, f.dir)), radial = sub(r, axial); return mul(norm(cross(f.dir, radial)), f.strength * k); }
      case "radial": return mul(norm(sub(p, f.pos)), f.strength * k);
      default: return [0, 0, 0];
    }
  }
  function windVelocity(fields, p) {
    let w = [0, 0, 0];
    for (const f of fields) if (f.type === "wind") { const k = f.radius > 0 ? Math.max(0, 1 - len(sub(p, f.pos)) / f.radius) : 1; w = add(w, mul(f.dir, f.strength * k)); }
    return w;
  }

  // ---------- meshes ----------
  // World triangles of an object: the caller may pass meshOf(object) -> { positions, indices } (world).
  function defaultMeshOf(o) {
    if (o.primitive === "mesh" && o.mesh?.positions?.length) {
      const P = o.mesh.positions, out = [];
      for (let i = 0; i < P.length; i += 3) out.push(...toWorld(o, [P[i], P[i + 1], P[i + 2]]));
      return { positions: out, indices: Array.from(o.mesh.indices) };
    }
    // A box for anything else (enough for emission and hair roots on simple shapes).
    const corners = [], idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3];
    for (const [x, y, z] of [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], [-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]]) corners.push(...toWorld(o, [x / 2, y / 2, z / 2]));
    return { positions: corners, indices: idx };
  }
  // Area-weighted random points on a mesh: { tri, b: [u, v], p, n }.
  function samplePoints(mesh, count, random) {
    const P = mesh.positions, I = mesh.indices, areas = [];
    let total = 0;
    for (let t = 0; t + 2 < I.length; t += 3) {
      const a = [P[I[t] * 3], P[I[t] * 3 + 1], P[I[t] * 3 + 2]], b = [P[I[t + 1] * 3], P[I[t + 1] * 3 + 1], P[I[t + 1] * 3 + 2]], c = [P[I[t + 2] * 3], P[I[t + 2] * 3 + 1], P[I[t + 2] * 3 + 2]];
      total += len(cross(sub(b, a), sub(c, a))) / 2; areas.push(total);
    }
    const out = [];
    if (!total) return out;
    for (let i = 0; i < count; i++) {
      const x = random() * total;
      let lo = 0, hi = areas.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (areas[m] < x) lo = m + 1; else hi = m; }
      let u = random(), v = random();
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      out.push(Object.assign({ tri: lo, b: [u, v] }, pointOn(mesh, lo, [u, v])));
    }
    return out;
  }
  function pointOn(mesh, tri, b) {
    const P = mesh.positions, I = mesh.indices, t = tri * 3;
    const a = [P[I[t] * 3], P[I[t] * 3 + 1], P[I[t] * 3 + 2]], q = [P[I[t + 1] * 3], P[I[t + 1] * 3 + 1], P[I[t + 1] * 3 + 2]], c = [P[I[t + 2] * 3], P[I[t + 2] * 3 + 1], P[I[t + 2] * 3 + 2]];
    const w = 1 - b[0] - b[1];
    return { p: [a[0] * w + q[0] * b[0] + c[0] * b[1], a[1] * w + q[1] * b[0] + c[1] * b[1], a[2] * w + q[2] * b[0] + c[2] * b[1]], n: norm(cross(sub(q, a), sub(c, a))) };
  }

  // ---------- rigid bodies ----------
  function makeBody(o) {
    const fx = merge(DEFAULTS.rigid, o.fx.rigid);
    const shape = shapeOf(o, fx.shape);
    const active = fx.type !== "passive";
    const mass = Math.max(1e-6, num(fx.mass, 1));
    let invI;
    if (shape.kind === "sphere") { const I = 0.4 * mass * shape.radius * shape.radius; invI = [1 / I, 1 / I, 1 / I]; }
    else { const [x, y, z] = shape.half.map(h => 2 * h); invI = [12 / (mass * (y * y + z * z)), 12 / (mass * (x * x + z * z)), 12 / (mass * (x * x + y * y))]; }
    return {
      id: o.id, kind: shape.kind, radius: shape.radius, half: shape.half, offset: shape.offset,
      x: shape.center, q: quatFromMat(shape.R), v: [0, 0, 0], w: [0, 0, 0],
      invMass: active ? 1 / mass : 0, invI: active ? invI : [0, 0, 0], active,
      bounce: clamp(num(fx.bounce, 0.3), 0, 1), friction: clamp(num(fx.friction, 0.5), 0, 2), sleep: 0, asleep: false,
      dims: (o.dimensions || [1, 1, 1]).slice()
    };
  }
  function invInertiaWorld(b, R) {
    // R diag(invI) Rᵀ applied to a vector
    return v => mv(R, [b.invI[0] * mtv(R, v)[0], b.invI[1] * mtv(R, v)[1], b.invI[2] * mtv(R, v)[2]]);
  }
  function boxVertices(b, R) {
    const out = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push(add(b.x, mv(R, [sx * b.half[0], sy * b.half[1], sz * b.half[2]])));
    return out;
  }
  // Contacts with the normal pointing from B to A (A gets pushed along n).
  function collideBodies(A, B, RA, RB, out) {
    if (A.kind === "sphere" && B.kind === "sphere") {
      const d = sub(A.x, B.x), dist = len(d), r = A.radius + B.radius;
      if (dist >= r) return;
      const n = dist > 1e-9 ? mul(d, 1 / dist) : [0, 1, 0];
      out.push({ a: A, b: B, n, p: add(B.x, mul(n, B.radius - (r - dist) / 2)), depth: r - dist });
      return;
    }
    if (A.kind === "box" && B.kind === "sphere") { collideBodies(B, A, RB, RA, out.flip = out.flip || []); return; }
    if (A.kind === "sphere" && B.kind === "box") {
      const q = mtv(RB, sub(A.x, B.x)), h = B.half;
      const c = [clamp(q[0], -h[0], h[0]), clamp(q[1], -h[1], h[1]), clamp(q[2], -h[2], h[2])];
      let n, depth, p;
      const d = sub(q, c), dist = len(d);
      if (dist > 1e-9) { if (dist >= A.radius) return; n = mv(RB, mul(d, 1 / dist)); depth = A.radius - dist; p = add(B.x, mv(RB, c)); }
      else { // centre inside the box
        const pen = [h[0] - Math.abs(q[0]), h[1] - Math.abs(q[1]), h[2] - Math.abs(q[2])];
        const ax = pen[0] < pen[1] ? (pen[0] < pen[2] ? 0 : 2) : (pen[1] < pen[2] ? 1 : 2), nl = [0, 0, 0];
        nl[ax] = q[ax] >= 0 ? 1 : -1; n = mv(RB, nl); depth = pen[ax] + A.radius; p = A.x;
      }
      out.push({ a: A, b: B, n, p, depth });
      return;
    }
    boxBox(A, B, RA, RB, out);
  }
  // Box–box: separating axis test, then clip the incident face against the reference face
  // (face axes) or the closest points of the two edges (edge axes).
  function boxBox(A, B, RA, RB, out) {
    const axesA = [col(RA, 0), col(RA, 1), col(RA, 2)], axesB = [col(RB, 0), col(RB, 1), col(RB, 2)];
    const T = sub(A.x, B.x);
    const proj = (box, axes, n) => box.half[0] * Math.abs(dot(axes[0], n)) + box.half[1] * Math.abs(dot(axes[1], n)) + box.half[2] * Math.abs(dot(axes[2], n));
    let best = { depth: Infinity };
    const test = (n, kind, i, j) => {
      const l = len(n);
      if (l < 1e-6) return true;
      n = mul(n, 1 / l);
      const overlap = proj(A, axesA, n) + proj(B, axesB, n) - Math.abs(dot(T, n));
      if (overlap < 0) return false;
      const bias = kind === "edge" ? 1.05 : 1; // prefer face contacts
      if (overlap * bias < best.depth * (best.kind === "edge" ? 1.05 : 1)) best = { depth: overlap, n: dot(T, n) < 0 ? mul(n, -1) : n, kind, i, j };
      return true;
    };
    for (let i = 0; i < 3; i++) if (!test(axesA[i], "faceA", i)) return;
    for (let i = 0; i < 3; i++) if (!test(axesB[i], "faceB", i)) return;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (!test(cross(axesA[i], axesB[j]), "edge", i, j)) return;
    const n = best.n; // from B to A
    if (best.kind === "edge") {
      // Edge of A nearest B and edge of B nearest A.
      const edgeCenter = (box, axes, i, toward) => { let c = box.x.slice(); for (let k = 0; k < 3; k++) if (k !== i) c = add(c, mul(axes[k], box.half[k] * (dot(axes[k], toward) > 0 ? 1 : -1))); return c; };
      const ca = edgeCenter(A, axesA, best.i, mul(n, -1)), cb = edgeCenter(B, axesB, best.j, n);
      const da = axesA[best.i], db = axesB[best.j];
      const r = sub(ca, cb), a = dot(da, db), d1 = dot(da, r), d2 = dot(db, r), den = 1 - a * a;
      let s = den > 1e-9 ? (a * d2 - d1) / den : 0, t = d2 + a * s;
      s = clamp(s, -A.half[best.i], A.half[best.i]); t = clamp(t, -B.half[best.j], B.half[best.j]);
      const pa = add(ca, mul(da, s)), pb = add(cb, mul(db, t));
      out.push({ a: A, b: B, n, p: mul(add(pa, pb), 0.5), depth: best.depth });
      return;
    }
    // Reference face belongs to the box whose face axis won.
    const refIsA = best.kind === "faceA";
    const ref = refIsA ? A : B, inc = refIsA ? B : A, Rref = refIsA ? axesA : axesB, Rinc = refIsA ? axesB : axesA;
    const refN = refIsA ? mul(n, -1) : n; // outward normal of the reference face, toward the incident box
    const ri = best.i;
    // Incident face: the face of `inc` most opposed to refN.
    let fi = 0, fs = 1, most = Infinity;
    for (let k = 0; k < 3; k++) for (const s of [-1, 1]) { const d = dot(mul(Rinc[k], s), refN); if (d < most) { most = d; fi = k; fs = s; } }
    const u = (fi + 1) % 3, v = (fi + 2) % 3, fc = add(inc.x, mul(Rinc[fi], fs * inc.half[fi]));
    let poly = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => add(fc, add(mul(Rinc[u], a * inc.half[u]), mul(Rinc[v], b * inc.half[v]))));
    // Clip against the four side planes of the reference face.
    const refC = ref.x;
    for (const k of [0, 1, 2]) {
      if (k === ri) continue;
      for (const s of [-1, 1]) {
        const pn = mul(Rref[k], s), pd = dot(pn, refC) + ref.half[k];
        const next = [];
        for (let m = 0; m < poly.length; m++) {
          const a = poly[m], b = poly[(m + 1) % poly.length], da = dot(pn, a) - pd, db = dot(pn, b) - pd;
          if (da <= 0) next.push(a);
          if ((da <= 0) !== (db <= 0)) next.push(add(a, mul(sub(b, a), da / (da - db))));
        }
        poly = next;
        if (!poly.length) return;
      }
    }
    const faceD = dot(refN, refC) + ref.half[ri] * Math.abs(dot(Rref[ri], refN));
    for (const p of poly) {
      const depth = faceD - dot(refN, p);
      if (depth > 0) out.push({ a: A, b: B, n, p: refIsA ? p : add(p, mul(refN, depth)), depth });
    }
  }

  // ---------- cloth / rope / hair: shared particle-constraint solver (XPBD) ----------
  function softBody(points, invMass) {
    const n = points.length / 3;
    return { n, x: Float64Array.from(points), p: new Float64Array(points.length), v: new Float64Array(points.length), w: Float64Array.from(invMass), dist: [], tethers: [], target: null };
  }
  function addDistance(sb, i, j, compliance) {
    const dx = sb.x[i * 3] - sb.x[j * 3], dy = sb.x[i * 3 + 1] - sb.x[j * 3 + 1], dz = sb.x[i * 3 + 2] - sb.x[j * 3 + 2];
    sb.dist.push(i, j, Math.hypot(dx, dy, dz), compliance);
  }
  // XPBD (Macklin et al. 2016): each constraint keeps its multiplier λ for the substep, so
  // soft constraints stay as soft as their compliance however many iterations run.
  function solveDistances(sb, dt, lambdas) {
    const P = sb.p, W = sb.w, D = sb.dist;
    for (let k = 0, c = 0; k < D.length; k += 4, c++) {
      const i = D[k] * 3, j = D[k + 1] * 3, rest = D[k + 2], alpha = D[k + 3] / (dt * dt);
      const wi = W[D[k]], wj = W[D[k + 1]], wsum = wi + wj;
      if (wsum <= 0) continue;
      const dx = P[i] - P[j], dy = P[i + 1] - P[j + 1], dz = P[i + 2] - P[j + 2], l = Math.hypot(dx, dy, dz);
      if (l < 1e-9) continue;
      const dl = (-(l - rest) - alpha * lambdas[c]) / (wsum + alpha);
      lambdas[c] += dl;
      const lambda = dl, sx = dx / l * lambda, sy = dy / l * lambda, sz = dz / l * lambda;
      P[i] += sx * wi; P[i + 1] += sy * wi; P[i + 2] += sz * wi;
      P[j] -= sx * wj; P[j + 1] -= sy * wj; P[j + 2] -= sz * wj;
    }
  }
  // Tethers (long-range attachments): a point may be no farther from its pinned anchor than
  // its rest length along the strand. Stops chains from stretching however few iterations run.
  function addTether(sb, anchor, i, maxLen) { sb.tethers.push(anchor, i, maxLen); }
  function solveTethers(sb) {
    const P = sb.p, T = sb.tethers;
    for (let k = 0; k < T.length; k += 3) {
      const a = T[k] * 3, i = T[k + 1] * 3, max = T[k + 2];
      const dx = P[i] - P[a], dy = P[i + 1] - P[a + 1], dz = P[i + 2] - P[a + 2], l = Math.hypot(dx, dy, dz);
      if (l <= max || l < 1e-9) continue;
      const s = max / l;
      P[i] = P[a] + dx * s; P[i + 1] = P[a + 1] + dy * s; P[i + 2] = P[a + 2] + dz * s;
    }
  }
  // One substep: forces, predict, constraints, collisions, velocities.
  function stepSoft(sb, dt, ctx, opts) {
    const { x, p, v, w } = sb;
    for (let i = 0; i < sb.n; i++) {
      const o = i * 3;
      if (w[i] === 0) { const t = sb.target; if (t) { p[o] = t[o]; p[o + 1] = t[o + 1]; p[o + 2] = t[o + 2]; } else { p[o] = x[o]; p[o + 1] = x[o + 1]; p[o + 2] = x[o + 2]; } continue; }
      const pos = [x[o], x[o + 1], x[o + 2]], vel = [v[o], v[o + 1], v[o + 2]];
      let a = [0, -ctx.gravity, 0];
      for (const f of ctx.fields) a = add(a, fieldAccel(f, pos, vel, ctx.t));
      const damp = Math.max(0, 1 - opts.damping * dt);
      v[o] = (vel[0] + a[0] * dt) * damp; v[o + 1] = (vel[1] + a[1] * dt) * damp; v[o + 2] = (vel[2] + a[2] * dt) * damp;
      p[o] = x[o] + v[o] * dt; p[o + 1] = x[o + 1] + v[o + 1] * dt; p[o + 2] = x[o + 2] + v[o + 2] * dt;
    }
    if (opts.aero && opts.tris) aero(sb, opts.tris, ctx, dt);
    if (opts.attract && sb.rest) { // pose attraction (hair keeps its style); lengths are enforced after it
      const k = clamp(opts.attract, 0, 1);
      for (let i = 0; i < sb.n; i++) if (w[i] > 0) for (let c = 0; c < 3; c++) p[i * 3 + c] += (sb.rest[i * 3 + c] - p[i * 3 + c]) * k;
    }
    if (sb.tethers.length) solveTethers(sb);
    const lambdas = sb.lambdas && sb.lambdas.length === sb.dist.length / 4 ? sb.lambdas.fill(0) : (sb.lambdas = new Float64Array(sb.dist.length / 4));
    for (let it = 0; it < (opts.iterations || 1); it++) solveDistances(sb, dt, lambdas);
    // Collisions: ground and colliders, with friction.
    const r = opts.thickness;
    for (let i = 0; i < sb.n; i++) {
      if (w[i] === 0) continue;
      const o = i * 3;
      let q = [p[o], p[o + 1], p[o + 2]], hitN = null;
      if (ctx.ground && q[1] < ctx.groundHeight + r) { q[1] = ctx.groundHeight + r; hitN = [0, 1, 0]; }
      for (const s of ctx.colliders) { if (opts.skip && opts.skip.has(s.id)) continue; const h = pushOut(s, q, r); if (h) { q = h.p; hitN = h.n; } }
      if (hitN) {
        // Friction: remove part of the movement along the surface.
        const move = sub(q, [x[o], x[o + 1], x[o + 2]]), tan = sub(move, mul(hitN, dot(move, hitN)));
        q = sub(q, mul(tan, clamp(opts.friction, 0, 1)));
      }
      p[o] = q[0]; p[o + 1] = q[1]; p[o + 2] = q[2];
    }
    for (let k = 0; k < x.length; k++) { v[k] = (p[k] - x[k]) / dt; x[k] = p[k]; }
  }
  // Wind on cloth: each triangle feels the air moving through it.
  // Quadratic drag on each triangle's face: F = ½ ρ Cd A |vₙ| vₙ n, with air at 1.2 kg/m³ (1.2e-9 kg/mm³).
  function aero(sb, tris, ctx, dt) {
    const { x, v, w } = sb, k = 0.5 * 1.2e-9 * 1.2;
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
      const pa = [x[a], x[a + 1], x[a + 2]], pb = [x[b], x[b + 1], x[b + 2]], pc = [x[c], x[c + 1], x[c + 2]];
      const nn = cross(sub(pb, pa), sub(pc, pa)), area2 = len(nn);
      if (area2 < 1e-9) continue;
      const n = mul(nn, 1 / area2), center = mul(add(add(pa, pb), pc), 1 / 3);
      const wind = windVelocity(ctx.fields, center);
      const vel = mul(add(add([v[a], v[a + 1], v[a + 2]], [v[b], v[b + 1], v[b + 2]]), [v[c], v[c + 1], v[c + 2]]), 1 / 3);
      const vn = dot(sub(wind, vel), n), f = mul(n, k * area2 * 0.5 * Math.abs(vn) * vn / 3);
      for (const i of [tris[t], tris[t + 1], tris[t + 2]]) if (w[i] > 0) { const o = i * 3, s = (sb.airScale || w[i]) * dt * dt; sb.p[o] += f[0] * s; sb.p[o + 1] += f[1] * s; sb.p[o + 2] += f[2] * s; }
    }
  }

  // ---------- display meshes ----------
  const ICO = (() => {
    const t = (1 + Math.sqrt(5)) / 2;
    const v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
    const f = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
    return { v, f };
  })();
  function vertexNormals(P, I) {
    const N = new Array(P.length).fill(0);
    for (let t = 0; t + 2 < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const n = cross([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]);
      for (const o of [a, b, c]) { N[o] += n[0]; N[o + 1] += n[1]; N[o + 2] += n[2]; }
    }
    for (let i = 0; i < N.length; i += 3) { const n = norm([N[i], N[i + 1], N[i + 2]]); N[i] = n[0]; N[i + 1] = n[1]; N[i + 2] = n[2]; }
    return N;
  }
  // Tubes along polylines (ropes, hair). Each strand: array of points.
  function tubeMesh(strands, radius, sides) {
    const P = [], I = [];
    for (const pts of strands) {
      if (pts.length < 2) continue;
      const base = P.length / 3;
      let ref = [0, 1, 0];
      for (let i = 0; i < pts.length; i++) {
        const dir = norm(sub(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]));
        if (Math.abs(dot(ref, dir)) > 0.95) ref = [1, 0, 0];
        const u = norm(cross(dir, ref)), w = cross(dir, u);
        ref = w;
        const r = Array.isArray(radius) ? radius[i] : radius;
        for (let s = 0; s < sides; s++) { const a = (s / sides) * Math.PI * 2; P.push(...add(pts[i], add(mul(u, Math.cos(a) * r), mul(w, Math.sin(a) * r)))); }
      }
      for (let i = 0; i + 1 < pts.length; i++) for (let s = 0; s < sides; s++) {
        const a = base + i * sides + s, b = base + i * sides + (s + 1) % sides, c = a + sides, d = b + sides;
        I.push(a, c, b, b, c, d);
      }
    }
    return { positions: P, indices: I, normals: vertexNormals(P, I) };
  }

  // ---------- the simulation ----------
  // sceneAt(frame) -> scene evaluated at that frame (animation applied). One frame = 1/fps s.
  class Simulation {
    constructor(sceneAt, options = {}) {
      this.sceneAt = sceneAt;
      this.fps = Math.max(1, num(options.fps, 24));
      this.start = Math.round(num(options.start, 1));
      this.meshOf = options.meshOf || defaultMeshOf;
      this.solver = merge(SOLVER_DEFAULTS, options.solver || {});
      this.frames = new Map();
      this.init();
    }
    init() {
      const scene = this.sceneAt(this.start);
      this.startScene = scene;
      this.time = 0;
      this.frame = this.start;
      // Particle systems
      this.systems = scene.filter(o => isKind(o, "particles")).map(o => {
        const s = merge(DEFAULTS.particles, o.rig);
        return { id: o.id, s, random: rng(hashString(o.id) ^ num(s.emitter.seed, 1)), carry: 0, nextId: 0, pos: [], vel: [], age: [], life: [], size: [], pid: [] };
      });
      // Rigid bodies (active and passive) and colliders
      this.bodies = scene.filter(o => o.fx?.rigid && o.primitive !== "rig" && o.visible !== false).map(makeBody);
      this.colliderIds = scene.filter(o => (o.fx?.collider || o.fx?.rigid) && o.primitive !== "rig").map(o => o.id);
      // Cloth
      this.cloths = scene.filter(o => o.fx?.cloth && o.primitive === "mesh" && o.mesh?.positions?.length).map(o => this.makeCloth(o));
      // Ropes and hair
      this.ropes = scene.filter(o => o.fx?.rope).map(o => this.makeRope(o, scene));
      this.hairs = scene.filter(o => o.fx?.hair).map(o => this.makeHair(o, scene)).filter(Boolean);
      // Liquids, smoke and fire
      const F = Fluids();
      this.liquids = F ? scene.filter(o => isKind(o, "liquid") && o.visible !== false).map(o => F.makeLiquid(o, scene, FX)) : [];
      this.smokes = F ? scene.filter(o => isKind(o, "smoke") && o.visible !== false).map(o => F.makeSmoke(o, scene, FX)) : [];
      this.frames.set(this.frame, this.snapshot());
    }
    makeCloth(o) {
      const c = merge(DEFAULTS.cloth, o.fx.cloth);
      const P = o.mesh.positions, I = Array.from(o.mesh.indices), world = [];
      for (let i = 0; i < P.length; i += 3) world.push(...toWorld(o, [P[i], P[i + 1], P[i + 2]]));
      const n = world.length / 3, inv = new Array(n).fill(0);
      // Mass spread over the vertices; pins hold still (or follow pinTo).
      let area = 0;
      for (let t = 0; t + 2 < I.length; t += 3) { const a = I[t] * 3, b = I[t + 1] * 3, d = I[t + 2] * 3; area += len(cross([world[b] - world[a], world[b + 1] - world[a + 1], world[b + 2] - world[a + 2]], [world[d] - world[a], world[d + 1] - world[a + 1], world[d + 2] - world[a + 2]])) / 2; }
      // mass is kilograms per square metre (cotton ≈ 0.15, denim ≈ 0.4); area is in mm².
      const massPer = Math.max(1e-6, num(c.mass, 0.3) * area * 1e-6) / Math.max(1, n);
      // The solver uses equal masses (stiffness then means the same for any weight);
      // the real mass only matters for how hard the air pushes the cloth.
      inv.fill(1);
      const pinned = pinSet(world, c.pin, o);
      for (const i of pinned) inv[i] = 0;
      const sb = softBody(world, inv);
      sb.airScale = 1 / massPer;
      const stretch = clamp(num(c.stretch, 1), 0, 1), bend = clamp(num(c.bend, 0.2), 0, 1);
      const sc = 1e-9 * Math.pow(10, 5 * (1 - stretch)), bc = 1e-7 * Math.pow(10, 4 * (1 - bend));
      const edges = new Map();
      const key = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
      for (let t = 0; t + 2 < I.length; t += 3) {
        const tri = [I[t], I[t + 1], I[t + 2]];
        for (let e = 0; e < 3; e++) {
          const a = tri[e], b = tri[(e + 1) % 3], other = tri[(e + 2) % 3], k = key(a, b);
          if (!edges.has(k)) { edges.set(k, [other]); addDistance(sb, a, b, sc); }
          else { const list = edges.get(k); addDistance(sb, list[0], other, bc); list.push(other); } // bending across the shared edge
        }
      }
      sb.restPinned = Float64Array.from(world);
      return { id: o.id, c, sb, tris: I, pinned, pinTo: c.pinTo || null, pinFrame0: null, area };
    }
    makeRope(o, scene) {
      const r = merge(DEFAULTS.rope, o.fx.rope);
      const src = Array.isArray(r.points) && r.points.length >= 2 ? r.points.map(p => p.map(Number)) : [[0, 100, 0], [200, 100, 0]];
      const seg = clamp(Math.round(num(r.segments, 24)), 2, 200);
      // Resample the rope polyline evenly.
      const lengths = [0];
      for (let i = 1; i < src.length; i++) lengths.push(lengths[i - 1] + len(sub(src[i], src[i - 1])));
      const total = lengths[lengths.length - 1] || 1, pts = [];
      for (let k = 0; k <= seg; k++) {
        const d = (k / seg) * total;
        let i = 1; while (i < src.length - 1 && lengths[i] < d) i++;
        const t = (d - lengths[i - 1]) / ((lengths[i] - lengths[i - 1]) || 1);
        pts.push(...add(src[i - 1], mul(sub(src[i], src[i - 1]), t)));
      }
      const n = seg + 1, inv = new Array(n).fill(1); // equal masses; only their ratios matter here
      if (r.pinStart) inv[0] = 0;
      if (r.pinEnd) inv[n - 1] = 0;
      const sb = softBody(pts, inv);
      const stiff = clamp(num(r.stiffness, 0.1), 0, 1);
      for (let i = 0; i + 1 < n; i++) addDistance(sb, i, i + 1, 1e-8);
      // Bending compliance on a log scale: stiffness 1 = rigid, 0 = floppy.
      for (let i = 0; i + 2 < n; i++) addDistance(sb, i, i + 2, 1e-6 * Math.pow(10, 4 * (1 - stiff)));
      const segLen = k => Math.hypot(pts[k * 3] - pts[k * 3 - 3], pts[k * 3 + 1] - pts[k * 3 - 2], pts[k * 3 + 2] - pts[k * 3 - 1]);
      const along = [0]; for (let k = 1; k < n; k++) along.push(along[k - 1] + segLen(k));
      if (r.pinStart) for (let k = 1; k < n; k++) addTether(sb, 0, k, along[k]);
      if (r.pinEnd) for (let k = 0; k < n - 1; k++) addTether(sb, n - 1, k, along[n - 1] - along[k]);
      // Attachments follow their objects: remember the ends in each object's local frame.
      const attach = (id, point) => { const t = scene.find(x => x.id === id); return t ? { id, local: mtv(matFromEuler(t.rotation), sub(point, t.position || [0, 0, 0])) } : null; };
      return { id: o.id, r, sb, n, start: r.pinStart && r.startTo ? attach(r.startTo, pts.slice(0, 3)) : null, end: r.pinEnd && r.endTo ? attach(r.endTo, pts.slice(-3)) : null };
    }
    makeHair(o, scene) {
      const h = merge(DEFAULTS.hair, o.fx.hair);
      const surface = scene.find(x => x.id === h.surface);
      if (!surface) return null;
      const mesh = this.meshOf(surface), random = rng(num(h.seed, 7));
      const count = clamp(Math.round(num(h.count, 300)), 1, 20000), seg = clamp(Math.round(num(h.segments, 8)), 2, 40);
      const roots = samplePoints(mesh, count, random);
      const pts = [], inv = [], strands = [], restLocal = [];
      const R0 = matFromEuler(surface.rotation), P0 = surface.position || [0, 0, 0];
      for (const root of roots) {
        const L = Math.max(0.1, num(h.length, 40) * (1 - clamp(num(h.lengthRandom, 0.3), 0, 1) * random()));
        const n = root.n, side = norm(cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), side2 = cross(n, side), phase = random() * Math.PI * 2;
        const first = pts.length / 3;
        for (let k = 0; k <= seg; k++) {
          const t = k / seg, curl = num(h.curl, 0) * L * 0.15 * t;
          const p = add(add(root.p, mul(n, L * t)), add(mul(side, Math.cos(phase + t * 9) * curl), mul(side2, Math.sin(phase + t * 9) * curl)));
          pts.push(...p); inv.push(k < 2 ? 0 : 1);
          restLocal.push(mtv(R0, sub(p, P0)));
        }
        strands.push({ first, tri: root.tri, b: root.b });
      }
      const sb = softBody(pts, inv);
      const stiff = clamp(num(h.stiffness, 0.5), 0, 1);
      for (const s of strands) {
        for (let k = 0; k < seg; k++) addDistance(sb, s.first + k, s.first + k + 1, 1e-8);
        for (let k = 0; k + 2 <= seg; k++) addDistance(sb, s.first + k, s.first + k + 2, 1e-6 * Math.pow(10, 4 * (1 - stiff)));
        const segL = Math.hypot(pts[(s.first + 1) * 3] - pts[s.first * 3], pts[(s.first + 1) * 3 + 1] - pts[s.first * 3 + 1], pts[(s.first + 1) * 3 + 2] - pts[s.first * 3 + 2]);
        for (let k = 2; k <= seg; k++) addTether(sb, s.first + 1, s.first + k, segL * (k - 1) * 1.0001);
      }
      return { id: o.id, h, sb, seg, strands, surface: surface.id, restLocal, stiff, topology: mesh.indices.length };
    }

    // Advance by one frame.
    step() {
      const nextFrame = this.frame + 1;
      const scene = this.sceneAt(nextFrame);
      const sub = clamp(Math.round(num(this.solver.substeps, 4)), 1, 32);
      const dtFrame = 1 / this.fps, dt = dtFrame / sub;
      const fields = fieldsOf(scene);
      const byId = new Map(scene.map(o => [o.id, o]));
      const ctx = {
        gravity: num(this.solver.gravity, 9810), ground: this.solver.ground !== false, groundHeight: num(this.solver.groundHeight, 0), fields,
        colliders: this.colliderShapes(byId), t: this.time
      };
      this.updatePins(byId);
      for (let s = 0; s < sub; s++) {
        ctx.t = this.time + s * dt;
        this.stepRigid(dt, ctx, byId);
        ctx.colliders = this.colliderShapes(byId);
        this.stepParticles(dt, ctx, byId, nextFrame, s / sub);
        // Cloth takes smaller steps of its own: stiff fabric needs them to stay unstretched.
        for (const c of this.cloths) for (let k = 0; k < 4; k++) stepSoft(c.sb, dt / 4, ctx, { damping: num(c.c.damping, 0.4), thickness: Math.max(0.1, num(c.c.thickness, 2)), friction: num(c.c.friction, 0.5), iterations: 4, aero: true, tris: c.tris });
        for (const r of this.ropes) stepSoft(r.sb, dt, ctx, { damping: 0.3, thickness: Math.max(0.1, num(r.r.radius, 2)), friction: 0.5, iterations: 24 });
        for (const h of this.hairs) stepSoft(h.sb, dt, ctx, { damping: 1.5, thickness: Math.max(0.05, num(h.h.thickness, 0.6)), friction: 0.3, iterations: 8, attract: h.stiff * 0.08 });
      }
      // Liquids and smoke take their own steps over the whole frame.
      if (this.liquids.length || this.smokes.length) {
        const F = Fluids();
        ctx.colliders = this.colliderShapes(byId);
        ctx.t = this.time;
        ctx.fieldAccel = (p, v) => { let a = [0, 0, 0]; for (const f of fields) if (f.type !== "gravity") a = add(a, fieldAccel(f, p, v, ctx.t)); return a; };
        for (const L of this.liquids) { const o = byId.get(L.id); if (o) L.at = (o.position || L.at).map(Number); F.stepLiquid(L, dtFrame, ctx, nextFrame, FX, o ? matFromEuler(o.rotation) : null); }
        for (const S of this.smokes) F.stepSmoke(S, dtFrame, ctx, nextFrame, scene, FX);
      }
      this.time += dtFrame;
      this.frame = nextFrame;
      this.frames.set(this.frame, this.snapshot());
    }
    advanceTo(frame, budgetMs = Infinity) {
      const t0 = Date.now();
      let done = true;
      while (this.frame < frame) { this.step(); if (Date.now() - t0 > budgetMs) { done = this.frame >= frame; break; } }
      this.lastMs = Date.now() - t0;
      return done;
    }
    stateAt(frame) {
      if (frame <= this.start) return this.frames.get(this.start);
      return this.frames.get(Math.min(Math.round(frame), this.frame));
    }

    // Collision shapes this frame: rigid bodies at their simulated pose, colliders as animated.
    colliderShapes(byId) {
      const out = [];
      for (const b of this.bodies) { const R = matFromQuat(b.q); out.push(b.kind === "sphere" ? { id: b.id, kind: "sphere", center: b.x, radius: b.radius, R } : { id: b.id, kind: "box", center: b.x, half: b.half, R }); }
      for (const id of this.colliderIds) {
        if (this.bodies.some(b => b.id === id)) continue;
        const o = byId.get(id);
        if (o && o.visible !== false) out.push(Object.assign({ id }, shapeOf(o)));
      }
      return out;
    }
    // Pinned cloth vertices, rope ends and hair roots follow what they are attached to.
    updatePins(byId) {
      const follow = (o0, o1, p) => toWorldRigid(o1, mtv(matFromEuler(o0.rotation), sub(p, o0.position || [0, 0, 0])));
      const toWorldRigid = (o, local) => add(mv(matFromEuler(o.rotation), local), o.position || [0, 0, 0]);
      const startById = this.startById || (this.startById = new Map(this.startScene.map(o => [o.id, o])));
      for (const c of this.cloths) {
        const target = Float64Array.from(c.sb.restPinned);
        const ref = c.pinTo ? byId.get(c.pinTo) : byId.get(c.id), ref0 = c.pinTo ? startById.get(c.pinTo) : startById.get(c.id);
        if (ref && ref0) for (const i of c.pinned) { const p = follow(ref0, ref, [target[i * 3], target[i * 3 + 1], target[i * 3 + 2]]); target[i * 3] = p[0]; target[i * 3 + 1] = p[1]; target[i * 3 + 2] = p[2]; }
        c.sb.target = target;
      }
      for (const r of this.ropes) {
        const target = Float64Array.from(r.sb.x);
        for (const [end, index] of [[r.start, 0], [r.end, r.n - 1]]) {
          if (!end) continue;
          const o = byId.get(end.id);
          if (o) { const p = toWorldRigid(o, end.local); target.set(p, index * 3); }
        }
        r.sb.target = target;
      }
      for (const h of this.hairs) {
        const surf = byId.get(h.surface);
        if (!surf) continue;
        const R = matFromEuler(surf.rotation), P = surf.position || [0, 0, 0];
        const rest = new Float64Array(h.sb.x.length);
        for (let i = 0; i < h.restLocal.length; i++) rest.set(add(mv(R, h.restLocal[i]), P), i * 3);
        h.sb.rest = rest;
        h.sb.target = rest; // pinned roots follow the surface
      }
    }

    stepParticles(dt, ctx, byId, frame, frac) {
      for (const sys of this.systems) {
        const s = sys.s, e = s.emitter, ph = s.physics, look = s.look, emitter = byId.get(sys.id);
        if (!emitter) continue;
        // Emit
        const fNow = frame - 1 + frac;
        if (fNow >= num(e.start, 1) - 1 && fNow < num(e.end, 60)) {
          sys.carry += Math.max(0, num(e.rate, 200)) * dt;
          let count = Math.floor(sys.carry);
          sys.carry -= count;
          const max = clamp(Math.round(num(e.max, 5000)), 1, 200000);
          count = Math.min(count, max - sys.pos.length);
          let surfacePts = null;
          if (e.shape === "surface" && e.surface && byId.get(e.surface) && count > 0) surfacePts = samplePoints(this.meshOf(byId.get(e.surface)), count, sys.random);
          const R = matFromEuler(emitter.rotation), axis = norm(mv(R, (e.direction || [0, 1, 0]).map(Number)));
          for (let i = 0; i < count; i++) {
            let p, dir = axis;
            const r = sys.random, size = num(e.size, 20);
            if (surfacePts) { if (!surfacePts[i]) break; p = surfacePts[i].p; dir = surfacePts[i].n; }
            else if (e.shape === "sphere") { let q; do { q = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1]; } while (len(q) > 1); p = add(emitter.position, mul(q, size / 2)); }
            else if (e.shape === "box") p = add(emitter.position, mv(R, [(r() - 0.5) * size, (r() - 0.5) * size, (r() - 0.5) * size]));
            else p = emitter.position.slice();
            // Random direction inside the spread cone.
            const spread = clamp(num(e.spread, 25), 0, 180) * DEG, cosT = 1 - r() * (1 - Math.cos(spread)), sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT)), phi = r() * Math.PI * 2;
            const u = norm(cross(dir, Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), w = cross(dir, u);
            const d = add(mul(dir, cosT), add(mul(u, Math.cos(phi) * sinT), mul(w, Math.sin(phi) * sinT)));
            const speed = num(e.speed, 400) * (1 + (r() * 2 - 1) * clamp(num(e.speedRandom, 0.3), 0, 1));
            const life = Math.max(0.01, num(e.lifetime, 2) * (1 + (r() * 2 - 1) * clamp(num(e.lifetimeRandom, 0.3), 0, 1)));
            const sz = Math.max(0.01, num(look.size, 4) * (1 + (r() * 2 - 1) * clamp(num(look.sizeRandom, 0.3), 0, 1)));
            // Spread births across the substep so streams look continuous.
            const age = r() * dt;
            sys.pos.push(add(p, mul(d, speed * age))); sys.vel.push(mul(d, speed)); sys.age.push(age); sys.life.push(life); sys.size.push(sz); sys.pid.push(sys.nextId++);
          }
        }
        // Move, collide, age
        const bounce = clamp(num(ph.bounce, 0.4), 0, 1), friction = clamp(num(ph.friction, 0.2), 0, 1), drag = Math.max(0, num(ph.drag, 0.05));
        let w = 0;
        for (let i = 0; i < sys.pos.length; i++) {
          sys.age[i] += dt;
          if (sys.age[i] > sys.life[i]) continue;
          let v = sys.vel[i], p = sys.pos[i];
          let a = [0, -ctx.gravity, 0];
          for (const f of ctx.fields) a = add(a, fieldAccel(f, p, v, ctx.t));
          v = mul(add(v, mul(a, dt)), Math.max(0, 1 - drag * dt));
          p = add(p, mul(v, dt));
          if (ph.collide !== false) {
            const r = sys.size[i] / 2;
            const respond = n => { const vn = dot(v, n); if (vn < 0) { const vt = sub(v, mul(n, vn)); v = add(mul(vt, 1 - friction), mul(n, -vn * bounce)); } };
            if (ctx.ground && p[1] < ctx.groundHeight + r) { p[1] = ctx.groundHeight + r; respond([0, 1, 0]); }
            for (const s of ctx.colliders) { const h = pushOut(s, p, r); if (h) { p = h.p; respond(h.n); } }
          }
          sys.pos[w] = p; sys.vel[w] = v; sys.age[w] = sys.age[i]; sys.life[w] = sys.life[i]; sys.size[w] = sys.size[i]; sys.pid[w] = sys.pid[i]; w++;
        }
        for (const key of ["pos", "vel", "age", "life", "size", "pid"]) sys[key].length = w;
      }
    }

    stepRigid(dt, ctx, byId) {
      const bodies = this.bodies;
      if (!bodies.length) return;
      // Passive bodies follow their animation (kinematic).
      for (const b of bodies) {
        if (b.active) continue;
        const o = byId.get(b.id);
        if (!o) continue;
        const shape = shapeOf(o, b.kind);
        const nx = shape.center;
        b.v = mul(sub(nx, b.x), 1 / dt);
        b.x = nx; b.q = quatFromMat(shape.R);
      }
      // Forces
      for (const b of bodies) {
        if (!b.active || b.asleep) continue;
        let a = [0, -ctx.gravity, 0];
        for (const f of ctx.fields) if (f.type !== "turbulence") a = add(a, fieldAccel(f, b.x, b.v, ctx.t));
        b.v = add(b.v, mul(a, dt));
      }
      // Contacts
      const contacts = [];
      const R = new Map(bodies.map(b => [b, matFromQuat(b.q)]));
      if (ctx.ground) for (const b of bodies) {
        if (!b.active) continue;
        const g = ctx.groundHeight;
        if (b.kind === "sphere") { if (b.x[1] - b.radius < g) contacts.push({ a: b, b: null, n: [0, 1, 0], p: [b.x[0], g, b.x[2]], depth: g - (b.x[1] - b.radius) }); }
        else for (const v of boxVertices(b, R.get(b))) if (v[1] < g) contacts.push({ a: b, b: null, n: [0, 1, 0], p: v, depth: g - v[1] });
      }
      for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
        const A = bodies[i], B = bodies[j];
        if (!A.active && !B.active) continue;
        if ((!A.active || A.asleep) && (!B.active || B.asleep)) continue;
        const ra = A.kind === "sphere" ? A.radius : len(A.half), rb = B.kind === "sphere" ? B.radius : len(B.half);
        if (len(sub(A.x, B.x)) > ra + rb) continue;
        const list = [];
        collideBodies(A, B, R.get(A), R.get(B), list);
        for (const c of list) contacts.push(c);
        for (const c of list.flip || []) contacts.push({ a: c.b, b: c.a, n: mul(c.n, -1), p: c.p, depth: c.depth });
      }
      // Wake sleepers touched by moving bodies.
      for (const c of contacts) if (c.b && c.a.asleep !== c.b.asleep) { const moving = c.a.asleep ? c.b : c.a; if (len(moving.v) > 30) { c.a.asleep = c.b.asleep = false; c.a.sleep = c.b.sleep = 0; } }
      // Sequential impulses with accumulated clamping.
      const iw = new Map(bodies.map(b => [b, invInertiaWorld(b, R.get(b))]));
      const velAt = (b, r) => (b ? add(b.v, cross(b.w, r)) : [0, 0, 0]);
      const apply = (b, r, J) => { if (!b || !b.active) return; b.v = add(b.v, mul(J, b.invMass)); b.w = add(b.w, iw.get(b)(cross(r, J))); };
      for (const c of contacts) {
        c.ra = sub(c.p, c.a.x); c.rb = c.b ? sub(c.p, c.b.x) : null;
        const kOf = dir => {
          let k = c.a.active ? c.a.invMass + dot(cross(iw.get(c.a)(cross(c.ra, dir)), c.ra), dir) : 0;
          if (c.b && c.b.active) k += c.b.invMass + dot(cross(iw.get(c.b)(cross(c.rb, dir)), c.rb), dir);
          return k;
        };
        c.kn = kOf(c.n);
        const t1 = norm(cross(c.n, Math.abs(c.n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), t2 = cross(c.n, t1);
        c.t = [t1, t2]; c.kt = [kOf(t1), kOf(t2)];
        const vrel = sub(velAt(c.a, c.ra), velAt(c.b, c.rb)), vn = dot(vrel, c.n);
        const e = Math.max(c.a.bounce, c.b ? c.b.bounce : 0.3);
        c.target = vn < -300 ? -e * vn : 0;
        c.bias = 0.25 / dt * Math.max(0, c.depth - 0.3);
        c.mu = Math.sqrt(c.a.friction * (c.b ? c.b.friction : 0.6));
        c.jn = 0; c.jt = [0, 0];
      }
      for (let it = 0; it < 12; it++) {
        for (const c of contacts) {
          if (c.kn <= 0) continue;
          let vrel = sub(velAt(c.a, c.ra), velAt(c.b, c.rb));
          const vn = dot(vrel, c.n);
          const dj = (Math.max(c.target, c.bias) - vn) / c.kn;
          const old = c.jn; c.jn = Math.max(0, old + dj);
          const J = mul(c.n, c.jn - old);
          apply(c.a, c.ra, J); apply(c.b, c.rb, mul(J, -1));
          vrel = sub(velAt(c.a, c.ra), velAt(c.b, c.rb));
          for (let k = 0; k < 2; k++) {
            if (c.kt[k] <= 0) continue;
            const vt = dot(vrel, c.t[k]), djt = -vt / c.kt[k], lim = c.mu * c.jn, prev = c.jt[k];
            c.jt[k] = clamp(prev + djt, -lim, lim);
            const Jt = mul(c.t[k], c.jt[k] - prev);
            apply(c.a, c.ra, Jt); apply(c.b, c.rb, mul(Jt, -1));
          }
        }
      }
      // Integrate and sleep
      for (const b of bodies) {
        if (!b.active || b.asleep) continue;
        b.w = mul(b.w, Math.max(0, 1 - 0.1 * dt)); // a little rolling resistance
        b.x = add(b.x, mul(b.v, dt));
        b.q = qintegrate(b.q, b.w, dt);
        if (len(b.v) < 15 && len(b.w) < 0.15) { b.sleep += dt; if (b.sleep > 0.5) { b.asleep = true; b.v = [0, 0, 0]; b.w = [0, 0, 0]; } }
        else b.sleep = 0;
      }
    }

    snapshot() {
      return {
        particles: this.systems.map(s => ({ id: s.id, pos: s.pos.map(p => p.slice()), vel: s.vel.map(v => v.slice()), size: s.size.slice(), age: s.age.slice(), life: s.life.slice(), pid: s.pid.slice() })),
        bodies: this.bodies.filter(b => b.active).map(b => ({ id: b.id, x: b.x.slice(), q: b.q.slice(), offset: b.offset })),
        cloths: this.cloths.map(c => ({ id: c.id, x: Float32Array.from(c.sb.x) })),
        ropes: this.ropes.map(r => ({ id: r.id, x: Float32Array.from(r.sb.x) })),
        hairs: this.hairs.map(h => ({ id: h.id, x: Float32Array.from(h.sb.x) })),
        liquids: (this.liquids || []).map(L => Fluids().liquidSnapshot(L)),
        smokes: (this.smokes || []).map(S => Fluids().smokeSnapshot(S))
      };
    }
  }
  // Cloth pin sets, by name, from the rest shape in world space.
  function pinSet(world, pin, o) {
    const n = world.length / 3, out = [];
    if (!pin || pin === "none") return out;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], world[i * 3 + k]); hi[k] = Math.max(hi[k], world[i * 3 + k]); }
    const ext = sub(hi, lo), tol = Math.max(...ext) * 0.01 + 1e-6;
    const near = (i, k, v) => Math.abs(world[i * 3 + k] - v) <= tol;
    // "top": highest edge (or, for a flat sheet, its back edge, -Z).
    const flat = ext[1] < Math.max(ext[0], ext[2]) * 0.05;
    for (let i = 0; i < n; i++) {
      if (pin === "top" && (flat ? near(i, 2, lo[2]) : near(i, 1, hi[1]))) out.push(i);
      else if (pin === "left" && near(i, 0, lo[0])) out.push(i);
      else if (pin === "right" && near(i, 0, hi[0])) out.push(i);
      else if (pin === "back" && near(i, 2, lo[2])) out.push(i);
      else if (pin === "corners" && (near(i, 0, lo[0]) || near(i, 0, hi[0])) && (near(i, 2, lo[2]) || near(i, 2, hi[2])) && (flat || near(i, 1, hi[1]))) out.push(i);
      else if (Array.isArray(pin) && pin.includes(i)) out.push(i);
    }
    return out;
  }

  // ---------- applying results to a scene (for the viewport, renderer, exports) ----------
  // Simulated objects are shown in world space (position 0, rotation 0, size 1).
  const worldObject = (o, mesh, tag) => Object.assign({}, o, { position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [1, 1, 1], primitive: "mesh", mesh, mesh_hash: `fx:${o.id}:${tag}`, fxDisplay: true });
  function applyState(scene, state, frame, options = {}) {
    if (!state) return scene;
    const byId = new Map(scene.map(o => [o.id, o]));
    const replace = new Map(), extra = [];
    for (const b of state.bodies) {
      const o = byId.get(b.id); if (!o) continue;
      const R = matFromQuat(b.q);
      replace.set(b.id, Object.assign({}, o, { position: sub(b.x, mv(R, b.offset || [0, 0, 0])), rotation: eulerFromMat(R) }));
    }
    for (const c of state.cloths) {
      const o = byId.get(c.id); if (!o) continue;
      // Cloth is seen from both sides: a second, reversed copy of every triangle.
      const P1 = Array.from(c.x), I1 = Array.from(o.mesh.indices), N1 = vertexNormals(P1, I1), n = P1.length / 3;
      const P = P1.concat(P1), N = N1.concat(N1.map(v => -v)), I = I1.slice();
      for (let t = 0; t + 2 < I1.length; t += 3) I.push(I1[t] + n, I1[t + 2] + n, I1[t + 1] + n);
      const uvs = o.mesh.uvs ? Array.from(o.mesh.uvs).concat(Array.from(o.mesh.uvs)) : undefined;
      replace.set(c.id, worldObject(o, { positions: P, indices: I, normals: N, uvs }, frame));
    }
    for (const r of state.ropes) {
      const o = byId.get(r.id); if (!o) continue;
      const pts = []; for (let i = 0; i < r.x.length; i += 3) pts.push([r.x[i], r.x[i + 1], r.x[i + 2]]);
      replace.set(r.id, worldObject(o, tubeMesh([pts], Math.max(0.1, num(o.fx.rope.radius, 2)), 8), frame));
    }
    for (const h of state.hairs) {
      const o = byId.get(h.id); if (!o) continue;
      const seg = clamp(Math.round(num(o.fx.hair.segments, 8)), 2, 40), per = seg + 1, strands = [];
      for (let s = 0; s * per * 3 < h.x.length; s++) { const pts = []; for (let k = 0; k < per; k++) { const o3 = (s * per + k) * 3; pts.push([h.x[o3], h.x[o3 + 1], h.x[o3 + 2]]); } strands.push(pts); }
      const r = Math.max(0.02, num(o.fx.hair.thickness, 0.6) / 2);
      replace.set(h.id, worldObject(o, tubeMesh(strands, Array.from({ length: per }, (_, k) => r * (1 - 0.7 * k / (per - 1))), 3), frame));
    }
    for (const p of state.particles) {
      const o = byId.get(p.id); if (!o || o.visible === false || !p.pos.length) continue;
      const look = merge(DEFAULTS.particles.look, o.rig.look);
      const inst = look.instance && byId.get(look.instance) ? options.meshOf?.(Object.assign({}, byId.get(look.instance), { position: [0, 0, 0], rotation: [0, 0, 0] })) : null;
      extra.push(worldObject(Object.assign({}, o, { id: `${o.id}--particles`, name: `${o.name} (particles)`, rig: undefined, material: o.material || { model: "continuum-standard", metalness: 0, roughness: 0.4, emission: 0 }, color: o.color || [0.95, 0.75, 0.35, 1], selectable: false }), particleMesh(p, inst, look), frame));
      if (look.instance && inst) replace.set(look.instance, Object.assign({}, byId.get(look.instance), { visible: false }));
    }
    const F = (state.liquids?.length || state.smokes?.length) ? Fluids() : null;
    for (const L of state.liquids || []) {
      const o = byId.get(L.id); if (!o || o.visible === false || !L.n || !F) continue;
      const mesh = cachedMesh(L, () => F.liquidMesh(L.x, L.n, L.d));
      if (!mesh.indices.length) continue;
      extra.push(worldObject(Object.assign({}, o, { id: `${o.id}--liquid`, name: `${o.name} (liquid)`, rig: undefined, material: o.material || { model: "continuum-standard", metalness: 0, roughness: 0.05, emission: 0 }, color: o.color || [0.35, 0.62, 0.95, 1], selectable: false }), mesh, frame));
      const fill = o.rig?.source === "object" ? o.rig.object : null;
      if (fill && byId.get(fill)) replace.set(fill, Object.assign({}, byId.get(fill), { visible: false }));
    }
    for (const S of state.smokes || []) {
      const o = byId.get(S.id); if (!o || o.visible === false || !F) continue;
      const meshes = cachedMesh(S, () => F.smokeMeshes(S, num(o.rig?.threshold, 0.12)));
      if (meshes.smoke?.indices.length) extra.push(worldObject(Object.assign({}, o, { id: `${o.id}--smoke`, name: `${o.name} (smoke)`, rig: undefined, material: { model: "continuum-standard", metalness: 0, roughness: 1, emission: 0 }, color: o.rig?.color || (S.fire ? [0.28, 0.27, 0.27, 1] : [0.72, 0.74, 0.78, 1]), selectable: false }), meshes.smoke, frame));
      if (meshes.flame?.indices.length) extra.push(worldObject(Object.assign({}, o, { id: `${o.id}--flame`, name: `${o.name} (flame)`, rig: undefined, material: { model: "continuum-standard", metalness: 0, roughness: 1, emission: 1.2 }, color: o.rig?.flameColor || [1, 0.38, 0.06, 1], selectable: false }), meshes.flame, frame));
    }
    const out = scene.map(o => replace.get(o.id) || o);
    return out.concat(extra);
  }
  // Surfaces of liquids and smoke are built from a frame's state when shown; keep the last few
  // (keyed by the state object, so a new simulation never shows an old surface).
  const MESH_CACHE = new Map();
  function cachedMesh(key, make) {
    if (MESH_CACHE.has(key)) return MESH_CACHE.get(key);
    const value = make();
    MESH_CACHE.set(key, value);
    if (MESH_CACHE.size > 24) MESH_CACHE.delete(MESH_CACHE.keys().next().value);
    return value;
  }
  // One mesh for all particles: small spheres, or copies of the instance shape.
  function particleMesh(p, inst, look) {
    const P = [], I = [], N = [];
    const shape = inst ? { v: [], f: Array.from(inst.indices) } : ICO;
    let instPts = null, instCenter = [0, 0, 0], instScale = 1;
    if (inst) {
      instPts = []; for (let i = 0; i < inst.positions.length; i += 3) instPts.push([inst.positions[i], inst.positions[i + 1], inst.positions[i + 2]]);
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const q of instPts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
      instCenter = mul(add(lo, hi), 0.5); instScale = 1 / Math.max(1e-6, Math.max(...sub(hi, lo)));
    }
    for (let i = 0; i < p.pos.length; i++) {
      const base = P.length / 3, s = p.size[i], c = p.pos[i];
      if (instPts) {
        // Align the instance's +Y with the velocity when asked.
        let R = null;
        if (look.alignToVelocity !== false && len(p.vel[i]) > 1e-3) { const y = norm(p.vel[i]), x = norm(cross(y, Math.abs(y[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), z = cross(x, y); R = [[x[0], y[0], z[0]], [x[1], y[1], z[1]], [x[2], y[2], z[2]]]; }
        for (const q of instPts) { let l = mul(sub(q, instCenter), s * instScale); if (R) l = mv(R, l); P.push(...add(c, l)); }
      } else for (const v of ICO.v) { P.push(c[0] + v[0] * s / 2, c[1] + v[1] * s / 2, c[2] + v[2] * s / 2); N.push(...v); }
      for (const f of shape.f) I.push(base + f);
    }
    return { positions: P, indices: I, normals: instPts ? vertexNormals(P, I) : N };
  }

  // Rigid bodies → transform keys, one per frame (for export, editing, and dropping the solver).
  function bakeRigidKeys(sim, from, to) {
    sim.advanceTo(to);
    const keys = new Map();
    for (let f = from; f <= to; f++) {
      const st = sim.stateAt(f);
      for (const b of st.bodies) {
        const R = matFromQuat(b.q), p = sub(b.x, mv(R, b.offset || [0, 0, 0])), r = eulerFromMat(R);
        if (!keys.has(b.id)) keys.set(b.id, []);
        keys.get(b.id).push({ t: f, values: { tx: p[0], ty: p[1], tz: p[2], rx: r[0], ry: r[1], rz: r[2] } });
      }
    }
    // Keep rotations continuous (no 359° → -1° jumps).
    for (const list of keys.values()) for (let i = 1; i < list.length; i++) for (const ch of ["rx", "ry", "rz"]) {
      let v = list[i].values[ch]; const prev = list[i - 1].values[ch];
      while (v - prev > 180) v -= 360; while (v - prev < -180) v += 360;
      list[i].values[ch] = v;
    }
    return keys;
  }

  // A flat grid (for cloth) covering an object's X–Z footprint, in its local unit space.
  function gridMesh(resX, resZ) {
    const P = [], I = [], UV = [];
    for (let j = 0; j <= resZ; j++) for (let i = 0; i <= resX; i++) { P.push(i / resX - 0.5, 0, j / resZ - 0.5); UV.push(i / resX, 1 - j / resZ); }
    for (let j = 0; j < resZ; j++) for (let i = 0; i < resX; i++) {
      const a = j * (resX + 1) + i, b = a + 1, c = a + resX + 1, d = c + 1;
      if ((i + j) % 2) I.push(a, c, b, b, c, d); else I.push(a, c, d, a, d, b);
    }
    return { positions: P, indices: I, uvs: UV, normals: P.map((_, k) => (k % 3 === 1 ? 1 : 0)) };
  }

  const FX = {
    VERSION: "1.1.0", DEFAULTS, SOLVER_DEFAULTS, FIELD_TYPES,
    Simulation, hasFx, applyState, bakeRigidKeys, gridMesh, tubeMesh, fieldsOf, fieldAccel, curlNoise, shapeOf, pushOut, samplePoints, merge,
    matFromEuler, eulerFromMat, quatFromMat, matFromQuat, toWorld, defaultMeshOf, pinSet
  };
  if (typeof module === "object" && module.exports) module.exports = FX;
  root.ContinuumFXKernel = FX;
})(typeof window !== "undefined" ? window : globalThis);
