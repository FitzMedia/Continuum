"use strict";
/*
 * Fewer triangles for the same shape. Edges are collapsed cheapest first, by
 * how far the result moves from the original surfaces (quadric error), and a
 * sealed mesh stays sealed. The surface moves no more than about `tolerance` mm.
 */
(function (global) {
  function slimMesh(mesh, tolerance = .05) {
    const P = Float64Array.from(mesh.positions), I = Int32Array.from(mesh.indices), n = P.length / 3, m = I.length / 3, limit = tolerance * tolerance;
    const Q = new Float64Array(n * 10), alive = new Uint8Array(m).fill(1), faces = Array.from({ length: n }, () => []), gone = new Uint8Array(n), stamp = new Int32Array(n);
    const plane = (a, b, c) => { const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2]; const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z); return l > 1e-12 ? [x / l, y / l, z / l, l] : null; };
    for (let f = 0; f < m; f += 1) {
      const ids = [I[f * 3], I[f * 3 + 1], I[f * 3 + 2]]; for (const v of ids) faces[v].push(f);
      const p = plane(...ids); if (!p) continue; const [a, b, c] = p, d = -(a * P[ids[0] * 3] + b * P[ids[0] * 3 + 1] + c * P[ids[0] * 3 + 2]), q = [a * a, a * b, a * c, a * d, b * b, b * c, b * d, c * c, c * d, d * d];
      for (const v of ids) for (let k = 0; k < 10; k += 1) Q[v * 10 + k] += q[k];
    }
    const error = (u, v, x, y, z) => { const q = k => Q[u * 10 + k] + Q[v * 10 + k]; return q(0) * x * x + 2 * q(1) * x * y + 2 * q(2) * x * z + 2 * q(3) * x + q(4) * y * y + 2 * q(5) * y * z + 2 * q(6) * y + q(7) * z * z + 2 * q(8) * z + q(9); };
    const heap = [], up = i => { const row = heap[i]; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= row[0]) break; heap[i] = heap[p]; i = p; } heap[i] = row; };
    const pop = () => { const top = heap[0], row = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c += 1; if (heap[c][0] >= row[0]) break; heap[i] = heap[c]; i = c; } heap[i] = row; } return top; };
    const keep = mesh.keep || null; // points shared with a touching part never move
    const offer = (u, v) => {
      if (keep && (keep[u] || keep[v])) return;
      let best = null; const spots = [[P[u * 3], P[u * 3 + 1], P[u * 3 + 2]], [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]]; spots.push(spots[0].map((a, k) => (a + spots[1][k]) / 2));
      const size = (spots[0][0] - spots[1][0]) ** 2 + (spots[0][1] - spots[1][1]) ** 2 + (spots[0][2] - spots[1][2]) ** 2;
      for (const s of spots) { const e = Math.max(0, error(u, v, ...s)); if (!best || e < best[0]) best = [e, s]; }
      if (best[0] <= limit) { heap.push([best[0] + size * 1e-7, u, v, stamp[u], stamp[v], best[1]]); up(heap.length - 1); }
    };
    const around = v => { const out = new Set(); for (const f of faces[v]) if (alive[f]) for (let k = 0; k < 3; k += 1) if (I[f * 3 + k] !== v) out.add(I[f * 3 + k]); return out; };
    for (let v = 0; v < n; v += 1) for (const w of around(v)) if (v < w) offer(v, w);
    // Would moving a corner of these faces to the new spot fold one over or squash it?
    const folds = (v, other, s) => { for (const f of faces[v]) { if (!alive[f]) continue; const ids = [I[f * 3], I[f * 3 + 1], I[f * 3 + 2]]; if (ids.includes(other)) continue; const old = plane(...ids), keep = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]; P.set(s, v * 3); const next = plane(...ids); let long = 0; for (let k = 0; k < 3; k += 1) { const a = ids[k] * 3, b = ids[(k + 1) % 3] * 3; long = Math.max(long, (P[a] - P[b]) ** 2 + (P[a + 1] - P[b + 1]) ** 2 + (P[a + 2] - P[b + 2]) ** 2); } P.set(keep, v * 3); if (!next || next[3] < long * .02 || (old && old[0] * next[0] + old[1] * next[1] + old[2] * next[2] < .5)) return true; } return false; };
    while (heap.length) {
      const [, u, v, su, sv, s] = pop(); if (gone[u] || gone[v] || stamp[u] !== su || stamp[v] !== sv) continue;
      const nu = around(u), nv = around(v); let shared = 0; for (const w of nu) if (nv.has(w)) shared += 1;
      const both = faces[u].filter(f => alive[f] && (I[f * 3] === v || I[f * 3 + 1] === v || I[f * 3 + 2] === v)); if (shared !== 2 || both.length !== 2 || nu.size + nv.size < 8 || nu.size + nv.size > 26 || folds(u, v, s) || folds(v, u, s)) continue;
      for (const f of both) alive[f] = 0;
      for (const f of faces[v]) if (alive[f]) { for (let k = 0; k < 3; k += 1) if (I[f * 3 + k] === v) I[f * 3 + k] = u; faces[u].push(f); }
      faces[u] = faces[u].filter(f => alive[f]); faces[v] = []; gone[v] = 1; P.set(s, u * 3); for (let k = 0; k < 10; k += 1) Q[u * 10 + k] += Q[v * 10 + k];
      stamp[u] += 1; for (const w of around(u)) offer(u, w);
    }
    const map = new Int32Array(n).fill(-1), positions = [], indices = [];
    for (let f = 0; f < m; f += 1) if (alive[f]) for (let k = 0; k < 3; k += 1) { const v = I[f * 3 + k]; if (map[v] < 0) { map[v] = positions.length / 3; positions.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); } indices.push(map[v]); }
    return { positions, indices };
  }

  // The same mesh as a scene part: shared points, rounded, in the part's own unit box.
  function toPart(mesh, hash) {
    const { positions: P, indices: I } = mesh, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 1) { min[i % 3] = Math.min(min[i % 3], P[i]); max[i % 3] = Math.max(max[i % 3], P[i]); }
    const position = min.map((v, k) => (v + max[k]) / 2), dimensions = min.map((v, k) => Math.max(.1, max[k] - v)), tidy = v => Math.round(v * 1e5) / 1e5;
    // Soft across a smooth surface, crisp at a real edge, so parts that touch look flush.
    const corners = Array.from({ length: P.length / 3 }, () => []), flat = [];
    for (let i = 0; i < I.length; i += 3) { const [a, b, c] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3], u = [0, 1, 2].map(k => P[b + k] - P[a + k]), v = [0, 1, 2].map(k => P[c + k] - P[a + k]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1; flat.push([n[0] / l, n[1] / l, n[2] / l, l]); for (let k = 0; k < 3; k += 1) corners[I[i + k]].push(i / 3); }
    const spot = [], bend = [], order = new Array(I.length), at = v => Math.round(v * 1e3) / 1e3;
    corners.forEach((faces, v) => { const made = []; for (const f of faces) { const n = [0, 0, 0]; for (const g of faces) if (flat[f][0] * flat[g][0] + flat[f][1] * flat[g][1] + flat[f][2] * flat[g][2] > .6) for (let k = 0; k < 3; k += 1) n[k] += flat[g][k] * flat[g][3]; const l = Math.hypot(...n) || 1, unit = n.map(x => at(x / l)); let row = made.find(m => m.unit[0] * unit[0] + m.unit[1] * unit[1] + m.unit[2] * unit[2] > .985); if (!row) { row = { unit, id: spot.length / 3 }; made.push(row); for (let k = 0; k < 3; k += 1) { spot.push(tidy((P[v * 3 + k] - position[k]) / dimensions[k])); bend.push(unit[k]); } } for (let k = 0; k < 3; k += 1) if (I[f * 3 + k] === v) order[f * 3 + k] = row.id; } });
    const out = { positions: spot, normals: bend, indices: order, bounds: { min: [-.5, -.5, -.5], max: [.5, .5, .5] } };
    return { mesh: out, mesh_hash: hash ? hash(out) : "", position, rotation: [0, 0, 0], dimensions, triangle_count: I.length / 3 };
  }

  const API = { slimMesh, toPart };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  global.ContinuumMeshSlim = API;
})(typeof window !== "undefined" ? window : globalThis);
