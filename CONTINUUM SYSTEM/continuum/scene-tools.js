"use strict";
// 3D scene tools (Maya-class): cameras and lights, Outliner, Attribute
// Editor, viewport lighting, Selection Sets, Select Similar, Freeze
// Transforms, Center Pivot, Combine Meshes, 3D Text, Save As, Print,
// Preferences, the Keyboard Shortcut Editor, and studio documentation.
//
// The geometry operations at the top are pure and run in Node tests; the UI
// below them only runs in the browser. Menu items target hidden
// <button data-scene-command="name"> triggers, or call
// window.ContinuumSceneTools.run(name).
(function continuumSceneTools(global) {
  const clone = value => JSON.parse(JSON.stringify(value));
  const EPS = 1e-9;

  // ---------- Pure geometry -------------------------------------------------

  function recomputeNormals(positions, indices) {
    const normals = new Array(positions.length).fill(0);
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
      const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
      const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; // area weighted
      for (const v of [a, b, c]) { normals[v] += nx; normals[v + 1] += ny; normals[v + 2] += nz; }
    }
    for (let i = 0; i < normals.length; i += 3) {
      const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
      normals[i] /= l; normals[i + 1] /= l; normals[i + 2] /= l;
    }
    return normals;
  }

  function boundsOf(positions) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) for (let a = 0; a < 3; a += 1) { min[a] = Math.min(min[a], positions[i + a]); max[a] = Math.max(max[a], positions[i + a]); }
    return { min, max };
  }

  // World-space triangles -> Continuum's unit-normalized mesh + transform.
  function normalizedFromWorld(positions, indices, uvs) {
    if (!positions.length || !indices.length) throw new Error("There is no geometry to rebuild.");
    const { min, max } = boundsOf(positions);
    const center = min.map((v, a) => (v + max[a]) / 2);
    const span = min.map((v, a) => Math.max(1e-4, max[a] - v));
    const local = positions.slice();
    for (let i = 0; i < local.length; i += 3) for (let a = 0; a < 3; a += 1) local[i + a] = (local[i + a] - center[a]) / span[a];
    const mesh = { positions: local, normals: recomputeNormals(local.map((v, i) => v * span[i % 3]), indices), indices: indices.slice(), bounds: { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] } };
    if (Array.isArray(uvs) && uvs.length === (positions.length / 3) * 2) mesh.uvs = uvs.slice();
    return { mesh, position: center, rotation: [0, 0, 0], dimensions: span };
  }

  function transformOf(object) {
    return { position: (object.position || [0, 0, 0]).map(Number), rotation: (object.rotation || [0, 0, 0]).map(Number), dimensions: (object.dimensions || [1, 1, 1]).map(Number) };
  }

  // World-space triangle soup for any solid object (meshes keep their topology).
  function worldMeshOf(object, CSG) {
    if (!object || object.primitive === "rig") throw new Error("Cameras and lights have no geometry.");
    if (object.primitive === "mesh" && object.mesh?.positions?.length) {
      const t = transformOf(object), src = object.mesh.positions, out = new Array(src.length);
      for (let i = 0; i < src.length; i += 3) { const p = CSG.worldPoint([src[i], src[i + 1], src[i + 2]], t); out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2]; }
      return { positions: out, indices: object.mesh.indices.slice(), uvs: object.mesh.uvs || null };
    }
    const geometry = CSG.sceneGeometry([Object.assign({}, object, { visible: true, operation: "add" })]);
    const { mesh, position, dimensions } = geometry, out = new Array(mesh.positions.length);
    for (let i = 0; i < out.length; i += 1) out[i] = mesh.positions[i] * dimensions[i % 3] + position[i % 3];
    return { positions: out, indices: mesh.indices.slice(), uvs: null };
  }

  function meshHash(mesh) {
    let hash = 2166136261;
    const sample = [].concat(mesh.positions || [], mesh.indices || []);
    for (let i = 0; i < sample.length; i += 1) { hash ^= Math.round(Number(sample[i]) * 10000) & 0xffffffff; hash = Math.imul(hash, 16777619) >>> 0; }
    return hash.toString(16).padStart(8, "0");
  }

  function asMeshObject(source, rebuilt, extra = {}) {
    return Object.assign(clone(Object.assign({}, source, { mesh: null })), {
      primitive: "mesh", mesh: rebuilt.mesh, mesh_hash: meshHash(rebuilt.mesh),
      position: rebuilt.position, rotation: rebuilt.rotation, dimensions: rebuilt.dimensions
    }, extra);
  }

  // Freeze Transforms: bake rotation (and scale) into the vertices so the
  // object's rotation reads 0,0,0 while the shape stays where it is.
  function freezeTransforms(object, CSG) {
    if (object?.primitive === "rig") throw new Error("Cameras and lights have no geometry to freeze.");
    const world = worldMeshOf(object, CSG);
    const rebuilt = normalizedFromWorld(world.positions, world.indices, world.uvs);
    return asMeshObject(object, rebuilt, { feature: Object.assign({}, clone(object.feature || {}), { frozen_from: object.primitive }), modifiers: (object.modifiers || []).concat([{ id: "freeze-" + Date.now().toString(36), type: "freeze_transforms", applied: true }]) });
  }

  // Center Pivot: move the object's pivot (its position) to the center of its
  // geometry's bounding box, keeping the geometry where it is in the world.
  function centerPivot(object, CSG) {
    if (object?.primitive === "rig") throw new Error("Cameras and lights pivot on their own position.");
    if (object?.primitive !== "mesh" || !object.mesh?.positions?.length) return { object: clone(object), changed: false };
    const { min, max } = boundsOf(object.mesh.positions);
    const c = min.map((v, a) => (v + max[a]) / 2), span = min.map((v, a) => Math.max(1e-6, max[a] - v));
    if (c.every(v => Math.abs(v) < 1e-6) && span.every(v => Math.abs(v - 1) < 1e-6)) return { object: clone(object), changed: false };
    const t = transformOf(object);
    const next = clone(object);
    next.mesh.positions = object.mesh.positions.map((v, i) => (v - c[i % 3]) / span[i % 3]);
    next.mesh.normals = recomputeNormals(next.mesh.positions.map((v, i) => v * t.dimensions[i % 3] * span[i % 3]), next.mesh.indices);
    next.mesh.bounds = { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] };
    next.position = CSG.worldPoint(c, t);
    next.dimensions = t.dimensions.map((d, a) => d * span[a]);
    next.mesh_hash = meshHash(next.mesh);
    return { object: next, changed: true };
  }

  // Combine Meshes: one object holding every selected object's triangles
  // (no boolean; shells stay separate, so Separate Shells reverses it).
  function combineMeshes(objects, CSG, id) {
    const solids = (objects || []).filter(o => o && o.primitive !== "rig");
    if (solids.length < 2) throw new Error("Select at least two solid objects to combine.");
    if (solids.some(o => o.operation === "subtract")) throw new Error("Cut (subtract) objects cannot be combined; apply or remove the cut first.");
    const positions = [], indices = [];
    for (const object of solids) {
      const world = worldMeshOf(object, CSG), base = positions.length / 3;
      for (const v of world.positions) positions.push(v);
      for (const i of world.indices) indices.push(i + base);
    }
    const rebuilt = normalizedFromWorld(positions, indices, null);
    const first = solids[0];
    return asMeshObject(first, rebuilt, {
      id: id || (first.id + "-combined"), name: `${first.name || "Mesh"} · Combined`, group_id: null, created_from: "scene-combine",
      feature: { type: "combine", shells: solids.length }, modifiers: [], source_ids: solids.map(o => String(o.id))
    });
  }

  // Round Edges / Chamfer Edges. Boxes, plates, cylinders, tubes and cones get exact rounding
  // (kept editable as object.edge); anything else is rebuilt by the rounding engine
  // (fillet-engine.js), which rolls a ball of the given radius over the solid.
  //   options: { kind: "round"|"chamfer", size: mm, edges: "outer"|"inner"|"both", quality, segments }
  function roundObject(object, options, CSG, Fillet) {
    if (!object || object.primitive === "rig") throw new Error("Cameras and lights have no edges to round.");
    if (CSG.isRig && CSG.isRig(object)) throw new Error("Cloth, ropes, hair and particles have no solid edges to round.");
    const kind = options.kind === "chamfer" ? "chamfer" : "round", size = Number(options.size);
    const edges = ["outer", "inner", "both"].includes(options.edges) ? options.edges : "outer";
    if (!(size >= 0) || !Number.isFinite(size)) throw new Error("Enter an edge size in millimetres.");
    const exact = (CSG.EDGED_PRIMITIVES || []).includes(object.primitive);
    if (exact) {
      const next = clone(object);
      if (size === 0) { delete next.edge; return { object: next, exact: true, size: 0 }; }
      if (edges === "inner") throw new Error(`A ${object.primitive} has no inside corners to fill. Use Outside edges.`);
      const limit = CSG.maxEdgeSize(object.primitive, (object.dimensions || [1, 1, 1]).map(Number));
      const used = Math.min(size, limit);
      next.edge = { kind, size: Math.round(used * 1000) / 1000, segments: Math.max(1, Math.min(24, Math.round(Number(options.segments) || 8))) };
      return { object: next, exact: true, size: next.edge.size, clamped: used < size };
    }
    if (kind === "chamfer") throw new Error("Chamfer works on boxes, plates, cylinders, tubes and cones. For other shapes, use Round Edges.");
    if (!(size > 0)) throw new Error("Enter a rounding radius above 0 mm.");
    if (!Fillet) throw new Error("The rounding engine is not loaded.");
    const world = worldMeshOf(object, CSG);
    const out = Fillet.roundMesh({ positions: world.positions, indices: world.indices }, { radius: size, mode: edges, quality: options.quality, maxCells: options.maxCells });
    const rebuilt = normalizedFromWorld(out.positions, out.indices, null);
    const result = asMeshObject(object, rebuilt, {
      edge: undefined,
      feature: Object.assign({}, clone(object.feature || {}), { type: "round_edges", radius_mm: size, edges, cell_mm: Math.round(out.cell * 1000) / 1000, rounded_from: object.primitive }),
      modifiers: (object.modifiers || []).concat([{ id: "round-" + Date.now().toString(36), type: "round_edges", radius_mm: size, edges, applied: true }])
    });
    delete result.edge;
    return { object: result, exact: false, size, cell: out.cell, triangles: out.triangles };
  }

  function hexOf(color) {
    if (typeof color === "string") return color.toLowerCase();
    if (Array.isArray(color)) return "#" + color.slice(0, 3).map(v => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 255).toString(16).padStart(2, "0")).join("");
    return "";
  }

  // Select Similar: by type (primitive, rig kind, feature), size, or color.
  function similarIds(scene, selected, mode = "type") {
    const picks = (selected || []).filter(Boolean);
    if (!picks.length) throw new Error("Select an object to match first.");
    const typeKey = o => o.primitive === "rig" ? `rig:${o.rig?.kind}:${o.rig?.type || ""}` : o.primitive === "mesh" ? `mesh:${o.feature?.type || o.created_from || ""}` : o.primitive;
    const sizeKey = o => (o.dimensions || []).map(Number).slice().sort((a, b) => a - b);
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= Math.max(0.05 * Math.max(Math.abs(v), Math.abs(b[i])), 0.01));
    return (scene || []).filter(o => o && o.visible !== false && picks.some(p => {
      if (mode === "size") return o.primitive !== "rig" && p.primitive !== "rig" && near(sizeKey(o), sizeKey(p));
      if (mode === "color") return hexOf(o.color) === hexOf(p.color);
      return typeKey(o) === typeKey(p);
    })).map(o => o.id);
  }

  // Camera rig from the viewport's current orbit (eye and target).
  function cameraFromView(view, id, name) {
    const fov = Math.round(((Number(view.fov) || Math.PI / 4) * 180 / Math.PI) * 10) / 10;
    return { id, name: name || "Camera", primitive: "rig", position: view.eye.map(Number), rotation: [0, 0, 0], dimensions: [8, 8, 8], color: [0.38, 0.86, 0.75, 1], visible: true, locked: false, operation: "add", group_id: null, created_from: "scene-camera", mesh_hash: "", mesh: null, feature: null, modifiers: [], material: null, source_ids: [], rig: { kind: "camera", target: view.target.map(Number), fov } };
  }

  function lightRig(type, id, name, position, target) {
    const t = ["point", "spot", "directional"].includes(type) ? type : "point";
    return { id, name: name || `${t[0].toUpperCase()}${t.slice(1)} Light`, primitive: "rig", position: (position || (t === "directional" ? [120, 200, 90] : [80, 140, 60])).map(Number), rotation: [0, 0, 0], dimensions: [8, 8, 8], color: [1, 0.95, 0.85, 1], visible: true, locked: false, operation: "add", group_id: null, created_from: "scene-light", mesh_hash: "", mesh: null, feature: null, modifiers: [], material: null, source_ids: [], rig: { kind: "light", type: t, target: (target || [0, 0, 0]).map(Number), intensity: 1, color: [1, 0.95, 0.85], cone: 40 } };
  }

  // Docs generated from the live menu profiles (one source of truth).
  function documentationModel(profiles, filter = {}) {
    const studios = [];
    for (const [id, profile] of Object.entries(profiles || {})) {
      if (filter.profile && filter.profile !== id) continue;
      const sections = [];
      const add = (prefix, menus) => {
        for (const menu of menus || []) {
          const rows = [];
          const walk = (items, path) => { for (const item of items || []) { if (item.separator || item.heading) continue; if (Array.isArray(item.children)) walk(item.children, path.concat(item.label)); else rows.push({ label: path.concat(item.label).join(" › "), status: item.status, shortcut: item.shortcut || "", detail: item.detail || "" }); } };
          walk(menu.items, []);
          sections.push({ title: prefix ? `${prefix} › ${menu.label}` : menu.label, rows });
        }
      };
      add("", profile.persistent_menus);
      for (const [set, menus] of Object.entries(profile.menu_sets || {})) if (!filter.set || filter.set === set) add(set, menus);
      add("", profile.menus);
      const rows = sections.flatMap(s => s.rows);
      studios.push({ id, label: profile.label, reference: profile.reference_model || "", implemented: rows.filter(r => r.status === "implemented").length, planned: rows.filter(r => r.status !== "implemented").length, sections });
    }
    return studios;
  }

  // ---------- Scene documents (Sentra's scene designs, other Continuum projects) ----------
  // A scene document is { format: "continuum.scene.v1", title, scene: [objects] } or a bare
  // array of objects. Merging it into a scene keeps every imported object, renames any id
  // that is already taken (and every reference to it: targets, surfaces, attachments,
  // constraints, shot cameras), and returns the timeline, solver and shot settings to merge.
  const SCENE_SETTINGS_ID = "continuum-scene-settings";
  const SCENE_PRIMITIVES = ["box", "cylinder", "sphere", "cone", "wedge", "tube", "plate", "mesh", "rig"];
  function mergeSceneDocument(current, doc, options = {}) {
    const list = Array.isArray(doc) ? doc : Array.isArray(doc?.scene) ? doc.scene : null;
    if (!list) throw new Error("This file is not a Continuum scene (expected a scene list).");
    if (list.length > 5000) throw new Error("This scene has more than 5000 objects.");
    const taken = new Set((current || []).map(o => o && o.id));
    let settings = null;
    const objects = [];
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      if (raw.id === SCENE_SETTINGS_ID || raw.rig?.kind === "scene-settings") { settings = raw.rig?.animation || null; continue; }
      if (!SCENE_PRIMITIVES.includes(raw.primitive)) throw new Error(`Object "${raw.name || raw.id}" has an unknown shape type.`);
      for (const k of ["position", "rotation", "dimensions"]) if (raw[k] != null && !(Array.isArray(raw[k]) && raw[k].length === 3 && raw[k].every(Number.isFinite))) throw new Error(`Object "${raw.name || raw.id}" has an invalid ${k}.`);
      objects.push(JSON.parse(JSON.stringify(raw)));
    }
    // New ids for collisions, then rewrite every reference.
    const rename = new Map(), used = new Set(taken);
    const fresh = id => { let n = 2, next = `${id}-${n}`; while (used.has(next)) next = `${id}-${++n}`; return next; };
    for (const o of objects) {
      let id = String(o.id || "").trim() || (options.createId ? options.createId() : `imported-${used.size + 1}`);
      if (used.has(id)) { const next = fresh(id); rename.set(id, next); id = next; }
      else if (id !== o.id) rename.set(o.id, id);
      o.id = id; used.add(id);
    }
    const remap = v => {
      if (typeof v === "string") return rename.has(v) ? rename.get(v) : v;
      if (Array.isArray(v)) return v.map(remap);
      if (v && typeof v === "object") { const out = {}; for (const [k, x] of Object.entries(v)) out[k] = k === "id" ? x : remap(x); return out; }
      return v;
    };
    const out = objects.map(o => Object.assign(remap(o), { id: o.id }));
    if (settings) settings = remap(settings);
    return { objects: out, settings, renamed: Object.fromEntries(rename), title: Array.isArray(doc) ? "" : String(doc.title || "") };
  }

  const PURE = { roundObject, recomputeNormals, normalizedFromWorld, worldMeshOf, freezeTransforms, centerPivot, combineMeshes, similarIds, cameraFromView, lightRig, documentationModel, hexOf, mergeSceneDocument };
  if (typeof module !== "undefined" && module.exports) module.exports = PURE;
  if (!global.document) { global.ContinuumSceneTools = PURE; return; }

  // ---------- Browser UI ----------------------------------------------------

  const doc = global.document;
  const api = () => global.ContinuumCreatorAPI;
  const csg = () => api()?.mechanical?.() || global.ContinuumCSG;
  const viewport = () => api()?.viewport?.();
  const notify = (message, error = false) => api()?.notify?.(message, error);
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const store = {
    get(key, fallback) { try { const raw = global.localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); } catch (_) { return fallback; } },
    set(key, value) { try { global.localStorage.setItem(key, JSON.stringify(value)); } catch (_) {} }
  };
  const PREF_KEY = "continuum.preferences.v1";
  const DEFAULT_PREFS = { uiScale: 100, startupDisplay: "shaded", startupLighting: "default", showRigs: true, warnUnsaved: true, reduceMotion: false, showPlanned: false };
  let prefs = Object.assign({}, DEFAULT_PREFS, store.get(PREF_KEY, {}));
  let activeTab = "outliner", outlinerFilter = "", collapsed = new Set(), holdRender = 0;

  function requireOne() {
    const rows = api()?.selectedObjects?.() || [];
    if (!rows.length) throw new Error("Select an object first.");
    return rows;
  }
  function viewState() {
    const v = viewport();
    if (!v?.camera) throw new Error("The 3D viewport is not ready yet.");
    const c = v.camera, cp = Math.cos(c.pitch), eye = [c.target[0] + c.distance * cp * Math.sin(c.yaw), c.target[1] + c.distance * Math.sin(c.pitch), c.target[2] + c.distance * cp * Math.cos(c.yaw)];
    return { eye, target: c.target.slice(), fov: c.fov || Math.PI / 4 };
  }
  const nextName = (base) => { const names = new Set((api()?.scene?.() || []).map(o => o.name)); let i = 1; while (names.has(`${base} ${i}`)) i += 1; return `${base} ${i}`; };

  // ----- Panel shell
  const css = `
#sceneToolsPanel{width:330px;max-height:min(640px,calc(100vh - 120px))}
#sceneToolsPanel .floatingToolBody{display:flex;flex-direction:column;gap:8px;overflow:auto}
.stTabs{display:flex;gap:3px;flex-wrap:wrap}
.stTabs button{flex:1;min-width:0;font-family:inherit;font-weight:600;font-size:12px;line-height:1;letter-spacing:.08em;padding:6px 4px;border:1px solid rgb(var(--accent-rgb) / 0.25);background:rgb(var(--bg1-rgb) / 0.7);color:var(--soft);border-radius:3px;cursor:pointer}
.stTabs button.active{background:rgb(var(--accent-rgb) / 0.22);color:var(--text);border-color:rgb(var(--accent-rgb) / 0.6)}
.stSearch{width:100%;box-sizing:border-box;padding:5px 7px;background:rgb(var(--bg1-rgb));border:1px solid rgb(var(--line2-rgb));color:var(--text);border-radius:3px;font-size:12.5px}
.stTree{display:flex;flex-direction:column;gap:1px}
.stRow{display:grid;grid-template-columns:18px 1fr 20px 20px;align-items:center;gap:4px;padding:3px 4px;border-radius:3px;cursor:pointer;color:var(--soft);font-size:12.5px}
.stRow:hover{background:rgba(255,255,255,.05)}
.stRow.selected{background:rgb(var(--accent-rgb) / 0.22);color:var(--text)}
.stRow.child{padding-left:16px}
.stRow .stIcon{font-size:12.5px;text-align:center;color:rgb(var(--accent-rgb))}
.stRow .stName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stRow button{background:none;border:0;color:var(--muted);cursor:pointer;font-size:12.5px;padding:0}
.stRow.group{color:rgb(var(--warn-rgb));font-weight:600}
.stRow input{width:100%;box-sizing:border-box;font-size:12.5px;background:rgb(var(--bg1-rgb));color:var(--text);border:1px solid rgb(var(--accent-rgb));padding:1px 3px}
.stSection{border-top:1px solid rgba(255,255,255,.07);padding-top:7px;display:flex;flex-direction:column;gap:5px}
.stSection h4{margin:0;font-family:inherit;font-weight:600;font-size:12px;line-height:1.2;letter-spacing:.12em;color:rgb(var(--accent-rgb))}
.stField{display:grid;grid-template-columns:78px 1fr;align-items:center;gap:6px;font-size:12px;color:var(--soft)}
.stDialog .stField{grid-template-columns:minmax(0,1fr) 150px;gap:12px}.stDialog .stField input[type=checkbox]{width:18px;height:18px;justify-self:start}
.stField input,.stField select{min-width:0;width:100%;box-sizing:border-box;background:rgb(var(--bg1-rgb));border:1px solid rgb(var(--line2-rgb));color:var(--text);border-radius:3px;padding:3px 5px;font-size:12.5px}
.stField input[type=color]{padding:0;height:22px}
.stVec{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px}
.stButtons{display:flex;flex-wrap:wrap;gap:4px}
.stButtons button,.stDialog .stButtons button{flex:1 1 auto;font-family:inherit;font-weight:600;font-size:12px;line-height:1;letter-spacing:.08em;padding:6px 7px;border:1px solid rgb(var(--accent-rgb) / 0.35);background:rgb(var(--bg3-rgb) / 0.85);color:var(--text);border-radius:3px;cursor:pointer}
.stButtons button.active{background:rgb(var(--accent-rgb) / 0.35);border-color:rgb(var(--accent-rgb))}
.stNote{font-size:12px;color:var(--muted);line-height:1.4;margin:0}
.stEmpty{font-size:12.5px;color:var(--muted);padding:8px 2px}
.stOverlay{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:4000;display:flex;align-items:center;justify-content:center}
.stDialog{width:min(760px,calc(100vw - 40px));max-height:calc(100vh - 60px);display:flex;flex-direction:column;background:rgb(var(--bg1-rgb));border:1px solid rgb(var(--accent-rgb) / 0.35);border-radius:6px;box-shadow:0 20px 60px rgba(0,0,0,.6);color:var(--text)}
.stDialog.small{width:min(420px,calc(100vw - 40px))}
.stDialog header{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid rgba(255,255,255,.08);font-family:inherit;font-weight:700;font-size:12.5px;line-height:1;letter-spacing:0;color:var(--text)}
.stDialog header button{background:none;border:0;color:var(--soft);font-size:18px;cursor:pointer}
.stDialog .stBody{padding:12px 14px;overflow:auto;display:flex;flex-direction:column;gap:8px}
.stDialog footer{padding:10px 14px;border-top:1px solid rgba(255,255,255,.08)}
.stTable{width:100%;border-collapse:collapse;font-size:12.5px}
.stTable td,.stTable th{padding:4px 6px;border-bottom:1px solid rgba(255,255,255,.05);text-align:left;vertical-align:top}
.stTable th{font-size:12px;letter-spacing:.12em;color:rgb(var(--accent-rgb))}
.stTable .planned{color:var(--muted)}
.stTable .stKey{font-family:ui-monospace,monospace;color:rgb(var(--warn-rgb));white-space:nowrap}
.stTable input{width:110px;background:rgb(var(--bg1-rgb));border:1px solid rgb(var(--line2-rgb));color:rgb(var(--warn-rgb));font:12.5px ui-monospace,monospace;padding:2px 4px;border-radius:3px}
.stTable input.conflict{border-color:#e66}
.stDocTable{table-layout:fixed}.stDocTable td:nth-child(1){width:52%}.stDocTable td:nth-child(2){width:16%}
.stDocStudio{margin:6px 0 2px;font-family:inherit;font-weight:700;font-size:12px;line-height:1.2;color:var(--text)}
.stDocSection{margin:8px 0 2px;font-family:inherit;font-weight:600;font-size:12px;line-height:1.2;letter-spacing:.1em;color:rgb(var(--accent-rgb))}
html.continuumReduceMotion *{transition:none!important;animation:none!important}
`;
  function injectStyles() { if (doc.getElementById("sceneToolsStyles")) return; const s = doc.createElement("style"); s.id = "sceneToolsStyles"; s.textContent = css; doc.head.appendChild(s); }

  function panel() {
    let node = doc.getElementById("sceneToolsPanel");
    if (node) return node;
    const host = doc.getElementById("objectPanel")?.parentElement || doc.body;
    node = doc.createElement("aside");
    node.className = "floatingToolPanel"; node.id = "sceneToolsPanel"; node.setAttribute("aria-hidden", "true");
    node.innerHTML = `<div class="floatingToolHeader"><strong>SCENE</strong><button id="sceneToolsClose" type="button" aria-label="Close">×</button></div><div class="floatingToolBody"><div class="stTabs" role="tablist">${[["outliner", "OUTLINER"], ["attributes", "ATTRIBUTES"], ["lighting", "LIGHTING"], ["sets", "SETS"]].map(([k, l]) => `<button type="button" data-st-tab="${k}">${l}</button>`).join("")}</div><div id="sceneToolsContent"></div></div>`;
    host.appendChild(node);
    node.querySelector("#sceneToolsClose").addEventListener("click", closePanel);
    node.querySelectorAll("[data-st-tab]").forEach(b => b.addEventListener("click", () => openPanel(b.dataset.stTab)));
    return node;
  }
  function openPanel(tab) {
    if (tab) activeTab = tab;
    api()?.closePanels?.("sceneToolsPanel");
    const node = panel();
    node.classList.add("open"); node.setAttribute("aria-hidden", "false");
    render();
  }
  function closePanel() { const node = doc.getElementById("sceneToolsPanel"); if (node) { node.classList.remove("open"); node.setAttribute("aria-hidden", "true"); } }
  const isOpen = () => doc.getElementById("sceneToolsPanel")?.classList.contains("open");

  function render() {
    if (!isOpen()) return;
    const node = panel();
    node.querySelectorAll("[data-st-tab]").forEach(b => b.classList.toggle("active", b.dataset.stTab === activeTab));
    const content = node.querySelector("#sceneToolsContent");
    const focusId = doc.activeElement?.id, caret = doc.activeElement?.selectionStart;
    content.innerHTML = activeTab === "attributes" ? attributesHtml() : activeTab === "lighting" ? lightingHtml() : activeTab === "sets" ? setsHtml() : outlinerHtml();
    bind(content);
    if (focusId) { const f = doc.getElementById(focusId); if (f && content.contains(f)) { f.focus(); try { if (caret != null) f.setSelectionRange(caret, caret); } catch (_) {} } }
  }

  // ----- Outliner
  function iconFor(o) {
    if (o.primitive === "rig") return o.rig?.kind === "camera" ? "◰" : o.rig?.type === "directional" ? "☀" : o.rig?.type === "spot" ? "◭" : "✦";
    if (o.curve) return "∿";
    return { box: "▣", cylinder: "◫", sphere: "●", cone: "▲", wedge: "◺", tube: "◎", plate: "▭", mesh: "⬡" }[o.primitive] || "▣";
  }
  function outlinerHtml() {
    const scene = api()?.scene?.() || [], selected = new Set(api()?.selectedIds?.() || []);
    const q = outlinerFilter.trim().toLowerCase();
    const match = o => !q || String(o.name).toLowerCase().includes(q) || String(o.primitive).includes(q) || (o.rig?.kind || "").includes(q);
    const row = (o, child) => `<div class="stRow ${selected.has(o.id) ? "selected" : ""} ${child ? "child" : ""}" data-st-row="${esc(o.id)}" title="${esc(o.primitive === "rig" ? o.rig?.kind : o.primitive)}"><span class="stIcon">${iconFor(o)}</span><span class="stName" data-st-name="${esc(o.id)}">${esc(o.name)}${o.operation === "subtract" ? " · cut" : ""}</span><button type="button" data-st-visible="${esc(o.id)}" title="Show or hide">${o.visible === false ? "○" : "◉"}</button><button type="button" data-st-lock="${esc(o.id)}" title="Lock or unlock">${o.locked ? "▣" : "▢"}</button></div>`;
    const groups = new Map(), loose = [];
    for (const o of scene) { if (!match(o) || o.rig?.kind === "scene-settings") continue; if (o.group_id) { if (!groups.has(o.group_id)) groups.set(o.group_id, []); groups.get(o.group_id).push(o); } else loose.push(o); }
    let html = `<input class="stSearch" id="stOutlinerSearch" type="search" placeholder="Filter by name or type" value="${esc(outlinerFilter)}">`;
    html += `<p class="stNote">${scene.length} object${scene.length === 1 ? "" : "s"} · click to select, Shift/Ctrl-click to add, double-click to rename.</p><div class="stTree">`;
    for (const [gid, members] of groups) {
      const open = !collapsed.has(gid);
      html += `<div class="stRow group" data-st-group="${esc(gid)}"><span class="stIcon">${open ? "▾" : "▸"}</span><span class="stName">Group · ${members.length}</span><span></span><span></span></div>`;
      if (open) html += members.map(o => row(o, true)).join("");
    }
    html += loose.map(o => row(o, false)).join("");
    if (!scene.length) html += `<div class="stEmpty">Nothing here yet. Use the Add menu to start.</div>`;
    return html + `</div>`;
  }

  // ----- Attribute Editor
  const fmt = v => String(Math.round(Number(v) * 1000) / 1000);
  const vecField = (label, key, values) => `<label class="stField"><span>${label}</span><span class="stVec">${[0, 1, 2].map(i => `<input type="number" step="any" data-st-attr="${key}" data-st-index="${i}" value="${fmt(values?.[i] ?? 0)}">`).join("")}</span></label>`;
  function attributesHtml() {
    const rows = api()?.selectedObjects?.() || [];
    if (!rows.length) return `<div class="stEmpty">Select an object to edit its attributes.</div>`;
    const o = rows[0], rig = o.rig || {}, m = o.material || {};
    let html = rows.length > 1 ? `<p class="stNote">${rows.length} selected · editing ${esc(o.name)}.</p>` : "";
    html += `<div class="stSection"><h4>${esc(o.primitive === "rig" ? (rig.kind === "camera" ? "CAMERA" : "LIGHT") : o.primitive.toUpperCase())} · ${esc(o.id)}</h4>
      <label class="stField"><span>Name</span><input id="stAttrName" data-st-attr="name" value="${esc(o.name)}"></label>
      ${vecField("Translate", "position", o.position)}
      ${o.primitive === "rig" ? "" : vecField("Rotate °", "rotation", o.rotation) + vecField("Size mm", "dimensions", o.dimensions)}
      <label class="stField"><span>Visible</span><input type="checkbox" data-st-attr="visible" ${o.visible !== false ? "checked" : ""}></label>
      <label class="stField"><span>Locked</span><input type="checkbox" data-st-attr="locked" ${o.locked ? "checked" : ""}></label></div>`;
    if (o.primitive === "rig" && rig.kind === "camera") {
      html += `<div class="stSection"><h4>CAMERA</h4>${vecField("Aim at", "rig.target", rig.target)}<label class="stField"><span>Field of view °</span><input type="number" min="5" max="150" step="1" data-st-attr="rig.fov" value="${fmt(rig.fov || 45)}"></label><div class="stButtons"><button type="button" data-scene-command="look-through">LOOK THROUGH</button><button type="button" data-st-action="camera-to-view">MATCH CURRENT VIEW</button></div></div>`;
    } else if (o.primitive === "rig") {
      html += `<div class="stSection"><h4>LIGHT</h4><label class="stField"><span>Type</span><select data-st-attr="rig.type">${["point", "spot", "directional"].map(t => `<option value="${t}" ${rig.type === t ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label class="stField"><span>Color</span><input type="color" data-st-attr="rig.color" value="${hexOf(rig.color || [1, 1, 1])}"></label>
        <label class="stField"><span>Intensity</span><input type="number" min="0" max="10" step="0.05" data-st-attr="rig.intensity" value="${fmt(rig.intensity ?? 1)}"></label>
        ${rig.type === "spot" ? `<label class="stField"><span>Cone angle °</span><input type="number" min="1" max="170" step="1" data-st-attr="rig.cone" value="${fmt(rig.cone || 40)}"></label>` : ""}
        ${rig.type === "point" ? "" : vecField("Aim at", "rig.target", rig.target)}
        <p class="stNote">Shows in the viewport with View › Use scene lights (up to four lights). Exported to glTF as KHR_lights_punctual.</p></div>`;
    } else {
      html += `<div class="stSection"><h4>SHADING</h4><label class="stField"><span>Color</span><input type="color" data-st-attr="color" value="${hexOf(o.color) || "#8fa3b8"}"></label>
        <label class="stField"><span>Metalness</span><input type="number" min="0" max="1" step="0.05" data-st-attr="material.metalness" value="${fmt(m.metalness ?? 0.18)}"></label>
        <label class="stField"><span>Roughness</span><input type="number" min="0" max="1" step="0.05" data-st-attr="material.roughness" value="${fmt(m.roughness ?? 0.4)}"></label>
        <label class="stField"><span>Emission</span><input type="number" min="0" max="2" step="0.05" data-st-attr="material.emission" value="${fmt(m.emission ?? 0)}"></label>
        <label class="stField"><span>Operation</span><select data-st-attr="operation"><option value="add" ${o.operation !== "subtract" ? "selected" : ""}>Add (solid)</option><option value="subtract" ${o.operation === "subtract" ? "selected" : ""}>Cut (subtract)</option></select></label></div>`;
      if (o.primitive === "mesh" && o.mesh) html += `<div class="stSection"><h4>MESH</h4><p class="stNote">${o.mesh.positions.length / 3} vertices · ${o.mesh.indices.length / 3} triangles${o.feature?.type ? " · " + esc(o.feature.type) : ""}${(o.modifiers || []).length ? " · history: " + esc(o.modifiers.map(x => x.type).join(", ")) : ""}</p></div>`;
      html += `<div class="stButtons"><button type="button" data-scene-command="freeze-transforms">FREEZE TRANSFORMS</button><button type="button" data-scene-command="center-pivot">CENTER PIVOT</button></div>`;
    }
    return html;
  }
  function applyAttribute(input) {
    const o = (api()?.selectedObjects?.() || [])[0];
    if (!o) return;
    const key = input.dataset.stAttr, index = input.dataset.stIndex != null ? Number(input.dataset.stIndex) : null;
    const next = clone(o);
    let value = input.type === "checkbox" ? input.checked : input.value;
    const path = key.split(".");
    let holder = next;
    for (let i = 0; i < path.length - 1; i += 1) { if (!holder[path[i]] || typeof holder[path[i]] !== "object") holder[path[i]] = {}; holder = holder[path[i]]; }
    const leaf = path[path.length - 1];
    if (input.type === "color") { const rgb = [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255); value = leaf === "color" && path.length === 1 ? rgb.concat(1) : rgb; }
    else if (input.type === "number") {
      value = Number(value);
      if (!Number.isFinite(value)) return notify(`${key} needs a number.`, true);
      if (key === "dimensions" && value <= 0) return notify("Sizes must be greater than zero.", true);
      if (input.min !== "" && value < Number(input.min)) value = Number(input.min);
      if (input.max !== "" && value > Number(input.max)) value = Number(input.max);
    }
    if (index != null) { const arr = Array.isArray(holder[leaf]) ? holder[leaf].slice() : [0, 0, 0]; arr[index] = value; holder[leaf] = arr; }
    else holder[leaf] = value;
    if (key === "name" && !String(value).trim()) return notify("Names cannot be empty.", true);
    if (path[0] === "material") next.material = Object.assign({ model: "continuum-standard", metalness: 0.18, roughness: 0.4, emission: 0 }, o.material || {}, next.material);
    api().replaceObject(o.id, next, `Attribute Editor · ${o.name}: ${key} updated.`);
  }

  // ----- Lighting tab
  function lightingHtml() {
    const v = viewport(), mode = v?.lightingMode || "default", scene = api()?.scene?.() || [];
    const lights = scene.filter(o => o.primitive === "rig" && o.rig?.kind === "light"), cameras = scene.filter(o => o.primitive === "rig" && o.rig?.kind === "camera");
    const modes = [["default", "DEFAULT"], ["studio", "STUDIO 3-POINT"], ["scene", "SCENE LIGHTS"], ["flat", "FLAT"]];
    return `<div class="stSection"><h4>VIEWPORT LIGHTING</h4><div class="stButtons">${modes.map(([k, l]) => `<button type="button" class="${mode === k ? "active" : ""}" data-scene-command="lighting-${k}">${l}</button>`).join("")}</div>
      <p class="stNote">Default uses a headlight; Studio uses key, fill, and back lights; Scene Lights uses the lights in this project (up to four); Flat shows unlit color.</p>
      <label class="stField"><span>Face normals</span><input type="checkbox" data-st-toggle="normals" ${v?.showFaceNormals ? "checked" : ""}></label></div>
      <div class="stSection"><h4>LIGHTS · ${lights.length}</h4>${lights.map(o => `<div class="stRow" data-st-row="${esc(o.id)}"><span class="stIcon">${iconFor(o)}</span><span class="stName">${esc(o.name)} · ${esc(o.rig.type)} · ${fmt(o.rig.intensity ?? 1)}</span><span></span><span></span></div>`).join("") || `<div class="stEmpty">No lights yet.</div>`}
      <div class="stButtons"><button type="button" data-scene-command="create-light-point">+ POINT</button><button type="button" data-scene-command="create-light-spot">+ SPOT</button><button type="button" data-scene-command="create-light-directional">+ DIRECTIONAL</button></div></div>
      <div class="stSection"><h4>CAMERAS · ${cameras.length}</h4>${cameras.map(o => `<div class="stRow" data-st-row="${esc(o.id)}"><span class="stIcon">${iconFor(o)}</span><span class="stName">${esc(o.name)} · ${fmt(o.rig.fov || 45)}°</span><button type="button" data-st-look="${esc(o.id)}" title="Look through">👁</button><span></span></div>`).join("") || `<div class="stEmpty">No cameras yet.</div>`}
      <div class="stButtons"><button type="button" data-scene-command="create-camera">+ CAMERA FROM VIEW</button></div></div>`;
  }

  // ----- Selection Sets
  const setsKey = () => `continuum.selectionSets.${api()?.projectId?.() || "default"}`;
  function setsHtml() {
    const sets = store.get(setsKey(), []), ids = new Set((api()?.scene?.() || []).map(o => o.id)), selected = api()?.selectedIds?.() || [];
    return `<div class="stSection"><h4>SAVE SELECTION</h4><label class="stField"><span>Set name</span><input id="stSetName" placeholder="e.g. Fasteners"></label><div class="stButtons"><button type="button" data-st-action="save-set" ${selected.length ? "" : "disabled"}>SAVE ${selected.length} SELECTED</button></div></div>
      <div class="stSection"><h4>SETS · ${sets.length}</h4>${sets.map((s, i) => { const live = s.ids.filter(id => ids.has(id)).length; return `<div class="stRow" data-st-set="${i}"><span class="stIcon">⧉</span><span class="stName">${esc(s.name)} · ${live}/${s.ids.length}</span><button type="button" data-st-set-add="${i}" title="Add current selection">+</button><button type="button" data-st-set-delete="${i}" title="Delete set">×</button></div>`; }).join("") || `<div class="stEmpty">No selection sets. Select objects, name the set, and save it.</div>`}
      <p class="stNote">Click a set to select its objects (Shift-click adds). Sets are kept per project in this browser.</p></div>`;
  }

  function bind(root) {
    root.querySelector("#stOutlinerSearch")?.addEventListener("input", e => { outlinerFilter = e.target.value; render(); });
    root.querySelectorAll("[data-st-row]").forEach(row => {
      row.addEventListener("click", e => {
        if (e.target.closest("button,input")) return;
        const id = row.dataset.stRow, current = api().selectedIds();
        const ids = (e.shiftKey || e.ctrlKey || e.metaKey) ? (current.includes(id) ? current.filter(x => x !== id) : current.concat(id)) : [id];
        // Update in place (no re-render) so a following double-click still
        // lands on the same row.
        api().selectIds(ids); holdRender = Date.now() + 600;
        root.querySelectorAll("[data-st-row]").forEach(node => node.classList.toggle("selected", ids.includes(node.dataset.stRow)));
      });
      row.addEventListener("dblclick", e => {
        const nameNode = row.querySelector("[data-st-name]"); if (!nameNode) return;
        const id = row.dataset.stRow, o = api().objectById(id); if (!o) return;
        nameNode.innerHTML = `<input id="stRename" value="${esc(o.name)}">`;
        const input = nameNode.querySelector("input"); input.focus(); input.select();
        const finish = commit => { const value = input.value.trim(); if (commit && value && value !== o.name) api().replaceObject(id, Object.assign(clone(o), { name: value }), `Renamed to ${value}.`); else render(); };
        input.addEventListener("keydown", ev => { if (ev.key === "Enter") finish(true); if (ev.key === "Escape") finish(false); ev.stopPropagation(); });
        input.addEventListener("blur", () => finish(true), { once: true });
      });
    });
    root.querySelectorAll("[data-st-group]").forEach(row => row.addEventListener("click", () => { const g = row.dataset.stGroup; collapsed.has(g) ? collapsed.delete(g) : collapsed.add(g); render(); }));
    root.querySelectorAll("[data-st-visible]").forEach(b => b.addEventListener("click", () => { const o = api().objectById(b.dataset.stVisible); if (o) api().replaceObject(o.id, Object.assign(clone(o), { visible: o.visible === false }), `${o.name} ${o.visible === false ? "shown" : "hidden"}.`); }));
    root.querySelectorAll("[data-st-lock]").forEach(b => b.addEventListener("click", () => { const o = api().objectById(b.dataset.stLock); if (o) api().replaceObject(o.id, Object.assign(clone(o), { locked: !o.locked }), `${o.name} ${o.locked ? "unlocked" : "locked"}.`); }));
    root.querySelectorAll("[data-st-attr]").forEach(input => input.addEventListener("change", () => { try { applyAttribute(input); } catch (e) { notify(e.message, true); } }));
    root.querySelectorAll("[data-st-attr]").forEach(input => input.addEventListener("keydown", e => e.stopPropagation()));
    root.querySelectorAll("[data-scene-command]").forEach(b => b.addEventListener("click", () => run(b.dataset.sceneCommand)));
    root.querySelector("[data-st-toggle='normals']")?.addEventListener("change", e => { viewport()?.setFaceNormals(e.target.checked); render(); });
    root.querySelectorAll("[data-st-look]").forEach(b => b.addEventListener("click", () => { api().selectIds([b.dataset.stLook]); run("look-through"); }));
    root.querySelector("[data-st-action='camera-to-view']")?.addEventListener("click", () => { const o = requireOne()[0], view = viewState(); const next = clone(o); next.position = view.eye; next.rig.target = view.target; api().replaceObject(o.id, next, `${o.name} now matches the current view.`); });
    root.querySelector("[data-st-action='save-set']")?.addEventListener("click", () => {
      const ids = api().selectedIds(); if (!ids.length) return notify("Select objects to save as a set.", true);
      const sets = store.get(setsKey(), []), name = root.querySelector("#stSetName").value.trim() || `Set ${sets.length + 1}`;
      sets.push({ name, ids }); store.set(setsKey(), sets); notify(`Selection set "${name}" saved with ${ids.length} object${ids.length === 1 ? "" : "s"}.`); render();
    });
    root.querySelectorAll("[data-st-set]").forEach(row => row.addEventListener("click", e => {
      if (e.target.closest("button")) return;
      const set = store.get(setsKey(), [])[Number(row.dataset.stSet)]; if (!set) return;
      const live = new Set((api().scene() || []).map(o => o.id)), ids = set.ids.filter(id => live.has(id));
      if (!ids.length) return notify(`"${set.name}" has no objects left in the scene.`, true);
      api().selectIds(e.shiftKey ? Array.from(new Set(api().selectedIds().concat(ids))) : ids); notify(`Selected set "${set.name}" (${ids.length}).`); render();
    }));
    root.querySelectorAll("[data-st-set-add]").forEach(b => b.addEventListener("click", () => { const sets = store.get(setsKey(), []), s = sets[Number(b.dataset.stSetAdd)]; if (!s) return; s.ids = Array.from(new Set(s.ids.concat(api().selectedIds()))); store.set(setsKey(), sets); render(); }));
    root.querySelectorAll("[data-st-set-delete]").forEach(b => b.addEventListener("click", () => { const sets = store.get(setsKey(), []); const [gone] = sets.splice(Number(b.dataset.stSetDelete), 1); store.set(setsKey(), sets); notify(`Deleted selection set "${gone?.name}".`); render(); }));
  }

  // ----- Dialogs
  function dialog(title, body, { small = false, footer = "" } = {}) {
    closeDialog();
    const overlay = doc.createElement("div");
    overlay.className = "stOverlay"; overlay.id = "sceneToolsDialog";
    overlay.innerHTML = `<div class="stDialog ${small ? "small" : ""}" role="dialog" aria-label="${esc(title)}"><header><span>${esc(title)}</span><button type="button" data-st-close aria-label="Close">×</button></header><div class="stBody">${body}</div>${footer ? `<footer><div class="stButtons">${footer}</div></footer>` : ""}</div>`;
    doc.body.appendChild(overlay);
    overlay.addEventListener("click", e => { if (e.target === overlay || e.target.closest("[data-st-close]")) closeDialog(); });
    overlay.addEventListener("keydown", e => { if (e.key === "Escape") closeDialog(); e.stopPropagation(); });
    return overlay;
  }
  function closeDialog() { doc.getElementById("sceneToolsDialog")?.remove(); }

  function textDialog() {
    const d = dialog("CREATE · 3D TEXT", `<label class="stField"><span>Text</span><input id="stText" value="Continuum" maxlength="64"></label>
      <label class="stField"><span>Font</span><select id="stTextFont">${["Arial, Helvetica, sans-serif", "Georgia, serif", "Courier New, monospace", "Impact, sans-serif", "Verdana, sans-serif", "Trebuchet MS, sans-serif"].map(f => `<option value="${esc(f)}">${esc(f.split(",")[0])}</option>`).join("")}</select></label>
      <label class="stField"><span>Bold</span><input id="stTextBold" type="checkbox" checked></label>
      <label class="stField"><span>Italic</span><input id="stTextItalic" type="checkbox"></label>
      <label class="stField"><span>Height mm</span><input id="stTextHeight" type="number" min="1" max="1000" value="20"></label>
      <label class="stField"><span>Depth mm</span><input id="stTextDepth" type="number" min="0.2" max="500" value="4"></label>
      <p class="stNote">The text is traced from the font into closed outlines (holes in letters such as A, O, and B are kept) and extruded into a solid you can boolean, export, and print.</p>`, { small: true, footer: `<button type="button" id="stTextCreate">CREATE TEXT</button>` });
    d.querySelector("#stText").focus();
    d.querySelector("#stTextCreate").addEventListener("click", () => {
      try {
        const text = d.querySelector("#stText").value;
        createText(text, { font: d.querySelector("#stTextFont").value, bold: d.querySelector("#stTextBold").checked, italic: d.querySelector("#stTextItalic").checked, height: Number(d.querySelector("#stTextHeight").value), depth: Number(d.querySelector("#stTextDepth").value) });
        closeDialog();
      } catch (e) { notify(e.message, true); }
    });
  }
  function roundDialog(kind = "round") {
    const rows = requireOne().filter(o => o.primitive !== "rig");
    if (!rows.length) throw new Error("Select a solid object to round.");
    const C = csg(), exactCount = rows.filter(o => (C.EDGED_PRIMITIVES || []).includes(o.primitive)).length;
    const current = rows.find(o => o.edge)?.edge;
    const d = dialog(kind === "chamfer" ? "EDIT MESH · CHAMFER EDGES" : "EDIT MESH · ROUND EDGES", `
      <label class="stField"><span>Edge</span><select id="stEdgeKind"><option value="round">Round (fillet)</option><option value="chamfer">Chamfer (45° cut)</option></select></label>
      <label class="stField"><span>Size mm</span><input id="stEdgeSize" type="number" min="0" step="0.1" value="${esc(current?.size || 2)}"></label>
      <label class="stField"><span>Which edges</span><select id="stEdgeWhich"><option value="outer">Outside edges</option><option value="inner">Inside corners</option><option value="both">Both</option></select></label>
      <label class="stField"><span>Quality</span><select id="stEdgeQuality"><option value="draft">Draft (fast)</option><option value="standard" selected>Standard</option><option value="fine">Fine</option></select></label>
      <p class="stNote">${exactCount ? `Boxes, plates, cylinders, tubes and cones are rounded exactly and stay editable: open this again to change the size, or set 0 to remove it. ` : ""}${exactCount < rows.length ? `Other shapes (boolean results, meshes, imports) are rebuilt with every edge rounded by rolling a ball of this radius over the part, accurate to about a tenth of a millimetre at Standard. This bakes the shape into a mesh; Undo restores it. Chamfer needs a basic shape.` : ""}</p>`, { small: true, footer: `<button type="button" id="stEdgeApply">APPLY</button>` });
    d.querySelector("#stEdgeKind").value = kind;
    d.querySelector("#stEdgeSize").focus();
    d.querySelector("#stEdgeApply").addEventListener("click", () => {
      const options = { kind: d.querySelector("#stEdgeKind").value, size: Number(d.querySelector("#stEdgeSize").value), edges: d.querySelector("#stEdgeWhich").value, quality: d.querySelector("#stEdgeQuality").value };
      try { applyRound(options); closeDialog(); } catch (e) { notify(e.message, true); }
    });
  }
  function applyRound(options) {
    const rows = requireOne().filter(o => o.primitive !== "rig"), C = csg(), F = global.ContinuumFillet;
    if (!rows.length) throw new Error("Select a solid object to round.");
    const results = new Map(), notes = [];
    for (const o of rows) {
      const r = roundObject(o, options, C, F);
      results.set(o.id, r.object);
      if (r.clamped) notes.push(`${o.name} took ${r.size} mm (its largest)`);
    }
    const size = Number(options.size), word = options.kind === "chamfer" ? "Chamfered" : "Rounded";
    const message = size === 0 ? `Removed edge rounding from ${results.size} object${results.size === 1 ? "" : "s"}.` : `${word} ${options.edges === "inner" ? "inside corners" : options.edges === "both" ? "all edges and corners" : "edges"} at ${size} mm on ${results.size} object${results.size === 1 ? "" : "s"}${notes.length ? "; " + notes.join(", ") : ""}.`;
    api().mutateScene(scene => { for (let i = 0; i < scene.length; i += 1) if (results.has(scene[i].id)) scene[i] = results.get(scene[i].id); }, { selection: rows.map(o => o.id), message });
    return Array.from(results.values());
  }
  function createText(text, options = {}) {
    const T = global.ContinuumTextGeometry, C = csg();
    if (!T || !C?.loopsGeometry) throw new Error("3D text needs the text and geometry engines.");
    const loops = T.textOutlines(text, options);
    const geometry = C.loopsGeometry(loops, { depth: options.depth || 4 });
    const position = geometry.position.slice(); position[1] = geometry.dimensions[1] / 2; position[0] = 0;
    const object = { id: api().createId(), name: `Text · ${String(text).trim().slice(0, 24)}`, primitive: "mesh", position, rotation: [0, 0, 0], dimensions: geometry.dimensions, color: [0.85, 0.88, 0.92, 1], visible: true, locked: false, operation: "add", group_id: null, created_from: "scene-text", mesh: geometry.mesh, mesh_hash: geometry.mesh_hash, feature: { type: "text", text: String(text).trim(), font: options.font || "Arial", height_mm: options.height || 20, depth_mm: options.depth || 4, outlines: loops.length }, modifiers: [], material: { model: "continuum-standard", metalness: 0.1, roughness: 0.45, emission: 0 }, source_ids: [] };
    return api().addObject(object, `3D text "${String(text).trim()}" created from ${loops.length} outline${loops.length === 1 ? "" : "s"}.`);
  }

  function saveAsDialog() {
    const current = api()?.projectName?.() || "Continuum Model";
    const d = dialog("FILE · SAVE PROJECT AS", `<label class="stField"><span>New name</span><input id="stSaveAsName" value="${esc(current)} copy"></label><p class="stNote">Creates a new project holding the current working design (all parameters and every scene object, cameras and lights included) as its first reversible version, then opens it. The original project is left unchanged.</p>`, { small: true, footer: `<button type="button" id="stSaveAsGo">SAVE AS</button>` });
    const input = d.querySelector("#stSaveAsName"); input.focus(); input.select();
    d.querySelector("#stSaveAsGo").addEventListener("click", async () => {
      const button = d.querySelector("#stSaveAsGo"); button.disabled = true;
      try { notify("Saving the project under the new name…"); await api().saveProjectAs(input.value); }
      catch (e) { button.disabled = false; notify(e.message, true); }
    });
  }

  function printView() {
    const v = viewport(); if (!v?.snapshot) throw new Error("The 3D viewport is not ready yet.");
    v.render?.();
    const image = v.snapshot("image/png"), scene = api().scene().filter(o => o.visible !== false), name = api().projectName();
    const w = global.open("", "_blank");
    if (!w) throw new Error("The browser blocked the print window. Allow pop-ups for Continuum and try again.");
    const rows = scene.map(o => `<tr><td>${esc(o.name)}</td><td>${esc(o.primitive === "rig" ? o.rig?.kind : o.primitive)}</td><td>${o.primitive === "rig" ? "—" : (o.dimensions || []).map(n => (Math.round(n * 100) / 100)).join(" × ") + " mm"}</td><td>${esc(o.operation === "subtract" ? "cut" : "solid")}</td></tr>`).join("");
    w.document.write(`<!doctype html><html><head><title>${esc(name)} · Print</title><style>body{font:12px Helvetica,Arial,sans-serif;margin:18mm;color:#111}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 10px;color:#555}img{width:100%;border:1px solid #ccc}table{width:100%;border-collapse:collapse;margin-top:10px}td,th{border-bottom:1px solid #ddd;padding:4px;text-align:left}@page{size:auto;margin:12mm}</style></head><body><h1>${esc(name)}</h1><p>Printed ${esc(new Date().toLocaleString())} · ${scene.length} visible object${scene.length === 1 ? "" : "s"} · Continuum</p><img src="${image}" alt="3D view"><table><thead><tr><th>Object</th><th>Type</th><th>Size</th><th>Role</th></tr></thead><tbody>${rows}</tbody></table><script>window.onload=()=>{window.focus();window.print();}<\/script></body></html>`);
    w.document.close();
    notify("Print preview opened with the current 3D view and parts list.");
    return w;
  }

  function applyPrefs(startup = false) {
    const root = doc.documentElement;
    root.style.zoom = prefs.uiScale === 100 ? "" : String(prefs.uiScale / 100);
    root.classList.toggle("continuumReduceMotion", Boolean(prefs.reduceMotion));
    const v = viewport();
    if (v) {
      v.showRigs = prefs.showRigs !== false;
      if (startup) { v.setDisplayMode?.(prefs.startupDisplay); v.setLightingMode?.(prefs.startupLighting); }
      v.requestRender?.();
    }
  }
  function preferencesDialog() {
    const select = (id, value, options) => `<select id="${id}">${options.map(([k, l]) => `<option value="${k}" ${value === k ? "selected" : ""}>${l}</option>`).join("")}</select>`;
    const d = dialog("Preferences", `<div class="stSection"><h4>Interface</h4><label class="stField"><span>Text and button size %</span><input id="stPrefScale" type="number" min="75" max="150" step="5" value="${prefs.uiScale}"></label>
      <label class="stField"><span>Reduce motion</span><input id="stPrefMotion" type="checkbox" ${prefs.reduceMotion ? "checked" : ""}></label>
      <label class="stField"><span>Show tools that are not built yet</span><input id="stPrefPlanned" type="checkbox" ${prefs.showPlanned ? "checked" : ""}></label>
      <label class="stField"><span>Warn on close</span><input id="stPrefWarn" type="checkbox" ${prefs.warnUnsaved ? "checked" : ""}></label></div>
      <div class="stSection"><h4>3D view</h4><label class="stField"><span>Display at start</span>${select("stPrefDisplay", prefs.startupDisplay, [["shaded", "Shaded"], ["wireframe", "Wireframe"], ["shaded-wireframe", "Shaded Wireframe"]])}</label>
      <label class="stField"><span>Lighting at start</span>${select("stPrefLighting", prefs.startupLighting, [["default", "Default"], ["studio", "Studio 3-point"], ["scene", "Scene Lights"], ["flat", "Flat"]])}</label>
      <label class="stField"><span>Show cameras and lights</span><input id="stPrefRigs" type="checkbox" ${prefs.showRigs !== false ? "checked" : ""}></label></div>
      <p class="stNote">These are remembered on this computer. Change keyboard shortcuts in Help › Keyboard shortcuts.</p>`, { small: true, footer: `<button type="button" id="stPrefReset">RESET</button><button type="button" id="stPrefSave">APPLY</button>` });
    d.querySelector("#stPrefSave").addEventListener("click", () => {
      const scale = Math.max(75, Math.min(150, Math.round(Number(d.querySelector("#stPrefScale").value) / 5) * 5 || 100));
      prefs = { uiScale: scale, reduceMotion: d.querySelector("#stPrefMotion").checked, warnUnsaved: d.querySelector("#stPrefWarn").checked, showPlanned: d.querySelector("#stPrefPlanned").checked, startupDisplay: d.querySelector("#stPrefDisplay").value, startupLighting: d.querySelector("#stPrefLighting").value, showRigs: d.querySelector("#stPrefRigs").checked };
      store.set(PREF_KEY, prefs); applyPrefs(false); global.ContinuumProfessionalStudioMenus?.refresh?.(); closeDialog(); notify("Preferences saved.");
    });
    d.querySelector("#stPrefReset").addEventListener("click", () => { prefs = Object.assign({}, DEFAULT_PREFS); store.set(PREF_KEY, prefs); applyPrefs(false); global.ContinuumProfessionalStudioMenus?.refresh?.(); closeDialog(); notify("Preferences are back to how they started."); });
  }

  function shortcutDialog() {
    const menus = global.ContinuumProfessionalStudioMenus;
    if (!menus?.shortcuts) throw new Error("The menu system is not ready yet.");
    const draw = () => {
      const list = menus.shortcuts.list(), filter = (doc.getElementById("stKeyFilter")?.value || "").toLowerCase();
      const counts = new Map(); for (const r of list) if (r.shortcut) { const k = r.profile + "|" + r.normalized; counts.set(k, (counts.get(k) || 0) + 1); }
      const rows = list.filter(r => !filter || r.path.toLowerCase().includes(filter) || r.profileLabel.toLowerCase().includes(filter) || String(r.shortcut).toLowerCase().includes(filter));
      doc.getElementById("stKeyRows").innerHTML = rows.map(r => `<tr><td>${esc(r.profileLabel)}</td><td>${esc(r.path)}</td><td>${r.editable ? "" : `<span class="stKey" title="Tool keys are fixed by the studio">${esc(r.shortcut)} · tool key</span>`}<input ${r.editable ? "" : "hidden"} data-st-key="${esc(r.profile)}" data-st-path="${esc(r.path)}" value="${esc(r.shortcut)}" placeholder="press keys" class="${r.shortcut && counts.get(r.profile + "|" + r.normalized) > 1 ? "conflict" : ""}" title="${r.shortcut && counts.get(r.profile + "|" + r.normalized) > 1 ? "Conflicts with another command in this studio" : ""}"></td><td class="stKey">${esc(r.defaultShortcut || "")}</td></tr>`).join("");
      doc.querySelectorAll("[data-st-key]").forEach(input => {
        input.addEventListener("keydown", e => {
          e.preventDefault(); e.stopPropagation();
          if (e.key === "Escape") return closeDialog();
          if (e.key === "Backspace" || e.key === "Delete") { input.value = ""; save(input); return; }
          if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
          const parts = []; if (e.ctrlKey || e.metaKey) parts.push("Ctrl"); if (e.altKey) parts.push("Alt"); if (e.shiftKey) parts.push("Shift");
          const key = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
          parts.push(key); input.value = parts.join("+"); save(input);
        });
      });
    };
    const save = input => {
      try { menus.shortcuts.set(input.dataset.stKey, input.dataset.stPath, input.value); notify(input.value ? `Shortcut ${input.value} → ${input.dataset.stPath}.` : `Shortcut cleared for ${input.dataset.stPath}.`); draw(); }
      catch (e) { notify(e.message, true); draw(); }
    };
    const d = dialog("Keyboard shortcuts", `<input class="stSearch" id="stKeyFilter" type="search" placeholder="Filter commands, studios, or keys"><p class="stNote">To change one, click its box and press the new keys (Ctrl or Alt plus a key). Backspace clears it. Two tools using the same keys are outlined in red.</p><table class="stTable"><thead><tr><th>Studio</th><th>Command</th><th>Shortcut</th><th>Default</th></tr></thead><tbody id="stKeyRows"></tbody></table>`, { footer: `<button type="button" id="stKeyReset">RESET ALL TO DEFAULTS</button>` });
    d.querySelector("#stKeyFilter").addEventListener("input", draw);
    d.querySelector("#stKeyReset").addEventListener("click", () => { menus.shortcuts.reset(); notify("All shortcuts reset to defaults."); draw(); });
    draw();
  }

  function docsDialog(filter = {}) {
    const menus = global.ContinuumProfessionalStudioMenus;
    const studios = documentationModel(menus?.profiles || {}, filter);
    const body = studios.map(s => `<div class="stDocStudio">${esc(s.label)}${filter.set ? " · " + esc(filter.set) : ""} — ${s.implemented} working, ${s.planned} not built yet</div>${s.sections.filter(sec => sec.rows.length).map(sec => `<div class="stDocSection">${esc(sec.title.toUpperCase())}</div><table class="stTable stDocTable"><tbody>${sec.rows.map(r => `<tr class="${r.status === "implemented" ? "" : "planned"}"><td>${esc(r.label)}</td><td class="stKey">${esc(r.shortcut)}</td><td>${r.status === "implemented" ? "Working" : "Planned"}${r.detail ? " · " + esc(r.detail) : ""}</td></tr>`).join("")}</tbody></table>`).join("")}`).join("");
    const d = dialog("Every tool", `<input class="stSearch" id="stDocFilter" type="search" placeholder="Search commands">${body || `<div class="stEmpty">No documentation.</div>`}`);
    d.querySelector("#stDocFilter").addEventListener("input", e => { const q = e.target.value.toLowerCase(); d.querySelectorAll(".stTable tr").forEach(tr => { tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? "" : "none"; }); });
  }

  // ----- Commands
  function addRig(object, message) { const added = api().addObject(object, message); openPanel("attributes"); return added; }
  // Apply transform(o) to every selected object as one undoable edit.
  function replaceSelected(transform, message) {
    const rows = requireOne(), updates = new Map();
    for (const o of rows) { const result = transform(o); if (result) updates.set(o.id, result); }
    if (updates.size) api().mutateScene(scene => { for (let i = 0; i < scene.length; i += 1) if (updates.has(scene[i].id)) scene[i] = updates.get(scene[i].id); }, { selection: rows.map(o => o.id), message: typeof message === "function" ? message(updates.size) : message });
    return updates.size;
  }
  const COMMANDS = {
    "create-camera": () => { const view = viewState(); return addRig(cameraFromView(view, api().createId(), nextName("Camera")), "Camera created from the current view. Select it and use Look Through to return to this angle."); },
    "create-light": () => COMMANDS["create-light-point"](),
    "create-light-point": () => addRig(lightRig("point", api().createId(), nextName("Point Light")), "Point light created. Set View › Lighting to Scene Lights to see it."),
    "create-light-spot": () => addRig(lightRig("spot", api().createId(), nextName("Spot Light"), [70, 150, 90]), "Spot light created, aimed at the origin."),
    "create-light-directional": () => addRig(lightRig("directional", api().createId(), nextName("Directional Light")), "Directional (sun) light created."),
    "look-through": () => {
      const cam = requireOne().find(o => o.primitive === "rig" && o.rig?.kind === "camera");
      if (!cam) throw new Error("Select a camera to look through.");
      viewport().lookThrough(cam); notify(`Looking through ${cam.name} (${cam.rig.fov || 45}° field of view). Orbit to leave the camera view.`);
    },
    "lighting-default": () => setLighting("default"), "lighting-studio": () => setLighting("studio"), "lighting-scene": () => setLighting("scene"), "lighting-flat": () => setLighting("flat"),
    "lighting-panel": () => openPanel("lighting"),
    "face-normals": () => { const on = viewport().setFaceNormals(!viewport().showFaceNormals); notify(on ? "Face normals shown (selection, or every object when nothing is selected)." : "Face normals hidden."); render(); },
    outliner: () => openPanel("outliner"),
    "attribute-editor": () => openPanel("attributes"),
    "selection-sets": () => openPanel("sets"),
    "select-similar": () => selectSimilar("type"), "select-similar-size": () => selectSimilar("size"), "select-similar-color": () => selectSimilar("color"),
    "freeze-transforms": () => {
      const n = replaceSelected(o => o.primitive === "rig" ? null : freezeTransforms(o, csg()), k => `Froze transforms on ${k} object${k === 1 ? "" : "s"}: rotation is now 0,0,0 and the shape is unchanged.`);
      if (!n) notify("Cameras and lights have no transforms to freeze.", true);
    },
    "center-pivot": () => {
      const n = replaceSelected(o => { if (o.primitive === "rig") return null; const r = centerPivot(o, csg()); return r.changed ? r.object : null; }, k => `Centered the pivot on ${k} object${k === 1 ? "" : "s"}.`);
      if (!n) notify("The pivot is already at the center of the selected geometry.");
    },
    "combine-meshes": () => {
      const combined = combineMeshes(requireOne(), csg(), api().createId()), ids = new Set(combined.source_ids);
      api().mutateScene(scene => scene.filter(o => !ids.has(o.id)).concat([combined]), { selection: [combined.id], message: `Combined ${ids.size} objects into one mesh (${combined.mesh.indices.length / 3} triangles). Separate Shells splits it again; Undo restores the originals.` });
      return combined;
    },
    "round-edges": () => roundDialog("round"),
    "chamfer-edges": () => roundDialog("chamfer"),
    "text-object": () => textDialog(),
    "save-as": () => saveAsDialog(),
    print: () => printView(),
    preferences: () => preferencesDialog(),
    "shortcut-editor": () => shortcutDialog(),
    docs: () => docsDialog({ profile: "main-3d" }),
    "docs-all": () => docsDialog({}),
    "docs-rigging": () => docsDialog({ profile: "main-3d", set: "Rigging" }),
    "docs-animation": () => docsDialog({ profile: "main-3d", set: "Animation" }),
    "docs-fx": () => docsDialog({ profile: "main-3d", set: "FX" }),
    "docs-rendering": () => docsDialog({ profile: "main-3d", set: "Rendering" }),
    "docs-drawing": () => docsDialog({ profile: "drawing" }),
    "docs-sketch": () => docsDialog({ profile: "sketch" }),
    "docs-blueprint": () => docsDialog({ profile: "blueprint" }),
    "docs-scan": () => docsDialog({ profile: "scan" }),
    "docs-image-forge": () => docsDialog({ profile: "image-forge" })
  };
  function setLighting(mode) { const applied = viewport().setLightingMode(mode); const lights = (api().scene() || []).filter(o => o.primitive === "rig" && o.rig?.kind === "light" && o.visible !== false).length; notify(`Viewport lighting: ${({ default: "Default", studio: "Studio three-point", scene: `Scene Lights (${Math.min(4, lights)} active${lights > 4 ? `, first 4 of ${lights}` : ""})`, flat: "Flat" })[applied]}.`); render(); }
  function selectSimilar(mode) { const ids = similarIds(api().scene(), api().selectedObjects(), mode); api().selectIds(ids); notify(`Select Similar (${mode}): ${ids.length} object${ids.length === 1 ? "" : "s"} selected.`); render(); }

  function run(name) {
    const command = COMMANDS[name];
    if (!command) throw new Error(`Unknown scene command "${name}".`);
    try { return command(); }
    catch (error) { notify(error.message || String(error), true); return undefined; }
  }

  function installTriggers() {
    if (doc.getElementById("sceneCommandTriggers")) return;
    const holder = doc.createElement("div"); holder.id = "sceneCommandTriggers"; holder.hidden = true;
    holder.innerHTML = Object.keys(COMMANDS).map(name => `<button type="button" data-scene-command="${name}"></button>`).join("");
    doc.body.appendChild(holder);
    holder.querySelectorAll("[data-scene-command]").forEach(b => b.addEventListener("click", () => run(b.dataset.sceneCommand)));
  }

  function boot() {
    injectStyles(); installTriggers(); panel();
    let tries = 0;
    const wait = () => { if (viewport()) { applyPrefs(true); return; } if (++tries < 100) global.setTimeout(wait, 100); };
    wait();
    // Keep the open panel in sync with selection and scene edits.
    let last = "";
    global.setInterval(() => { if (!isOpen() || Date.now() < holdRender) return; const sig = JSON.stringify([api()?.selectedIds?.(), (api()?.scene?.() || []).map(o => [o.id, o.name, o.visible, o.locked, o.position, o.rotation, o.dimensions, o.color, o.material, o.rig, o.group_id]), viewport()?.lightingMode]); if (sig !== last) { last = sig; const editing = doc.activeElement?.closest?.("#sceneToolsPanel input,#sceneToolsPanel select"); if (!editing) render(); } }, 400);
    global.addEventListener("beforeunload", e => { if (prefs.warnUnsaved && global.CONTINUUM_HAS_UNSAVED?.()) { e.preventDefault(); e.returnValue = ""; } });
  }

  global.ContinuumSceneTools = Object.assign({}, PURE, { applyRound, run, commands: () => Object.keys(COMMANDS), openPanel, closePanel, createText, preferences: () => clone(prefs), applyPrefs });
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot, { once: true }); else boot();
})(typeof window !== "undefined" ? window : globalThis);
