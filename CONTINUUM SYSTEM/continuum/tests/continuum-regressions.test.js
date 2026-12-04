"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { ContinuumKernel } = require("../kernel");
const reconstruction = require("../surface-reconstruction");
const { createContinuumServer } = require("../../server");

test("source material bytes are preserved and can upgrade a metadata-only record", t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "continuum-source-test-"));
  t.after(() => fs.rmSync(dataDir, { recursive:true, force:true }));
  const kernel = new ContinuumKernel({ dataDir, ownerActor:"test-owner" });
  kernel.createProject({ id:"source-regression", name:"Source regression" });

  const metadataOnly = kernel.addSourceMaterial("source-regression", {
    name:"front.png", mime:"image/png", kind:"image", view_role:"front", fingerprint:"front-fixture"
  });
  assert.equal(metadataOnly.original_preserved, false);
  assert.equal(metadataOnly.artifact_hash, null);

  const bytes = Buffer.from("continuum-image-fixture");
  const preserved = kernel.addSourceMaterial("source-regression", {
    name:"front.png", mime:"image/png", kind:"image", view_role:"front", fingerprint:"front-fixture", bytes
  });
  assert.equal(preserved.id, metadataOnly.id);
  assert.equal(preserved.original_preserved, true);
  assert.match(preserved.artifact_hash, /^[a-f0-9]{64}$/);
  assert.deepEqual(kernel.artifacts.read(preserved.artifact_hash), bytes);

  const state = kernel.loadProject("source-regression");
  assert.equal(state.source_materials[preserved.id].artifact_hash, preserved.artifact_hash);
  assert.equal(state.artifacts[preserved.artifact_hash].kind, "source_material");
});

test("binary source upload route records an artifact that can be downloaded", async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "continuum-upload-test-"));
  const runtime = createContinuumServer({ port:0, dataDir, ownerActor:"test-owner", coreBridgeMode:"sealed" });
  t.after(async () => {
    await runtime.stop();
    fs.rmSync(dataDir, { recursive:true, force:true });
  });
  const address = await runtime.start();
  const origin = `http://${runtime.host}:${address.port}`;
  const projectId = runtime.subsystem.projectId;
  const health = await (await fetch(`${origin}/healthz`)).json();
  assert.equal(health.image_forge_reprojection_is_advisory_for_editable_drafts, false);
  assert.equal(health.image_forge_reprojection_build_gate_enforced, true);
  const bytes = Buffer.from("continuum-upload-fixture");
  const query = new URLSearchParams({
    name:"rear.png", kind:"image", extension:"png", view_role:"rear_reference", fingerprint:"rear-fixture"
  });
  const response = await fetch(`${origin}/api/sentra/continuum/projects/${projectId}/sources/upload?${query}`, {
    method:"POST",
    headers:{ "Content-Type":"image/png", "X-Sentra-Continuum-CSRF":runtime.subsystem.csrfToken },
    body:bytes
  });
  const responseText = await response.text();
  assert.equal(response.status, 201, responseText);
  const payload = JSON.parse(responseText);
  assert.equal(payload.source.original_preserved, true);
  assert.equal(payload.source.view_role, "rear_reference");

  const download = await fetch(`${origin}${payload.source.artifact_url}`);
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
});

test("needs-work reprojection cannot pass the editable-draft build gate", () => {
  const stations = Array.from({ length:4 }, (_, index) => ({
    t:index / 3,
    frontSpan:{ half:1 }, rawFrontSpan:{ half:0.25 },
    rearSpan:{ half:1 }, rawRearSpan:{ half:0.25 }
  }));
  const result = reconstruction.componentReprojectionValidation(
    { id:"mismatch", bbox:{ x:0, y:0, w:1, h:1 } },
    stations,
    stations.map(() => Array(10).fill(1)),
    null,
    null,
    { widthMm:120, referenceTransforms:{} }
  );
  assert.equal(result.status, "needs-work");
  assert.equal(result.draft_build_allowed, false);
});

test("Image Forge window normalization keeps the whole panel reachable", () => {
  global.window = global;
  require("../image-forge");
  const normalize = global.ContinuumImageForgeDiagnostics.normalizeForgeWindowLayout;
  const layout = normalize({ left:-900, top:690, width:1200, height:780 }, { width:1280, height:720 });
  assert.ok(layout.left >= 8);
  assert.ok(layout.top >= 54);
  assert.ok(layout.left + layout.width <= 1272);
  assert.ok(layout.top + layout.height <= 712);
});

test("STL and OBJ exports of cut and joined solids are watertight", () => {
  const csg = require("../csg-engine");
  const scenes = {
    plate: [{ primitive: "box", dimensions: [40, 10, 20] }, { primitive: "cylinder", operation: "subtract", position: [10, 0, 0], dimensions: [6, 14, 6] }],
    bracket: [
      { primitive: "box", position: [0, 2.5, 0], dimensions: [50, 5, 30] },
      { primitive: "box", position: [-22.5, 20, 0], dimensions: [5, 30, 30] },
      { primitive: "cylinder", operation: "subtract", position: [10, 2.5, 0], dimensions: [5, 8, 5] }
    ]
  };
  for (const [name, scene] of Object.entries(scenes)) {
    const geometry = csg.sceneGeometry(scene);
    const stl = Buffer.from(csg.binaryStlFromGeometry(geometry, name));
    const count = stl.readUInt32LE(80);
    assert.equal(stl.length, 84 + count * 50, `${name}: STL size matches its triangle count`);
    const triangles = [];
    for (let t = 0; t < count; t += 1) {
      const o = 84 + t * 50 + 12; const tri = [];
      for (let k = 0; k < 3; k += 1) tri.push([stl.readFloatLE(o + k * 12), stl.readFloatLE(o + k * 12 + 4), stl.readFloatLE(o + k * 12 + 8)]);
      triangles.push(tri);
    }
    const integrity = csg.meshIntegrity(triangles.map(t => t.map(p => p.map(v => Math.round(v * 1e4) / 1e4))));
    assert.equal(integrity.open_edges, 0, `${name}: no open edges in the STL`);
    assert.equal(integrity.non_manifold_edges, 0, `${name}: no non-manifold edges in the STL`);
    assert.equal(csg.exportIntegrity(geometry).watertight, true, `${name}: export integrity reports watertight`);
    assert.match(csg.objFromGeometry(geometry, name), /watertight/);
  }
});
