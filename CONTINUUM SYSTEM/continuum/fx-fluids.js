"use strict";
/*
 * Continuum FX fluids: liquids, smoke and fire. Pure (no DOM): runs in the page,
 * in workers and in Node tests. Driven by fx-kernel.js's Simulation.
 *
 * Units: millimetres, seconds. Gravity comes from the solver (9810 mm/s² down).
 *
 * Liquid  rig { kind: "liquid", source, size, spacing, viscosity, tension, ... }
 *   Position-based fluids (Macklin & Müller 2013): incompressibility as a density
 *   constraint solved a few times per step, XSPH viscosity, and cohesion + curvature
 *   surface tension (Akinci et al. 2013). Particles collide with the ground, colliders,
 *   rigid bodies and an optional tank. The visible surface is rebuilt every frame.
 * Smoke   rig { kind: "smoke", size, resolution, source, fuel, ... }  (fuel > 0 = fire)
 *   Stable fluids on a grid (Stam 1999): semi-Lagrangian advection, pressure projection,
 *   buoyancy from heat, vorticity confinement, and fuel that burns into heat and smoke.
 *   Colliders and rigid bodies block the flow; wind and turbulence fields push it.
 *
 * The results are deterministic, so only settings are saved.
 */
(function (root) {
  const Fillet = root.ContinuumFillet || (typeof require === "function" ? require("./fillet-engine.js") : null);
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const clone = v => JSON.parse(JSON.stringify(v));

  const DEFAULTS = {
    liquid: {
      source: "box",          // box | sphere | object (fill an object's shape) | nozzle (pour)
      size: [60, 60, 60],     // box / sphere size, or nozzle diameter (size[0])
      object: null,           // the object to fill when source is "object"
      spacing: 5,             // particle spacing (mm): smaller = more detail, slower
      start: 1, end: 48,      // nozzle: frames it pours
      speed: 400,             // nozzle: mm/s
      direction: [0, -1, 0],  // nozzle direction
      viscosity: 0.05,        // 0 water … 1 honey
      tension: 0.4,           // surface tension 0 … 1
      tank: null,             // [w, h, d]: keep the liquid inside a box centred on the liquid
      max: 12000,
      iterations: 4
    },
    smoke: {
      size: [200, 300, 200],  // the box the smoke lives in (mm), centred on the smoke object
      resolution: 32,         // cells along the longest side (16 … 96)
      source: null,           // emit from inside this object; none = a ball at the bottom
      sourceRadius: 20,
      density: 1,             // smoke emitted per second
      temperature: 1,         // heat emitted per second
      fuel: 0,                // fuel emitted per second (more than 0 makes fire)
      start: 1, end: 96,
      buoyancy: 1,            // how hard heat rises
      weight: 0.2,            // how hard thick smoke sinks
      vorticity: 0.35,        // curl detail
      dissipation: 0.15,      // smoke fading per second
      cooling: 1.2,           // heat lost per second
      burnRate: 3,            // fuel burned per second
      flameHeat: 2,           // heat from burning one unit of fuel
      smokeFromFire: 0.6,     // smoke from burning one unit of fuel
      threshold: 0.12         // the visible surface of the smoke
    }
  };
  const merge = (base, over) => {
    const out = clone(base);
    for (const [k, v] of Object.entries(over || {})) out[k] = v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k]) ? merge(out[k], v) : v;
    return out;
  };
  const isKind = (o, kind) => o?.primitive === "rig" && o.rig?.kind === kind;
  const hasFluids = scene => (scene || []).some(o => isKind(o, "liquid") || isKind(o, "smoke"));

  // ---------- SPH kernels (h = support radius) ----------
  // Normalising constants depend only on h; cache the last one (one liquid usually uses one h).
  let kH = -1, k6 = 0, kS = 0, kH2 = 0;
  const setH = h => { if (h !== kH) { kH = h; kH2 = h * h; k6 = 315 / (64 * Math.PI * h ** 9); kS = -45 / (Math.PI * h ** 6); } };
  const poly6 = (r2, h) => { setH(h); const d = kH2 - r2; return d > 0 ? k6 * d * d * d : 0; };
  const spikyGrad = (r, h) => { setH(h); const d = h - r; return d > 0 && r > 1e-9 ? kS * d * d / r : 0; }; // times (pi - pj)
  // Akinci cohesion spline.
  let cH = -1, cK = 0, cH6 = 0;
  function cohesionC(r, h) {
    if (r >= h || r <= 0) return 0;
    if (h !== cH) { cH = h; cK = 32 / (Math.PI * h ** 9); cH6 = h ** 6 / 64; }
    const k = cK;
    if (2 * r > h) { const a = (h - r) * r; return k * a * a * a; }
    const a = (h - r) * r; return k * (2 * a * a * a - cH6);
  }

  // ---------- neighbour grid ----------
  // Counting sort of particles into hashed cells of size h.
  function buildGrid(P, n, h, grid) {
    const size = grid?.size || 1 << Math.max(10, Math.ceil(Math.log2(n * 2 + 1)));
    const g = grid && grid.size === size && grid.order.length >= n ? grid : { size, start: new Int32Array(size + 1), order: new Int32Array(Math.max(n, 16) * 2), cell: new Int32Array(Math.max(n, 16) * 2) };
    g.h = h; g.start.fill(0);
    const mask = size - 1;
    for (let i = 0; i < n; i++) {
      const c = hashCell(Math.floor(P[i * 3] / h), Math.floor(P[i * 3 + 1] / h), Math.floor(P[i * 3 + 2] / h)) & mask;
      g.cell[i] = c; g.start[c + 1]++;
    }
    for (let c = 0; c < size; c++) g.start[c + 1] += g.start[c];
    const fill = g.start.slice(0, size);
    for (let i = 0; i < n; i++) g.order[fill[g.cell[i]]++] = i;
    return g;
  }
  const SEEN = new Int32Array(27);
  const hashCell = (x, y, z) => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0;
  // Neighbour lists (CSR) within h. Hash collisions are filtered by distance.
  function neighbours(P, n, g, out) {
    const h = g.h, h2 = h * h, mask = g.size - 1;
    const start = out?.start && out.start.length >= n + 1 ? out.start : new Int32Array(n + 1);
    let list = out?.list || new Int32Array(n * 40), count = 0;
    for (let i = 0; i < n; i++) {
      start[i] = count;
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      const cx = Math.floor(x / h), cy = Math.floor(y / h), cz = Math.floor(z / h);
      let sc = 0; const seen = SEEN;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const c = hashCell(cx + dx, cy + dy, cz + dz) & mask;
        let dup = false;
        for (let m = 0; m < sc; m++) if (seen[m] === c) { dup = true; break; }
        if (dup) continue;
        seen[sc++] = c;
        for (let k = g.start[c]; k < g.start[c + 1]; k++) {
          const j = g.order[k];
          if (j === i) continue;
          const ex = P[j * 3] - x, ey = P[j * 3 + 1] - y, ez = P[j * 3 + 2] - z;
          if (ex * ex + ey * ey + ez * ez >= h2) continue;
          if (count >= list.length) { const bigger = new Int32Array(list.length * 2); bigger.set(list); list = bigger; }
          list[count++] = j;
        }
      }
    }
    start[n] = count;
    return { start, list };
  }

  // ---------- liquids ----------
  function inside(shape, p) {
    if (shape.kind === "sphere") { const d = [p[0] - shape.center[0], p[1] - shape.center[1], p[2] - shape.center[2]]; return Math.hypot(d[0], d[1], d[2]) <= shape.radius; }
    const R = shape.R, d = [p[0] - shape.center[0], p[1] - shape.center[1], p[2] - shape.center[2]];
    for (let k = 0; k < 3; k++) { const q = R[0][k] * d[0] + R[1][k] * d[1] + R[2][k] * d[2]; if (Math.abs(q) > shape.half[k]) return false; }
    return true;
  }
  // Fill a region with a jittered-free cubic lattice; returns flat positions.
  function latticeIn(lo, hi, d, test) {
    const out = [];
    for (let z = lo[2] + d / 2; z <= hi[2] - d / 2 + 1e-9; z += d)
      for (let y = lo[1] + d / 2; y <= hi[1] - d / 2 + 1e-9; y += d)
        for (let x = lo[0] + d / 2; x <= hi[0] - d / 2 + 1e-9; x += d) if (!test || test([x, y, z])) out.push(x, y, z);
    return out;
  }
  function makeLiquid(o, scene, FX) {
    const s = merge(DEFAULTS.liquid, o.rig);
    const d = clamp(num(s.spacing, 4), 0.5, 200), h = 2 * d;
    const max = clamp(Math.round(num(s.max, 12000)), 10, 200000);
    const at = (o.position || [0, 0, 0]).map(Number), size = (Array.isArray(s.size) ? s.size : [60, 60, 60]).map(v => Math.max(d, Math.abs(num(v, 60))));
    let initial = [];
    if (s.source === "box") initial = latticeIn([at[0] - size[0] / 2, at[1] - size[1] / 2, at[2] - size[2] / 2], [at[0] + size[0] / 2, at[1] + size[1] / 2, at[2] + size[2] / 2], d);
    else if (s.source === "sphere") { const r = size[0] / 2; initial = latticeIn(at.map(v => v - r), at.map(v => v + r), d, p => Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]) <= r - d / 2); }
    else if (s.source === "object") {
      const t = scene.find(x => x.id === s.object);
      if (t) {
        const shape = FX.shapeOf(t), ext = shape.kind === "sphere" ? [shape.radius, shape.radius, shape.radius] : shape.half.map((v, k) => Math.abs(shape.R[0][k]) * 0 + v);
        const reach = Math.hypot(...ext);
        initial = latticeIn(shape.center.map(v => v - reach), shape.center.map(v => v + reach), d, p => inside(shape, p));
      }
    }
    if (initial.length / 3 > max) initial.length = max * 3;
    const L = {
      id: o.id, s, d, h, max, at, size,
      x: new Float64Array(max * 3), v: new Float64Array(max * 3), p: new Float64Array(max * 3), n: initial.length / 3,
      lambda: new Float64Array(max), carry: 0, grid: null, nb: null,
      fill: s.source === "object" ? s.object : null
    };
    L.x.set(initial);
    // Rest density: the kernel sum at the centre of a full lattice (so a still fill neither swells nor shrinks).
    let rho0 = poly6(0, h);
    const k = Math.ceil(h / d);
    for (let a = -k; a <= k; a++) for (let b = -k; b <= k; b++) for (let c = -k; c <= k; c++) { if (!a && !b && !c) continue; rho0 += poly6((a * a + b * b + c * c) * d * d, h); }
    L.rho0 = rho0;
    L.wq = poly6((0.2 * h) ** 2, h);
    // Walls count as fluid: the density and push of a half-space of lattice particles behind a
    // wall, by distance s from it (Akinci-style boundary handling). Without it liquid packs
    // against the floor and walls and loses volume.
    const T = 64, wallRho = new Float64Array(T + 1), wallGrad = new Float64Array(T + 1);
    for (let t = 0; t <= T; t++) {
      const sd = (t / T) * h;
      let rho = 0, grad = 0;
      for (let m = 0; m <= k; m++) {
        const nz = sd + d / 2 + m * d;
        if (nz >= h) break;
        for (let a = -k; a <= k; a++) for (let b = -k; b <= k; b++) {
          const r2 = nz * nz + (a * a + b * b) * d * d;
          if (r2 >= h * h) continue;
          rho += poly6(r2, h);
          grad += -spikyGrad(Math.sqrt(r2), h) * nz; // push along the wall normal
        }
      }
      wallRho[t] = rho; wallGrad[t] = grad;
    }
    L.wallRho = wallRho; L.wallGrad = wallGrad; L.wallStep = h / T;
    return L;
  }
  // Emit from a nozzle: a disc of particles moving along the direction.
  function emitNozzle(L, dt, frame, R) {
    const s = L.s;
    if (s.source !== "nozzle" || frame < num(s.start, 1) || frame > num(s.end, 48)) return;
    const speed = Math.max(1, num(s.speed, 400)), d = L.d;
    let dir = (s.direction || [0, -1, 0]).map(Number);
    if (R) dir = [R[0][0] * dir[0] + R[0][1] * dir[1] + R[0][2] * dir[2], R[1][0] * dir[0] + R[1][1] * dir[1] + R[1][2] * dir[2], R[2][0] * dir[0] + R[2][1] * dir[1] + R[2][2] * dir[2]];
    const l = Math.hypot(dir[0], dir[1], dir[2]) || 1; dir = dir.map(v => v / l);
    // A layer every time the stream has moved one spacing.
    L.carry += speed * dt / d;
    const u = Math.abs(dir[1]) < 0.9 ? [dir[2], 0, -dir[0]] : [0, dir[2], -dir[1]], ul = Math.hypot(...u) || 1;
    const e1 = u.map(v => v / ul), e2 = [dir[1] * e1[2] - dir[2] * e1[1], dir[2] * e1[0] - dir[0] * e1[2], dir[0] * e1[1] - dir[1] * e1[0]];
    const r = Math.max(d / 2, num(L.size[0], 20) / 2);
    while (L.carry >= 1) {
      L.carry -= 1;
      const back = L.carry * d; // spread layers along the step
      for (let a = -r; a <= r + 1e-9; a += d) for (let b = -r; b <= r + 1e-9; b += d) {
        if (a * a + b * b > r * r || L.n >= L.max) continue;
        const i = L.n++;
        for (let k = 0; k < 3; k++) { L.x[i * 3 + k] = L.at[k] + e1[k] * a + e2[k] * b + dir[k] * back; L.v[i * 3 + k] = dir[k] * speed; }
      }
    }
  }
  // Walls within reach of a particle: [distance, nx, ny, nz] (normal into the liquid).
  function wallsNear(L, x, y, z, ctx, out) {
    out.length = 0;
    const h = L.h;
    if (ctx.ground) { const sd = y - ctx.groundHeight; if (sd < h) out.push(Math.max(0, sd), 0, 1, 0); }
    if (Array.isArray(L.s.tank)) for (const k of [0, 2]) {
      const half = Math.abs(num(L.s.tank[k], 100)) / 2, v = k === 0 ? x : z;
      const a = v - (L.at[k] - half), b = (L.at[k] + half) - v;
      if (a < h) out.push(Math.max(0, a), k === 0 ? 1 : 0, 0, k === 2 ? 1 : 0);
      if (b < h) out.push(Math.max(0, b), k === 0 ? -1 : 0, 0, k === 2 ? -1 : 0);
    }
    for (const sh of ctx.colliders) {
      if (sh.kind === "sphere") {
        const ex = x - sh.center[0], ey = y - sh.center[1], ez = z - sh.center[2], r = Math.hypot(ex, ey, ez), sd = r - sh.radius;
        if (sd < h && r > 1e-9) out.push(Math.max(0, sd), ex / r, ey / r, ez / r);
        continue;
      }
      const R = sh.R, e = [x - sh.center[0], y - sh.center[1], z - sh.center[2]], q = [0, 0, 0];
      for (let c = 0; c < 3; c++) q[c] = R[0][c] * e[0] + R[1][c] * e[1] + R[2][c] * e[2];
      const o = [Math.abs(q[0]) - sh.half[0], Math.abs(q[1]) - sh.half[1], Math.abs(q[2]) - sh.half[2]];
      const outside = Math.hypot(Math.max(o[0], 0), Math.max(o[1], 0), Math.max(o[2], 0));
      if (outside >= h) continue;
      let nl;
      if (outside > 1e-9) nl = [Math.max(o[0], 0) * Math.sign(q[0]) / outside, Math.max(o[1], 0) * Math.sign(q[1]) / outside, Math.max(o[2], 0) * Math.sign(q[2]) / outside];
      else { const ax = o[0] > o[1] ? (o[0] > o[2] ? 0 : 2) : (o[1] > o[2] ? 1 : 2); nl = [0, 0, 0]; nl[ax] = Math.sign(q[ax]) || 1; }
      out.push(outside, R[0][0] * nl[0] + R[0][1] * nl[1] + R[0][2] * nl[2], R[1][0] * nl[0] + R[1][1] * nl[1] + R[1][2] * nl[2], R[2][0] * nl[0] + R[2][1] * nl[1] + R[2][2] * nl[2]);
    }
    return out;
  }
  const wallLookup = (table, L, sd) => { const t = Math.min(table.length - 1, sd / L.wallStep), i = Math.floor(t), f = t - i; return i + 1 < table.length ? table[i] * (1 - f) + table[i + 1] * f : table[i]; };
  function collideLiquid(L, i, ctx, FX) {
    const P = L.p, r = L.d / 2;
    let p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    if (ctx.ground && p[1] < ctx.groundHeight + r) p[1] = ctx.groundHeight + r;
    for (const shape of ctx.colliders) { const hit = FX.pushOut(shape, p, r); if (hit) p = hit.p; }
    if (Array.isArray(L.s.tank)) {
      for (let k = 0; k < 3; k++) {
        const half = Math.abs(num(L.s.tank[k], 100)) / 2, lo = L.at[k] - half + r, hi = L.at[k] + half - r;
        if (k === 1 && !(ctx.ground && L.at[1] - half < ctx.groundHeight)) p[1] = Math.max(p[1], lo);
        else if (k !== 1) p[k] = clamp(p[k], lo, hi);
        if (k === 1) p[1] = Math.min(p[1], hi + 10 * L.d); // open top: splashes may leave a little
      }
    }
    P[i * 3] = p[0]; P[i * 3 + 1] = p[1]; P[i * 3 + 2] = p[2];
  }
  // One frame of liquid. Substeps are chosen so nothing moves more than about half a spacing per step.
  function stepLiquid(L, dtFrame, ctx, frame, FX, emitterR) {
    let vmax = 0;
    for (let i = 0; i < L.n * 3; i++) vmax = Math.max(vmax, Math.abs(L.v[i]));
    vmax = Math.max(vmax + ctx.gravity * dtFrame, num(L.s.speed, 0) * (L.s.source === "nozzle" ? 1 : 0));
    // Gravity squeezes a column by about g·dt² per step: keep that small next to the spacing.
    const steps = clamp(Math.max(Math.ceil(vmax * dtFrame / (0.45 * L.d)), Math.ceil(dtFrame * Math.sqrt(ctx.gravity / (0.06 * L.d)))), 2, 80), dt = dtFrame / steps;
    for (let s = 0; s < steps; s++) { emitNozzle(L, dt, frame, emitterR); substepLiquid(L, dt, ctx, FX); }
  }
  function substepLiquid(L, dt, ctx, FX) {
    const n = L.n;
    if (!n) return;
    const X = L.x, V = L.v, P = L.p, h = L.h, rho0 = L.rho0, lam = L.lambda;
    // Predict
    for (let i = 0; i < n; i++) {
      let ax = 0, ay = -ctx.gravity, az = 0;
      if (ctx.fields.length) { const a = ctx.fieldAccel([X[i * 3], X[i * 3 + 1], X[i * 3 + 2]], [V[i * 3], V[i * 3 + 1], V[i * 3 + 2]]); ax += a[0]; ay += a[1]; az += a[2]; }
      V[i * 3] += ax * dt; V[i * 3 + 1] += ay * dt; V[i * 3 + 2] += az * dt;
      P[i * 3] = X[i * 3] + V[i * 3] * dt; P[i * 3 + 1] = X[i * 3 + 1] + V[i * 3 + 1] * dt; P[i * 3 + 2] = X[i * 3 + 2] + V[i * 3 + 2] * dt;
      collideLiquid(L, i, ctx, FX);
    }
    L.grid = buildGrid(P, n, h, L.grid);
    const nb = L.nb = neighbours(P, n, L.grid, L.nb), st = nb.start, list = nb.list;
    const iters = clamp(Math.round(num(L.s.iterations, 3)), 1, 10);
    const dp = new Float64Array(n * 3), walls = [], wallCache = new Array(n);
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < n; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        let rho = poly6(0, h), gx = 0, gy = 0, gz = 0, g2 = 0;
        for (let k = st[i]; k < st[i + 1]; k++) {
          const j = list[k], ex = x - P[j * 3], ey = y - P[j * 3 + 1], ez = z - P[j * 3 + 2], r2 = ex * ex + ey * ey + ez * ez, r = Math.sqrt(r2);
          rho += poly6(r2, h);
          const w = spikyGrad(r, h) / rho0;
          gx += w * ex; gy += w * ey; gz += w * ez; g2 += w * w * r2;
        }
        wallsNear(L, x, y, z, ctx, walls);
        for (let m = 0; m < walls.length; m += 4) {
          rho += wallLookup(L.wallRho, L, walls[m]);
          const gw = wallLookup(L.wallGrad, L, walls[m]) / rho0; // pushes along +normal
          gx -= gw * walls[m + 1]; gy -= gw * walls[m + 2]; gz -= gw * walls[m + 3];
        }
        wallCache[i] = walls.slice();
        const C = Math.max(0, rho / rho0 - 1); // only push apart: a free surface never pulls inward
        lam[i] = -C / (g2 + gx * gx + gy * gy + gz * gz + 1e-6 / (h * h));
      }
      for (let i = 0; i < n; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        let ax = 0, ay = 0, az = 0;
        for (let k = st[i]; k < st[i + 1]; k++) {
          const j = list[k];
          let ex = x - P[j * 3], ey = y - P[j * 3 + 1], ez = z - P[j * 3 + 2], r2 = ex * ex + ey * ey + ez * ez;
          if (r2 < 1e-6 * h * h) { // on top of each other (pressed into a corner): part them along a fixed direction
            const s = i < j ? 1 : -1, a = ((i * 7 + j * 13) % 360) * Math.PI / 180;
            ex = s * Math.cos(a) * 0.01 * h; ey = s * 0.004 * h; ez = s * Math.sin(a) * 0.01 * h; r2 = ex * ex + ey * ey + ez * ez;
          }
          const r = Math.sqrt(r2);
          const corr = -0.0005 * (poly6(r2, h) / L.wq) ** 4; // keeps particles from clumping (tensile instability)
          const w = (lam[i] + lam[j] + corr) * spikyGrad(r, h) / rho0;
          ax += w * ex; ay += w * ey; az += w * ez;
        }
        const wl = wallCache[i];
        for (let m = 0; wl && m < wl.length; m += 4) {
          const gw = wallLookup(L.wallGrad, L, wl[m]) / rho0;
          ax -= lam[i] * gw * wl[m + 1]; ay -= lam[i] * gw * wl[m + 2]; az -= lam[i] * gw * wl[m + 3];
        }
        dp[i * 3] = ax; dp[i * 3 + 1] = ay; dp[i * 3 + 2] = az;
      }
      for (let i = 0; i < n; i++) { P[i * 3] += dp[i * 3]; P[i * 3 + 1] += dp[i * 3 + 1]; P[i * 3 + 2] += dp[i * 3 + 2]; collideLiquid(L, i, ctx, FX); }
    }
    // Velocity from the corrected positions
    for (let i = 0; i < n * 3; i++) V[i] = (P[i] - X[i]) / dt;
    // XSPH viscosity and surface tension (cohesion + curvature)
    const visc = clamp(num(L.s.viscosity, 0.05), 0, 1), tension = clamp(num(L.s.tension, 0.4), 0, 2);
    const dv = new Float64Array(n * 3);
    if (visc > 0 || tension > 0) {
      // Surface normals (scaled by h) for the curvature term.
      const N = new Float64Array(n * 3);
      if (tension > 0) for (let i = 0; i < n; i++) {
        let nx = 0, ny = 0, nz = 0;
        for (let k = st[i]; k < st[i + 1]; k++) {
          const j = list[k], ex = P[i * 3] - P[j * 3], ey = P[i * 3 + 1] - P[j * 3 + 1], ez = P[i * 3 + 2] - P[j * 3 + 2], r = Math.sqrt(ex * ex + ey * ey + ez * ez);
          const w = spikyGrad(r, h) / rho0 * h; nx += w * ex; ny += w * ey; nz += w * ez;
        }
        N[i * 3] = nx; N[i * 3 + 1] = ny; N[i * 3 + 2] = nz;
      }
      const cmax = cohesionC(h / 2, h) || 1, accel = 1500 * tension; // mm/s² at full cohesion
      for (let i = 0; i < n; i++) {
        let wsum = 0, vx = 0, vy = 0, vz = 0, fx = 0, fy = 0, fz = 0;
        for (let k = st[i]; k < st[i + 1]; k++) {
          const j = list[k], ex = P[i * 3] - P[j * 3], ey = P[i * 3 + 1] - P[j * 3 + 1], ez = P[i * 3 + 2] - P[j * 3 + 2], r2 = ex * ex + ey * ey + ez * ez, r = Math.sqrt(r2);
          const w = poly6(r2, h);
          wsum += w; vx += (V[j * 3] - V[i * 3]) * w; vy += (V[j * 3 + 1] - V[i * 3 + 1]) * w; vz += (V[j * 3 + 2] - V[i * 3 + 2]) * w;
          if (tension > 0 && r > 1e-9) {
            const c = cohesionC(r, h) / cmax;
            // Cohesion pulls neighbours together; the curvature term (scaled to this normal's size) evens out the surface.
            fx -= c * ex / r + 0.1 * (N[i * 3] - N[j * 3]); fy -= c * ey / r + 0.1 * (N[i * 3 + 1] - N[j * 3 + 1]); fz -= c * ez / r + 0.1 * (N[i * 3 + 2] - N[j * 3 + 2]);
          }
        }
        if (wsum > 0 && visc > 0) { dv[i * 3] += visc * vx / wsum; dv[i * 3 + 1] += visc * vy / wsum; dv[i * 3 + 2] += visc * vz / wsum; }
        if (tension > 0) { dv[i * 3] += fx * accel * dt * 0.1; dv[i * 3 + 1] += fy * accel * dt * 0.1; dv[i * 3 + 2] += fz * accel * dt * 0.1; }
      }
    }
    for (let i = 0; i < n * 3; i++) { V[i] += dv[i]; X[i] = P[i]; }
    // Particles that fall far below the ground (no ground plane) are dropped.
    if (!ctx.ground) {
      let w = 0;
      for (let i = 0; i < n; i++) {
        if (X[i * 3 + 1] < ctx.groundHeight - 5000) continue;
        if (w !== i) for (let k = 0; k < 3; k++) { X[w * 3 + k] = X[i * 3 + k]; V[w * 3 + k] = V[i * 3 + k]; }
        w++;
      }
      L.n = w;
    }
  }
  // The liquid's surface: a smooth field around the particles, contoured.
  function liquidMesh(x, n, d, maxCells = 1.2e6) {
    if (!n || !Fillet) return { positions: [], indices: [], normals: [] };
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const v = x[i * 3 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    const R = 1.6 * d;
    let c = d * 0.5;
    const dims = () => [0, 1, 2].map(k => Math.ceil((hi[k] - lo[k] + 2 * R) / c) + 5);
    while (dims().reduce((a, b) => a * b, 1) > maxCells) c *= 1.15;
    const [nx, ny, nz] = dims(), origin = lo.map(v => v - R - 2 * c);
    const field = new Float32Array(nx * ny * nz).fill(0.4); // threshold 0.4; minus the splatted kernel
    const reach = Math.ceil(R / c), R2 = R * R;
    for (let i = 0; i < n; i++) {
      const px = x[i * 3], py = x[i * 3 + 1], pz = x[i * 3 + 2];
      const ci = Math.round((px - origin[0]) / c), cj = Math.round((py - origin[1]) / c), ck = Math.round((pz - origin[2]) / c);
      for (let k = Math.max(0, ck - reach); k <= Math.min(nz - 1, ck + reach); k++) {
        const dz = origin[2] + k * c - pz;
        for (let j = Math.max(0, cj - reach); j <= Math.min(ny - 1, cj + reach); j++) {
          const dy = origin[1] + j * c - py, dyz = dy * dy + dz * dz;
          if (dyz >= R2) continue;
          const row = nx * (j + ny * k);
          for (let a = Math.max(0, ci - reach); a <= Math.min(nx - 1, ci + reach); a++) {
            const dx = origin[0] + a * c - px, q = (dx * dx + dyz) / R2;
            if (q < 1) { const t = 1 - q; field[row + a] -= t * t * t; }
          }
        }
      }
    }
    return Fillet.meshField(field, nx, ny, nz, origin, c);
  }

  // ---------- smoke and fire ----------
  function makeSmoke(o, scene, FX) {
    const s = merge(DEFAULTS.smoke, o.rig);
    const size = (Array.isArray(s.size) ? s.size : [200, 300, 200]).map(v => Math.max(10, Math.abs(num(v, 200))));
    const res = clamp(Math.round(num(s.resolution, 32)), 8, 96), cell = Math.max(...size) / res;
    const nx = Math.max(4, Math.round(size[0] / cell)), ny = Math.max(4, Math.round(size[1] / cell)), nz = Math.max(4, Math.round(size[2] / cell));
    const at = (o.position || [0, 0, 0]).map(Number), N = nx * ny * nz;
    const S = {
      id: o.id, s, nx, ny, nz, N, cell, origin: [at[0] - nx * cell / 2, at[1] - ny * cell / 2, at[2] - nz * cell / 2],
      u: new Float32Array(N), v: new Float32Array(N), w: new Float32Array(N),
      rho: new Float32Array(N), T: new Float32Array(N), fuel: new Float32Array(N), flame: new Float32Array(N),
      solid: new Uint8Array(N), sourceMask: null, sourceId: s.source || null
    };
    return S;
  }
  const idx = (S, i, j, k) => i + S.nx * (j + S.ny * k);
  function cellCenter(S, i, j, k) { return [S.origin[0] + (i + 0.5) * S.cell, S.origin[1] + (j + 0.5) * S.cell, S.origin[2] + (k + 0.5) * S.cell]; }
  function sample(S, f, x, y, z) {
    // x, y, z in cell units (cell centres at integer + 0.5 → shift)
    x = clamp(x - 0.5, 0, S.nx - 1.001); y = clamp(y - 0.5, 0, S.ny - 1.001); z = clamp(z - 0.5, 0, S.nz - 1.001);
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), a = x - i, b = y - j, c = z - k;
    const i1 = Math.min(i + 1, S.nx - 1), j1 = Math.min(j + 1, S.ny - 1), k1 = Math.min(k + 1, S.nz - 1);
    const L = (ii, jj, kk) => f[ii + S.nx * (jj + S.ny * kk)];
    return ((L(i, j, k) * (1 - a) + L(i1, j, k) * a) * (1 - b) + (L(i, j1, k) * (1 - a) + L(i1, j1, k) * a) * b) * (1 - c)
      + ((L(i, j, k1) * (1 - a) + L(i1, j, k1) * a) * (1 - b) + (L(i, j1, k1) * (1 - a) + L(i1, j1, k1) * a) * b) * c;
  }
  function advect(S, f, dt, out) {
    const k1 = dt / S.cell;
    for (let k = 0; k < S.nz; k++) for (let j = 0; j < S.ny; j++) for (let i = 0; i < S.nx; i++) {
      const q = idx(S, i, j, k);
      if (S.solid[q]) { out[q] = 0; continue; }
      // Midpoint (RK2) back-trace
      const x = i + 0.5, y = j + 0.5, z = k + 0.5;
      const mx = x - 0.5 * k1 * S.u[q], my = y - 0.5 * k1 * S.v[q], mz = z - 0.5 * k1 * S.w[q];
      const ux = sample(S, S.u, mx, my, mz), uy = sample(S, S.v, mx, my, mz), uz = sample(S, S.w, mx, my, mz);
      out[q] = sample(S, f, x - k1 * ux, y - k1 * uy, z - k1 * uz);
    }
    return out;
  }
  function project(S, iterations = 40) {
    const { nx, ny, nz, N } = S, div = new Float32Array(N), p = new Float32Array(N), h = S.cell;
    const at = (f, i, j, k) => (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) ? 0 : f[i + nx * (j + ny * k)];
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const q = idx(S, i, j, k);
      if (S.solid[q]) continue;
      div[q] = -0.5 * h * (at(S.u, i + 1, j, k) - at(S.u, i - 1, j, k) + at(S.v, i, j + 1, k) - at(S.v, i, j - 1, k) + at(S.w, i, j, k + 1) - at(S.w, i, j, k - 1));
    }
    // Jacobi with open sides (pressure 0 outside) and solid cells mirroring their neighbour.
    let next = new Float32Array(N);
    for (let it = 0; it < iterations; it++) {
      for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const q = idx(S, i, j, k);
        if (S.solid[q]) { next[q] = 0; continue; }
        const nb = (ii, jj, kk) => { if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) return jj < 0 ? p[q] : 0; const r = ii + nx * (jj + ny * kk); return S.solid[r] ? p[q] : p[r]; };
        next[q] = (div[q] + nb(i - 1, j, k) + nb(i + 1, j, k) + nb(i, j - 1, k) + nb(i, j + 1, k) + nb(i, j, k - 1) + nb(i, j, k + 1)) / 6;
      }
      const t = p.slice(); p.set(next); next = t;
    }
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const q = idx(S, i, j, k);
      if (S.solid[q]) { S.u[q] = S.v[q] = S.w[q] = 0; continue; }
      const P = (ii, jj, kk) => { if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) return jj < 0 ? p[q] : 0; const r = ii + nx * (jj + ny * kk); return S.solid[r] ? p[q] : p[r]; };
      S.u[q] -= 0.5 * (P(i + 1, j, k) - P(i - 1, j, k)) / h;
      S.v[q] -= 0.5 * (P(i, j + 1, k) - P(i, j - 1, k)) / h;
      S.w[q] -= 0.5 * (P(i, j, k + 1) - P(i, j, k - 1)) / h;
      if (j === 0 && S.v[q] < 0) S.v[q] = 0; // the floor of the box is closed
    }
  }
  function vorticityConfinement(S, eps, dt) {
    if (eps <= 0) return;
    const { nx, ny, nz, N } = S, h = S.cell;
    const wx = new Float32Array(N), wy = new Float32Array(N), wz = new Float32Array(N), mag = new Float32Array(N);
    const at = (f, i, j, k) => f[clamp(i, 0, nx - 1) + nx * (clamp(j, 0, ny - 1) + ny * clamp(k, 0, nz - 1))];
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const q = idx(S, i, j, k);
      wx[q] = (at(S.w, i, j + 1, k) - at(S.w, i, j - 1, k) - at(S.v, i, j, k + 1) + at(S.v, i, j, k - 1)) / (2 * h);
      wy[q] = (at(S.u, i, j, k + 1) - at(S.u, i, j, k - 1) - at(S.w, i + 1, j, k) + at(S.w, i - 1, j, k)) / (2 * h);
      wz[q] = (at(S.v, i + 1, j, k) - at(S.v, i - 1, j, k) - at(S.u, i, j + 1, k) + at(S.u, i, j - 1, k)) / (2 * h);
      mag[q] = Math.hypot(wx[q], wy[q], wz[q]);
    }
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const q = idx(S, i, j, k);
      if (S.solid[q]) continue;
      let gx = (mag[q + 1] - mag[q - 1]) / 2, gy = (mag[q + nx] - mag[q - nx]) / 2, gz = (mag[q + nx * ny] - mag[q - nx * ny]) / 2;
      const l = Math.hypot(gx, gy, gz); if (l < 1e-9) continue;
      gx /= l; gy /= l; gz /= l;
      S.u[q] += eps * h * (gy * wz[q] - gz * wy[q]) * dt;
      S.v[q] += eps * h * (gz * wx[q] - gx * wz[q]) * dt;
      S.w[q] += eps * h * (gx * wy[q] - gy * wx[q]) * dt;
    }
  }
  function updateObstacles(S, ctx, scene, FX) {
    S.solid.fill(0);
    const sourceObj = S.sourceId ? scene.find(o => o.id === S.sourceId) : null;
    let mask = null;
    if (sourceObj) { mask = new Uint8Array(S.N); var srcShape = FX.shapeOf(sourceObj); }
    for (let k = 0; k < S.nz; k++) for (let j = 0; j < S.ny; j++) for (let i = 0; i < S.nx; i++) {
      const c = cellCenter(S, i, j, k), q = idx(S, i, j, k);
      if (ctx.ground && c[1] < ctx.groundHeight) S.solid[q] = 1;
      for (const sh of ctx.colliders) if (sh.id !== S.sourceId && inside(sh, c)) { S.solid[q] = 1; break; }
      if (mask && inside(srcShape, c)) mask[q] = 1;
    }
    if (!mask) {
      // A ball near the bottom of the box.
      mask = new Uint8Array(S.N);
      const r = Math.max(S.cell * 0.75, num(S.s.sourceRadius, 20)), cx = S.origin[0] + S.nx * S.cell / 2, cz = S.origin[2] + S.nz * S.cell / 2;
      let cy = S.origin[1] + r + S.cell;
      if (ctx.ground) cy = Math.max(cy, ctx.groundHeight + r * 0.5);
      for (let k = 0; k < S.nz; k++) for (let j = 0; j < S.ny; j++) for (let i = 0; i < S.nx; i++) { const c = cellCenter(S, i, j, k); if (Math.hypot(c[0] - cx, c[1] - cy, c[2] - cz) <= r) mask[idx(S, i, j, k)] = 1; }
    }
    // Sources never count as solid.
    for (let q = 0; q < S.N; q++) if (mask[q]) S.solid[q] = 0;
    S.sourceMask = mask;
  }
  function stepSmoke(S, dtFrame, ctx, frame, scene, FX) {
    updateObstacles(S, ctx, scene, FX);
    const s = S.s, steps = 2, dt = dtFrame / steps, h = S.cell;
    const emitting = frame >= num(s.start, 1) && frame <= num(s.end, 96);
    const lift = 4000 * num(s.buoyancy, 1), sink = 4000 * num(s.weight, 0.2);
    for (let step = 0; step < steps; step++) {
      // Sources
      if (emitting) for (let q = 0; q < S.N; q++) if (S.sourceMask[q]) {
        S.rho[q] = Math.min(1.5, S.rho[q] + num(s.density, 1) * dt * 4);
        S.T[q] = Math.min(2, S.T[q] + num(s.temperature, 1) * dt * 4);
        S.fuel[q] = Math.min(1.5, S.fuel[q] + Math.max(0, num(s.fuel, 0)) * dt * 4);
      }
      // Forces: buoyancy, fields
      for (let k = 0; k < S.nz; k++) for (let j = 0; j < S.ny; j++) for (let i = 0; i < S.nx; i++) {
        const q = idx(S, i, j, k);
        if (S.solid[q]) continue;
        S.v[q] += (lift * S.T[q] - sink * S.rho[q]) * dt;
        if (ctx.fields.length) {
          const c = cellCenter(S, i, j, k), a = ctx.fieldAccel(c, [S.u[q], S.v[q], S.w[q]], true);
          S.u[q] += a[0] * dt; S.v[q] += a[1] * dt; S.w[q] += a[2] * dt;
        }
      }
      vorticityConfinement(S, num(s.vorticity, 0.35) * 40, dt);
      project(S);
      const u = advect(S, S.u, dt, new Float32Array(S.N)), v = advect(S, S.v, dt, new Float32Array(S.N)), w = advect(S, S.w, dt, new Float32Array(S.N));
      S.u = u; S.v = v; S.w = w;
      project(S);
      S.rho = advect(S, S.rho, dt, new Float32Array(S.N));
      S.T = advect(S, S.T, dt, new Float32Array(S.N));
      S.fuel = advect(S, S.fuel, dt, new Float32Array(S.N));
      // Burning, fading, cooling
      const fade = Math.exp(-num(s.dissipation, 0.15) * dt), cool = Math.exp(-num(s.cooling, 1.2) * dt), fuelFade = Math.exp(-0.5 * dt);
      const burnRate = Math.max(0, num(s.burnRate, 3)), heat = num(s.flameHeat, 2), soot = num(s.smokeFromFire, 0.6);
      for (let q = 0; q < S.N; q++) {
        let flame = 0;
        if (S.fuel[q] > 1e-4 && S.T[q] > 0.15) {
          const burn = Math.min(S.fuel[q], burnRate * dt * S.fuel[q] * 4);
          S.fuel[q] -= burn; S.T[q] += burn * heat; S.rho[q] += burn * soot;
          flame = burn / dt;
        }
        S.flame[q] = step === 0 ? flame : Math.max(S.flame[q] * 0.5, flame);
        S.rho[q] *= fade; S.T[q] *= cool; S.fuel[q] *= fuelFade;
      }
    }
  }
  // Compact copy of a smoke state for a frame (8 bits per value).
  function smokeSnapshot(S) {
    const q8 = (f, scale) => { const out = new Uint8Array(S.N); for (let i = 0; i < S.N; i++) out[i] = clamp(Math.round(f[i] * scale), 0, 255); return out; };
    return { id: S.id, nx: S.nx, ny: S.ny, nz: S.nz, cell: S.cell, origin: S.origin.slice(), rho: q8(S.rho, 255), flame: q8(S.T, 255 / 2), fire: num(S.s.fuel, 0) > 0 };
  }
  // Visible surfaces of a smoke snapshot: smoke, and for fire the flames (gas hotter than 0.75).
  function smokeMeshes(state, threshold = 0.12) {
    const out = {};
    if (!Fillet) return out;
    const { nx, ny, nz } = state, pad = 2, PX = nx + 2 * pad, PY = ny + 2 * pad, PZ = nz + 2 * pad;
    const origin = [0, 1, 2].map(k => state.origin[k] + (0.5 - pad) * state.cell);
    const build = (data, scale, level) => {
      const f = new Float32Array(PX * PY * PZ).fill(level);
      let any = false;
      for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const v = data[i + nx * (j + ny * k)] / scale;
        if (v > level) any = true;
        f[(i + pad) + PX * ((j + pad) + PY * (k + pad))] = level - v;
      }
      return any ? Fillet.meshField(f, PX, PY, PZ, origin, state.cell) : null;
    };
    // In a fire the hot core is flame, not smoke: hide smoke where the gas is still burning hot,
    // so the flames show and the smoke rises from their tips.
    let rho = state.rho;
    if (state.fire) { rho = new Uint8Array(state.rho.length); for (let q = 0; q < rho.length; q++) { const T = state.flame[q] / (255 / 2); rho[q] = Math.round(state.rho[q] * clamp((0.75 - T) / 0.25, 0, 1)); } }
    out.smoke = build(rho, 255, threshold);
    if (state.fire) out.flame = build(state.flame, 255 / 2, 0.75); // flames: the hottest gas
    return out;
  }
  function liquidSnapshot(L) { return { id: L.id, n: L.n, d: L.d, x: Float32Array.from(L.x.subarray(0, L.n * 3)) }; }

  const API = { DEFAULTS, merge, hasFluids, makeLiquid, stepLiquid, liquidMesh, liquidSnapshot, makeSmoke, stepSmoke, smokeSnapshot, smokeMeshes, _internal: { poly6, spikyGrad, cohesionC, buildGrid, neighbours, project, advect } };
  if (typeof module === "object" && module.exports) module.exports = API;
  root.ContinuumFluids = API;
})(typeof window !== "undefined" ? window : globalThis);
