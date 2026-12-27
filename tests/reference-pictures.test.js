const test = require("node:test"), assert = require("node:assert/strict");
const R = require("../CONTINUUM SYSTEM/continuum/reference-pictures.js");

test("file names say which way a picture faces", () => {
  assert.deepEqual(["Robot_Front.psd", "robot back.png", "LEFT.jpg", "side.png", "top.png", "underneath.png", "scan 12.png"].map(R.viewOf), ["front", "back", "left", "right", "top", "bottom", null]);
});

test("each picture faces its own camera, the right way up", () => {
  assert.deepEqual(R.axes("front"), { right: [1, 0, 0], up: [0, 1, 0], out: [0, 0, 1] });
  assert.deepEqual(R.axes("back").out.map(Math.abs), [0, 0, 1]); assert.equal(R.axes("back").right[0], -1);
  assert.equal(R.axes("right").out[0], 1); assert.equal(R.axes("right").right[2], -1);
  assert.equal(R.axes("left").out[0], -1); assert.equal(R.axes("left").right[2], 1);
  assert.equal(R.axes("top").out[1], 1); assert.equal(R.axes("top").up[2], -1);
});

test("pictures of different sizes line up by the object in them", () => {
  const pictures = [
    { id: "f", view: "front", width: 400, height: 800, subject: { x: .1, y: .05, w: .5, h: .9 } },
    { id: "b", view: "back", width: 1000, height: 900, subject: { x: .4, y: .3, w: .2, h: .5 } },
    { id: "r", view: "right", width: 300, height: 600, subject: { x: .2, y: 0, w: .4, h: 1 } },
    { id: "t", view: "top", width: 500, height: 500, subject: { x: .1, y: .3, w: .8, h: .3 } }
  ];
  const placed = R.lineUp(pictures, 180), dot = (a, b) => a.reduce((sum, n, k) => sum + n * b[k], 0);
  for (const [i, p] of pictures.entries()) {
    const { right, up } = R.axes(p.view), { position, dimensions: [w, h] } = placed[i];
    assert.ok(Math.abs(w / h - p.width / p.height) < 1e-9, "never stretched");
    assert.ok(Math.abs(dot(position, right) + (p.subject.x + p.subject.w / 2 - .5) * w) < 1e-6, `${p.id} is centered`);
    if (p.id === "t") { assert.ok(Math.abs(p.subject.w * w - 180 * .5 * 400 / (.9 * 800)) < 1e-6, "the top view is as wide as the front view"); continue; }
    assert.ok(Math.abs(p.subject.h * h - 180) < 1e-6, `${p.id} is the shared height`);
    assert.ok(Math.abs(dot(position, up) + (.5 - p.subject.y - p.subject.h) * h) < 1e-6, `${p.id} stands on the ground`);
  }
});

test("side pictures named for the figure's own right are noticed", () => {
  const width = 60, height = 100, mask = new Float32Array(width * height), fill = (x0, x1, y0, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[y * width + x] = 1; };
  fill(20, 35, 0, 94); fill(20, 50, 94, 100);
  const box = { x: 20 / 60, y: 0, w: 30 / 60, h: 1 };
  assert.equal(R.toes(mask, width, height, box), 1);
  assert.equal(R.toes(mask.map((_, i) => mask[i - i % width + width - 1 - i % width]), width, height, { ...box, x: 10 / 60 }), -1);
  assert.equal(R.namedForTheFigure([{ view: "right", faces: 1 }]), true);
  assert.equal(R.namedForTheFigure([{ view: "right", faces: -1 }, { view: "left", faces: 1 }, { view: "front", faces: 1 }]), false);
  assert.equal(R.namedForTheFigure([{ view: "right", faces: 0 }]), false);
});
