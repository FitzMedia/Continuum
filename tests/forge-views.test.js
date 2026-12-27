"use strict";
// Accuracy of the four-view builder, measured on a made-up figure whose true
// shape is known exactly.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const ROOT = path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum");
const { buildFromViews, buildParts, finishMesh } = require(path.join(ROOT, "image-forge-views.js"));

const ball = (c, r) => (x, y, z) => ((x - c[0]) / r[0]) ** 2 + ((y - c[1]) / r[1]) ** 2 + ((z - c[2]) / r[2]) ** 2 <= 1;
const limb = (a, b, ra, rb) => { const d = b.map((v, i) => v - a[i]), l = d.reduce((s, v) => s + v * v, 0); return (x, y, z) => { const p = [x, y, z], t = Math.max(0, Math.min(1, d.reduce((s, v, i) => s + v * (p[i] - a[i]), 0) / l)); return Math.hypot(...p.map((v, i) => v - a[i] - d[i] * t)) <= ra + (rb - ra) * t; }; };
// Head, chest leaning forward, belly, hips, bent arms, legs, long feet.
const PARTS = [ball([0, 90, 2], [7, 9, 8]), limb([0, 78, 0], [0, 84, 1], 4, 4), ball([0, 66, 1], [15, 14, 10]), ball([0, 52, 3], [11, 12, 8]), ball([0, 42, -1], [12, 8, 9])];
for (const s of [-1, 1]) PARTS.push(ball([s * 17, 73, 0], [6, 6, 6]), limb([s * 19, 71, 0], [s * 24, 54, -1], 4, 3.4), limb([s * 24, 54, -1], [s * 27, 38, 3], 3.4, 2.6), limb([s * 6.5, 40, 0], [s * 8, 22, 1], 6, 4.6), limb([s * 8, 22, 1], [s * 8.5, 5, -1], 4.6, 3.2), ball([s * 9, 2.6, 4], [4, 2.8, 9]));
const inside = (x, y, z) => PARTS.some(part => part(x, y, z));

const STEP = .5, SIZE = { x: [-34, 34], y: [-4, 104], z: [-20, 20] }, count = k => Math.round((SIZE[k][1] - SIZE[k][0]) / STEP), at = (k, i) => SIZE[k][0] + (i + .5) * STEP;
const nx = count("x"), ny = count("y"), nz = count("z"), solid = new Uint8Array(nx * ny * nz);
for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) for (let z = 0; z < nz; z += 1) if (inside(at("x", x), at("y", y), at("z", z))) solid[(y * nx + x) * nz + z] = 1;
function picture(width, height, hit) { const mask = new Float32Array(width * height), luminance = new Float32Array(width * height).fill(.95); for (let j = 0; j < height; j += 1) for (let i = 0; i < width; i += 1) if (hit(i, j)) mask[j * width + i] = 1; return { width, height, mask, luminance }; }
const along = (n, test) => { for (let i = 0; i < n; i += 1) if (test(i)) return true; return false; }, S = (x, y, z) => solid[(y * nx + x) * nz + z];
const VIEWS = {
  front: picture(nx, ny, (i, j) => along(nz, z => S(i, ny - 1 - j, z))), back: picture(nx, ny, (i, j) => along(nz, z => S(nx - 1 - i, ny - 1 - j, z))),
  side: picture(nz, ny, (i, j) => along(nx, x => S(x, ny - 1 - j, i))), top: picture(nx, nz, (i, j) => along(ny, y => S(i, y, j)))
};
// Share of volume that is the same in the build and the truth.
function overlap(built, bands) {
  let both = 0, either = 0, box = { x0: 1e9, x1: -1, y0: 1e9, y1: -1, z0: 1e9, z1: -1 };
  for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) for (let z = 0; z < nz; z += 1) if (S(x, y, z)) { box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y); box.z0 = Math.min(box.z0, z); box.z1 = Math.max(box.z1, z); }
  const mid = (box.z0 + box.z1 + 1) / 2;
  for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
    const u = Math.floor((x + .5 - box.x0) / (box.x1 - box.x0 + 1) * built.nx), v = Math.floor((box.y1 + 1 - y - .5) / (box.y1 - box.y0 + 1) * built.ny), i = v * built.nx + u, on = u >= 0 && u < built.nx && v >= 0 && v < built.ny && built.active[i];
    for (let z = 0; z < nz; z += 1) { const a = S(x, y, z), depth = (z + .5 - mid) * STEP, b = on && depth >= built.zBack[i] && depth <= built.zFront[i]; if (a && b) both += 1; if (a || b) either += 1; if (bands) { const k = Math.floor(v / built.ny * 10) + (Math.abs(at("x", x)) > 15 ? " outer" : ""), e = bands[k] ||= [0, 0, 0]; if (a && b) e[0] += 1; else if (a) e[1] += 1; else if (b) e[2] += 1; } }
  }
  return both / either;
}
const height = () => { let low = ny, high = 0; for (let y = 0; y < ny; y += 1) for (let i = 0; i < nx * nz; i += 1) if (solid[y * nx * nz + i]) { low = Math.min(low, y); high = Math.max(high, y); break; } return (high - low + 1) * STEP; };
const SETTINGS = { heightMm: height(), detail: 220 };

test("four pictures rebuild a known figure closely", () => {
  const built = buildFromViews(VIEWS, SETTINGS), score = overlap(built);
  if (process.env.SHOW) console.log("four views", score.toFixed(3), "front+side", overlap(buildFromViews({ front: VIEWS.front, side: VIEWS.side }, SETTINGS)).toFixed(3), "front only", overlap(buildFromViews({ front: VIEWS.front }, { ...SETTINGS, depthMm: built.depthMm })).toFixed(3));
  assert.ok(score > .85, `only ${Math.round(score * 100)}% of the volume matches`);
  assert.ok(built.match > .98, "front and back outlines agree when the back one is mirrored");
  assert.deepEqual(built.notes, []);
});
test("the finished mesh is sealed, and drawn lines become grooves", () => {
  global.window = global; require(path.join(ROOT, "image-forge-analysis.js")); require(path.join(ROOT, "image-forge-mesh.js"));
  const parts = global.ContinuumImageForgeParts, CSG = require(path.join(ROOT, "csg-engine.js"));
  const front = { ...VIEWS.front, luminance: VIEWS.front.luminance.slice() }, row = Math.round(ny * .42);
  for (let x = 0; x < nx; x += 1) front.luminance[row * nx + x] = .3;
  const smooth = buildFromViews(VIEWS, SETTINGS), lined = buildFromViews({ ...VIEWS, front }, SETTINGS);
  assert.equal(lined.grooves, true);
  let deepest = 0; for (let i = 0; i < smooth.zFront.length; i += 1) if (smooth.active[i]) deepest = Math.max(deepest, smooth.zFront[i] - lined.zFront[i]);
  assert.ok(deepest > .15, `groove depth ${deepest}`);
  parts.resolveLayerDiagonalPinches(lined.active, lined.zFront, lined.zBack, lined.occupancy, lined.nx, lined.ny);
  const mesh = finishMesh(parts.buildAdaptiveLayeredMesh(lined.active, lined.zFront, lined.zBack, lined.nx, lined.ny, lined.widthMm, lined.heightMm), lined);
  const geometry = CSG.creatorGeometryFromMesh({ positions: Array.from(mesh.positions), indices: Array.from(mesh.indices) });
  assert.ok(CSG.watertightTriangles(geometry).integrity.watertight);
});

test("areas closed off by lines become separate sealed parts that touch", () => {
  const parts = global.ContinuumImageForgeParts, CSG = require(path.join(ROOT, "csg-engine.js"));
  const drawn = view => { const out = { ...view, luminance: view.luminance.slice() }; for (const [v, broken] of [[.2, 0], [.42, 1], [.55, 0], [.8, 0]]) { const row = Math.round(ny * v); for (let x = 0; x < nx; x += 1) if (!broken || Math.abs(x - nx / 2) > 1) for (const k of [0, 1]) out.luminance[(row + k) * nx + x] = .2; } return out; };
  const views = { ...VIEWS, front: drawn(VIEWS.front), back: drawn(VIEWS.back) }, built = buildFromViews(views, SETTINGS), split = buildParts(built, parts);
  if (process.env.SHOW) console.log(split.parts.map(p => [p.name, p.mesh.bounds.min.map(n => +n.toFixed(1)), p.mesh.bounds.max.map(n => +n.toFixed(1))].join(" ")).join("\n"));
  // Head and shoulders, chest, and so on: the four lines cross the body and the arms, and the legs are two pieces.
  assert.ok(split.front >= 7 && split.front <= 13, `${split.front} front parts`); assert.equal(split.front, split.back);
  assert.equal(split.parts.at(-1).name, "Core");
  for (const part of split.parts) assert.ok(CSG.watertightTriangles(CSG.creatorGeometryFromMesh({ positions: Array.from(part.mesh.positions), indices: Array.from(part.mesh.indices) })).integrity.watertight, part.name);
  // Neighbors share the very same points along the line between them: no space, no step.
  const spots = part => new Set(Array.from({ length: part.mesh.positions.length / 3 }, (_, i) => [0, 1, 2].map(k => part.mesh.positions[i * 3 + k].toFixed(3)).join())), a = spots(split.parts[0]), b = spots(split.parts[1]);
  assert.ok([...a].filter(key => b.has(key)).length > 40, "the head and the chest meet along their whole edge");
  const alone = buildParts(buildFromViews({ front: views.front, side: views.side }, SETTINGS), parts);
  assert.deepEqual([alone.back, alone.parts.length, alone.parts.some(part => part.name === "Core")], [0, split.front, false], "without lines on the back each area is one solid piece");
  // Simplified for the project: far fewer triangles, still sealed, same size.
  const { slimMesh, toPart } = require(path.join(ROOT, "mesh-slim.js")); let before = 0, after = 0;
  for (const part of split.parts) {
    const slim = toPart(slimMesh(part.mesh, .05), CSG.hashMesh); before += part.mesh.indices.length / 3; after += slim.triangle_count;
    const solid = CSG.watertightTriangles(CSG.sceneGeometry([{ id: "p", primitive: "mesh", visible: true, operation: "add", ...slim }]));
    assert.ok(solid.integrity.watertight, `${part.name} stays sealed`);
    for (let k = 0; k < 3; k += 1) assert.ok(Math.abs(slim.dimensions[k] - (part.mesh.bounds.max[k] - part.mesh.bounds.min[k])) < .3, `${part.name} keeps its size`);
  }
  if (process.env.SHOW) console.log("triangles", before, after);
  assert.ok(after < before * .4, `${before} to ${after}`);
  const whole = finishMesh(parts.buildAdaptiveLayeredMesh(built.active, built.zFront, built.zBack, built.nx, built.ny, built.widthMm, built.heightMm), built).bounds;
  for (let k = 0; k < 3; k += 1) assert.ok(Math.abs(split.mesh.bounds.max[k] - whole.max[k]) < 1 && Math.abs(split.mesh.bounds.min[k] - whole.min[k]) < 1, "the parts keep the full size");
  assert.equal(buildParts(buildFromViews(VIEWS, SETTINGS), parts), null, "no lines, no parts");
  assert.equal(buildParts(buildFromViews(views, { ...SETTINGS, lines: "off" }), parts), null);
});

module.exports = { VIEWS, SETTINGS, overlap, buildFromViews, finishMesh };
