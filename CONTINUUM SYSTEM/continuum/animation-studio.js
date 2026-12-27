"use strict";
// Animation workspace for the 3D studio (Maya-class): Time Slider with
// playback range and auto key, Set Key / Breakdown / Key Selected, Graph
// Editor (curves, tangents, Euler filter), Dope Sheet, Animation Layers,
// Bake Simulation, Geometry Cache, Playblast (WebM), and animated glTF / USD.
// Keys live on each object's `anim`; the rest scene is never overwritten, the
// viewport shows objects at the current frame through ContinuumAnimation.
(function continuumAnimationStudio(global) {
  const doc = global.document;
  const K = global.ContinuumAnimationKernel;
  if (!doc || !K) return;
  const api = () => global.ContinuumCreatorAPI;
  const notify = (message, error = false) => api()?.notify?.(message, error);
  const clone = value => JSON.parse(JSON.stringify(value));
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  let time = 1, playing = false, autoKey = false, activeLayer = "base", timelineOpen = false;
  let lastSig = new Map(), playHandle = 0, editorTab = "graph";
  const graph = { view: null, selected: [], hidden: new Set(), drag: null };
  const dope = { selected: [], drag: null };

  const scene = () => api()?.scene?.() || [];
  const settings = () => K.settingsOf(scene());
  const selected = () => (api()?.selectedObjects?.() || []).filter(o => !K.isSettings(o));
  const sigOf = o => JSON.stringify([o.position, o.rotation, o.dimensions, o.rig?.fov, o.rig?.intensity]);

  // ---------- Viewport hook ---------------------------------------------------
  // Animated objects show at the current frame. An object the user has just
  // moved shows as moved (pending) until the frame changes or it is keyed,
  // matching Maya; with Auto Key on, the change is keyed immediately.
  function displayScene(working) {
    const s = K.settingsOf(working), out = [];
    let autoKeyed = null;
    for (const o of working) {
      if (!K.hasAnimation(o)) { out.push(o); continue; }
      const sig = sigOf(o);
      if (!lastSig.has(o.id)) lastSig.set(o.id, sig);
      if (lastSig.get(o.id) !== sig) {
        if (autoKey && !playing) { (autoKeyed = autoKeyed || []).push(o.id); out.push(o); continue; }
        out.push(o); continue; // pending: show the user's edit
      }
      out.push(K.evaluateObject(o, time, s));
    }
    if (autoKeyed) global.setTimeout(() => keyObjects(autoKeyed, { changedOnly: true, label: "Auto Key" }), 0);
    // Rigs (driven keys, constraints, skeletons, IK, skin, blend shapes, clusters).
    let shown = out;
    if (global.ContinuumRigKernel) { try { shown = global.ContinuumRigKernel.evaluateRig(working, out, K).scene; } catch (error) { console.warn("Rig evaluation failed:", error); } }
    // Effects (particles, rigid bodies, cloth, ropes, hair) at this frame.
    if (global.ContinuumFX) shown = global.ContinuumFX.display(working, shown, time);
    return shown;
  }
  function settle() { lastSig = new Map(scene().filter(K.hasAnimation).map(o => [o.id, sigOf(o)])); }
  function setTime(t, options = {}) {
    const s = settings();
    time = Math.round(Math.max(s.min, Math.min(s.max, Number(t) || s.start)) * 1000) / 1000;
    settle();
    api()?.refreshViewport?.();
    if (!options.quiet) drawTimeline();
    if (!options.quiet || editorOpen()) drawEditor();
  }

  // ---------- Settings (stored on the hidden scene-settings rig) ------------
  function saveSettings(next, message, history = true) {
    api().mutateScene(list => {
      const i = list.findIndex(K.isSettings);
      const node = K.settingsObject(next);
      if (i >= 0) list[i] = node; else list.push(node);
    }, { message, recordHistory: history });
    drawTimeline(); drawEditor();
  }

  // ---------- Keying --------------------------------------------------------
  // Value the active layer must hold so the layered result equals `target`.
  function layerValue(object, ch, target, s) {
    if (activeLayer === "base") return target;
    const layer = s.layers.find(l => l.id === activeLayer);
    if (!layer) return target;
    const without = K.channelValue(Object.assign({}, object, { anim: Object.assign({}, object.anim, { layers: Object.fromEntries(Object.entries(object.anim?.layers || {}).filter(([id]) => id !== activeLayer)) }) }), ch, time, s);
    const w = Math.max(1e-6, Number(layer.weight ?? 1));
    return layer.mode === "additive" ? (target - without) / w : without + (target - without) / w;
  }
  function keyObjects(ids, options = {}) {
    const s = settings();
    const display = new Map(displayScene(scene()).map(o => [o.id, o]));
    let keys = 0, objects = 0;
    api().mutateScene(list => {
      for (const o of list) {
        if (!ids.includes(o.id) || K.isSettings(o)) continue;
        const shown = display.get(o.id) || o;
        const current = K.hasAnimation(o) ? K.evaluateObject(o, time, s) : o;
        let channels = options.channels || K.channelsFor(o);
        if (options.changedOnly) channels = channels.filter(ch => Math.abs(K.getValue(shown, ch) - K.getValue(current, ch)) > 1e-9 || !K.hasAnimation(o));
        if (!channels.length) continue;
        const values = Object.fromEntries(channels.map(ch => [ch, layerValue(o, ch, K.getValue(shown, ch), s)]));
        const n = K.setKeys(o, time, { channels, values, layer: activeLayer, breakdown: options.breakdown, tangent: options.tangent });
        if (n) { keys += n; objects += 1; }
      }
    }, { message: undefined });
    settle(); api().refreshViewport(); drawTimeline(); drawEditor();
    if (!options.silent) notify(keys ? `${options.label || "Set Key"}: ${keys} key${keys === 1 ? "" : "s"} on ${objects} object${objects === 1 ? "" : "s"} at frame ${fmtT(time)}${activeLayer !== "base" ? ` (layer ${layerName(activeLayer)})` : ""}.` : `${options.label || "Set Key"}: nothing changed to key.`);
    return keys;
  }
  // Selection plus the active character set's members (Maya character sets).
  const requireSel = () => {
    const s = settings(), set = (s.characterSets || []).find(c => c.name === s.activeCharacterSet);
    const live = new Set(scene().map(o => o.id));
    const ids = Array.from(new Set(selected().map(o => o.id).concat(set ? set.ids.filter(id => live.has(id)) : [])));
    if (!ids.length) throw new Error("Select the objects to animate first.");
    return ids;
  };
  const layerName = id => settings().layers.find(l => l.id === id)?.name || id;
  const fmtT = t => Number.isInteger(t) ? String(t) : t.toFixed(2);

  // ---------- Timeline UI -----------------------------------------------------
  const css = `
#animTimeline{position:absolute;left:8px;right:236px;bottom:34px;z-index:30;display:none;grid-template-columns:auto 52px minmax(0,1fr) 52px auto;gap:6px;align-items:center;padding:6px 8px;background:rgb(var(--bg1-rgb) / 0.92);border:1px solid rgb(var(--accent-rgb) / 0.28);border-radius:6px;font-family:inherit;color:var(--text)}
#animTimeline.open{display:grid}
#animTimeline button{font-family:inherit;font-size:12px;font-weight:600;letter-spacing:.06em;min-width:24px;height:24px;padding:0 6px;border:1px solid rgb(var(--accent-rgb) / 0.3);background:rgb(var(--bg3-rgb) / 0.85);color:var(--text);border-radius:3px;cursor:pointer}
#animTimeline button.active{background:rgba(220,70,70,.45);border-color:#e66}
#animTimeline input,#animTimeline select{width:100%;box-sizing:border-box;height:24px;background:rgb(var(--bg1-rgb));border:1px solid rgb(var(--line2-rgb));color:var(--text);border-radius:3px;font-size:12.5px;padding:0 4px;font-family:inherit}
.animGroup{display:flex;gap:3px;align-items:center}
#animTrack{width:100%;height:30px;display:block;cursor:pointer}
#animWindow{position:absolute;left:70px;bottom:100px;width:min(820px,calc(100% - 320px));height:360px;z-index:31;display:none;flex-direction:column;background:rgb(var(--bg1-rgb) / 0.96);border:1px solid rgb(var(--accent-rgb) / 0.35);border-radius:6px;color:var(--text);font-family:inherit}
#animWindow.open{display:flex}
#animWindow header{display:flex;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid rgba(255,255,255,.07);cursor:move}
#animWindow header strong{font-size:12px;letter-spacing:.14em;color:rgb(var(--accent-rgb));margin-right:6px}
#animWindow header button,#animWindow .animTools button{font-family:inherit;font-size:12px;font-weight:600;letter-spacing:.08em;padding:5px 7px;border:1px solid rgb(var(--accent-rgb) / 0.3);background:rgb(var(--bg3-rgb) / 0.85);color:var(--text);border-radius:3px;cursor:pointer}
#animWindow header button.active{background:rgb(var(--accent-rgb) / 0.3);border-color:rgb(var(--accent-rgb))}
#animWindow .animClose{margin-left:auto;font-size:15px;background:none;border:0}
#animWindow .animTools{display:flex;flex-wrap:wrap;gap:4px;padding:6px 8px;border-bottom:1px solid rgba(255,255,255,.05)}
#animBody{flex:1;display:grid;grid-template-columns:170px minmax(0,1fr);grid-template-rows:minmax(0,1fr);min-height:0;overflow:hidden}
.animCanvasWrap{position:relative;min-width:0;min-height:0}
#animChannels{overflow:auto;border-right:1px solid rgba(255,255,255,.06);font-size:12.5px;padding:4px}
#animChannels label{display:flex;gap:6px;align-items:center;padding:2px 3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
#animChannels .animObj{color:rgb(var(--warn-rgb));font-weight:600;margin-top:4px}
#animCanvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:crosshair}
.animLayers{padding:10px;display:flex;flex-direction:column;gap:6px;font-size:12.5px;overflow:auto;grid-column:1/3}
.animLayerRow{display:grid;grid-template-columns:22px 1fr 90px 110px 60px 26px;gap:6px;align-items:center;padding:4px 6px;border:1px solid rgba(255,255,255,.06);border-radius:4px}
.animLayerRow.active{border-color:rgb(var(--accent-rgb) / 0.6);background:rgb(var(--accent-rgb) / 0.12)}
.animLayerRow input[type=text],.animLayerRow select{background:rgb(var(--bg1-rgb));border:1px solid rgb(var(--line2-rgb));color:var(--text);border-radius:3px;font-size:12.5px;padding:2px 4px;min-width:0}
.animLayerRow button{background:none;border:0;color:var(--soft);cursor:pointer}
.animNote{font-size:12px;color:var(--muted);margin:0}
`;
  function injectStyles() { if (doc.getElementById("animationStudioStyles")) return; const st = doc.createElement("style"); st.id = "animationStudioStyles"; st.textContent = css; doc.head.appendChild(st); }

  function buildTimeline() {
    const host = doc.getElementById("viewportWrap");
    if (!host || doc.getElementById("animTimeline")) return;
    const bar = doc.createElement("div");
    bar.id = "animTimeline";
    bar.innerHTML = `<div class="animGroup"><button type="button" data-anim="first" title="Go to start">|◀</button><button type="button" data-anim="prev-key" title="Previous key (,)">◀◆</button><button type="button" data-anim="prev-frame" title="Previous frame (Alt+,)">◀</button><button type="button" data-anim="play" id="animPlay" title="Play / stop (Alt+V)">▶</button><button type="button" data-anim="next-frame" title="Next frame (Alt+.)">▶</button><button type="button" data-anim="next-key" title="Next key (.)">◆▶</button><button type="button" data-anim="last" title="Go to end">▶|</button></div>
      <input id="animStart" type="number" step="1" title="Playback start">
      <canvas id="animTrack" title="Click or drag to change the frame"></canvas>
      <input id="animEnd" type="number" step="1" title="Playback end">
      <div class="animGroup"><input id="animFrame" type="number" step="1" style="width:58px" title="Current frame"><select id="animFps" style="width:62px" title="Frames per second">${[12, 24, 25, 30, 48, 50, 60].map(f => `<option value="${f}">${f} fps</option>`).join("")}</select><button type="button" data-anim="key" title="Set Key (S)">KEY</button><button type="button" id="animAuto" data-anim="auto" title="Auto Key">AUTO</button><button type="button" data-anim="editor" title="Graph Editor">GRAPH</button><button type="button" data-anim="close" title="Hide the Time Slider">×</button></div>`;
    host.appendChild(bar);
    bar.querySelectorAll("[data-anim]").forEach(b => b.addEventListener("click", () => run({ first: "go-start", last: "go-end", "prev-key": "prev-key", "next-key": "next-key", "prev-frame": "prev-frame", "next-frame": "next-frame", play: "play", key: "set-key", auto: "auto-key", editor: "graph-editor", close: "timeline" }[b.dataset.anim])));
    const commitRange = () => { const s = settings(); const a = Math.round(Number(bar.querySelector("#animStart").value)), b = Math.round(Number(bar.querySelector("#animEnd").value)); if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) { notify("The playback end must come after the start.", true); return drawTimeline(); } saveSettings(Object.assign(s, { start: a, end: b, min: Math.min(s.min, a), max: Math.max(s.max, b) }), `Playback range ${a}–${b}.`); };
    bar.querySelector("#animStart").addEventListener("change", commitRange);
    bar.querySelector("#animEnd").addEventListener("change", commitRange);
    bar.querySelector("#animFrame").addEventListener("change", e => setTime(Math.round(Number(e.target.value))));
    bar.querySelector("#animFps").addEventListener("change", e => { const s = settings(); s.fps = Number(e.target.value); saveSettings(s, `Playback rate ${s.fps} fps.`); });
    bar.querySelectorAll("input,select").forEach(n => n.addEventListener("keydown", e => e.stopPropagation()));
    const track = bar.querySelector("#animTrack");
    const scrub = e => { const r = track.getBoundingClientRect(), s = settings(); setTime(Math.round(s.start + Math.max(0, Math.min(1, (e.clientX - r.left - 8) / Math.max(1, r.width - 16))) * (s.end - s.start))); };
    track.addEventListener("pointerdown", e => { track.setPointerCapture(e.pointerId); scrub(e); const move = ev => scrub(ev), up = () => { track.removeEventListener("pointermove", move); track.removeEventListener("pointerup", up); }; track.addEventListener("pointermove", move); track.addEventListener("pointerup", up); });
    global.addEventListener("resize", drawTimeline);
  }

  function drawTimeline() {
    const bar = doc.getElementById("animTimeline");
    if (!bar || !bar.classList.contains("open")) return;
    const s = settings();
    for (const [id, v] of [["animStart", s.start], ["animEnd", s.end], ["animFrame", fmtT(time)]]) { const n = bar.querySelector("#" + id); if (doc.activeElement !== n) n.value = v; }
    bar.querySelector("#animFps").value = String(s.fps);
    bar.querySelector("#animAuto").classList.toggle("active", autoKey);
    bar.querySelector("#animPlay").textContent = playing ? "■" : "▶";
    const c = bar.querySelector("#animTrack"), r = c.getBoundingClientRect(), dpr = global.devicePixelRatio || 1;
    c.width = Math.max(1, Math.round(r.width * dpr)); c.height = Math.max(1, Math.round(r.height * dpr));
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, r.width, r.height);
    const x = t => 8 + (t - s.start) / Math.max(1, s.end - s.start) * (r.width - 16);
    g.fillStyle = "rgba(255,255,255,.04)"; g.fillRect(8, 4, r.width - 16, r.height - 8);
    const span = s.end - s.start, step = span > 400 ? 50 : span > 200 ? 20 : span > 80 ? 10 : span > 30 ? 5 : 1;
    g.font = "12px sans-serif"; g.fillStyle = "#6f8783"; g.strokeStyle = "rgba(255,255,255,.12)";
    for (let t = Math.ceil(s.start / step) * step; t <= s.end; t += step) { g.beginPath(); g.moveTo(x(t), 18); g.lineTo(x(t), r.height - 4); g.stroke(); g.fillText(String(t), x(t) + 2, 13); }
    const rows = selected();
    for (const key of collectKeys(rows)) { if (key.t < s.start || key.t > s.end) continue; g.fillStyle = key.bd ? "#5fd48a" : "#e84d4d"; g.fillRect(x(key.t) - 1.5, 17, 3, r.height - 21); }
    g.fillStyle = "rgba(90,220,200,.95)"; g.fillRect(x(time) - 1, 4, 2, r.height - 8);
  }
  function collectKeys(objects) {
    const byTime = new Map();
    for (const o of objects) for (const chs of Object.values(o.anim?.layers || {})) for (const keys of Object.values(chs || {})) for (const k of keys) { const prev = byTime.get(k.t); byTime.set(k.t, { t: k.t, bd: prev ? prev.bd && k.bd : k.bd }); }
    return Array.from(byTime.values());
  }
  function openTimeline(open = true) {
    buildTimeline();
    timelineOpen = open;
    doc.getElementById("animTimeline")?.classList.toggle("open", open);
    if (open && time < settings().min) time = settings().start;
    drawTimeline();
  }

  // ---------- Playback --------------------------------------------------------
  function play(toggle = true) {
    if (playing && toggle) { stop(); return; }
    openTimeline(true);
    playing = true;
    const s = settings();
    if (time >= s.end) time = s.start;
    let last = performance.now(), acc = 0;
    const tick = now => {
      if (!playing) return;
      acc += (now - last) / 1000 * settings().fps; last = now;
      if (acc >= 1) { const steps = Math.floor(acc); acc -= steps; const cur = settings(); let next = time + steps; if (next > cur.end) next = cur.start + ((next - cur.start) % Math.max(1, cur.end - cur.start + 1)); setTime(next, { quiet: true }); drawTimeline(); }
      playHandle = global.requestAnimationFrame(tick);
    };
    playHandle = global.requestAnimationFrame(tick);
    drawTimeline();
  }
  function stop() { playing = false; global.cancelAnimationFrame(playHandle); drawTimeline(); drawEditor(); }

  async function playblast() {
    const viewport = api()?.viewport?.();
    const canvas = viewport?.canvas;
    if (!canvas?.captureStream || typeof global.MediaRecorder === "undefined") throw new Error("This browser cannot record the viewport (MediaRecorder is unavailable).");
    stop();
    const s = settings(), stream = canvas.captureStream(0), track = stream.getVideoTracks()[0];
    const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(t => global.MediaRecorder.isTypeSupported?.(t)) || "video/webm";
    const recorder = new global.MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
    const done = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start();
    notify(`Playblast: recording frames ${s.start}–${s.end} at ${s.fps} fps…`);
    const frameMs = 1000 / s.fps;
    for (let t = s.start; t <= s.end; t += 1) {
      setTime(t, { quiet: true });
      viewport.render?.();
      track.requestFrame?.();
      await new Promise(r => global.setTimeout(r, frameMs));
    }
    recorder.stop();
    await done;
    const blob = new Blob(chunks, { type: "video/webm" });
    download(blob, `${stem()}-playblast-${s.start}-${s.end}.webm`);
    notify(`Playblast saved: ${s.end - s.start + 1} frames, ${(blob.size / 1048576).toFixed(2)} MB WebM.`);
    drawTimeline();
    return blob;
  }

  const stem = () => (api()?.projectName?.() || "continuum").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "continuum";
  function download(blob, name) { const url = URL.createObjectURL(blob), a = doc.createElement("a"); a.href = url; a.download = name; doc.body.appendChild(a); a.click(); a.remove(); global.setTimeout(() => URL.revokeObjectURL(url), 2000); }

  function localMesh(object) {
    if (object.primitive === "mesh" && object.mesh?.positions) return object.mesh;
    const C = api().mechanical?.() || global.ContinuumCSG;
    return C.sceneGeometry([Object.assign({}, object, { position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [1, 1, 1], visible: true, operation: "add" })]).mesh;
  }
  function exportUsd() {
    const s = settings(), text = K.usdFromScene(scene(), { settings: s, localMesh });
    download(new Blob([text], { type: "model/vnd.usda" }), `${stem()}.usda`);
    const animated = scene().filter(K.hasAnimation).length;
    notify(`USD animation cache exported (.usda): ${animated} animated object${animated === 1 ? "" : "s"}, frames ${s.start}–${s.end} at ${s.fps} fps, millimetres, Y up.`);
    return text;
  }
  // glTF options so File › Export glTF and the Cache menu carry animation.
  function gltfAnimationOptions(objects) {
    const s = settings();
    if (!(objects || scene()).some(K.hasAnimation)) return null;
    return { fps: s.fps, start: s.start, end: s.end, isAnimated: K.hasAnimation, evaluate: (o, t) => K.evaluateObject(o, t, s), quat: K.quatFromEuler };
  }

  // ---------- Graph Editor / Dope Sheet / Layers window -----------------------
  function buildWindow() {
    const host = doc.getElementById("viewportWrap");
    if (!host || doc.getElementById("animWindow")) return;
    const w = doc.createElement("section");
    w.id = "animWindow";
    w.innerHTML = `<header><strong>ANIMATION</strong><button type="button" data-anim-tab="graph">GRAPH EDITOR</button><button type="button" data-anim-tab="dope">DOPE SHEET</button><button type="button" data-anim-tab="layers">LAYERS</button><button type="button" class="animClose" aria-label="Close">×</button></header>
      <div class="animTools" id="animTools"></div><div id="animBody"><div id="animChannels"></div><div class="animCanvasWrap"><canvas id="animCanvas"></canvas></div></div>`;
    host.appendChild(w);
    w.querySelector(".animClose").addEventListener("click", () => { w.classList.remove("open"); });
    w.querySelectorAll("[data-anim-tab]").forEach(b => b.addEventListener("click", () => openEditor(b.dataset.animTab)));
    // Drag the window by its header.
    const header = w.querySelector("header");
    header.addEventListener("pointerdown", e => {
      if (e.target.closest("button")) return;
      const r = w.getBoundingClientRect(), pr = host.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = ev => { w.style.left = Math.max(0, Math.min(pr.width - 120, ev.clientX - pr.left - dx)) + "px"; w.style.top = Math.max(0, Math.min(pr.height - 40, ev.clientY - pr.top - dy)) + "px"; w.style.bottom = "auto"; };
      const up = () => { global.removeEventListener("pointermove", move); global.removeEventListener("pointerup", up); };
      global.addEventListener("pointermove", move); global.addEventListener("pointerup", up);
    });
    const canvas = w.querySelector("#animCanvas");
    canvas.addEventListener("pointerdown", e => (editorTab === "dope" ? dopeDown : graphDown)(e));
    canvas.addEventListener("wheel", e => { if (editorTab !== "graph" || !graph.view) return; e.preventDefault(); const f = e.deltaY > 0 ? 1.15 : 1 / 1.15, p = toData(e); const v = graph.view; graph.view = { t0: p.t + (v.t0 - p.t) * f, t1: p.t + (v.t1 - p.t) * f, v0: p.v + (v.v0 - p.v) * f, v1: p.v + (v.v1 - p.v) * f }; drawEditor(); }, { passive: false });
    w.addEventListener("keydown", e => { if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); e.stopPropagation(); run("delete-keys"); } if (e.key.toLowerCase() === "f" && !e.ctrlKey) { e.stopPropagation(); frameAll(); drawEditor(); } });
    w.tabIndex = -1;
  }
  const editorOpen = () => doc.getElementById("animWindow")?.classList.contains("open");
  function openEditor(tab) {
    buildWindow(); openTimeline(true);
    if (tab) editorTab = tab;
    const w = doc.getElementById("animWindow");
    w.classList.add("open");
    w.querySelectorAll("[data-anim-tab]").forEach(b => b.classList.toggle("active", b.dataset.animTab === editorTab));
    graph.view = null;
    drawEditor();
    w.focus({ preventScroll: true });
  }

  const CH_COLORS = new Proxy({ tx: "#ff6b6b", ty: "#6ee07a", tz: "#6aa8ff", rx: "#ff9a9a", ry: "#9ff0a8", rz: "#9cc4ff", sx: "#ffb46b", sy: "#d6ef6b", sz: "#6bd8ef", fov: "#f0d28a", intensity: "#f0d28a" }, { get: (t, k) => t[k] || "#d79cff" });
  function curves() {
    const out = [];
    for (const o of selected()) for (const [layer, chs] of Object.entries(o.anim?.layers || {})) for (const [ch, keys] of Object.entries(chs || {})) if (keys?.length) out.push({ object: o, layer, ch, keys, id: `${o.id}|${layer}|${ch}` });
    return out;
  }
  function frameAll() {
    const list = curves().filter(c => !graph.hidden.has(c.id)), s = settings();
    let t0 = s.start, t1 = s.end, v0 = Infinity, v1 = -Infinity;
    for (const c of list) for (const k of c.keys) { t0 = Math.min(t0, k.t); t1 = Math.max(t1, k.t); v0 = Math.min(v0, k.v); v1 = Math.max(v1, k.v); }
    for (const c of list) for (let t = t0; t <= t1; t += Math.max(1, (t1 - t0) / 200)) { const v = K.evalCurve(c.keys, t); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    if (!Number.isFinite(v0)) { v0 = -10; v1 = 10; }
    const pad = Math.max(1, (v1 - v0) * 0.12), tp = Math.max(1, (t1 - t0) * 0.04);
    graph.view = { t0: t0 - tp, t1: t1 + tp, v0: v0 - pad, v1: v1 + pad };
  }
  function canvasRect() { const c = doc.getElementById("animCanvas"); return c.getBoundingClientRect(); }
  function toData(e) { const r = canvasRect(), v = graph.view; return { t: v.t0 + (e.clientX - r.left) / r.width * (v.t1 - v.t0), v: v.v1 - (e.clientY - r.top) / r.height * (v.v1 - v.v0) }; }
  function toPx(t, val) { const r = canvasRect(), v = graph.view; return [(t - v.t0) / (v.t1 - v.t0) * r.width, (v.v1 - val) / (v.v1 - v.v0) * r.height]; }

  function drawEditor() {
    const w = doc.getElementById("animWindow");
    if (!w || !w.classList.contains("open")) return;
    const tools = w.querySelector("#animTools"), list = w.querySelector("#animChannels"), canvas = w.querySelector("#animCanvas"), body = w.querySelector("#animBody");
    body.querySelector(".animLayers")?.remove();
    const wrap = canvas.parentElement;
    wrap.style.display = list.style.display = "";
    if (editorTab === "layers") { wrap.style.display = list.style.display = "none"; tools.innerHTML = ""; body.insertAdjacentHTML("beforeend", layersHtml()); bindLayers(body); return; }
    const tangentButtons = K.TANGENTS.map(t => `<button type="button" data-tangent="${t}">${t.toUpperCase()}</button>`).join("");
    tools.innerHTML = editorTab === "graph"
      ? `${tangentButtons}<button type="button" data-anim-cmd="delete-keys">DELETE KEYS</button><button type="button" data-anim-cmd="euler-filter">EULER FILTER</button><button type="button" data-anim-cmd="frame">FRAME ALL (F)</button><span class="animNote">Click keys (Shift adds), drag to move (snaps to frames), drag empty space to box-select, wheel to zoom.</span>`
      : `<button type="button" data-anim-cmd="delete-keys">DELETE KEYS</button><button type="button" data-anim-cmd="key-breakdown">MAKE BREAKDOWN</button><button type="button" data-anim-cmd="key-normal">MAKE KEY</button><span class="animNote">Drag keys sideways to retime (breakdowns keep their spacing); drag empty space to box-select.</span>`;
    tools.querySelectorAll("[data-tangent]").forEach(b => b.addEventListener("click", () => run("tangent-" + b.dataset.tangent)));
    tools.querySelectorAll("[data-anim-cmd]").forEach(b => b.addEventListener("click", () => { const c = b.dataset.animCmd; if (c === "frame") { frameAll(); drawEditor(); } else if (c === "key-breakdown" || c === "key-normal") markBreakdown(c === "key-breakdown"); else run(c); }));
    const cs = curves();
    if (editorTab === "graph") {
      let html = "", lastObj = null;
      for (const c of cs) { if (c.object.id !== lastObj) { html += `<div class="animObj">${esc(c.object.name)}</div>`; lastObj = c.object.id; } html += `<label><input type="checkbox" data-curve="${esc(c.id)}" ${graph.hidden.has(c.id) ? "" : "checked"}><span style="color:${CH_COLORS[c.ch]}">${esc(K.channelLabel(c.ch))}</span>${c.layer !== "base" ? ` <small>· ${esc(layerName(c.layer))}</small>` : ""}</label>`; }
      list.innerHTML = html || `<p class="animNote">Select an animated object. Set keys with S or the KEY button.</p>`;
      list.querySelectorAll("[data-curve]").forEach(box => box.addEventListener("change", () => { box.checked ? graph.hidden.delete(box.dataset.curve) : graph.hidden.add(box.dataset.curve); drawEditor(); }));
    } else {
      list.innerHTML = `<div style="height:4px"></div>` + dopeRows().map((row, i) => `<div style="height:22px;line-height:20px;padding-left:4px;${i ? "" : "color:#e6c37a;font-weight:600"}">${esc(row.label)}</div>`).join("");
    }
    const r = canvas.getBoundingClientRect(), dpr = global.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(r.width * dpr)); canvas.height = Math.max(1, Math.round(r.height * dpr));
    const g = canvas.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, r.width, r.height);
    (editorTab === "graph" ? drawGraph : drawDope)(g, r, cs);
  }

  function gridLines(g, r, a0, a1, horizontal, toPos) {
    const span = Math.abs(a1 - a0) || 1, raw = span / 8, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw) || mag * 10;
    g.strokeStyle = "rgba(255,255,255,.06)"; g.fillStyle = "#62807a"; g.font = "12px sans-serif";
    for (let a = Math.ceil(Math.min(a0, a1) / step) * step; a <= Math.max(a0, a1); a += step) { const p = toPos(a); g.beginPath(); if (horizontal) { g.moveTo(0, p); g.lineTo(r.width, p); g.stroke(); g.fillText(String(+a.toFixed(4)), 3, p - 2); } else { g.moveTo(p, 0); g.lineTo(p, r.height); g.stroke(); g.fillText(String(+a.toFixed(4)), p + 2, r.height - 3); } }
  }
  function drawGraph(g, r, cs) {
    if (!graph.view) frameAll();
    const v = graph.view;
    gridLines(g, r, v.v0, v.v1, true, val => toPx(0, val)[1]);
    gridLines(g, r, v.t0, v.t1, false, t => toPx(t, 0)[0]);
    const s = settings();
    g.fillStyle = "rgba(90,220,200,.05)"; g.fillRect(toPx(s.start, 0)[0], 0, toPx(s.end, 0)[0] - toPx(s.start, 0)[0], r.height);
    for (const c of cs) {
      if (graph.hidden.has(c.id)) continue;
      g.strokeStyle = CH_COLORS[c.ch]; g.lineWidth = 1.5; g.beginPath();
      for (let px = 0; px <= r.width; px += 2) { const t = v.t0 + px / r.width * (v.t1 - v.t0), y = toPx(t, K.evalCurve(c.keys, t))[1]; px === 0 ? g.moveTo(px, y) : g.lineTo(px, y); }
      g.stroke();
      for (const k of c.keys) { const [x, y] = toPx(k.t, k.v), on = graph.selected.some(sk => sk.id === c.id && Math.abs(sk.t - k.t) < 1e-6); g.fillStyle = on ? "#ffd84a" : k.bd ? "#5fd48a" : "#101a1c"; g.strokeStyle = on ? "#ffd84a" : CH_COLORS[c.ch]; g.lineWidth = 1.2; g.fillRect(x - 3.5, y - 3.5, 7, 7); g.strokeRect(x - 3.5, y - 3.5, 7, 7); }
    }
    const tx = toPx(time, 0)[0]; g.strokeStyle = "#5ad8c8"; g.lineWidth = 1; g.beginPath(); g.moveTo(tx, 0); g.lineTo(tx, r.height); g.stroke();
    if (graph.drag?.box) { const b = graph.drag.box; g.strokeStyle = "#ffd84a"; g.setLineDash([4, 3]); g.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); g.setLineDash([]); }
  }

  function hitKey(e) {
    const r = canvasRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 8;
    for (const c of curves()) { if (graph.hidden.has(c.id)) continue; for (const k of c.keys) { const [px, py] = toPx(k.t, k.v), d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; best = { id: c.id, t: k.t, curve: c }; } } }
    return best;
  }
  function selToObjects(sel) {
    const map = new Map();
    for (const s of sel) { const [oid, layer, ch] = s.id.split("|"); if (!map.has(oid)) map.set(oid, []); map.get(oid).push({ layer, ch, t: s.t }); }
    return map;
  }
  function graphDown(e) {
    const canvas = e.currentTarget; canvas.setPointerCapture(e.pointerId);
    const hit = hitKey(e), start = toData(e), r = canvasRect();
    if (hit) {
      const on = graph.selected.some(s => s.id === hit.id && Math.abs(s.t - hit.t) < 1e-6);
      if (e.shiftKey) graph.selected = on ? graph.selected.filter(s => !(s.id === hit.id && Math.abs(s.t - hit.t) < 1e-6)) : graph.selected.concat({ id: hit.id, t: hit.t });
      else if (!on) graph.selected = [{ id: hit.id, t: hit.t }];
      api().mutateScene(() => {}, { recordHistory: true }); // one undo step for the whole drag
      const original = clone(scene()), sel = graph.selected.slice();
      let lastDt = 0, lastDv = 0;
      const move = ev => {
        const p = toData(ev); let dt = Math.round(p.t - start.t), dv = p.v - start.v;
        if (ev.shiftKey) { if (Math.abs((ev.clientX - e.clientX)) > Math.abs(ev.clientY - e.clientY)) dv = 0; else dt = 0; }
        if (dt === lastDt && Math.abs(dv - lastDv) < 1e-9) return; lastDt = dt; lastDv = dv;
        const byObj = selToObjects(sel), moved = [];
        api().mutateScene(list => { for (let i = 0; i < list.length; i += 1) { const o0 = original.find(o => o.id === list[i].id); if (!o0) continue; list[i] = clone(o0); if (byObj.has(list[i].id)) for (const m of K.moveKeys(list[i], byObj.get(list[i].id), dt, dv)) moved.push({ id: `${list[i].id}|${m.layer}|${m.ch}`, t: m.t }); } }, { recordHistory: false });
        graph.selected = moved; settle(); api().refreshViewport(); drawEditor(); drawTimeline();
      };
      const up = () => { canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerup", up); };
      canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerup", up);
    } else {
      const x0 = e.clientX - r.left, y0 = e.clientY - r.top;
      graph.drag = { box: { x0, y0, x1: x0, y1: y0 } };
      const move = ev => { graph.drag.box.x1 = ev.clientX - r.left; graph.drag.box.y1 = ev.clientY - r.top; drawEditor(); };
      const up = ev => {
        canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerup", up);
        const b = graph.drag.box; graph.drag = null;
        const [xa, xb, ya, yb] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1), Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
        if (xb - xa < 3 && yb - ya < 3) { if (!ev.shiftKey) graph.selected = []; setTime(Math.round(toData(ev).t)); return; }
        const picked = [];
        for (const c of curves()) { if (graph.hidden.has(c.id)) continue; for (const k of c.keys) { const [px, py] = toPx(k.t, k.v); if (px >= xa && px <= xb && py >= ya && py <= yb) picked.push({ id: c.id, t: k.t }); } }
        graph.selected = ev.shiftKey ? graph.selected.concat(picked) : picked; drawEditor();
      };
      canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerup", up);
    }
    drawEditor();
  }

  // Dope sheet: one summary row plus one row per selected object.
  function dopeRows() { const objs = selected().filter(K.hasAnimation); return [{ label: "Summary", objects: objs }].concat(objs.map(o => ({ label: o.name, objects: [o] }))); }
  function dopeX(t, r) { const s = settings(); return 10 + (t - s.start) / Math.max(1, s.end - s.start) * (r.width - 20); }
  function dopeT(x, r) { const s = settings(); return s.start + (x - 10) / Math.max(1, r.width - 20) * (s.end - s.start); }
  function drawDope(g, r) {
    const rows = dopeRows(), s = settings(), h = 22;
    gridLines(g, r, s.start, s.end, false, t => dopeX(t, r));
    rows.forEach((row, i) => {
      const y = 8 + i * h;
      g.fillStyle = i % 2 ? "rgba(255,255,255,.02)" : "rgba(255,255,255,.045)"; g.fillRect(0, y, r.width, h - 2);
      for (const k of collectKeys(row.objects)) { const x = dopeX(k.t, r), on = dope.selected.some(t => Math.abs(t - k.t) < 1e-6) && (i === 0 || dope.rowObjects?.includes(row.objects[0].id) || dope.rowIndex === 0); g.fillStyle = on ? "#ffd84a" : k.bd ? "#5fd48a" : "#e84d4d"; g.beginPath(); g.moveTo(x, y + 4); g.lineTo(x + 5, y + 10); g.lineTo(x, y + 16); g.lineTo(x - 5, y + 10); g.closePath(); g.fill(); }
    });
    const x = dopeX(time, r); g.strokeStyle = "#5ad8c8"; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, r.height); g.stroke();
    if (dope.drag?.box) { const b = dope.drag.box; g.strokeStyle = "#ffd84a"; g.setLineDash([4, 3]); g.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); g.setLineDash([]); }
  }
  function dopeDown(e) {
    const canvas = e.currentTarget; canvas.setPointerCapture(e.pointerId);
    const r = canvasRect(), x0 = e.clientX - r.left, y0 = e.clientY - r.top, rows = dopeRows(), rowIndex = Math.floor((y0 - 8) / 22), row = rows[rowIndex];
    const hit = row && collectKeys(row.objects).find(k => Math.abs(dopeX(k.t, r) - x0) < 6);
    if (hit) {
      if (!(dope.selected.some(t => Math.abs(t - hit.t) < 1e-6) && dope.rowIndex === rowIndex)) { dope.selected = e.shiftKey && dope.rowIndex === rowIndex ? dope.selected.concat(hit.t) : [hit.t]; }
      dope.rowIndex = rowIndex; dope.rowObjects = row.objects.map(o => o.id);
      api().mutateScene(() => {}, { recordHistory: true });
      const original = clone(scene()), times = dope.selected.slice(), ids = new Set(dope.rowObjects);
      let lastDt = 0;
      const move = ev => {
        const dt = Math.round(dopeT(ev.clientX - r.left, r) - dopeT(x0, r)); if (dt === lastDt) return; lastDt = dt;
        api().mutateScene(list => { for (let i = 0; i < list.length; i += 1) { const o0 = original.find(o => o.id === list[i].id); if (!o0) continue; list[i] = clone(o0); if (!ids.has(list[i].id)) continue; const sel = []; for (const [layer, chs] of Object.entries(list[i].anim?.layers || {})) for (const [ch, keys] of Object.entries(chs || {})) for (const k of keys) if (times.some(t => Math.abs(t - k.t) < 1e-6)) sel.push({ layer, ch, t: k.t }); K.moveKeys(list[i], sel, dt, 0); } }, { recordHistory: false });
        dope.selected = times.map(t => t + dt); settle(); api().refreshViewport(); drawEditor(); drawTimeline();
      };
      const up = () => { canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerup", up); };
      canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerup", up);
    } else {
      dope.drag = { box: { x0, y0, x1: x0, y1: y0 } };
      const move = ev => { dope.drag.box.x1 = ev.clientX - r.left; dope.drag.box.y1 = ev.clientY - r.top; drawEditor(); };
      const up = ev => {
        canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerup", up);
        const b = dope.drag.box; dope.drag = null;
        if (Math.abs(b.x1 - b.x0) < 3) { dope.selected = []; setTime(Math.round(dopeT(b.x0, r))); return; }
        const [t0, t1] = [dopeT(Math.min(b.x0, b.x1), r), dopeT(Math.max(b.x0, b.x1), r)];
        const rowI = Math.max(0, Math.floor((Math.min(b.y0, b.y1) - 8) / 22)), rowSel = dopeRows()[rowI] || dopeRows()[0];
        dope.rowIndex = rowI; dope.rowObjects = rowSel.objects.map(o => o.id);
        dope.selected = collectKeys(rowSel.objects).map(k => k.t).filter(t => t >= t0 && t <= t1); drawEditor();
      };
      canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerup", up);
    }
  }
  // Keys the dope sheet or graph editor currently has selected, per object.
  function selectedKeySets() {
    if (editorTab === "dope" && dope.selected.length) {
      const ids = new Set(dope.rowObjects || []), out = new Map();
      for (const o of scene()) { if (!ids.has(o.id)) continue; const sel = []; for (const [layer, chs] of Object.entries(o.anim?.layers || {})) for (const [ch, keys] of Object.entries(chs || {})) for (const k of keys) if (dope.selected.some(t => Math.abs(t - k.t) < 1e-6)) sel.push({ layer, ch, t: k.t }); out.set(o.id, sel); }
      return out;
    }
    return selToObjects(graph.selected);
  }
  function editKeys(label, fn) {
    const sets = selectedKeySets();
    if (![...sets.values()].some(list => list.length)) throw new Error("Select keys in the Graph Editor or Dope Sheet first.");
    let n = 0;
    api().mutateScene(list => { for (const o of list) if (sets.has(o.id)) n += fn(o, sets.get(o.id)) || 0; }, { message: undefined });
    settle(); api().refreshViewport(); drawEditor(); drawTimeline();
    notify(`${label}: ${n} key${n === 1 ? "" : "s"}.`);
    return n;
  }
  function markBreakdown(flag) { return editKeys(flag ? "Converted to breakdowns" : "Converted to keys", (o, sel) => { let n = 0; for (const [layer, chs] of Object.entries(o.anim?.layers || {})) for (const [ch, keys] of Object.entries(chs || {})) for (const k of keys) if (sel.some(s => s.layer === layer && s.ch === ch && Math.abs(s.t - k.t) < 1e-6)) { k.bd = flag; n += 1; } return n; }); }

  // Animation layers.
  function layersHtml() {
    const s = settings();
    return `<div class="animLayers"><p class="animNote">Keys go to the active layer (●). Override layers blend toward their own animation by weight; additive layers add their offsets on top. Mute hides a layer's effect.</p>${s.layers.map(l => `<div class="animLayerRow ${l.id === activeLayer ? "active" : ""}" data-layer="${esc(l.id)}"><input type="radio" name="animActiveLayer" ${l.id === activeLayer ? "checked" : ""} title="Active layer"><input type="text" data-layer-name value="${esc(l.name)}" ${l.id === "base" ? "disabled" : ""}><select data-layer-mode ${l.id === "base" ? "disabled" : ""}><option value="override" ${l.mode !== "additive" ? "selected" : ""}>Override</option><option value="additive" ${l.mode === "additive" ? "selected" : ""}>Additive</option></select><input type="range" min="0" max="1" step="0.05" data-layer-weight value="${l.weight ?? 1}" ${l.id === "base" ? "disabled" : ""} title="Weight ${l.weight ?? 1}"><label><input type="checkbox" data-layer-mute ${l.mute ? "checked" : ""} ${l.id === "base" ? "disabled" : ""}> mute</label><button type="button" data-layer-delete ${l.id === "base" ? "disabled" : ""} title="Delete layer">×</button></div>`).join("")}<div class="animTools"><button type="button" data-layer-add="override">+ OVERRIDE LAYER</button><button type="button" data-layer-add="additive">+ ADDITIVE LAYER</button></div></div>`;
  }
  function bindLayers(root) {
    const update = (id, patch, msg) => { const s = settings(); const l = s.layers.find(x => x.id === id); if (!l) return; Object.assign(l, patch); saveSettings(s, msg); settle(); api().refreshViewport(); };
    root.querySelectorAll("[data-layer]").forEach(row => {
      const id = row.dataset.layer;
      row.querySelector("input[type=radio]").addEventListener("change", () => { activeLayer = id; drawEditor(); notify(`Active animation layer: ${layerName(id)}.`); });
      row.querySelector("[data-layer-name]")?.addEventListener("change", e => update(id, { name: e.target.value.trim() || id }, "Layer renamed."));
      row.querySelector("[data-layer-mode]")?.addEventListener("change", e => update(id, { mode: e.target.value }, `Layer mode: ${e.target.value}.`));
      row.querySelector("[data-layer-weight]")?.addEventListener("change", e => update(id, { weight: Number(e.target.value) }, `Layer weight ${e.target.value}.`));
      row.querySelector("[data-layer-mute]")?.addEventListener("change", e => update(id, { mute: e.target.checked }, e.target.checked ? "Layer muted." : "Layer unmuted."));
      row.querySelector("[data-layer-delete]")?.addEventListener("click", () => {
        const s = settings(); s.layers = s.layers.filter(l => l.id !== id);
        api().mutateScene(list => { for (const o of list) if (o.anim?.layers?.[id]) delete o.anim.layers[id]; const i = list.findIndex(K.isSettings); const node = K.settingsObject(s); if (i >= 0) list[i] = node; else list.push(node); }, { message: `Deleted layer ${layerName(id)} and its keys.` });
        if (activeLayer === id) activeLayer = "base"; settle(); api().refreshViewport(); drawEditor();
      });
    });
    root.querySelectorAll("[data-layer-add]").forEach(b => b.addEventListener("click", () => addLayer(b.dataset.layerAdd)));
    root.querySelectorAll("input,select").forEach(n => n.addEventListener("keydown", e => e.stopPropagation()));
  }
  function addLayer(mode = "override", name) {
    const s = settings(), id = "layer-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    s.layers.push({ id, name: name || `AnimLayer${s.layers.length}`, weight: 1, mute: false, mode });
    activeLayer = id; saveSettings(s, `Added ${mode} animation layer ${name || `AnimLayer${s.layers.length - 1}`}; it is now active.`);
    return id;
  }

  // ---------- Commands ---------------------------------------------------------
  function targetsForBake() { const sel = selected().filter(K.hasAnimation); return sel.length ? sel : scene().filter(K.hasAnimation); }
  const COMMANDS = {
    timeline: () => openTimeline(!timelineOpen),
    "set-key": () => keyObjects(requireSel()),
    "set-breakdown": () => keyObjects(requireSel(), { breakdown: true, label: "Set Breakdown" }),
    "key-selected": () => keyObjects(requireSel(), { changedOnly: true, label: "Key Selected" }),
    "key-translate": () => keyObjects(requireSel(), { channels: ["tx", "ty", "tz"], label: "Key Translate" }),
    "key-rotate": () => keyObjects(requireSel(), { channels: ["rx", "ry", "rz"], label: "Key Rotate" }),
    "key-scale": () => keyObjects(requireSel(), { channels: ["sx", "sy", "sz"], label: "Key Scale" }),
    "auto-key": () => { autoKey = !autoKey; openTimeline(true); notify(autoKey ? "Auto Key on: changes to animated objects are keyed at the current frame." : "Auto Key off."); drawTimeline(); },
    play: () => play(true),
    "go-start": () => setTime(settings().start), "go-end": () => setTime(settings().end),
    "next-frame": () => setTime(time + 1), "prev-frame": () => setTime(time - 1),
    "next-key": () => { const t = K.nextKey(selected().length ? selected() : scene(), time); if (t != null) setTime(t); },
    "prev-key": () => { const t = K.prevKey(selected().length ? selected() : scene(), time); if (t != null) setTime(t); },
    "playback-range": () => { openTimeline(true); const n = doc.getElementById("animStart"); n?.focus(); n?.select?.(); },
    "graph-editor": () => openEditor("graph"),
    "dope-sheet": () => openEditor("dope"),
    "anim-layers": () => openEditor("layers"),
    "tangent-panel": () => openEditor("graph"),
    "delete-keys": () => editKeys("Deleted", (o, sel) => K.deleteKeys(o, sel)),
    "euler-filter": () => { const rows = selected().filter(K.hasAnimation); if (!rows.length) throw new Error("Select animated objects to filter."); let n = 0; api().mutateScene(list => { for (const o of list) if (rows.some(r => r.id === o.id)) n += K.eulerFilter(o); }, {}); settle(); api().refreshViewport(); drawEditor(); notify(n ? `Euler Filter fixed ${n} rotation flip${n === 1 ? "" : "s"}.` : "Euler Filter: no rotation flips found."); },
    "bake": () => { const rows = targetsForBake(), s = settings(); if (!rows.length) throw new Error("There is no animation to bake."); let n = 0; const ids = new Set(rows.map(o => o.id)); api().mutateScene(list => { for (const o of list) if (ids.has(o.id)) n += K.bake(o, s, s.start, s.end, 1); }, {}); settle(); api().refreshViewport(); drawEditor(); drawTimeline(); notify(`Bake Simulation: ${rows.length} object${rows.length === 1 ? "" : "s"} baked to ${n} keys on BaseAnimation (frames ${s.start}–${s.end}); layers and caches merged.`); },
    "cache-create": () => { const rows = targetsForBake(), s = settings(); if (!rows.length) throw new Error("There is no animation to cache."); const ids = new Set(rows.map(o => o.id)); api().mutateScene(list => { for (const o of list) if (ids.has(o.id)) K.createCache(o, s, s.start, s.end); }, {}); settle(); api().refreshViewport(); notify(`Geometry cache created for ${rows.length} object${rows.length === 1 ? "" : "s"} (frames ${s.start}–${s.end}). Playback reads the cache; delete it to see curve edits.`); },
    "cache-delete": () => { let n = 0; api().mutateScene(list => { for (const o of list) if (o.anim?.cache) { o.anim.cache = null; n += 1; } }, {}); settle(); api().refreshViewport(); notify(n ? `Deleted ${n} geometry cache${n === 1 ? "" : "s"}.` : "There are no geometry caches."); },
    "export-usd": () => exportUsd(),
    "export-gltf-anim": () => global.document.querySelector('[data-3d-command="export-glb"]')?.click(),
    playblast: () => playblast(),
    "add-layer": () => addLayer("override"),
    "add-additive-layer": () => addLayer("additive")
  };
  for (const t of K.TANGENTS) COMMANDS["tangent-" + t] = () => editKeys(`Tangents ${t}`, (o, sel) => K.setTangents(o, sel, t));

  function run(name) {
    const command = COMMANDS[name];
    if (!command) throw new Error(`Unknown animation command "${name}".`);
    try { const out = command(); if (out && typeof out.catch === "function") out.catch(error => notify(error.message || String(error), true)); return out; }
    catch (error) { notify(error.message || String(error), true); return undefined; }
  }

  function installTriggers() {
    if (doc.getElementById("animationCommandTriggers")) return;
    const holder = doc.createElement("div"); holder.id = "animationCommandTriggers"; holder.hidden = true;
    holder.innerHTML = Object.keys(COMMANDS).map(n => `<button type="button" data-anim-command="${n}"></button>`).join("");
    doc.body.appendChild(holder);
    holder.querySelectorAll("[data-anim-command]").forEach(b => b.addEventListener("click", () => run(b.dataset.animCommand)));
  }

  // Maya keys: S key, Shift+W/E/R key translate/rotate/scale, , and . step
  // keys, Alt+, / Alt+. step frames, Alt+V play.
  function keys(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    const t = event.target;
    if (t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable)) return;
    if (doc.querySelector("#drawingStudio[aria-hidden='false'],#sketchStudio[aria-hidden='false'],#scanStudio[aria-hidden='false'],#blueprintStudio[aria-hidden='false'],#imageForgePanel[aria-hidden='false'],#sceneToolsDialog")) return;
    if (!doc.getElementById("designCanvas")?.offsetParent) return;
    const k = event.key.toLowerCase();
    let name = null;
    if (event.altKey && (k === "v" || event.code === "KeyV")) name = "play";
    else if (event.altKey && (k === "," || event.code === "Comma")) name = "prev-frame";
    else if (event.altKey && (k === "." || event.code === "Period")) name = "next-frame";
    else if (event.altKey) return;
    else if (k === "s" && !event.shiftKey) name = "set-key";
    else if (event.shiftKey && k === "w") name = "key-translate";
    else if (event.shiftKey && k === "e") name = "key-rotate";
    else if (event.shiftKey && k === "r") name = "key-scale";
    else if (k === ",") name = "prev-key";
    else if (k === ".") name = "next-key";
    if (!name) return;
    event.preventDefault(); event.stopImmediatePropagation();
    run(name);
  }

  function boot() {
    injectStyles(); installTriggers(); buildTimeline(); buildWindow();
    doc.addEventListener("keydown", keys, true);
    // Selection changes redraw the key ticks.
    let lastSel = "";
    global.setInterval(() => { const sig = (api()?.selectedIds?.() || []).join(","); if (sig !== lastSel) { lastSel = sig; drawTimeline(); drawEditor(); } }, 300);
    // Show the Time Slider when a project with animation loads.
    let tries = 0; const wait = () => { if (api()?.scene) { if (scene().some(K.hasAnimation)) openTimeline(true); return; } if (++tries < 100) global.setTimeout(wait, 150); }; wait();
  }

  // Screen position of a key in the Graph Editor (for tests and tooling).
  function graphPoint(id, layer, ch, t) {
    const o = scene().find(x => x.id === id), key = o?.anim?.layers?.[layer]?.[ch]?.find(k => Math.abs(k.t - t) < 1e-6);
    if (!key || !graph.view) return null;
    const r = canvasRect(), [x, y] = toPx(key.t, key.v);
    return { x: r.left + x, y: r.top + y };
  }
  global.ContinuumAnimation = { graphPoint, frameGraph: () => { frameAll(); drawEditor(); }, displayScene, run, commands: () => Object.keys(COMMANDS), time: () => time, setTime, settings, keyObjects, addLayer, setActiveLayer: id => { activeLayer = id; }, activeLayer: () => activeLayer, gltfAnimationOptions, exportUsd, playblast, isPlaying: () => playing, setAutoKey: v => { autoKey = Boolean(v); drawTimeline(); }, selectKeys: (sel, tab = "graph") => { editorTab = tab; if (tab === "graph") graph.selected = sel; else { dope.selected = sel.times; dope.rowObjects = sel.ids; dope.rowIndex = 0; } } };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot, { once: true }); else boot();
})(typeof window !== "undefined" ? window : globalThis);
