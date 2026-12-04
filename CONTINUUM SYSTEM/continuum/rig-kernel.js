"use strict";
// Rigging kernel (Maya-class), pure and testable in Node.
//
// Scene objects used by rigs (all primitive "rig", so geometry tools ignore them):
//   joint    rig: { kind:"joint", parent, orient:[x,y,z]° }   position = rest/animated root position,
//                                                             rotation = local pose rotation (keyable)
//   ik       rig: { kind:"ik", start, end, pole:[x,y,z]|null } position = IK goal
//   control  rig: { kind:"control", shape, radius }
//   cluster  rig: { kind:"cluster", mesh, weights:{index:w}, rest:{position,rotation} }
// On objects:
//   constraints: [{ type:"parent"|"point"|"orient"|"aim"|"scale", targets:[{id,weight}], offset, aim, up }]
//   drivenKeys:  [{ driver:{id,ch}, ch, keys:[{t,v}] }]          (Set Driven Key)
// On meshes:
//   skin:       { joints:[id…], weights:[[jointIndex,w,…]…], bind:{id:{p,R}} }
//   blendShape: { targets:[{name, deltas:[…]}], weights:{name:w} }
//
// Evaluation order (per frame, after keyframe animation): driven keys →
// constraints → joint FK → IK → final FK → mesh deformers (blend shape →
// skin → clusters). The rest scene is never modified.
(function continuumRigKernel(global) {
  const clone = value => JSON.parse(JSON.stringify(value));
  const D2R = Math.PI / 180;

  // ---------- 3×3 rotations (row-major), Continuum Euler order R = Rz·Ry·Rx ----
  const I3 = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function mul3(a, b) { const o = new Array(9); for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; }
  const T3 = m => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
  const apply3 = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  function fromEuler(deg) {
    const [x, y, z] = (deg || [0, 0, 0]).map(v => (Number(v) || 0) * D2R);
    const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
    return [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx, sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, -sy, cy * sx, cy * cx];
  }
  function toEuler(m) {
    const sy = Math.max(-1, Math.min(1, -m[6]));
    const y = Math.asin(sy);
    let x, z;
    if (Math.abs(sy) < 0.999999) { x = Math.atan2(m[7], m[8]); z = Math.atan2(m[3], m[0]); }
    else { x = Math.atan2(-m[5], m[4]); z = 0; }
    return [x / D2R, y / D2R, z / D2R].map(v => Math.abs(v) < 1e-10 ? 0 : v);
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  // Rotation taking unit vector a onto unit vector b (minimal swing).
  function swing(a, b) {
    a = norm(a); b = norm(b);
    const v = cross(a, b), c = dot(a, b);
    if (c < -0.999999) { const axis = norm(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0])); return axisAngle(axis, Math.PI); }
    const k = 1 / (1 + c), [x, y, z] = v;
    return [1 - k * (y * y + z * z), k * x * y - z, k * x * z + y, k * x * y + z, 1 - k * (x * x + z * z), k * y * z - x, k * x * z - y, k * y * z + x, 1 - k * (x * x + y * y)];
  }
  function axisAngle(axis, angle) {
    const [x, y, z] = norm(axis), c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
    return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  }
  // Orthonormal rotation whose +X points along `aim` with +Y toward `up`.
  function aimMatrix(aim, up = [0, 1, 0], aimAxis = [1, 0, 0], upAxis = [0, 1, 0]) {
    const x = norm(aim); let z = cross(x, up);
    // Aim parallel to up: keep +Z as the bend axis (planar chains stay planar).
    if (len(z) < 1e-9) { const zz = [0, 0, 1]; z = sub(zz, scale(x, dot(zz, x))); if (len(z) < 1e-9) z = [0, -1, 0]; }
    z = norm(z); const y = cross(z, x);
    const world = [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]]; // columns x,y,z
    const la = norm(aimAxis); let lz = cross(la, upAxis); if (len(lz) < 1e-9) lz = cross(la, [0, 0, 1]); lz = norm(lz); const ly = cross(lz, la);
    const local = [la[0], ly[0], lz[0], la[1], ly[1], lz[1], la[2], ly[2], lz[2]];
    return mul3(world, T3(local));
  }
  // Average of rotations by weight (re-orthonormalized; exact for one target).
  function blendRotations(list) {
    const total = list.reduce((s, r) => s + r.w, 0) || 1;
    const m = new Array(9).fill(0);
    for (const r of list) for (let i = 0; i < 9; i += 1) m[i] += r.R[i] * r.w / total;
    let x = [m[0], m[3], m[6]], y = [m[1], m[4], m[7]];
    x = norm(x); let z = norm(cross(x, y)); y = cross(z, x);
    return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
  }

  const isKind = (o, kind) => o?.primitive === "rig" && o.rig?.kind === kind;
  const byIdMap = scene => new Map((scene || []).map(o => [o.id, o]));

  // ---------- Skeleton FK / IK ------------------------------------------------

  function jointList(scene) { return (scene || []).filter(o => isKind(o, "joint")); }
  // Parents before children (orphans and cycles are treated as roots).
  function jointOrder(joints) {
    const map = new Map(joints.map(j => [j.id, j])), out = [], seen = new Set();
    const visit = (j, stack = new Set()) => { if (seen.has(j.id)) return; const p = map.get(j.rig?.parent); if (p && !stack.has(p.id)) { stack.add(j.id); visit(p, stack); } seen.add(j.id); out.push(j); };
    for (const j of joints) visit(j);
    return out;
  }
  function childrenOf(joints, id) { return joints.filter(j => j.rig?.parent === id); }

  // Rest frames come from the working (unanimated) scene.
  function restFrames(restScene) {
    const joints = jointOrder(jointList(restScene)), map = new Map(joints.map(j => [j.id, j])), frames = new Map();
    for (const j of joints) {
      const parent = frames.get(j.rig?.parent);
      const R = mul3(parent ? parent.R : I3(), fromEuler(j.rig?.orient || [0, 0, 0]));
      frames.set(j.id, { p: (j.position || [0, 0, 0]).map(Number), R, parent: map.has(j.rig?.parent) ? j.rig.parent : null });
    }
    return frames;
  }

  // FK with optional overrides: localR (id → local pose rotation matrix) and
  // rootP (id → world position of a root or constrained joint).
  function poseFrames(posedScene, rest, overrides = {}) {
    const joints = jointOrder(jointList(posedScene)), frames = new Map();
    for (const j of joints) {
      const r = rest.get(j.id); if (!r) continue;
      const parent = r.parent ? frames.get(r.parent) : null, parentRest = r.parent ? rest.get(r.parent) : null;
      const local = overrides.localR?.get(j.id) || fromEuler(j.rotation || [0, 0, 0]);
      const R = mul3(mul3(parent ? parent.R : I3(), fromEuler(j.rig?.orient || [0, 0, 0])), local);
      let p;
      if (overrides.worldP?.has(j.id)) p = overrides.worldP.get(j.id);
      else if (parent) p = add(parent.p, apply3(parent.R, apply3(T3(parentRest.R), sub(r.p, parentRest.p))));
      else p = (j.position || r.p).map(Number); // root: animated translation
      frames.set(j.id, { p, R, parent: r.parent });
    }
    return frames;
  }
  // Local pose rotation that gives a joint the world rotation Rw.
  function localFromWorld(joint, Rw, frames) {
    const parent = frames.get(joint.rig?.parent);
    return mul3(T3(mul3(parent ? parent.R : I3(), fromEuler(joint.rig?.orient || [0, 0, 0]))), Rw);
  }

  // Joint chain from `start` down to `end` (inclusive) or null.
  function chainBetween(joints, start, end) {
    const map = new Map(joints.map(j => [j.id, j])), chain = [];
    let cur = map.get(end), guard = 0;
    while (cur && guard++ < 256) { chain.unshift(cur.id); if (cur.id === start) return chain; cur = map.get(cur.rig?.parent); }
    return null;
  }

  // FABRIK with a pole vector; returns solved world positions.
  function fabrik(points, target, pole, iterations = 32) {
    const n = points.length, lengths = [];
    for (let i = 0; i < n - 1; i += 1) lengths.push(len(sub(points[i + 1], points[i])));
    const total = lengths.reduce((a, b) => a + b, 0), root = points[0].slice();
    let p = points.map(x => x.slice());
    if (len(sub(target, root)) >= total) {
      const dir = norm(sub(target, root));
      for (let i = 1; i < n; i += 1) p[i] = add(p[i - 1], scale(dir, lengths[i - 1]));
    } else {
      for (let it = 0; it < iterations; it += 1) {
        p[n - 1] = target.slice();
        for (let i = n - 2; i >= 0; i -= 1) p[i] = add(p[i + 1], scale(norm(sub(p[i], p[i + 1])), lengths[i]));
        p[0] = root.slice();
        for (let i = 1; i < n; i += 1) p[i] = add(p[i - 1], scale(norm(sub(p[i], p[i - 1])), lengths[i - 1]));
        if (len(sub(p[n - 1], target)) < 1e-6) break;
      }
    }
    if (pole && n >= 3) {
      // Rotate each middle joint about the line through its neighbours toward the pole.
      for (let i = 1; i < n - 1; i += 1) {
        const a = p[i - 1], c = p[i + 1], axis = norm(sub(c, a));
        const proj = q => add(a, scale(axis, dot(sub(q, a), axis)));
        const toJoint = sub(p[i], proj(p[i])), toPole = sub(pole, proj(pole));
        if (len(toJoint) < 1e-9 || len(toPole) < 1e-9) continue;
        const u = norm(toJoint), v = norm(toPole);
        const angle = Math.atan2(dot(cross(u, v), axis), dot(u, v));
        p[i] = add(proj(p[i]), apply3(axisAngle(axis, angle), toJoint));
      }
    }
    return p;
  }

  // ---------- Constraints & driven keys ---------------------------------------

  function worldOf(o, jointFrames) {
    const f = jointFrames?.get(o.id);
    if (f) return { p: f.p, R: f.R, s: [1, 1, 1] };
    return { p: (o.position || [0, 0, 0]).map(Number), R: fromEuler(o.rotation), s: (o.dimensions || [1, 1, 1]).map(Number) };
  }

  // Capture the offset that keeps `driven` where it is (Maintain Offset).
  function constraintOffset(type, driven, targets) {
    const t = targets.map(x => worldOf(x));
    const avgP = t.reduce((s, x) => add(s, x.p), [0, 0, 0]).map(v => v / t.length);
    const d = worldOf(driven);
    if (type === "point") return { p: sub(d.p, avgP) };
    if (type === "orient") return { R: mul3(T3(t[0].R), d.R) };
    if (type === "scale") return { s: d.s.map((v, i) => v / (t[0].s[i] || 1)) };
    if (type === "parent") return { local: targets.map((x, i) => ({ id: x.id, p: apply3(T3(t[i].R), sub(d.p, t[i].p)), R: mul3(T3(t[i].R), d.R) })) };
    return {};
  }

  function solveConstraint(c, driven, get) {
    const targets = (c.targets || []).map(t => ({ o: get(t.id), w: Math.max(0, Number(t.weight ?? 1)) })).filter(t => t.o && t.w > 0);
    if (!targets.length) return null;
    const wsum = targets.reduce((s, t) => s + t.w, 0);
    const W = targets.map(t => ({ ...t, x: worldOf(t.o, get.frames) }));
    const out = {};
    const off = c.offset || {};
    if (c.type === "point" || c.type === "parent") {
      if (c.type === "point") out.p = add(W.reduce((s, t) => add(s, scale(t.x.p, t.w / wsum)), [0, 0, 0]), off.p || [0, 0, 0]);
      else {
        const parts = W.map(t => { const l = (off.local || []).find(x => x.id === t.o.id) || { p: [0, 0, 0], R: I3() }; return { p: add(t.x.p, apply3(t.x.R, l.p)), R: mul3(t.x.R, l.R), w: t.w }; });
        out.p = parts.reduce((s, x) => add(s, scale(x.p, x.w / wsum)), [0, 0, 0]);
        out.R = blendRotations(parts);
      }
    }
    if (c.type === "orient") out.R = mul3(blendRotations(W.map(t => ({ R: t.x.R, w: t.w }))), off.R || I3());
    if (c.type === "scale") out.s = W.reduce((s, t) => add(s, scale(t.x.s, t.w / wsum)), [0, 0, 0]).map((v, i) => v * ((off.s || [1, 1, 1])[i]));
    if (c.type === "aim") {
      const goal = W.reduce((s, t) => add(s, scale(t.x.p, t.w / wsum)), [0, 0, 0]), from = worldOf(driven, get.frames).p;
      if (len(sub(goal, from)) > 1e-9) out.R = aimMatrix(sub(goal, from), c.up || [0, 1, 0], c.aim || [1, 0, 0], c.upAxis || [0, 1, 0]);
    }
    return out;
  }

  function applyDrivenKeys(objects, K) {
    const map = byIdMap(objects);
    return objects.map(o => {
      if (!o.drivenKeys?.length) return o;
      const out = Object.assign({}, o, { position: (o.position || [0, 0, 0]).slice(), rotation: (o.rotation || [0, 0, 0]).slice(), dimensions: (o.dimensions || [1, 1, 1]).slice() });
      if (o.rig) out.rig = Object.assign({}, o.rig);
      if (o.blendShape) out.blendShape = Object.assign({}, o.blendShape, { weights: Object.assign({}, o.blendShape.weights) });
      for (const d of o.drivenKeys) {
        const driver = map.get(d.driver?.id); if (!driver || !d.keys?.length) continue;
        const x = K.getValue(driver, d.driver.ch);
        const keys = d.keys.map(k => ({ t: k.t, v: k.v, it: k.it || "auto", ot: k.ot || "auto" }));
        K.setValue(out, d.ch, K.evalCurve(keys, x));
      }
      return out;
    });
  }

  // ---------- Mesh deformers --------------------------------------------------

  // Local mesh vertex → world, honouring position / rotation / dimensions.
  function toWorld(o, v) { const R = fromEuler(o.rotation), d = o.dimensions || [1, 1, 1]; return add(apply3(R, [v[0] * d[0], v[1] * d[1], v[2] * d[2]]), o.position || [0, 0, 0]); }
  function toLocal(o, w) { const R = fromEuler(o.rotation), d = o.dimensions || [1, 1, 1], l = apply3(T3(R), sub(w, o.position || [0, 0, 0])); return [l[0] / (d[0] || 1), l[1] / (d[1] || 1), l[2] / (d[2] || 1)]; }

  function worldVertices(o) { const P = o.mesh.positions, out = []; for (let i = 0; i < P.length; i += 3) out.push(toWorld(o, [P[i], P[i + 1], P[i + 2]])); return out; }

  // Automatic skin weights: inverse distance to each bone segment (closest
  // distance falloff, like Maya's default bind), at most `maxInfluences`.
  function computeWeights(points, joints, rest, options = {}) {
    const maxInf = Math.max(1, Math.min(8, options.maxInfluences || 4)), power = options.dropoff || 4;
    const segs = joints.map(j => { const r = rest.get(j.id), kids = joints.filter(k => rest.get(k.id)?.parent === j.id); return { a: r.p, bs: kids.map(k => rest.get(k.id).p) }; });
    const segDist = (v, a, b) => { const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(v, a), ab) / (dot(ab, ab) || 1))); return len(sub(v, add(a, scale(ab, t)))); };
    return points.map(v => {
      const scores = segs.map((s, i) => { const d = s.bs.length ? Math.min(...s.bs.map(b => segDist(v, s.a, b))) : len(sub(v, s.a)); return [i, 1 / (Math.pow(d, power) + 1e-9)]; }).sort((a, b) => b[1] - a[1]).slice(0, maxInf);
      const total = scores.reduce((s, x) => s + x[1], 0);
      return scores.flatMap(([i, w]) => [i, w / total]).map((x, k) => k % 2 ? Math.round(x * 1e6) / 1e6 : x);
    });
  }

  function bindSkin(mesh, scene, jointIds, options = {}) {
    if (mesh?.primitive !== "mesh" || !mesh.mesh) throw new Error("Bind Skin needs an editable mesh (Make Editable Mesh first).");
    const rest = restFrames(scene), joints = jointList(scene).filter(j => jointIds.includes(j.id));
    if (!joints.length) throw new Error("Select the joints (or a root joint) to bind.");
    const weights = computeWeights(worldVertices(mesh), joints, rest, options);
    const bind = {}; for (const j of joints) { const r = rest.get(j.id); bind[j.id] = { p: r.p.slice(), R: r.R.slice() }; }
    return { joints: joints.map(j => j.id), weights, bind, bindMesh: { position: mesh.position.slice(), rotation: (mesh.rotation || [0, 0, 0]).slice(), dimensions: mesh.dimensions.slice() } };
  }

  function normalizeRow(row) { const total = row.filter((_, k) => k % 2).reduce((s, w) => s + w, 0); if (!(total > 0)) return row; return row.map((x, k) => k % 2 ? x / total : x); }
  function setWeight(row, jointIndex, value) {
    // Set one influence, scale the others to fill 1 - value.
    value = Math.max(0, Math.min(1, value));
    const others = []; for (let k = 0; k < row.length; k += 2) if (row[k] !== jointIndex) others.push([row[k], row[k + 1]]);
    const rest = others.reduce((s, x) => s + x[1], 0), out = [];
    if (value > 0) out.push(jointIndex, value);
    for (const [j, w] of others) { const nw = rest > 0 ? w / rest * (1 - value) : (others.length ? (1 - value) / others.length : 0); if (nw > 1e-6) out.push(j, nw); }
    if (!out.length) out.push(jointIndex, 1);
    return normalizeRow(out);
  }
  const weightOf = (row, j) => { for (let k = 0; k < row.length; k += 2) if (row[k] === j) return row[k + 1]; return 0; };
  function pruneWeights(skin, threshold = 0.01) {
    let removed = 0;
    skin.weights = skin.weights.map(row => { const keep = []; let best = null; for (let k = 0; k < row.length; k += 2) { if (!best || row[k + 1] > best[1]) best = [row[k], row[k + 1]]; if (row[k + 1] >= threshold) keep.push(row[k], row[k + 1]); else removed += 1; } return normalizeRow(keep.length ? keep : best); });
    return removed;
  }
  // Mirror across X: each -X side vertex copies its +X twin (or the reverse),
  // with joints swapped for their mirrored counterparts.
  function mirrorWeights(mesh, joints, rest, direction = "+x-to-x") {
    const skin = mesh.skin, pts = worldVertices(Object.assign({}, mesh, skin.bindMesh || {}));
    const jointMirror = skin.joints.map(id => { const p = rest.get(id)?.p || [0, 0, 0], want = [-p[0], p[1], p[2]]; let best = 0, bd = Infinity; skin.joints.forEach((other, k) => { const q = rest.get(other)?.p || [0, 0, 0], d = len(sub(q, want)); if (d < bd) { bd = d; best = k; } }); return best; });
    const fromPositive = direction !== "-x-to+x";
    let changed = 0;
    pts.forEach((v, i) => {
      if (fromPositive ? v[0] >= -1e-6 : v[0] <= 1e-6) return;
      const want = [-v[0], v[1], v[2]];
      let best = -1, bd = Infinity; pts.forEach((q, k) => { const d = len(sub(q, want)); if (d < bd) { bd = d; best = k; } });
      if (best < 0) return;
      const src = skin.weights[best], row = [];
      for (let k = 0; k < src.length; k += 2) row.push(jointMirror[src[k]], src[k + 1]);
      skin.weights[i] = normalizeRow(row); changed += 1;
    });
    return changed;
  }
  function copyWeights(source, target) {
    if (!source?.skin) throw new Error("The source mesh has no skin.");
    const sp = worldVertices(Object.assign({}, source, source.skin.bindMesh || {})), tp = worldVertices(target);
    const weights = tp.map(v => { let best = 0, bd = Infinity; sp.forEach((q, k) => { const d = len(sub(q, v)); if (d < bd) { bd = d; best = k; } }); return source.skin.weights[best].slice(); });
    return { joints: source.skin.joints.slice(), weights, bind: clone(source.skin.bind), bindMesh: { position: target.position.slice(), rotation: (target.rotation || [0, 0, 0]).slice(), dimensions: target.dimensions.slice() } };
  }

  function deformMesh(o, frames, scene) {
    const hasBS = o.blendShape?.targets?.length, hasSkin = o.skin?.joints?.length, clusters = scene.filter(c => isKind(c, "cluster") && c.rig.mesh === o.id && c.visible !== false);
    if (!hasBS && !hasSkin && !clusters.length) return o;
    let local = o.mesh.positions.slice();
    if (hasBS) for (const t of o.blendShape.targets) { const w = Number(o.blendShape.weights?.[t.name] ?? 0); if (!w || t.deltas?.length !== local.length) continue; for (let i = 0; i < local.length; i += 1) local[i] += t.deltas[i] * w; }
    const frame = hasSkin ? Object.assign({}, o, o.skin.bindMesh || {}) : o;
    let world = []; for (let i = 0; i < local.length; i += 3) world.push(toWorld(frame, [local[i], local[i + 1], local[i + 2]]));
    if (hasSkin) {
      const mats = o.skin.joints.map(id => { const b = o.skin.bind[id], f = frames.get(id); if (!b || !f) return null; return { M: mul3(f.R, T3(b.R)), b: b.p, p: f.p }; });
      world = world.map((v, i) => { const row = o.skin.weights[i] || []; let out = [0, 0, 0], tw = 0; for (let k = 0; k < row.length; k += 2) { const m = mats[row[k]]; if (!m) continue; out = add(out, scale(add(apply3(m.M, sub(v, m.b)), m.p), row[k + 1])); tw += row[k + 1]; } return tw > 0 ? scale(out, 1 / tw) : v; });
    }
    for (const c of clusters) {
      const rest = c.rig.rest || { position: c.position, rotation: [0, 0, 0] }, M = mul3(fromEuler(c.rotation), T3(fromEuler(rest.rotation))), s = (c.dimensions || [8, 8, 8]).map((v, i) => v / ((rest.dimensions || [8, 8, 8])[i] || 1));
      for (const [index, w] of Object.entries(c.rig.weights || {})) { const i = Number(index); if (!world[i]) continue; const d = sub(world[i], rest.position); const moved = add(apply3(M, [d[0] * s[0], d[1] * s[1], d[2] * s[2]]), c.position); world[i] = add(world[i], scale(sub(moved, world[i]), Number(w))); }
    }
    const positions = []; for (const w of world) positions.push(...toLocal(o, w));
    const mesh = Object.assign({}, o.mesh, { positions, normals: vertexNormals(positions, o.mesh.indices, o.dimensions || [1, 1, 1]), bounds: undefined });
    return Object.assign({}, o, { mesh, mesh_hash: (o.mesh_hash || "m") + ":d" + hashNumbers(positions) });
  }
  function vertexNormals(positions, indices, dims) {
    const n = new Array(positions.length).fill(0), P = i => [positions[i * 3] * dims[0], positions[i * 3 + 1] * dims[1], positions[i * 3 + 2] * dims[2]];
    for (let t = 0; t < indices.length; t += 3) { const a = P(indices[t]), b = P(indices[t + 1]), c = P(indices[t + 2]), f = cross(sub(b, a), sub(c, a)); for (const v of [indices[t], indices[t + 1], indices[t + 2]]) { n[v * 3] += f[0]; n[v * 3 + 1] += f[1]; n[v * 3 + 2] += f[2]; } }
    for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
    return n;
  }
  function hashNumbers(values) { let h = 2166136261; for (let i = 0; i < values.length; i += 1) { h ^= Math.round(values[i] * 1e4) & 0xffffffff; h = Math.imul(h, 16777619) >>> 0; } return h.toString(16); }

  // ---------- The whole rig at one frame --------------------------------------
  // `rest` is the working scene; `posed` is the same scene after keyframe
  // animation. Returns the scene to display plus joint frames.
  function evaluateRig(rest, posed, K) {
    if (!(posed || []).some(o => o.primitive === "rig" && ["joint", "ik", "cluster"].includes(o.rig?.kind)) && !(posed || []).some(o => o.constraints?.length || o.drivenKeys?.length || o.blendShape || o.skin)) return { scene: posed, frames: new Map() };
    let scene = applyDrivenKeys(posed, K);
    const restF = restFrames(rest);
    let frames = poseFrames(scene, restF);
    const map = byIdMap(scene);
    // Constraints on non-joints first (controls may drive joints).
    const get = id => map.get(id); get.frames = frames;
    const solved = new Map(), solving = new Set();
    const solveObject = o => {
      if (solved.has(o.id) || !o.constraints?.length) return map.get(o.id);
      if (solving.has(o.id)) return o; solving.add(o.id);
      for (const c of o.constraints) for (const t of c.targets || []) { const target = map.get(t.id); if (target?.constraints?.length) solveObject(target); }
      const out = Object.assign({}, map.get(o.id), { position: o.position.slice(), rotation: (o.rotation || [0, 0, 0]).slice(), dimensions: (o.dimensions || [1, 1, 1]).slice() });
      for (const c of o.constraints) { const r = solveConstraint(c, out, get); if (!r) continue; if (r.p) out.position = r.p; if (r.R) out.rotation = toEuler(r.R); if (r.s) out.dimensions = r.s; if (r.R) out._worldR = r.R; }
      map.set(o.id, out); solved.set(o.id, out); return out;
    };
    for (const o of scene) if (o.constraints?.length && !isKind(o, "joint")) solveObject(o);
    // Constrained joints become FK overrides.
    const localR = new Map(), worldP = new Map();
    const jointsOrdered = jointOrder(jointList(scene));
    if (jointsOrdered.some(j => j.constraints?.length)) {
      for (const j of jointsOrdered) {
        if (!j.constraints?.length) continue;
        get.frames = frames;
        for (const c of j.constraints) {
          const r = solveConstraint(c, j, get); if (!r) continue;
          if (r.R) localR.set(j.id, localFromWorld(j, r.R, frames));
          if (r.p && (c.type === "point" || c.type === "parent")) worldP.set(j.id, r.p);
        }
        frames = poseFrames(scene.map(o => map.get(o.id) || o), restF, { localR, worldP });
      }
    }
    // IK handles.
    for (const h of scene.filter(o => isKind(o, "ik") && o.visible !== false && o.rig.enabled !== false)) {
      const chain = chainBetween(jointsOrdered, h.rig.start, h.rig.end);
      if (!chain || chain.length < 2) continue;
      const pts = chain.map(id => frames.get(id).p);
      const solvedP = fabrik(pts, (h.position || [0, 0, 0]).map(Number), h.rig.pole ? h.rig.pole.map(Number) : null);
      for (let i = 0; i < chain.length - 1; i += 1) {
        const f = frames.get(chain[i]), fkDir = sub(frames.get(chain[i + 1]).p, f.p), ikDir = sub(solvedP[i + 1], solvedP[i]);
        const Rw = mul3(swing(fkDir, ikDir), f.R);
        localR.set(chain[i], localFromWorld(map.get(chain[i]) || jointsOrdered.find(j => j.id === chain[i]), Rw, frames));
        frames = poseFrames(scene.map(o => map.get(o.id) || o), restF, { localR, worldP });
      }
    }
    // Write joint poses back for display, then deform meshes.
    const out = scene.map(o => {
      const cur = map.get(o.id) || o;
      if (isKind(cur, "joint")) { const f = frames.get(cur.id); if (f) { const parent = frames.get(cur.rig?.parent); return Object.assign({}, cur, { position: f.p, rotation: toEuler(f.R), rig: Object.assign({}, cur.rig, { _worldR: f.R, _parentP: parent ? parent.p : null }) }); } }
      return cur;
    });
    return { scene: out.map(o => o.primitive === "mesh" && o.mesh ? deformMesh(o, frames, out) : o), frames };
  }

  // ---------- Skeleton builders ---------------------------------------------

  function joint(id, name, position, parent, extra = {}) {
    return Object.assign({ id, name, primitive: "rig", position: position.map(Number), rotation: [0, 0, 0], dimensions: [4, 4, 4], color: [0.95, 0.75, 0.3, 1], visible: true, locked: false, operation: "add", group_id: null, created_from: "rig-joint", mesh_hash: "", mesh: null, feature: null, modifiers: [], material: null, source_ids: [], rig: { kind: "joint", parent: parent || null, orient: [0, 0, 0] } }, extra);
  }
  // A standard humanoid skeleton fitted to a bounding box (HumanIK-style naming).
  function humanoidSkeleton(bounds, makeId) {
    const [x0, y0, z0] = bounds.min, [x1, y1, z1] = bounds.max, h = y1 - y0, w = x1 - x0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const Y = f => y0 + h * f, X = f => cx + w * f;
    const spec = [
      ["Hips", null, [cx, Y(0.53), cz]], ["Spine", "Hips", [cx, Y(0.62), cz]], ["Spine1", "Spine", [cx, Y(0.71), cz]], ["Neck", "Spine1", [cx, Y(0.84), cz]], ["Head", "Neck", [cx, Y(0.9), cz]], ["HeadEnd", "Head", [cx, Y(1), cz]]
    ];
    for (const [side, s] of [["Left", 1], ["Right", -1]]) spec.push(
      [`${side}Shoulder`, "Spine1", [X(0.08 * s), Y(0.81), cz]], [`${side}Arm`, `${side}Shoulder`, [X(0.2 * s), Y(0.81), cz]], [`${side}ForeArm`, `${side}Arm`, [X(0.33 * s), Y(0.81), cz - 0.01 * h]], [`${side}Hand`, `${side}ForeArm`, [X(0.45 * s), Y(0.81), cz]], [`${side}HandEnd`, `${side}Hand`, [X(0.5 * s), Y(0.81), cz]],
      [`${side}UpLeg`, "Hips", [X(0.1 * s), Y(0.5), cz]], [`${side}Leg`, `${side}UpLeg`, [X(0.1 * s), Y(0.27), cz + 0.01 * h]], [`${side}Foot`, `${side}Leg`, [X(0.1 * s), Y(0.04), cz]], [`${side}ToeBase`, `${side}Foot`, [X(0.1 * s), Y(0.01), cz + 0.08 * h]]);
    const ids = new Map(); for (const [name] of spec) ids.set(name, makeId(name));
    return spec.map(([name, parent, p]) => joint(ids.get(name), name, p, parent ? ids.get(parent) : null));
  }

  // Orient Joint: point each joint's +X down its first child, +Y toward world up.
  function orientJoints(scene, ids) {
    const joints = jointOrder(jointList(scene)), rest = restFrames(scene), target = new Set(ids);
    const worldRest = new Map(), out = new Map();
    for (const j of joints) {
      const r = rest.get(j.id), kids = childrenOf(joints, j.id);
      let Rw = r.R;
      if (target.has(j.id)) {
        if (kids.length) Rw = aimMatrix(sub(rest.get(kids[0].id).p, r.p), [0, 1, 0]);
        else if (r.parent) Rw = worldRest.get(r.parent);
      }
      worldRest.set(j.id, Rw);
      const parentRw = r.parent ? worldRest.get(r.parent) : I3();
      out.set(j.id, toEuler(mul3(T3(parentRw), Rw)));
    }
    return out; // id → new orient (for every joint, since parents may have changed)
  }

  const API = { fromEuler, toEuler, mul3, T3, apply3, swing, axisAngle, aimMatrix, blendRotations, restFrames, poseFrames, jointOrder, chainBetween, fabrik, constraintOffset, solveConstraint, computeWeights, bindSkin, setWeight, weightOf, normalizeRow, pruneWeights, mirrorWeights, copyWeights, deformMesh, evaluateRig, humanoidSkeleton, orientJoints, joint, worldVertices, toWorld, toLocal, isKind };
  global.ContinuumRigKernel = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
