"use strict";
// Unit tests for sketch kernel extensions and sketch editing operations.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { SYSTEM_DIR } = require("./helpers");

const K = require(path.join(SYSTEM_DIR, "continuum", "sketch-kernel.js"));
const Ops = require(path.join(SYSTEM_DIR, "continuum", "sketch-ops.js"));

const close = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const closePt = (p, q, tol = 1e-6) => close(p[0], q[0], tol) && close(p[1], q[1], tol);
const line = (p1, p2, extra = {}) => K.normalizeEntity({ type: "line", p1, p2, ...extra });
const circle = (c, r) => K.normalizeEntity({ type: "circle", c, r });
const sketchOf = (...entities) => K.normalizeSketch({ entities });
const area = loop => Math.abs(K.signedArea(loop));

test("point and ellipse entities: normalization, contours, snapping", () => {
  const ellipse = K.normalizeEntity({ type: "ellipse", c: [0, 0], rx: 10, ry: 5 });
  const point = K.normalizeEntity({ type: "point", p: [3, 4] });
  const loops = K.buildContours(K.normalizeSketch({ entities: [ellipse, point] }));
  assert.equal(loops.length, 1, "an ellipse is a closed profile; a point is not");
  assert.ok(close(area(loops[0]), Math.PI * 50, 0.5), `ellipse area ${area(loops[0])}`);
  assert.ok(close(K.entityDistance(point, [3, 8]), 4));
  assert.deepEqual(K.snapPoint(K.normalizeSketch({ entities: [line([0, 0], [10, 0])] }), [5.3, 0.4], { tolerance: 1 }).point, [5, 0], "line midpoints are snap targets");
  const construction = K.normalizeEntity({ type: "circle", c: [0, 0], r: 5, construction: true });
  assert.equal(K.buildContours(K.normalizeSketch({ entities: [construction] })).length, 0, "construction geometry never forms profiles");
});

test("concentric, midpoint, and collinear constraints solve", () => {
  const a = circle([0, 0], 10), b = circle([3, 2], 4);
  let solved = K.solveSketch({ entities: [a, b], constraints: [{ type: "concentric", entities: [a.id, b.id] }] });
  assert.ok(closePt(solved.sketch.entities[1].c, [0, 0]), "second circle moved onto the first center");

  const base = line([0, 0], [10, 0]), p = K.normalizeEntity({ type: "point", p: [2, 3] });
  solved = K.solveSketch({ entities: [p, base], constraints: [{ type: "midpoint", entities: [p.id, base.id] }] });
  assert.ok(closePt(solved.sketch.entities[0].p, [5, 0]));

  const l1 = line([0, 0], [10, 0]), l2 = line([12, 2], [20, 3]);
  solved = K.solveSketch({ entities: [l1, l2], constraints: [{ type: "collinear", entities: [l1.id, l2.id] }] });
  const moved = solved.sketch.entities[1];
  assert.ok(close(moved.p1[1], 0) && close(moved.p2[1], 0), "second line lies on the first line's axis");
  assert.equal(solved.unsatisfied.length, 0);
});

test("intersections: line/line, line/circle, circle/circle, arc limits", () => {
  assert.deepEqual(Ops.intersections(line([0, 0], [10, 10]), line([0, 10], [10, 0])), [[5, 5]]);
  assert.deepEqual(Ops.intersections(line([0, 0], [1, 0]), line([5, -1], [5, 1])), [], "segments that do not reach");
  const hits = Ops.intersections(line([-20, 0], [20, 0]), circle([0, 0], 10));
  assert.equal(hits.length, 2);
  assert.ok(hits.some(p => closePt(p, [-10, 0])) && hits.some(p => closePt(p, [10, 0])));
  assert.equal(Ops.intersections(circle([0, 0], 5), circle([8, 0], 5)).length, 2);
  const upperArc = K.normalizeEntity({ type: "arc", p1: [10, 0], pm: [0, 10], p2: [-10, 0] });
  assert.equal(Ops.intersections(line([0, -20], [0, 20]), upperArc).length, 1, "only the upper half is on the arc");
});

test("trim removes the picked span between intersections", () => {
  const h = line([0, 0], [30, 0]), v1 = line([10, -5], [10, 5]), v2 = line([20, -5], [20, 5]);
  const { sketch } = Ops.trim(sketchOf(h, v1, v2), h.id, [15, 0]);
  const horizontals = sketch.entities.filter(e => e.type === "line" && close(e.p1[1], 0) && close(e.p2[1], 0));
  assert.equal(horizontals.length, 2, "middle span removed, two outer spans kept");
  assert.ok(horizontals.some(e => closePt(e.p1, [0, 0]) && closePt(e.p2, [10, 0])));
  assert.ok(horizontals.some(e => closePt(e.p1, [20, 0]) && closePt(e.p2, [30, 0])));

  const lone = line([0, 50], [5, 50]);
  assert.equal(Ops.trim(sketchOf(lone), lone.id, [2, 50]).sketch.entities.length, 0, "an uncut curve is deleted");

  const c = circle([0, 0], 10), cut = line([-20, 0], [20, 0]);
  const trimmed = Ops.trim(sketchOf(c, cut), c.id, [0, 10]).sketch;
  const arc = trimmed.entities.find(e => e.type === "arc");
  assert.ok(arc, "trimming a crossed circle leaves an arc");
  assert.ok(arc.pm[1] < 0, "the picked upper half was removed");
});

test("extend runs a line to the nearest boundary", () => {
  const l = line([0, 0], [5, 0]), wall = line([12, -5], [12, 5]), far = line([20, -5], [20, 5]);
  const { sketch } = Ops.extend(sketchOf(l, wall, far), l.id, [4.9, 0]);
  assert.ok(closePt(sketch.entities[0].p2, [12, 0]), "stops at the nearest wall, not the far one");
});

test("extend to a circle and refuse when nothing is ahead", () => {
  const l = line([0, 0], [2, 0]);
  const { sketch } = Ops.extend(sketchOf(l, circle([10, 0], 3)), l.id, [2, 0]);
  assert.ok(closePt(sketch.entities[0].p2, [7, 0]));
  assert.throws(() => Ops.extend(sketchOf(l), l.id, [2, 0]), /Nothing to extend/);
});

test("offset grows a closed square with sharp, joined corners", () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const lines = sq.map((p, i) => line(p, sq[(i + 1) % 4]));
  const { sketch, created } = Ops.offset(sketchOf(...lines), lines.map(e => e.id), 2);
  assert.equal(created.length, 4);
  const offsetOnly = K.normalizeSketch({ entities: sketch.entities.filter(e => created.includes(e.id)) });
  const loops = K.buildContours(offsetOnly);
  assert.equal(loops.length, 1, "offset lines form one closed profile");
  assert.ok(close(area(loops[0]), 196, 1e-3), `outward offset area ${area(loops[0])}`);
  const inward = Ops.offset(sketchOf(...lines), lines.map(e => e.id), -2);
  const inLoop = K.buildContours(K.normalizeSketch({ entities: inward.sketch.entities.filter(e => inward.created.includes(e.id)) }));
  assert.ok(close(area(inLoop[0]), 36, 1e-3), "negative distance shrinks");
  // Winding must not change the meaning of the sign.
  const reversed = [...sq].reverse().map((p, i, arr) => line(p, arr[(i + 1) % 4]));
  const rev = Ops.offset(sketchOf(...reversed), reversed.map(e => e.id), 2);
  assert.ok(close(area(K.buildContours(K.normalizeSketch({ entities: rev.sketch.entities.filter(e => rev.created.includes(e.id)) }))[0]), 196, 1e-3));
  const c = circle([0, 0], 5);
  assert.equal(Ops.offset(sketchOf(c), [c.id], 3).sketch.entities[1].r, 8);
  assert.throws(() => Ops.offset(sketchOf(c), [c.id], -6), /collapse/);
});

test("mirror, move/copy, rotate, and scale", () => {
  const axis = line([0, -10], [0, 10]), c = circle([5, 2], 1), l = line([2, 0], [4, 1]);
  const mirrored = Ops.mirror(sketchOf(axis, c, l), [c.id, l.id, axis.id], axis.id).sketch;
  assert.ok(mirrored.entities.some(e => e.type === "circle" && closePt(e.c, [-5, 2])));
  assert.ok(mirrored.entities.some(e => e.type === "line" && closePt(e.p1, [-2, 0]) && closePt(e.p2, [-4, 1])));
  assert.equal(mirrored.entities.length, 5, "originals kept, mirrored copies added");

  const moved = Ops.transform(sketchOf(c), [c.id], { dx: 3, dy: -2 }).sketch;
  assert.ok(closePt(moved.entities[0].c, [8, 0]));
  const copied = Ops.transform(sketchOf(c), [c.id], { dx: 3, copy: true }).sketch;
  assert.equal(copied.entities.length, 2);
  const rotated = Ops.transform(sketchOf(l), [l.id], { angleDegrees: 90, center: [0, 0] }).sketch.entities[0];
  assert.ok(closePt(rotated.p1, [0, 2]) && closePt(rotated.p2, [-1, 4]));
  assert.equal(Ops.transform(sketchOf(c), [c.id], { factor: 2 }).sketch.entities[0].r, 2);
});

test("polygon and slot build closed, constrained profiles", () => {
  const hex = Ops.polygon({ center: [0, 0], radius: 10, sides: 6 });
  assert.equal(hex.entities.length, 6);
  const hexLoops = K.buildContours(K.normalizeSketch({ entities: hex.entities }));
  assert.equal(hexLoops.length, 1);
  assert.ok(close(area(hexLoops[0]), 1.5 * Math.sqrt(3) * 100, 1e-6), "regular hexagon area");
  const solved = K.solveSketch({ entities: hex.entities, constraints: hex.constraints });
  assert.equal(solved.unsatisfied.length, 0);
  const circumscribed = Ops.polygon({ radius: 10, sides: 4, mode: "circumscribed", rotationDegrees: 45 });
  const sqLoop = K.buildContours(K.normalizeSketch({ entities: circumscribed.entities }))[0];
  assert.ok(close(area(sqLoop), 400, 1e-6), "circumscribed square around r=10 is 20 × 20");

  const s = Ops.slot({ p1: [0, 0], p2: [20, 0], width: 6 });
  const slotLoops = K.buildContours(K.normalizeSketch({ entities: s.entities }));
  assert.equal(slotLoops.length, 1, "slot is one closed profile");
  assert.ok(close(area(slotLoops[0]), 20 * 6 + Math.PI * 9, 0.2), `slot area ${area(slotLoops[0])}`);
});

test("DXF export writes valid R12 entities in millimeters", () => {
  const arc = K.normalizeEntity({ type: "arc", p1: [10, 0], pm: [0, 10], p2: [-10, 0] });
  const sketch = sketchOf(line([0, 0], [10, 0]), circle([5, 5], 2), arc, K.normalizeEntity({ type: "point", p: [1, 1] }), K.normalizeEntity({ type: "ellipse", c: [0, 0], rx: 4, ry: 2 }), K.normalizeEntity({ type: "line", p1: [0, 0], p2: [0, 5], construction: true }));
  const dxf = Ops.toDxf(sketch);
  const pairs = dxf.trim().split("\n");
  assert.equal(pairs.length % 2, 0, "group codes and values are paired");
  for (let i = 0; i < pairs.length; i += 2) assert.match(pairs[i], /^\d+$/, `group code at line ${i + 1}`);
  assert.match(dxf, /\$ACADVER\n1\nAC1009/);
  assert.match(dxf, /\$INSUNITS\n70\n4/, "units are millimeters");
  for (const kind of ["LINE", "CIRCLE", "ARC", "POINT", "POLYLINE", "SEQEND"]) assert.ok(dxf.includes(`\n0\n${kind}\n`) || dxf.startsWith(`0\n${kind}`), kind);
  assert.match(dxf, /ARC\n8\nSKETCH\n10\n0\n20\n0\n30\n0\n40\n10\n50\n0\n51\n180/, "upper semicircle runs 0° → 180°");
  assert.match(dxf, /LINE\n8\nCONSTRUCTION/, "construction geometry on its own layer");
  assert.ok(dxf.trim().endsWith("0\nEOF"));
});

test("sketched ellipses and slots extrude into watertight solids", () => {
  const CSG = require(path.join(SYSTEM_DIR, "continuum", "csg-engine.js"));
  const Studio3D = require(path.join(SYSTEM_DIR, "continuum", "studio3d-tools.js"));
  const ellipse = K.normalizeEntity({ type: "ellipse", c: [0, 0], rx: 10, ry: 5 });
  const slot = Ops.slot({ p1: [30, 0], p2: [50, 0], width: 8 });
  const geometry = CSG.entitySketchGeometry(null, { sketch: { entities: [ellipse, ...slot.entities], constraints: slot.constraints }, operation: "new_body", depth: 4, normal: [0, 1, 0], center: [0, 0, 0], u_axis: [1, 0, 0], v_axis: [0, 0, 1] });
  assert.equal(geometry.sketch.closed_profiles, 2);
  const stats = Studio3D.topologyStats(geometry.mesh);
  assert.equal(stats.boundary_edges, 0, "extrusion is closed");
  assert.equal(stats.nonmanifold_edges, 0);
});
