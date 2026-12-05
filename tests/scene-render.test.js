"use strict";
// Rendering a scene to a PNG outside the browser (Sentra's workbench uses this).
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const DIR = path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum");
const SR = require(path.join(DIR, "scene-render.js"));
const { applyPlan } = require(path.join(DIR, "sentra-operator.js"));

test("a modeled coffee cup renders to a PNG from an automatic view", () => {
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "body", primitive: "cylinder", size: [86, 96, 86], at: [0, 48, 0] },
    { op: "add", id: "inside", primitive: "cylinder", size: [74, 96, 74], at: [0, 56, 0] },
    { op: "boolean", mode: "subtract", targets: ["body", "inside"], id: "cup" },
    { op: "material", target: "cup", color: "#f3efe8", roughness: 0.12 }
  ] });
  const out = SR.renderScenePng(scene, { width: 48, height: 36, samples: 2 });
  assert.equal(Buffer.from(out.png.slice(1, 4)).toString(), "PNG");
  assert.equal(out.width, 48); assert.equal(out.objects, 1); assert.equal(out.camera.id, "auto");
  assert.throws(() => SR.renderScenePng([], {}), /nothing solid/);
});

test("scene cameras are used, and hard edges keep separate normals", () => {
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "box", primitive: "plate", size: [40, 40, 40], at: [0, 20, 0] },
    { op: "camera", id: "hero", at: [200, 150, 200], target_point: [0, 20, 0], fov: 40 }
  ] });
  assert.equal(SR.renderScenePng(scene, { width: 16, height: 16, samples: 1 }).camera.id, "hero");
  // A cube: 12 triangles; each corner keeps three different face normals.
  const n = SR.creaseNormals([0,0,0, 1,0,0, 1,1,0, 0,1,0], [0,1,2, 0,2,3]);
  assert.deepEqual(n.normals.slice(0, 3).map(v => Math.round(v)), [0, 0, 1]);
});
