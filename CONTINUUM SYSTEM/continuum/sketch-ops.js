"use strict";
// Sketch editing operations (Fusion / Inventor sketch parity).
//
// Pure functions over normalized sketches from sketch-kernel.js: each takes a
// sketch and returns a new sketch (inputs are never mutated) plus a short
// summary. The Sketch studio wires them to tools and menus; tests exercise
// them directly in Node.
(function continuumSketchOps(global) {
  const K = global.ContinuumSketchKernel || (typeof require === "function" ? require("./sketch-kernel") : null);
  if (!K) throw new Error("ContinuumSketchKernel must load before sketch-ops.js");

  const EPS = 1e-7;
  const clone = value => JSON.parse(JSON.stringify(value));
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const scale = (a, s) => [a[0] * s, a[1] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const unit = a => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
  const leftNormal = d => [-d[1], d[0]];
  const TAU = Math.PI * 2;
  const normAngle = a => { let x = a % TAU; if (x < 0) x += TAU; return x; };
  const pointAt = (center, r, angle) => [center[0] + Math.cos(angle) * r, center[1] + Math.sin(angle) * r];

  const sketchCopy = sketch => K.normalizeSketch(clone(sketch));
  const entityOf = (sketch, id) => sketch.entities.find(e => e.id === id);
  const newEntity = raw => K.normalizeEntity(Object.assign({}, raw, { id: undefined }));
  const constraint = (type, entities, value) => K.normalizeConstraint({ type, entities, value });

  // Circle description of a circle or arc: { center, r, a0, sweep } (sweep is
  // signed; full circles have sweep = TAU).
  function circleOf(entity) {
    if (entity.type === "circle") return { center: entity.c, r: entity.r, a0: 0, sweep: TAU };
    if (entity.type === "arc") return K.arcGeometry(entity);
    return null;
  }

  // Arc entity from a center, radius, and signed sweep.
  function arcFrom(center, r, a0, sweep, extra = {}) {
    return K.normalizeEntity(Object.assign({}, extra, { type: "arc", p1: pointAt(center, r, a0), pm: pointAt(center, r, a0 + sweep / 2), p2: pointAt(center, r, a0 + sweep) }));
  }

  // Parameter of a point along an entity: lines 0..1 along p1→p2, arcs 0..1
  // along their sweep, circles 0..1 counter-clockwise from angle 0.
  function paramOf(entity, point) {
    if (entity.type === "line") { const d = sub(entity.p2, entity.p1); return dot(sub(point, entity.p1), d) / (dot(d, d) || 1); }
    const g = circleOf(entity);
    if (!g) return 0;
    const angle = Math.atan2(point[1] - g.center[1], point[0] - g.center[0]);
    if (entity.type === "circle") return normAngle(angle) / TAU;
    const along = g.sweep >= 0 ? normAngle(angle - g.a0) : normAngle(g.a0 - angle);
    return along / Math.abs(g.sweep);
  }

  // Polyline approximation for curves the exact routines do not cover.
  function segmentsOf(entity) {
    const pts = K.tessellateEntity(entity, 96);
    if (entity.type === "ellipse" && pts.length) pts.push(pts[0].slice());
    const out = [];
    for (let i = 0; i < pts.length - 1; i += 1) out.push([pts[i], pts[i + 1]]);
    return out;
  }

  function lineLine(a1, a2, b1, b2, { infiniteA = false, infiniteB = false } = {}) {
    const r = sub(a2, a1), s = sub(b2, b1), denom = cross(r, s);
    if (Math.abs(denom) < EPS) return [];
    const t = cross(sub(b1, a1), s) / denom, u = cross(sub(b1, a1), r) / denom;
    const tol = 1e-9;
    if (!infiniteA && (t < -tol || t > 1 + tol)) return [];
    if (!infiniteB && (u < -tol || u > 1 + tol)) return [];
    return [add(a1, scale(r, t))];
  }

  function lineCircle(a1, a2, center, r, { infinite = false } = {}) {
    const d = sub(a2, a1), f = sub(a1, center);
    const A = dot(d, d), B = 2 * dot(f, d), C = dot(f, f) - r * r, disc = B * B - 4 * A * C;
    if (A < EPS || disc < -EPS) return [];
    const root = Math.sqrt(Math.max(0, disc)), ts = disc <= EPS ? [-B / (2 * A)] : [(-B - root) / (2 * A), (-B + root) / (2 * A)];
    return ts.filter(t => infinite || (t >= -1e-9 && t <= 1 + 1e-9)).map(t => add(a1, scale(d, t)));
  }

  function circleCircle(c1, r1, c2, r2) {
    const d = dist(c1, c2);
    if (d < EPS || d > r1 + r2 + EPS || d < Math.abs(r1 - r2) - EPS) return [];
    const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
    const m = add(c1, scale(sub(c2, c1), a / d)), off = scale(leftNormal(unit(sub(c2, c1))), h);
    return h < EPS ? [m] : [add(m, off), sub(m, off)];
  }

  const onArc = (entity, point) => entity.type !== "arc" || paramOf(entity, point) <= 1 + 1e-6;

  // All intersection points between two entities.
  function intersections(a, b) {
    const exact = new Set(["line", "circle", "arc"]);
    let points = [];
    if (exact.has(a.type) && exact.has(b.type)) {
      if (a.type === "line" && b.type === "line") points = lineLine(a.p1, a.p2, b.p1, b.p2);
      else if (a.type === "line" || b.type === "line") {
        const [line, curve] = a.type === "line" ? [a, b] : [b, a], g = circleOf(curve);
        points = g ? lineCircle(line.p1, line.p2, g.center, g.r).filter(p => onArc(curve, p)) : [];
      } else {
        const ga = circleOf(a), gb = circleOf(b);
        points = ga && gb ? circleCircle(ga.center, ga.r, gb.center, gb.r).filter(p => onArc(a, p) && onArc(b, p)) : [];
      }
    } else {
      for (const [p1, p2] of segmentsOf(a)) for (const [q1, q2] of segmentsOf(b)) points.push(...lineLine(p1, p2, q1, q2));
    }
    const unique = [];
    for (const p of points) if (!unique.some(q => dist(p, q) < 1e-6)) unique.push(p);
    return unique;
  }

  function cutParams(sketch, entity) {
    const params = [];
    for (const other of sketch.entities) {
      if (other.id === entity.id || other.type === "point") continue;
      for (const p of intersections(entity, other)) params.push(paramOf(entity, p));
    }
    // Point entities lying on the entity also cut it.
    for (const other of sketch.entities) if (other.type === "point" && K.entityDistance(entity, other.p) < 1e-6) params.push(paramOf(entity, other.p));
    return params.filter(t => Number.isFinite(t)).sort((x, y) => x - y);
  }

  const dropConstraintsFor = (sketch, ids) => { sketch.constraints = sketch.constraints.filter(c => !c.entities.some(id => ids.has(id))); };

  // Trim: remove the piece of an entity between the intersections around the
  // pick point. With no intersections the whole entity is removed, as in Fusion.
  function trim(sketch, entityId, pick) {
    const s = sketchCopy(sketch), entity = entityOf(s, entityId);
    if (!entity) throw new Error("Pick a sketch curve to trim.");
    if (!["line", "circle", "arc"].includes(entity.type)) throw new Error("Trim works on lines, circles, and arcs.");
    const t = paramOf(entity, pick), all = cutParams(s, entity);
    // Lines and arcs ignore cuts at their own ends; a closed circle has no ends,
    // so a cut at angle 0 (parameter 0) is a real cut.
    const cuts = entity.type === "circle" ? all.map(x => ((x % 1) + 1) % 1) : all.filter(x => x > 1e-6 && x < 1 - 1e-6);
    const pieces = [];
    if (entity.type === "circle") {
      const unique = [...new Set(cuts.map(x => x.toFixed(9)))].map(Number);
      if (unique.length >= 2) {
        let lo = unique[unique.length - 1] - 1, hi = unique[0];
        for (let i = 0; i < unique.length - 1; i += 1) if (t >= unique[i] && t <= unique[i + 1]) { lo = unique[i]; hi = unique[i + 1]; }
        if (t > unique[unique.length - 1]) { lo = unique[unique.length - 1]; hi = unique[0] + 1; }
        // Keep the complement of [lo, hi] as one counter-clockwise arc.
        pieces.push(arcFrom(entity.c, entity.r, hi * TAU, (1 - (hi - lo)) * TAU, { construction: entity.construction }));
      }
    } else {
      let lo = 0, hi = 1;
      for (const x of cuts) { if (x <= t) lo = Math.max(lo, x); if (x >= t) { hi = Math.min(hi, x); } }
      if (lo > 0 || hi < 1) {
        if (entity.type === "line") {
          const at = x => add(entity.p1, scale(sub(entity.p2, entity.p1), x));
          if (lo > 1e-6) pieces.push(K.normalizeEntity({ type: "line", p1: entity.p1, p2: at(lo), construction: entity.construction }));
          if (hi < 1 - 1e-6) pieces.push(K.normalizeEntity({ type: "line", p1: at(hi), p2: entity.p2, construction: entity.construction }));
        } else {
          const g = circleOf(entity);
          if (lo > 1e-6) pieces.push(arcFrom(g.center, g.r, g.a0, g.sweep * lo, { construction: entity.construction }));
          if (hi < 1 - 1e-6) pieces.push(arcFrom(g.center, g.r, g.a0 + g.sweep * hi, g.sweep * (1 - hi), { construction: entity.construction }));
        }
      }
    }
    const index = s.entities.indexOf(entity);
    s.entities.splice(index, 1, ...pieces);
    dropConstraintsFor(s, new Set([entity.id]));
    return { sketch: s, removed: entity.id, created: pieces.map(e => e.id) };
  }

  // Extend: move the line end nearest the pick out to the closest boundary
  // along its direction.
  function extend(sketch, entityId, pick) {
    const s = sketchCopy(sketch), entity = entityOf(s, entityId);
    if (!entity || entity.type !== "line") throw new Error("Extend works on lines. Pick near the end to extend.");
    const endKey = dist(pick, entity.p1) < dist(pick, entity.p2) ? "p1" : "p2";
    const from = entity[endKey], other = endKey === "p1" ? entity.p2 : entity.p1, dir = unit(sub(from, other));
    let best = null, bestT = Infinity;
    const consider = p => { const t = dot(sub(p, from), dir); if (t > 1e-6 && t < bestT) { bestT = t; best = p; } };
    for (const target of s.entities) {
      if (target.id === entity.id || target.type === "point") continue;
      if (target.type === "line") lineLine(from, add(from, dir), target.p1, target.p2, { infiniteA: true }).forEach(consider);
      else if (target.type === "circle" || target.type === "arc") { const g = circleOf(target); if (g) lineCircle(from, add(from, dir), g.center, g.r, { infinite: true }).filter(p => onArc(target, p)).forEach(consider); }
      else for (const [q1, q2] of segmentsOf(target)) lineLine(from, add(from, dir), q1, q2, { infiniteA: true }).forEach(consider);
    }
    if (!best) throw new Error("Nothing to extend to in that direction.");
    entity[endKey] = best;
    return { sketch: s, extended: entity.id, by: bestT };
  }

  // Group selected lines into chains connected end to end.
  function lineChains(lines, tolerance = 1e-4) {
    const remaining = lines.slice(), chains = [];
    while (remaining.length) {
      const chain = [{ entity: remaining.shift(), reversed: false }];
      let grew = true;
      while (grew) {
        grew = false;
        const first = chain[0], last = chain[chain.length - 1];
        const head = first.reversed ? first.entity.p2 : first.entity.p1, tail = last.reversed ? last.entity.p1 : last.entity.p2;
        for (let i = 0; i < remaining.length; i += 1) {
          const e = remaining[i];
          if (dist(e.p1, tail) < tolerance) { chain.push({ entity: e, reversed: false }); remaining.splice(i, 1); grew = true; break; }
          if (dist(e.p2, tail) < tolerance) { chain.push({ entity: e, reversed: true }); remaining.splice(i, 1); grew = true; break; }
          if (dist(e.p2, head) < tolerance) { chain.unshift({ entity: e, reversed: false }); remaining.splice(i, 1); grew = true; break; }
          if (dist(e.p1, head) < tolerance) { chain.unshift({ entity: e, reversed: true }); remaining.splice(i, 1); grew = true; break; }
        }
      }
      chains.push(chain);
    }
    return chains;
  }

  // Offset: copy curves at a distance. Positive distances grow closed shapes
  // (and move open lines to their left); negative distances shrink them.
  // Connected lines stay connected: neighbouring offsets are trimmed or
  // extended to meet at their intersection, as Fusion's Offset does.
  function offset(sketch, ids, distance) {
    const d = Number(distance);
    if (!Number.isFinite(d) || Math.abs(d) < EPS) throw new Error("Enter a non-zero offset distance.");
    const s = sketchCopy(sketch), chosen = ids.map(id => entityOf(s, id)).filter(Boolean);
    if (!chosen.length) throw new Error("Select the curves to offset.");
    const created = [];
    const lines = chosen.filter(e => e.type === "line");
    for (const chain of lineChains(lines)) {
      const pts = chain.map(({ entity, reversed }) => (reversed ? [entity.p2, entity.p1] : [entity.p1, entity.p2]));
      const closed = chain.length > 2 && dist(pts[0][0], pts[pts.length - 1][1]) < 1e-4;
      // For closed chains, positive offsets point outward regardless of winding.
      let sign = 1;
      if (closed) { const area = K.signedArea(pts.map(p => p[0])); sign = area > 0 ? -1 : 1; }
      const shifted = pts.map(([a, b]) => { const n = scale(leftNormal(unit(sub(b, a))), d * sign); return [add(a, n), add(b, n)]; });
      const joined = shifted.map(seg => seg.map(p => p.slice()));
      for (let i = 0; i < joined.length; i += 1) {
        const nextIndex = i + 1 < joined.length ? i + 1 : closed ? 0 : -1;
        if (nextIndex < 0) continue;
        const hit = lineLine(shifted[i][0], shifted[i][1], shifted[nextIndex][0], shifted[nextIndex][1], { infiniteA: true, infiniteB: true })[0];
        if (hit) { joined[i][1] = hit; joined[nextIndex][0] = hit.slice(); }
      }
      for (const [a, b] of joined) { const e = K.normalizeEntity({ type: "line", p1: a, p2: b }); s.entities.push(e); created.push(e.id); }
    }
    for (const e of chosen) {
      let next = null;
      if (e.type === "circle") { if (e.r + d <= EPS) throw new Error("That offset would collapse the circle."); next = { type: "circle", c: e.c, r: e.r + d }; }
      else if (e.type === "arc") { const g = circleOf(e); if (g.r + d <= EPS) throw new Error("That offset would collapse the arc."); next = arcFrom(g.center, g.r + d, g.a0, g.sweep); }
      else if (e.type === "ellipse") { if (Math.min(e.rx, e.ry) + d <= EPS) throw new Error("That offset would collapse the ellipse."); next = { type: "ellipse", c: e.c, rx: e.rx + d, ry: e.ry + d, angle: e.angle }; }
      else if (e.type === "spline") {
        const pts = e.points;
        next = { type: "spline", ...(e.bezier ? { bezier: true } : {}), points: pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; return add(p, scale(leftNormal(unit(sub(b, a))), d)); }) };
      }
      if (next) { const ent = newEntity(next); s.entities.push(ent); created.push(ent.id); }
    }
    if (!created.length) throw new Error("Nothing in the selection can be offset.");
    return { sketch: s, created };
  }

  function mapEntityPoints(entity, fn) {
    const e = clone(entity);
    if (e.type === "line") { e.p1 = fn(e.p1); e.p2 = fn(e.p2); }
    else if (e.type === "circle" || e.type === "ellipse") e.c = fn(e.c);
    else if (e.type === "arc") { e.p1 = fn(e.p1); e.pm = fn(e.pm); e.p2 = fn(e.p2); }
    else if (e.type === "spline") e.points = e.points.map(fn);
    else if (e.type === "point") e.p = fn(e.p);
    return e;
  }

  // Mirror copies of the selection across a line (kept as the mirror axis).
  function mirror(sketch, ids, axisId) {
    const s = sketchCopy(sketch), axis = entityOf(s, axisId);
    if (!axis || axis.type !== "line") throw new Error("Choose a line as the mirror axis (select it last).");
    const origin = axis.p1, dir = unit(sub(axis.p2, axis.p1));
    const reflect = p => { const v = sub(p, origin), along = scale(dir, dot(v, dir)); return add(origin, sub(scale(along, 2), v)); };
    const angleOf = dir[1] === 0 && dir[0] === 0 ? 0 : Math.atan2(dir[1], dir[0]);
    const created = [];
    for (const id of ids) {
      if (id === axisId) continue;
      const e = entityOf(s, id);
      if (!e) continue;
      const m = mapEntityPoints(e, reflect);
      if (m.type === "ellipse") m.angle = 2 * angleOf - e.angle;
      if (m.type === "line" || m.type === "arc") { /* reflection keeps arcs valid through p1/pm/p2 */ }
      m.id = undefined; m.fixed = false;
      const ent = K.normalizeEntity(m);
      s.entities.push(ent);
      created.push(ent.id);
    }
    if (!created.length) throw new Error("Select curves to mirror, then the axis line last.");
    return { sketch: s, created };
  }

  // Move / copy / rotate / scale the selection about a center point.
  function transform(sketch, ids, { dx = 0, dy = 0, angleDegrees = 0, factor = 1, center = null, copy = false } = {}) {
    if (!(factor > 0)) throw new Error("Scale factor must be greater than zero.");
    const s = sketchCopy(sketch), chosen = ids.map(id => entityOf(s, id)).filter(Boolean);
    if (!chosen.length) throw new Error("Select sketch geometry first.");
    const pivot = center || (() => { const cs = chosen.map(e => K.entityCenter(e)); return scale(cs.reduce(add, [0, 0]), 1 / cs.length); })();
    const a = angleDegrees * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const fn = p => { const v = scale(sub(p, pivot), factor); return [pivot[0] + v[0] * ca - v[1] * sa + dx, pivot[1] + v[0] * sa + v[1] * ca + dy]; };
    const touched = [];
    for (const e of chosen) {
      if (e.fixed && !copy) continue;
      const m = mapEntityPoints(e, fn);
      if (m.type === "circle") m.r = e.r * factor;
      if (m.type === "ellipse") { m.rx = e.rx * factor; m.ry = e.ry * factor; m.angle = e.angle + a; }
      if (copy) { m.id = undefined; m.fixed = false; const ent = K.normalizeEntity(m); s.entities.push(ent); touched.push(ent.id); }
      else { Object.assign(e, K.normalizeEntity(m)); touched.push(e.id); }
    }
    if (!copy && factor !== 1) s.constraints = s.constraints.filter(c => !(c.type.startsWith("dimension_") && c.entities.some(id => touched.includes(id))));
    return { sketch: s, entities: touched };
  }

  // Regular polygon: closed line loop with coincident corners and equal sides.
  function polygon({ center = [0, 0], radius = 10, sides = 6, mode = "inscribed", rotationDegrees = 90 } = {}) {
    const n = Math.max(3, Math.min(64, Math.round(sides)));
    const r = mode === "circumscribed" ? radius / Math.cos(Math.PI / n) : radius;
    const start = rotationDegrees * Math.PI / 180;
    const corners = Array.from({ length: n }, (_, i) => pointAt(center, r, start + i * TAU / n));
    const entities = corners.map((p, i) => K.normalizeEntity({ type: "line", p1: p, p2: corners[(i + 1) % n] }));
    const constraints = [];
    for (let i = 0; i < n; i += 1) {
      constraints.push(constraint("coincident", [entities[i].id, entities[(i + 1) % n].id]));
      if (i > 0) constraints.push(constraint("equal", [entities[0].id, entities[i].id]));
    }
    return { entities, constraints };
  }

  // Center-to-center slot: two parallel sides joined by semicircular ends.
  function slot({ p1 = [0, 0], p2 = [20, 0], width = 6 } = {}) {
    const r = Math.max(EPS, width / 2), d = unit(sub(p2, p1));
    if (dist(p1, p2) < EPS) throw new Error("A slot needs two different center points.");
    const n = scale(leftNormal(d), r);
    const top = K.normalizeEntity({ type: "line", p1: add(p1, n), p2: add(p2, n) });
    const bottom = K.normalizeEntity({ type: "line", p1: sub(p2, n), p2: sub(p1, n) });
    const endA = K.normalizeEntity({ type: "arc", p1: add(p2, n), pm: add(p2, scale(d, r)), p2: sub(p2, n) });
    const endB = K.normalizeEntity({ type: "arc", p1: sub(p1, n), pm: sub(p1, scale(d, r)), p2: add(p1, n) });
    const entities = [top, endA, bottom, endB];
    const constraints = [
      constraint("coincident", [top.id, endA.id]), constraint("coincident", [endA.id, bottom.id]),
      constraint("coincident", [bottom.id, endB.id]), constraint("coincident", [endB.id, top.id]),
      constraint("parallel", [top.id, bottom.id])
    ];
    return { entities, constraints };
  }

  // ASCII DXF (R12 / AC1009) of a sketch in millimeters. Lines, circles, arcs,
  // and points are exact; ellipses and splines are written as polylines.
  function toDxf(sketch, { name = "Continuum Sketch" } = {}) {
    const s = K.normalizeSketch(sketch), out = [];
    const put = (code, value) => out.push(String(code), String(value));
    const n = v => (Math.abs(v) < 1e-12 ? 0 : Number(v.toFixed(6)));
    put(0, "SECTION"); put(2, "HEADER"); put(9, "$ACADVER"); put(1, "AC1009"); put(9, "$INSUNITS"); put(70, 4); put(0, "ENDSEC");
    put(0, "SECTION"); put(2, "TABLES"); put(0, "TABLE"); put(2, "LAYER"); put(70, 2);
    for (const [layer, color] of [["SKETCH", 7], ["CONSTRUCTION", 8]]) { put(0, "LAYER"); put(2, layer); put(70, 0); put(62, color); put(6, layer === "CONSTRUCTION" ? "DASHED" : "CONTINUOUS"); }
    put(0, "ENDTAB"); put(0, "ENDSEC");
    put(0, "SECTION"); put(2, "ENTITIES");
    for (const e of s.entities) {
      const layer = e.construction ? "CONSTRUCTION" : "SKETCH";
      if (e.type === "line") { put(0, "LINE"); put(8, layer); put(10, n(e.p1[0])); put(20, n(e.p1[1])); put(30, 0); put(11, n(e.p2[0])); put(21, n(e.p2[1])); put(31, 0); }
      else if (e.type === "circle") { put(0, "CIRCLE"); put(8, layer); put(10, n(e.c[0])); put(20, n(e.c[1])); put(30, 0); put(40, n(e.r)); }
      else if (e.type === "point") { put(0, "POINT"); put(8, layer); put(10, n(e.p[0])); put(20, n(e.p[1])); put(30, 0); }
      else if (e.type === "arc") {
        const g = K.arcGeometry(e); if (!g) continue;
        // DXF arcs run counter-clockwise from start to end angle.
        const startAngle = g.sweep >= 0 ? g.a0 : g.a0 + g.sweep, endAngle = startAngle + Math.abs(g.sweep);
        put(0, "ARC"); put(8, layer); put(10, n(g.center[0])); put(20, n(g.center[1])); put(30, 0); put(40, n(g.r));
        put(50, n(normAngle(startAngle) * 180 / Math.PI)); put(51, n(normAngle(endAngle) * 180 / Math.PI));
      } else if (e.type === "ellipse" || e.type === "spline") {
        const pts = K.tessellateEntity(e, 96), closed = e.type === "ellipse";
        put(0, "POLYLINE"); put(8, layer); put(66, 1); put(70, closed ? 1 : 0); put(10, 0); put(20, 0); put(30, 0);
        for (const p of pts) { put(0, "VERTEX"); put(8, layer); put(10, n(p[0])); put(20, n(p[1])); put(30, 0); }
        put(0, "SEQEND"); put(8, layer);
      }
    }
    put(0, "ENDSEC"); put(0, "EOF");
    void name;
    return `${out.join("\n")}\n`;
  }

  const API = { intersections, paramOf, trim, extend, offset, mirror, transform, polygon, slot, toDxf, lineChains, version: "1.0.0" };
  global.ContinuumSketchOps = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
