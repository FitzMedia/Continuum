"use strict";
// Print path: files leave Continuum the right way up, and the extrude options
// (both sides, through all, draft, open planes) make sealed solids.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { SYSTEM_DIR } = require("./helpers");
const dir = path.join(SYSTEM_DIR, "continuum");
require(path.join(dir, "sketch-kernel.js"));
const CSG = require(path.join(dir, "csg-engine.js"));
const PrintExport = require(path.join(dir, "print-export.js"));

const box = (dimensions, position, extra) => ({ id: "b", name: "b", primitive: "box", position, rotation: [0, 0, 0], dimensions, operation: "solid", visible: true, ...extra });
const near = (a, b, tolerance = 1e-3) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) <= tolerance, `${a} is not ${b}`));
const volume = triangles => triangles.reduce((sum, [a, b, c]) => sum + (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);
const spans = triangles => [0, 1, 2].map(axis => { const v = triangles.flat().map(p => p[axis]); return [Math.min(...v), Math.max(...v)]; });
function readStl(buffer) {
  const view = new DataView(buffer), out = [];
  for (let i = 0; i < view.getUint32(80, true); i += 1) out.push([0, 1, 2].map(v => [0, 1, 2].map(k => view.getFloat32(84 + i * 50 + 12 + v * 12 + k * 4, true))));
  return out;
}
// An L shape is different from its own mirror image, so it catches a wrong sign.
const lShape = () => CSG.sceneGeometry([box([20, 60, 10], [0, 30, 0]), box([20, 10, 30], [0, 5, 20], { id: "c" })]);

test("STL and OBJ stand upright for a slicer, without mirroring", () => {
  const geometry = lShape(), before = CSG.watertightTriangles(geometry).triangles, bytes = CSG.binaryStlFromGeometry(geometry, "A long project name ".repeat(8));
  const after = readStl(bytes);
  const [, y, z] = spans(after);
  near(z, [0, 60]); near(y, [-35, 5]);
  assert.ok(Math.abs(volume(after) - volume(before)) < 0.1 && volume(after) > 0, "volume keeps its size and sign");
  assert.match(Buffer.from(bytes, 0, 80).toString("latin1"), /^Z-up/);
  const obj = CSG.objFromGeometry(geometry, "L");
  assert.match(obj, /up axis: z/);
  assert.match(CSG.objFromGeometry(geometry, "L", { upAxis: "y" }), /up axis: y/);
});

test("an exported model comes back in the same way up", () => {
  const geometry = lShape(), source = spans(CSG.watertightTriangles(geometry).triangles);
  for (const [name, data] of [["a.stl", CSG.binaryStlFromGeometry(geometry, "L")], ["a.obj", new TextEncoder().encode(CSG.objFromGeometry(geometry, "L")).buffer], ["b.stl", CSG.binaryStlFromGeometry(geometry, "L", { upAxis: "y" })]]) {
    const back = CSG.importModel(name, data);
    near(back.dimensions, source.map(([low, high]) => high - low), 0.01);
    assert.equal(back.import.source_up_axis, name === "b.stl" ? "y" : "z");
  }
});

test("3MF is a valid package in millimetres, on the bed and sealed", () => {
  const geometry = lShape(), bytes = PrintExport.threeMfBytes(CSG.watertightTriangles(geometry).triangles, { name: 'Bracket <1> & "co"', color: "#336699" });
  const text = Buffer.from(bytes).toString("utf8");
  assert.equal(new DataView(bytes.buffer).getUint32(0, true), 0x04034b50);
  for (const part of ["[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"]) assert.ok(text.includes(part));
  assert.match(text, /unit="millimeter"/); assert.match(text, /displaycolor="#336699"/); assert.match(text, /Bracket &lt;1&gt; &amp; &quot;co&quot;/);
  const points = [...text.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map(m => m.slice(1).map(Number));
  const move = text.match(/transform="1 0 0 0 1 0 0 0 1 ([^" ]+) ([^" ]+) ([^" ]+)"/).slice(1).map(Number);
  const placed = [0, 1, 2].map(axis => { const v = points.map(p => p[axis] + move[axis]); return [Math.min(...v), Math.max(...v)]; });
  near(placed.map(r => r[0]), [0, 0, 0]); near(placed.map(r => r[1]), [20, 40, 60]);
  const edges = new Map();
  for (const m of text.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)) { const t = m.slice(1); for (let i = 0; i < 3; i += 1) { const a = t[i], b = t[(i + 1) % 3], key = `${a}>${b}`; edges.set(key, (edges.get(key) || 0) + 1); } }
  for (const [key, count] of edges) { const [a, b] = key.split(">"); assert.equal(count, 1); assert.equal(edges.get(`${b}>${a}`), 1); }
});

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p, i, all) => ({ type: "line", id: `l${x0}${i}`, p1: p, p2: all[(i + 1) % 4] }));
const circle = r => ({ type: "circle", id: `c${r}`, c: [0, 0], r });
const PLANES = { ground: [[0, 1, 0], [1, 0, 0]], front: [[0, 0, 1], [1, 0, 0]], side: [[1, 0, 0], [0, 0, -1]] };
function extrude(base, entities, options) {
  const geometry = CSG.entitySketchGeometry(base, { sketch: { entities }, normal: PLANES.ground[0], uAxis: PLANES.ground[1], ...options });
  const object = { id: "m", name: "m", primitive: "mesh", position: geometry.position, rotation: geometry.rotation, dimensions: geometry.dimensions, mesh: geometry.mesh, visible: true, operation: "solid" };
  const { triangles, integrity } = CSG.watertightTriangles(CSG.sceneGeometry([object]));
  assert.ok(integrity.watertight, `sealed: ${JSON.stringify(integrity)}`);
  return { geometry, triangles, volume: volume(triangles) };
}

test("extrude from every open plane, one way and both ways", () => {
  for (const [normal, uAxis] of Object.values(PLANES)) {
    const axis = normal.indexOf(1);
    near(spans(extrude(null, rect(-10, -5, 10, 5), { depth: 12, normal, uAxis }).triangles)[axis], [0, 12]);
    near(spans(extrude(null, rect(-10, -5, 10, 5), { depth: 12, normal, uAxis, extent: "both" }).triangles)[axis], [-6, 6]);
  }
});

test("draft narrows the far end; holes open up; volume is exact", () => {
  const angle = 10, depth = 20, top = 40 - 2 * depth * Math.tan(angle * Math.PI / 180);
  const frustum = depth / 3 * (1600 + top * top + 40 * top);
  assert.ok(Math.abs(extrude(null, rect(-20, -20, 20, 20), { depth, draft: angle }).volume - frustum) < 0.5);
  const both = extrude(null, rect(-20, -20, 20, 20), { depth: depth * 2, draft: angle, extent: "both" });
  assert.ok(Math.abs(both.volume - 2 * frustum) < 1);
  const tube = extrude(null, [circle(20), circle(8)], { depth: 10, draft: 5 });
  const plain = extrude(null, [circle(20), circle(8)], { depth: 10 });
  assert.ok(tube.volume < plain.volume && tube.volume > plain.volume * 0.85);
  assert.throws(() => extrude(null, rect(-5, -5, 5, 5), { depth: 60, draft: 30 }), /too steep/);
});

test("through all cuts any thickness, from a face or an open plane", () => {
  const block = box([40, 33, 40], [0, 16.5, 0]);
  const left = 40 * 40 * 33 - 10 * 10 * 33;
  const face = extrude(block, rect(-5, -5, 5, 5), { operation: "cut", extent: "through", depth: 1, center: [0, 33, 0] });
  assert.ok(Math.abs(face.volume - left) < 1, String(face.volume));
  const plane = extrude(block, rect(-5, -5, 5, 5), { operation: "cut", extent: "through", depth: 1, center: [0, 12, 0], openPlane: true });
  assert.ok(Math.abs(plane.volume - left) < 1);
  assert.throws(() => extrude(null, rect(-5, -5, 5, 5), { extent: "through" }), /for cuts/);
});

test("PLY scans open: text, binary, quads; loose points explain themselves", () => {
  const v = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 30], [10, 0, 30], [10, 10, 30], [0, 10, 30]];
  const f = [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const header = format => `ply\nformat ${format} 1.0\ncomment up axis: z\nelement vertex 8\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nelement face 6\nproperty list uchar int vertex_indices\nend_header\n`;
  const bytes = text => new TextEncoder().encode(text);
  const ascii = bytes(header("ascii") + v.map(p => `${p.join(" ")} 9`).join("\n") + "\n" + f.map(p => `4 ${p.join(" ")}`).join("\n") + "\n");
  const files = [ascii.buffer];
  for (const little of [true, false]) {
    const body = new DataView(new ArrayBuffer(8 * 13 + 6 * 17)); let at = 0;
    for (const p of v) { for (const value of p) { body.setFloat32(at, value, little); at += 4; } body.setUint8(at++, 9); }
    for (const face of f) { body.setUint8(at++, 4); for (const id of face) { body.setInt32(at, id, little); at += 4; } }
    const head = bytes(header(little ? "binary_little_endian" : "binary_big_endian")), all = new Uint8Array(head.length + at);
    all.set(head); all.set(new Uint8Array(body.buffer), head.length); files.push(all.buffer);
  }
  for (const file of files) { const model = CSG.importModel("scan.ply", file); near(model.dimensions, [10, 30, 10], 0.01); assert.equal(model.triangle_count, 12); }
  assert.throws(() => CSG.importModel("cloud.ply", bytes("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n").buffer), /only loose points/);
  assert.throws(() => CSG.importModel("cut.ply", files[1].slice(0, files[1].byteLength - 9)), /ends too early/);
});

test("crossing holes stay sealed and simple, with and without draft", () => {
  for (const [depth, r, y, draft] of [[20, 2, 6, 0], [12, 2, 8.5, 0], [14.5, 3.1, 6, 0], [17, 2.4, 5, 3], [19, 2, 6, 8]]) {
    const first = extrude(null, [...rect(-30, -20, 30, 20), circle(10)], { depth, draft });
    const block = { id: "m", name: "m", primitive: "mesh", position: first.geometry.position, rotation: [0, 0, 0], dimensions: first.geometry.dimensions, mesh: first.geometry.mesh, visible: true, operation: "solid" };
    const drilled = extrude(block, [{ type: "circle", id: "d", c: [0, y], r }], { operation: "cut", extent: "through", depth: 8, openPlane: true, normal: PLANES.front[0], uAxis: PLANES.front[1] });
    assert.ok(drilled.geometry.triangle_count < 1000, `${drilled.geometry.triangle_count} triangles`);
    assert.ok(drilled.volume < first.volume);
  }
});
