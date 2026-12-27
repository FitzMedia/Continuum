"use strict";
// Rigging workspace (Maya-class): Joint Tool, humanoid skeleton, Orient
// Joint, IK handles with pole vectors, Bind Skin with automatic weights,
// Paint / Mirror / Copy / Prune Skin Weights, Blend Shapes, Clusters,
// Parent / Point / Orient / Aim / Scale constraints, control curves, Set
// Driven Key, the rig hierarchy, and character sets. All rig data lives on
// scene objects; ContinuumRigKernel evaluates it every frame.
(function continuumRigStudio(global) {
  const doc = global.document;
  const R = global.ContinuumRigKernel, K = global.ContinuumAnimationKernel;
  if (!doc || !R || !K) return;
  const api = () => global.ContinuumCreatorAPI;
  const viewport = () => api()?.viewport?.();
  const notify = (message, error = false) => api()?.notify?.(message, error);
  const clone = value => JSON.parse(JSON.stringify(value));
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const scene = () => api()?.scene?.() || [];
  const selected = () => (api()?.selectedObjects?.() || []).filter(o => !K.isSettings(o));
  // Selection in click order (the viewport keeps insertion order).
  const selectedOrdered = () => { const map = new Map(scene().map(o => [o.id, o])); return (api()?.selectedIds?.() || []).map(id => map.get(id)).filter(Boolean); };
  const isJoint = o => R.isKind(o, "joint");
  const isMesh = o => o?.primitive === "mesh" && o.mesh;
  const displayed = () => viewport()?.creatorScene || [];
  const shownOf = id => displayed().find(o => o.id === id);

  let tab = "skeleton", jointTool = null, paint = null, maintainOffset = true;
  const sdk = { driver: null, driverCh: "tx", driven: [], drivenChs: ["tx"] };

  function mutate(fn, message, selection) { api().mutateScene(fn, { message, selection }); api().refreshViewport?.(); render(); }
  function nameFor(base) { const names = new Set(scene().map(o => o.name)); let i = 1; while (names.has(`${base}${i}`)) i += 1; return `${base}${i}`; }
  function descendants(joints, rootIds) { const out = new Set(rootIds); let grew = true; while (grew) { grew = false; for (const j of joints) if (!out.has(j.id) && out.has(j.rig?.parent)) { out.add(j.id); grew = true; } } return out; }
  function skeletonOf(ids) { const joints = scene().filter(isJoint), map = new Map(joints.map(j => [j.id, j])); const roots = ids.map(id => { let j = map.get(id), g = 0; while (j && map.get(j.rig?.parent) && g++ < 256) j = map.get(j.rig.parent); return j?.id; }).filter(Boolean); return descendants(joints, roots); }
  const rigObject = (kind, name, position, rig, extra = {}) => Object.assign({ id: api().createId(), name, primitive: "rig", position: position.map(Number), rotation: [0, 0, 0], dimensions: [8, 8, 8], color: [1, 1, 1, 1], visible: true, locked: false, operation: "add", group_id: null, created_from: "rig-" + kind, mesh_hash: "", mesh: null, feature: null, modifiers: [], material: null, source_ids: [], rig: Object.assign({ kind }, rig) }, extra);

  // ---------- Joint Tool ------------------------------------------------------
  function planePoint(event) {
    const v = viewport(); const ray = v?.canvasRay?.(event.clientX, event.clientY); if (!ray) return null;
    const n = [v.eye[0] - v.camera.target[0], v.eye[1] - v.camera.target[1], v.eye[2] - v.camera.target[2]], c = v.camera.target;
    const denom = n[0] * ray.direction[0] + n[1] * ray.direction[1] + n[2] * ray.direction[2]; if (Math.abs(denom) < 1e-9) return null;
    const t = ((c[0] - ray.origin[0]) * n[0] + (c[1] - ray.origin[1]) * n[1] + (c[2] - ray.origin[2]) * n[2]) / denom;
    const snap = x => Math.round(x * 2) / 2;
    return [0, 1, 2].map(i => snap(ray.origin[i] + ray.direction[i] * t));
  }
  function startJointTool() {
    const sel = selected().find(isJoint);
    jointTool = { parent: sel ? sel.id : null, count: 0 };
    notify("Joint Tool: click in the view to place joints (each new joint is a child of the last). Press Enter or Esc to finish.");
    render();
  }
  function endJointTool(message = true) { if (!jointTool) return; const n = jointTool.count; jointTool = null; if (message) notify(n ? `Joint Tool finished: ${n} joint${n === 1 ? "" : "s"} created.` : "Joint Tool closed."); render(); }
  function jointClick(event) {
    if (!jointTool || event.button !== 0) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const p = planePoint(event); if (!p) return;
    const j = R.joint(api().createId(), nameFor("joint"), p, jointTool.parent);
    api().addObject(j, `Placed ${j.name}${jointTool.parent ? " as a child of the previous joint" : " (root)"}.`);
    jointTool.parent = j.id; jointTool.count += 1;
  }

  // ---------- Skeleton commands ----------------------------------------------
  function createHumanoid() {
    const meshes = selected().filter(o => o.primitive !== "rig");
    let bounds = { min: [-35, 0, -10], max: [35, 170, 10] };
    if (meshes.length) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const o of meshes) for (let a = 0; a < 3; a += 1) { min[a] = Math.min(min[a], o.position[a] - o.dimensions[a] / 2); max[a] = Math.max(max[a], o.position[a] + o.dimensions[a] / 2); }
      bounds = { min, max };
    }
    const joints = R.humanoidSkeleton(bounds, () => api().createId());
    const byName = n => joints.find(j => j.name === n);
    const handles = [];
    for (const side of ["Left", "Right"]) {
      for (const [a, b, c, poleDir] of [[`${side}UpLeg`, `${side}Leg`, `${side}Foot`, [0, 0, 1]], [`${side}Arm`, `${side}ForeArm`, `${side}Hand`, [0, 0, -1]]]) {
        const s = byName(a), m = byName(b), e = byName(c), L = Math.hypot(...m.position.map((v, i) => v - s.position[i]));
        handles.push(rigObject("ik", `${side}${b === `${side}Leg` ? "Leg" : "Arm"}_IK`, e.position, { start: s.id, end: e.id, pole: m.position.map((v, i) => v + poleDir[i] * L * 1.5) }));
      }
    }
    mutate(list => { list.push(...joints, ...handles); }, `Humanoid skeleton: ${joints.length} joints with leg and arm IK, fitted to ${meshes.length ? "the selection" : "a 170 mm figure"}. Select the mesh and joints, then Skin › Bind Skin.`, [joints[0].id]);
  }
  function createIk() {
    const sel = selectedOrdered().filter(isJoint);
    const joints = scene().filter(isJoint), map = new Map(joints.map(j => [j.id, j]));
    let start, end;
    if (sel.length >= 2) { start = sel[0]; end = sel[sel.length - 1]; }
    else if (sel.length === 1) { end = sel[0]; start = map.get(map.get(end.rig.parent)?.rig?.parent) || map.get(end.rig.parent); }
    if (!start || !end) throw new Error("Select a start joint and an end joint (or just the end joint of a two-bone chain).");
    const chain = R.chainBetween(joints, start.id, end.id) || R.chainBetween(joints, end.id, start.id);
    if (!chain) throw new Error("The two joints are not in one parent-child chain.");
    const [s, e] = R.chainBetween(joints, start.id, end.id) ? [start, end] : [end, start];
    const shown = id => shownOf(id)?.position || map.get(id).position;
    let pole = null;
    if (chain.length >= 3) { const a = shown(chain[0]), m = shown(chain[1]), c = shown(chain[chain.length - 1]), mid = a.map((v, i) => (v + c[i]) / 2), d = m.map((v, i) => v - mid[i]), L = Math.hypot(...d); pole = L > 1e-6 ? m.map((v, i) => v + d[i] / L * Math.hypot(...a.map((x, k) => x - c[k])) * 0.75) : m.map((v, i) => v + [0, 0, 30][i]); }
    const h = rigObject("ik", nameFor("ikHandle"), shown(e.id), { start: s.id, end: e.id, pole });
    mutate(list => list.push(h), `IK handle on ${chain.length} joints (${s.name} → ${e.name}). Move the handle to pose the chain${pole ? "; the pole vector sets the bend direction" : ""}.`, [h.id]);
  }
  function orientJoint() {
    const ids = (selected().filter(isJoint).length ? selected().filter(isJoint) : scene().filter(isJoint)).map(j => j.id);
    if (!ids.length) throw new Error("There are no joints to orient.");
    const bound = scene().filter(o => o.skin?.joints?.some(id => ids.includes(id)));
    if (bound.length) throw new Error(`Unbind ${bound.map(o => o.name).join(", ")} before orienting its joints (the bind pose depends on them).`);
    const orients = R.orientJoints(scene(), ids);
    mutate(list => { for (const o of list) if (isJoint(o) && orients.has(o.id)) { o.rig.orient = orients.get(o.id); if (ids.includes(o.id)) o.rotation = [0, 0, 0]; } }, `Oriented ${ids.length} joint${ids.length === 1 ? "" : "s"}: +X aims down each bone, +Y up.`);
  }

  // ---------- Skin --------------------------------------------------------------
  function editableMesh(o) {
    if (isMesh(o) && !(o.rotation || []).some(v => Number(v))) return o;
    const tools = global.ContinuumSceneTools, C = api().mechanical?.() || global.ContinuumCSG;
    if (!tools?.freezeTransforms) throw new Error("Make the mesh editable first.");
    const out = tools.freezeTransforms(o, C); out.id = o.id; return out;
  }
  function bindSkin() {
    const sel = selectedOrdered();
    const meshes = sel.filter(o => o.primitive !== "rig"), joints = sel.filter(isJoint);
    if (!meshes.length || !joints.length) throw new Error("Select the mesh and at least one joint of its skeleton, then Bind Skin.");
    const ids = Array.from(skeletonOf(joints.map(j => j.id)));
    const sceneNow = scene(), bound = [];
    for (const m of meshes) { const mesh = editableMesh(m); mesh.skin = R.bindSkin(mesh, sceneNow, ids, { maxInfluences: Number(doc.getElementById("rigMaxInf")?.value) || 4 }); bound.push(mesh); }
    mutate(list => { for (const m of bound) { const i = list.findIndex(o => o.id === m.id); if (i >= 0) list[i] = m; } }, `Bound ${bound.length} mesh${bound.length === 1 ? "" : "es"} to ${ids.length} joints with automatic weights. Pose the joints or move IK handles to deform.`);
  }
  const skinned = () => { const m = selected().find(o => o.skin); if (!m) throw new Error("Select a skinned mesh."); return m; };
  function unbind() { const ids = selected().filter(o => o.skin).map(o => o.id); if (!ids.length) throw new Error("Select a skinned mesh."); mutate(list => { for (const o of list) if (ids.includes(o.id)) delete o.skin; }, `Unbound ${ids.length} mesh${ids.length === 1 ? "" : "es"}; they return to their bind shape.`); }
  function mirrorWeights() { const m = skinned(); const copy = clone(m); const n = R.mirrorWeights(copy, scene().filter(isJoint), R.restFrames(scene()), doc.getElementById("rigMirrorDir")?.value || "+x-to-x"); mutate(list => { const i = list.findIndex(o => o.id === m.id); list[i] = copy; }, `Mirrored skin weights on ${n} vertices across X.`); }
  function copyWeights() { const sel = selectedOrdered().filter(o => o.primitive === "mesh"); const source = sel.find(o => o.skin), target = sel.find(o => o !== source); if (!source || !target) throw new Error("Select the skinned source mesh, then the target mesh."); const t = editableMesh(target); t.skin = R.copyWeights(source, t); mutate(list => { const i = list.findIndex(o => o.id === target.id); list[i] = t; }, `Copied skin weights from ${source.name} to ${target.name} (closest point).`); }
  function pruneWeights() { const m = skinned(), copy = clone(m), threshold = Number(doc.getElementById("rigPrune")?.value) || 0.01; const n = R.pruneWeights(copy.skin, threshold); mutate(list => { const i = list.findIndex(o => o.id === m.id); list[i] = copy; }, `Pruned ${n} influence${n === 1 ? "" : "s"} below ${threshold}.`); }

  // Paint Skin Weights: a screen-space brush over the projected vertices.
  function startPaint() {
    const m = skinned();
    paint = { mesh: m.id, joint: 0, mode: "add", value: 0.25, radius: 40 };
    tab = "skin"; openPanel();
    buildOverlay(); drawOverlay();
    notify("Paint Skin Weights: pick an influence, then drag over the mesh. White = full weight. Press Esc to stop.");
  }
  function stopPaint() { paint = null; doc.getElementById("rigPaintOverlay")?.remove(); render(); }
  function buildOverlay() {
    const host = doc.getElementById("viewportWrap"); if (!host || doc.getElementById("rigPaintOverlay")) return;
    const c = doc.createElement("canvas"); c.id = "rigPaintOverlay"; c.style.cssText = "position:absolute;inset:0;width:100%;height:100%;z-index:25;cursor:crosshair";
    host.appendChild(c);
    let down = false, last = 0;
    c.addEventListener("pointerdown", e => { if (e.button !== 0) return; down = true; c.setPointerCapture(e.pointerId); api().mutateScene(() => {}, {}); stroke(e); });
    c.addEventListener("pointermove", e => { paintCursor = [e.clientX, e.clientY]; if (down && performance.now() - last > 30) { last = performance.now(); stroke(e); } else drawOverlay(); });
    c.addEventListener("pointerup", () => { down = false; });
    c.addEventListener("wheel", e => { if (!paint) return; e.preventDefault(); paint.radius = Math.max(5, Math.min(300, paint.radius * (e.deltaY > 0 ? 0.9 : 1.1))); drawOverlay(); render(); }, { passive: false });
  }
  let paintCursor = null;
  function projected(mesh) {
    const v = viewport(), m = v.viewProj, rect = v.canvas.getBoundingClientRect(), shown = shownOf(mesh.id) || mesh;
    const world = R.worldVertices(shown);
    return world.map(p => { const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]; return w > 0 ? [rect.left + (x / w * 0.5 + 0.5) * rect.width, rect.top + (1 - (y / w * 0.5 + 0.5)) * rect.height] : null; });
  }
  function stroke(e) {
    if (!paint) return;
    const mesh = scene().find(o => o.id === paint.mesh); if (!mesh?.skin) return stopPaint();
    const pts = projected(mesh), next = clone(mesh), r2 = paint.radius * paint.radius;
    let n = 0;
    pts.forEach((p, i) => {
      if (!p) return; const d2 = (p[0] - e.clientX) ** 2 + (p[1] - e.clientY) ** 2; if (d2 > r2) return;
      const falloff = 1 - Math.sqrt(d2) / paint.radius, row = next.skin.weights[i] || [], cur = R.weightOf(row, paint.joint);
      let target = cur;
      if (paint.mode === "add") target = cur + paint.value * falloff;
      else if (paint.mode === "subtract") target = cur - paint.value * falloff;
      else if (paint.mode === "replace") target = cur + (paint.value - cur) * falloff;
      else { let s = 0, c = 0; pts.forEach((q, k) => { if (q && (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 < r2 * 0.25) { s += R.weightOf(mesh.skin.weights[k] || [], paint.joint); c += 1; } }); target = cur + ((c ? s / c : cur) - cur) * falloff; }
      next.skin.weights[i] = R.setWeight(row, paint.joint, target); n += 1;
    });
    if (n) api().mutateScene(list => { const i = list.findIndex(o => o.id === next.id); list[i] = next; }, { recordHistory: false });
    api().refreshViewport?.(); drawOverlay();
  }
  function drawOverlay() {
    const c = doc.getElementById("rigPaintOverlay"); if (!c || !paint) return;
    const r = c.getBoundingClientRect(), dpr = global.devicePixelRatio || 1; c.width = r.width * dpr; c.height = r.height * dpr;
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, r.width, r.height);
    const mesh = scene().find(o => o.id === paint.mesh); if (!mesh?.skin) return;
    projected(mesh).forEach((p, i) => { if (!p) return; const w = R.weightOf(mesh.skin.weights[i] || [], paint.joint); g.fillStyle = `rgb(${Math.round(40 + 215 * w)},${Math.round(40 + 215 * w)},${Math.round(60 + 195 * w)})`; g.fillRect(p[0] - r.left - 2, p[1] - r.top - 2, 4, 4); });
    if (paintCursor) { g.strokeStyle = "#ffd84a"; g.beginPath(); g.arc(paintCursor[0] - r.left, paintCursor[1] - r.top, paint.radius, 0, Math.PI * 2); g.stroke(); }
  }

  // ---------- Deformers -------------------------------------------------------
  function blendShape() {
    const sel = selectedOrdered().filter(o => o.primitive === "mesh" && o.mesh);
    if (sel.length < 2) throw new Error("Select the target shapes, then the base mesh last (all with the same vertex count).");
    const base = sel[sel.length - 1], targets = sel.slice(0, -1);
    const n = base.mesh.positions.length;
    const bad = targets.filter(t => t.mesh.positions.length !== n);
    if (bad.length) throw new Error(`${bad.map(t => t.name).join(", ")} ${bad.length === 1 ? "has" : "have"} a different vertex count from ${base.name}.`);
    const next = clone(base);
    next.blendShape = next.blendShape || { targets: [], weights: {} };
    for (const t of targets) {
      const world = R.worldVertices(t), deltas = [];
      world.forEach((w, i) => { const l = R.toLocal(base, w); for (let a = 0; a < 3; a += 1) deltas.push(l[a] - base.mesh.positions[i * 3 + a]); });
      let name = t.name.replace(/[^A-Za-z0-9_]/g, "_") || "target"; while (next.blendShape.targets.some(x => x.name === name)) name += "_";
      next.blendShape.targets.push({ name, deltas: deltas.map(v => Math.round(v * 1e6) / 1e6) });
      next.blendShape.weights[name] = 0;
    }
    const hide = new Set(targets.map(t => t.id));
    tab = "deform";
    mutate(list => { for (let i = 0; i < list.length; i += 1) { if (list[i].id === base.id) list[i] = next; else if (hide.has(list[i].id)) list[i].visible = false; } }, `Blend shape on ${base.name}: ${targets.length} target${targets.length === 1 ? "" : "s"} (targets hidden). Set weights in Rig › Deform and key them for animation.`, [base.id]);
    openPanel();
  }
  function setBlendWeight(id, name, value, key) {
    mutate(list => { const o = list.find(x => x.id === id); if (!o?.blendShape) return; o.blendShape.weights[name] = Number(value); if (key) { const t = global.ContinuumAnimation?.time?.() ?? 1; K.setKeys(o, t, { channels: ["bs:" + name], values: { ["bs:" + name]: Number(value) } }); } }, key ? `Keyed ${name} = ${value}.` : undefined);
  }
  function cluster() {
    const m = selected().find(isMesh); if (!m) throw new Error("Select an editable mesh to add a cluster to.");
    const world = R.worldVertices(m), center = [0, 1, 2].map(a => world.reduce((s, p) => s + p[a], 0) / world.length);
    const radius = Number(doc.getElementById("rigClusterRadius")?.value) || 0, weights = {};
    world.forEach((p, i) => { if (!radius) { weights[i] = 1; return; } const d = Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2]); if (d < radius) { const t = d / radius; weights[i] = Math.round((1 - t * t * (3 - 2 * t)) * 1e4) / 1e4; } });
    const h = rigObject("cluster", nameFor("cluster"), center, { mesh: m.id, weights, rest: { position: center.slice(), rotation: [0, 0, 0], dimensions: [8, 8, 8] } });
    mutate(list => list.push(h), `Cluster on ${m.name} (${Object.keys(weights).length} vertices${radius ? `, ${radius} mm soft radius` : ""}). Move, rotate, or scale the handle to deform.`, [h.id]);
  }

  // ---------- Constraints ------------------------------------------------------
  function constrain(type) {
    const sel = selectedOrdered();
    if (sel.length < 2) throw new Error("Select the target object(s) first and the object to constrain last.");
    const driven = sel[sel.length - 1], targets = sel.slice(0, -1);
    const shown = o => Object.assign({}, o, shownOf(o.id) || {});
    const c = { type, targets: targets.map(t => ({ id: t.id, weight: 1 })), offset: maintainOffset ? R.constraintOffset(type, shown(driven), targets.map(shown)) : {} };
    if (type === "aim") { c.aim = [1, 0, 0]; c.up = [0, 1, 0]; }
    mutate(list => { const o = list.find(x => x.id === driven.id); o.constraints = (o.constraints || []).filter(x => x.type !== type).concat([c]); }, `${type[0].toUpperCase() + type.slice(1)} constraint: ${driven.name} follows ${targets.map(t => t.name).join(", ")}${maintainOffset ? " (offset kept)" : ""}.`, [driven.id]);
  }
  function removeConstraints() { const ids = selected().filter(o => o.constraints?.length).map(o => o.id); if (!ids.length) throw new Error("The selection has no constraints."); mutate(list => { for (const o of list) if (ids.includes(o.id)) delete o.constraints; }, `Removed constraints from ${ids.length} object${ids.length === 1 ? "" : "s"}.`); }

  // ---------- Controls, driven keys, character sets --------------------------
  function controlCurves() {
    const joints = selected().filter(isJoint), added = [], updates = new Map();
    if (!joints.length) { const c = rigObject("control", nameFor("ctrl"), [0, 0, 0], { shape: "circle", radius: 15 }); mutate(list => list.push(c), "Control curve created at the origin.", [c.id]); return; }
    const all = scene().filter(isJoint);
    for (const j of joints) {
      const s = shownOf(j.id) || j, kid = all.find(k => k.rig?.parent === j.id), kidP = kid ? (shownOf(kid.id) || kid).position : null;
      const radius = kidP ? Math.max(4, Math.hypot(...kidP.map((v, i) => v - s.position[i])) * 0.45) : 8;
      const c = rigObject("control", `${j.name}_ctrl`, s.position, { shape: "circle", radius: Math.round(radius * 10) / 10 }, { rotation: (s.rotation || [0, 0, 0]).map(v => Math.round(v * 1000) / 1000) });
      added.push(c);
      const cons = [{ type: "orient", targets: [{ id: c.id, weight: 1 }], offset: R.constraintOffset("orient", s, [c]) }];
      if (!j.rig?.parent) cons.push({ type: "point", targets: [{ id: c.id, weight: 1 }], offset: R.constraintOffset("point", s, [c]) });
      updates.set(j.id, cons);
    }
    mutate(list => { list.push(...added); for (const o of list) if (updates.has(o.id)) o.constraints = (o.constraints || []).filter(c => !["orient", "point"].includes(c.type)).concat(updates.get(o.id)); }, `${added.length} control curve${added.length === 1 ? "" : "s"} created; each joint follows its control's rotation${updates.size && joints.some(j => !j.rig?.parent) ? " (root also follows position)" : ""}.`, added.map(c => c.id));
  }
  function sdkKey() {
    if (!sdk.driver) throw new Error("Load a driver first.");
    if (!sdk.driven.length || !sdk.drivenChs.length) throw new Error("Load the driven objects and choose their channels.");
    const map = new Map(displayed().map(o => [o.id, o])), driver = map.get(sdk.driver) || scene().find(o => o.id === sdk.driver);
    const x = K.getValue(driver, sdk.driverCh);
    let n = 0;
    mutate(list => {
      for (const o of list) {
        if (!sdk.driven.includes(o.id)) continue;
        o.drivenKeys = o.drivenKeys || [];
        for (const ch of sdk.drivenChs) {
          if (!K.channelsFor(o).includes(ch)) continue;
          let d = o.drivenKeys.find(k => k.driver.id === sdk.driver && k.driver.ch === sdk.driverCh && k.ch === ch);
          if (!d) { d = { driver: { id: sdk.driver, ch: sdk.driverCh }, ch, keys: [] }; o.drivenKeys.push(d); }
          const v = K.getValue(o, ch), existing = d.keys.find(k => Math.abs(k.t - x) < 1e-6);
          if (existing) existing.v = v; else d.keys.push({ t: x, v });
          d.keys.sort((a, b) => a.t - b.t); n += 1;
        }
      }
    }, undefined);
    notify(`Set Driven Key: ${n} key${n === 1 ? "" : "s"} at ${K.channelLabel(sdk.driverCh)} = ${Math.round(x * 1000) / 1000} on the driver.`);
  }
  function animSettings() { return K.settingsOf(scene()); }
  function saveAnimSettings(s, message) { mutate(list => { const i = list.findIndex(K.isSettings), node = K.settingsObject(s); if (i >= 0) list[i] = node; else list.push(node); }, message); }
  function characterSet() {
    const ids = selected().map(o => o.id); if (!ids.length) throw new Error("Select the objects for the character set.");
    const s = animSettings(); s.characterSets = s.characterSets || [];
    const name = (doc.getElementById("rigCharName")?.value || "").trim() || `Character${s.characterSets.length + 1}`;
    s.characterSets.push({ name, ids }); s.activeCharacterSet = name;
    saveAnimSettings(s, `Character set "${name}" (${ids.length} objects) is active: Set Key keys all of its members.`);
  }

  // ---------- Panel -------------------------------------------------------------
  const css = `
#rigPanel{width:340px;max-height:min(680px,calc(100vh - 120px))}
#rigPanel .floatingToolBody{display:flex;flex-direction:column;gap:8px;overflow:auto}
.rgTabs{display:flex;gap:3px;flex-wrap:wrap}
.rgTabs button,.rgButtons button{font-family:inherit;font-size:12px;font-weight:600;letter-spacing:.07em;padding:6px 6px;border:1px solid rgb(var(--accent-rgb) / 0.3);background:rgb(var(--bg3-rgb) / 0.85);color:var(--text);border-radius:3px;cursor:pointer;flex:1 1 auto}
.rgTabs button.active,.rgButtons button.active{background:rgb(var(--accent-rgb) / 0.32);border-color:rgb(var(--accent-rgb))}
.rgSection{border-top:1px solid rgba(255,255,255,.07);padding-top:7px;display:flex;flex-direction:column;gap:5px}
.rgSection h4{margin:0;font-family:inherit;font-size:12px;font-weight:600;letter-spacing:.12em;color:rgb(var(--accent-rgb))}
.rgButtons{display:flex;flex-wrap:wrap;gap:4px}
.rgField{display:grid;grid-template-columns:96px 1fr;gap:6px;align-items:center;font-size:12px;color:var(--soft)}
.rgField input,.rgField select{min-width:0;width:100%;box-sizing:border-box;background:rgb(var(--bg1-rgb));border:1px solid rgb(var(--line2-rgb));color:var(--text);border-radius:3px;padding:3px 5px;font-size:12.5px}
.rgNote{font-size:12px;color:var(--muted);line-height:1.4;margin:0}
.rgList{display:flex;flex-direction:column;gap:1px;max-height:180px;overflow:auto;font-size:12.5px}
.rgList div{flex-shrink:0;padding:2px 4px;border-radius:3px;cursor:pointer;color:var(--soft);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rgList div.on{background:rgb(var(--accent-rgb) / 0.22);color:var(--text)}
.rgBS{display:grid;grid-template-columns:80px 1fr 40px 34px;gap:5px;align-items:center;font-size:12px}
.rgBS button{font-size:12px;padding:3px;border:1px solid rgb(var(--accent-rgb) / 0.3);background:rgb(var(--bg3-rgb) / 0.85);color:var(--text);border-radius:3px;cursor:pointer}
`;
  function injectStyles() { if (doc.getElementById("rigStudioStyles")) return; const st = doc.createElement("style"); st.id = "rigStudioStyles"; st.textContent = css; doc.head.appendChild(st); }
  function panel() {
    let node = doc.getElementById("rigPanel"); if (node) return node;
    const host = doc.getElementById("objectPanel")?.parentElement || doc.body;
    node = doc.createElement("aside"); node.className = "floatingToolPanel"; node.id = "rigPanel"; node.setAttribute("aria-hidden", "true");
    node.innerHTML = `<div class="floatingToolHeader"><strong>RIG</strong><button id="rigPanelClose" type="button" aria-label="Close">×</button></div><div class="floatingToolBody"><div class="rgTabs">${[["skeleton", "SKELETON"], ["skin", "SKIN"], ["deform", "DEFORM"], ["constrain", "CONSTRAIN"], ["control", "CONTROL"]].map(([k, l]) => `<button type="button" data-rg-tab="${k}">${l}</button>`).join("")}</div><div id="rigContent"></div></div>`;
    host.appendChild(node);
    node.querySelector("#rigPanelClose").addEventListener("click", closePanel);
    node.querySelectorAll("[data-rg-tab]").forEach(b => b.addEventListener("click", () => { tab = b.dataset.rgTab; render(); }));
    return node;
  }
  function openPanel(t) { if (t) tab = t; api()?.closePanels?.("rigPanel"); const n = panel(); n.classList.add("open"); n.setAttribute("aria-hidden", "false"); render(); }
  function closePanel() { const n = doc.getElementById("rigPanel"); n?.classList.remove("open"); n?.setAttribute("aria-hidden", "true"); if (paint) stopPaint(); }
  const isOpen = () => doc.getElementById("rigPanel")?.classList.contains("open");

  function hierarchyHtml() {
    const joints = scene().filter(isJoint), sel = new Set(api()?.selectedIds?.() || []), out = [];
    const walk = (parent, depth) => { for (const j of joints.filter(x => (x.rig?.parent || null) === parent || (!parent && !joints.some(p => p.id === x.rig?.parent) && x.rig?.parent))) { if (out.some(o => o.id === j.id)) continue; out.push({ id: j.id, name: j.name, depth }); walk(j.id, depth + 1); } };
    walk(null, 0);
    const others = scene().filter(o => R.isKind(o, "ik") || R.isKind(o, "control") || R.isKind(o, "cluster"));
    return `<div class="rgList">${out.map(r => `<div data-rg-select="${esc(r.id)}" class="${sel.has(r.id) ? "on" : ""}" style="padding-left:${4 + r.depth * 12}px">◆ ${esc(r.name)}</div>`).join("")}${others.map(o => `<div data-rg-select="${esc(o.id)}" class="${sel.has(o.id) ? "on" : ""}">${o.rig.kind === "ik" ? "⤳" : o.rig.kind === "control" ? "◯" : "▣"} ${esc(o.name)}</div>`).join("") || (out.length ? "" : `<p class="rgNote">No joints yet.</p>`)}</div>`;
  }
  function render() {
    if (!isOpen()) return;
    const node = panel(); node.querySelectorAll("[data-rg-tab]").forEach(b => b.classList.toggle("active", b.dataset.rgTab === tab));
    const content = node.querySelector("#rigContent"), sel = selected();
    let html = "";
    if (tab === "skeleton") html = `<div class="rgSection"><h4>SKELETON</h4><div class="rgButtons"><button type="button" data-rig-command="joint-tool" class="${jointTool ? "active" : ""}">${jointTool ? "FINISH JOINTS" : "JOINT TOOL"}</button><button type="button" data-rig-command="humanoid">HUMANOID</button><button type="button" data-rig-command="orient-joint">ORIENT JOINT</button><button type="button" data-rig-command="ik-handle">IK HANDLE</button></div><p class="rgNote">Joint Tool: click in the view; each click adds a child. Humanoid fits a skeleton (with leg and arm IK) to the selected mesh. IK: select start and end joints, or just the end of a two-bone chain.</p></div><div class="rgSection"><h4>RIG HIERARCHY</h4>${hierarchyHtml()}</div>`;
    else if (tab === "skin") {
      const m = sel.find(o => o.skin) || (paint && scene().find(o => o.id === paint.mesh));
      html = `<div class="rgSection"><h4>BIND</h4><label class="rgField"><span>Max influences</span><input id="rigMaxInf" type="number" min="1" max="8" value="4"></label><div class="rgButtons"><button type="button" data-rig-command="bind-skin">BIND SKIN</button><button type="button" data-rig-command="unbind-skin">UNBIND</button></div><p class="rgNote">Select the mesh and any joint of its skeleton; weights fall off with distance to each bone.</p></div>
        <div class="rgSection"><h4>WEIGHTS</h4><div class="rgButtons"><button type="button" data-rig-command="paint-weights" class="${paint ? "active" : ""}">${paint ? "STOP PAINTING" : "PAINT WEIGHTS"}</button><button type="button" data-rig-command="mirror-weights">MIRROR</button><button type="button" data-rig-command="copy-weights">COPY</button><button type="button" data-rig-command="prune-weights">PRUNE</button></div>
        <label class="rgField"><span>Mirror</span><select id="rigMirrorDir"><option value="+x-to-x">+X → −X</option><option value="-x-to+x">−X → +X</option></select></label><label class="rgField"><span>Prune below</span><input id="rigPrune" type="number" min="0" max="0.5" step="0.005" value="0.01"></label>
        ${paint && m ? `<label class="rgField"><span>Brush</span><select id="rigBrushMode">${["add", "subtract", "replace", "smooth"].map(x => `<option ${paint.mode === x ? "selected" : ""}>${x}</option>`).join("")}</select></label><label class="rgField"><span>Value</span><input id="rigBrushValue" type="number" min="0" max="1" step="0.05" value="${paint.value}"></label><label class="rgField"><span>Radius px</span><input id="rigBrushRadius" type="number" min="5" max="300" value="${Math.round(paint.radius)}"></label><h4>INFLUENCES</h4><div class="rgList">${m.skin.joints.map((id, k) => `<div data-rg-influence="${k}" class="${paint.joint === k ? "on" : ""}">${esc(scene().find(o => o.id === id)?.name || id)}</div>`).join("")}</div>` : ""}</div>`;
    } else if (tab === "deform") {
      const bs = sel.filter(o => o.blendShape?.targets?.length);
      html = `<div class="rgSection"><h4>BLEND SHAPE</h4><div class="rgButtons"><button type="button" data-rig-command="blend-shape">CREATE BLEND SHAPE</button></div><p class="rgNote">Select the target shapes, then the base mesh last.</p>${bs.map(o => o.blendShape.targets.map(t => `<div class="rgBS"><span>${esc(t.name)}</span><input type="range" min="0" max="1" step="0.01" value="${o.blendShape.weights?.[t.name] ?? 0}" data-rg-bs="${esc(o.id)}" data-rg-target="${esc(t.name)}"><span>${(+(o.blendShape.weights?.[t.name] ?? 0)).toFixed(2)}</span><button type="button" data-rg-bskey="${esc(o.id)}" data-rg-target="${esc(t.name)}">KEY</button></div>`).join("")).join("")}</div>
        <div class="rgSection"><h4>CLUSTER</h4><label class="rgField"><span>Soft radius mm</span><input id="rigClusterRadius" type="number" min="0" value="0" title="0 = every vertex at full weight"></label><div class="rgButtons"><button type="button" data-rig-command="cluster">CREATE CLUSTER</button></div></div>`;
    } else if (tab === "constrain") html = `<div class="rgSection"><h4>CONSTRAIN</h4><label class="rgField"><span>Maintain offset</span><input id="rigOffset" type="checkbox" ${maintainOffset ? "checked" : ""}></label><div class="rgButtons">${["parent", "point", "orient", "aim", "scale"].map(t => `<button type="button" data-rig-command="constrain-${t}">${t.toUpperCase()}</button>`).join("")}<button type="button" data-rig-command="remove-constraints">REMOVE</button></div><p class="rgNote">Select the target(s) first and the constrained object last. Several targets blend by weight.</p>${sel.filter(o => o.constraints?.length).map(o => `<p class="rgNote"><strong>${esc(o.name)}</strong>: ${o.constraints.map(c => `${c.type} → ${c.targets.map(t => esc(scene().find(x => x.id === t.id)?.name || t.id)).join(", ")}`).join("; ")}</p>`).join("")}</div>`;
    else {
      const s = animSettings(), chs = id => { const o = scene().find(x => x.id === id); return o ? K.channelsFor(o) : []; };
      html = `<div class="rgSection"><h4>CONTROL CURVES</h4><div class="rgButtons"><button type="button" data-rig-command="control-curves">CREATE CONTROLS</button></div><p class="rgNote">With joints selected, each gets a circle control that drives its rotation (the root also follows position).</p></div>
        <div class="rgSection"><h4>SET DRIVEN KEY</h4><div class="rgButtons"><button type="button" data-rg-sdk="driver">LOAD DRIVER</button><button type="button" data-rg-sdk="driven">LOAD DRIVEN</button><button type="button" data-rg-sdk="key">KEY</button></div>
        <label class="rgField"><span>Driver ${esc(scene().find(o => o.id === sdk.driver)?.name || "—")}</span><select id="rigSdkDriverCh">${chs(sdk.driver).map(c => `<option value="${c}" ${c === sdk.driverCh ? "selected" : ""}>${esc(K.channelLabel(c))}</option>`).join("")}</select></label>
        <label class="rgField"><span>Driven (${sdk.driven.length})</span><select id="rigSdkDrivenCh" multiple size="4">${(sdk.driven[0] ? chs(sdk.driven[0]) : []).map(c => `<option value="${c}" ${sdk.drivenChs.includes(c) ? "selected" : ""}>${esc(K.channelLabel(c))}</option>`).join("")}</select></label><p class="rgNote">Pose the driver and the driven objects, then KEY. Repeat at other driver values.</p></div>
        <div class="rgSection"><h4>CHARACTER SETS</h4><label class="rgField"><span>Name</span><input id="rigCharName" placeholder="e.g. Robot"></label><div class="rgButtons"><button type="button" data-rig-command="character-set">CREATE FROM SELECTION</button></div><div class="rgList">${(s.characterSets || []).map(cs => `<div data-rg-char="${esc(cs.name)}" class="${s.activeCharacterSet === cs.name ? "on" : ""}">${esc(cs.name)} · ${cs.ids.length}</div>`).join("") || `<p class="rgNote">No character sets.</p>`}${s.activeCharacterSet ? `<div data-rg-char="">— no active set —</div>` : ""}</div></div>`;
    }
    content.innerHTML = html;
    content.querySelectorAll("[data-rig-command]").forEach(b => b.addEventListener("click", () => run(b.dataset.rigCommand)));
    content.querySelectorAll("input,select").forEach(n => n.addEventListener("keydown", e => e.stopPropagation()));
    content.querySelectorAll("[data-rg-select]").forEach(d => d.addEventListener("click", e => { const id = d.dataset.rgSelect, cur = api().selectedIds(); api().selectIds(e.shiftKey ? (cur.includes(id) ? cur.filter(x => x !== id) : cur.concat(id)) : [id]); render(); }));
    content.querySelector("#rigOffset")?.addEventListener("change", e => { maintainOffset = e.target.checked; });
    content.querySelectorAll("[data-rg-influence]").forEach(d => d.addEventListener("click", () => { paint.joint = Number(d.dataset.rgInfluence); render(); drawOverlay(); }));
    content.querySelector("#rigBrushMode")?.addEventListener("change", e => { paint.mode = e.target.value; });
    content.querySelector("#rigBrushValue")?.addEventListener("change", e => { paint.value = Math.max(0, Math.min(1, Number(e.target.value))); });
    content.querySelector("#rigBrushRadius")?.addEventListener("change", e => { paint.radius = Math.max(5, Math.min(300, Number(e.target.value))); drawOverlay(); });
    content.querySelectorAll("[data-rg-bs]").forEach(r => r.addEventListener("change", () => setBlendWeight(r.dataset.rgBs, r.dataset.rgTarget, r.value, false)));
    content.querySelectorAll("[data-rg-bskey]").forEach(b => b.addEventListener("click", () => { const r = content.querySelector(`[data-rg-bs="${CSS.escape(b.dataset.rgBskey)}"][data-rg-target="${CSS.escape(b.dataset.rgTarget)}"]`); setBlendWeight(b.dataset.rgBskey, b.dataset.rgTarget, r.value, true); }));
    content.querySelectorAll("[data-rg-sdk]").forEach(b => b.addEventListener("click", () => run("sdk-" + b.dataset.rgSdk)));
    content.querySelector("#rigSdkDriverCh")?.addEventListener("change", e => { sdk.driverCh = e.target.value; });
    content.querySelector("#rigSdkDrivenCh")?.addEventListener("change", e => { sdk.drivenChs = Array.from(e.target.selectedOptions).map(o => o.value); });
    content.querySelectorAll("[data-rg-char]").forEach(d => d.addEventListener("click", () => { const s = animSettings(); s.activeCharacterSet = d.dataset.rgChar || null; saveAnimSettings(s, s.activeCharacterSet ? `Active character set: ${s.activeCharacterSet}.` : "No active character set."); }));
  }

  // ---------- Commands -------------------------------------------------------
  const COMMANDS = {
    "rig-panel": () => openPanel(), "skeleton-panel": () => openPanel("skeleton"), "skin-panel": () => openPanel("skin"), "deform-panel": () => openPanel("deform"), "constrain-panel": () => openPanel("constrain"), "control-panel": () => openPanel("control"),
    "joint-tool": () => { openPanel("skeleton"); jointTool ? endJointTool() : startJointTool(); },
    humanoid: () => createHumanoid(),
    "ik-handle": () => createIk(),
    "orient-joint": () => orientJoint(),
    "bind-skin": () => bindSkin(), "unbind-skin": () => unbind(),
    "paint-weights": () => paint ? stopPaint() : startPaint(),
    "mirror-weights": () => mirrorWeights(), "copy-weights": () => copyWeights(), "prune-weights": () => pruneWeights(),
    "blend-shape": () => blendShape(), "blend-shape-panel": () => openPanel("deform"),
    cluster: () => cluster(),
    "constrain-parent": () => constrain("parent"), "constrain-point": () => constrain("point"), "constrain-orient": () => constrain("orient"), "constrain-aim": () => constrain("aim"), "constrain-scale": () => constrain("scale"),
    "remove-constraints": () => removeConstraints(),
    "control-curves": () => controlCurves(),
    "set-driven-key": () => openPanel("control"),
    "sdk-driver": () => { const o = selected()[0]; if (!o) throw new Error("Select the driver object."); sdk.driver = o.id; sdk.driverCh = K.channelsFor(o)[0]; render(); notify(`Driver: ${o.name}.`); },
    "sdk-driven": () => { const rows = selected().filter(o => o.id !== sdk.driver); if (!rows.length) throw new Error("Select the driven objects."); sdk.driven = rows.map(o => o.id); sdk.drivenChs = [K.channelsFor(rows[0])[0]]; render(); notify(`Driven: ${rows.map(o => o.name).join(", ")}.`); },
    "sdk-key": () => sdkKey(),
    "rig-hierarchy": () => openPanel("skeleton"),
    "character-set": () => characterSet(), "character-panel": () => openPanel("control")
  };
  function run(name) {
    const c = COMMANDS[name]; if (!c) throw new Error(`Unknown rig command "${name}".`);
    try { return c(); } catch (error) { notify(error.message || String(error), true); return undefined; }
  }
  function installTriggers() {
    if (doc.getElementById("rigCommandTriggers")) return;
    const holder = doc.createElement("div"); holder.id = "rigCommandTriggers"; holder.hidden = true;
    holder.innerHTML = Object.keys(COMMANDS).map(n => `<button type="button" data-rig-command="${n}"></button>`).join("");
    doc.body.appendChild(holder);
    holder.querySelectorAll("[data-rig-command]").forEach(b => b.addEventListener("click", () => run(b.dataset.rigCommand)));
  }
  function boot() {
    injectStyles(); installTriggers(); panel();
    let tries = 0; const attach = () => { const c = doc.getElementById("designCanvas"); if (c) { c.addEventListener("pointerdown", jointClick, true); return; } if (++tries < 100) global.setTimeout(attach, 100); }; attach();
    doc.addEventListener("keydown", e => { if (jointTool && (e.key === "Enter" || e.key === "Escape")) { e.preventDefault(); e.stopImmediatePropagation(); endJointTool(); } else if (paint && e.key === "Escape") { e.preventDefault(); stopPaint(); } }, true);
    let last = ""; global.setInterval(() => { if (!isOpen()) return; const sig = JSON.stringify([api()?.selectedIds?.(), scene().length]); if (sig !== last) { last = sig; if (!doc.activeElement?.closest?.("#rigPanel input,#rigPanel select")) render(); } }, 400);
    global.addEventListener("resize", () => paint && drawOverlay());
  }
  global.ContinuumRigStudio = { run, commands: () => Object.keys(COMMANDS), openPanel, paintState: () => paint && Object.assign({}, paint), setPaint: patch => { if (paint) Object.assign(paint, patch); drawOverlay(); }, stroke: (x, y) => stroke({ clientX: x, clientY: y }), sdk };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot, { once: true }); else boot();
})(typeof window !== "undefined" ? window : globalThis);
