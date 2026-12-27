"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createContinuumServer } = require("../../server");
const { ContinuumOperatorClient } = require("../sentra-operator-client");
const { applyPlan, sign, OPERATOR_PATH } = require("../sentra-operator");

const ROUTER_MOUNT = {
  plan: "router wall mount",
  units: "mm",
  ops: [
    { op: "add", id: "base", primitive: "plate", size: [120, 4, 80], at: [0, 2, 0] },
    { op: "add", id: "lip", primitive: "plate", size: [120, 20, 4], at: [0, 12, -38] },
    { op: "hole", id: "screw-a", diameter: 4.5, at: [-45, 0, 20] },
    { op: "hole", id: "screw-b", diameter: 4.5, at: [45, 0, 20] },
    { op: "printer", profile: "printer-one" },
    { op: "check" }
  ]
};

async function startRuntime(t, mode = "live_operator") {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "continuum-operator-test-"));
  const runtime = createContinuumServer({ port: 0, dataDir, ownerActor: "test-owner", coreBridgeMode: "sealed", operatorMode: mode });
  t.after(async () => {
    await runtime.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const address = await runtime.start();
  const link = runtime.subsystem.operatorLink;
  const client = mode === "live_operator"
    ? new ContinuumOperatorClient({ host: runtime.host, port: address.port, key: link.key })
    : null;
  return { runtime, address, link, client, origin: `http://${runtime.host}:${address.port}`, projectId: runtime.subsystem.projectId };
}

test("operator plan applier builds holes, patterns and rejects unknown ops", () => {
  const { scene } = applyPlan([], ROUTER_MOUNT);
  assert.equal(scene.length, 4);
  assert.equal(scene.filter(o => o.operation === "subtract").length, 2);
  const hole = scene.find(o => o.id === "screw-a");
  assert.equal(hole.primitive, "cylinder");
  assert.ok(hole.dimensions[1] > 4, "through hole spans the part");

  const patterned = applyPlan([], {
    units: "mm",
    ops: [
      { op: "add", id: "plate", primitive: "plate", size: [100, 4, 100] },
      { op: "hole", id: "h", diameter: 5, at: [30, 0, 0] },
      { op: "pattern", target: "h", kind: "circular", count: 4, center: [0, 0, 0] }
    ]
  }).scene;
  assert.equal(patterned.filter(o => o.operation === "subtract").length, 4);

  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "a", primitive: "plate", size: [10, 10, 10] }, { op: "explode" }] }),
    err => err.code === "CONTINUUM_OPERATOR_PLAN_INVALID" && /op 2/.test(err.message));
  assert.throws(() => applyPlan([], { units: "in", ops: [{ op: "check" }] }), /millimetres/);
});

test("operator link is off unless the owner turns it on", async t => {
  const { origin } = await startRuntime(t, "off");
  const status = await (await fetch(`${origin}/api/sentra/continuum/operator/status`)).json();
  assert.equal(status.enabled, false);
  const res = await fetch(`${origin}${OPERATOR_PATH}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, "CONTINUUM_OPERATOR_AUTHORITY_DISABLED");
});

test("unsigned, forged and replayed operator requests are refused", async t => {
  const { origin, link } = await startRuntime(t);
  const raw = JSON.stringify({ operation: "capabilities" });

  let res = await fetch(`${origin}${OPERATOR_PATH}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: raw });
  assert.equal(res.status, 401);

  const ts = String(Date.now());
  const nonce = "replay-check-nonce-0001";
  const forged = sign(Buffer.alloc(48, 7), "POST", OPERATOR_PATH, ts, nonce, raw);
  res = await fetch(`${origin}${OPERATOR_PATH}`, { method: "POST", body: raw, headers: {
    "Content-Type": "application/json", "X-Sentra-Operator-Timestamp": ts, "X-Sentra-Operator-Nonce": nonce, "X-Sentra-Operator-Signature": forged } });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, "CONTINUUM_OPERATOR_AUTHORITY_SIGNATURE_INVALID");

  const good = sign(link.key, "POST", OPERATOR_PATH, ts, nonce, raw);
  const headers = { "Content-Type": "application/json", "X-Sentra-Operator-Timestamp": ts, "X-Sentra-Operator-Nonce": nonce, "X-Sentra-Operator-Signature": good };
  res = await fetch(`${origin}${OPERATOR_PATH}`, { method: "POST", body: raw, headers });
  assert.equal(res.status, 200);
  res = await fetch(`${origin}${OPERATOR_PATH}`, { method: "POST", body: raw, headers });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, "CONTINUUM_OPERATOR_AUTHORITY_REPLAY");
});

test("Sentra drafts a printable part, and only the owner can approve it", async t => {
  const { client, runtime, projectId } = await startRuntime(t);
  const kernel = runtime.subsystem.kernel;

  const caps = await client.call("capabilities");
  assert.ok(caps.printers.some(p => p.id === "printer-one"));

  const before = kernel.loadProject(projectId);
  const ownerBranch = before.selected_branch_id;
  const ownerHeadBefore = before.branches[ownerBranch].revision_ids.slice();

  const draft = await client.call("create_draft", { project_id: projectId, title: "Router mount", request: "a wall mount for my router, two screw holes, fits my printer" });
  assert.match(draft.branch_id, /./);

  const built = await client.call("apply_plan", { project_id: projectId, branch_id: draft.branch_id, plan: ROUTER_MOUNT, replace: true });
  assert.match(built.artifact_hash, /^[a-f0-9]{64}$/);
  assert.deepEqual(built.facts.size_mm, [120, 22, 80]);
  assert.equal(built.facts.integrity.watertight, true);
  assert.ok(built.facts.volume_mm3 > 120 * 4 * 80, "base plus lip, minus two holes");
  assert.equal(built.printer_fit.fits_as_modeled, true);

  // Her draft never touches the owner's branch.
  const after = kernel.loadProject(projectId);
  assert.deepEqual(after.branches[ownerBranch].revision_ids, ownerHeadBefore);

  // She cannot write to the owner's branch through the operator door.
  await assert.rejects(client.call("apply_plan", { project_id: projectId, branch_id: ownerBranch, plan: ROUTER_MOUNT }),
    err => err.code === "CONTINUUM_OPERATOR_AUTHORITY_BRANCH_NOT_OWNED");

  // Approve, execute and export are not operations she has.
  for (const operation of ["approve", "issue_approval", "execute", "export", "build_package", "delete_project"]) {
    await assert.rejects(client.call(operation, { project_id: projectId, branch_id: draft.branch_id }),
      err => err.code === "CONTINUUM_OPERATOR_OPERATION_NOT_AVAILABLE");
  }

  // And the kernel itself refuses a non-owner approver, whatever the route.
  assert.throws(() => kernel.issueApproval(projectId, { proposal_id: built.proposal_id, artifact_hash: built.artifact_hash }, "sentra"),
    err => err.code === "CONTINUUM_APPROVAL_OWNER_ONLY");
  assert.throws(() => kernel.executeApproved(projectId, { proposal_id: built.proposal_id }, "sentra"),
    err => err.code === "CONTINUUM_APPROVAL_OWNER_ONLY");

  // Abandoning is her undo.
  const gone = await client.call("abandon_draft", { project_id: projectId, branch_id: draft.branch_id, reason: "test" });
  assert.equal(gone.status, "abandoned");
  await assert.rejects(client.call("apply_plan", { project_id: projectId, branch_id: draft.branch_id, plan: ROUTER_MOUNT }),
    err => err.code === "CONTINUUM_OPERATOR_DRAFT_STATE_INVALID");
});

const FEATURE_PLAN = {
  plan: "enclosure lid with features",
  units: "mm",
  ops: [
    { op: "add", id: "base", primitive: "plate", size: [120, 4, 80], at: [0, 2, 0] },
    { op: "extrude", id: "hexboss", profile: { kind: "polygon", sides: 6, diameter: 18 }, plane: "xz", at: [0, 4, 0], depth: 10 },
    { op: "extrude", id: "slot1", profile: { kind: "slot", length: 30, width: 6 }, plane: "xz", at: [30, -1, 25], depth: 8, operation: "cut" },
    { op: "extrude", id: "ell", profile: { kind: "ellipse", width: 20, height: 10 }, plane: "xz", at: [-35, 4, -20], depth: 6 },
    { op: "extrude", id: "gusset", profile: { kind: "sketch", points: [[0, 0], [30, 0], [0, 30]] }, plane: "xy", at: [40, 4, -30], depth: 4 },
    { op: "add", id: "dome", primitive: "sphere", size: [30, 30, 30], at: [-35, 10, 20] },
    { op: "add", id: "cap", primitive: "plate", size: [40, 16, 40], at: [-35, 10, 20] },
    { op: "boolean", mode: "intersect", targets: ["dome", "cap"], id: "lens" },
    { op: "material", target: "base", color: "#3a7bd5", metalness: 0.1, roughness: 0.6 },
    { op: "group", id: "lid", targets: ["base", "hexboss"] },
    { op: "check" }
  ]
};

test("new operator ops: extrude profiles, boolean, deform, material, group", () => {
  const { scene } = applyPlan([], FEATURE_PLAN);
  const byId = id => scene.find(o => o.id === id);
  assert.equal(byId("hexboss").primitive, "mesh");
  assert.equal(byId("slot1").operation, "subtract", "operation: cut makes a subtracting extrusion");
  assert.deepEqual(byId("ell").dimensions.map(v => Math.round(v)), [20, 6, 10], "xz ellipse: width → X, height → Z, depth → Y");
  assert.deepEqual(byId("gusset").dimensions.map(v => Math.round(v)), [30, 30, 4], "xy sketch extrudes along Z");
  assert.equal(byId("dome"), undefined, "boolean consumes its targets");
  assert.ok(byId("lens").dimensions[1] <= 16.01, "intersection is clipped by the cap");
  assert.deepEqual(byId("base").color.slice(0, 3).map(v => Math.round(v * 255)), [58, 123, 213]);
  assert.equal(byId("base").group_id, "lid");

  const shelled = applyPlan([], { units: "mm", ops: [{ op: "add", id: "box", primitive: "plate", size: [40, 20, 30] }, { op: "deform", target: "box", kind: "twist", degrees: 45 }] }).scene[0];
  assert.equal(shelled.primitive, "mesh");
  for (const bad of [
    { op: "extrude", profile: { kind: "star" }, depth: 5 },
    { op: "extrude", profile: { kind: "slot", length: 5, width: 9 }, depth: 5 },
    { op: "boolean", mode: "xor", targets: ["a", "b"] },
    { op: "deform", target: "a", kind: "melt" },
    { op: "material", target: "a", color: "blue" }
  ]) {
    assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "add", id: "a", primitive: "plate", size: [10, 10, 10] }, { op: "add", id: "b", primitive: "plate", size: [5, 5, 5] }, bad] }),
      err => err.code === "CONTINUUM_OPERATOR_PLAN_INVALID", JSON.stringify(bad));
  }
});

test("Sentra builds a featured part over the signed link and sees the tool catalog", async t => {
  const { client, projectId } = await startRuntime(t);
  const caps = await client.call("capabilities");
  assert.ok(caps.ops.includes("extrude") && caps.ops.includes("boolean") && caps.ops.includes("deform"));
  assert.ok(caps.op_reference.extrude && caps.profiles.includes("slot"));
  assert.ok(caps.tool_catalog.studios.drawing.some(path => /Curves/.test(path)), "catalog lists owner tools such as Drawing › Curves");
  assert.ok(caps.tool_catalog.studios["main-3d"].some(path => /glTF/.test(path)));
  for (const op of ["camera", "light", "key", "timeline", "skeleton", "constrain", "freeze", "combine", "bind"]) {
    assert.ok(caps.ops.includes(op) && caps.op_reference[op], `Sentra knows the ${op} op`);
  }
  assert.ok(caps.owner_guides.some(g => g.id === "custom-shape" && g.steps.some(step => /Sketch on a part/.test(step))), "Sentra can teach the custom-shape workflow");
  assert.ok(caps.tool_catalog.studios["main-3d"].some(path => /Rigging › Skin › Bind skin/.test(path)));
  const draft = await client.call("create_draft", { project_id: projectId, title: "Lid", request: "lid with a hex boss and a slot" });
  const built = await client.call("apply_plan", { project_id: projectId, branch_id: draft.branch_id, plan: FEATURE_PLAN, replace: true });
  assert.equal(built.facts.integrity.watertight, true, "the featured part is sealed");
  assert.ok(built.facts.size_mm[1] >= 14, "boss rises above the plate");
  assert.equal(built.scene_summary.solids >= 1, true);
  const rigged = await client.call("apply_plan", { project_id: projectId, branch_id: draft.branch_id, plan: { units: "mm", ops: [
    { op: "add", id: "body", primitive: "cylinder", size: [40, 160, 30], at: [0, 80, 0] },
    { op: "skeleton", id: "bot", fit: "body" },
    { op: "bind", target: "body", skeleton: "bot-Hips" },
    { op: "camera", id: "hero", at: [220, 140, 220], target_point: [0, 80, 0] },
    { op: "light", id: "sun", type: "directional", at: [100, 300, 100] },
    { op: "timeline", start: 1, end: 24 },
    { op: "key", target: "bot-LeftLeg-ik", frame: 1 },
    { op: "key", target: "bot-LeftLeg-ik", frame: 24, at: [10, 40, 20] }
  ] }, replace: true });
  assert.deepEqual(
    { joints: rigged.scene_summary.joints, ik: rigged.scene_summary.ik_handles, skinned: rigged.scene_summary.skinned_meshes, cameras: rigged.scene_summary.cameras, lights: rigged.scene_summary.lights, animated: rigged.scene_summary.animated, end: rigged.scene_summary.timeline.end },
    { joints: 24, ik: 4, skinned: 1, cameras: 1, lights: 1, animated: 1, end: 24 });
});
