"use strict";
/*
 * Continuum render kernel: a progressive Monte Carlo path tracer.
 *
 * Pure JavaScript with no DOM, so it runs the same in the browser, in
 * render workers and in Node tests.
 *
 * Scene input (world space, millimetres, Y up):
 *   objects:  [{ id, name, positions[], normals[], indices[], material }]
 *             material: { color:[r,g,b,a] (sRGB, as the viewport shows it),
 *                         metalness, roughness, emission }
 *   lights:   [{ type:"point"|"spot"|"directional", position, target,
 *                color:[r,g,b], intensity, cone (full angle, degrees),
 *                radius (mm, soft shadows), angle (degrees, sun disc) }]
 *   camera:   { eye, target, up, fov (vertical, radians),
 *               fStop (0 = pinhole), focusDistance (mm, 0 = target) }
 *   environment: { mode:"studio"|"sky"|"color"|"none", color, intensity }
 *
 * Shading: Lambert diffuse + GGX specular (Smith, Schlick Fresnel) with
 * metalness/roughness, emissive surfaces, and a dielectric (glass) lobe
 * for colours with alpha < 1. Lights are sampled directly (next-event
 * estimation); the environment and emissive surfaces are reached by
 * BSDF sampling, so nothing is counted twice.
 *
 * Light units: intensity 1 on a white diffuse surface facing the light
 * gives an outgoing brightness of about 1. Point and spot lights fall
 * off with the square of distance relative to LIGHT_REFERENCE_MM.
 */
(function (root) {
  const VERSION = "1.1.0";
  const Nodes = typeof module === "object" && module.exports && typeof require === "function" ? require("./render-nodes.js") : root.ContinuumRenderNodes;
  const LIGHT_REFERENCE_MM = 150;
  const EMISSION_SCALE = 4;
  const RAY_EPS = 1e-3;
  const INV_PI = 1 / Math.PI;

  // ---------- small vector helpers (arrays of 3) ----------
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

  function srgbToLinear(v) {
    v = clamp(Number(v) || 0, 0, 1);
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }
  function linearToSrgb(v) {
    if (!(v > 0)) return 0;
    return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  }

  // Orthonormal basis around n (Duff et al. 2017).
  function basis(n) {
    const s = n[2] >= 0 ? 1 : -1;
    const a = -1 / (s + n[2]);
    const b = n[0] * n[1] * a;
    return [[1 + s * n[0] * n[0] * a, s * b, -s * n[0]], [b, s + n[1] * n[1] * a, -n[1]]];
  }
  const toWorld = (v, t, b, n) => [
    v[0] * t[0] + v[1] * b[0] + v[2] * n[0],
    v[0] * t[1] + v[1] * b[1] + v[2] * n[1],
    v[0] * t[2] + v[1] * b[2] + v[2] * n[2]
  ];

  // ---------- deterministic random numbers (PCG hash) ----------
  function pcg(v) {
    const state = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
    const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
    return ((word >>> 22) ^ word) >>> 0;
  }
  function makeRng(x, y, sample, seed) {
    let s = pcg((x * 1973 + y * 9277 + sample * 26699 + (seed | 0) * 101) | 0);
    return () => { s = pcg(s); return s / 4294967296; };
  }

  // ---------- scene compilation ----------
  function defaultSettings() {
    return {
      width: 960, height: 540, samples: 64, maxBounces: 6,
      lighting: "auto", // auto | scene | studio
      environment: { mode: "studio", color: [0.62, 0.66, 0.70], intensity: 1 },
      camera: { fStop: 0, focusDistance: 0 },
      transparentBackground: false,
      clampIndirect: 10,
      colorManagement: { view: "aces", exposure: 0, gamma: 1, look: "none" },
      aovs: { albedo: true, normal: true, depth: true, objectId: true },
      seed: 0
    };
  }

  function compileMaterial(m) {
    const color = Array.isArray(m?.color) ? m.color : [0.8, 0.8, 0.8, 1];
    const base = [srgbToLinear(color[0]), srgbToLinear(color[1]), srgbToLinear(color[2])];
    const alpha = clamp(color[3] == null ? 1 : Number(color[3]), 0, 1);
    const metal = clamp(Number(m?.metalness) || 0, 0, 1);
    const rough = clamp(m?.roughness == null ? 0.45 : Number(m.roughness), 0.02, 1);
    const emission = Math.max(0, Number(m?.emission) || 0) * EMISSION_SCALE;
    return {
      base, metal, rough, alpha2: Math.max(1e-4, rough * rough),
      transmission: (1 - alpha) * (1 - metal), ior: Number(m?.ior) || 1.5,
      f0d: 0.08 * clamp(m?.specular == null ? 0.5 : Number(m.specular), 0, 1), // dielectric reflectance at normal incidence
      emission: emission > 0 ? mul(base, emission) : null,
      emissionStrength: Math.max(0, Number(m?.emission) || 0),
      graph: m?.graph && Nodes && Nodes.validateGraph(m.graph).length === 0 ? m.graph : null
    };
  }

  // Shader graphs are compiled lazily in each worker (functions cannot be sent between threads).
  const graphCache = new WeakMap();
  function graphEvaluator(m) {
    if (!m.graph || !Nodes) return null;
    let fn = graphCache.get(m);
    if (!fn) { fn = Nodes.compileGraph(m.graph, m); graphCache.set(m, fn); }
    return fn;
  }

  function objectColorId(id) {
    let h = 2166136261;
    for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    return [((h >>> 16) & 255) / 255, ((h >>> 8) & 255) / 255, (h & 255) / 255];
  }

  function compileScene(scene) {
    const tris = [];
    const materials = [];
    const objects = [];
    for (const object of scene.objects || []) {
      const p = object.positions, n = object.normals, idx = object.indices;
      if (!p || !idx || idx.length < 3) continue;
      const uvs = Array.isArray(object.uvs) || ArrayBuffer.isView(object.uvs) ? (object.uvs.length === (p.length / 3) * 2 ? object.uvs : null) : null;
      const local = object.localPositions && object.localPositions.length === p.length ? object.localPositions : null;
      const materialIndex = materials.push(compileMaterial(object.material)) - 1;
      const objectIndex = objects.push({ id: String(object.id), name: object.name || "", idColor: objectColorId(object.id) }) - 1;
      for (let i = 0; i + 2 < idx.length; i += 3) {
        const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
        const v0 = [p[a], p[a + 1], p[a + 2]], v1 = [p[b], p[b + 1], p[b + 2]], v2 = [p[c], p[c + 1], p[c + 2]];
        const e1 = sub(v1, v0), e2 = sub(v2, v0);
        const ng = cross(e1, e2);
        if (len(ng) < 1e-12) continue; // degenerate
        const hasN = n && n.length >= p.length;
        tris.push({
          v0, e1, e2,
          n0: hasN ? [n[a], n[a + 1], n[a + 2]] : null, n1: hasN ? [n[b], n[b + 1], n[b + 2]] : null, n2: hasN ? [n[c], n[c + 1], n[c + 2]] : null,
          ng: norm(ng), material: materialIndex, object: objectIndex,
          uv: uvs ? [uvs[(a / 3) * 2], uvs[(a / 3) * 2 + 1], uvs[(b / 3) * 2], uvs[(b / 3) * 2 + 1], uvs[(c / 3) * 2], uvs[(c / 3) * 2 + 1]] : null,
          local: local ? [local[a], local[a + 1], local[a + 2], local[b], local[b + 1], local[b + 2], local[c], local[c + 1], local[c + 2]] : null,
          centroid: [(v0[0] + v1[0] + v2[0]) / 3, (v0[1] + v1[1] + v2[1]) / 3, (v0[2] + v1[2] + v2[2]) / 3],
          min: [Math.min(v0[0], v1[0], v2[0]), Math.min(v0[1], v1[1], v2[1]), Math.min(v0[2], v1[2], v2[2])],
          max: [Math.max(v0[0], v1[0], v2[0]), Math.max(v0[1], v1[1], v2[1]), Math.max(v0[2], v1[2], v2[2])]
        });
      }
    }
    const bvh = buildBvh(tris);
    const needsAttributes = materials.some(m => m.graph);
    const packed = packTriangles(bvh.order.map(i => tris[i]), needsAttributes);
    return {
      version: VERSION,
      triangleCount: tris.length,
      tri: packed.tri, triInfo: packed.info, triAttr: packed.attr,
      textures: scene.textures || {},
      nodeBounds: bvh.bounds, nodeData: bvh.data, nodeCount: bvh.count,
      materials, objects,
      lights: compileLights(scene),
      camera: Object.assign({ up: [0, 1, 0] }, scene.camera || {}),
      environment: Object.assign({ mode: "studio", color: [0.62, 0.66, 0.70], intensity: 1 }, scene.environment || {}),
      sceneBounds: bvh.count ? { min: Array.from(bvh.bounds.slice(0, 3)), max: Array.from(bvh.bounds.slice(3, 6)) } : { min: [0, 0, 0], max: [0, 0, 0] }
    };
  }

  // Triangles as one Float32Array: v0, e1, e2, ng, n0, n1, n2 (21 floats).
  // With shader graphs, attr holds per-vertex UVs (6) and object-space positions (9).
  // info[2] flags: 1 = vertex normals, 2 = UVs, 4 = object-space positions.
  function packTriangles(list, withAttributes) {
    const tri = new Float32Array(list.length * 21);
    const info = new Int32Array(list.length * 3);
    const attr = withAttributes ? new Float32Array(list.length * 15) : null;
    list.forEach((t, i) => {
      const o = i * 21;
      tri.set(t.v0, o); tri.set(t.e1, o + 3); tri.set(t.e2, o + 6); tri.set(t.ng, o + 9);
      const fallback = t.ng;
      tri.set(t.n0 ? norm(t.n0) : fallback, o + 12); tri.set(t.n1 ? norm(t.n1) : fallback, o + 15); tri.set(t.n2 ? norm(t.n2) : fallback, o + 18);
      info[i * 3] = t.material; info[i * 3 + 1] = t.object;
      let flags = t.n0 ? 1 : 0;
      if (attr) {
        if (t.uv) { attr.set(t.uv, i * 15); flags |= 2; }
        if (t.local) { attr.set(t.local, i * 15 + 6); flags |= 4; }
      }
      info[i * 3 + 2] = flags;
    });
    return { tri, info, attr };
  }

  // Binned SAH BVH. Nodes: bounds (6 floats); data = [leftChildOrFirstTri, triCount] (count 0 = inner node).
  function buildBvh(tris) {
    const order = tris.map((_, i) => i);
    const nodes = [];
    const BINS = 12;
    const boundsOf = (start, end, key) => {
      const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = start; i < end; i++) {
        const t = tris[order[i]];
        const lo = key === "c" ? t.centroid : t.min, hi = key === "c" ? t.centroid : t.max;
        for (let k = 0; k < 3; k++) { if (lo[k] < b[k]) b[k] = lo[k]; if (hi[k] > b[k + 3]) b[k + 3] = hi[k]; }
      }
      return b;
    };
    const area = b => { const x = b[3] - b[0], y = b[4] - b[1], z = b[5] - b[2]; return x < 0 ? 0 : 2 * (x * y + y * z + z * x); };
    const build = (start, end) => {
      const index = nodes.length;
      const node = { bounds: boundsOf(start, end, "b"), left: 0, first: start, count: end - start };
      nodes.push(node);
      const count = end - start;
      if (count <= 4) return index;
      const cb = boundsOf(start, end, "c");
      let best = { cost: Infinity, axis: -1, split: 0 };
      for (let axis = 0; axis < 3; axis++) {
        const lo = cb[axis], extent = cb[axis + 3] - lo;
        if (extent < 1e-9) continue;
        const binCount = new Array(BINS).fill(0);
        const binBounds = Array.from({ length: BINS }, () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
        for (let i = start; i < end; i++) {
          const t = tris[order[i]];
          const bi = Math.min(BINS - 1, Math.floor(((t.centroid[axis] - lo) / extent) * BINS));
          binCount[bi]++;
          const bb = binBounds[bi];
          for (let k = 0; k < 3; k++) { if (t.min[k] < bb[k]) bb[k] = t.min[k]; if (t.max[k] > bb[k + 3]) bb[k + 3] = t.max[k]; }
        }
        for (let s = 1; s < BINS; s++) {
          let ln = 0, rn = 0;
          const lb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], rb = lb.slice();
          for (let i = 0; i < s; i++) { ln += binCount[i]; for (let k = 0; k < 3; k++) { lb[k] = Math.min(lb[k], binBounds[i][k]); lb[k + 3] = Math.max(lb[k + 3], binBounds[i][k + 3]); } }
          for (let i = s; i < BINS; i++) { rn += binCount[i]; for (let k = 0; k < 3; k++) { rb[k] = Math.min(rb[k], binBounds[i][k]); rb[k + 3] = Math.max(rb[k + 3], binBounds[i][k + 3]); } }
          if (!ln || !rn) continue;
          const cost = ln * area(lb) + rn * area(rb);
          if (cost < best.cost) best = { cost, axis, split: lo + (extent * s) / BINS };
        }
      }
      if (best.axis < 0 || best.cost >= count * area(node.bounds)) {
        if (count <= 16 || best.axis < 0) return index; // splitting would not help
      }
      let mid;
      if (best.axis >= 0) {
        let i = start, j = end - 1;
        while (i <= j) {
          if (tris[order[i]].centroid[best.axis] < best.split) i++;
          else { const tmp = order[i]; order[i] = order[j]; order[j] = tmp; j--; }
        }
        mid = i;
      }
      if (best.axis < 0 || mid === start || mid === end) mid = (start + end) >> 1;
      node.count = 0;
      build(start, mid);
      node.left = build(mid, end);
      return index;
    };
    if (tris.length) build(0, tris.length);
    const bounds = new Float32Array(nodes.length * 6);
    const data = new Int32Array(nodes.length * 2);
    nodes.forEach((node, i) => {
      bounds.set(node.bounds, i * 6);
      // Inner node: data[0] = right child (left child is i + 1). Leaf: data[0] = first triangle.
      data[i * 2] = node.count ? node.first : node.left;
      data[i * 2 + 1] = node.count;
    });
    return { bounds, data, count: nodes.length, order };
  }

  // ---------- ray intersection ----------
  function rayBox(b, o, ox, oy, oz, ix, iy, iz, tMax) {
    let t0 = (b[o] - ox) * ix, t1 = (b[o + 3] - ox) * ix;
    let tmin = Math.min(t0, t1), tmax = Math.max(t0, t1);
    t0 = (b[o + 1] - oy) * iy; t1 = (b[o + 4] - oy) * iy;
    tmin = Math.max(tmin, Math.min(t0, t1)); tmax = Math.min(tmax, Math.max(t0, t1));
    t0 = (b[o + 2] - oz) * iz; t1 = (b[o + 5] - oz) * iz;
    tmin = Math.max(tmin, Math.min(t0, t1)); tmax = Math.min(tmax, Math.max(t0, t1));
    return tmax >= Math.max(tmin, 0) && tmin < tMax ? tmin : Infinity;
  }

  const stack = new Int32Array(128);
  const stackT = new Float64Array(128);
  // Returns { t, tri, u, v } or null. With anyHit, stops at the first hit (shadow rays).
  function intersect(scene, origin, dir, tMax, anyHit) {
    if (!scene.nodeCount) return null;
    const T = scene.tri, B = scene.nodeBounds, D = scene.nodeData;
    const ox = origin[0], oy = origin[1], oz = origin[2], dx = dir[0], dy = dir[1], dz = dir[2];
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let bestT = tMax, bestTri = -1, bestU = 0, bestV = 0;
    let sp = 0;
    const rootT = rayBox(B, 0, ox, oy, oz, ix, iy, iz, bestT);
    if (rootT === Infinity) return null;
    stackT[sp] = rootT; stack[sp++] = 0;
    while (sp) {
      --sp;
      const ni = stack[sp];
      if (stackT[sp] >= bestT) continue; // a closer hit was found after this box was queued
      const count = D[ni * 2 + 1];
      if (count) {
        const first = D[ni * 2];
        for (let k = first; k < first + count; k++) {
          const o = k * 21;
          const e1x = T[o + 3], e1y = T[o + 4], e1z = T[o + 5], e2x = T[o + 6], e2y = T[o + 7], e2z = T[o + 8];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (det > -1e-12 && det < 1e-12) continue;
          const inv = 1 / det;
          const tx = ox - T[o], ty = oy - T[o + 1], tz = oz - T[o + 2];
          const u = (tx * px + ty * py + tz * pz) * inv;
          if (u < 0 || u > 1) continue;
          const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * inv;
          if (v < 0 || u + v > 1) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (t > RAY_EPS && t < bestT) {
            bestT = t; bestTri = k; bestU = u; bestV = v;
            if (anyHit) return { t, tri: k, u, v };
          }
        }
      } else {
        const left = ni + 1, right = D[ni * 2];
        const tl = rayBox(B, left * 6, ox, oy, oz, ix, iy, iz, bestT);
        const tr = rayBox(B, right * 6, ox, oy, oz, ix, iy, iz, bestT);
        // Push the farther child first so the nearer one is visited next.
        if (tl < tr) { if (tr !== Infinity) { stackT[sp] = tr; stack[sp++] = right; } stackT[sp] = tl; stack[sp++] = left; }
        else { if (tl !== Infinity) { stackT[sp] = tl; stack[sp++] = left; } if (tr !== Infinity) { stackT[sp] = tr; stack[sp++] = right; } }
      }
    }
    return bestTri < 0 ? null : { t: bestT, tri: bestTri, u: bestU, v: bestV };
  }

  // Brute force, for tests: checks the BVH against every triangle.
  function intersectBrute(scene, origin, dir, tMax) {
    let best = null;
    const T = scene.tri;
    for (let k = 0; k < scene.triangleCount; k++) {
      const o = k * 21;
      const e1 = [T[o + 3], T[o + 4], T[o + 5]], e2 = [T[o + 6], T[o + 7], T[o + 8]];
      const p = cross(dir, e2), det = dot(e1, p);
      if (Math.abs(det) < 1e-12) continue;
      const tv = sub(origin, [T[o], T[o + 1], T[o + 2]]);
      const u = dot(tv, p) / det; if (u < 0 || u > 1) continue;
      const q = cross(tv, e1), v = dot(dir, q) / det; if (v < 0 || u + v > 1) continue;
      const t = dot(e2, q) / det;
      if (t > RAY_EPS && t < (best ? best.t : tMax)) best = { t, tri: k, u, v };
    }
    return best;
  }

  function hitInfo(scene, hit, dir) {
    const T = scene.tri, o = hit.tri * 21, w = 1 - hit.u - hit.v;
    let ng = [T[o + 9], T[o + 10], T[o + 11]];
    let ns = norm([
      w * T[o + 12] + hit.u * T[o + 15] + hit.v * T[o + 18],
      w * T[o + 13] + hit.u * T[o + 16] + hit.v * T[o + 19],
      w * T[o + 14] + hit.u * T[o + 17] + hit.v * T[o + 20]
    ]);
    // Inside or outside comes from the vertex normals (they point outwards in Continuum
    // meshes even when a mesh's triangle winding does not); without them, from the face.
    const hasVertexNormals = (scene.triInfo[hit.tri * 3 + 2] & 1) === 1;
    const front = dot(hasVertexNormals ? ns : ng, dir) < 0;
    // Turn each normal toward the incoming ray on its own, so smooth shading survives either winding.
    if (dot(ng, dir) > 0) ng = mul(ng, -1);
    if (dot(ns, dir) > 0) ns = mul(ns, -1);
    const info = scene.triInfo;
    return { ng, ns, front, material: scene.materials[info[hit.tri * 3]], object: info[hit.tri * 3 + 1] };
  }

  // Surface attributes for shader graphs: UV, object-space position/normal, and a way to
  // nudge the shading point along the surface (for bump mapping).
  function surfaceContext(scene, hit, p, ns) {
    const T = scene.tri, o = hit.tri * 21, w = 1 - hit.u - hit.v;
    const flags = scene.triInfo[hit.tri * 3 + 2];
    const A = scene.triAttr, a = hit.tri * 15;
    const e1 = [T[o + 3], T[o + 4], T[o + 5]], e2 = [T[o + 6], T[o + 7], T[o + 8]];
    const hasUv = A && (flags & 2), hasLocal = A && (flags & 4);
    const uvAt = (bu, bv) => hasUv ? [(1 - bu - bv) * A[a] + bu * A[a + 2] + bv * A[a + 4], (1 - bu - bv) * A[a + 1] + bu * A[a + 3] + bv * A[a + 5]] : [0, 0];
    const localAt = (bu, bv, world) => hasLocal ? [0, 1, 2].map(k => (1 - bu - bv) * A[a + 6 + k] + bu * A[a + 9 + k] + bv * A[a + 12 + k]) : world;
    let objectNormal = scene.tri.slice(o + 9, o + 12);
    if (hasLocal) {
      const l1 = [A[a + 9] - A[a + 6], A[a + 10] - A[a + 7], A[a + 11] - A[a + 8]], l2 = [A[a + 12] - A[a + 6], A[a + 13] - A[a + 7], A[a + 14] - A[a + 8]];
      objectNormal = norm(cross(l1, l2));
    }
    // Barycentric change for a world-space step d within the triangle plane.
    const e11 = dot(e1, e1), e12 = dot(e1, e2), e22 = dot(e2, e2), det = e11 * e22 - e12 * e12 || 1e-12;
    const baryStep = d => { const d1 = dot(d, e1), d2 = dot(d, e2); return [(e22 * d1 - e12 * d2) / det, (e11 * d2 - e12 * d1) / det]; };
    const [t, b] = basis(ns);
    const ctx = {
      world: p, uv: uvAt(hit.u, hit.v), object: localAt(hit.u, hit.v, p), normal: ns, objectNormal, textures: scene.textures,
      tangent: t, bitangent: b,
      nudge(axis, h) {
        const d = mul(axis === 0 ? t : b, h), [du, dv] = baryStep(d);
        const world = add(p, d);
        return Object.assign({}, ctx, { world, uv: uvAt(hit.u + du, hit.v + dv), object: localAt(hit.u + du, hit.v + dv, world), nudge: null });
      }
    };
    return ctx;
  }

  // Apply a material's shader graph at this point. Returns a material object (possibly the same one).
  function shadeMaterial(scene, m, hit, p, h) {
    const evaluate = graphEvaluator(m);
    if (!evaluate) return { m, ns: h.ns };
    const ctx = surfaceContext(scene, hit, p, h.ns);
    const out = evaluate(ctx);
    const base = out.base || m.base, metal = out.metal ?? m.metal, rough = out.rough ?? m.rough;
    const emissionStrength = out.emission ?? m.emissionStrength;
    const alpha = out.alpha ?? (1 - m.transmission / Math.max(1e-6, 1 - m.metal || 1));
    const shaded = {
      base, metal, rough, alpha2: Math.max(1e-4, rough * rough), ior: m.ior, f0d: m.f0d,
      transmission: out.alpha != null ? (1 - alpha) * (1 - metal) : m.transmission,
      emission: emissionStrength > 0 ? mul(base, emissionStrength * EMISSION_SCALE) : null,
      emissionStrength
    };
    let ns = h.ns;
    if (out.bump) {
      ns = norm(add(ns, add(mul(ctx.tangent, out.bump[0]), mul(ctx.bitangent, out.bump[1]))));
      if (dot(ns, h.ng) < 0.02) ns = h.ns;
    }
    return { m: shaded, ns };
  }

  // ---------- lights ----------
  function compileLights(scene) {
    const list = (scene.lights || []).map(light => {
      const type = ["point", "spot", "directional"].includes(light.type) ? light.type : "point";
      const position = (light.position || [0, 100, 0]).map(Number);
      const target = (light.target || [0, 0, 0]).map(Number);
      const color = (light.color || [1, 1, 1]).slice(0, 3).map(Number);
      const intensity = Math.max(0, Number(light.intensity ?? 1));
      const direction = norm(sub(target, position)); // light travels along this
      const cone = clamp(Number(light.cone) || 40, 1, 179);
      return {
        type, position, direction, radiance: mul(color, intensity * Math.PI),
        radius: Math.max(0, Number(light.radius ?? (type === "directional" ? 0 : 6))),
        cosAngle: Math.cos((clamp(Number(light.angle ?? 2), 0, 45) * Math.PI) / 180),
        cosOuter: Math.cos((cone * Math.PI) / 360), cosInner: Math.cos(Math.max(0.5, cone - 6) * Math.PI / 360),
        power: Math.max(1e-6, lum(color) * intensity)
      };
    });
    list.totalPower = list.reduce((sum, light) => sum + light.power, 0);
    return list;
  }

  // Studio rig used when a scene has no lights: warm key, cool fill, rim.
  function studioLights(bounds) {
    const c = [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2];
    const r = Math.max(10, len(sub(bounds.max, bounds.min)) / 2);
    const at = offset => add(c, mul(norm(offset), r * 4));
    return compileLights({ lights: [
      { type: "directional", position: at([-1.2, 1.6, 1.4]), target: c, color: [1, 0.96, 0.9], intensity: 1.25, angle: 4 },
      { type: "directional", position: at([1.6, 0.6, 0.8]), target: c, color: [0.85, 0.92, 1], intensity: 0.35, angle: 12 },
      { type: "directional", position: at([0.3, 1.2, -1.6]), target: c, color: [1, 1, 1], intensity: 0.6, angle: 6 }
    ] });
  }

  // Uniform sample in a cone around axis, returns direction and cone pdf.
  function sampleCone(axis, cosMax, r1, r2) {
    const cosT = 1 - r1 * (1 - cosMax), sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT)), phi = 2 * Math.PI * r2;
    const [t, b] = basis(axis);
    return toWorld([Math.cos(phi) * sinT, Math.sin(phi) * sinT, cosT], t, b, axis);
  }

  // Returns { wi, dist, radiance } with radiance already divided by the sampling pdf.
  function sampleLight(light, p, rng) {
    if (light.type === "directional") {
      const wi = light.cosAngle < 0.99999 ? sampleCone(mul(light.direction, -1), light.cosAngle, rng(), rng()) : mul(light.direction, -1);
      return { wi, dist: Infinity, radiance: light.radiance };
    }
    let target = light.position;
    if (light.radius > 0) { // uniform point on a sphere light: soft shadows
      const z = 1 - 2 * rng(), rr = Math.sqrt(Math.max(0, 1 - z * z)), phi = 2 * Math.PI * rng();
      target = add(light.position, mul([rr * Math.cos(phi), rr * Math.sin(phi), z], light.radius));
    }
    const d = sub(target, p), dist = len(d), wi = mul(d, 1 / dist);
    let falloff = (LIGHT_REFERENCE_MM * LIGHT_REFERENCE_MM) / Math.max(1e-6, dist * dist);
    if (light.type === "spot") {
      const c = dot(mul(wi, -1), light.direction);
      const s = clamp((c - light.cosOuter) / Math.max(1e-6, light.cosInner - light.cosOuter), 0, 1);
      falloff *= s * s * (3 - 2 * s);
    }
    return { wi, dist, radiance: mul(light.radiance, falloff) };
  }

  // ---------- environment ----------
  function environment(env, dir) {
    const k = Number(env.intensity ?? 1);
    if (env.mode === "none") return [0, 0, 0];
    if (env.mode === "color") return mul((env.color || [0.5, 0.5, 0.5]).map(srgbToLinear), k);
    if (env.mode === "sky") {
      const y = dir[1];
      if (y < 0) return mul([0.16, 0.15, 0.14], k * (0.6 + 0.4 * Math.exp(y * 4)));
      const t = Math.pow(1 - y, 3);
      return mul([0.32 + 0.5 * t, 0.48 + 0.4 * t, 0.85 + 0.1 * t], k);
    }
    // studio: soft bright top, neutral walls, darker floor
    const y = dir[1];
    const top = clamp(y, 0, 1), bottom = clamp(-y, 0, 1);
    const v = 0.55 + 0.55 * Math.pow(top, 1.5) - 0.35 * Math.pow(bottom, 0.8);
    return mul([v * 0.97, v, v * 1.03], k);
  }

  // ---------- BSDF ----------
  function fresnelSchlick(cos, f0) {
    const m = Math.pow(1 - clamp(cos, 0, 1), 5);
    return [f0[0] + (1 - f0[0]) * m, f0[1] + (1 - f0[1]) * m, f0[2] + (1 - f0[2]) * m];
  }
  function ggxD(nh, a2) { const d = nh * nh * (a2 - 1) + 1; return a2 / (Math.PI * d * d); }
  function smithG1(nv, a2) { return (2 * nv) / (nv + Math.sqrt(a2 + (1 - a2) * nv * nv)); }

  // Visible-normal GGX sampling (Heitz 2018), local frame with z = normal.
  function sampleVndf(wo, alpha, r1, r2) {
    const vh = norm([alpha * wo[0], alpha * wo[1], wo[2]]);
    const lensq = vh[0] * vh[0] + vh[1] * vh[1];
    const T1 = lensq > 0 ? mul([-vh[1], vh[0], 0], 1 / Math.sqrt(lensq)) : [1, 0, 0];
    const T2 = cross(vh, T1);
    const r = Math.sqrt(r1), phi = 2 * Math.PI * r2;
    const t1 = r * Math.cos(phi);
    let t2 = r * Math.sin(phi);
    const s = 0.5 * (1 + vh[2]);
    t2 = (1 - s) * Math.sqrt(Math.max(0, 1 - t1 * t1)) + s * t2;
    const nh = add(add(mul(T1, t1), mul(T2, t2)), mul(vh, Math.sqrt(Math.max(0, 1 - t1 * t1 - t2 * t2))));
    return norm([alpha * nh[0], alpha * nh[1], Math.max(1e-6, nh[2])]);
  }

  function specularProbability(m, cosO) {
    if (m.metal >= 0.999) return 1;
    if (m.f0d <= 0 && m.metal <= 0) return 0;
    const f0 = m.f0d * (1 - m.metal) + lum(m.base) * m.metal;
    const f = f0 + (1 - f0) * Math.pow(1 - cosO, 5);
    return clamp(f + m.metal * 0.5, 0.08, 0.92);
  }

  // f(wo, wi) * cos(wi) and pdf, local frame. Opaque lobes only.
  function evalOpaque(m, wo, wi) {
    if (wi[2] <= 0 || wo[2] <= 0) return { f: [0, 0, 0], pdf: 0 };
    const h = norm(add(wo, wi));
    const f0 = [m.f0d + (m.base[0] - m.f0d) * m.metal, m.f0d + (m.base[1] - m.f0d) * m.metal, m.f0d + (m.base[2] - m.f0d) * m.metal];
    const F = m.f0d <= 0 && m.metal <= 0 ? [0, 0, 0] : fresnelSchlick(dot(wi, h), f0);
    const D = ggxD(h[2], m.alpha2);
    const G = smithG1(wo[2], m.alpha2) * smithG1(wi[2], m.alpha2);
    const spec = (D * G) / (4 * wo[2] * wi[2]);
    const kd = 1 - m.metal; // the glass lobe is chosen separately, with probability = transmission
    const diff = mul(m.base, kd * INV_PI);
    const f = [
      (diff[0] * (1 - F[0]) + F[0] * spec) * wi[2],
      (diff[1] * (1 - F[1]) + F[1] * spec) * wi[2],
      (diff[2] * (1 - F[2]) + F[2] * spec) * wi[2]
    ];
    const ps = specularProbability(m, wo[2]);
    const pdfSpec = (D * smithG1(wo[2], m.alpha2)) / (4 * wo[2]);
    const pdfDiff = wi[2] * INV_PI;
    return { f, pdf: ps * pdfSpec + (1 - ps) * pdfDiff };
  }

  // ---------- path tracing ----------
  function cameraRay(cam, aspect, px, py, width, height, rng) {
    const forward = norm(sub(cam.target, cam.eye));
    const right = norm(cross(forward, cam.up || [0, 1, 0]));
    const up = cross(right, forward);
    const fov = Number(cam.fov) || Math.PI / 4;
    const h = Math.tan(fov / 2), w = h * aspect;
    const sx = ((px + rng()) / width) * 2 - 1, sy = 1 - ((py + rng()) / height) * 2;
    let dir = norm(add(add(forward, mul(right, sx * w)), mul(up, sy * h)));
    let origin = cam.eye.slice();
    const fStop = Number(cam.fStop) || 0;
    if (fStop > 0) {
      // Thin lens: focal length from a 24 mm sensor height; aperture radius = f / (2 N).
      const focal = 12 / h;
      const radius = focal / (2 * fStop);
      const focusDistance = Number(cam.focusDistance) > 0 ? Number(cam.focusDistance) : len(sub(cam.target, cam.eye));
      const focusPoint = add(origin, mul(dir, focusDistance / dot(dir, forward)));
      const r = Math.sqrt(rng()) * radius, phi = 2 * Math.PI * rng();
      origin = add(origin, add(mul(right, r * Math.cos(phi)), mul(up, r * Math.sin(phi))));
      dir = norm(sub(focusPoint, origin));
    }
    return { origin, dir, forward };
  }

  function tracePath(scene, settings, lights, origin, dir, rng, firstHit) {
    let throughput = [1, 1, 1];
    const radiance = [0, 0, 0];
    const maxBounces = Math.max(1, settings.maxBounces | 0);
    const clampIndirect = Number(settings.clampIndirect) || 0;
    const addLight = (c, depth) => {
      let r = c;
      if (clampIndirect > 0 && depth > 0) { const l = Math.max(r[0], r[1], r[2]); if (l > clampIndirect) r = mul(r, clampIndirect / l); }
      radiance[0] += r[0]; radiance[1] += r[1]; radiance[2] += r[2];
    };
    let o = origin, d = dir;
    for (let depth = 0; depth <= maxBounces; depth++) {
      const hit = intersect(scene, o, d, Infinity, false);
      if (!hit) {
        if (depth === 0) { if (firstHit) firstHit.miss = true; if (settings.transparentBackground) break; }
        const e = environment(scene.environment, d);
        addLight([throughput[0] * e[0], throughput[1] * e[1], throughput[2] * e[2]], depth);
        break;
      }
      const p = add(o, mul(d, hit.t));
      const h = hitInfo(scene, hit, d);
      const shaded = shadeMaterial(scene, h.material, hit, p, h);
      const m = shaded.m;
      h.ns = shaded.ns;
      if (depth === 0 && firstHit) {
        firstHit.albedo = m.base; firstHit.normal = h.ns; firstHit.depth = hit.t; firstHit.object = h.object;
      }
      if (m.emission && h.front) addLight([throughput[0] * m.emission[0], throughput[1] * m.emission[1], throughput[2] * m.emission[2]], depth);

      const [t, b] = basis(h.ns);
      const toLocal = v => [dot(v, t), dot(v, b), dot(v, h.ns)];
      const wo = toLocal(mul(d, -1));
      if (wo[2] <= 0) wo[2] = 1e-4;
      const pOff = add(p, mul(h.ng, RAY_EPS * Math.max(1, len(p) * 1e-4)));

      // Glass lobe.
      if (m.transmission > 0 && rng() < m.transmission) {
        const eta = h.front ? 1 / m.ior : m.ior;
        const hm = m.rough > 0.05 ? toWorld(sampleVndf(wo, Math.sqrt(m.alpha2), rng(), rng()), t, b, h.ns) : h.ns;
        const cosI = clamp(-dot(d, hm), 0, 1);
        const sin2T = eta * eta * (1 - cosI * cosI);
        const f0 = Math.pow((1 - m.ior) / (1 + m.ior), 2);
        const F = sin2T >= 1 ? 1 : f0 + (1 - f0) * Math.pow(1 - cosI, 5);
        if (rng() < F) {
          d = norm(add(d, mul(hm, 2 * cosI)));
          o = pOff;
        } else {
          const cosT = Math.sqrt(Math.max(0, 1 - sin2T));
          d = norm(add(mul(d, eta), mul(hm, eta * cosI - cosT)));
          o = sub(p, mul(h.ng, RAY_EPS * Math.max(1, len(p) * 1e-4)));
          throughput = [throughput[0] * m.base[0], throughput[1] * m.base[1], throughput[2] * m.base[2]]; // tinted glass
        }
        continue;
      }

      // Direct light (next-event estimation): one light per bounce, picked in proportion to its power.
      if (lights.length) {
        let pick = 0, prob = 1;
        if (lights.length > 1) {
          const u = rng() * lights.totalPower;
          let acc = 0;
          for (pick = 0; pick < lights.length - 1; pick++) { acc += lights[pick].power; if (u < acc) break; }
          prob = lights[pick].power / lights.totalPower;
        }
        const s = sampleLight(lights[pick], p, rng);
        if (dot(s.wi, h.ng) > 0) {
          const e = evalOpaque(m, wo, toLocal(s.wi));
          if (e.f[0] + e.f[1] + e.f[2] > 0 && !intersect(scene, pOff, s.wi, s.dist === Infinity ? Infinity : s.dist - RAY_EPS * 2, true)) {
            const w = 1 / prob;
            addLight([throughput[0] * e.f[0] * s.radiance[0] * w, throughput[1] * e.f[1] * s.radiance[1] * w, throughput[2] * e.f[2] * s.radiance[2] * w], depth);
          }
        }
      }

      // Continue the path by sampling the BSDF.
      const ps = specularProbability(m, wo[2]);
      let wiLocal;
      if (rng() < ps) {
        const hl = sampleVndf(wo, Math.sqrt(m.alpha2), rng(), rng());
        wiLocal = sub(mul(hl, 2 * dot(wo, hl)), wo);
      } else {
        const r = Math.sqrt(rng()), phi = 2 * Math.PI * rng();
        wiLocal = [r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(Math.max(0, 1 - r * r))];
      }
      if (wiLocal[2] <= 0) break;
      const e = evalOpaque(m, wo, wiLocal);
      if (!(e.pdf > 0)) break;
      throughput = [throughput[0] * e.f[0] / e.pdf, throughput[1] * e.f[1] / e.pdf, throughput[2] * e.f[2] / e.pdf];
      const wi = toWorld(wiLocal, t, b, h.ns);
      if (dot(wi, h.ng) <= 0) break;
      o = pOff; d = wi;

      if (depth >= 3) { // Russian roulette
        const q = clamp(Math.max(throughput[0], throughput[1], throughput[2]), 0.05, 0.95);
        if (rng() > q) break;
        throughput = mul(throughput, 1 / q);
      }
    }
    return radiance;
  }

  // ---------- frame buffers ----------
  // A frame can hold a band of rows (rowOffset, rows) of a taller image (height).
  function createFrame(width, height, aovs, rowOffset = 0, rows = height) {
    const n = width * rows;
    const frame = { width, height, rowOffset, rows, samples: new Uint32Array(n), beauty: new Float32Array(n * 4), lumSq: new Float32Array(n) };
    if (aovs?.albedo) frame.albedo = new Float32Array(n * 3);
    if (aovs?.normal) frame.normal = new Float32Array(n * 3);
    if (aovs?.depth) frame.depth = new Float32Array(n);
    if (aovs?.objectId) frame.objectId = new Float32Array(n * 3);
    return frame;
  }

  // Render `passes` samples per pixel for rows [y0, y1). Sums are added into `frame`.
  function renderRows(scene, settings, frame, y0, y1, sampleStart, passes) {
    const width = frame.width, height = frame.height, aspect = width / height, rowOffset = frame.rowOffset || 0;
    const cam = Object.assign({}, scene.camera, settings.camera || {});
    const sceneLights = scene.lights;
    const useStudio = settings.lighting === "studio" || (settings.lighting !== "scene" && sceneLights.length === 0);
    const lights = useStudio ? studioLights(scene.sceneBounds) : sceneLights;
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y - rowOffset) * width + x;
        for (let s = 0; s < passes; s++) {
          const rng = makeRng(x, y, sampleStart + s, settings.seed);
          const ray = cameraRay(cam, aspect, x, y, width, height, rng);
          const first = {};
          const c = tracePath(scene, settings, lights, ray.origin, ray.dir, rng, first);
          const ok = Number.isFinite(c[0] + c[1] + c[2]);
          frame.beauty[i * 4] += ok ? c[0] : 0;
          frame.beauty[i * 4 + 1] += ok ? c[1] : 0;
          frame.beauty[i * 4 + 2] += ok ? c[2] : 0;
          frame.beauty[i * 4 + 3] += first.miss ? 0 : 1;
          if (ok) { const l = lum(c); frame.lumSq[i] += l * l; }
          if (!first.miss && first.albedo) {
            if (frame.albedo) { frame.albedo[i * 3] += first.albedo[0]; frame.albedo[i * 3 + 1] += first.albedo[1]; frame.albedo[i * 3 + 2] += first.albedo[2]; }
            if (frame.normal) { frame.normal[i * 3] += first.normal[0]; frame.normal[i * 3 + 1] += first.normal[1]; frame.normal[i * 3 + 2] += first.normal[2]; }
            if (frame.depth) frame.depth[i] += dot(sub(add(ray.origin, mul(ray.dir, first.depth)), cam.eye), ray.forward);
            if (frame.objectId) { const id = scene.objects[first.object].idColor; frame.objectId[i * 3] += id[0]; frame.objectId[i * 3 + 1] += id[1]; frame.objectId[i * 3 + 2] += id[2]; }
          }
        }
        frame.samples[i] += passes;
      }
    }
    return frame;
  }

  // Add a band frame's sums into the full frame.
  function mergeFrame(into, band) {
    const offset = (band.rowOffset || 0) * into.width, n = band.width * band.rows;
    for (let i = 0; i < n; i++) into.samples[offset + i] += band.samples[i];
    const addInto = (key, comps) => { if (!into[key] || !band[key]) return; const a = into[key], b = band[key], o = offset * comps; for (let i = 0; i < n * comps; i++) a[o + i] += b[i]; };
    addInto("beauty", 4); addInto("lumSq", 1); addInto("albedo", 3); addInto("normal", 3); addInto("depth", 1); addInto("objectId", 3);
    return into;
  }

  // ---------- denoiser ----------
  // Edge-avoiding a-trous wavelet filter (Dammertz et al. 2010) with variance-guided colour
  // weights (as in SVGF, Schied et al. 2017). Lighting is filtered with the surface colour
  // divided out, so texture detail stays sharp; normals, depth and coverage stop blur at edges.
  // Returns a new beauty array of averaged (not summed) RGBA, the same layout as beauty.
  function denoise(frame, options = {}) {
    const w = frame.width, h = frame.height, n = w * h;
    const iterations = Math.max(1, Math.min(6, options.iterations || 4));
    const strength = Math.max(0.1, Number(options.strength) || 1);
    const spp = new Float32Array(n);
    const cov = new Float32Array(n), alb = new Float32Array(n * 3), nrm = new Float32Array(n * 3), dep = new Float32Array(n);
    let light = new Float32Array(n * 3), variance = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = frame.samples[i] || 1;
      spp[i] = s;
      const c = frame.beauty[i * 4 + 3];
      cov[i] = c / s;
      const r = frame.beauty[i * 4] / s, g = frame.beauty[i * 4 + 1] / s, b = frame.beauty[i * 4 + 2] / s;
      let a = [1, 1, 1];
      if (c > 0 && frame.albedo) a = [frame.albedo[i * 3] / c, frame.albedo[i * 3 + 1] / c, frame.albedo[i * 3 + 2] / c].map(v => Math.max(0.02, v));
      alb[i * 3] = a[0]; alb[i * 3 + 1] = a[1]; alb[i * 3 + 2] = a[2];
      light[i * 3] = r / a[0]; light[i * 3 + 1] = g / a[1]; light[i * 3 + 2] = b / a[2];
      if (c > 0 && frame.normal) { const nx = frame.normal[i * 3] / c, ny = frame.normal[i * 3 + 1] / c, nz = frame.normal[i * 3 + 2] / c, l = Math.hypot(nx, ny, nz) || 1; nrm[i * 3] = nx / l; nrm[i * 3 + 1] = ny / l; nrm[i * 3 + 2] = nz / l; }
      dep[i] = c > 0 && frame.depth ? frame.depth[i] / c : 0;
      // Variance of the pixel's mean brightness, in demodulated units.
      const mean = lum([r, g, b]), meanSq = (frame.lumSq ? frame.lumSq[i] : mean * mean * s) / s;
      const al = Math.max(0.02, lum(a));
      variance[i] = Math.max(0, meanSq - mean * mean) / s / (al * al);
    }
    // A few samples give a poor per-pixel variance estimate, so average it over a 3x3
    // neighbourhood (same coverage only) before filtering, as SVGF does.
    {
      const g = [1 / 4, 1 / 2, 1 / 4], smoothed = new Float32Array(n);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = y * w + x;
        let sw = 0, sv = 0;
        for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
          const yy = y + j, xx = x + k;
          if (yy < 0 || yy >= h || xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if ((cov[q] > 0.5) !== (cov[p] > 0.5)) continue;
          const wt = g[j + 1] * g[k + 1];
          sw += wt; sv += wt * variance[q];
        }
        smoothed[p] = sv / sw;
      }
      variance = smoothed;
    }
    const kernel = [1 / 16, 1 / 4, 3 / 8, 1 / 4, 1 / 16];
    for (let it = 0; it < iterations; it++) {
      const step = 1 << it;
      const out = new Float32Array(n * 3), outVar = new Float32Array(n);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const lp = lum([light[p * 3], light[p * 3 + 1], light[p * 3 + 2]]);
        const sigmaL = 2 * Math.sqrt(variance[p]) * strength + 1e-4; // strength 1 = tuned default; higher = smoother
        const zp = dep[p], covered = cov[p] > 0.5;
        let sw = 0, sr = 0, sg = 0, sb = 0, sv = 0;
        for (let j = -2; j <= 2; j++) {
          const yy = y + j * step;
          if (yy < 0 || yy >= h) continue;
          for (let k = -2; k <= 2; k++) {
            const xx = x + k * step;
            if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if ((cov[q] > 0.5) !== covered) continue;
            let wt = kernel[j + 2] * kernel[k + 2];
            if (q !== p) {
              if (covered) {
                const nd = nrm[p * 3] * nrm[q * 3] + nrm[p * 3 + 1] * nrm[q * 3 + 1] + nrm[p * 3 + 2] * nrm[q * 3 + 2];
                wt *= Math.pow(Math.max(0, nd), 64);
                wt *= Math.exp(-Math.abs(zp - dep[q]) / (0.02 * zp * step + 1e-3));
              }
              const lq = lum([light[q * 3], light[q * 3 + 1], light[q * 3 + 2]]);
              wt *= Math.exp(-Math.abs(lp - lq) / sigmaL);
            }
            if (!(wt > 0)) continue;
            sw += wt; sr += wt * light[q * 3]; sg += wt * light[q * 3 + 1]; sb += wt * light[q * 3 + 2]; sv += wt * wt * variance[q];
          }
        }
        out[p * 3] = sr / sw; out[p * 3 + 1] = sg / sw; out[p * 3 + 2] = sb / sw;
        outVar[p] = sv / (sw * sw);
      }
      light = out; variance = outVar;
    }
    const result = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      result[i * 4] = light[i * 3] * alb[i * 3]; result[i * 4 + 1] = light[i * 3 + 1] * alb[i * 3 + 1]; result[i * 4 + 2] = light[i * 3 + 2] * alb[i * 3 + 2];
      result[i * 4 + 3] = cov[i];
    }
    return result;
  }

  // A frame-like view whose beauty is the denoised result (samples = 1), for display and saving.
  function denoisedFrame(frame, options) {
    const beauty = denoise(frame, options);
    return Object.assign({}, frame, { beauty, samples: new Uint32Array(frame.width * frame.height).fill(1), denoised: true });
  }

  // ---------- colour management ----------
  const VIEW_TRANSFORMS = {
    standard: { label: "Standard (sRGB)", map: c => c.map(v => clamp(v, 0, 1)) },
    aces: { label: "Filmic (ACES)", map: c => c.map(v => { v = Math.max(0, v) * 0.6; return clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), 0, 1); }) },
    agx: { label: "AgX", map: agx },
    raw: { label: "Raw (no transform)", map: c => c.map(v => clamp(v, 0, 1)), raw: true }
  };
  // Minimal AgX (Troy Sobotka's design; polynomial fit by Benjamin Wrensch).
  function agx(c) {
    const m = [[0.842479062253094, 0.0423282422610123, 0.0423756549057051], [0.0784335999999992, 0.878468636469772, 0.0784336], [0.0792237451477643, 0.0791661274605434, 0.879142973793104]];
    const mi = [[1.19687900512017, -0.0528968517574562, -0.0529716355144438], [-0.0980208811401368, 1.15190312990417, -0.0980434501171241], [-0.0990297440797205, -0.0989611768448433, 1.15107367264116]];
    const apply = (M, v) => [M[0][0] * v[0] + M[1][0] * v[1] + M[2][0] * v[2], M[0][1] * v[0] + M[1][1] * v[1] + M[2][1] * v[2], M[0][2] * v[0] + M[1][2] * v[1] + M[2][2] * v[2]];
    const minEv = -12.47393, maxEv = 4.026069;
    let v = apply(m, c).map(x => clamp((Math.log2(Math.max(1e-10, x)) - minEv) / (maxEv - minEv), 0, 1));
    v = v.map(x => { const x2 = x * x, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; });
    v = apply(mi, v).map(x => Math.pow(clamp(x, 0, 1), 2.2)); // back to linear for the sRGB encode
    return v;
  }

  // Beauty (sums) -> display RGBA bytes.
  function toDisplay(frame, cm, transparent, out) {
    const n = frame.width * frame.height;
    const bytes = out || new Uint8ClampedArray(n * 4);
    const view = VIEW_TRANSFORMS[cm?.view] || VIEW_TRANSFORMS.aces;
    const k = Math.pow(2, Number(cm?.exposure) || 0);
    const g = 1 / Math.max(0.1, Number(cm?.gamma) || 1);
    const contrast = cm?.look === "contrast";
    for (let i = 0; i < n; i++) {
      const s = frame.samples[i] || 1;
      let c = [frame.beauty[i * 4] / s * k, frame.beauty[i * 4 + 1] / s * k, frame.beauty[i * 4 + 2] / s * k];
      c = view.map(c);
      let out3 = view.raw ? c : c.map(linearToSrgb);
      if (g !== 1) out3 = out3.map(v => Math.pow(v, g));
      if (contrast) out3 = out3.map(v => clamp(0.5 + (v - 0.5) * 1.25, 0, 1));
      bytes[i * 4] = out3[0] * 255 + 0.5; bytes[i * 4 + 1] = out3[1] * 255 + 0.5; bytes[i * 4 + 2] = out3[2] * 255 + 0.5;
      bytes[i * 4 + 3] = transparent ? (frame.beauty[i * 4 + 3] / s) * 255 + 0.5 : 255;
    }
    return bytes;
  }

  // AOV -> display bytes (albedo sRGB, normal 0.5+0.5n, depth near-white to far-black, object id colours).
  function aovToDisplay(frame, name) {
    const n = frame.width * frame.height, bytes = new Uint8ClampedArray(n * 4);
    let near = Infinity, far = 0;
    if (name === "depth") for (let i = 0; i < n; i++) { const c = frame.beauty[i * 4 + 3]; if (c > 0) { const d = frame.depth[i] / c; near = Math.min(near, d); far = Math.max(far, d); } }
    for (let i = 0; i < n; i++) {
      const cov = name === "depth" || name === "albedo" || name === "normal" || name === "objectId" ? frame.beauty[i * 4 + 3] : 0;
      let rgb = [0, 0, 0];
      if (cov > 0) {
        if (name === "albedo") rgb = [0, 1, 2].map(k => linearToSrgb(frame.albedo[i * 3 + k] / cov));
        else if (name === "normal") rgb = [0, 1, 2].map(k => 0.5 + 0.5 * clamp(frame.normal[i * 3 + k] / cov, -1, 1));
        else if (name === "depth") { const d = frame.depth[i] / cov; const v = far > near ? 1 - (d - near) / (far - near) : 1; rgb = [v, v, v]; }
        else if (name === "objectId") rgb = [0, 1, 2].map(k => frame.objectId[i * 3 + k] / cov);
      }
      bytes[i * 4] = rgb[0] * 255 + 0.5; bytes[i * 4 + 1] = rgb[1] * 255 + 0.5; bytes[i * 4 + 2] = rgb[2] * 255 + 0.5; bytes[i * 4 + 3] = 255;
    }
    return bytes;
  }

  // Linear float channels for EXR export (averaged per pixel, top row first).
  function exrChannels(frame, aovs) {
    const n = frame.width * frame.height;
    const ch = {};
    const make = () => new Float32Array(n);
    ch.R = make(); ch.G = make(); ch.B = make(); ch.A = make();
    for (let i = 0; i < n; i++) {
      const s = frame.samples[i] || 1;
      ch.R[i] = frame.beauty[i * 4] / s; ch.G[i] = frame.beauty[i * 4 + 1] / s; ch.B[i] = frame.beauty[i * 4 + 2] / s; ch.A[i] = frame.beauty[i * 4 + 3] / s;
    }
    const perHit = (src, k, comps) => { const out = make(); for (let i = 0; i < n; i++) { const c = frame.beauty[i * 4 + 3]; out[i] = c > 0 ? src[i * comps + k] / c : 0; } return out; };
    if (aovs?.albedo && frame.albedo) { ch["albedo.R"] = perHit(frame.albedo, 0, 3); ch["albedo.G"] = perHit(frame.albedo, 1, 3); ch["albedo.B"] = perHit(frame.albedo, 2, 3); }
    if (aovs?.normal && frame.normal) { ch["N.X"] = perHit(frame.normal, 0, 3); ch["N.Y"] = perHit(frame.normal, 1, 3); ch["N.Z"] = perHit(frame.normal, 2, 3); }
    if (aovs?.depth && frame.depth) ch.Z = perHit(frame.depth, 0, 1);
    if (aovs?.objectId && frame.objectId) { ch["id.R"] = perHit(frame.objectId, 0, 3); ch["id.G"] = perHit(frame.objectId, 1, 3); ch["id.B"] = perHit(frame.objectId, 2, 3); }
    return ch;
  }

  // ---------- OpenEXR writer (scanline, uncompressed, 32-bit float) ----------
  function encodeExr(width, height, channels) {
    const names = Object.keys(channels).sort();
    const enc = s => Array.from(s).map(c => c.charCodeAt(0));
    const header = [];
    const i32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); return Array.from(b); };
    const f32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return Array.from(b); };
    const attr = (name, type, bytes) => { header.push(...enc(name), 0, ...enc(type), 0, ...i32(bytes.length), ...bytes); };
    const chlist = [];
    for (const name of names) chlist.push(...enc(name), 0, ...i32(2), 0, 0, 0, 0, ...i32(1), ...i32(1));
    chlist.push(0);
    attr("channels", "chlist", chlist);
    attr("compression", "compression", [0]);
    attr("dataWindow", "box2i", [...i32(0), ...i32(0), ...i32(width - 1), ...i32(height - 1)]);
    attr("displayWindow", "box2i", [...i32(0), ...i32(0), ...i32(width - 1), ...i32(height - 1)]);
    attr("lineOrder", "lineOrder", [0]);
    attr("pixelAspectRatio", "float", f32(1));
    attr("screenWindowCenter", "v2f", [...f32(0), ...f32(0)]);
    attr("screenWindowWidth", "float", f32(1));
    header.push(0);
    const lineBytes = names.length * width * 4;
    const blockBytes = 8 + lineBytes;
    const start = 8 + header.length + height * 8;
    const total = start + height * blockBytes;
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    view.setInt32(0, 20000630, true);
    view.setInt32(4, 2, true);
    out.set(header, 8);
    let p = 8 + header.length;
    for (let y = 0; y < height; y++) { view.setBigUint64(p, BigInt(start + y * blockBytes), true); p += 8; }
    for (let y = 0; y < height; y++) {
      view.setInt32(p, y, true); view.setInt32(p + 4, lineBytes, true); p += 8;
      for (const name of names) {
        const data = channels[name];
        for (let x = 0; x < width; x++) { view.setFloat32(p, data[y * width + x], true); p += 4; }
      }
    }
    return out;
  }

  // Reader for the files encodeExr writes (used by tests and "Open render").
  function decodeExr(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getInt32(0, true) !== 20000630) throw new Error("Not an OpenEXR file");
    let p = 8;
    const str = () => { let s = ""; while (bytes[p]) s += String.fromCharCode(bytes[p++]); p++; return s; };
    const attrs = {};
    let names = [];
    for (;;) {
      const name = str();
      if (!name) break;
      const type = str(), size = view.getInt32(p, true); p += 4;
      if (type === "chlist") {
        let q = p; names = [];
        while (bytes[q]) { let s = ""; while (bytes[q]) s += String.fromCharCode(bytes[q++]); q++; names.push(s); q += 16; }
      }
      if (type === "box2i") attrs[name] = [0, 1, 2, 3].map(k => view.getInt32(p + k * 4, true));
      p += size;
    }
    const [x0, y0, x1, y1] = attrs.dataWindow;
    const width = x1 - x0 + 1, height = y1 - y0 + 1;
    p += height * 8;
    const channels = Object.fromEntries(names.map(n => [n, new Float32Array(width * height)]));
    for (let y = 0; y < height; y++) {
      const line = view.getInt32(p, true); p += 8;
      for (const n of names) for (let x = 0; x < width; x++) { channels[n][line * width + x] = view.getFloat32(p, true); p += 4; }
    }
    return { width, height, channels };
  }

  // ---------- ZIP writer (stored, for batch renders) ----------
  const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function encodeZip(files) {
    const encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
    const toBytes = s => encoder ? encoder.encode(s) : Uint8Array.from(Buffer.from(s, "utf8"));
    const locals = [], centrals = [];
    let offset = 0;
    for (const file of files) {
      const name = toBytes(file.name), data = file.bytes, crc = crc32(data);
      const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
      lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true);
      local.set(name, 30);
      const central = new Uint8Array(46 + name.length), cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
      central.set(name, 46);
      locals.push(local, data); centrals.push(central);
      offset += local.length + data.length;
    }
    const centralSize = centrals.reduce((s, c) => s + c.length, 0);
    const end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
    const parts = [...locals, ...centrals, end];
    const out = new Uint8Array(parts.reduce((s, b) => s + b.length, 0));
    let p = 0;
    for (const b of parts) { out.set(b, p); p += b.length; }
    return out;
  }

  // ---------- render layers ----------
  // Layer: { name, objectIds: null | [ids], override: "none" | "clay" | "glossy" }.
  function applyLayer(scene, layer) {
    if (!layer) return scene;
    const keep = Array.isArray(layer.objectIds) && layer.objectIds.length ? new Set(layer.objectIds.map(String)) : null;
    const override = layer.override === "clay" ? { color: [0.8, 0.8, 0.8, 1], metalness: 0, roughness: 0.7, emission: 0 }
      : layer.override === "glossy" ? { color: [0.75, 0.75, 0.75, 1], metalness: 0, roughness: 0.15, emission: 0 } : null;
    return Object.assign({}, scene, {
      objects: (scene.objects || []).filter(o => !keep || keep.has(String(o.id))).map(o => override ? Object.assign({}, o, { material: override }) : o)
    });
  }

  const RenderKernel = {
    VERSION, LIGHT_REFERENCE_MM, EMISSION_SCALE, VIEW_TRANSFORMS: Object.fromEntries(Object.entries(VIEW_TRANSFORMS).map(([k, v]) => [k, v.label])),
    defaultSettings, compileScene, intersect, intersectBrute, renderRows, createFrame, mergeFrame, toDisplay, aovToDisplay,
    exrChannels, denoise, denoisedFrame, encodeExr, decodeExr, encodeZip, crc32, applyLayer, srgbToLinear, linearToSrgb, environment,
    _internal: { evalOpaque, sampleVndf, makeRng, studioLights, tracePath, cameraRay, hitInfo, surfaceContext }
  };
  if (typeof module === "object" && module.exports) module.exports = RenderKernel;
  root.ContinuumRenderKernel = RenderKernel;
})(typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : globalThis);
