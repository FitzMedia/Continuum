"use strict";
// Text to closed outlines for 3D text objects (Create › Text Object).
// The browser rasterizes the string with a real font; traceContours turns the
// coverage grid into closed loops with marching squares (sub-pixel edge
// interpolation, saddle cases resolved by the cell average), then
// Douglas–Peucker removes redundant points. Outer loops come out
// counter-clockwise and holes clockwise, in a Y-up frame.
(function continuumTextGeometry(global) {
  // values: Float array w*h of coverage 0..1 (row-major, y down).
  function traceContours(values, width, height, threshold = 0.5) {
    const at = (x, y) => (x < 0 || y < 0 || x >= width || y >= height) ? 0 : values[y * width + x];
    const inside = (x, y) => at(x, y) >= threshold;
    // Edges are keyed between lattice points; padded by one cell on each side.
    const point = new Map();
    const edgePoint = (key, ax, ay, bx, by) => {
      if (!point.has(key)) {
        const va = at(ax, ay), vb = at(bx, by), t = Math.max(0, Math.min(1, (threshold - va) / ((vb - va) || 1e-9)));
        point.set(key, [ax + (bx - ax) * t, -(ay + (by - ay) * t)]);
      }
      return key;
    };
    const next = new Map();
    const link = (from, to) => { next.set(from, to); };
    for (let y = -1; y < height; y += 1) {
      for (let x = -1; x < width; x += 1) {
        const c = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]]; // tl tr br bl
        const ins = c.map(([px, py]) => inside(px, py));
        const count = ins.filter(Boolean).length;
        if (count === 0 || count === 4) continue;
        // Edge i joins corner i and corner (i+1)%4: top, right, bottom, left.
        const edges = [0, 1, 2, 3].map(i => {
          const a = c[i], b = c[(i + 1) % 4];
          if (ins[i] === ins[(i + 1) % 4]) return null;
          const horizontal = a[1] === b[1];
          const key = horizontal ? `h${Math.min(a[0], b[0])},${a[1]}` : `v${a[0]},${Math.min(a[1], b[1])}`;
          return edgePoint(key, a[0], a[1], b[0], b[1]);
        });
        // A corner is isolated by the segment joining its two adjacent edges
        // (edge (i+3)%4 enters corner i, edge i leaves it).
        let isolate = [];
        if (count === 2 && ins[0] === ins[2]) {
          const centerInside = (c.reduce((sum, [px, py]) => sum + at(px, py), 0) / 4) >= threshold;
          isolate = [0, 1, 2, 3].filter(i => ins[i] !== centerInside);
        } else {
          const minority = count === 1 ? true : count === 3 ? false : null;
          if (minority !== null) isolate = [ins.indexOf(minority)];
        }
        if (isolate.length) {
          for (const i of isolate) {
            const e1 = edges[(i + 3) % 4], e2 = edges[i];
            // Links keep the inside on the right of travel (Y-up).
            if (ins[i]) link(e2, e1); else link(e1, e2);
          }
        } else {
          // Two adjacent inside corners: the segment joins opposite edges.
          const crossing = [0, 1, 2, 3].filter(i => edges[i]);
          const [ea, eb] = crossing;
          // Orient so an inside corner lies to the right of travel.
          const pa = point.get(edges[ea]), pb = point.get(edges[eb]);
          const k = ins.indexOf(true), kp = [c[k][0], -c[k][1]];
          const cross = (pb[0] - pa[0]) * (kp[1] - pa[1]) - (pb[1] - pa[1]) * (kp[0] - pa[0]);
          if (cross < 0) link(edges[ea], edges[eb]); else link(edges[eb], edges[ea]);
        }
      }
    }
    const loops = [];
    const seen = new Set();
    for (const start of next.keys()) {
      if (seen.has(start)) continue;
      const loop = [];
      let key = start;
      while (key != null && !seen.has(key)) { seen.add(key); loop.push(point.get(key)); key = next.get(key); }
      // Links keep the inside on the right; reverse so outer loops are CCW.
      if (key === start && loop.length >= 3) loops.push(loop.reverse());
    }
    return loops;
  }

  function signedArea(loop) {
    let area = 0;
    for (let i = 0; i < loop.length; i += 1) { const a = loop[i], b = loop[(i + 1) % loop.length]; area += a[0] * b[1] - b[0] * a[1]; }
    return area / 2;
  }

  function simplifyOpen(points, tolerance) {
    if (points.length < 3) return points.slice();
    const keep = new Uint8Array(points.length); keep[0] = keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    while (stack.length) {
      const [s, e] = stack.pop();
      const [ax, ay] = points[s], [bx, by] = points[e], len = Math.hypot(bx - ax, by - ay) || 1e-12;
      let best = -1, dist = tolerance;
      for (let i = s + 1; i < e; i += 1) {
        const d = Math.abs((bx - ax) * (ay - points[i][1]) - (ax - points[i][0]) * (by - ay)) / len;
        if (d > dist) { dist = d; best = i; }
      }
      if (best > 0) { keep[best] = 1; stack.push([s, best], [best, e]); }
    }
    return points.filter((_, i) => keep[i]);
  }

  // Douglas–Peucker on a closed loop, split at the two farthest-apart points.
  function simplifyLoop(loop, tolerance = 0.35) {
    if (loop.length <= 4) return loop.slice();
    let far = 0, best = -1;
    for (let i = 1; i < loop.length; i += 1) { const d = Math.hypot(loop[i][0] - loop[0][0], loop[i][1] - loop[0][1]); if (d > best) { best = d; far = i; } }
    const first = simplifyOpen(loop.slice(0, far + 1), tolerance), second = simplifyOpen(loop.slice(far).concat([loop[0]]), tolerance);
    const out = first.concat(second.slice(1, -1));
    return out.length >= 3 ? out : loop.slice();
  }

  // Trace, simplify, drop specks, then scale to millimetres with the
  // baseline-left corner at the origin.
  function outlinesFromCoverage(values, width, height, options = {}) {
    const pxPerMm = Math.max(1e-6, Number(options.pxPerMm) || 1);
    const minArea = Number(options.minAreaPx) || 4;
    const baseline = Number(options.baselinePx) || height;
    const originX = Number(options.originXPx) || 0;
    return traceContours(values, width, height, options.threshold || 0.5)
      .map(loop => simplifyLoop(loop, options.tolerancePx || 0.35))
      .filter(loop => loop.length >= 3 && Math.abs(signedArea(loop)) >= minArea)
      .map(loop => loop.map(([x, y]) => [(x - originX) / pxPerMm, (y + baseline) / pxPerMm]));
  }

  // Browser only: rasterize text with the given font and return mm outlines.
  function textOutlines(text, options = {}) {
    const doc = options.document || global.document;
    if (!doc) throw new Error("Text outlines need a browser canvas.");
    const value = String(text || "").trim();
    if (!value) throw new Error("Type the text for the 3D text object.");
    if (value.length > 64) throw new Error("3D text is limited to 64 characters.");
    const px = 128, family = String(options.font || "Arial, Helvetica, sans-serif"), weight = options.bold === false ? "normal" : "bold", style = options.italic ? "italic " : "";
    const font = `${style}${weight} ${px}px ${family}`;
    const canvas = doc.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.font = font;
    const metrics = ctx.measureText(value), pad = 12;
    const ascent = Math.ceil(metrics.actualBoundingBoxAscent || px * 0.8), descent = Math.ceil(metrics.actualBoundingBoxDescent || px * 0.2);
    const left = Math.ceil(metrics.actualBoundingBoxLeft || 0), width = Math.ceil(left + (metrics.actualBoundingBoxRight || metrics.width)) + pad * 2;
    const height = ascent + descent + pad * 2;
    canvas.width = width; canvas.height = height;
    ctx.font = font; ctx.fillStyle = "#fff"; ctx.textBaseline = "alphabetic";
    ctx.fillText(value, pad + left, pad + ascent);
    const data = ctx.getImageData(0, 0, width, height).data, values = new Float32Array(width * height);
    for (let i = 0; i < values.length; i += 1) values[i] = data[i * 4 + 3] / 255;
    const capHeight = Math.max(1, Number(options.height) || 20); // mm of the font's px size
    const loops = outlinesFromCoverage(values, width, height, { pxPerMm: px / capHeight, baselinePx: pad + ascent, originXPx: pad, tolerancePx: 0.4 });
    if (!loops.length) throw new Error("The text produced no outlines; try another font.");
    return loops;
  }

  const API = { traceContours, simplifyLoop, signedArea, outlinesFromCoverage, textOutlines };
  global.ContinuumTextGeometry = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
