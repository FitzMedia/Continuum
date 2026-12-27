"use strict";
// FX workspace for the 3D studio (Bifrost / nCloth / nHair-class basics):
// particle systems and emitters, particle instancer, fields (gravity, wind,
// turbulence, vortex, radial, drag), rigid bodies and colliders, cloth, ropes,
// hair, liquids, smoke and fire (fx-fluids.js). Simulations run in fx-kernel.js; this file creates the effects,
// edits them in the Effects panel, and shows the simulated result in the
// viewport (and so in renders, playblasts and the camera sequencer) at the
// current frame. Results are recomputed from the scene (they are
// deterministic), so only settings are saved; Bake turns rigid bodies into
// ordinary keyframes.
(function continuumFxStudio(global) {
  const doc = global.document;
  const FX = global.ContinuumFXKernel, AK = global.ContinuumAnimationKernel;
  if (!doc || !FX || !AK) return;
  const api = () => global.ContinuumCreatorAPI;
  const anim = () => global.ContinuumAnimation;
  const notify = (message, error = false) => api()?.notify?.(message, error);
  const clone = v => JSON.parse(JSON.stringify(v));
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

  // ---------- simulation cache ----------
  let sim = null, simSig = "", lastWorking = null, lastSig = "", pending = 0, busyNote = 0;
  const meshOf = o => {
    const T = global.ContinuumSceneTools, C = api()?.mechanical?.() || global.ContinuumCSG;
    try { if (T?.worldMeshOf && C) return T.worldMeshOf(o, C); } catch (_) { /* fall back */ }
    return FX.defaultMeshOf(o);
  };
  const solverOf = scene => Object.assign({}, FX.SOLVER_DEFAULTS, AK.settingsOf(scene).fx || {});
  // Everything a simulation depends on (meshes by hash, not by content).
  function signature(working) {
    if (working === lastWorking) return lastSig;
    const s = AK.settingsOf(working);
    const rows = working.filter(o => !AK.isSettings(o)).map(o => [o.id, o.primitive, o.position, o.rotation, o.dimensions, o.visible, o.mesh_hash || (o.mesh ? o.mesh.positions?.length : 0), o.rig || null, o.fx || null, o.anim?.layers || null]);
    lastWorking = working;
    lastSig = JSON.stringify([s.fps, s.start, s.fx || null, rows]);
    return lastSig;
  }
  // Scene as animated (keys and rigs) at a frame.
  function sceneAtFactory(working) {
    const settings = AK.settingsOf(working), memo = new Map();
    return frame => {
      if (memo.has(frame)) return memo.get(frame);
      let out = AK.evaluateScene(working, frame, settings);
      if (global.ContinuumRigKernel) { try { out = global.ContinuumRigKernel.evaluateRig(working, out, AK).scene; } catch (_) { /* rig errors show elsewhere */ } }
      if (memo.size > 4) memo.delete(memo.keys().next().value);
      memo.set(frame, out);
      return out;
    };
  }
  function simulationFor(working) {
    if (!FX.hasFx(working)) { sim = null; simSig = ""; return null; }
    const sig = signature(working);
    if (sim && sig === simSig) return sim;
    const s = AK.settingsOf(working);
    sim = new FX.Simulation(sceneAtFactory(working), { fps: s.fps, start: s.start, solver: solverOf(working), meshOf });
    simSig = sig;
    return sim;
  }

  // Viewport hook (called by the animation workspace for the current frame).
  function display(working, out, frame) {
    let s;
    try { s = simulationFor(working); } catch (error) { console.warn("Simulation failed:", error); return out; }
    if (!s) return out;
    const f = Math.round(frame);
    if (f <= s.start) return out;
    // While playing, keep to the frame budget and catch up in the background.
    const playing = anim()?.isPlaying?.();
    const done = s.advanceTo(f, playing ? 1000 / (s.fps * 1.6) : Infinity);
    if (!done && !pending) pending = global.setTimeout(() => { pending = 0; api()?.refreshViewport?.(); }, 0);
    if (!playing && s.lastMs > 700 && Date.now() - busyNote > 4000) { busyNote = Date.now(); notify(`Simulated up to frame ${s.frame}.`); }
    try { return FX.applyState(out, s.stateAt(f), f, { meshOf }); } catch (error) { console.warn("Simulation display failed:", error); return out; }
  }
  // Make sure the simulation has reached the current frame (renders, exports).
  function ensure() {
    const working = api()?.scene?.() || [];
    const s = simulationFor(working);
    if (!s) return false;
    const f = Math.round(anim()?.time?.() ?? s.start);
    if (s.frame < f) { s.advanceTo(f); api()?.refreshViewport?.(); }
    return true;
  }
  function reset() { sim = null; simSig = ""; lastWorking = null; api()?.refreshViewport?.(); }

  // ---------- creating effects ----------
  const scene = () => api()?.scene?.() || [];
  const selected = () => (api()?.selectedObjects?.() || []).filter(o => !AK.isSettings(o));
  const solids = () => selected().filter(o => o.primitive !== "rig");
  const baseObject = (name, extra) => Object.assign({ id: api().createId(), name, primitive: "rig", position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [10, 10, 10], color: [0.95, 0.75, 0.35, 1], visible: true, locked: false, operation: "add", group_id: null, created_from: "fx", mesh_hash: "", mesh: null, feature: null, modifiers: [], material: null, source_ids: [] }, extra);
  const add = (objects, message) => { api().mutateScene(list => list.push(...objects), { selection: objects.map(o => o.id), message }); reset(); openPanel(objects[0]?.id); return objects; };
  function patchObjects(ids, fn, message) {
    api().mutateScene(list => { for (const o of list) if (ids.includes(o.id)) fn(o); }, { selection: ids, message });
    reset();
  }
  const uniqueName = base => { const names = new Set(scene().map(o => o.name)); let i = 1, n = base; while (names.has(n)) n = `${base} ${++i}`; return n; };

  function createParticles(surfaceId) {
    const surface = surfaceId ? scene().find(o => o.id === surfaceId) : null;
    const rig = FX.merge(FX.DEFAULTS.particles, surface ? { emitter: { shape: "surface", surface: surface.id, speed: 120, spread: 15 } } : {});
    const at = surface ? surface.position.slice() : [0, 50, 0];
    const o = baseObject(uniqueName(surface ? `${surface.name} emitter` : "Particles"), { position: at, rig: Object.assign({ kind: "particles" }, rig), material: { model: "continuum-standard", metalness: 0, roughness: 0.35, emission: 0 } });
    return add([o], surface ? `Particles emit from ${surface.name}.` : "Added a particle system. Press Play to see it.");
  }
  function createField(type = "turbulence") {
    const o = baseObject(uniqueName(`${type[0].toUpperCase()}${type.slice(1)} field`), { position: [0, 80, 0], rig: Object.assign({ kind: "field" }, FX.merge(FX.DEFAULTS.field, { type, strength: type === "gravity" ? 9810 : type === "wind" ? 3000 : type === "drag" ? 2 : type === "vortex" ? 600 : type === "radial" ? 3000 : 2000, direction: type === "wind" ? [1, 0, 0] : type === "vortex" ? [0, 1, 0] : [0, -1, 0] })) });
    return add([o], `Added a ${type} field. It acts on particles, cloth, ropes and hair${type === "turbulence" ? "" : " and rigid bodies"}.`);
  }
  function setInstance() {
    const list = selected(), sys = list.find(o => o.rig?.kind === "particles") || scene().find(o => o.rig?.kind === "particles"), shape = list.find(o => o.primitive !== "rig");
    if (!sys) { notify("Create a particle system first (FX › Particles › Particle System).", true); return; }
    if (!shape) { notify("Select the object to copy onto each particle (and the particle system).", true); return; }
    patchObjects([sys.id], o => { o.rig.look = Object.assign({}, o.rig.look, { instance: shape.id }); }, `${shape.name} is copied onto every particle of ${sys.name}.`);
    notify(`${shape.name} is now copied onto every particle of ${sys.name}; the original is hidden while the effect plays.`);
    openPanel(sys.id);
  }
  function makeRigid(type) {
    const list = solids();
    if (!list.length) { notify(`Select the objects to make ${type === "passive" ? "colliders" : "rigid bodies"}.`, true); return; }
    patchObjects(list.map(o => o.id), o => {
      o.fx = Object.assign({}, o.fx);
      if (type === "passive") { o.fx.collider = clone(FX.DEFAULTS.collider); }
      else { o.fx.rigid = Object.assign(clone(FX.DEFAULTS.rigid), { mass: Math.max(0.01, Math.round(o.dimensions.reduce((a, b) => a * Math.abs(b), 1) * 1e-6 * 10) / 10 || 1) }); delete o.fx.collider; }
    }, type === "passive" ? `${list.length} collider${list.length === 1 ? "" : "s"}: particles, cloth, ropes, hair and rigid bodies bounce off ${list.length === 1 ? "it" : "them"}.` : `${list.length} rigid bod${list.length === 1 ? "y" : "ies"}. Press Play to drop ${list.length === 1 ? "it" : "them"}.`);
    openPanel(list[0].id);
  }
  function makeCloth() {
    const target = solids()[0];
    if (!target) { notify("Select a plate (or any object) to turn into cloth.", true); return; }
    const d = target.dimensions.map(v => Math.abs(Number(v) || 1));
    const longest = Math.max(d[0], d[2]), res = 30;
    const rx = Math.max(4, Math.round(res * d[0] / longest)), rz = Math.max(4, Math.round(res * d[2] / longest));
    const grid = FX.gridMesh(rx, rz);
    patchObjects([target.id], o => {
      o.primitive = "mesh";
      o.mesh = grid;
      o.mesh_hash = `fx-grid:${rx}x${rz}`;
      o.dimensions = [d[0], Math.max(1, d[1]), d[2]];
      o.fx = Object.assign({}, o.fx, { cloth: Object.assign(clone(FX.DEFAULTS.cloth), { pin: "none" }) });
      delete o.fx.rigid; delete o.fx.collider;
    }, `${target.name} is now cloth (${rx}×${rz} grid). Add a collider under it and press Play.`);
    openPanel(target.id);
  }
  // Liquids: a block of liquid, a pour from a nozzle, or filling an object's shape.
  const Fluids = () => global.ContinuumFluids;
  function createLiquid(mode = "box") {
    const D = Fluids().DEFAULTS.liquid, target = solids()[0];
    if (mode === "object" && !target) { notify("Select the object to fill with liquid.", true); return; }
    const rig = Object.assign({ kind: "liquid" }, clone(D), mode === "nozzle" ? { source: "nozzle", size: [16, 16, 16], start: 1, end: 48 } : mode === "object" ? { source: "object", object: target.id } : { source: "box", size: [60, 60, 60] });
    const position = mode === "object" ? target.position.slice() : mode === "nozzle" ? [0, 150, 0] : [0, 80, 0];
    const o = baseObject(uniqueName(mode === "object" ? `${target.name} liquid` : mode === "nozzle" ? "Pour" : "Liquid"), { position, color: [0.35, 0.62, 0.95, 1], material: { model: "continuum-standard", metalness: 0, roughness: 0.05, emission: 0 }, rig });
    return add([o], mode === "object" ? `${target.name} becomes liquid when you press Play.` : mode === "nozzle" ? "Added a pour (frames 1–48). Press Play." : "Added a block of liquid. Press Play to drop it.");
  }
  function createSmoke(fire = false) {
    const D = Fluids().DEFAULTS.smoke, source = solids()[0];
    const rig = Object.assign({ kind: "smoke" }, clone(D), fire ? { fuel: 1, temperature: 1.2, density: 0.4 } : {}, source ? { source: source.id } : {});
    const base = source ? source.position.slice() : [0, 0, 0];
    const position = [base[0], (source ? base[1] - (source.dimensions?.[1] || 20) / 2 : 0) + rig.size[1] / 2, base[2]];
    const o = baseObject(uniqueName(fire ? "Fire" : "Smoke"), { position, rig, color: fire ? [1, 0.5, 0.12, 1] : [0.72, 0.74, 0.78, 1] });
    return add([o], `${fire ? "Fire" : "Smoke"} ${source ? `from ${source.name}` : "at the bottom of its box"}: ${rig.size.join(" × ")} mm. Press Play.`);
  }

  // A display mesh for an effect's rest shape: simulate frame 0 of just that effect.
  function restMesh(effect, others) {
    const s = new FX.Simulation(() => others.concat([effect]), { fps: 24, start: 1, meshOf });
    const shown = FX.applyState(others.concat([effect]), s.stateAt(1), 1, { meshOf }).find(o => o.id === effect.id);
    return shown?.mesh || { positions: [], normals: [], indices: [] };
  }
  function createRope() {
    const list = solids();
    let points, pinEnd = false, startTo = null, endTo = null;
    if (list.length >= 2) { points = [list[0].position.slice(), list[1].position.slice()]; startTo = list[0].id; endTo = list[1].id; pinEnd = true; }
    else if (list.length === 1) { const p = list[0].position; points = [[p[0], p[1] - list[0].dimensions[1] / 2, p[2]], [p[0] + 150, p[1] - list[0].dimensions[1] / 2, p[2]]]; startTo = list[0].id; }
    else points = [[-100, 200, 0], [100, 200, 0]];
    const o = baseObject(uniqueName("Rope"), { primitive: "mesh", position: [0, 0, 0], dimensions: [1, 1, 1], color: [0.72, 0.6, 0.42, 1], material: { model: "continuum-standard", metalness: 0, roughness: 0.8, emission: 0 }, fx: { rope: Object.assign(clone(FX.DEFAULTS.rope), { points, pinStart: true, pinEnd, startTo, endTo }) } });
    o.mesh = restMesh(o, scene());
    o.mesh_hash = `fx-rope:${o.id}`;
    return add([o], list.length >= 2 ? `Rope from ${list[0].name} to ${list[1].name}.` : list.length === 1 ? `Rope hanging from ${list[0].name}.` : "Added a rope pinned at one end. Press Play.");
  }
  function createHair() {
    const surface = solids()[0];
    if (!surface) { notify("Select the object to grow hair on.", true); return; }
    const size = Math.max(...surface.dimensions.map(v => Math.abs(Number(v) || 1)));
    const o = baseObject(uniqueName(`${surface.name} hair`), { primitive: "mesh", position: [0, 0, 0], dimensions: [1, 1, 1], color: [0.32, 0.2, 0.12, 1], material: { model: "continuum-standard", metalness: 0, roughness: 0.5, emission: 0 }, fx: { hair: Object.assign(clone(FX.DEFAULTS.hair), { surface: surface.id, length: Math.round(Math.max(5, size * 0.35)) }) } });
    o.mesh = restMesh(o, scene());
    o.mesh_hash = `fx-hair:${o.id}:${JSON.stringify(o.fx.hair).length}`;
    // Hair collides with what it grows on.
    const out = add([o], `Grew ${o.fx.hair.count} hairs on ${surface.name}. Press Play to see them move.`);
    if (!surface.fx?.collider && !surface.fx?.rigid) patchObjects([surface.id], x => { x.fx = Object.assign({}, x.fx, { collider: clone(FX.DEFAULTS.collider) }); }, `${surface.name} keeps its hair outside.`);
    return out;
  }
  // Rebuild the rest mesh of ropes and hair after their settings change.
  function refreshRest(id) {
    const o = scene().find(x => x.id === id);
    if (!o || !(o.fx?.rope || o.fx?.hair)) return;
    const mesh = restMesh(o, scene().filter(x => x.id !== id));
    api().mutateScene(list => { const t = list.find(x => x.id === id); if (t) { t.mesh = mesh; t.mesh_hash = `fx-rest:${id}:${Date.now().toString(36)}`; } }, { message: `Updated ${o.name}.`, recordHistory: false });
  }

  // Rigid bodies → keyframes on every frame of the playback range.
  function bake() {
    const working = scene(), s = simulationFor(working);
    if (!s || !s.bodies.some(b => b.active)) { notify("There are no active rigid bodies to bake.", true); return; }
    const settings = AK.settingsOf(working);
    const keys = FX.bakeRigidKeys(s, s.start, settings.end);
    api().mutateScene(list => {
      for (const o of list) {
        const rows = keys.get(o.id);
        if (!rows) continue;
        for (const row of rows) AK.setKeys(o, row.t, { values: row.values, channels: ["tx", "ty", "tz", "rx", "ry", "rz"], tangent: "linear" });
        o.fx = Object.assign({}, o.fx); delete o.fx.rigid;
        if (!Object.keys(o.fx).length) delete o.fx;
      }
    }, { message: `Baked ${keys.size} rigid bod${keys.size === 1 ? "y" : "ies"} to keyframes (frames ${s.start}–${settings.end}).` });
    reset();
    notify(`Baked ${keys.size} rigid bod${keys.size === 1 ? "y" : "ies"} into keyframes: they now play, export (glTF, USD) and edit like any animation.`);
  }
  function removeEffect(id) {
    const o = scene().find(x => x.id === id);
    if (!o) return;
    if (o.primitive === "rig" && ["particles", "field", "liquid", "smoke"].includes(o.rig?.kind)) { api().mutateScene(list => { const i = list.findIndex(x => x.id === id); if (i >= 0) list.splice(i, 1); }, { message: `Removed ${o.name}.` }); }
    else if (o.fx?.rope || o.fx?.hair) { api().mutateScene(list => { const i = list.findIndex(x => x.id === id); if (i >= 0) list.splice(i, 1); }, { message: `Removed ${o.name}.` }); }
    else patchObjects([id], x => { delete x.fx; }, `${o.name} is no longer simulated.`);
    reset();
    drawPanel();
  }

  // ---------- Effects panel ----------
  const STYLE = `
.fxPanel{position:fixed;right:12px;top:120px;width:320px;max-height:calc(100vh - 140px);z-index:108;display:none;flex-direction:column;border:1px solid rgb(var(--line-rgb));border-radius:12px;background:rgb(var(--bg1-rgb));color:var(--text);font:500 12.5px/1.35 var(--font);box-shadow:0 18px 44px rgba(0,0,0,.55)}
.fxPanel.open{display:flex}
.fxHead{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid rgb(var(--line-rgb))}
.fxHead strong{flex:1;font-size:12px;letter-spacing:.08em;text-transform:uppercase}
.fxBody{overflow:auto;padding:8px 12px 14px;display:grid;gap:10px}
.fxBody h4{margin:6px 0 0;color:var(--muted);font:700 11.5px var(--font);letter-spacing:.09em;text-transform:uppercase}
.fxGrid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px 8px}
.fxGrid label{display:grid;gap:3px;min-width:0;color:var(--muted);font-size:11.5px}
.fxGrid label.wide{grid-column:1 / -1}
.fxGrid label.chk{display:flex;align-items:center;gap:6px;color:var(--soft)}
.fxPanel input,.fxPanel select{box-sizing:border-box;width:100%;min-width:0;height:27px;border:1px solid rgb(var(--line2-rgb));border-radius:6px;background:rgb(var(--bg1-rgb));color:var(--text);font:500 12px var(--font);padding:0 6px}
.fxPanel label.chk input{width:auto;height:auto}
.fxBtn{height:28px;padding:0 10px;border:1px solid rgb(var(--line2-rgb));border-radius:7px;background:transparent;color:var(--text);font:600 12px var(--font);cursor:pointer}
.fxBtn:hover{background:rgba(255,255,255,.05)}.fxBtn.primary{border-color:transparent;background:var(--signal,rgb(var(--accent-rgb)));color:var(--on-accent)}
.fxRow{display:flex;flex-wrap:wrap;gap:6px}
.fxList button{display:flex;width:100%;justify-content:space-between;gap:8px;margin:2px 0;padding:5px 8px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--text);font:500 12px var(--font);cursor:pointer;text-align:left}
.fxList button.active{border-color:var(--signal,rgb(var(--accent-rgb)))}
.fxList small{color:var(--muted)}
.fxHint{color:var(--muted);font-size:11.5px;line-height:1.45}
#fxCommands{display:none}`;
  let root = null, focusId = null;
  const kindOf = o => o.rig?.kind === "particles" ? "Particles" : o.rig?.kind === "liquid" ? "Liquid" : o.rig?.kind === "smoke" ? (Number(o.rig.fuel) > 0 ? "Fire" : "Smoke") : o.rig?.kind === "field" ? `${o.rig.type || "turbulence"} field` : o.fx?.rigid ? (o.fx.rigid.type === "passive" ? "Passive rigid body" : "Rigid body") : o.fx?.cloth ? "Cloth" : o.fx?.rope ? "Rope" : o.fx?.hair ? "Hair" : o.fx?.collider ? "Collider" : "";
  const effects = () => scene().filter(o => kindOf(o));
  // Field specs: [path, label, type, options]
  const SPECS = {
    particles: [["emitter.shape", "Emit from", "select", [["point", "A point"], ["sphere", "Inside a sphere"], ["box", "Inside a box"], ["surface", "An object's surface"]]], ["emitter.surface", "Surface object", "object"], ["emitter.size", "Emitter size (mm)", "number"], ["emitter.rate", "Particles per second", "number"], ["emitter.start", "First frame", "number"], ["emitter.end", "Last frame", "number"], ["emitter.lifetime", "Lifetime (s)", "number"], ["emitter.lifetimeRandom", "Lifetime variation", "number"], ["emitter.speed", "Speed (mm/s)", "number"], ["emitter.spread", "Spread (°)", "number"], ["emitter.max", "Most particles", "number"], ["emitter.seed", "Random seed", "number"], ["look.size", "Particle size (mm)", "number"], ["look.sizeRandom", "Size variation", "number"], ["look.instance", "Copy this object onto each", "object"], ["look.alignToVelocity", "Point copies along their motion", "check"], ["physics.drag", "Air drag", "number"], ["physics.bounce", "Bounce", "number"], ["physics.friction", "Friction", "number"], ["physics.collide", "Collide with ground and colliders", "check"]],
    field: [["type", "Field", "select", FX.FIELD_TYPES.map(t => [t, t[0].toUpperCase() + t.slice(1)])], ["strength", "Strength", "number"], ["direction", "Direction (x, y, z)", "vector"], ["radius", "Reach (mm, 0 = everywhere)", "number"], ["size", "Swirl size (mm)", "number"], ["speed", "Swirl speed", "number"]],
    rigid: [["type", "Body", "select", [["active", "Active (falls and collides)"], ["passive", "Passive (moves only by animation)"]]], ["mass", "Mass (kg)", "number"], ["bounce", "Bounce", "number"], ["friction", "Friction", "number"], ["shape", "Collision shape", "select", [["auto", "Automatic"], ["box", "Box"], ["sphere", "Sphere"]]]],
    collider: [["bounce", "Bounce", "number"], ["friction", "Friction", "number"]],
    cloth: [["pin", "Pin", "select", [["none", "Nothing (falls freely)"], ["top", "Top edge"], ["corners", "Corners"], ["left", "Left edge"], ["right", "Right edge"], ["back", "Back edge"]]], ["pinTo", "Pins follow", "object"], ["stretch", "Stretch resistance", "number"], ["bend", "Bend resistance", "number"], ["mass", "Weight (kg/m²)", "number"], ["damping", "Damping", "number"], ["friction", "Friction", "number"], ["thickness", "Thickness (mm)", "number"]],
    rope: [["segments", "Segments", "number"], ["radius", "Radius (mm)", "number"], ["stiffness", "Stiffness", "number"], ["pinStart", "Pin the start", "check"], ["startTo", "Start follows", "object"], ["pinEnd", "Pin the end", "check"], ["endTo", "End follows", "object"]],
    hair: [["count", "Hairs", "number"], ["length", "Length (mm)", "number"], ["lengthRandom", "Length variation", "number"], ["segments", "Segments", "number"], ["thickness", "Thickness (mm)", "number"], ["stiffness", "Stiffness", "number"], ["curl", "Curl", "number"], ["seed", "Random seed", "number"]],
    liquid: [["source", "Liquid from", "select", [["box", "A block (size below)"], ["sphere", "A ball (size below)"], ["object", "Fill an object's shape"], ["nozzle", "A pour (nozzle)"]]], ["object", "Object to fill", "object"], ["size", "Size or nozzle width (x, y, z mm)", "vector"], ["spacing", "Particle spacing (mm)", "number"], ["viscosity", "Thickness (0 water … 1 honey)", "number"], ["tension", "Surface tension", "number"], ["speed", "Pour speed (mm/s)", "number"], ["direction", "Pour direction (x, y, z)", "vector"], ["start", "Pour from frame", "number"], ["end", "Pour to frame", "number"], ["tank", "Tank (w, h, d mm; blank = none)", "vector"], ["max", "Most particles", "number"], ["iterations", "Solver passes", "number"]],
    smoke: [["size", "Box size (x, y, z mm)", "vector"], ["resolution", "Detail (cells on the longest side)", "number"], ["source", "Emit from", "object"], ["sourceRadius", "Source size when none (mm)", "number"], ["density", "Smoke", "number"], ["temperature", "Heat", "number"], ["fuel", "Fuel (more than 0 = fire)", "number"], ["start", "First frame", "number"], ["end", "Last frame", "number"], ["buoyancy", "Rise", "number"], ["weight", "Smoke weight", "number"], ["vorticity", "Swirl detail", "number"], ["dissipation", "Fade", "number"], ["cooling", "Cooling", "number"], ["burnRate", "Burn rate", "number"], ["flameHeat", "Flame heat", "number"], ["smokeFromFire", "Smoke from flames", "number"], ["threshold", "Visible from density", "number"]],
    solver: [["gravity", "Gravity (mm/s²)", "number"], ["substeps", "Steps per frame", "number"], ["ground", "Ground plane", "check"], ["groundHeight", "Ground height (mm)", "number"]]
  };
  const getPath = (obj, path) => path.split(".").reduce((v, k) => (v == null ? v : v[k]), obj);
  const setPath = (obj, path, value) => { const keys = path.split("."), last = keys.pop(); let t = obj; for (const k of keys) { if (!t[k] || typeof t[k] !== "object") t[k] = {}; t = t[k]; } t[last] = value; };
  function fieldsHtml(group, data) {
    const objects = scene().filter(o => o.primitive !== "rig" && !o.fx?.rope && !o.fx?.hair);
    return `<div class="fxGrid">${SPECS[group].map(([path, label, type, options]) => {
      const v = getPath(data, path), attr = `data-fx-group="${group}" data-fx-path="${path}"`;
      if (type === "select") return `<label class="wide">${label}<select ${attr}>${options.map(([k, t]) => `<option value="${k}"${String(v) === k ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
      if (type === "object") return `<label class="wide">${label}<select ${attr}><option value="">None</option>${objects.map(o => `<option value="${esc(o.id)}"${o.id === v ? " selected" : ""}>${esc(o.name)}</option>`).join("")}</select></label>`;
      if (type === "check") return `<label class="chk wide"><input type="checkbox" ${attr}${v !== false && v != null ? " checked" : ""}>${label}</label>`;
      if (type === "vector") return `<label class="wide">${label}<input ${attr} value="${esc(v == null ? "" : (Array.isArray(v) ? v : [v, v, v]).join(", "))}"></label>`;
      return `<label>${label}<input type="number" step="any" ${attr} value="${esc(v ?? "")}"></label>`;
    }).join("")}</div>`;
  }
  function build() {
    if (root) return root;
    const style = doc.createElement("style"); style.textContent = STYLE; doc.head.appendChild(style);
    root = doc.createElement("section");
    root.id = "fxPanel"; root.className = "fxPanel"; root.setAttribute("aria-label", "Effects");
    root.innerHTML = `<div class="fxHead"><strong>Effects</strong><button class="fxIcon fxBtn" id="fxClose" type="button" aria-label="Close effects panel">✕</button></div><div class="fxBody" id="fxBody"></div>
<div id="fxCommands">${["panel", "particles", "emitter", "instancer", "field", "rigid", "collider", "cloth", "rope", "hair", "liquid", "pour", "fill", "smoke", "fire", "bake", "reset"].map(c => `<button type="button" data-fx-command="${c}"></button>`).join("")}</div>`;
    doc.body.appendChild(root);
    root.querySelector("#fxClose").addEventListener("click", () => root.classList.remove("open"));
    root.querySelectorAll("[data-fx-command]").forEach(b => b.addEventListener("click", () => command(b.dataset.fxCommand)));
    const body = root.querySelector("#fxBody");
    body.addEventListener("change", onField);
    body.addEventListener("click", e => {
      const pick = e.target.closest("[data-fx-pick]"); if (pick) { focusId = pick.dataset.fxPick; api().selectIds([focusId]); drawPanel(); return; }
      const act = e.target.closest("[data-fx-act]")?.dataset.fxAct;
      if (act === "bake") bake(); else if (act === "reset") { reset(); notify("The simulation will run again from the first frame."); } else if (act === "remove" && focusId) removeEffect(focusId);
      else if (act && act.startsWith("add-")) command(act.slice(4));
    });
    return root;
  }
  function openPanel(id) { build(); if (id) focusId = id; root.classList.add("open"); drawPanel(); }
  function drawPanel() {
    if (!root || !root.classList.contains("open")) return;
    const list = effects(), sel = (api()?.selectedIds?.() || [])[0];
    if (sel && list.some(o => o.id === sel)) focusId = sel;
    if (!list.some(o => o.id === focusId)) focusId = list[0]?.id || null;
    const o = list.find(x => x.id === focusId);
    const solver = solverOf(scene());
    let editor = "";
    if (o) {
      const groups = o.rig?.kind === "particles" ? [["particles", FX.merge(FX.DEFAULTS.particles, o.rig)]] : o.rig?.kind === "field" ? [["field", FX.merge(FX.DEFAULTS.field, o.rig)]] : o.rig?.kind === "liquid" ? [["liquid", Fluids().merge(Fluids().DEFAULTS.liquid, o.rig)]] : o.rig?.kind === "smoke" ? [["smoke", Fluids().merge(Fluids().DEFAULTS.smoke, o.rig)]] : [];
      for (const k of ["rigid", "collider", "cloth", "rope", "hair"]) if (o.fx?.[k]) groups.push([k, FX.merge(FX.DEFAULTS[k], o.fx[k])]);
      editor = `<h4>${esc(o.name)} · ${esc(kindOf(o))}</h4>${groups.map(([g, d]) => fieldsHtml(g, d)).join("")}<div class="fxRow"><button class="fxBtn" type="button" data-fx-act="remove">Remove effect</button></div>`;
    }
    root.querySelector("#fxBody").innerHTML = `
<div class="fxRow"><button class="fxBtn" type="button" data-fx-act="add-particles">Particles</button><button class="fxBtn" type="button" data-fx-act="add-field">Field</button><button class="fxBtn" type="button" data-fx-act="add-rigid">Rigid body</button><button class="fxBtn" type="button" data-fx-act="add-collider">Collider</button><button class="fxBtn" type="button" data-fx-act="add-cloth">Cloth</button><button class="fxBtn" type="button" data-fx-act="add-rope">Rope</button><button class="fxBtn" type="button" data-fx-act="add-hair">Hair</button><button class="fxBtn" type="button" data-fx-act="add-liquid">Liquid</button><button class="fxBtn" type="button" data-fx-act="add-smoke">Smoke</button><button class="fxBtn" type="button" data-fx-act="add-fire">Fire</button></div>
<div class="fxList">${list.length ? list.map(x => `<button type="button" data-fx-pick="${esc(x.id)}" class="${x.id === focusId ? "active" : ""}"><span>${esc(x.name)}</span><small>${esc(kindOf(x))}</small></button>`).join("") : `<p class="fxHint">No effects yet. Select objects and add one above, or use the FX menus.</p>`}</div>
${editor}
<h4>Solver</h4>${fieldsHtml("solver", solver)}
<div class="fxRow"><button class="fxBtn primary" type="button" data-fx-act="bake">Bake rigid bodies to keys</button><button class="fxBtn" type="button" data-fx-act="reset">Re-simulate</button></div>
<p class="fxHint">Effects play with the Time Slider and show up in renders and playblasts. They are worked out again from the scene each time, so only their settings are saved.</p>`;
  }
  function onField(e) {
    const el = e.target, group = el.dataset.fxGroup, path = el.dataset.fxPath;
    if (!group) return;
    let value = el.type === "checkbox" ? el.checked : el.tagName === "SELECT" ? (el.value === "" ? null : el.value) : el.value;
    const spec = SPECS[group].find(s => s[0] === path);
    if (spec[2] === "number") value = num(value, 0);
    if (spec[2] === "vector" && path === "tank" && !String(value).trim()) value = null;
    else if (spec[2] === "vector") { const parts = String(value).split(/[ ,]+/).map(Number).filter(Number.isFinite); if (parts.length !== 3) { notify("Type three numbers: x, y, z.", true); return; } value = parts; }
    if (group === "solver") {
      const s = AK.settingsOf(scene()); s.fx = Object.assign({}, FX.SOLVER_DEFAULTS, s.fx || {}); setPath(s.fx, path, value);
      api().mutateScene(list => { const i = list.findIndex(AK.isSettings); const node = AK.settingsObject(s); if (i >= 0) list[i] = node; else list.push(node); }, { message: "Changed the solver settings." });
      reset(); return;
    }
    const id = focusId;
    patchObjects([id], o => {
      if (["particles", "field", "liquid", "smoke"].includes(group)) { setPath(o.rig, path, value); if (group === "field" && path === "type") o.name = uniqueName(`${value[0].toUpperCase()}${value.slice(1)} field`); }
      else { o.fx = Object.assign({}, o.fx); o.fx[group] = Object.assign({}, o.fx[group]); setPath(o.fx[group], path, value); }
    }, "Changed an effect.");
    if (group === "rope" || group === "hair") refreshRest(id);
    drawPanel();
  }

  function command(name) {
    switch (name) {
      case "panel": openPanel(); break;
      case "particles": createParticles(); break;
      case "emitter": { const s = solids()[0]; if (!s) { notify("Select the object particles should come from.", true); return; } createParticles(s.id); break; }
      case "instancer": setInstance(); break;
      case "field": createField("turbulence"); break;
      case "rigid": makeRigid("active"); break;
      case "collider": makeRigid("passive"); break;
      case "cloth": makeCloth(); break;
      case "rope": createRope(); break;
      case "hair": createHair(); break;
      case "liquid": createLiquid("box"); break;
      case "pour": createLiquid("nozzle"); break;
      case "fill": createLiquid("object"); break;
      case "smoke": createSmoke(false); break;
      case "fire": createSmoke(true); break;
      case "bake": bake(); break;
      case "reset": reset(); break;
      default: break;
    }
  }

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", build); else build();
  // Keep the panel in step with selection and undo.
  let panelSig = "";
  global.setInterval(() => {
    if (!root?.classList.contains("open") || root.contains(doc.activeElement)) return;
    const sig = JSON.stringify([api()?.selectedIds?.() || [], effects().map(o => [o.id, o.name, o.rig, o.fx])]);
    if (sig !== panelSig) { panelSig = sig; drawPanel(); }
  }, 600);

  global.ContinuumFX = { display, ensure, reset, command, openPanel, bake, simulation: () => simulationFor(scene()), createField, createParticles, createLiquid, createSmoke, removeEffect };
})(typeof window !== "undefined" ? window : globalThis);
