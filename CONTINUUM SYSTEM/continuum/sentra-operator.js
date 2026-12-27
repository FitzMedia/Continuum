"use strict";

// CONTINUUM_SENTRA_OPERATOR_R1
// The operator link lets desktop Sentra draft designs inside Continuum.
// Sentra may read, build on her own draft branches, preview and validate.
// She can never approve, execute, export, or touch the owner's branches:
// those methods are simply not reachable from this module.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Worker } = require("worker_threads");
const { ensureDir, atomicWrite, nowIso, createId, assert, deepClone } = require("./utils");
const AnimationKernel = require("./animation-kernel");
const RigKernel = require("./rig-kernel");
const SceneTools = require("./scene-tools");
const { GUIDES } = require("./sentra-guides");

const OPERATOR_SCOPE = "sentra.continuum.operator.v1";
const OPERATOR_PATH = "/api/sentra/continuum/operator";
const OPERATOR_ACTOR = "sentra";
const OPERATOR_MODES = Object.freeze(["off", "live_operator"]);
const CLOCK_WINDOW_MS = 60 * 1000;
const MAX_BODY_BYTES = 512 * 1024;
const MAX_OPS = 40;
const MAX_OBJECTS = 80;
const MAX_PATTERN = 24;
const GEOMETRY_TIMEOUT_MS = Number(process.env.SENTRA_CONTINUUM_OPERATOR_GEOMETRY_TIMEOUT_MS || 90000);
const PRIMITIVES = Object.freeze(["plate", "cylinder", "tube", "cone", "sphere", "wedge"]);
const RenderNodes = require("./render-nodes.js");
const FXKernel = require("./fx-kernel.js");
const Fillet = require("./fillet-engine.js");
const Fluids = require("./fx-fluids.js");
const TEXTURE_PRESETS = Object.freeze(["checker", "marble", "wood", "rustyMetal", "bumpyPaint"]);
const PLAN_OPS = Object.freeze(["add", "cut", "hole", "extrude", "boolean", "deform", "material", "group", "move", "resize", "rotate", "remove", "pattern", "mirror", "printer", "check", "camera", "light", "key", "timeline", "skeleton", "constrain", "freeze", "combine", "bind", "shot", "effect", "round"]);
const LIGHT_TYPES = Object.freeze(["point", "spot", "directional"]);
const PROFILE_KINDS = Object.freeze(["rect", "circle", "ellipse", "polygon", "slot", "sketch"]);
const DEFORMS = Object.freeze(["shell", "taper", "twist", "bend", "subdivide", "smooth", "inflate"]);
const MAX_TRIANGLES = 400000;
// Plane → [normal, u axis, flip v] so profile [x, y] maps to readable world axes:
// xz (top-down, extrude up +Y): x → +X, y → +Z; xy (front, extrude +Z): x → +X, y → +Y;
// yz (side, extrude +X): x → +Z, y → +Y.
const PLANES = Object.freeze({ xz: [[0, 1, 0], [1, 0, 0], true], xy: [[0, 0, 1], [1, 0, 0], false], yz: [[1, 0, 0], [0, 0, 1], true] });

let engines = null;
function geometryEngines() {
  if (!engines) {
    const CSG = require("./csg-engine");
    const SketchKernel = require("./sketch-kernel");
    const SketchOps = require("./sketch-ops");
    const Studio3D = require("./studio3d-tools");
    engines = { CSG, SketchKernel, SketchOps, Studio3D };
  }
  return engines;
}

function hexColor(value, label) {
  const text = String(value || "");
  if (!/^#[0-9a-fA-F]{6}$/.test(text)) throw operatorError(`${label} must be a #rrggbb color.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  return [1, 3, 5].map(i => parseInt(text.slice(i, i + 2), 16) / 255).concat(1);
}

// Sketch entities for an extrude profile, in profile coordinates (mm).
function profileEntities(profile) {
  const { SketchKernel: K, SketchOps } = geometryEngines();
  const kind = String(profile?.kind || "");
  if (!PROFILE_KINDS.includes(kind)) throw operatorError(`profile.kind must be one of ${PROFILE_KINDS.join(", ")}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  const pos = (v, label, max = 2000) => { const n = num(v, label); if (!(n > 0) || n > max) throw operatorError(`${label} must be between 0 and ${max} mm.`, "CONTINUUM_OPERATOR_PLAN_INVALID"); return n; };
  if (kind === "rect") {
    const w = pos(profile.width, "profile.width") / 2, h = pos(profile.height, "profile.height") / 2;
    const pts = [[-w, -h], [w, -h], [w, h], [-w, h]];
    return pts.map((p, i) => K.normalizeEntity({ type: "line", p1: p, p2: pts[(i + 1) % 4] }));
  }
  if (kind === "circle") return [K.normalizeEntity({ type: "circle", c: [0, 0], r: pos(profile.diameter, "profile.diameter") / 2 })];
  if (kind === "ellipse") return [K.normalizeEntity({ type: "ellipse", c: [0, 0], rx: pos(profile.width, "profile.width") / 2, ry: pos(profile.height, "profile.height") / 2 })];
  if (kind === "polygon") {
    const sides = Math.round(num(profile.sides, "profile.sides"));
    if (sides < 3 || sides > 64) throw operatorError("profile.sides must be 3–64.", "CONTINUUM_OPERATOR_PLAN_INVALID");
    const mode = profile.fit === "across_flats" ? "circumscribed" : "inscribed";
    return SketchOps.polygon({ center: [0, 0], radius: pos(profile.diameter, "profile.diameter") / 2, sides, mode, rotationDegrees: num(profile.rotate ?? 90, "profile.rotate") }).entities;
  }
  if (kind === "slot") {
    const length = pos(profile.length, "profile.length"), width = pos(profile.width, "profile.width");
    if (width >= length) throw operatorError("A slot's width must be smaller than its overall length.", "CONTINUUM_OPERATOR_PLAN_INVALID");
    const half = (length - width) / 2;
    return SketchOps.slot({ p1: [-half, 0], p2: [half, 0], width }).entities;
  }
  // Freeform sketch: closed outline of points and optional arcs as [x, y] or {arc: [mid, end]}.
  const points = profile.points;
  if (!Array.isArray(points) || points.length < 3 || points.length > 200) throw operatorError("profile.points must list 3–200 [x, y] points.", "CONTINUUM_OPERATOR_PLAN_INVALID");
  const xy = points.map((p, i) => { if (!Array.isArray(p) || p.length !== 2) throw operatorError(`profile.points[${i}] must be [x, y].`, "CONTINUUM_OPERATOR_PLAN_INVALID"); return [num(p[0], `profile.points[${i}][0]`), num(p[1], `profile.points[${i}][1]`)]; });
  return xy.map((p, i) => K.normalizeEntity({ type: "line", p1: p, p2: xy[(i + 1) % xy.length] }));
}

// Overlap (mm) used when an added extrusion starts on an existing solid. A flush
// face shared by a rescaled mesh and its base is not bit-exactly coplanar, and
// BSP unions then leave open edges; sinking the start slightly into the base
// (as Fusion's Join does) makes the union sealed. Freestanding extrusions keep
// their exact size.
function joinOverlap(depth) { return Math.min(0.2, Math.max(0.02, depth * 0.01)); }

function startsOnSolid(scene, point, normal, overlap) {
  const probe = point.map((v, i) => v - normal[i] * overlap * 0.5);
  return scene.some(item => {
    if (item.visible === false || item.operation === "subtract") return false;
    const half = (item.rotation || []).some(v => Number(v) % 360 !== 0) ? item.dimensions.map(() => Math.hypot(...item.dimensions) / 2) : item.dimensions.map(v => v / 2);
    return [0, 1, 2].every(a => Math.abs(probe[a] - item.position[a]) <= half[a] + 1e-6);
  });
}

function extrudeObject(op, scene = []) {
  const { CSG, SketchKernel: K } = geometryEngines();
  const plane = String(op.plane || "xz");
  if (!PLANES[plane]) throw operatorError("plane must be xz, xy or yz.", "CONTINUUM_OPERATOR_PLAN_INVALID");
  const [normal, uAxis, flipV] = PLANES[plane];
  const depth = num(op.depth, "depth");
  if (!(depth > 0) || depth > 2000) throw operatorError("depth must be between 0 and 2000 mm.", "CONTINUUM_OPERATOR_PLAN_INVALID");
  let entities = profileEntities(op.profile);
  if (flipV) entities = entities.map(e => { const m = JSON.parse(JSON.stringify(e)); const f = p => [p[0], -p[1]]; for (const k of ["p1", "p2", "pm", "c", "p"]) if (m[k]) m[k] = f(m[k]); if (m.points) m.points = m.points.map(f); if (m.type === "ellipse") m.angle = -m.angle; return K.normalizeEntity(m); });
  const at = vec3(op.at, "at", [0, 0, 0]);
  const overlap = op.operation !== "cut" && startsOnSolid(scene, at, normal, joinOverlap(depth)) ? joinOverlap(depth) : 0;
  const start = at.map((v, i) => v - normal[i] * overlap);
  let geometry;
  try {
    geometry = CSG.entitySketchGeometry(null, { sketch: { entities }, operation: "new_body", depth: depth + overlap, normal, uAxis, center: start });
  } catch (error) {
    throw operatorError(`The profile could not be extruded: ${error.message}`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  }
  return { geometry, plane };
}

function meshObject(id, name, geometry, extra = {}) {
  return Object.assign(sceneObject({ id, name, primitive: "mesh", position: geometry.position, rotation: geometry.rotation || [0, 0, 0], dimensions: geometry.dimensions, operation: extra.operation || "add", feature: extra.feature || null }), { mesh: geometry.mesh, mesh_hash: geometry.mesh_hash || "" });
}

const READ_OPERATIONS = Object.freeze(["capabilities", "list_projects", "read_project", "list_drafts"]);
const DRAFT_OPERATIONS = Object.freeze(["create_draft", "apply_plan", "validate", "abandon_draft"]);
const ALLOWED_OPERATIONS = Object.freeze([...READ_OPERATIONS, ...DRAFT_OPERATIONS]);

function operatorError(message, code, details) {
  const error = new Error(message);
  error.code = code;
  if (details) error.details = details;
  return error;
}

function bodyHash(raw) {
  return crypto.createHash("sha256").update(raw || "").digest("hex");
}

function signingString(method, pathname, timestamp, nonce, raw) {
  return [OPERATOR_SCOPE, String(method).toUpperCase(), pathname, String(timestamp), String(nonce), bodyHash(raw)].join("\n");
}

function sign(key, method, pathname, timestamp, nonce, raw) {
  return crypto.createHmac("sha256", key).update(signingString(method, pathname, timestamp, nonce, raw)).digest("base64url");
}

function num(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw operatorError(`${label} must be a number.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  return n;
}

function vec3(value, label, fallback) {
  if (value == null && fallback) return fallback.slice();
  if (!Array.isArray(value) || value.length !== 3) throw operatorError(`${label} must be [x, y, z].`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  return value.map((v, i) => num(v, `${label}[${i}]`));
}

function positiveSize(value, label) {
  const size = vec3(value, label);
  size.forEach((v, i) => {
    if (!(v > 0) || v > 2000) throw operatorError(`${label}[${i}] must be between 0 and 2000 mm.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  });
  return size;
}

function safeId(value, fallbackPrefix) {
  const text = String(value || "").trim();
  if (!text) return createId(fallbackPrefix);
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(text)) throw operatorError(`Object id "${text}" may only use letters, digits, dot, dash and underscore.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  return text;
}

function sceneBounds(scene) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const item of scene) {
    if (item.visible === false || item.operation === "subtract" || item.primitive === "rig") continue;
    const rotated = (item.rotation || []).some(v => Number(v) % 360 !== 0);
    const reach = rotated
      ? [1, 1, 1].map(() => Math.hypot(...item.dimensions) / 2)
      : item.dimensions.map(v => v / 2);
    for (let a = 0; a < 3; a += 1) {
      min[a] = Math.min(min[a], item.position[a] - reach[a]);
      max[a] = Math.max(max[a], item.position[a] + reach[a]);
    }
  }
  if (!Number.isFinite(min[0])) return null;
  return { min, max };
}

function sceneObject(input) {
  return {
    id: input.id,
    name: String(input.name || input.id),
    primitive: input.primitive,
    position: input.position,
    rotation: input.rotation || [0, 0, 0],
    dimensions: input.dimensions,
    color: input.color || (input.operation === "subtract" ? "#b04a3a" : "#8fa3b8"),
    visible: true,
    locked: false,
    operation: input.operation || "add",
    group_id: null,
    created_from: "sentra-operator",
    mesh_hash: "",
    mesh: null,
    feature: input.feature || null,
    modifiers: [],
    material: null,
    source_ids: [],
    ...(input.edge ? { edge: input.edge } : {})
  };
}

// Applies an operation plan to a copy of the scene. Pure: no kernel access.
function applyPlan(baseScene, plan) {
  assert(plan && typeof plan === "object", "An operation plan is required.", "CONTINUUM_OPERATOR_PLAN_REQUIRED");
  const units = String(plan.units || "mm");
  if (units !== "mm") throw operatorError("Plans must use millimetres (units: \"mm\").", "CONTINUUM_OPERATOR_PLAN_INVALID");
  const ops = plan.ops;
  if (!Array.isArray(ops) || !ops.length) throw operatorError("The plan has no ops.", "CONTINUUM_OPERATOR_PLAN_INVALID");
  if (ops.length > MAX_OPS) throw operatorError(`Plans are limited to ${MAX_OPS} ops.`, "CONTINUUM_OPERATOR_PLAN_INVALID");

  const scene = deepClone(baseScene || []);
  const byId = id => {
    const found = scene.find(item => item.id === id);
    if (!found) throw operatorError(`No object with id "${id}" in the scene.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
    return found;
  };
  const addObject = object => {
    if (scene.some(item => item.id === object.id)) throw operatorError(`Object id "${object.id}" already exists.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
    scene.push(object);
    if (scene.length > MAX_OBJECTS) throw operatorError(`Scenes are limited to ${MAX_OBJECTS} objects.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  };
  let printer = null;
  const log = [];

  ops.forEach((op, index) => {
    const where = `op ${index + 1} (${op && op.op})`;
    try {
      if (!op || typeof op !== "object") throw operatorError("Each op must be an object.", "CONTINUUM_OPERATOR_PLAN_INVALID");
      switch (op.op) {
        case "add":
        case "cut": {
          const primitive = String(op.primitive || "");
          if (!PRIMITIVES.includes(primitive)) throw operatorError(`Primitive must be one of ${PRIMITIVES.join(", ")}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
          // Rounded or chamfered edges on the primitive itself (exact, stays editable).
          let edge = null;
          if (op.round != null || op.chamfer != null) {
            const { CSG } = geometryEngines();
            if (op.round != null && op.chamfer != null) throw operatorError("Use round or chamfer, not both.", "CONTINUUM_OPERATOR_PLAN_INVALID");
            if (!CSG.EDGED_PRIMITIVES.includes(primitive)) throw operatorError(`round and chamfer on add work for ${CSG.EDGED_PRIMITIVES.filter(p => PRIMITIVES.includes(p)).join(", ")}. Use the round op for other shapes.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
            const size = num(op.round ?? op.chamfer, op.round != null ? "round" : "chamfer");
            if (!(size > 0) || size > 500) throw operatorError("round / chamfer must be between 0 and 500 mm.", "CONTINUUM_OPERATOR_PLAN_INVALID");
            edge = { kind: op.chamfer != null ? "chamfer" : "round", size: Math.min(size, CSG.maxEdgeSize(primitive, positiveSize(op.size, "size"))), segments: 8 };
          }
          addObject(sceneObject({
            edge,
            id: safeId(op.id, "obj"),
            name: op.name,
            primitive,
            position: vec3(op.at, "at", [0, 0, 0]),
            rotation: vec3(op.rotate, "rotate", [0, 0, 0]),
            dimensions: positiveSize(op.size, "size"),
            operation: op.op === "cut" ? "subtract" : "add"
          }));
          break;
        }
        case "hole": {
          const sizes = require("./csg-engine").SCREW_SIZES;
          const screw = op.screw == null ? null : sizes[String(op.screw).toLowerCase().replace(".", "_")];
          if (op.screw != null && !screw) throw operatorError(`Unknown screw "${op.screw}". Use one of: ${Object.keys(sizes).join(", ")}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
          const diameter = screw && op.diameter == null ? screw[0] : num(op.diameter, "diameter");
          if (!(diameter > 0) || diameter > 1000) throw operatorError("diameter must be between 0 and 1000 mm.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const axis = ["x", "y", "z"].includes(op.axis) ? op.axis : "y";
          const at = vec3(op.at, "at");
          let depth;
          if (op.depth == null || op.depth === "through") {
            const bounds = sceneBounds(scene);
            if (!bounds) throw operatorError("A through hole needs a solid to go through.", "CONTINUUM_OPERATOR_PLAN_INVALID");
            const a = { x: 0, y: 1, z: 2 }[axis];
            const center = (bounds.min[a] + bounds.max[a]) / 2;
            depth = (bounds.max[a] - bounds.min[a]) * 1.2 + 2;
            at[a] = center;
          } else {
            depth = num(op.depth, "depth");
            if (!(depth > 0)) throw operatorError("depth must be positive.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          }
          const holeId = safeId(op.id, "hole");
          const rotation = axis === "x" ? [0, 0, 90] : axis === "z" ? [90, 0, 0] : [0, 0, 0];
          addObject(sceneObject({
            id: holeId,
            name: op.name || `Hole ${diameter} mm`,
            primitive: "cylinder",
            position: at,
            rotation,
            dimensions: [diameter, depth, diameter],
            operation: "subtract",
            feature: { kind: "hole", diameter_mm: diameter, axis, through: op.depth == null || op.depth === "through" }
          }));
          if (op.head != null) {
            // The screw head gets its own cutter: a cone for a flat head, a wider
            // flat-bottomed pocket for a cap head.
            const head = typeof op.head === "string" ? { type: op.head } : op.head;
            if (!["countersink", "counterbore"].includes(head.type)) throw operatorError('head must be "countersink" or "counterbore".', "CONTINUUM_OPERATOR_PLAN_INVALID");
            const sink = head.type === "countersink", wide = head.diameter == null ? (screw ? screw[sink ? 1 : 2] : diameter * 2) : num(head.diameter, "head.diameter");
            if (!(wide > diameter) || wide > 1000) throw operatorError("The screw head must be wider than the hole.", "CONTINUUM_OPERATOR_PLAN_INVALID");
            const pocket = head.depth == null ? (screw ? screw[3] : diameter) : num(head.depth, "head.depth");
            if (!(pocket > 0)) throw operatorError("head.depth must be positive.", "CONTINUUM_OPERATOR_PLAN_INVALID");
            const k = { x: 0, y: 1, z: 2 }[axis], low = op.from === "low", sign = low ? -1 : 1, lift = 0.02;
            let surface;
            if (op.surface != null) surface = num(op.surface, "surface");
            else {
              const part = op.target == null ? scene : scene.filter(item => item.id === String(op.target));
              const box = part.length ? sceneBounds(part) : null;
              if (!box) throw operatorError("The screw head needs a part to sit in. Give target or surface.", "CONTINUUM_OPERATOR_PLAN_INVALID");
              surface = low ? box.min[k] : box.max[k];
            }
            const height = (sink ? wide / 2 : pocket) + lift, position = at.slice(); position[k] = surface + sign * (lift - height / 2);
            const turn = !sink ? rotation : axis === "y" ? (low ? [0, 0, 0] : [180, 0, 0]) : axis === "x" ? [0, 0, low ? -90 : 90] : [low ? 90 : -90, 0, 0];
            const across = wide + (sink ? 2 * lift : 0);
            addObject(sceneObject({ id: safeId(`${holeId}-head`, "head"), name: `${sink ? "Countersink" : "Cap head pocket"} ${wide} mm`, primitive: sink ? "cone" : "cylinder", position, rotation: turn, dimensions: [across, height, across], operation: "subtract", feature: { kind: "hole_head", type: head.type, hole_id: holeId } }));
          }
          break;
        }
        case "extrude": {
          const { geometry, plane } = extrudeObject(op, scene);
          const cut = op.operation === "cut";
          addObject(meshObject(safeId(op.id, "extrude"), op.name || `${String(op.profile?.kind)} extrusion`, geometry, { operation: cut ? "subtract" : "add", feature: { kind: "extrude", profile: op.profile.kind, plane, depth_mm: num(op.depth, "depth") } }));
          break;
        }
        case "boolean": {
          const { CSG } = geometryEngines();
          const mode = { union: "union", subtract: "subtract", intersect: "intersect" }[op.mode];
          if (!mode) throw operatorError("mode must be union, subtract or intersect.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const targets = Array.isArray(op.targets) ? op.targets.map(String) : [];
          if (targets.length < 2 || targets.length > 8) throw operatorError("targets must list 2–8 object ids (the first is kept, the rest act on it).", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const objects = targets.map(byId).map(o => Object.assign({}, o, { operation: "add" }));
          const geometry = CSG.combineObjects(objects, mode);
          if (geometry.triangle_count > MAX_TRIANGLES) throw operatorError("The boolean result is too detailed for an operator draft.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          for (const id of targets) scene.splice(scene.indexOf(byId(id)), 1);
          addObject(meshObject(safeId(op.id || `${targets[0]}-${mode}`, "boolean"), op.name || `${targets[0]} ${mode}`, geometry, { feature: { kind: "boolean", mode, sources: targets } }));
          break;
        }
        case "deform": {
          const { CSG, Studio3D } = geometryEngines();
          const kind = String(op.kind || "");
          if (!DEFORMS.includes(kind)) throw operatorError(`kind must be one of ${DEFORMS.join(", ")}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
          const target = byId(op.target);
          if (target.operation === "subtract") throw operatorError("Deform a solid, not a cut.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const axis = ["x", "y", "z"].includes(op.axis) ? op.axis : "y";
          const params = { axis };
          if (kind === "shell") params.thickness = num(op.thickness ?? 2, "thickness");
          if (kind === "taper") params.amount = Math.max(-0.95, Math.min(0.95, num(op.amount ?? 0.3, "amount")));
          if (kind === "twist" || kind === "bend") params.degrees = Math.max(-720, Math.min(720, num(op.degrees ?? 30, "degrees")));
          if (kind === "subdivide") params.levels = Math.max(1, Math.min(3, Math.round(num(op.levels ?? 1, "levels"))));
          if (kind === "smooth") { params.strength = Math.max(0, Math.min(1, num(op.strength ?? 0.5, "strength"))); params.iterations = Math.max(1, Math.min(10, Math.round(num(op.iterations ?? 2, "iterations")))); }
          if (kind === "inflate") params.amount = Math.max(-0.5, Math.min(0.5, num(op.amount ?? 0.05, "amount")));
          const next = Studio3D.modifyObject(target, kind, params, CSG);
          if ((next.mesh?.indices?.length || 0) / 3 > MAX_TRIANGLES) throw operatorError("That deform makes the part too detailed for an operator draft.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          Object.assign(target, next, { id: target.id, name: target.name, operation: target.operation, created_from: "sentra-operator" });
          break;
        }
        case "material": {
          const target = byId(op.target);
          if (op.color != null) target.color = hexColor(op.color, "color");
          const clamp01 = (v, label) => Math.max(0, Math.min(1, num(v, label)));
          target.material = Object.assign({ model: "continuum-standard", metalness: 0, roughness: 0.45, emission: 0 }, target.material || {});
          if (op.metalness != null) target.material.metalness = clamp01(op.metalness, "metalness");
          if (op.roughness != null) target.material.roughness = clamp01(op.roughness, "roughness");
          // Procedural surface from the shader-graph presets ("none" removes it).
          if (op.texture != null) {
            const name = String(op.texture);
            if (name === "none") delete target.material.graph;
            else {
              if (!TEXTURE_PRESETS.includes(name)) throw operatorError(`texture must be one of ${TEXTURE_PRESETS.join(", ")}, or none.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
              target.material.graph = RenderNodes.PRESETS[name]();
            }
          }
          break;
        }
        case "group": {
          const targets = Array.isArray(op.targets) ? op.targets.map(String) : [];
          if (targets.length < 2) throw operatorError("group needs at least two targets.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const groupId = safeId(op.id, "group");
          for (const id of targets) byId(id).group_id = groupId;
          break;
        }
        case "move": {
          const target = byId(op.target);
          if (op.to != null) target.position = vec3(op.to, "to");
          else target.position = target.position.map((v, i) => v + vec3(op.by, "by")[i]);
          break;
        }
        case "resize":
          byId(op.target).dimensions = positiveSize(op.size, "size");
          break;
        case "rotate":
          byId(op.target).rotation = vec3(op.rotate, "rotate");
          break;
        case "remove": {
          const target = byId(op.target);
          scene.splice(scene.indexOf(target), 1);
          break;
        }
        case "pattern": {
          const source = byId(op.target);
          const count = Math.floor(num(op.count, "count"));
          if (count < 2 || count > MAX_PATTERN) throw operatorError(`count must be 2–${MAX_PATTERN}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
          const kind = op.kind === "circular" ? "circular" : "linear";
          for (let i = 1; i < count; i += 1) {
            const copy = deepClone(source);
            copy.id = `${source.id}-p${i}`;
            copy.name = `${source.name} ${i + 1}`;
            copy.created_from = "sentra-operator";
            if (kind === "linear") {
              const step = vec3(op.step, "step");
              copy.position = source.position.map((v, a) => v + step[a] * i);
            } else {
              const center = vec3(op.center, "center", [0, source.position[1], 0]);
              const angle = (2 * Math.PI * i) / count;
              const dx = source.position[0] - center[0], dz = source.position[2] - center[2];
              copy.position = [
                center[0] + dx * Math.cos(angle) - dz * Math.sin(angle),
                source.position[1],
                center[2] + dx * Math.sin(angle) + dz * Math.cos(angle)
              ];
              copy.rotation = [copy.rotation[0], copy.rotation[1] - (angle * 180) / Math.PI, copy.rotation[2]];
            }
            addObject(copy);
          }
          break;
        }
        case "mirror": {
          const source = byId(op.target);
          const axis = { x: 0, y: 1, z: 2 }[op.axis];
          if (axis == null) throw operatorError("axis must be x, y or z.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const copy = deepClone(source);
          copy.id = safeId(op.id || `${source.id}-m`, "mirror");
          copy.name = `${source.name} (mirrored)`;
          copy.created_from = "sentra-operator";
          copy.position[axis] = -copy.position[axis];
          addObject(copy);
          break;
        }
        case "camera":
        case "light": {
          // Scene rigs: cameras for Look Through/renders, lights for Scene Lights shading.
          const position = vec3(op.at, "at", op.op === "camera" ? [160, 120, 160] : [80, 140, 60]);
          const target = vec3(op.target_point, "target_point", [0, 0, 0]);
          if (Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]) < 1e-6) throw operatorError("at and target_point must differ.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const object = sceneObject({ id: safeId(op.id, op.op), name: op.name || (op.op === "camera" ? "Camera" : "Light"), primitive: "rig", position, dimensions: [8, 8, 8] });
          if (op.op === "camera") {
            const fov = op.fov == null ? 45 : num(op.fov, "fov");
            if (!(fov >= 5 && fov <= 150)) throw operatorError("fov must be 5–150 degrees.", "CONTINUUM_OPERATOR_PLAN_INVALID");
            object.rig = { kind: "camera", target, fov };
            // Depth of field for renders (Render window): f-stop 0 = everything sharp.
            if (op.f_stop != null) {
              const fStop = num(op.f_stop, "f_stop");
              if (!(fStop >= 0 && fStop <= 64)) throw operatorError("f_stop must be 0–64 (0 turns depth of field off).", "CONTINUUM_OPERATOR_PLAN_INVALID");
              object.rig.fStop = fStop;
            }
            if (op.focus_distance != null) {
              const focus = num(op.focus_distance, "focus_distance");
              if (!(focus >= 0)) throw operatorError("focus_distance must be 0 or more millimetres (0 focuses on target_point).", "CONTINUUM_OPERATOR_PLAN_INVALID");
              object.rig.focusDistance = focus;
            }
          } else {
            const type = op.type == null ? "point" : String(op.type);
            if (!LIGHT_TYPES.includes(type)) throw operatorError(`type must be one of ${LIGHT_TYPES.join(", ")}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
            const intensity = op.intensity == null ? 1 : num(op.intensity, "intensity");
            if (!(intensity >= 0 && intensity <= 10)) throw operatorError("intensity must be 0–10.", "CONTINUUM_OPERATOR_PLAN_INVALID");
            const rgba = hexColor(op.color == null ? "#ffffff" : op.color, "color");
            const rgb = rgba.slice(0, 3);
            const cone = op.cone == null ? 40 : num(op.cone, "cone");
            if (!(cone >= 1 && cone <= 170)) throw operatorError("cone must be 1–170 degrees.", "CONTINUUM_OPERATOR_PLAN_INVALID");
            object.rig = { kind: "light", type, target, intensity, color: rgb, cone };
            // Light size for soft shadows in renders (mm; 0 = hard shadows).
            if (op.radius != null) {
              const radius = num(op.radius, "radius");
              if (!(radius >= 0 && radius <= 500)) throw operatorError("radius must be 0–500 mm.", "CONTINUUM_OPERATOR_PLAN_INVALID");
              object.rig.radius = radius;
            }
            object.color = rgba;
          }
          addObject(object);
          break;
        }
        case "key": {
          // Keyframe the target at a frame: given values are keyed, the rest
          // of its channels keep their current value (Maya Set Key).
          const target = byId(op.target);
          const frame = num(op.frame, "frame");
          if (!(frame >= -100000 && frame <= 100000)) throw operatorError("frame is out of range.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const tangent = op.tangent == null ? "auto" : String(op.tangent);
          if (!AnimationKernel.TANGENTS.includes(tangent)) throw operatorError(`tangent must be one of ${AnimationKernel.TANGENTS.join(", ")}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
          const settings = AnimationKernel.settingsOf(scene);
          const posed = AnimationKernel.evaluateObject(target, frame, settings);
          const values = {};
          for (const ch of AnimationKernel.channelsFor(target)) values[ch] = AnimationKernel.getValue(posed, ch);
          if (op.at != null) vec3(op.at, "at").forEach((v, i) => { values[["tx", "ty", "tz"][i]] = v; });
          if (op.rotate != null) vec3(op.rotate, "rotate").forEach((v, i) => { values[["rx", "ry", "rz"][i]] = v; });
          if (op.size != null) positiveSize(op.size, "size").forEach((v, i) => { values[["sx", "sy", "sz"][i]] = v; });
          if (op.fov != null) values.fov = num(op.fov, "fov");
          if (op.intensity != null) values.intensity = num(op.intensity, "intensity");
          AnimationKernel.setKeys(target, frame, { values, tangent });
          break;
        }
        case "skeleton": {
          // A humanoid joint hierarchy (with leg and arm IK) fitted to `fit`
          // (an object id) or to the whole solid scene.
          if ((op.kind || "humanoid") !== "humanoid") throw operatorError('skeleton kind must be "humanoid".', "CONTINUUM_OPERATOR_PLAN_INVALID");
          const fit = op.fit ? [byId(op.fit)] : scene.filter(o => o.primitive !== "rig" && o.visible !== false);
          const bounds = op.fit || fit.length ? sceneBounds(fit) : null;
          const prefix = safeId(op.id || "rig", "rig");
          const joints = RigKernel.humanoidSkeleton(bounds || { min: [-35, 0, -10], max: [35, 170, 10] }, name => `${prefix}-${name}`);
          for (const j of joints) addObject(Object.assign(j, { created_from: "sentra-operator" }));
          const get = name => joints.find(j => j.name === name);
          for (const side of ["Left", "Right"]) for (const [a, b, c, dir] of [[`${side}UpLeg`, `${side}Leg`, `${side}Foot`, 1], [`${side}Arm`, `${side}ForeArm`, `${side}Hand`, -1]]) {
            const st = get(a), mid = get(b), en = get(c), L = Math.hypot(...mid.position.map((v, i) => v - st.position[i]));
            addObject(Object.assign(sceneObject({ id: `${prefix}-${b}-ik`, name: `${b}_IK`, primitive: "rig", position: en.position.slice(), dimensions: [8, 8, 8] }), { rig: { kind: "ik", start: st.id, end: en.id, pole: [mid.position[0], mid.position[1], mid.position[2] + dir * L * 1.5] } }));
          }
          break;
        }
        case "round": {
          // Round Edges / Chamfer Edges on any solid (Solid › Round edges…).
          const { CSG } = geometryEngines();
          const target = byId(op.target);
          if (target.primitive === "rig") throw operatorError("Cameras, lights and joints have no edges.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          if (target.operation === "subtract") throw operatorError("Round a solid, not a cut.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const size = num(op.radius ?? op.size, "radius");
          if (!(size >= 0) || size > 200) throw operatorError("radius must be between 0 and 200 mm (0 removes exact rounding).", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const edges = op.edges == null ? "outer" : String(op.edges);
          if (!["outer", "inner", "both"].includes(edges)) throw operatorError("edges must be outer, inner or both.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const kind = op.kind === "chamfer" ? "chamfer" : "round";
          let result;
          try { result = SceneTools.roundObject(target, { kind, size, edges, quality: op.quality === "fine" ? "fine" : op.quality === "draft" ? "draft" : "standard", maxCells: 3e6 }, CSG, Fillet); }
          catch (error) { throw operatorError(error.message, "CONTINUUM_OPERATOR_PLAN_INVALID"); }
          if ((result.object.mesh?.indices?.length || 0) / 3 > MAX_TRIANGLES) throw operatorError("That rounding makes the part too detailed for an operator draft. Use a larger radius or quality draft.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const next = result.object;
          next.id = target.id; next.name = target.name; next.operation = target.operation; next.created_from = target.created_from || "sentra-operator";
          scene[scene.indexOf(target)] = next;
          break;
        }
        case "freeze": {
          // Bake rotation into an editable mesh (Arrange › Freeze transforms).
          const target = byId(op.target);
          if (target.primitive === "rig") throw operatorError("Cameras, lights and joints cannot be frozen.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const frozen = SceneTools.freezeTransforms(target, geometryEngines().CSG);
          frozen.id = target.id; frozen.created_from = target.created_from || "sentra-operator";
          scene[scene.indexOf(target)] = frozen;
          break;
        }
        case "combine": {
          // One mesh holding every target's shells, no boolean (Mesh › Join meshes without cutting).
          const targets = (Array.isArray(op.targets) ? op.targets : []).map(id => byId(String(id)));
          if (targets.length < 2) throw operatorError("combine needs at least two targets.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const combined = SceneTools.combineMeshes(targets, geometryEngines().CSG, safeId(op.id, "combined"));
          combined.name = op.name ? String(op.name) : combined.name; combined.created_from = "sentra-operator";
          for (const t of targets) scene.splice(scene.indexOf(t), 1);
          addObject(combined);
          break;
        }
        case "bind": {
          // Skin a mesh to a skeleton with automatic weights (Rigging › Skin › Bind skin).
          const target = byId(op.target);
          if (target.primitive === "rig") throw operatorError("Only solid objects can be bound.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const root = byId(op.skeleton);
          if (root.rig?.kind !== "joint") throw operatorError("skeleton must be a joint id (any joint of the skeleton).", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const joints = scene.filter(o => o.rig?.kind === "joint");
          const byJ = new Map(joints.map(j => [j.id, j]));
          let top = root, guard = 0; while (byJ.get(top.rig.parent) && guard++ < 256) top = byJ.get(top.rig.parent);
          const members = new Set([top.id]); let grew = true; while (grew) { grew = false; for (const j of joints) if (!members.has(j.id) && members.has(j.rig.parent)) { members.add(j.id); grew = true; } }
          const maxInfluences = op.max_influences == null ? 4 : Math.round(num(op.max_influences, "max_influences"));
          if (!(maxInfluences >= 1 && maxInfluences <= 8)) throw operatorError("max_influences must be 1–8.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const mesh = target.primitive === "mesh" && target.mesh && !(target.rotation || []).some(Number) ? target : Object.assign(SceneTools.freezeTransforms(target, geometryEngines().CSG), { id: target.id });
          mesh.skin = RigKernel.bindSkin(mesh, scene, Array.from(members), { maxInfluences });
          scene[scene.indexOf(target)] = mesh;
          break;
        }
        case "constrain": {
          const type = String(op.type || "");
          if (!["parent", "point", "orient", "aim", "scale"].includes(type)) throw operatorError("type must be parent, point, orient, aim or scale.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const driven = byId(op.target);
          const targets = (Array.isArray(op.targets) ? op.targets : []).map(id => byId(String(id)));
          if (!targets.length) throw operatorError("constrain needs targets.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          if (targets.includes(driven)) throw operatorError("An object cannot constrain itself.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const c = { type, targets: targets.map(t => ({ id: t.id, weight: 1 })), offset: op.maintain_offset === false ? {} : RigKernel.constraintOffset(type, driven, targets) };
          driven.constraints = (driven.constraints || []).filter(x => x.type !== type).concat([c]);
          break;
        }
        case "timeline": {
          const settings = AnimationKernel.settingsOf(scene);
          const start = op.start == null ? settings.start : Math.round(num(op.start, "start"));
          const end = op.end == null ? settings.end : Math.round(num(op.end, "end"));
          const fps = op.fps == null ? settings.fps : num(op.fps, "fps");
          if (!(end > start)) throw operatorError("timeline end must come after start.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          if (![12, 24, 25, 30, 48, 50, 60].includes(fps)) throw operatorError("fps must be 12, 24, 25, 30, 48, 50 or 60.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          Object.assign(settings, { start, end, fps, min: Math.min(settings.min, start), max: Math.max(settings.max, end) });
          const index = scene.findIndex(AnimationKernel.isSettings);
          if (index >= 0) scene[index] = AnimationKernel.settingsObject(settings); else scene.push(AnimationKernel.settingsObject(settings));
          break;
        }
        case "effect": {
          // Effects (FX menu): rigid bodies, colliders, cloth, particles, fields, ropes, hair.
          const kind = String(op.kind || "");
          const KINDS = ["rigid", "passive", "collider", "cloth", "particles", "field", "rope", "hair", "liquid", "smoke", "fire"];
          if (!KINDS.includes(kind)) throw operatorError(`effect kind must be one of ${KINDS.join(", ")}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
          const settings = op.settings && typeof op.settings === "object" ? op.settings : {};
          const unit = (v, name, lo, hi) => { const n = num(v, name); if (!(n >= lo && n <= hi)) throw operatorError(`${name} must be ${lo}–${hi}.`, "CONTINUUM_OPERATOR_PLAN_INVALID"); return n; };
          for (const key of ["bounce", "friction", "stretch", "bend", "stiffness", "damping"]) if (settings[key] != null) unit(settings[key], key, 0, key === "friction" ? 2 : 1);
          if (settings.mass != null) unit(settings.mass, "mass", 1e-4, 1e6);
          if (["rigid", "passive", "collider", "cloth"].includes(kind)) {
            const target = byId(op.target);
            if (target.primitive === "rig") throw operatorError("effects go on solid objects, not cameras, lights or joints.", "CONTINUUM_OPERATOR_PLAN_INVALID");
            target.fx = Object.assign({}, target.fx);
            if (kind === "collider") target.fx.collider = FXKernel.merge(FXKernel.DEFAULTS.collider, settings);
            else if (kind === "cloth") {
              const d = target.dimensions.map(v => Math.abs(Number(v) || 1)), longest = Math.max(d[0], d[2]);
              const res = Math.round(unit(settings.resolution ?? 30, "resolution", 4, 80));
              const rx = Math.max(4, Math.round(res * d[0] / longest)), rz = Math.max(4, Math.round(res * d[2] / longest));
              const pin = settings.pin ?? "none";
              if (!["none", "top", "corners", "left", "right", "back"].includes(pin)) throw operatorError("cloth pin must be none, top, corners, left, right or back.", "CONTINUUM_OPERATOR_PLAN_INVALID");
              target.primitive = "mesh"; target.mesh = FXKernel.gridMesh(rx, rz); target.mesh_hash = `fx-grid:${rx}x${rz}`;
              target.dimensions = [d[0], Math.max(1, d[1]), d[2]];
              target.fx.cloth = FXKernel.merge(FXKernel.DEFAULTS.cloth, Object.assign({}, settings, { pin, resolution: undefined }));
              delete target.fx.rigid; delete target.fx.collider;
            } else target.fx.rigid = FXKernel.merge(FXKernel.DEFAULTS.rigid, Object.assign({}, settings, { type: kind === "passive" ? "passive" : "active" }));
            break;
          }
          if (kind === "liquid" || kind === "smoke" || kind === "fire") {
            // Liquids (block, ball, pour, or filling an object) and smoke / fire in a box.
            const D = Fluids.DEFAULTS[kind === "liquid" ? "liquid" : "smoke"];
            const rig = Fluids.merge(D, settings);
            const object = sceneObject({ id: safeId(op.id, kind), name: op.name || (kind === "liquid" ? "Liquid" : kind === "fire" ? "Fire" : "Smoke"), primitive: "rig", position: vec3(op.at, "at", kind === "liquid" ? [0, 80, 0] : [0, 150, 0]), dimensions: [10, 10, 10] });
            if (kind === "liquid") {
              if (!["box", "sphere", "object", "nozzle"].includes(rig.source)) throw operatorError("liquid source must be box, sphere, object or nozzle.", "CONTINUUM_OPERATOR_PLAN_INVALID");
              if (op.target) { const t = byId(op.target); rig.source = "object"; rig.object = t.id; if (op.at == null) object.position = t.position.slice(); }
              else if (rig.source === "object") throw operatorError("liquid source object needs a target to fill.", "CONTINUUM_OPERATOR_PLAN_INVALID");
              rig.size = positiveSize(Array.isArray(rig.size) ? rig.size : [rig.size, rig.size, rig.size], "size");
              unit(rig.spacing, "spacing", 1, 100); unit(rig.viscosity, "viscosity", 0, 1); unit(rig.tension, "tension", 0, 2); unit(rig.max, "max", 10, 60000);
              if (rig.tank != null) rig.tank = positiveSize(rig.tank, "tank");
              // Keep Sentra's drafts small enough to simulate quickly.
              const count = rig.source === "nozzle" ? 0 : (rig.source === "sphere" ? Math.PI / 6 : 1) * rig.size[0] * rig.size[1] * rig.size[2] / rig.spacing ** 3;
              if (count > 60000) throw operatorError(`That liquid would need about ${Math.round(count)} particles; use a larger spacing or a smaller size (at most 60000).`, "CONTINUUM_OPERATOR_PLAN_INVALID");
              object.color = [0.35, 0.62, 0.95, 1]; object.material = { model: "continuum-standard", metalness: 0, roughness: 0.05, emission: 0 };
              object.rig = Object.assign({ kind: "liquid" }, rig);
            } else {
              if (kind === "fire" && settings.fuel == null) { rig.fuel = 1; rig.temperature = settings.temperature ?? 1.2; rig.density = settings.density ?? 0.4; }
              rig.size = positiveSize(Array.isArray(rig.size) ? rig.size : [rig.size, rig.size, rig.size], "size");
              unit(rig.resolution, "resolution", 8, 96); unit(rig.fuel, "fuel", 0, 10);
              if (op.target) rig.source = byId(op.target).id; else if (rig.source) byId(rig.source);
              object.rig = Object.assign({ kind: "smoke" }, rig);
            }
            addObject(object);
            break;
          }
          if (kind === "particles" || kind === "field") {
            const position = vec3(op.at, "at", kind === "field" ? [0, 80, 0] : [0, 50, 0]);
            const object = sceneObject({ id: safeId(op.id, kind), name: op.name || (kind === "field" ? "Field" : "Particles"), primitive: "rig", position, dimensions: [10, 10, 10] });
            if (kind === "field") {
              const type = settings.type ?? "turbulence";
              if (!FXKernel.FIELD_TYPES.includes(type)) throw operatorError(`field type must be one of ${FXKernel.FIELD_TYPES.join(", ")}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
              object.rig = Object.assign({ kind: "field" }, FXKernel.merge(FXKernel.DEFAULTS.field, settings));
            } else {
              const rig = FXKernel.merge(FXKernel.DEFAULTS.particles, settings);
              if (op.target) { const surface = byId(op.target); rig.emitter = Object.assign({}, rig.emitter, { shape: "surface", surface: surface.id }); object.position = surface.position.slice(); }
              if (rig.emitter.rate != null) unit(rig.emitter.rate, "rate", 0, 100000);
              object.rig = Object.assign({ kind: "particles" }, rig);
            }
            addObject(object);
            break;
          }
          // Ropes and hair carry a display mesh of their rest shape.
          const object = sceneObject({ id: safeId(op.id, kind), name: op.name || (kind === "rope" ? "Rope" : "Hair"), primitive: "mesh", position: [0, 0, 0], dimensions: [1, 1, 1] });
          if (kind === "rope") {
            const from = vec3(op.from, "from", [-100, 200, 0]), to = vec3(op.to, "to", [100, 200, 0]);
            object.fx = { rope: FXKernel.merge(FXKernel.DEFAULTS.rope, Object.assign({}, settings, { points: [from, to] })) };
            for (const key of ["startTo", "endTo"]) if (object.fx.rope[key]) byId(object.fx.rope[key]);
          } else {
            const surface = byId(op.target);
            object.fx = { hair: FXKernel.merge(FXKernel.DEFAULTS.hair, Object.assign({}, settings, { surface: surface.id })) };
            unit(object.fx.hair.count, "count", 1, 20000);
          }
          const { CSG } = geometryEngines();
          const meshOf = o => SceneTools.worldMeshOf(o, CSG);
          const rest = new FXKernel.Simulation(() => scene.concat([object]), { fps: 24, start: 1, meshOf });
          object.mesh = FXKernel.applyState(scene.concat([object]), rest.stateAt(1), 1, { meshOf }).find(o => o.id === object.id).mesh;
          object.mesh_hash = `fx-rest:${object.id}`;
          addObject(object);
          break;
        }
        case "shot": {
          // Camera Sequencer: cut to a camera for a range of scene frames.
          // Shots play in the order they are added (or before another shot with `before`).
          const camera = byId(op.camera);
          if (camera.rig?.kind !== "camera") throw operatorError("shot camera must be a camera.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const settings = AnimationKernel.settingsOf(scene);
          const shots = Array.isArray(settings.shots) ? settings.shots.slice() : [];
          const last = shots[shots.length - 1];
          const start = op.start == null ? (last ? last.end + 1 : settings.start) : Math.round(num(op.start, "start"));
          const end = op.end == null ? start + Math.round(settings.fps * 2) - 1 : Math.round(num(op.end, "end"));
          if (!(end >= start)) throw operatorError("shot end must be on or after start.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          if (end - start > 100000) throw operatorError("shot is too long.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const id = safeId(op.id, "shot");
          if (shots.some(s => s.id === id)) throw operatorError(`A shot "${id}" already exists.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
          const shot = { id, name: String(op.name || `Shot ${shots.length + 1}`).slice(0, 80), cameraId: camera.id, start, end, enabled: true };
          const before = op.before == null ? -1 : shots.findIndex(s => s.id === op.before);
          if (op.before != null && before < 0) throw operatorError(`No shot "${op.before}" to place this one before.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
          if (before >= 0) shots.splice(before, 0, shot); else shots.push(shot);
          Object.assign(settings, { shots, min: Math.min(settings.min, start), max: Math.max(settings.max, end) });
          const index = scene.findIndex(AnimationKernel.isSettings);
          if (index >= 0) scene[index] = AnimationKernel.settingsObject(settings); else scene.push(AnimationKernel.settingsObject(settings));
          break;
        }
        case "printer":
          printer = String(op.profile || "");
          break;
        case "check":
          break;
        default:
          throw operatorError(`Unknown op "${op.op}". Allowed: ${PLAN_OPS.join(", ")}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
      }
      log.push({ index, op: op.op, ok: true });
    } catch (error) {
      error.message = `${where}: ${error.message}`;
      error.details = { ...(error.details || {}), op_index: index };
      throw error;
    }
  });

  if (!scene.some(item => item.visible !== false && item.operation !== "subtract" && item.primitive !== "rig")) {
    throw operatorError("The plan leaves no solid to build.", "CONTINUUM_OPERATOR_PLAN_INVALID");
  }
  return { scene, printer, log };
}

function geometryFacts(scene, timeoutMs = GEOMETRY_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "sentra-operator-geometry-worker.js"), { workerData: { scene } });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(operatorError(`Geometry check took longer than ${Math.round(timeoutMs / 1000)} s and was stopped. Simplify the part or use fewer holes.`, "CONTINUUM_OPERATOR_GEOMETRY_TIMEOUT"));
    }, timeoutMs);
    worker.once("message", message => {
      clearTimeout(timer);
      worker.terminate();
      if (message && message.ok) resolve(message.facts);
      else reject(operatorError(message?.error || "Geometry check failed.", "CONTINUUM_OPERATOR_GEOMETRY_FAILED"));
    });
    worker.once("error", error => {
      clearTimeout(timer);
      reject(operatorError(error.message, "CONTINUUM_OPERATOR_GEOMETRY_FAILED"));
    });
  });
}

function printerFit(facts, profile) {
  if (!profile || !facts) return null;
  const size = facts.size_mm; // [x, y(up), z]
  const bed = profile.build_volume_mm;
  const asModeled = size[0] <= bed.x && size[2] <= bed.y && size[1] <= bed.z;
  const part = size.slice().sort((a, b) => a - b);
  const box = [bed.x, bed.y, bed.z].sort((a, b) => a - b);
  return {
    profile_id: profile.id,
    profile_name: profile.name,
    build_volume_mm: deepClone(bed),
    fits_as_modeled: asModeled,
    fits_in_some_orientation: part.every((v, i) => v <= box[i]),
    profile_verification: profile.verification
  };
}

// Worked examples for every op, returned with capabilities so Sentra's model
// can plan against exact field names.
const OP_REFERENCE = Object.freeze({
  add: { op: "add", id: "base", primitive: "plate", size: [120, 4, 80], at: [0, 2, 0] },
  cut: { op: "cut", id: "pocket", primitive: "plate", size: [40, 3, 20], at: [0, 3, 0] },
  hole: { op: "hole", id: "h1", diameter: 4.5, at: [-45, 0, 20], axis: "y", depth: "through" },
  screw_hole: { op: "hole", id: "s1", screw: "m5", head: "countersink", at: [45, 0, 20], axis: "y", target: "base", from: "high" },
  extrude: { op: "extrude", id: "hexboss", profile: { kind: "polygon", sides: 6, diameter: 18, fit: "across_corners" }, plane: "xz", at: [0, 4, 0], depth: 10, operation: "add" },
  extrude_slot_cut: { op: "extrude", id: "slot1", profile: { kind: "slot", length: 30, width: 6 }, plane: "xz", at: [0, -1, 25], depth: 8, operation: "cut" },
  extrude_freeform: { op: "extrude", id: "gusset", profile: { kind: "sketch", points: [[0, 0], [30, 0], [0, 30]] }, plane: "xy", at: [0, 4, -2], depth: 4 },
  boolean: { op: "boolean", mode: "intersect", targets: ["base", "dome"], id: "trimmed" },
  deform: { op: "deform", target: "base", kind: "shell", thickness: 2 },
  material: { op: "material", target: "base", color: "#3a7bd5", metalness: 0.1, roughness: 0.6, texture: "marble" },
  group: { op: "group", id: "bracket", targets: ["base", "lip"] },
  move: { op: "move", target: "lip", by: [0, 0, 5] },
  resize: { op: "resize", target: "base", size: [140, 4, 80] },
  rotate: { op: "rotate", target: "lip", rotate: [0, 45, 0] },
  remove: { op: "remove", target: "pocket" },
  pattern: { op: "pattern", target: "h1", kind: "circular", count: 6, center: [0, 0, 0] },
  mirror: { op: "mirror", target: "lip", axis: "z" },
  printer: { op: "printer", profile: "printer-one" },
  check: { op: "check" },
  camera: { op: "camera", id: "hero", at: [160, 120, 160], target_point: [0, 10, 0], fov: 40, f_stop: 2.8, focus_distance: 0 },
  timeline: { op: "timeline", start: 1, end: 48, fps: 24 },
  shot: { op: "shot", id: "wide", name: "Wide", camera: "hero", start: 1, end: 48 },
  effect: { op: "effect", kind: "rigid", target: "base", settings: { mass: 2, bounce: 0.3 } },
  liquid: { op: "effect", kind: "liquid", id: "water", at: [0, 80, 0], settings: { source: "box", size: [60, 60, 60], spacing: 4, viscosity: 0.05, tension: 0.4 } },
  pour: { op: "effect", kind: "liquid", id: "pour", at: [0, 150, 0], settings: { source: "nozzle", size: [16, 16, 16], speed: 400, direction: [0, -1, 0], start: 1, end: 48 } },
  fire: { op: "effect", kind: "fire", id: "campfire", target: "logs", settings: { size: [200, 300, 200], resolution: 32 } },
  add_rounded: { op: "add", id: "case", primitive: "plate", size: [80, 30, 50], at: [0, 15, 0], round: 4 },
  round: { op: "round", target: "trimmed", radius: 2, edges: "both" },
  chamfer: { op: "round", target: "base", kind: "chamfer", radius: 1.5 },
  freeze: { op: "freeze", target: "lip" },
  combine: { op: "combine", id: "bracket-mesh", targets: ["base", "lip"] },
  bind: { op: "bind", target: "body", skeleton: "bot-Hips", max_influences: 4 },
  skeleton: { op: "skeleton", id: "bot", kind: "humanoid", fit: "body" },
  constrain: { op: "constrain", type: "aim", target: "hero", targets: ["base"] },
  key: { op: "key", target: "base", frame: 24, at: [0, 30, 0], rotate: [0, 180, 0], tangent: "auto" },
  light: { op: "light", id: "key", type: "spot", at: [90, 160, 70], target_point: [0, 0, 0], color: "#fff2dd", intensity: 1.2, cone: 50, radius: 12 }
});

// What a plan built besides solids: rigs, animation, constraints.
function sceneSummary(scene) {
  const kinds = {}; for (const o of scene) if (o.primitive === "rig") kinds[o.rig?.kind] = (kinds[o.rig?.kind] || 0) + 1;
  const settings = AnimationKernel.settingsOf(scene);
  return {
    solids: scene.filter(o => o.primitive !== "rig").length,
    cameras: kinds.camera || 0, lights: kinds.light || 0, joints: kinds.joint || 0, ik_handles: kinds.ik || 0,
    effects: { rigid_bodies: scene.filter(o => o.fx?.rigid).length, colliders: scene.filter(o => o.fx?.collider).length, cloth: scene.filter(o => o.fx?.cloth).length, ropes: scene.filter(o => o.fx?.rope).length, hair: scene.filter(o => o.fx?.hair).length, particle_systems: kinds.particles || 0, fields: kinds.field || 0 },
    skinned_meshes: scene.filter(o => o.skin).length,
    constrained: scene.filter(o => o.constraints?.length).length,
    animated: scene.filter(AnimationKernel.hasAnimation).length,
    timeline: { start: settings.start, end: settings.end, fps: settings.fps },
    shots: AnimationKernel.sequenceOf(settings).shots.map(s => ({ id: s.id, name: s.name, camera: s.cameraId, start: s.start, end: s.end }))
  };
}

// What the owner can do in each studio (implemented menu commands), so
// Sentra can advise on tools she cannot run herself.
let catalogCache = null;
function toolCatalog() {
  if (catalogCache) return catalogCache;
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(__dirname, "professional-studio-menus.json"), "utf8"));
    const catalog = {};
    const walk = (items, trail, out) => { for (const item of items || []) { if (!item || item.separator || item.heading) continue; const here = [...trail, item.label]; if (Array.isArray(item.children)) walk(item.children, here, out); else if (item.status === "implemented") out.push(here.join(" › ")); } };
    for (const [name, profile] of Object.entries(doc.profiles || {})) {
      const out = [];
      for (const menu of [...(profile.persistent_menus || []), ...(profile.menus || [])]) walk(menu.items, [menu.label], out);
      for (const [set, menus] of Object.entries(profile.menu_sets || {})) for (const menu of menus || []) walk(menu.items, [set, menu.label], out);
      catalog[name] = Array.from(new Set(out));
    }
    catalogCache = { note: "Owner-operated studio tools. Sentra plans geometry with the ops above; exports, approval, and these interactive tools stay with the owner.", studios: catalog };
  } catch (_) {
    catalogCache = { note: "Tool catalog unavailable.", studios: {} };
  }
  return catalogCache;
}

class SentraOperatorLink {
  constructor(options = {}) {
    this.dataDir = path.resolve(options.dataDir);
    const requested = String(options.mode || "off");
    this.mode = OPERATOR_MODES.includes(requested) ? requested : "off";
    this.defaultPrinter = String(options.defaultPrinter || "printer-one");
    this.machineProfiles = options.machineProfiles || {};
    this.dir = ensureDir(path.join(this.dataDir, "operator"));
    this.keyFile = path.join(this.dataDir, "authority", "sentra-operator-hmac.key");
    this.registryFile = path.join(this.dir, "drafts.json");
    this.auditFile = path.join(this.dir, "audit.jsonl");
    this.nonces = new Map();
    this.busy = false;
    this.key = null;
    if (this.mode === "live_operator") this.key = this._loadOrCreateKey();
  }

  _loadOrCreateKey() {
    ensureDir(path.dirname(this.keyFile));
    if (fs.existsSync(this.keyFile)) {
      const key = fs.readFileSync(this.keyFile);
      if (key.length >= 32) return key;
    }
    const key = crypto.randomBytes(48);
    atomicWrite(this.keyFile, key, 0o600);
    return key;
  }

  keyFingerprint() {
    return this.key ? crypto.createHash("sha256").update(this.key).digest("hex").slice(0, 16) : null;
  }

  status() {
    return {
      scope: OPERATOR_SCOPE,
      mode: this.mode,
      enabled: this.mode === "live_operator",
      route: OPERATOR_PATH,
      key_file: this.mode === "live_operator" ? this.keyFile : null,
      key_fingerprint: this.keyFingerprint(),
      actor: OPERATOR_ACTOR,
      allowed_operations: ALLOWED_OPERATIONS,
      approval_allowed: false,
      execution_allowed: false,
      export_allowed: false,
      owner_branch_write_allowed: false,
      default_printer: this.defaultPrinter,
      busy: this.busy
    };
  }

  _registry() {
    try { return JSON.parse(fs.readFileSync(this.registryFile, "utf8")); }
    catch (_) { return { drafts: {} }; }
  }

  _saveRegistry(registry) {
    atomicWrite(this.registryFile, JSON.stringify(registry, null, 2), 0o600);
  }

  _audit(entry) {
    try { fs.appendFileSync(this.auditFile, JSON.stringify({ at: nowIso(), ...entry }) + "\n", { mode: 0o600 }); }
    catch (_) {}
  }

  verify(req, pathname, raw) {
    if (this.mode !== "live_operator" || !this.key) {
      throw operatorError("The Sentra operator link is off. The owner enables it with SENTRA_CONTINUUM_OPERATOR_MODE=live_operator.", "CONTINUUM_OPERATOR_AUTHORITY_DISABLED");
    }
    const timestamp = String(req.headers["x-sentra-operator-timestamp"] || "");
    const nonce = String(req.headers["x-sentra-operator-nonce"] || "");
    const signature = String(req.headers["x-sentra-operator-signature"] || "");
    if (!/^\d{10,16}$/.test(timestamp) || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce) || !signature) {
      throw operatorError("Operator request is not signed.", "CONTINUUM_OPERATOR_AUTHORITY_UNSIGNED");
    }
    const now = Date.now();
    if (Math.abs(now - Number(timestamp)) > CLOCK_WINDOW_MS) {
      throw operatorError("Operator request timestamp is outside the allowed window.", "CONTINUUM_OPERATOR_AUTHORITY_STALE");
    }
    for (const [seen, expires] of this.nonces) if (expires < now) this.nonces.delete(seen);
    if (this.nonces.has(nonce)) throw operatorError("Operator request was replayed.", "CONTINUUM_OPERATOR_AUTHORITY_REPLAY");
    const expected = sign(this.key, req.method, pathname, timestamp, nonce, raw);
    const a = Buffer.from(expected), b = Buffer.from(signature);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw operatorError("Operator request signature is invalid.", "CONTINUUM_OPERATOR_AUTHORITY_SIGNATURE_INVALID");
    }
    this.nonces.set(nonce, now + CLOCK_WINDOW_MS * 2);
  }

  _ownedDraft(kernel, projectId, branchId) {
    const registry = this._registry();
    const draft = registry.drafts[branchId];
    assert(draft && draft.project_id === projectId, "That branch is not one of Sentra's drafts.", "CONTINUUM_OPERATOR_AUTHORITY_BRANCH_NOT_OWNED");
    assert(draft.status === "active", "That draft has been abandoned.", "CONTINUUM_OPERATOR_DRAFT_STATE_INVALID");
    const state = kernel.loadProject(projectId);
    assert(state.branches[branchId], "Draft branch not found.", "CONTINUUM_OPERATOR_BRANCH_NOT_FOUND");
    return { registry, draft, state };
  }

  _sceneFor(revision) {
    const raw = revision?.parameters?.creator_scene_json;
    if (!raw) return [];
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) { return []; }
  }

  _headRevision(state, branchId) {
    const branch = state.branches[branchId];
    const ids = branch?.revision_ids || [];
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      const revision = state.revisions[ids[i]];
      if (revision) return revision;
    }
    return branch?.head_revision_id ? state.revisions[branch.head_revision_id]
      : branch?.base_revision_id ? state.revisions[branch.base_revision_id] : null;
  }

  async handle(kernel, body) {
    const operation = String(body?.operation || "");
    if (!ALLOWED_OPERATIONS.includes(operation)) {
      throw operatorError(`Operation "${operation}" is not available to Sentra. Allowed: ${ALLOWED_OPERATIONS.join(", ")}.`, "CONTINUUM_OPERATOR_OPERATION_NOT_AVAILABLE");
    }
    const projectId = body.project_id ? String(body.project_id) : null;
    const audit = { operation, project_id: projectId, branch_id: body.branch_id || null };
    try {
      const result = await this._dispatch(kernel, operation, projectId, body);
      this._audit({ ...audit, ok: true, result_ref: result?.artifact_hash || result?.branch_id || null });
      return { ok: true, scope: OPERATOR_SCOPE, operation, ...result };
    } catch (error) {
      this._audit({ ...audit, ok: false, code: error.code || "ERROR", message: String(error.message).slice(0, 300) });
      throw error;
    }
  }

  async _dispatch(kernel, operation, projectId, body) {
    if (operation === "capabilities") {
      return {
        units: "mm",
        axes: "Y is up. Plates lie flat with size [width, thickness, depth].",
        primitives: PRIMITIVES,
        ops: PLAN_OPS,
        profiles: PROFILE_KINDS,
        planes: { xz: "top-down sketch, extrudes up +Y; profile x → +X, y → +Z", xy: "front sketch, extrudes +Z; x → +X, y → +Y", yz: "side sketch, extrudes +X; x → +Z, y → +Y" },
        deforms: DEFORMS,
        op_reference: OP_REFERENCE,
        tool_catalog: toolCatalog(),
        owner_guides: GUIDES,
        limits: { max_ops: MAX_OPS, max_objects: MAX_OBJECTS, max_pattern: MAX_PATTERN, geometry_timeout_s: Math.round(GEOMETRY_TIMEOUT_MS / 1000) },
        printers: Object.values(this.machineProfiles).map(p => ({ id: p.id, name: p.name, build_volume_mm: p.build_volume_mm, verification: p.verification })),
        default_printer: this.defaultPrinter,
        approval: "Only the owner can approve, save as final, or export. Sentra's drafts wait for the owner in Continuum."
      };
    }
    if (operation === "list_projects") {
      return { projects: kernel.listProjects().map(p => ({ id: p.id, name: p.name })) };
    }
    if (operation === "list_drafts") {
      const drafts = Object.values(this._registry().drafts).filter(d => !projectId || d.project_id === projectId);
      return { drafts };
    }

    assert(projectId, "project_id is required.", "CONTINUUM_OPERATOR_PROJECT_REQUIRED");
    assert(kernel.store.projectExists(projectId), "Project not found.", "CONTINUUM_OPERATOR_PROJECT_NOT_FOUND");

    if (operation === "read_project") {
      const state = kernel.loadProject(projectId);
      const branchId = String(body.branch_id || state.selected_branch_id || "");
      const branch = state.branches[branchId];
      assert(branch, "Branch not found.", "CONTINUUM_OPERATOR_BRANCH_NOT_FOUND");
      const head = this._headRevision(state, branchId);
      return {
        project: { id: state.project.id, name: state.project.name },
        selected_branch_id: state.selected_branch_id,
        branches: Object.values(state.branches).map(b => ({ id: b.id, name: b.name, approved: Boolean(b.approved), status: b.status })),
        branch: { id: branch.id, name: branch.name, approved: Boolean(branch.approved) },
        head_revision_id: head?.id || null,
        scene: this._sceneFor(head)
      };
    }

    if (operation === "create_draft") {
      const state = kernel.loadProject(projectId);
      const fromBranchId = String(body.from_branch_id || state.selected_branch_id || "");
      assert(state.branches[fromBranchId], "Source branch not found.", "CONTINUUM_OPERATOR_BRANCH_NOT_FOUND");
      const head = this._headRevision(state, fromBranchId);
      assert(head, "The source branch has no revision to start from.", "CONTINUUM_OPERATOR_BASE_REVISION_REQUIRED");
      const title = String(body.title || "Sentra draft").slice(0, 80);
      const branch = kernel.createBranch(projectId, {
        name: `Sentra draft · ${title}`,
        interpretation: String(body.request || "").slice(0, 2000),
        assumptions: Array.isArray(body.assumptions) ? body.assumptions.map(String).slice(0, 20) : [],
        parent_branch_id: fromBranchId,
        base_revision_id: head.id
      }, OPERATOR_ACTOR);
      const registry = this._registry();
      registry.drafts[branch.id] = {
        branch_id: branch.id,
        project_id: projectId,
        title,
        request: String(body.request || "").slice(0, 2000),
        from_branch_id: fromBranchId,
        status: "active",
        proposals: [],
        created_at: nowIso()
      };
      this._saveRegistry(registry);
      return { branch_id: branch.id, base_revision_id: head.id, scene: this._sceneFor(head) };
    }

    const branchId = String(body.branch_id || "");
    const { registry, draft, state } = this._ownedDraft(kernel, projectId, branchId);

    if (operation === "apply_plan") {
      assert(!this.busy, "Continuum is already building one of Sentra's drafts.", "CONTINUUM_OPERATOR_BUSY");
      this.busy = true;
      try {
        const head = this._headRevision(state, branchId);
        assert(head, "Draft has no base revision.", "CONTINUUM_OPERATOR_BASE_REVISION_REQUIRED");
        const replace = body.replace === true;
        const { scene, printer, log } = applyPlan(replace ? [] : this._sceneFor(head), body.plan);
        const profileId = printer || this.defaultPrinter;
        const profile = this.machineProfiles[profileId];
        assert(profile, `Unknown printer profile "${profileId}".`, "CONTINUUM_OPERATOR_PLAN_INVALID");

        // Geometry first: a plan that can't be built never becomes a proposal.
        const facts = await geometryFacts(scene);
        const fit = printerFit(facts, profile);

        const proposal = kernel.createProposal(projectId, {
          branch_id: branchId,
          changes: [{ parameter: "creator_scene_json", value: JSON.stringify(scene) }],
          summary: `Sentra: ${String(body.plan.plan || draft.title).slice(0, 120)}`,
          interpreted_intent: draft.request,
          assumptions: Array.isArray(body.assumptions) ? body.assumptions.map(String).slice(0, 20) : []
        }, OPERATOR_ACTOR);
        const preview = kernel.previewProposal(projectId, proposal.id, OPERATOR_ACTOR);

        const fresh = this._registry();
        fresh.drafts[branchId].proposals.push({ proposal_id: proposal.id, artifact_hash: preview.artifact.hash, at: nowIso() });
        this._saveRegistry(fresh);

        return {
          branch_id: branchId,
          proposal_id: proposal.id,
          revision_id: preview.revision.id,
          artifact_hash: preview.artifact.hash,
          objects: scene.length,
          scene_summary: sceneSummary(scene),
          log,
          facts,
          printer_fit: fit,
          awaiting: "owner review in Continuum"
        };
      } finally {
        this.busy = false;
      }
    }

    if (operation === "validate") {
      const proposalId = String(body.proposal_id || "");
      assert(draft.proposals.some(p => p.proposal_id === proposalId), "That proposal is not one of this draft's.", "CONTINUUM_OPERATOR_AUTHORITY_PROPOSAL_NOT_OWNED");
      const validation = kernel.validateProposal(projectId, proposalId, OPERATOR_ACTOR);
      return { proposal_id: proposalId, validation };
    }

    if (operation === "abandon_draft") {
      const reason = String(body.reason || "Sentra abandoned this draft.").slice(0, 500);
      for (const entry of draft.proposals) {
        const proposal = state.proposals[entry.proposal_id];
        if (proposal && ["proposed", "previewed", "validated"].includes(proposal.status)) {
          try { kernel.rejectProposal(projectId, entry.proposal_id, OPERATOR_ACTOR, reason); } catch (_) {}
        }
      }
      registry.drafts[branchId].status = "abandoned";
      registry.drafts[branchId].abandoned_at = nowIso();
      this._saveRegistry(registry);
      return { branch_id: branchId, status: "abandoned" };
    }

    throw operatorError("Unhandled operator operation.", "CONTINUUM_OPERATOR_OPERATION_NOT_AVAILABLE");
  }
}

module.exports = {
  SentraOperatorLink,
  applyPlan,
  printerFit,
  sign,
  signingString,
  OPERATOR_SCOPE,
  OPERATOR_PATH,
  OPERATOR_ACTOR,
  MAX_BODY_BYTES,
  ALLOWED_OPERATIONS
};
