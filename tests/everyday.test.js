"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const ROOT = path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum");
const Everyday = require(path.join(ROOT, "everyday-tools.js"));
const CSG = require(path.join(ROOT, "csg-engine.js"));
const { readEmbeddedProfiles, listCommands } = require("../scripts/menu-profiles");

const commands = listCommands(readEmbeddedProfiles()).filter(row => row.item.status === "implemented");
const first = query => Everyday.searchCommands(commands, query, "main-3d")[0]?.path.split(" › ").pop();

test("tool search understands everyday words", () => {
  const expected = { fillet: "Round edges…", union: "Combine parts", "make a screw hole": "Hole…", "drill hole": "Hole…", hollow: "Hollow out", array: "Repeat…", slicer: "For 3D printing (3MF)", scale: "Resize", hotkeys: "Keyboard shortcuts…", stl: "Export STL", undo: "Undo", "round edges": "Round edges…" };
  for (const [query, label] of Object.entries(expected)) assert.equal(first(query), label, query);
  assert.equal(first("zzzz"), undefined);
});

test("pasted copies get new ids, keep their groups and leave the originals alone", () => {
  let n = 0;
  const rows = [{ id: "a", group_id: "g", position: [1, 2, 3], locked: true, source_ids: ["z"] }, { id: "b", group_id: "g", position: [0, 0, 0], constraints: [{ target: "a" }] }];
  const copies = Everyday.pasteCopies(rows, () => "new" + (n += 1), [10, 0, 10]);
  assert.deepEqual(copies.map(row => row.id), ["new1", "new2"]);
  assert.deepEqual(copies[0].position, [11, 2, 13]);
  assert.equal(copies[0].group_id, copies[1].group_id); assert.notEqual(copies[0].group_id, "g");
  assert.equal(copies[1].constraints[0].target, "new1", "links inside the copied set follow the copies");
  assert.equal(rows[0].id, "a"); assert.equal(copies[0].locked, false);
});

const object = (dimensions, position) => ({ id: "o", primitive: "box", dimensions, position, rotation: [0, 0, 0], operation: "add", visible: true });
const inspect = scene => { const sealed = CSG.watertightTriangles(CSG.sceneGeometry(scene)); return { ...Everyday.triangleBounds(sealed.triangles), sealed: sealed.integrity.watertight, openEdges: sealed.integrity.open_edges }; };

test("print check measures size, volume, bed contact and overhangs", () => {
  const box = inspect([object([40, 20, 30], [0, 10, 0])]);
  assert.deepEqual(box.size.map(Math.round), [40, 20, 30]);
  assert.ok(Math.abs(box.volume - 24000) < 1 && Math.abs(box.contact - 1200) < 1 && box.overhang < .01);
  assert.ok(Everyday.printFindings(box, [220, 220, 250]).every(row => row.ok));
  assert.ok(Everyday.printFindings(box, [30, 30, 30]).some(row => /too big/.test(row.text)));
  // A shelf on a post hangs over open air on both sides of the post.
  const table = inspect([object([10, 30, 10], [0, 15, 0]), { ...object([50, 5, 10], [0, 32, 0]), id: "p" }]);
  assert.ok(Math.abs(table.overhang - 400) < 2, String(table.overhang));
  assert.ok(Everyday.printFindings(table, [220, 220, 250]).some(row => !row.ok && /supports/.test(row.text)));
});

test("countersunk and counterbored holes are sealed and exact on every axis", () => {
  const area = r => 18 * r * r * Math.sin(Math.PI / 18);
  for (const [axis, length] of [["x", 40], ["y", 20], ["z", 30]]) for (const from of ["high", "low"]) for (const type of ["countersink", "counterbore"]) {
    const base = object([40, 20, 30], [3, 10, -2]);
    const geometry = CSG.holeGeometry(base, { diameter: 6, axis, depth: 80, position: base.position, from, head: { type, diameter: 12, depth: 5 } });
    const sealed = CSG.watertightTriangles(geometry), found = Everyday.triangleBounds(sealed.triangles).volume;
    const removed = type === "countersink" ? area(3) * (length - 3) + (area(3) + area(6) + Math.sqrt(area(3) * area(6))) : area(3) * (length - 5) + area(6) * 5;
    assert.ok(sealed.integrity.watertight, `${axis} ${from} ${type}`);
    assert.ok(Math.abs(found - (24000 - removed)) < .5, `${axis} ${from} ${type}: ${found}`);
  }
});
