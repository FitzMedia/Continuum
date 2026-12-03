"use strict";
// Unit tests for the Drawing studio's image adjustment kernel.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { SYSTEM_DIR } = require("./helpers");

const Studio = require(path.join(SYSTEM_DIR, "continuum", "studio2d-tools.js"));
const A = Studio.Adjustments;
const pixel = (r, g, b) => new Uint8ClampedArray([r, g, b, 255]);

test("layers carry a normalized, all-off adjustment stack", () => {
  const layer = Studio.normalizeLayer({});
  assert.equal(A.hasAdjustments(layer.adjustments), false);
  assert.equal(A.adjustmentFilterSvg("adj-x", layer.adjustments), "");
  const migrated = Studio.migrateDocument({ layers: [{ name: "Old layer without adjustments" }] });
  assert.ok(migrated.layers[0].adjustments.levels, "older documents gain an adjustment stack");
});

test("normalization clamps out-of-range and malformed values", () => {
  const a = A.normalizeAdjustments({
    levels: { enabled: "yes", master: { inBlack: 300, inWhite: -5, gamma: 0 } },
    curves: { enabled: true, points: [[300, 10], [10, 300], "bad", [10, 5]] },
    posterize: { levels: 1 },
    threshold: { level: 999 }
  });
  assert.equal(a.levels.enabled, false, "only boolean true enables");
  assert.ok(a.levels.master.inWhite > a.levels.master.inBlack);
  assert.ok(a.levels.master.gamma >= 0.1);
  assert.deepEqual(a.curves.points, [[10, 255], [255, 10]], "points are clamped, sorted, and de-duplicated by x");
  assert.equal(a.posterize.levels, 2);
  assert.equal(a.threshold.level, 255);
});

test("Levels maps black, white, and gamma like Photoshop", () => {
  const levels = { inBlack: 20, inWhite: 200, gamma: 1, outBlack: 0, outWhite: 255 };
  assert.equal(A.levelsValue(20, levels), 0);
  assert.equal(A.levelsValue(10, levels), 0);
  assert.equal(A.levelsValue(200, levels), 1);
  assert.ok(Math.abs(A.levelsValue(110, levels) - 0.5) < 1e-9);
  assert.ok(A.levelsValue(128, { gamma: 2 }) > 128 / 255, "gamma > 1 brightens midtones");
  assert.ok(Math.abs(A.levelsValue(255, { outWhite: 200 }) - 200 / 255) < 1e-9);
});

test("Curves pass through their points and never overshoot", () => {
  const points = [[0, 0], [64, 30], [128, 128], [192, 230], [255, 255]];
  const table = A.curveTable(points);
  for (const [x, y] of points) assert.ok(Math.abs(table[x] * 255 - y) < 1e-6, `passes through ${x},${y}`);
  for (let i = 1; i < 256; i += 1) assert.ok(table[i] >= table[i - 1] - 1e-12, `monotone at ${i}`);
  assert.ok(table.every(v => v >= 0 && v <= 1));
  const identity = A.curveTable([[0, 0], [255, 255]]);
  assert.ok(identity.every((v, i) => Math.abs(v * 255 - i) < 1e-9), "two-point curve is the identity");
});

test("one-shot adjustments produce the expected pixels", () => {
  assert.deepEqual([...A.applyAdjustmentsToPixels(pixel(10, 100, 200), { invert: { enabled: true } })].slice(0, 3), [245, 155, 55]);
  const bw = A.applyAdjustmentsToPixels(pixel(255, 0, 0), { blackWhite: { enabled: true } });
  assert.equal(bw[0], bw[1]); assert.equal(bw[1], bw[2]); assert.equal(bw[0], Math.round(0.2126 * 255));
  assert.deepEqual([...A.applyAdjustmentsToPixels(pixel(100, 130, 250), { posterize: { enabled: true, levels: 2 } })].slice(0, 3), [0, 255, 255]);
  assert.deepEqual([...A.applyAdjustmentsToPixels(pixel(200, 200, 200), { threshold: { enabled: true, level: 128 } })].slice(0, 3), [255, 255, 255]);
  assert.deepEqual([...A.applyAdjustmentsToPixels(pixel(40, 40, 40), { threshold: { enabled: true, level: 128 } })].slice(0, 3), [0, 0, 0]);
  const warm = A.applyAdjustmentsToPixels(pixel(128, 128, 128), { colorBalance: { enabled: true, cyanRed: 80 } });
  assert.ok(warm[0] > 128 && warm[1] === 128 && warm[2] === 128, "midtone red push leaves other channels alone");
  assert.equal(warm[3], 255, "alpha is preserved");
});

test("Auto Tone clips 0.1% and stretches each channel", () => {
  const data = [];
  for (let i = 0; i < 1000; i += 1) { const v = 60 + (i % 100); data.push(v, v, v, 255); }
  data.push(0, 0, 0, 255); // a single outlier should be clipped away
  const levels = A.autoLevels(A.histogram(new Uint8ClampedArray(data)), "tone");
  assert.equal(levels.enabled, true);
  assert.equal(levels.red.inBlack, 60);
  assert.equal(levels.red.inWhite, 159);
  const stretched = A.applyAdjustmentsToPixels(new Uint8ClampedArray([60, 60, 60, 255, 159, 159, 159, 255]), { levels });
  assert.deepEqual([stretched[0], stretched[4]], [0, 255]);
});

test("Auto Color neutralizes a color cast", () => {
  const data = [];
  for (let i = 0; i < 2000; i += 1) { const v = (i * 37) % 256; data.push(Math.min(255, v + 40), v, Math.max(0, v - 30), 255); }
  const cast = new Uint8ClampedArray(data);
  const fixed = A.applyAdjustmentsToPixels(cast, { levels: A.autoLevels(A.histogram(cast), "color") });
  const mean = (arr, ch) => { let s = 0; for (let i = ch; i < arr.length; i += 4) s += arr[i]; return s / (arr.length / 4); };
  const spread = arr => Math.max(mean(arr, 0), mean(arr, 1), mean(arr, 2)) - Math.min(mean(arr, 0), mean(arr, 1), mean(arr, 2));
  assert.ok(spread(fixed) < spread(cast) / 3, `cast reduced from ${spread(cast).toFixed(1)} to ${spread(fixed).toFixed(1)}`);
});

test("enabled adjustments compile to an sRGB SVG filter", () => {
  const svg = A.adjustmentFilterSvg("adj-layer-1", { levels: { enabled: true }, invert: { enabled: true }, threshold: { enabled: true, level: 90 } });
  assert.match(svg, /^<filter id="adj-layer-1"/);
  assert.match(svg, /color-interpolation-filters="sRGB"/);
  assert.equal((svg.match(/<feComponentTransfer>/g) || []).length, 3);
  assert.match(svg, /<feColorMatrix type="matrix"/);
  assert.equal(A.adjustmentFilterSvg('x"><script>', { invert: { enabled: true } }).includes("<script>"), false, "ids are sanitized");
});

const Sel = Studio.Selection;

test("selections: shapes, combine, inverse, and bounds", () => {
  assert.equal(Sel.selectionArea(Sel.rectSelection(40, 30, 10, 5, 30, 25)), 400);
  assert.ok(Math.abs(Sel.selectionArea(Sel.ellipseSelection(200, 200, 0, 0, 200, 200)) - Math.PI * 10000) / (Math.PI * 10000) < 0.01);
  assert.equal(Sel.selectionArea(Sel.polygonSelection(20, 20, [[0, 0], [20, 0], [0, 20]])), 210);
  const a = Sel.rectSelection(20, 20, 0, 0, 10, 20), b = Sel.rectSelection(20, 20, 5, 0, 15, 20);
  assert.equal(Sel.selectionArea(Sel.combineSelections(a, b, "add")), 300);
  assert.equal(Sel.selectionArea(Sel.combineSelections(a, b, "subtract")), 100);
  assert.equal(Sel.selectionArea(Sel.combineSelections(a, b, "intersect")), 100);
  assert.equal(Sel.selectionArea(Sel.invertSelection(a)), 200);
  assert.deepEqual(Sel.selectionBounds(b), { x: 5, y: 0, width: 10, height: 20 });
  assert.equal(Sel.selectionBounds(Sel.emptySelection(5, 5)), null);
});

test("selections: expand, contract, feather, border, smooth", () => {
  const square = Sel.rectSelection(60, 60, 20, 20, 40, 40);
  assert.equal(Sel.selectionArea(Sel.expandSelection(square, -3)), 14 * 14, "contract is exact for squares");
  const grown = Sel.selectionArea(Sel.expandSelection(square, 3));
  assert.ok(grown > 640 && grown < 676, `expand by 3 px with rounded corners (${grown}; ideal 668)`);
  const feathered = Sel.featherSelection(square, 8);
  assert.ok(Math.abs(Sel.selectionArea(feathered) - 400) < 4, "feather preserves coverage");
  assert.ok(feathered.data.some(v => v > 0 && v < 255), "feather creates soft edges");
  const ring = Sel.borderSelection(square, 4);
  assert.equal(ring.data[30 * 60 + 30], 0, "border leaves the middle unselected");
  assert.equal(ring.data[20 * 60 + 30], 255, "border includes the edge");
  const speck = Sel.combineSelections(square, Sel.rectSelection(60, 60, 50, 50, 51, 51), "add");
  assert.equal(Sel.smoothSelection(speck, 2).data[50 * 60 + 50], 0, "smooth removes stray pixels");
});

test("selections: Color Range and Select Subject", () => {
  const w = 60, h = 40, px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const p = (y * w + x) * 4, inside = (x - 30) ** 2 + (y - 20) ** 2 < 100;
    const hole = (x - 30) ** 2 + (y - 20) ** 2 < 9;
    const c = inside && !hole ? [200, 30, 30] : hole ? [230, 230, 228] : [235, 235, 232];
    px[p] = c[0]; px[p + 1] = c[1]; px[p + 2] = c[2]; px[p + 3] = 255;
  }
  const red = Sel.colorRangeSelection(px, w, h, [200, 30, 30], 30);
  assert.ok(red.data[20 * w + 22] === 255 && red.data[5 * w + 5] === 0);
  const subject = Sel.subjectSelection(px, w, h);
  assert.equal(subject.data[20 * w + 30], 255, "holes inside the subject are filled");
  assert.equal(subject.data[2 * w + 2], 0, "background is excluded");
  assert.ok(Math.abs(Sel.selectionArea(subject) - Math.PI * 100) < 25);
});

test("Noise and Distort compile to SVG turbulence filters", () => {
  const svg = A.adjustmentFilterSvg("f", { noise: { enabled: true, amount: 30 }, distort: { enabled: true, kind: "wave", amount: 10 } });
  assert.match(svg, /feDisplacementMap in="base" in2="warp" scale="10"/);
  assert.match(svg, /feTurbulence type="fractalNoise" baseFrequency="0.85"/);
  assert.match(svg, /operator="in"\/><\/filter>$/, "noise stays inside the layer's alpha");
  assert.equal(A.normalizeAdjustments({ distort: { kind: "melt" } }).distort.kind, "ripple");
});
