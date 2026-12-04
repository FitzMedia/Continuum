"use strict";
// Keyframe animation kernel (Maya-class), pure and testable in Node.
//
// Each animated object carries `anim`:
//   { layers: { base: { tx: [key…], ry: […] }, <layerId>: {…} },
//     cache: null | { start, end, frames: [ { tx, ty, … } … ] } }
// A key is { t, v, it, ot, bd }: frame, value, in/out tangent type
// ("auto" | "spline" | "linear" | "flat" | "step"), and breakdown flag.
// Scene-wide settings (timeline range, fps, layer list) live on a hidden
// settings rig in the scene so they save with the project.
(function continuumAnimationKernel(global) {
  const clone = value => JSON.parse(JSON.stringify(value));

  const CHANNELS = Object.freeze({
    tx: { path: ["position", 0], label: "Translate X" }, ty: { path: ["position", 1], label: "Translate Y" }, tz: { path: ["position", 2], label: "Translate Z" },
    rx: { path: ["rotation", 0], label: "Rotate X" }, ry: { path: ["rotation", 1], label: "Rotate Y" }, rz: { path: ["rotation", 2], label: "Rotate Z" },
    sx: { path: ["dimensions", 0], label: "Size X", min: 0.01 }, sy: { path: ["dimensions", 1], label: "Size Y", min: 0.01 }, sz: { path: ["dimensions", 2], label: "Size Z", min: 0.01 },
    fov: { path: ["rig", "fov"], label: "Field of View", rig: "camera", min: 5, max: 150 },
    intensity: { path: ["rig", "intensity"], label: "Intensity", rig: "light", min: 0, max: 10 }
  });
  const TRANSFORM = ["tx", "ty", "tz", "rx", "ry", "rz", "sx", "sy", "sz"];
  const TANGENTS = ["auto", "spline", "linear", "flat", "step"];
  const SETTINGS_ID = "continuum-scene-settings";
  const DEFAULT_SETTINGS = { start: 1, end: 120, min: 1, max: 120, fps: 24, layers: [{ id: "base", name: "BaseAnimation", weight: 1, mute: false, mode: "override" }] };

  function channelsFor(object) {
    if (object?.primitive === "rig") {
      const kind = object.rig?.kind;
      if (kind === "camera") return ["tx", "ty", "tz", "fov"];
      if (kind === "light") return ["tx", "ty", "tz", "intensity"];
      if (kind === "joint" || kind === "control") return TRANSFORM.slice(0, 6);
      if (kind === "ik") return ["tx", "ty", "tz"];
      if (kind === "cluster") return TRANSFORM.slice();
      return [];
    }
    const shapes = (object?.blendShape?.targets || []).map(t => "bs:" + t.name);
    return TRANSFORM.concat(shapes);
  }
  const channelLabel = ch => ch.startsWith("bs:") ? `Blend ${ch.slice(3)}` : CHANNELS[ch]?.label || ch;

  function getValue(object, ch) {
    if (ch.startsWith("bs:")) { const v = object?.blendShape?.weights?.[ch.slice(3)]; return Number.isFinite(Number(v)) ? Number(v) : 0; }
    const [a, b] = CHANNELS[ch].path;
    const v = object?.[a]?.[b];
    return Number.isFinite(Number(v)) ? Number(v) : (ch === "fov" ? 45 : ch === "intensity" ? 1 : 0);
  }
  function setValue(object, ch, value) {
    if (ch.startsWith("bs:")) { object.blendShape = Object.assign({}, object.blendShape, { weights: Object.assign({}, object.blendShape?.weights, { [ch.slice(3)]: Math.max(-1, Math.min(2, Number(value) || 0)) }) }); return; }
    const def = CHANNELS[ch], [a, b] = def.path;
    let v = Number(value);
    if (def.min != null) v = Math.max(def.min, v);
    if (def.max != null) v = Math.min(def.max, v);
    if (!object[a] || typeof object[a] !== "object") object[a] = Array.isArray(b) ? [] : (typeof b === "number" ? [0, 0, 0] : {});
    object[a][b] = v;
  }

  // ---------- Curves --------------------------------------------------------

  function sortKeys(keys) { return (keys || []).slice().sort((p, q) => p.t - q.t); }

  // Slopes (value per frame) entering and leaving key i.
  function slopes(keys, i) {
    const k = keys[i], prev = keys[i - 1], next = keys[i + 1];
    const secIn = prev ? (k.v - prev.v) / Math.max(1e-9, k.t - prev.t) : null;
    const secOut = next ? (next.v - k.v) / Math.max(1e-9, next.t - k.t) : null;
    const smooth = clamp => {
      if (prev && next) {
        let m = (next.v - prev.v) / Math.max(1e-9, next.t - prev.t);
        if (clamp) {
          if (secIn * secOut <= 0) return 0; // extremum: flatten (no overshoot)
          const limit = 3 * Math.min(Math.abs(secIn), Math.abs(secOut));
          if (Math.abs(m) > limit) m = Math.sign(m) * limit;
        }
        return m;
      }
      const one = secIn ?? secOut ?? 0;
      return clamp ? 0 : one;
    };
    const pick = (type, sec) => type === "linear" ? (sec ?? 0) : type === "flat" || type === "step" ? 0 : smooth(type !== "spline");
    return { in: pick(k.it || "auto", secIn), out: pick(k.ot || "auto", secOut) };
  }

  function evalCurve(keysIn, t) {
    const keys = sortKeys(keysIn);
    if (!keys.length) return null;
    if (t <= keys[0].t) return keys[0].v;
    const last = keys[keys.length - 1];
    if (t >= last.t) return last.v;
    let i = 0;
    while (i < keys.length - 2 && keys[i + 1].t <= t) i += 1;
    const a = keys[i], b = keys[i + 1];
    if ((a.ot || "auto") === "step") return a.v;
    const h = b.t - a.t, s = (t - a.t) / h;
    const m0 = slopes(keys, i).out, m1 = slopes(keys, i + 1).in;
    const s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * a.v + (s3 - 2 * s2 + s) * h * m0 + (-2 * s3 + 3 * s2) * b.v + (s3 - s2) * h * m1;
  }

  // ---------- Settings & layers ----------------------------------------------

  function settingsOf(scene) {
    const node = (scene || []).find(o => o && o.id === SETTINGS_ID);
    const saved = node?.rig?.animation || {};
    const out = Object.assign(clone(DEFAULT_SETTINGS), clone(saved));
    if (!out.layers.some(l => l.id === "base")) out.layers.unshift(clone(DEFAULT_SETTINGS.layers[0]));
    return out;
  }
  function settingsObject(settings) {
    return { id: SETTINGS_ID, name: "Scene Settings", primitive: "rig", position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [8, 8, 8], color: [0, 0, 0, 1], visible: false, locked: true, operation: "add", group_id: null, created_from: "scene-settings", mesh_hash: "", mesh: null, feature: null, modifiers: [], material: null, source_ids: [], rig: { kind: "scene-settings", animation: clone(settings) } };
  }
  const isSettings = o => o?.id === SETTINGS_ID || o?.rig?.kind === "scene-settings";

  function hasAnimation(object) {
    const layers = object?.anim?.layers || {};
    return Boolean(object?.anim?.cache) || Object.values(layers).some(chs => Object.values(chs || {}).some(keys => keys?.length));
  }

  // Value of one channel at frame t through every layer.
  function channelValue(object, ch, t, settings) {
    const layers = object.anim?.layers || {};
    const baseKeys = layers.base?.[ch];
    let v = baseKeys?.length ? evalCurve(baseKeys, t) : getValue(object, ch);
    for (const layer of settings.layers) {
      if (layer.id === "base" || layer.mute) continue;
      const keys = layers[layer.id]?.[ch];
      if (!keys?.length) continue;
      const lv = evalCurve(keys, t), w = Math.max(0, Math.min(1, Number(layer.weight ?? 1)));
      v = layer.mode === "additive" ? v + w * lv : v + w * (lv - v);
    }
    return v;
  }

  function cachedValues(cache, t) {
    if (!cache?.frames?.length) return null;
    const f = Math.max(cache.start, Math.min(cache.end, t)), i = Math.floor(f - cache.start), frac = f - cache.start - i;
    const a = cache.frames[Math.min(i, cache.frames.length - 1)], b = cache.frames[Math.min(i + 1, cache.frames.length - 1)];
    const out = {};
    for (const ch of Object.keys(a)) out[ch] = a[ch] + (b[ch] - a[ch]) * frac;
    return out;
  }

  // The object as it appears at frame t (a copy; the rest pose is untouched).
  function evaluateObject(object, t, settings) {
    if (!hasAnimation(object)) return object;
    const out = Object.assign({}, object, { position: (object.position || [0, 0, 0]).slice(), rotation: (object.rotation || [0, 0, 0]).slice(), dimensions: (object.dimensions || [1, 1, 1]).slice() });
    if (object.rig) out.rig = Object.assign({}, object.rig);
    if (object.blendShape) out.blendShape = Object.assign({}, object.blendShape, { weights: Object.assign({}, object.blendShape.weights) });
    const cached = cachedValues(object.anim.cache, t);
    for (const ch of channelsFor(object)) setValue(out, ch, cached && ch in cached ? cached[ch] : channelValue(object, ch, t, settings));
    return out;
  }
  function evaluateScene(scene, t, settings = settingsOf(scene)) { return (scene || []).map(o => evaluateObject(o, t, settings)); }

  // ---------- Editing keys -------------------------------------------------

  function ensureAnim(object) {
    if (!object.anim || typeof object.anim !== "object") object.anim = { layers: { base: {} }, cache: null };
    if (!object.anim.layers) object.anim.layers = { base: {} };
    return object.anim;
  }
  function upsertKey(keys, t, v, options = {}) {
    const existing = keys.find(k => Math.abs(k.t - t) < 1e-6);
    if (existing) { existing.v = v; if (options.breakdown != null) existing.bd = Boolean(options.breakdown); if (options.tangent) existing.it = existing.ot = options.tangent; return existing; }
    const key = { t, v, it: options.tangent || "auto", ot: options.tangent || "auto", bd: Boolean(options.breakdown) };
    keys.push(key); keys.sort((p, q) => p.t - q.t);
    return key;
  }
  // Key `channels` of `object` at frame t, from `values` (channel → value) or
  // the object's own values. Returns the number of keys written.
  function setKeys(object, t, options = {}) {
    const anim = ensureAnim(object), layer = options.layer || "base";
    if (!anim.layers[layer]) anim.layers[layer] = {};
    let count = 0;
    for (const ch of options.channels || channelsFor(object)) {
      if (!channelsFor(object).includes(ch)) continue;
      const value = options.values && ch in options.values ? Number(options.values[ch]) : getValue(object, ch);
      if (!Number.isFinite(value)) continue;
      if (!anim.layers[layer][ch]) anim.layers[layer][ch] = [];
      upsertKey(anim.layers[layer][ch], Math.round(t * 1000) / 1000, value, options);
      count += 1;
    }
    return count;
  }
  function eachKey(object, fn) {
    for (const [layer, chs] of Object.entries(object.anim?.layers || {})) for (const [ch, keys] of Object.entries(chs || {})) (keys || []).forEach((key, index) => fn(key, { layer, ch, index, keys }));
  }
  const matches = (sel, layer, ch, key) => sel.some(s => s.layer === layer && s.ch === ch && Math.abs(s.t - key.t) < 1e-6);
  function deleteKeys(object, sel) {
    let removed = 0;
    for (const [layer, chs] of Object.entries(object.anim?.layers || {})) for (const ch of Object.keys(chs || {})) {
      const before = chs[ch].length;
      chs[ch] = chs[ch].filter(key => !matches(sel, layer, ch, key));
      removed += before - chs[ch].length;
      if (!chs[ch].length) delete chs[ch];
    }
    return removed;
  }
  // Move keys by dt frames and dv value; colliding keys are replaced.
  // Unselected breakdown keys between moved keys keep their relative timing
  // (Maya breakdown behaviour).
  function moveKeys(object, sel, dt = 0, dv = 0) {
    const moved = [];
    for (const [layer, chs] of Object.entries(object.anim?.layers || {})) for (const ch of Object.keys(chs || {})) {
      const keys = chs[ch];
      const shift = keys.filter(key => matches(sel, layer, ch, key));
      if (!shift.length) continue;
      const anchorsBefore = keys.filter(k => !k.bd || shift.includes(k)).map(k => k.t);
      for (const key of shift) { key.t = Math.round((key.t + dt) * 1000) / 1000; key.v += dv; moved.push({ layer, ch, t: key.t }); }
      const anchorsAfter = keys.filter(k => !k.bd || shift.includes(k)).map(k => k.t);
      for (const key of keys) {
        if (!key.bd || shift.includes(key)) continue;
        let i = -1; for (let a = 0; a < anchorsBefore.length - 1; a += 1) if (anchorsBefore[a] < key.t && key.t < anchorsBefore[a + 1]) i = a;
        if (i < 0) continue;
        const [t0, t1, n0, n1] = [anchorsBefore[i], anchorsBefore[i + 1], anchorsAfter[i], anchorsAfter[i + 1]];
        key.t = Math.round((n0 + (key.t - t0) * (n1 - n0) / (t1 - t0)) * 1000) / 1000;
      }
      const times = new Set(shift.map(k => k.t));
      chs[ch] = keys.filter(k => shift.includes(k) || !times.has(k.t)).sort((p, q) => p.t - q.t);
    }
    return moved;
  }
  function setTangents(object, sel, type, which = "both") {
    if (!TANGENTS.includes(type)) throw new Error(`Tangent type must be one of ${TANGENTS.join(", ")}.`);
    let n = 0;
    eachKey(object, (key, { layer, ch }) => { if (!matches(sel, layer, ch, key)) return; if (which !== "out") key.it = type; if (which !== "in") key.ot = type; n += 1; });
    return n;
  }
  function keyTimes(objects, options = {}) {
    const times = new Set();
    for (const o of objects || []) eachKey(o, (key, { layer }) => { if (!options.layer || options.layer === layer) times.add(key.t); });
    return Array.from(times).sort((a, b) => a - b);
  }
  function nextKey(objects, t) { return keyTimes(objects).find(k => k > t + 1e-6) ?? null; }
  function prevKey(objects, t) { const list = keyTimes(objects).filter(k => k < t - 1e-6); return list.length ? list[list.length - 1] : null; }

  // Euler filter: unwrap rotation keys so neighbours never jump by more than
  // 180°, which removes flips from gimbal-wrapped data.
  function eulerFilter(object) {
    let changed = 0;
    for (const chs of Object.values(object.anim?.layers || {})) for (const ch of ["rx", "ry", "rz"]) {
      const keys = sortKeys(chs?.[ch]);
      for (let i = 1; i < keys.length; i += 1) {
        const before = keys[i].v;
        while (keys[i].v - keys[i - 1].v > 180) keys[i].v -= 360;
        while (keys[i].v - keys[i - 1].v < -180) keys[i].v += 360;
        if (keys[i].v !== before) changed += 1;
      }
      if (chs?.[ch]) chs[ch] = keys;
    }
    return changed;
  }

  // Bake: sample the fully layered (or cached) result every `step` frames into
  // base-layer keys, then drop the other layers and any cache.
  function bake(object, settings, start, end, step = 1) {
    if (!hasAnimation(object)) return 0;
    const samples = [];
    for (let t = start; t <= end + 1e-9; t += step) samples.push([t, evaluateObject(object, t, settings)]);
    const channels = channelsFor(object).filter(ch => Object.values(object.anim.layers || {}).some(chs => chs?.[ch]?.length) || object.anim.cache);
    const base = {};
    for (const ch of channels) base[ch] = samples.map(([t, o]) => ({ t, v: getValue(o, ch), it: "linear", ot: "linear", bd: false }));
    object.anim = { layers: { base }, cache: null };
    return channels.length * samples.length;
  }

  // Geometry cache: per-frame channel values the player reads instead of the
  // curves (fast and frozen, like a Maya cache); delete it to edit curves.
  function createCache(object, settings, start, end) {
    if (!hasAnimation(object)) return null;
    const frames = [];
    for (let t = start; t <= end; t += 1) { const o = evaluateObject(Object.assign({}, object, { anim: Object.assign({}, object.anim, { cache: null }) }), t, settings); const row = {}; for (const ch of channelsFor(object)) row[ch] = getValue(o, ch); frames.push(row); }
    object.anim.cache = { start, end, frames, created: new Date().toISOString() };
    return object.anim.cache;
  }

  // ---------- Exchange --------------------------------------------------------

  // Rotation quaternion [x,y,z,w] for Continuum's Euler order (X, then Y, then Z).
  function quatFromEuler(degrees) {
    const [x, y, z] = degrees.map(v => (Number(v) || 0) * Math.PI / 360);
    const qx = [Math.sin(x), 0, 0, Math.cos(x)], qy = [0, Math.sin(y), 0, Math.cos(y)], qz = [0, 0, Math.sin(z), Math.cos(z)];
    const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
    return mul(qz, mul(qy, qx));
  }

  const usdName = (text, used) => { let base = String(text || "obj").replace(/[^A-Za-z0-9_]/g, "_").replace(/^([0-9])/, "_$1") || "obj"; let name = base, i = 1; while (used.has(name)) name = `${base}_${i++}`; used.add(name); return name; };
  const num = v => { const r = Math.round(Number(v) * 1e6) / 1e6; return Object.is(r, -0) ? "0" : String(r); };
  const tuple = a => `(${a.map(num).join(", ")})`;

  // USD (text .usda) with per-frame time samples; meshes in their unit local
  // space so the animated translate/rotate/scale ops place them.
  function usdFromScene(scene, options = {}) {
    const settings = options.settings || settingsOf(scene);
    const start = Math.round(options.start ?? settings.start), end = Math.round(options.end ?? settings.end);
    const localMesh = options.localMesh;
    if (typeof localMesh !== "function") throw new Error("USD export needs a local mesh provider.");
    const used = new Set();
    const lines = ["#usda 1.0", "(", '    defaultPrim = "Continuum"', "    metersPerUnit = 0.001", '    upAxis = "Y"', `    startTimeCode = ${start}`, `    endTimeCode = ${end}`, `    timeCodesPerSecond = ${settings.fps}`, `    framesPerSecond = ${settings.fps}`, '    doc = "Exported by Continuum"', ")", "", 'def Xform "Continuum"', "{"];
    for (const object of scene || []) {
      if (!object || isSettings(object) || object.visible === false || object.operation === "subtract") continue;
      const name = usdName(object.name || object.id, used), animated = hasAnimation(object);
      const ops = {
        translate: t => evaluateObject(object, t, settings).position,
        rotateXYZ: t => evaluateObject(object, t, settings).rotation,
        scale: t => object.primitive === "rig" ? [1, 1, 1] : evaluateObject(object, t, settings).dimensions
      };
      const attr = (type, op) => {
        if (!animated) return [`        ${type} xformOp:${op} = ${tuple(ops[op](start))}`];
        const samples = []; for (let t = start; t <= end; t += 1) samples.push(`            ${t}: ${tuple(ops[op](t))},`);
        return [`        ${type} xformOp:${op}.timeSamples = {`, ...samples, "        }"];
      };
      if (object.primitive === "rig" && object.rig?.kind === "camera") {
        lines.push(`    def Xform "${name}"`, "    {", ...attr("double3", "translate"), '        uniform token[] xformOpOrder = ["xformOp:translate"]', `        custom double3 continuum:aim = ${tuple(object.rig.target || [0, 0, 0])}`, '        def Camera "camera"', "        {", `            float focalLength = ${num(18 / Math.tan((Number(object.rig.fov) || 45) * Math.PI / 360))}`, "            float verticalAperture = 36", "        }", "    }");
        continue;
      }
      if (object.primitive === "rig" && object.rig?.kind === "light") {
        const type = object.rig.type === "directional" ? "DistantLight" : "SphereLight";
        lines.push(`    def Xform "${name}"`, "    {", ...attr("double3", "translate"), '        uniform token[] xformOpOrder = ["xformOp:translate"]', `        def ${type} "light"`, "        {", `            color3f inputs:color = ${tuple((object.rig.color || [1, 1, 1]).slice(0, 3))}`, `            float inputs:intensity = ${num(object.rig.intensity ?? 1)}`, ...(object.rig.type === "spot" ? [`            float shaping:cone:angle = ${num((object.rig.cone || 40) / 2)}`] : []), "        }", "    }");
        continue;
      }
      if (object.primitive === "rig") continue;
      const mesh = localMesh(object);
      const counts = new Array(mesh.indices.length / 3).fill(3);
      const color = Array.isArray(object.color) ? object.color.slice(0, 3) : [0.56, 0.64, 0.72];
      lines.push(`    def Xform "${name}"`, "    {", ...attr("double3", "translate"), ...attr("float3", "rotateXYZ"), ...attr("float3", "scale"), '        uniform token[] xformOpOrder = ["xformOp:translate", "xformOp:rotateXYZ", "xformOp:scale"]',
        '        def Mesh "geo"', "        {", `            int[] faceVertexCounts = [${counts.join(", ")}]`, `            int[] faceVertexIndices = [${mesh.indices.join(", ")}]`,
        `            point3f[] points = [${Array.from({ length: mesh.positions.length / 3 }, (_, i) => tuple(mesh.positions.slice(i * 3, i * 3 + 3))).join(", ")}]`,
        `            color3f[] primvars:displayColor = [${tuple(color)}]`, '            uniform token subdivisionScheme = "none"', "        }", "    }");
    }
    lines.push("}", "");
    return lines.join("\n");
  }

  // ---------- Camera sequencer -------------------------------------------------
  // Shots are stored on the scene settings (`settings.shots`). Each shot shows one
  // camera over a range of scene frames; enabled shots play one after another in
  // list order, so sequence frame 1 is the first frame of the first shot.
  function sequenceOf(settings) {
    const shots = [];
    let t = 1;
    for (const raw of settings?.shots || []) {
      if (!raw || raw.enabled === false || !raw.cameraId) continue;
      const start = Math.round(Number(raw.start) || 1), end = Math.max(start, Math.round(Number(raw.end) || start));
      const length = end - start + 1;
      shots.push(Object.assign({}, raw, { start, end, length, seqStart: t, seqEnd: t + length - 1 }));
      t += length;
    }
    return { shots, length: t - 1 };
  }
  // Which shot and scene frame a sequence frame shows (null outside the sequence).
  function shotAt(settings, seqFrame) {
    const f = Math.round(Number(seqFrame));
    const shot = sequenceOf(settings).shots.find(s => f >= s.seqStart && f <= s.seqEnd);
    return shot ? { shot, frame: shot.start + (f - shot.seqStart), seqFrame: f } : null;
  }
  function sequenceFrames(settings, step = 1) {
    const seq = sequenceOf(settings), out = [], by = Math.max(1, Math.round(Number(step) || 1));
    for (let f = 1; f <= seq.length; f += by) out.push(shotAt(settings, f));
    return out;
  }
  // CMX 3600 edit decision list: one cut per shot, source = scene frames,
  // record = sequence frames, both as non-drop-frame timecode.
  function timecode(frame, fps) {
    const r = Math.max(1, Math.round(Number(fps) || 24)), f = Math.max(0, Math.round(frame));
    const two = n => String(n).padStart(2, "0");
    return `${two(Math.floor(f / (r * 3600)))}:${two(Math.floor(f / (r * 60)) % 60)}:${two(Math.floor(f / r) % 60)}:${two(f % r)}`;
  }
  function sequenceEdl(settings, options = {}) {
    const fps = settings.fps || 24, seq = sequenceOf(settings);
    const title = String(options.title || "CONTINUUM SEQUENCE").replace(/[\r\n]/g, " ").slice(0, 70);
    const lines = [`TITLE: ${title}`, "FCM: NON-DROP FRAME", ""];
    seq.shots.forEach((shot, i) => {
      const reel = String(options.reel?.(shot) || shot.name || "AX").toUpperCase().replace(/[^A-Z0-9_]/g, "").slice(0, 8) || "AX";
      // Out points are exclusive in an EDL, so they sit one frame after the last frame shown.
      lines.push(`${String(i + 1).padStart(3, "0")}  ${reel.padEnd(8)} V     C        ${timecode(shot.start, fps)} ${timecode(shot.end + 1, fps)} ${timecode(shot.seqStart - 1, fps)} ${timecode(shot.seqEnd, fps)}`);
      lines.push(`* FROM CLIP NAME: ${String(shot.name || reel).replace(/[\r\n]/g, " ")}`);
      lines.push("");
    });
    return lines.join("\n");
  }

  const API = { channelLabel, CHANNELS, TRANSFORM, TANGENTS, SETTINGS_ID, DEFAULT_SETTINGS, channelsFor, getValue, setValue, evalCurve, slopes, settingsOf, settingsObject, isSettings, hasAnimation, channelValue, evaluateObject, evaluateScene, setKeys, deleteKeys, moveKeys, setTangents, keyTimes, nextKey, prevKey, eulerFilter, bake, createCache, sequenceOf, shotAt, sequenceFrames, sequenceEdl, timecode, quatFromEuler, usdFromScene, ensureAnim };
  global.ContinuumAnimationKernel = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
