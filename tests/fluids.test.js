"use strict";
// FX part 2: liquids (position-based fluids), smoke and fire (grid solver).
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const DIR = path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum");
const FX = require(path.join(DIR, "fx-kernel.js"));
const Fluids = require(path.join(DIR, "fx-fluids.js"));
const CSG = require(path.join(DIR, "csg-engine.js"));
const { applyPlan } = require(path.join(DIR, "sentra-operator.js"));
const { GUIDES } = require(path.join(DIR, "sentra-guides.js"));

const rig = (id, r, position) => ({ id, name: id, primitive: "rig", position, rotation: [0, 0, 0], dimensions: [10, 10, 10], visible: true, rig: r });
const box = (id, position, dimensions, extra = {}) => Object.assign({ id, name: id, primitive: "box", position, rotation: [0, 0, 0], dimensions, visible: true, operation: "add" }, extra);
const run = (scene, frames, solver) => { const sim = new FX.Simulation(() => scene, { fps: 24, start: 1, solver }); sim.advanceTo(1 + frames); return sim; };
function stats(L) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let meanY = 0;
  for (let i = 0; i < L.n; i++) { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], L.x[i * 3 + k]); hi[k] = Math.max(hi[k], L.x[i * 3 + k]); } meanY += L.x[i * 3 + 1] / L.n; }
  return { lo, hi, meanY };
}

test("a liquid settles in its tank keeping its volume (a few percent)", () => {
  const scene = [rig("w", { kind: "liquid", source: "box", size: [40, 60, 40], spacing: 5, tank: [100, 200, 40] }, [-30, 40, 0])];
  const sim = run(scene, 36);
  const L = sim.liquids[0], s = stats(L);
  assert.equal(L.n, 8 * 12 * 8);
  // Volume 40·60·40 spread over the 100 × 40 tank floor: 24 mm deep, so the mean height of the particles is about 12.
  const depth = (40 * 60 * 40) / (100 * 40);
  assert.ok(Math.abs(s.meanY - depth / 2) < depth * 0.12, `mean height ${s.meanY.toFixed(2)} vs ${depth / 2}`);
  // It stays inside the tank and above the ground.
  assert.ok(s.lo[0] >= -80 && s.hi[0] <= 20 && s.lo[1] >= 2.4, JSON.stringify(s));
  // The visible surface is a closed mesh around the particles.
  const shown = FX.applyState(scene, sim.stateAt(37), 37).find(o => o.id === "w--liquid");
  assert.ok(shown && shown.fxDisplay && shown.mesh.indices.length > 300);
  const integrity = CSG.meshIntegrity(CSG.worldTrianglesFromGeometry(shown));
  assert.equal(integrity.open_edges, 0);
  assert.ok(CSG.isRig(shown), "liquid never joins booleans or STL");
});

test("liquid bounces off colliders, pours from a nozzle, and is the same every run", () => {
  const scene = [rig("p", { kind: "liquid", source: "nozzle", size: [12, 12, 12], spacing: 4, speed: 500, start: 1, end: 12 }, [0, 120, 0]), box("block", [0, 20, 0], [60, 40, 60], { fx: { collider: { bounce: 0, friction: 0.5 } } })];
  const a = run(scene, 20), b = run(scene, 20);
  const L = a.liquids[0];
  assert.ok(L.n > 100, `poured ${L.n} particles`);
  for (let i = 0; i < L.n; i++) {
    const x = L.x[i * 3], y = L.x[i * 3 + 1], z = L.x[i * 3 + 2];
    assert.ok(!(Math.abs(x) < 29 && Math.abs(z) < 29 && y < 39), "no particle inside the block");
  }
  assert.deepEqual(Array.from(b.liquids[0].x.subarray(0, 30)), Array.from(L.x.subarray(0, 30)));
});

test("surface tension pulls a floating cube of liquid towards a ball", () => {
  const roundness = tension => {
    const scene = [rig("d", { kind: "liquid", source: "box", size: [30, 30, 30], spacing: 3, tension, viscosity: 0.1 }, [0, 100, 0])];
    const sim = run(scene, 12, { gravity: 0, ground: false });
    const L = sim.liquids[0];
    // Spread of distances from the centre: a ball has all surface points at the same distance.
    const c = [0, 0, 0]; for (let i = 0; i < L.n; i++) for (let k = 0; k < 3; k++) c[k] += L.x[i * 3 + k] / L.n;
    let max = 0; for (let i = 0; i < L.n; i++) max = Math.max(max, Math.hypot(L.x[i * 3] - c[0], L.x[i * 3 + 1] - c[1], L.x[i * 3 + 2] - c[2]));
    return max;
  };
  assert.ok(roundness(1.5) < roundness(0) - 1, "corners pulled in");
});

test("smoke rises from its source, fire makes flames, colliders block it", () => {
  const scene = [rig("s", { kind: "smoke", size: [120, 200, 120], resolution: 20 }, [0, 100, 0]), box("lid", [0, 150, 0], [60, 10, 60], { fx: { collider: {} } })];
  const sim = run(scene, 30);
  const S = sim.smokes[0];
  let total = 0, cy = 0, inLid = 0;
  for (let k = 0; k < S.nz; k++) for (let j = 0; j < S.ny; j++) for (let i = 0; i < S.nx; i++) {
    const q = i + S.nx * (j + S.ny * k), r = S.rho[q];
    total += r; cy += r * (S.origin[1] + (j + 0.5) * S.cell);
    if (S.solid[q]) inLid += r;
  }
  assert.ok(total > 10);
  assert.ok(cy / total > 30, `smoke centre ${cy / total} mm above the floor`);
  assert.equal(inLid, 0, "no smoke inside the collider");
  const shown = FX.applyState(scene, sim.stateAt(31), 31);
  assert.ok(shown.find(o => o.id === "s--smoke")?.mesh.indices.length > 100);
  assert.equal(shown.find(o => o.id === "s--flame"), undefined, "smoke without fuel has no flames");

  const fire = run([rig("f", { kind: "smoke", size: [120, 200, 120], resolution: 20, fuel: 1, temperature: 1.2 }, [0, 100, 0])], 16);
  const flame = FX.applyState(fire.startScene, fire.stateAt(17), 17).find(o => o.id === "f--flame");
  assert.ok(flame && flame.mesh.indices.length > 30 && flame.material.emission > 0, "fire glows");
});

test("Sentra adds liquids, pours, smoke and fire; the guide exists", () => {
  const { scene } = applyPlan([], { units: "mm", ops: [
    { op: "add", id: "logs", primitive: "cylinder", size: [60, 20, 60], at: [0, 10, 0] },
    { op: "effect", kind: "fire", id: "campfire", target: "logs" },
    { op: "effect", kind: "liquid", id: "water", at: [0, 80, 0], settings: { size: [40, 40, 40], spacing: 4 } },
    { op: "effect", kind: "liquid", id: "pour", settings: { source: "nozzle", size: [10, 10, 10] } },
    { op: "add", id: "cup", primitive: "cylinder", size: [30, 40, 30], at: [100, 20, 0] },
    { op: "effect", kind: "liquid", id: "cupful", target: "cup" }
  ] });
  const by = id => scene.find(o => o.id === id);
  assert.equal(by("campfire").rig.kind, "smoke");
  assert.equal(by("campfire").rig.fuel, 1);
  assert.equal(by("campfire").rig.source, "logs");
  assert.equal(by("water").rig.kind, "liquid");
  assert.equal(by("pour").rig.source, "nozzle");
  assert.equal(by("cupful").rig.source, "object");
  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "effect", kind: "liquid", settings: { size: [500, 500, 500], spacing: 2 } }] }), /particles/);
  assert.throws(() => applyPlan([], { units: "mm", ops: [{ op: "effect", kind: "liquid", settings: { source: "hose" } }] }), /liquid source/);
  assert.ok(GUIDES.some(g => g.id === "liquids-smoke-fire"));
  assert.ok(Fluids.hasFluids(scene));
});
