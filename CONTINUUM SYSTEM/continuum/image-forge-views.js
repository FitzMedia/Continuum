"use strict";
/*
 * Builds one sealed solid from up to four pictures of the same object:
 * front, back (as seen from behind), side and top.
 *
 * What it takes from each picture
 *   front  the outline, and the lines drawn on the front
 *   back   the lines drawn on the back
 *   side   how far each height reaches forward and back, each on its own
 *   top    an upper limit on how deep each part can be
 *
 * Pictures are matched by the edges of the object, not of the image, so they
 * can have different sizes and margins. Parts beside the main body (arms next
 * to a torso) are hidden in a side view, so their depth is estimated from
 * their own width. Nothing here can see hollows or hidden faces.
 */
(function (global) {
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const smooth = (value, low, high) => { const t = clamp((value - low) / (high - low), 0, 1); return t * t * (3 - 2 * t); };

  function bounds(mask, width, height) {
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (mask[y * width + x] >= .45) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < x0 ? null : { x0, y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  }
  // Average of a picture field over each cell of an nx by ny grid laid on the object.
  function resample(field, source, box, nx, ny, mirror) {
    const out = new Float32Array(nx * ny), { width, height } = source;
    const at = (x, y) => { x = clamp(x, 0, width - 1); y = clamp(y, 0, height - 1); const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1), a = x - x0, b = y - y0; return (field[y0 * width + x0] * (1 - a) + field[y0 * width + x1] * a) * (1 - b) + (field[y1 * width + x0] * (1 - a) + field[y1 * width + x1] * a) * b; };
    const sx = box.width / nx, sy = box.height / ny, kx = Math.max(1, Math.min(6, Math.ceil(sx))), ky = Math.max(1, Math.min(6, Math.ceil(sy)));
    for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
      let sum = 0; const column = mirror ? nx - 1 - x : x;
      for (let j = 0; j < ky; j += 1) for (let i = 0; i < kx; i += 1) sum += at(box.x0 + (column + (i + .5) / kx) * sx - .5, box.y0 + (y + (j + .5) / ky) * sy - .5);
      out[y * nx + x] = sum / (kx * ky);
    }
    return out;
  }
  // Exact distance to the nearest empty cell, in cells.
  function distances(active, nx, ny) {
    const w = nx + 2, h = ny + 2, big = 1e12, grid = new Float64Array(w * h);
    for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) if (active[y * nx + x]) grid[(y + 1) * w + x + 1] = big;
    const line = (n, get, set) => {
      const v = new Int32Array(n), z = new Float64Array(n + 1), f = new Float64Array(n); for (let i = 0; i < n; i += 1) f[i] = get(i);
      let k = 0; z[0] = -big; z[1] = big;
      for (let q = 1; q < n; q += 1) { let s; do { const p = v[k]; s = (f[q] + q * q - f[p] - p * p) / (2 * q - 2 * p); } while (s <= z[k] && (k -= 1) >= 0); k += 1; v[k] = q; z[k] = s; z[k + 1] = big; }
      k = 0; for (let q = 0; q < n; q += 1) { while (z[k + 1] < q) k += 1; set(q, (q - v[k]) ** 2 + f[v[k]]); }
    };
    for (let x = 0; x < w; x += 1) line(h, i => grid[i * w + x], (i, value) => { grid[i * w + x] = value; });
    for (let y = 0; y < h; y += 1) line(w, i => grid[y * w + i], (i, value) => { grid[y * w + i] = value; });
    const out = new Float32Array(nx * ny); for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) out[y * nx + x] = Math.max(0, Math.sqrt(grid[(y + 1) * w + x + 1]) - .5);
    return out;
  }
  // Width of the largest circle inside the outline that covers each cell.
  function thickness(distance, nx, ny) {
    const out = new Float32Array(nx * ny), ridge = [];
    for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
      const d = distance[y * nx + x]; if (d <= 0) continue; let top = true;
      for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) { const a = distance[(y + dy) * nx + x + dx] || 0, b = distance[(y - dy) * nx + x - dx] || 0; if (a > d + .75 || b > d + .75) { top = false; break; } }
      if (top) ridge.push([d, x, y]);
    }
    ridge.sort((a, b) => a[0] - b[0]);
    for (const [d, cx, cy] of ridge) { const r = Math.ceil(d); for (let y = Math.max(0, cy - r); y <= Math.min(ny - 1, cy + r); y += 1) for (let x = Math.max(0, cx - r); x <= Math.min(nx - 1, cx + r); x += 1) if ((x - cx) ** 2 + (y - cy) ** 2 <= (d + .5) ** 2) out[y * nx + x] = Math.max(out[y * nx + x], 2 * d); }
    for (let i = 0; i < out.length; i += 1) if (distance[i] > 0 && !out[i]) out[i] = 2 * distance[i];
    return out;
  }
  function blurInside(field, active, nx, ny, radius, passes = 2) {
    let from = field;
    for (let pass = 0; pass < passes; pass += 1) for (const step of [1, nx]) {
      const out = new Float32Array(from.length), n = step === 1 ? nx : ny, rows = step === 1 ? ny : nx, jump = step === 1 ? nx : 1;
      for (let row = 0; row < rows; row += 1) { const start = row * jump; let sum = 0, count = 0; const cell = i => start + i * step;
        for (let i = 0; i < Math.min(n, radius); i += 1) if (active[cell(i)]) { sum += from[cell(i)]; count += 1; }
        for (let i = 0; i < n; i += 1) { if (i + radius < n && active[cell(i + radius)]) { sum += from[cell(i + radius)]; count += 1; } if (i - radius - 1 >= 0 && active[cell(i - radius - 1)]) { sum -= from[cell(i - radius - 1)]; count -= 1; } if (active[cell(i)]) out[cell(i)] = count ? sum / count : from[cell(i)]; } }
      from = out;
    }
    return from;
  }
  // First and last filled position along each row (or column) of an object, 0..1.
  function spans(source, box, count, byColumn) {
    const low = new Float32Array(count).fill(-1), high = new Float32Array(count), long = byColumn ? box.height : box.width;
    for (let i = 0; i < count; i += 1) {
      const line = Math.min((byColumn ? box.width : box.height) - 1, Math.floor((i + .5) / count * (byColumn ? box.width : box.height))); let a = -1, b = -1;
      const value = k => k < 0 || k >= long ? 0 : source.mask[byColumn ? (box.y0 + k) * source.width + box.x0 + line : (box.y0 + line) * source.width + box.x0 + k];
      for (let k = 0; k < long; k += 1) if (value(k) >= .45) { if (a < 0) a = k; b = k; }
      if (a >= 0) { low[i] = a / long; high[i] = (b + 1) / long; }
    }
    for (let i = 0; i < count; i += 1) if (low[i] < 0) { let k = 1; while (k < count) { const j = i - k >= 0 && low[i - k] >= 0 ? i - k : i + k < count && low[i + k] >= 0 ? i + k : -1; if (j >= 0) { low[i] = low[j]; high[i] = high[j]; break; } k += 1; } }
    // Take out the steps left by the picture's own pixels.
    const calm = field => { const r = Math.max(1, Math.round(count / 160)); for (let pass = 0; pass < 2; pass += 1) field = field.map((v, i) => { let sum = 0, n = 0; for (let k = -r; k <= r; k += 1) if (i + k >= 0 && i + k < count) { const w = r + 1 - Math.abs(k); sum += field[i + k] * w; n += w; } return sum / n; }); return field; };
    return { low: calm(low), high: calm(high) };
  }
  // How strongly each cell is part of a thin dark line, 0..1.
  function drawnLines(source, box, active, distance, nx, ny, mirror) {
    const light = resample(source.luminance, source, box, nx, ny, mirror), around = blurInside(light, active, nx, ny, 4), out = new Float32Array(nx * ny);
    let plain = 0, count = 0, sum = 0; for (let i = 0; i < light.length; i += 1) if (active[i] && distance[i] > 2) { count += 1; sum += light[i]; }
    const mean = sum / Math.max(1, count), scale = mean > 2 ? 255 : 1;
    for (let i = 0; i < light.length; i += 1) if (active[i] && distance[i] > 2) { const drop = (around[i] - light[i]) / scale; if (Math.abs(drop) < .035) plain += 1; out[i] = smooth(drop, .025, .16) * smooth(distance[i], 1.5, 3.5); }
    return { lines: out, plain: plain / Math.max(1, count), light: mean / scale };
  }

  function mirrorAgreement(front, back) { let both = 0, either = 0; for (let i = 0; i < front.length; i += 1) { const a = front[i] >= .5, b = back[i] >= .5; if (a && b) both += 1; if (a || b) either += 1; } return either ? both / either : 0; }

  function buildFromViews(sources, settings = {}) {
    const front = sources.front, box = front && bounds(front.mask, front.width, front.height);
    if (!box) throw new Error("The front picture has no object selected. Clean up its mask first.");
    const nx = clamp(Math.round(settings.detail || 220), 24, 480), ny = clamp(Math.round(nx * box.height / box.width), 24, 1200), cells = nx * ny;
    const heightMm = Math.max(1, Number(settings.heightMm) || 200), side = sources.side, back = sources.back, top = sources.top;
    const sideBox = side && bounds(side.mask, side.width, side.height), backBox = back && bounds(back.mask, back.width, back.height), topBox = top && bounds(top.mask, top.width, top.height);
    const keep = settings.keepSize && settings.widthMm > 0, widthMm = keep ? Number(settings.widthMm) : heightMm * box.width / box.height;
    const depthMm = keep && settings.depthMm > 0 ? Number(settings.depthMm) : sideBox ? heightMm * sideBox.width / sideBox.height : topBox ? widthMm * topBox.height / topBox.width : Number(settings.depthMm) || widthMm / 2;
    const cell = widthMm / nx, occupancy = resample(front.mask, front, box, nx, ny, false), active = new Uint8Array(cells); for (let i = 0; i < cells; i += 1) active[i] = occupancy[i] >= .5 ? 1 : 0;
    const distance = distances(active, nx, ny), wide = thickness(distance, nx, ny), notes = [];

    const reach = sideBox ? spans(side, sideBox, ny, false) : null, facing = settings.sideFaces === "left" ? -1 : 1;
    const limit = topBox && !settings.ignoreTop ? spans(top, topBox, nx, true) : null;
    const share = new Float32Array(cells), across = new Float32Array(cells), main = new Float32Array(cells);
    for (let y = 0; y < ny; y += 1) {
      let widest = 0; for (let x = 0; x < nx; x += 1) widest = Math.max(widest, wide[y * nx + x]);
      // How far across its own stretch of this row each cell is: 0 at the edge, 1 in the middle.
      for (let x = 0; x < nx; x += 1) { if (!active[y * nx + x]) continue; let end = x; while (end < nx && active[y * nx + end]) end += 1; for (let k = x; k < end; k += 1) across[y * nx + k] = Math.min(1, (Math.min(k - x, end - 1 - k) + .5) / ((end - x) / 2)); x = end; }
      const full = reach ? (reach.high[y] - reach.low[y]) * depthMm : depthMm;
      for (let x = 0; x < nx; x += 1) { const i = y * nx + x; if (!active[i]) continue;
        const own = wide[i] * cell, body = reach ? smooth(wide[i] / widest, .5, .8) : 0; main[i] = body; let deep = reach ? full * body + Math.min(full, own * 1.1) * (1 - body) : Math.min(depthMm, own);
        if (limit) deep = Math.min(deep, Math.max(own * .5, (limit.high[x] - limit.low[x]) * depthMm));
        share[i] = clamp(deep / Math.max(full, .001), .02, 1);
      }
    }
    const depthShare = blurInside(share, active, nx, ny, Math.max(1, Math.round(nx / 110)));
    const power = 2 + 8 * clamp(1 - (settings.roundness ?? 62) / 100, 0, 1) ** 3, zFront = new Float32Array(cells), zBack = new Float32Array(cells);
    const art = settings.lines === "off" ? null : drawnLines(front, box, active, distance, nx, ny, false), rear = art && backBox ? drawnLines(back, backBox, active, distance, nx, ny, true) : null;
    const isDrawing = art && art.plain > .6 && art.light > .55, groove = settings.lines === "off" || !(isDrawing || settings.lines === "on") ? 0 : Number(settings.lineDepthMm) || Math.max(cell * .6, heightMm * .0035);
    // Parts beside the body hang near its overall line, not its bumps.
    const line = new Float32Array(ny); if (reach) { const span = Math.round(ny * .14); for (let y = 0; y < ny; y += 1) { let sum = 0, n = 0; for (let k = Math.max(0, y - span); k <= Math.min(ny - 1, y + span); k += 1) { sum += (reach.low[k] + reach.high[k]) / 2; n += 1; } line[y] = facing * (sum / n - .5) * depthMm; } }
    for (let y = 0; y < ny; y += 1) {
      let ahead = depthMm / 2, behind = -depthMm / 2;
      if (reach) { const a = reach.low[y] * depthMm - depthMm / 2, b = reach.high[y] * depthMm - depthMm / 2; ahead = facing > 0 ? b : -a; behind = facing > 0 ? a : -b; }
      const middle = (ahead + behind) / 2;
      for (let x = 0; x < nx; x += 1) { const i = y * nx + x; if (!active[i]) continue;
        // The side picture already narrows the main body towards its top and
        // bottom, so only the row matters there. Other parts round off all ways.
        const h = across[i] * main[i] + clamp(distance[i] / Math.max(.5, wide[i] / 2), 0, 1) * (1 - main[i]), round = Math.pow(1 - Math.pow(1 - h, power), 1 / power), k = Math.max(depthShare[i] * round, .3 * cell / Math.max(.001, ahead - behind));
        const shift = reach ? clamp(line[y] - middle, -(ahead - behind) / 2 * (1 - k), (ahead - behind) / 2 * (1 - k)) * (1 - main[i]) : 0;
        zFront[i] = middle + shift + (ahead - middle) * k;
        zBack[i] = middle + shift + (behind - middle) * k;
      }
    }
    // Even out the surface, then cut the drawn lines in crisply.
    const even = Math.max(1, Math.round(nx / 130)), skin = blurInside(zFront, active, nx, ny, even), rearSkin = blurInside(zBack, active, nx, ny, even);
    for (let i = 0; i < cells; i += 1) if (active[i]) { const room = skin[i] - rearSkin[i]; zFront[i] = skin[i] - (art ? art.lines[i] * Math.min(groove, room * .2) : 0); zBack[i] = rearSkin[i] + (rear ? rear.lines[i] * Math.min(groove, room * .2) : 0); }
    let match = null;
    if (backBox) { match = mirrorAgreement(occupancy, resample(back.mask, back, backBox, nx, ny, true)); if (match < .85) notes.push(`The front and back outlines only match ${Math.round(match * 100)}%. The front one was used.`); }
    if (sideBox && topBox && !settings.ignoreTop) { const a = sideBox.width / sideBox.height * box.height / box.width, b = topBox.height / topBox.width; if (Math.abs(a - b) / Math.max(a, b) > .15) notes.push("The top and side pictures disagree on depth, so the side one was used."); }
    if (!sideBox) notes.push(topBox ? "Add a side picture to shape the front and back." : "Add a side picture. Depth is only a guess without one.");
    return { active, zFront, zBack, occupancy, nx, ny, widthMm, heightMm, depthMm, match, notes, grooves: groove > 0, views: [front, back, side, top].filter(Boolean).length };
  }

  // Slide the stair-stepped rim onto the real outline, then rebuild the shading.
  function finishMesh(mesh, built) {
    const { nx, ny, widthMm, heightMm, active, occupancy } = built, P = mesh.positions, I = mesh.indices, cw = widthMm / nx, ch = heightMm / ny;
    let field = occupancy; for (let pass = 0; pass < 2; pass += 1) { const next = new Float32Array(field.length); for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) { let sum = 0, n = 0; for (let b = -1; b <= 1; b += 1) for (let a = -1; a <= 1; a += 1) { const w = (a ? 1 : 2) * (b ? 1 : 2); sum += w * (x + a >= 0 && x + a < nx && y + b >= 0 && y + b < ny ? field[(y + b) * nx + x + a] : 0); n += w; } next[y * nx + x] = sum / n; } field = next; }
    const at = (x, y) => { const X = x - .5, Y = y - .5, x0 = Math.floor(X), y0 = Math.floor(Y), a = X - x0, b = Y - y0, v = (i, j) => i >= 0 && i < nx && j >= 0 && j < ny ? field[j * nx + i] : 0; return (v(x0, y0) * (1 - a) + v(x0 + 1, y0) * a) * (1 - b) + (v(x0, y0 + 1) * (1 - a) + v(x0 + 1, y0 + 1) * a) * b; };
    const on = (x, y) => x >= 0 && x < nx && y >= 0 && y < ny && active[y * nx + x];
    for (let i = 0; i < P.length; i += 3) {
      const gx = P[i] / cw + nx / 2, gy = ny / 2 - P[i + 1] / ch, x = Math.round(gx), y = Math.round(gy);
      if (Math.abs(gx - x) > .01 || Math.abs(gy - y) > .01 || (on(x, y) && on(x - 1, y) && on(x, y - 1) && on(x - 1, y - 1))) continue;
      let px = x, py = y;
      for (let step = 0; step < 3; step += 1) { const dx = at(px + .5, py) - at(px - .5, py), dy = at(px, py + .5) - at(px, py - .5), n = dx * dx + dy * dy; if (n < 1e-4) break; const t = clamp((.5 - at(px, py)) / n, -1, 1); px += clamp(dx * t, -.5, .5); py += clamp(dy * t, -.5, .5); }
      px = clamp(px, x - .7, x + .7); py = clamp(py, y - .7, y + .7);
      P[i] = (clamp(px, 0, nx) - nx / 2) * cw; P[i + 1] = (ny / 2 - clamp(py, 0, ny)) * ch;
    }
    const N = new Array(P.length).fill(0), bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (let i = 0; i < I.length; i += 3) { const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3, u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]], n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; for (const k of [a, b, c]) for (let q = 0; q < 3; q += 1) N[k + q] += n[q]; }
    for (let i = 0; i < P.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; for (let q = 0; q < 3; q += 1) { N[i + q] /= l; bounds.min[q] = Math.min(bounds.min[q], P[i + q]); bounds.max[q] = Math.max(bounds.max[q], P[i + q]); } }
    mesh.normals = N; mesh.bounds = bounds; return mesh;
  }

  const API = { buildFromViews, finishMesh, bounds };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  global.ContinuumFourView = API;
})(typeof window !== "undefined" ? window : globalThis);
