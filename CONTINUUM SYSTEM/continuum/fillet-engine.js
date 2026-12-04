"use strict";
/*
 * Round edges on any solid (boolean results, imported meshes, anything without an
 * exact parametric form). Pure; runs in the page, in workers and in Node.
 *
 * Method: rolling-ball rounding by morphological opening / closing of the solid.
 *   outer edges (convex): opening  = grow(shrink(S, r), r)
 *   inner corners (concave): closing = shrink(grow(S, r), r)
 * 1. Exact signed distance from the mesh on a grid (inside/outside by ray parity along X,
 *    distance to the nearest triangle inside a narrow band).
 * 2. The shrunk (or grown) surface is taken at sub-cell precision from the zero crossings of
 *    d ± r; distances to those crossing points are splatted back into the band, giving the
 *    rounded field without staircase error.
 * 3. Marching tetrahedra (Freudenthal split, shared edge vertices) gives a sealed surface.
 * Accuracy is a small fraction of the cell size; flat faces stay flat.
 */
(function (root) {
  const BIG = 1e9;
  const CUBE = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const CUBE_EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

  function bounds(P) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { const v = P[i + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    return { lo, hi };
  }

  // Squared distance from point (px,py,pz) to triangle abc (Ericson, Real-Time Collision Detection 5.1.5).
  function pointTri2(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
    const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
    const apx = px - ax, apy = py - ay, apz = pz - az;
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    let qx, qy, qz;
    if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; }
    else {
      const bpx = px - bx, bpy = py - by, bpz = pz - bz;
      const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
      if (d3 >= 0 && d4 <= d3) { qx = bx; qy = by; qz = bz; }
      else {
        const vc = d1 * d4 - d3 * d2;
        if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); qx = ax + abx * v; qy = ay + aby * v; qz = az + abz * v; }
        else {
          const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
          const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
          if (d6 >= 0 && d5 <= d6) { qx = cx; qy = cy; qz = cz; }
          else {
            const vb = d5 * d2 - d1 * d6;
            if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); qx = ax + acx * w; qy = ay + acy * w; qz = az + acz * w; }
            else {
              const va = d3 * d6 - d5 * d4;
              if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); qx = bx + (cx - bx) * w; qy = by + (cy - by) * w; qz = bz + (cz - bz) * w; }
              else { const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w; }
            }
          }
        }
      }
    }
    CLOSEST[0] = qx; CLOSEST[1] = qy; CLOSEST[2] = qz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return dx * dx + dy * dy + dz * dz;
  }
  const CLOSEST = new Float64Array(3);

  function makeGrid(lo, hi, h) {
    const nx = Math.ceil((hi[0] - lo[0]) / h) + 1, ny = Math.ceil((hi[1] - lo[1]) / h) + 1, nz = Math.ceil((hi[2] - lo[2]) / h) + 1;
    return { lo, h, nx, ny, nz, n: nx * ny * nz };
  }

  // Signed distance of the mesh at every grid node (exact inside the band, ±BIG beyond).
  function signedDistance(mesh, g, band) {
    const P = mesh.positions, I = mesh.indices, { lo, h, nx, ny, nz } = g;
    const inside = new Uint8Array(g.n);
    // Inside/outside: count crossings of rays along +X through each (j,k) row.
    // Rows are nudged by an irrational fraction of a cell so they never run along an edge.
    const ey = h * 1.37e-5, ez = h * 2.71e-5;
    const rows = new Map();
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const ay = P[a + 1], az = P[a + 2], by = P[b + 1], bz = P[b + 2], cy = P[c + 1], cz = P[c + 2];
      const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - lo[1] - ey) / h)), j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - lo[1] - ey) / h));
      const k0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - lo[2] - ez) / h)), k1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - lo[2] - ez) / h));
      if (j0 > j1 || k0 > k1) continue;
      const det = (by - ay) * (cz - az) - (cy - ay) * (bz - az);
      if (Math.abs(det) < 1e-18) continue; // edge-on triangle: its neighbours carry the crossing
      for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) {
        const y = lo[1] + j * h + ey, z = lo[2] + k * h + ez;
        const u = ((y - ay) * (cz - az) - (cy - ay) * (z - az)) / det, v = ((by - ay) * (z - az) - (y - ay) * (bz - az)) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const x = P[a] + (P[b] - P[a]) * u + (P[c] - P[a]) * v;
        const key = j + ny * k;
        let list = rows.get(key); if (!list) rows.set(key, list = []);
        list.push(x);
      }
    }
    for (const [key, xs] of rows) {
      xs.sort((p, q) => p - q);
      const j = key % ny, k = (key - j) / ny, base = nx * (j + ny * k);
      for (let m = 0; m + 1 < xs.length; m += 2) {
        const i0 = Math.max(0, Math.ceil((xs[m] - lo[0]) / h)), i1 = Math.min(nx - 1, Math.floor((xs[m + 1] - lo[0]) / h));
        for (let i = i0; i <= i1; i++) inside[base + i] = 1;
      }
    }
    // Distance inside the band.
    const d2 = new Float32Array(g.n).fill(Infinity), B2 = band * band, tri = new Int32Array(g.n).fill(-1);
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const ax = P[a], ay = P[a + 1], az = P[a + 2], bx = P[b], by = P[b + 1], bz = P[b + 2], cx = P[c], cy = P[c + 1], cz = P[c + 2];
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - band - lo[0]) / h)), i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx, cx) + band - lo[0]) / h));
      const j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - band - lo[1]) / h)), j1 = Math.min(ny - 1, Math.ceil((Math.max(ay, by, cy) + band - lo[1]) / h));
      const k0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - band - lo[2]) / h)), k1 = Math.min(nz - 1, Math.ceil((Math.max(az, bz, cz) + band - lo[2]) / h));
      for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) {
        const z = lo[2] + k * h, y = lo[1] + j * h, row = nx * (j + ny * k);
        for (let i = i0; i <= i1; i++) {
          const q = pointTri2(lo[0] + i * h, y, z, ax, ay, az, bx, by, bz, cx, cy, cz);
          if (q < d2[row + i] && q <= B2) { d2[row + i] = q; tri[row + i] = t; }
        }
      }
    }
    const d = new Float32Array(g.n);
    for (let q = 0; q < g.n; q++) { const m = d2[q] === Infinity ? BIG : Math.sqrt(d2[q]); d[q] = inside[q] ? -m : m; }
    // Exact gradient of d at a node: direction from its nearest surface point (one-sided across
    // the medial axis, so sharp edges of offset surfaces keep their two face directions).
    const gradient = q => {
      const t = tri[q]; if (t < 0) return null;
      const i = q % nx, j = ((q - i) / nx) % ny, k = (q - i - nx * j) / (nx * ny);
      const x = lo[0] + i * h, y = lo[1] + j * h, z = lo[2] + k * h;
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      pointTri2(x, y, z, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]);
      // Face normal of the nearest triangle, turned to agree with the true gradient. Nodes just
      // outside a sharp edge see the edge radially; the face normal keeps both faces crisp.
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      let nx_ = uy * vz - uz * vy, ny_ = uz * vx - ux * vz, nz_ = ux * vy - uy * vx;
      const nl = Math.hypot(nx_, ny_, nz_) || 1; nx_ /= nl; ny_ /= nl; nz_ /= nl;
      const gx = x - CLOSEST[0], gy = y - CLOSEST[1], gz = z - CLOSEST[2], s = inside[q] ? -1 : 1;
      if (Math.hypot(gx, gy, gz) > 1e-9 && (nx_ * gx + ny_ * gy + nz_ * gz) * s < 0) { nx_ = -nx_; ny_ = -ny_; nz_ = -nz_; }
      return [nx_, ny_, nz_];
    };
    return { d, gradient };
  }

  // Gradient by central differences (for fields that no longer come straight from the mesh).
  function fieldGradient(f, g) {
    const { nx, ny, nz } = g;
    return q => {
      const i = q % nx, j = ((q - i) / nx) % ny, k = (q - i - nx * j) / (nx * ny);
      const at = (o, ok) => ok && Math.abs(f[q + o]) < BIG ? f[q + o] : f[q];
      const gx = at(1, i + 1 < nx) - at(-1, i > 0), gy = at(nx, j + 1 < ny) - at(-nx, j > 0), gz = at(nx * ny, k + 1 < nz) - at(-nx * ny, k > 0);
      const l = Math.hypot(gx, gy, gz); return l > 0 ? [gx / l, gy / l, gz / l] : null;
    };
  }

  // Least-squares point for a cell from crossing points and their normals (dual contouring);
  // this puts samples on the sharp edges and corners of the offset surface.
  function cellFeature(pts, nrm, cx, cy, cz, h, margin = 0.25) {
    let mx = 0, my = 0, mz = 0;
    for (const p of pts) { mx += p[0]; my += p[1]; mz += p[2]; }
    mx /= pts.length; my /= pts.length; mz /= pts.length;
    const e = 0.02; // pull towards the mass point when the normals are degenerate
    let a00 = e, a01 = 0, a02 = 0, a11 = e, a12 = 0, a22 = e, b0 = 0, b1 = 0, b2 = 0;
    for (let n = 0; n < pts.length; n++) {
      const N = nrm[n]; if (!N) continue;
      const w = N[0] * (pts[n][0] - mx) + N[1] * (pts[n][1] - my) + N[2] * (pts[n][2] - mz);
      a00 += N[0] * N[0]; a01 += N[0] * N[1]; a02 += N[0] * N[2]; a11 += N[1] * N[1]; a12 += N[1] * N[2]; a22 += N[2] * N[2];
      b0 += N[0] * w; b1 += N[1] * w; b2 += N[2] * w;
    }
    const c00 = a11 * a22 - a12 * a12, c01 = a02 * a12 - a01 * a22, c02 = a01 * a12 - a02 * a11;
    const det = a00 * c00 + a01 * c01 + a02 * c02;
    if (Math.abs(det) < 1e-12) return null;
    const c11 = a00 * a22 - a02 * a02, c12 = a01 * a02 - a00 * a12, c22 = a00 * a11 - a01 * a01;
    const x = mx + (c00 * b0 + c01 * b1 + c02 * b2) / det, y = my + (c01 * b0 + c11 * b1 + c12 * b2) / det, z = mz + (c02 * b0 + c12 * b1 + c22 * b2) / det;
    const m = h * margin + 1e-9; // stay inside (a little around) the cell
    if (x < cx - m || x > cx + h + m || y < cy - m || y > cy + h + m || z < cz - m || z > cz + h + m) return null;
    return [x, y, z];
  }

  // Opening of the shape {d < 0} by a ball of radius r, as a signed field accurate to `band`.
  function opening(d, g, r, band, gradient) {
    const { lo, h, nx, ny, nz } = g, level = -r;
    const dist2 = new Float32Array(g.n).fill(Infinity), reach = r + band, R2 = reach * reach;
    const steps = Math.ceil(reach / h);
    const splat = (x, y, z) => {
      const ci = Math.round((x - lo[0]) / h), cj = Math.round((y - lo[1]) / h), ck = Math.round((z - lo[2]) / h);
      for (let k = Math.max(0, ck - steps); k <= Math.min(nz - 1, ck + steps); k++) {
        const dz = lo[2] + k * h - z, dz2 = dz * dz;
        if (dz2 > R2) continue;
        for (let j = Math.max(0, cj - steps); j <= Math.min(ny - 1, cj + steps); j++) {
          const dy = lo[1] + j * h - y, dyz = dy * dy + dz2;
          if (dyz > R2) continue;
          const row = nx * (j + ny * k);
          for (let i = Math.max(0, ci - steps); i <= Math.min(nx - 1, ci + steps); i++) {
            const dx = lo[0] + i * h - x, q = dx * dx + dyz;
            if (q < dist2[row + i]) dist2[row + i] = q;
          }
        }
      }
    };
    // Crossing points of the shrunk surface d = -r at sub-cell precision, plus one
    // least-squares feature point per cell so its sharp edges and corners are sampled too.
    let samples = 0;
    const live = q => Math.abs(d[q]) < BIG;
    const crossing = (qa, qb, pa, pb) => {
      const a = d[qa] - level, b = d[qb] - level;
      if (!live(qa) || !live(qb) || (a < 0) === (b < 0)) return null;
      const t = a / (a - b);
      return [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
    };
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const q = i + nx * (j + ny * k);
      if (!live(q)) continue;
      const p = [lo[0] + i * h, lo[1] + j * h, lo[2] + k * h];
      if (i + 1 < nx) { const c = crossing(q, q + 1, p, [p[0] + h, p[1], p[2]]); if (c) { splat(c[0], c[1], c[2]); samples++; } }
      if (j + 1 < ny) { const c = crossing(q, q + nx, p, [p[0], p[1] + h, p[2]]); if (c) { splat(c[0], c[1], c[2]); samples++; } }
      if (k + 1 < nz) { const c = crossing(q, q + nx * ny, p, [p[0], p[1], p[2] + h]); if (c) { splat(c[0], c[1], c[2]); samples++; } }
      if (!gradient || i + 1 >= nx || j + 1 >= ny || k + 1 >= nz) continue;
      const corner = CUBE.map(([a, b, c]) => q + a + nx * (b + ny * c));
      let neg = 0; for (const x of corner) if (d[x] < level) neg++;
      if (neg === 0 || neg === 8) continue;
      const pts = [], nrm = [];
      for (const [u, v] of CUBE_EDGES) {
        const pu = [p[0] + CUBE[u][0] * h, p[1] + CUBE[u][1] * h, p[2] + CUBE[u][2] * h], pv = [p[0] + CUBE[v][0] * h, p[1] + CUBE[v][1] * h, p[2] + CUBE[v][2] * h];
        const c = crossing(corner[u], corner[v], pu, pv);
        if (!c) continue;
        const near = Math.abs(d[corner[u]] - level) < Math.abs(d[corner[v]] - level) ? corner[u] : corner[v];
        pts.push(c); nrm.push(gradient(near));
      }
      if (pts.length < 3) continue;
      const fp = cellFeature(pts, nrm, p[0], p[1], p[2], h);
      if (fp) { splat(fp[0], fp[1], fp[2]); samples++; }
    }
    const f = new Float32Array(g.n);
    for (let q = 0; q < g.n; q++) {
      const inE = d[q] < level;
      if (dist2[q] === Infinity) f[q] = inE ? -BIG : BIG;
      else f[q] = (inE ? -Math.sqrt(dist2[q]) : Math.sqrt(dist2[q])) - r;
    }
    return { f, samples };
  }
  function negate(a) { const out = new Float32Array(a.length); for (let i = 0; i < a.length; i++) out[i] = -a[i]; return out; }

  // Dual contouring of f = 0 (negative inside): one vertex per surface cell placed by least
  // squares on the crossing normals, so sharp edges the rounding leaves alone stay sharp. One
  // quad per crossed grid edge, wound by which end is inside, so the result is closed.
  function contour(f, g, normalAt) {
    const { lo, h, nx, ny, nz } = g, sxy = nx * ny;
    const cellVertex = new Int32Array(g.n).fill(-1), P = [];
    const steps = [1, nx, sxy];
    const vertexFor = (i, j, k) => {
      const q = i + nx * (j + ny * k);
      if (cellVertex[q] >= 0) return cellVertex[q];
      const corner = CUBE.map(([a, b, c]) => q + a + nx * (b + ny * c));
      const pts = [], nrm = [];
      for (const [u, v] of CUBE_EDGES) {
        const fu = f[corner[u]], fv = f[corner[v]];
        if ((fu < 0) === (fv < 0)) continue;
        const t = fu / (fu - fv);
        pts.push([lo[0] + (i + CUBE[u][0] + (CUBE[v][0] - CUBE[u][0]) * t) * h, lo[1] + (j + CUBE[u][1] + (CUBE[v][1] - CUBE[u][1]) * t) * h, lo[2] + (k + CUBE[u][2] + (CUBE[v][2] - CUBE[u][2]) * t) * h]);
        nrm.push(normalAt(Math.abs(fu) < Math.abs(fv) ? corner[u] : corner[v]));
      }
      const x0 = lo[0] + i * h, y0 = lo[1] + j * h, z0 = lo[2] + k * h;
      let p = cellFeature(pts, nrm, x0, y0, z0, h, 0);
      if (!p) { p = [0, 0, 0]; for (const c of pts) { p[0] += c[0] / pts.length; p[1] += c[1] / pts.length; p[2] += c[2] / pts.length; } }
      cellVertex[q] = P.length / 3; P.push(p[0], p[1], p[2]);
      return cellVertex[q];
    };
    const I = [];
    const quad = (a, b, c, d) => {
      const at = id => [P[id * 3], P[id * 3 + 1], P[id * 3 + 2]], A = at(a), B = at(b), C = at(c), D = at(d);
      const dac = Math.hypot(A[0] - C[0], A[1] - C[1], A[2] - C[2]), dbd = Math.hypot(B[0] - D[0], B[1] - D[1], B[2] - D[2]);
      if (dac <= dbd) I.push(a, b, c, a, c, d); else I.push(a, b, d, b, c, d);
    };
    for (let k = 1; k + 1 < nz; k++) for (let j = 1; j + 1 < ny; j++) for (let i = 1; i + 1 < nx; i++) {
      const q = i + nx * (j + ny * k), f0 = f[q];
      for (let axis = 0; axis < 3; axis++) {
        const f1 = f[q + steps[axis]];
        if ((f0 < 0) === (f1 < 0)) continue;
        // The four cells around this edge, counter-clockwise about +axis.
        let cells;
        if (axis === 0) cells = [[i, j - 1, k - 1], [i, j, k - 1], [i, j, k], [i, j - 1, k]];
        else if (axis === 1) cells = [[i - 1, j, k - 1], [i - 1, j, k], [i, j, k], [i, j, k - 1]];
        else cells = [[i - 1, j - 1, k], [i, j - 1, k], [i, j, k], [i - 1, j, k]];
        const v = cells.map(([a, b, c]) => vertexFor(a, b, c));
        if (f0 < 0) quad(v[0], v[1], v[2], v[3]); else quad(v[3], v[2], v[1], v[0]);
      }
    }
    return { positions: P, indices: I };
  }

  function vertexNormals(P, I) {
    const N = new Array(P.length).fill(0);
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      for (const o of [a, b, c]) { N[o] += n[0]; N[o + 1] += n[1]; N[o + 2] += n[2]; }
    }
    for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
    return N;
  }

  const QUALITY = { draft: 2.2, standard: 3.2, fine: 4.5 };

  /**
   * roundMesh(mesh, { radius, mode, quality, maxCells })
   *   mesh: { positions, indices } in world millimetres (a closed solid)
   *   mode: "outer" (round convex edges) | "inner" (fillet concave corners) | "both"
   *   quality: "draft" | "standard" | "fine" (grid cells per radius), or cell: mm
   * Returns { positions, indices, normals, cell, grid, triangles }.
   */
  function roundMesh(mesh, options = {}) {
    const r = Number(options.radius);
    if (!(r > 0)) throw new Error("Rounding radius must be more than 0 mm.");
    if (!mesh || !mesh.positions || mesh.positions.length < 9 || !mesh.indices || mesh.indices.length < 3) throw new Error("There is no solid to round.");
    const mode = ["outer", "inner", "both"].includes(options.mode) ? options.mode : "outer";
    const maxCells = Math.max(1e5, Number(options.maxCells) || 6e6);
    const b = bounds(mesh.positions), ext = [0, 1, 2].map(k => b.hi[k] - b.lo[k]);
    let h = Number(options.cell) > 0 ? Number(options.cell) : r / (QUALITY[options.quality] || QUALITY.standard);
    const reachOf = cell => (mode === "both" ? 2 * r : r) + 3 * cell;
    const cells = cell => ext.reduce((m, e) => m * ((e + 2 * reachOf(cell)) / cell + 1), 1);
    while (cells(h) > maxCells) h *= 1.1;
    if (h > r * 0.8) throw new Error(`A ${r} mm round on a part this size needs a finer grid than this computer allows. Use a larger radius, round a smaller part, or round basic shapes with exact rounding instead.`);
    const pad = reachOf(h) + h;
    const g = makeGrid(b.lo.map(v => v - pad), b.hi.map(v => v + pad), h);
    const band = (mode === "both" ? 2 * r : r) + 2.5 * h;
    const sd = signedDistance(mesh, g, band + r);
    let d = sd.d;
    const extra = mode === "both" ? r + 2 * h : 2 * h;
    if (mode === "outer" || mode === "both") d = opening(d, g, r, extra, sd.gradient).f;
    if (mode === "inner" || mode === "both") {
      const base = mode === "both" ? fieldGradient(d, g) : sd.gradient;
      const flipped = q => { const v = base(q); return v && [-v[0], -v[1], -v[2]]; };
      d = negate(opening(negate(d), g, r, 2 * h, flipped).f);
    }
    // Normals for contouring: the original faces where the surface was left as it was (keeps
    // its sharp edges), the rounded field's own gradient elsewhere.
    const own = fieldGradient(d, g), d0 = sd.d, keep = 0.3 * h;
    const normalAt = q => (Math.abs(d[q] - d0[q]) < keep && sd.gradient(q)) || own(q);
    const out = contour(d, g, normalAt);
    if (!out.indices.length) throw new Error(`Rounding by ${r} mm removes the whole shape: it is thinner than ${2 * r} mm everywhere. Use a smaller radius.`);
    return { positions: out.positions, indices: out.indices, normals: vertexNormals(out.positions, out.indices), cell: h, grid: [g.nx, g.ny, g.nz], triangles: out.indices.length / 3 };
  }

  // Surface of any sampled field (negative inside) on a regular grid: used for liquid and
  // smoke surfaces. values: Float32Array nx*ny*nz (x fastest); lo: grid origin; h: spacing.
  function meshField(values, nx, ny, nz, lo, h) {
    const g = { lo, h, nx, ny, nz, n: nx * ny * nz };
    const out = contour(values, g, fieldGradient(values, g));
    return { positions: out.positions, indices: out.indices, normals: vertexNormals(out.positions, out.indices) };
  }

  const API = { roundMesh, meshField, QUALITY, _internal: { signedDistance, opening, contour, makeGrid, pointTri2, cellFeature } };
  if (typeof module === "object" && module.exports) module.exports = API;
  root.ContinuumFillet = API;
})(typeof window !== "undefined" ? window : globalThis);
