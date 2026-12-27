"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { readPsd } = require(path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum", "psd-reader.js"));
const { samplePsd } = require("./psd-sample");

test("reads layers, groups, masks and see-through pixels from a PSD", async () => {
  const psd = readPsd(samplePsd());
  assert.deepEqual([psd.width, psd.height, psd.modeName, psd.depth], [8, 6, "RGB", 8]);
  assert.deepEqual(psd.layers.map(row => [row.name, row.kind]), [["Paper", "pixels"], ["Parts", "group"]]);
  const [red, blue] = psd.layers[1].children;
  assert.equal(red.name, "Red ✓"); assert.equal(red.blendMode, "multiply"); assert.equal(red.visible, true);
  assert.equal(blue.visible, false); assert.ok(Math.abs(blue.opacity - 128 / 255) < 1e-9);
  const pixels = await psd.pixels(red);
  assert.deepEqual([pixels.left, pixels.top, pixels.width, pixels.height], [2, 1, 4, 3]);
  assert.deepEqual([...pixels.data.slice(0, 4)], [220, 20, 30, 200]);
  const mask = await psd.mask(red);
  assert.equal(mask.base, 255); assert.deepEqual([...mask.data], [0, 0, 0, 255, 255, 255]);
  assert.deepEqual([...(await psd.flattened()).data.slice(0, 4)], [250, 240, 230, 255]);
});

test("rejects files that are not PSDs, are damaged, or claim impossible sizes", async () => {
  assert.throws(() => readPsd(new Uint8Array(40)), /not a PSD/);
  const good = samplePsd();
  assert.throws(() => readPsd(good.slice(0, 90)), /damaged/);
  const huge = good.slice(); new DataView(huge.buffer).setUint32(14, 29000); new DataView(huge.buffer).setUint32(18, 29000);
  assert.throws(() => readPsd(huge), /too big/);
  for (let i = 26; i < good.length; i += 3) { const bent = good.slice(); bent[i] ^= 255; try { const psd = readPsd(bent); for (const row of psd.layers) { await psd.pixels(row); await psd.mask(row); } await psd.flattened(); } catch (error) { assert.ok(error instanceof Error && !/undefined|not a function/.test(error.message), `byte ${i}: ${error.message}`); } }
});
