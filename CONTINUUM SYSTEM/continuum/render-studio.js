"use strict";
/*
 * Continuum Render window: progressive path-traced renders of the 3D scene.
 *
 * - RenderSession runs render-kernel.js in a pool of Web Workers. The image is
 *   split into bands of rows; each band adds samples, so the picture sharpens
 *   while you watch. Results are identical to a single-threaded render.
 * - The window offers Render, Stop, Interactive (re-render on every change),
 *   passes (beauty, albedo, normal, depth, object ID), render layers, colour
 *   management, depth of field, output size and batch rendering to a ZIP.
 * - Settings are kept per project in this browser; depth of field on a camera
 *   is stored on that camera, so it travels with the project.
 */
(function (global) {
  const doc = global.document;
  const K = global.ContinuumRenderKernel;
  const api = () => global.ContinuumCreatorAPI;
  const viewport = () => api()?.viewport?.();
  const notify = (message, error = false) => api()?.notify?.(message, error) ?? (error ? console.warn(message) : undefined);
  const $ = (selector, root = doc) => root.querySelector(selector);
  const $$ = (selector, root = doc) => Array.from(root.querySelectorAll(selector));
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const ASSETS = "/api/sentra/continuum/assets/";

  // ---------- settings ----------
  const PASSES = [["beauty", "Beauty"], ["albedo", "Albedo"], ["normal", "Normal"], ["depth", "Depth"], ["objectId", "Object ID"]];
  const SIZE_PRESETS = [["HD 1280×720", 1280, 720], ["Full HD 1920×1080", 1920, 1080], ["4K UHD 3840×2160", 3840, 2160], ["Square 1080×1080", 1080, 1080], ["Portrait 1080×1350", 1080, 1350], ["Preview 960×540", 960, 540]];

  function defaults() {
    const base = K.defaultSettings();
    return Object.assign(base, {
      cameraId: "view",
      dof: { fStop: 0, focusDistance: 0 },
      layers: [{ id: "beauty", name: "Beauty", enabled: true, objectIds: null, override: "none" }],
      batch: { cameras: "all", frames: false, start: 1, end: 24, step: 1, format: "png" },
      output: { format: "png" },
      denoise: { enabled: true, strength: 1 },
      device: "auto" // auto | gpu | cpu
    });
  }
  const storageKey = () => `continuum.render.settings.${api()?.projectId?.() || "default"}`;
  function loadSettings() {
    let saved = null;
    try { saved = JSON.parse(global.localStorage.getItem(storageKey()) || "null"); } catch (_) { saved = null; }
    const d = defaults();
    if (!saved) return d;
    return Object.assign(d, saved, {
      environment: Object.assign(d.environment, saved.environment), colorManagement: Object.assign(d.colorManagement, saved.colorManagement),
      aovs: Object.assign(d.aovs, saved.aovs), dof: Object.assign(d.dof, saved.dof), denoise: Object.assign(d.denoise, saved.denoise), batch: Object.assign(d.batch, saved.batch), output: Object.assign(d.output, saved.output),
      layers: Array.isArray(saved.layers) && saved.layers.length ? saved.layers : d.layers
    });
  }
  function saveSettings() { try { global.localStorage.setItem(storageKey(), JSON.stringify(settings)); } catch (_) { /* private mode */ } }
  let settings = null;

  // ---------- scene snapshot ----------
  function cameraList(snap) { return [snap.camera, ...(snap.cameras || [])]; }
  function sceneFor(options = {}) {
    const vp = viewport();
    if (!vp?.renderSnapshot) throw new Error("The 3D view is not ready.");
    global.ContinuumFX?.ensure?.(); // simulations caught up to this frame
    const snap = vp.renderSnapshot();
    const cams = cameraList(snap);
    const cam = cams.find(c => c.id === (options.cameraId || settings.cameraId)) || snap.camera;
    const camera = Object.assign({}, cam);
    if (cam.id === "view") Object.assign(camera, { fStop: Number(settings.dof.fStop) || 0, focusDistance: Number(settings.dof.focusDistance) || 0 });
    const layered = K.applyLayer({ objects: snap.objects }, options.layer || null);
    return { objects: layered.objects, lights: snap.lights, camera, environment: settings.environment, cameraName: cam.name || "Camera", cameras: cams };
  }

  // ---------- textures ----------
  // Image textures are project files stored by hash; decode each once and keep it.
  const textureCache = new Map();
  function imageHashes(objects) {
    const hashes = new Set();
    for (const o of objects) for (const node of Object.values(o.material?.graph?.nodes || {})) {
      if (node.type !== "image") continue;
      if (node.params?.image) hashes.add(node.params.image);
      for (const h of Object.values(node.params?.udim || {})) if (h) hashes.add(h);
    }
    return [...hashes].filter(h => /^[a-f0-9]{64}$/.test(h));
  }
  async function decodeTexture(hash) {
    if (textureCache.has(hash)) return textureCache.get(hash);
    const promise = (async () => {
      const response = await fetch(`/api/sentra/continuum/artifacts/${hash}`);
      if (!response.ok) throw new Error(`Texture ${hash.slice(0, 8)} could not be loaded.`);
      const bitmap = await createImageBitmap(await response.blob());
      const canvas = doc.createElement("canvas");
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      const bytes = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const data = new Float32Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) data[i] = bytes[i] / 255;
      return { width: bitmap.width, height: bitmap.height, data };
    })();
    textureCache.set(hash, promise);
    try { return await promise; } catch (error) { textureCache.delete(hash); throw error; }
  }
  async function withTextures(scene) {
    const textures = {};
    const missing = [];
    for (const hash of imageHashes(scene.objects)) {
      try { textures[hash] = await decodeTexture(hash); } catch (_) { missing.push(hash); }
    }
    if (missing.length) notify(`${missing.length} texture image${missing.length === 1 ? "" : "s"} could not be loaded and will show as magenta.`, true);
    return Object.assign(scene, { textures });
  }

  // ---------- device choice ----------
  const G = global.ContinuumRenderGPU;
  function gpuInfo() { return G ? G.available() : { ok: false, reason: "The GPU renderer is not loaded." }; }
  // Automatic uses the graphics card when it is a real one and the scene fits; a
  // software-emulated WebGL (no graphics card) is slower than the worker pool.
  function chooseDevice(compiled, s) {
    const want = s.device || "auto";
    if (want === "cpu" || !G) return { device: "cpu", note: "" };
    const info = gpuInfo();
    if (!info.ok) return { device: "cpu", note: want === "gpu" ? `${info.reason} Using the processor.` : "" };
    const fit = G.supports(compiled);
    if (!fit.ok) return { device: "cpu", note: want === "gpu" ? `${fit.reason} Using the processor.` : fit.reason };
    if (want === "auto" && info.software) return { device: "cpu", note: "" };
    return { device: "gpu", note: "" };
  }

  // ---------- render session (worker pool) ----------
  class RenderSession {
    constructor() {
      this.workers = [];
      this.version = 0;
      this.frame = null;
      this.listeners = new Set();
    }
    pool() {
      if (this.workers.length || this.noWorkers) return this.workers;
      const count = Math.max(1, Math.min(8, (global.navigator?.hardwareConcurrency || 4) - 1));
      try {
        for (let i = 0; i < count; i++) {
          const worker = new Worker(ASSETS + "render-worker.js");
          worker.busy = false;
          worker.onmessage = event => this.onMessage(worker, event.data);
          worker.onerror = event => { this.fail(event.message || "Render worker failed to start."); };
          this.workers.push(worker);
        }
      } catch (error) { this.noWorkers = true; this.workers = []; }
      return this.workers;
    }
    on(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
    emit(type, detail) { for (const listener of this.listeners) listener(type, detail); }

    // Start a progressive render; resolves with the finished frame (or null if stopped).
    start(scene, renderSettings) {
      this.stop();
      const version = ++this.version;
      const s = JSON.parse(JSON.stringify(renderSettings));
      const t0 = performance.now();
      const compiled = K.compileScene(scene);
      const frame = K.createFrame(s.width, s.height, s.aovs);
      this.frame = frame;
      this.state = { version, settings: s, compiled, frame, target: Math.max(1, s.samples | 0), queued: 0, jobs: [], pending: 0, started: performance.now(), buildMs: performance.now() - t0, done: false, nextPasses: 1 };
      const promise = new Promise(resolve => { this.state.resolve = resolve; });
      const device = chooseDevice(compiled, s);
      this.state.device = device.device;
      this.state.deviceNote = device.note;
      this.emit("start", { triangles: compiled.triangleCount, buildMs: this.state.buildMs, device: device.device, note: device.note });
      if (device.device === "gpu") { this.runGpu(); return promise; }
      const workers = this.pool();
      if (!workers.length) { this.runInline(); return promise; }
      for (const worker of workers) { worker.busy = false; worker.postMessage({ type: "scene", scene: compiled, version }); }
      this.pump();
      return promise;
    }
    // Queue one more round of bands when the queue runs dry.
    refill() {
      const st = this.state;
      if (st.jobs.length || st.queued >= st.target) return;
      const passes = Math.min(st.nextPasses, st.target - st.queued);
      const band = Math.max(4, Math.ceil(st.settings.height / Math.max(8, this.workers.length * 4 || 8)));
      for (let y = 0; y < st.settings.height; y += band) st.jobs.push({ y0: y, y1: Math.min(st.settings.height, y + band), sampleStart: st.queued, passes });
      st.queued += passes;
      st.nextPasses = Math.min(8, st.nextPasses * 2);
    }
    pump() {
      const st = this.state;
      if (!st || st.done) return;
      for (const worker of this.workers) {
        if (worker.busy) continue;
        this.refill();
        const job = st.jobs.shift();
        if (!job) break;
        worker.busy = true;
        st.pending += 1;
        worker.postMessage(Object.assign({ type: "render", job: Math.random(), version: st.version, settings: st.settings }, job));
      }
      if (!st.pending && !st.jobs.length && st.queued >= st.target) this.finish();
    }
    onMessage(worker, msg) {
      if (msg.type === "ready" || msg.type === "stale") { if (msg.type === "stale") worker.busy = false; return; }
      worker.busy = false;
      const st = this.state;
      if (msg.type === "error") { this.fail(msg.message); return; }
      if (!st || msg.version !== st.version) { this.pump(); return; }
      st.pending -= 1;
      if (msg.type === "band") {
        K.mergeFrame(st.frame, msg.band);
        this.emit("progress", this.stats());
      }
      this.pump();
    }
    // Graphics card: trace a growing number of samples per tick (about 30 ms of GPU
    // work), read the sums back a few times a second, and keep the page responsive.
    runGpu() {
      const st = this.state;
      let tracer;
      try { tracer = G.createTracer(st.compiled, st.settings); } catch (error) { st.device = "cpu"; st.deviceNote = `Graphics card failed (${error.message}); using the processor.`; this.emit("device", { device: "cpu", note: st.deviceNote }); const workers = this.pool(); if (!workers.length) this.runInline(); else { for (const worker of workers) { worker.busy = false; worker.postMessage({ type: "scene", scene: st.compiled, version: st.version }); } this.pump(); } return; }
      st.tracer = tracer;
      let batch = 1, lastRead = 0;
      const step = () => {
        if (this.state !== st || st.done) { tracer.dispose(); return; }
        const left = st.target - tracer.passes;
        const t0 = performance.now();
        tracer.pass(Math.min(batch, left));
        tracer.finish();
        const ms = performance.now() - t0;
        if (ms < 15) batch = Math.min(256, batch * 2); else if (ms > 60 && batch > 1) batch = Math.max(1, batch >> 1);
        const doneNow = tracer.passes >= st.target;
        if (doneNow || performance.now() - lastRead > 220) {
          tracer.read(st.frame);
          lastRead = performance.now();
          this.emit("progress", this.stats());
        }
        if (doneNow) { tracer.dispose(); this.finish(); return; }
        global.setTimeout(step, 0);
      };
      global.setTimeout(step, 0);
    }
    // Fallback when workers are unavailable: render on the page in small slices.
    runInline() {
      const st = this.state;
      const step = () => {
        if (!this.state || this.state !== st || st.done) return;
        this.refill();
        const job = st.jobs.shift();
        if (!job) { this.finish(); return; }
        K.renderRows(st.compiled, st.settings, st.frame, job.y0, job.y1, job.sampleStart, job.passes);
        this.emit("progress", this.stats());
        global.setTimeout(step, 0);
      };
      step();
    }
    stats() {
      const st = this.state;
      if (!st) return null;
      let min = Infinity, total = 0;
      const s = st.frame.samples;
      for (let i = 0; i < s.length; i++) { if (s[i] < min) min = s[i]; total += s[i]; }
      const seconds = (performance.now() - st.started) / 1000;
      return { samples: min === Infinity ? 0 : min, target: st.target, seconds, pathsPerSecond: total / Math.max(0.001, seconds), frame: st.frame, settings: st.settings, done: st.done, device: st.device || "cpu", note: st.deviceNote || "" };
    }
    finish() {
      const st = this.state;
      if (!st || st.done) return;
      st.done = true;
      this.emit("done", this.stats());
      st.resolve(st.frame);
    }
    fail(message) {
      const st = this.state;
      if (st && !st.done) { st.done = true; st.resolve(null); }
      this.emit("error", { message });
    }
    stop() {
      const st = this.state;
      this.version += 1;
      if (st && !st.done) { st.done = true; st.jobs = []; this.emit("stopped", this.stats()); st.resolve(null); }
      for (const worker of this.workers) worker.busy = false;
    }
    terminate() { this.stop(); for (const worker of this.workers) worker.terminate(); this.workers = []; }
  }
  const session = new RenderSession();

  // ---------- encoding ----------
  function rgbaToPngBlob(bytes, width, height) {
    const canvas = doc.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.length), width, height), 0, 0);
    return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  }
  function passBytes(frame, pass, s) {
    return pass === "beauty" ? K.toDisplay(frame, s.colorManagement, s.transparentBackground) : K.aovToDisplay(frame, pass);
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = doc.createElement("a");
    a.href = url; a.download = name; doc.body.appendChild(a); a.click(); a.remove();
    global.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  const safe = text => String(text || "render").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "render";
  const stem = () => safe(api()?.projectName?.() || "continuum");

  // ---------- window ----------
  const CSS = `
.renderStudio{position:fixed;top:72px;left:0;right:0;bottom:0;z-index:110;display:none;grid-template-rows:46px minmax(0,1fr);background:rgb(var(--bg0-rgb));color:var(--text);font:500 13px/1.35 var(--font)}
.renderStudio.open{display:grid}
.rsHeader{display:flex;align-items:center;gap:8px;padding:0 12px;border-bottom:1px solid rgb(var(--line-rgb));background:rgb(var(--bg1-rgb))}
.rsHeader strong{font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin-right:6px}
.rsHeader select,.rsPanel select,.rsPanel input{height:28px;border:1px solid rgb(var(--line2-rgb));border-radius:6px;background:rgb(var(--bg1-rgb));color:var(--text);font:500 12.5px var(--font);padding:0 6px}
.rsBtn{height:30px;padding:0 12px;border:1px solid rgb(var(--line2-rgb));border-radius:7px;background:transparent;color:var(--text);font:600 12.5px var(--font);cursor:pointer;white-space:nowrap}
.rsBtn:hover{background:rgba(255,255,255,.05)}
.rsBtn.primary{border-color:transparent;background:var(--signal,rgb(var(--accent-rgb)));color:var(--on-accent)}
.rsBtn:disabled{opacity:.4;cursor:default}
.rsToggle{display:flex;align-items:center;gap:6px;color:var(--soft);cursor:pointer;user-select:none}
.rsStatus{flex:1;min-width:0;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rsBody{display:grid;grid-template-columns:minmax(0,1fr) 300px;min-height:0}
.rsView{position:relative;display:grid;grid-template-rows:34px minmax(0,1fr) 4px;min-width:0;min-height:0;background:rgb(var(--bg0-rgb))}
.rsPasses{display:flex;gap:2px;align-items:center;padding:0 10px;border-bottom:1px solid rgb(var(--line-rgb))}
.rsPasses button{height:26px;padding:0 10px;border:0;border-radius:5px;background:transparent;color:var(--muted);font:600 12px var(--font);cursor:pointer}
.rsPasses button[aria-pressed=true]{background:rgb(var(--bg2-rgb));color:var(--text)}
.rsPasses button:disabled{opacity:.35}
.rsCanvasWrap{display:grid;place-items:center;min-height:0;padding:14px;overflow:hidden}
.rsCanvasWrap canvas{max-width:100%;max-height:100%;image-rendering:auto;box-shadow:0 10px 40px rgba(0,0,0,.6);background-color:rgb(var(--line-rgb));background-image:linear-gradient(45deg,rgb(var(--line-rgb)) 25%,transparent 25%),linear-gradient(-45deg,rgb(var(--line-rgb)) 25%,transparent 25%),linear-gradient(45deg,transparent 75%,rgb(var(--line-rgb)) 75%),linear-gradient(-45deg,transparent 75%,rgb(var(--line-rgb)) 75%);background-size:16px 16px;background-position:0 0,0 8px,8px -8px,-8px 0}
.rsEmpty{position:absolute;inset:34px 0 4px;display:grid;place-items:center;color:var(--muted);text-align:center;pointer-events:none}
.rsEmpty[hidden]{display:none}
.rsProgress{background:rgb(var(--bg1-rgb))}.rsProgress i{display:block;height:100%;width:0;background:var(--signal,rgb(var(--accent-rgb)));transition:width .2s}
.rsPanel{overflow:auto;border-left:1px solid rgb(var(--line-rgb));background:rgb(var(--bg1-rgb));padding:6px 0 20px}
.rsSection{border-bottom:1px solid rgb(var(--line-rgb))}
.rsSection>h4{display:flex;align-items:center;gap:6px;margin:0;padding:10px 14px;font:700 11.5px/1 var(--font);letter-spacing:.09em;text-transform:uppercase;color:var(--soft);cursor:pointer;user-select:none}
.rsSection>h4:before{content:"▾";font-size:11.5px;color:var(--muted);transition:transform .12s}
.rsSection.collapsed>h4:before{transform:rotate(-90deg)}
.rsSection.collapsed>.rsFields{display:none}
.rsSection.flash>h4{color:var(--signal,rgb(var(--accent-rgb)))}
.rsFields{display:grid;grid-template-columns:1fr 1fr;gap:8px 10px;padding:2px 14px 14px}
.rsFields label{display:grid;gap:4px;color:var(--muted);font-size:11.5px}
.rsFields label.wide,.rsFields .wide{grid-column:1 / -1}
.rsFields label.check{display:flex;align-items:center;gap:7px;color:var(--soft);font-size:12.5px}
.rsFields input[type=number]{width:100%}
.rsHint{grid-column:1 / -1;color:var(--muted);font-size:11.5px;line-height:1.4}
.rsLayer{grid-column:1 / -1;display:grid;grid-template-columns:auto 1fr auto auto;gap:6px;align-items:center;padding:6px 8px;border:1px solid rgb(var(--line-rgb));border-radius:7px}
.rsLayer input[type=text]{min-width:0}
.rsLayer small{grid-column:2 / -1;color:var(--muted)}
.rsIcon{width:28px;height:28px;border:1px solid rgb(var(--line2-rgb));border-radius:6px;background:transparent;color:var(--soft);cursor:pointer}
.rsMenu{position:absolute;z-index:5;min-width:220px;padding:5px;border:1px solid rgb(var(--line2-rgb));border-radius:9px;background:rgb(var(--bg1-rgb));box-shadow:0 16px 40px rgba(0,0,0,.55)}
.rsMenu button{display:block;width:100%;padding:7px 10px;border:0;border-radius:6px;background:transparent;color:var(--text);font:500 12.5px var(--font);text-align:left;cursor:pointer}
.rsMenu button:hover{background:rgb(var(--accent-rgb) / 0.1)}
#renderCommands{display:none}
`;

  let root = null;
  let activePass = "beauty";
  let interactive = false;
  let interactiveSig = "";
  let interactiveTimer = 0;
  let batchRunning = false;
  let lastDraw = 0;
  let denoised = null; // { frame, source } for the finished frame

  // The denoised version of a finished frame (computed once, when shown or saved).
  function finalFrame(frame) {
    if (!frame || !settings.denoise.enabled) return frame;
    if (denoised && denoised.source === frame && denoised.strength === settings.denoise.strength) return denoised.frame;
    const started = performance.now();
    denoised = { source: frame, strength: settings.denoise.strength, frame: K.denoisedFrame(frame, { strength: settings.denoise.strength }) };
    denoised.ms = performance.now() - started;
    return denoised.frame;
  }

  function section(id, title, body, collapsed) {
    return `<section class="rsSection${collapsed ? " collapsed" : ""}" data-rs-section="${id}"><h4 tabindex="0" role="button">${title}</h4><div class="rsFields">${body}</div></section>`;
  }
  const num = (key, label, attrs = "") => `<label>${label}<input type="number" data-rs="${key}" ${attrs}></label>`;
  const sel = (key, label, options, cls = "") => `<label class="${cls}">${label}<select data-rs="${key}">${options.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></label>`;
  const chk = (key, label) => `<label class="check"><input type="checkbox" data-rs="${key}">${label}</label>`;

  function build() {
    if (root) return root;
    const style = doc.createElement("style");
    style.id = "continuumRenderStyle";
    style.textContent = CSS;
    doc.head.appendChild(style);
    root = doc.createElement("section");
    root.id = "renderStudio";
    root.className = "renderStudio";
    root.setAttribute("aria-label", "Render");
    root.innerHTML = `
<div class="rsHeader">
  <strong>Render</strong>
  <select id="renderCamera" aria-label="Camera"></select>
  <button class="rsBtn primary" id="renderStart" type="button">Render</button>
  <button class="rsBtn" id="renderStop" type="button" disabled>Stop</button>
  <label class="rsToggle"><input type="checkbox" id="renderInteractive">Interactive</label>
  <span class="rsStatus" id="renderStatus" aria-live="polite">Ready.</span>
  <button class="rsBtn" id="renderSave" type="button" aria-haspopup="menu" disabled>Save ▾</button>
  <button class="rsBtn" id="renderBatch" type="button">Batch Render</button>
  <button class="rsIcon" id="renderClose" type="button" aria-label="Close render window">✕</button>
</div>
<div class="rsBody">
  <div class="rsView">
    <div class="rsPasses" role="toolbar" aria-label="Passes">${PASSES.map(([id, label]) => `<button type="button" data-rs-pass="${id}" aria-pressed="${id === "beauty"}">${label}</button>`).join("")}</div>
    <div class="rsCanvasWrap"><canvas id="renderCanvas" width="960" height="540"></canvas></div>
    <div class="rsEmpty" id="renderEmpty">Press Render to make a realistic image of the current view.</div>
    <div class="rsProgress"><i id="renderBar"></i></div>
  </div>
  <aside class="rsPanel" aria-label="Render settings">
    ${section("output", "Output", `
      ${sel("sizePreset", "Size", [["custom", "Custom"], ...SIZE_PRESETS.map(([t, w, h]) => [`${w}x${h}`, t])], "wide")}
      ${num("width", "Width (px)", 'min="16" max="8192" step="1"')}
      ${num("height", "Height (px)", 'min="16" max="8192" step="1"')}
      ${sel("output.format", "Save as", [["png", "PNG image"], ["exr", "OpenEXR (float, with passes)"], ["both", "PNG + EXR"]], "wide")}
      ${chk("transparentBackground", "Transparent background")}`)}
    ${section("sampling", "Quality & lighting", `
      ${sel("device", "Render on", [["auto", "Automatic (graphics card when it can)"], ["gpu", "Graphics card"], ["cpu", "Processor (all cores)"]], "wide")}
      <p class="rsHint" id="renderDeviceHint"></p>
      ${num("samples", "Samples per pixel", 'min="1" max="100000" step="1"')}
      ${num("maxBounces", "Light bounces", 'min="1" max="64" step="1"')}
      ${chk("denoise.enabled", "Denoise finished renders")}
      ${num("denoise.strength", "Denoise strength", 'min="0.25" max="4" step="0.25"')}
      ${sel("lighting", "Lights", [["auto", "Scene lights, or studio if none"], ["scene", "Scene lights only"], ["studio", "Studio lighting"]], "wide")}
      ${sel("environment.mode", "Background light", [["studio", "Studio"], ["sky", "Sky"], ["color", "Solid colour"], ["none", "None (black)"]])}
      ${num("environment.intensity", "Strength", 'min="0" max="20" step="0.1"')}
      <label class="wide">Background colour<input type="color" data-rs="environment.hex"></label>`)}
    ${section("dof", "Depth of field", `
      ${num("dof.fStop", "f-stop (0 = off)", 'min="0" max="64" step="0.1"')}
      ${num("dof.focusDistance", "Focus distance (mm)", 'min="0" step="1"')}
      <button class="rsBtn wide" type="button" id="renderFocusTarget">Focus on the orbit target</button>
      <p class="rsHint" id="renderDofHint">Lower f-stop = blurrier background. Focus distance 0 focuses on the point the camera looks at.</p>`, true)}
    ${section("color", "Colour management", `
      ${sel("colorManagement.view", "View transform", Object.entries(K.VIEW_TRANSFORMS), "wide")}
      ${num("colorManagement.exposure", "Exposure (stops)", 'min="-10" max="10" step="0.1"')}
      ${sel("colorManagement.look", "Look", [["none", "None"], ["contrast", "More contrast"]])}
      <p class="rsHint">Renders are computed in linear light. The view transform only changes how they are shown and saved as PNG; EXR files keep the full linear values.</p>`, true)}
    ${section("passes", "Passes (AOVs)", `
      ${chk("aovs.albedo", "Albedo")}${chk("aovs.normal", "Normal")}${chk("aovs.depth", "Depth")}${chk("aovs.objectId", "Object ID")}
      <p class="rsHint">Passes are saved as extra channels in EXR files, and as separate PNGs in batch renders.</p>`, true)}
    ${section("layers", "Render layers", `<div class="wide" id="renderLayerList"></div>
      <button class="rsBtn" type="button" id="renderAddLayer">Add layer from selection</button>
      <button class="rsBtn" type="button" id="renderAddAll">Add layer: everything</button>
      <p class="rsHint">Each enabled layer renders separately in Batch Render. Render uses the first enabled layer.</p>`, true)}
    ${section("batch", "Batch render", `
      ${sel("batch.cameras", "Cameras", [["all", "Current view + every camera"], ["cameras", "Scene cameras only"], ["current", "Selected camera only"], ["sequence", "Camera sequence (shots)"]], "wide")}
      ${chk("batch.frames", "Frame range (animation)")}
      ${num("batch.start", "Start frame", 'step="1"')}${num("batch.end", "End frame", 'step="1"')}${num("batch.step", "Every n frames", 'min="1" step="1"')}
      ${sel("batch.format", "Files", [["png", "PNG"], ["exr", "EXR"], ["both", "PNG + EXR"]])}
      <p class="rsHint" id="renderBatchHint"></p>`, true)}
  </aside>
</div>
<div id="renderCommands">${["open", "production", "interactive", "current-frame", "batch", "layers", "aovs", "color", "output", "dof"].map(c => `<button type="button" data-render-command="${c}"></button>`).join("")}</div>`;
    doc.body.appendChild(root);
    wire();
    return root;
  }

  function get(path) { return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), settings); }
  function set(path, value) {
    const keys = path.split(".");
    let o = settings;
    for (const k of keys.slice(0, -1)) { if (o[k] == null || typeof o[k] !== "object") o[k] = {}; o = o[k]; }
    o[keys[keys.length - 1]] = value;
  }
  const toHex = c => "#" + (c || [0.5, 0.5, 0.5]).slice(0, 3).map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
  const fromHex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

  function selectedCameraRig() {
    if (!settings.cameraId || settings.cameraId === "view") return null;
    return (api()?.scene?.() || []).find(o => o.id === settings.cameraId && o.rig?.kind === "camera") || null;
  }

  function fillFields() {
    for (const input of $$("[data-rs]", root)) {
      const key = input.dataset.rs;
      if (key === "sizePreset") { const v = `${settings.width}x${settings.height}`; input.value = SIZE_PRESETS.some(([, w, h]) => `${w}x${h}` === v) ? v : "custom"; continue; }
      if (key === "environment.hex") { input.value = toHex(settings.environment.color); continue; }
      let value = get(key);
      const rig = selectedCameraRig();
      if (rig && key === "dof.fStop") value = Number(rig.rig.fStop) || 0;
      if (rig && key === "dof.focusDistance") value = Number(rig.rig.focusDistance) || 0;
      if (input.type === "checkbox") input.checked = Boolean(value); else input.value = value == null ? "" : value;
    }
    const gpu = gpuInfo();
    $("#renderDeviceHint", root).textContent = gpu.ok
      ? `Graphics card: ${gpu.renderer}${gpu.software ? " (software emulation, so Automatic uses the processor)" : ""}. Both give the same image; the graphics card is usually many times faster.`
      : `${gpu.reason} Renders use the processor.`;
    $("#renderDofHint", root).textContent = selectedCameraRig()
      ? `Editing depth of field on “${selectedCameraRig().name}”. It is saved with the camera.`
      : "Lower f-stop = blurrier background. Focus distance 0 focuses on the point the camera looks at.";
    renderCameras();
    renderLayers();
    renderBatchHint();
  }

  function renderCameras() {
    const select = $("#renderCamera", root);
    let cams = [{ id: "view", name: "Current view" }];
    try { cams = cameraList(viewport().renderSnapshot()).map(c => ({ id: c.id, name: c.name })); } catch (_) { /* viewport not ready */ }
    if (!cams.some(c => c.id === settings.cameraId)) settings.cameraId = "view";
    select.innerHTML = cams.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
    select.value = settings.cameraId;
  }

  function renderLayers() {
    const list = $("#renderLayerList", root);
    const names = new Map((api()?.scene?.() || []).map(o => [o.id, o.name]));
    list.innerHTML = settings.layers.map((layer, i) => `
      <div class="rsLayer" data-layer="${i}">
        <input type="checkbox" data-layer-field="enabled" ${layer.enabled ? "checked" : ""} aria-label="Render this layer">
        <input type="text" data-layer-field="name" value="${esc(layer.name)}" aria-label="Layer name">
        <select data-layer-field="override" aria-label="Material override"><option value="none">Own materials</option><option value="clay">Clay</option><option value="glossy">Glossy grey</option></select>
        <button class="rsIcon" type="button" data-layer-remove aria-label="Remove layer" ${settings.layers.length < 2 ? "disabled" : ""}>✕</button>
        <small>${layer.objectIds ? `${layer.objectIds.length} object${layer.objectIds.length === 1 ? "" : "s"}: ${esc(layer.objectIds.slice(0, 4).map(id => names.get(id) || id).join(", "))}${layer.objectIds.length > 4 ? "…" : ""}` : "Every visible object"}</small>
      </div>`).join("");
    $$("[data-layer]", list).forEach(row => { $('[data-layer-field="override"]', row).value = settings.layers[Number(row.dataset.layer)].override || "none"; });
  }

  function renderBatchHint() {
    const jobs = batchJobs(true);
    const hint = $("#renderBatchHint", root);
    if (hint) hint.textContent = jobs.length ? `${jobs.length} image${jobs.length === 1 ? "" : "s"} at ${settings.width}×${settings.height}, ${settings.samples} samples each. Saved together as one ZIP.` : "Enable at least one render layer.";
  }

  function wire() {
    root.addEventListener("input", onField);
    root.addEventListener("change", onField);
    $$(".rsSection>h4", root).forEach(h => {
      const toggle = () => h.parentElement.classList.toggle("collapsed");
      h.addEventListener("click", toggle);
      h.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    });
    $("#renderStart", root).addEventListener("click", () => renderNow());
    $("#renderStop", root).addEventListener("click", () => { session.stop(); batchRunning = false; });
    $("#renderClose", root).addEventListener("click", close);
    $("#renderInteractive", root).addEventListener("change", e => setInteractive(e.target.checked));
    $("#renderSave", root).addEventListener("click", e => { e.stopPropagation(); saveMenu(e.currentTarget); });
    $("#renderBatch", root).addEventListener("click", () => batchRender());
    $("#renderCamera", root).addEventListener("change", e => { settings.cameraId = e.target.value; saveSettings(); fillFields(); restartIfLive(); });
    $("#renderFocusTarget", root).addEventListener("click", () => {
      const snap = sceneFor();
      const d = Math.hypot(...snap.camera.target.map((v, k) => v - snap.camera.eye[k]));
      writeDof("focusDistance", Math.round(d));
      fillFields(); restartIfLive();
    });
    $("#renderAddLayer", root).addEventListener("click", () => {
      const ids = (api()?.selectedIds?.() || []).map(String);
      if (!ids.length) { notify("Select the objects for this layer first."); return; }
      settings.layers.push({ id: "layer-" + Date.now().toString(36), name: `Layer ${settings.layers.length + 1}`, enabled: true, objectIds: ids, override: "none" });
      saveSettings(); renderLayers(); renderBatchHint();
    });
    $("#renderAddAll", root).addEventListener("click", () => {
      settings.layers.push({ id: "layer-" + Date.now().toString(36), name: `Layer ${settings.layers.length + 1}`, enabled: true, objectIds: null, override: "clay" });
      saveSettings(); renderLayers(); renderBatchHint();
    });
    $("#renderLayerList", root).addEventListener("click", e => {
      const btn = e.target.closest("[data-layer-remove]");
      if (!btn) return;
      settings.layers.splice(Number(btn.closest("[data-layer]").dataset.layer), 1);
      saveSettings(); renderLayers(); renderBatchHint();
    });
    $$("[data-rs-pass]", root).forEach(b => b.addEventListener("click", () => { activePass = b.dataset.rsPass; $$("[data-rs-pass]", root).forEach(x => x.setAttribute("aria-pressed", String(x === b))); draw(true); }));
    $$("[data-render-command]", root).forEach(b => b.addEventListener("click", () => command(b.dataset.renderCommand)));
    session.on(onSession);
    doc.addEventListener("keydown", e => { if (e.key === "Escape" && isOpen() && !e.target.closest?.("input,select,textarea")) { if (session.state && !session.state.done) session.stop(); } });
  }

  function writeDof(key, value) {
    const rig = selectedCameraRig();
    if (rig) {
      api().mutateScene(list => { const o = list.find(x => x.id === rig.id); if (o) o.rig = Object.assign({}, o.rig, { [key]: value }); }, { message: `Camera depth of field: ${key === "fStop" ? "f/" + value : value + " mm"}` });
    } else { settings.dof[key] = value; saveSettings(); }
  }

  function onField(e) {
    const input = e.target.closest("[data-rs], [data-layer-field]");
    if (!input) return;
    if (input.dataset.layerField) {
      const layer = settings.layers[Number(input.closest("[data-layer]").dataset.layer)];
      layer[input.dataset.layerField] = input.type === "checkbox" ? input.checked : input.value;
      saveSettings(); renderBatchHint();
      return;
    }
    if (e.type === "input" && input.tagName === "SELECT") return;
    const key = input.dataset.rs;
    if (key === "sizePreset") {
      if (input.value !== "custom") { const [w, h] = input.value.split("x").map(Number); settings.width = w; settings.height = h; }
    } else if (key === "environment.hex") {
      settings.environment.color = fromHex(input.value);
    } else if (key.startsWith("dof.")) {
      if (e.type !== "change") return;
      writeDof(key.slice(4), Math.max(0, Number(input.value) || 0));
    } else if (input.type === "checkbox") set(key, input.checked);
    else if (input.type === "number") {
      if (input.value === "") return;
      let v = Number(input.value);
      if (key === "width" || key === "height") v = Math.max(16, Math.min(8192, Math.round(v)));
      if (key === "samples") v = Math.max(1, Math.round(v));
      if (key === "maxBounces") v = Math.max(1, Math.min(64, Math.round(v)));
      set(key, v);
    } else set(key, input.value);
    saveSettings();
    if (key === "width" || key === "height" || key === "sizePreset") fillFields();
    renderBatchHint();
    if (key.startsWith("colorManagement") || key === "transparentBackground" || key.startsWith("denoise")) draw(true);
    else restartIfLive();
  }

  // ---------- rendering ----------
  function activeLayer() { return settings.layers.find(l => l.enabled) || null; }

  async function renderNow(options = {}) {
    build();
    if (!isOpen()) open();
    let scene;
    try { scene = sceneFor({ layer: activeLayer(), cameraId: options.cameraId }); } catch (error) { setStatus(error.message); return null; }
    if (!scene.objects.length) { setStatus("Nothing to render: add a visible object first."); $("#renderEmpty", root).hidden = false; return null; }
    if (imageHashes(scene.objects).length) { setStatus("Loading textures…"); await withTextures(scene); }
    const s = JSON.parse(JSON.stringify(settings));
    if (options.samples) s.samples = options.samples;
    const canvas = $("#renderCanvas", root);
    canvas.width = s.width; canvas.height = s.height;
    $("#renderEmpty", root).hidden = true;
    return session.start(scene, s);
  }

  function onSession(type, detail) {
    if (!root) return;
    const running = type === "start" || type === "progress";
    $("#renderStop", root).disabled = !running && !batchRunning;
    $("#renderStart", root).disabled = running && !interactive;
    if (type === "start") { denoised = null; setStatus(`Preparing ${detail.triangles.toLocaleString()} triangles…${detail.note ? ` ${detail.note}` : ""}`); $("#renderBar", root).style.width = "0"; }
    if (type === "progress") {
      draw(false);
      const p = detail;
      $("#renderBar", root).style.width = `${Math.min(100, (p.samples / p.target) * 100)}%`;
      if (!batchRunning) setStatus(`${p.samples} / ${p.target} samples · ${fmtTime(p.seconds)} · ${fmtRate(p.pathsPerSecond)} · ${p.device === "gpu" ? "graphics card" : "processor"}`);
    }
    if (type === "done") {
      draw(true);
      $("#renderBar", root).style.width = "100%";
      $("#renderSave", root).disabled = false;
      if (!batchRunning) setStatus(`Done · ${detail.target} samples in ${fmtTime(detail.seconds)} · ${detail.settings.width}×${detail.settings.height} · ${detail.device === "gpu" ? "graphics card" : "processor"}${settings.denoise.enabled && denoised ? ` · denoised in ${fmtTime(denoised.ms / 1000)}` : ""}${detail.note ? ` · ${detail.note}` : ""}`);
      root.dataset.renderDevice = detail.device;
      root.dataset.renderState = "done";
    }
    if (type === "stopped") { draw(true); $("#renderSave", root).disabled = false; if (!batchRunning) setStatus(`Stopped at ${detail?.samples ?? 0} samples.`); root.dataset.renderState = "stopped"; }
    if (type === "error") { setStatus(`Render failed: ${detail.message}`); notify(`Render failed: ${detail.message}`, true); }
    if (type === "start") root.dataset.renderState = "running";
  }
  const fmtTime = s => (s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);
  const fmtRate = r => (r > 1e6 ? `${(r / 1e6).toFixed(2)} M` : `${Math.round(r / 1e3)} k`) + " paths/s";
  function setStatus(text) { if (root) $("#renderStatus", root).textContent = text; }

  function draw(force) {
    const frame = session.frame;
    if (!frame || !root) return;
    const now = performance.now();
    if (!force && now - lastDraw < 180) return;
    lastDraw = now;
    const s = session.state?.settings || settings;
    const enabled = { albedo: Boolean(frame.albedo), normal: Boolean(frame.normal), depth: Boolean(frame.depth), objectId: Boolean(frame.objectId) };
    $$("[data-rs-pass]", root).forEach(b => { b.disabled = b.dataset.rsPass !== "beauty" && !enabled[b.dataset.rsPass]; });
    if (activePass !== "beauty" && !enabled[activePass]) activePass = "beauty";
    // Finished (or stopped) renders show denoised; renders in progress show the raw samples.
    const finished = !session.state || session.state.done;
    const shown = activePass === "beauty" && finished ? finalFrame(frame) : frame;
    const bytes = passBytes(shown, activePass, { colorManagement: settings.colorManagement, transparentBackground: settings.transparentBackground && s.transparentBackground });
    const canvas = $("#renderCanvas", root);
    if (canvas.width !== frame.width || canvas.height !== frame.height) { canvas.width = frame.width; canvas.height = frame.height; }
    canvas.getContext("2d").putImageData(new ImageData(bytes, frame.width, frame.height), 0, 0);
  }

  // ---------- saving ----------
  function saveMenu(anchor) {
    $(".rsMenu", root)?.remove();
    const menu = doc.createElement("div");
    menu.className = "rsMenu";
    menu.setAttribute("role", "menu");
    const r = anchor.getBoundingClientRect(), rr = root.getBoundingClientRect();
    menu.style.top = `${r.bottom - rr.top + 4}px`;
    menu.style.left = `${Math.max(8, r.right - rr.left - 230)}px`;
    const items = [["png", `PNG image (${PASSES.find(p => p[0] === activePass)[1]} pass, as shown)`], ["exr", "OpenEXR (linear float + passes)"]];
    menu.innerHTML = items.map(([id, label]) => `<button type="button" role="menuitem" data-save="${id}">${label}</button>`).join("");
    root.appendChild(menu);
    menu.addEventListener("click", async e => { const b = e.target.closest("[data-save]"); if (!b) return; menu.remove(); await saveCurrent(b.dataset.save); });
    global.setTimeout(() => doc.addEventListener("click", () => menu.remove(), { once: true }), 0);
  }
  async function saveCurrent(format) {
    const frame = session.frame;
    if (!frame) return;
    const name = `${stem()}-render`;
    if (format === "exr") {
      download(new Blob([K.encodeExr(frame.width, frame.height, exrWithDenoise(frame))], { type: "image/x-exr" }), `${name}.exr`);
    } else {
      const blob = await rgbaToPngBlob(passBytes(activePass === "beauty" ? finalFrame(frame) : frame, activePass, settings), frame.width, frame.height);
      download(blob, `${name}${activePass === "beauty" ? "" : "-" + activePass}.png`);
    }
    notify(`Saved ${name}.${format}`);
  }

  // EXR: with denoising on, R/G/B hold the denoised image and noisy.R/G/B the raw one.
  function exrWithDenoise(frame) {
    const channels = K.exrChannels(frame, settings.aovs);
    if (!settings.denoise.enabled) return channels;
    const clean = K.exrChannels(finalFrame(frame), {});
    channels["noisy.R"] = channels.R; channels["noisy.G"] = channels.G; channels["noisy.B"] = channels.B;
    channels.R = clean.R; channels.G = clean.G; channels.B = clean.B;
    return channels;
  }

  // ---------- batch ----------
  function batchJobs(countOnly) {
    let cams = [{ id: "view", name: "Current view" }];
    try { cams = cameraList(viewport().renderSnapshot()); } catch (_) { /* not ready */ }
    const b = settings.batch;
    let chosen = b.cameras === "current" ? cams.filter(c => c.id === settings.cameraId) : b.cameras === "cameras" ? cams.filter(c => c.id !== "view") : cams;
    if (!chosen.length) chosen = cams.slice(0, 1);
    const layers = settings.layers.filter(l => l.enabled);
    const anim = global.ContinuumAnimation;
    // Camera sequence: every frame of every enabled shot, numbered in sequence order.
    const AK = global.ContinuumAnimationKernel;
    if (b.cameras === "sequence" && AK && anim?.setTime) {
      const frames = AK.sequenceFrames(AK.settingsOf(api()?.scene?.() || []), b.step);
      const jobs = [];
      for (const layer of layers) for (const at of frames) jobs.push({ layer, cam: { id: at.shot.cameraId, name: at.shot.name }, frame: at.frame, seqFrame: at.seqFrame, shot: at.shot.name });
      return jobs;
    }
    const frames = [];
    if (b.frames && anim?.setTime) for (let f = Number(b.start); f <= Number(b.end); f += Math.max(1, Number(b.step) || 1)) frames.push(f);
    const jobs = [];
    for (const layer of layers) for (const cam of chosen) for (const frame of frames.length ? frames : [null]) jobs.push({ layer, cam, frame });
    return countOnly ? jobs : jobs;
  }

  async function batchRender() {
    build();
    if (!isOpen()) open();
    if (batchRunning) return;
    const jobs = batchJobs();
    if (!jobs.length) { setStatus("Enable at least one render layer."); return; }
    batchRunning = true;
    $("#renderStop", root).disabled = false;
    const anim = global.ContinuumAnimation;
    const startTime = anim?.time ? anim.time() : null;
    const files = [];
    const format = settings.batch.format;
    const started = performance.now();
    try {
      for (let i = 0; i < jobs.length && batchRunning; i++) {
        const job = jobs[i];
        if (job.frame != null) { anim.setTime(job.frame); api()?.refreshViewport?.(); await new Promise(r => global.setTimeout(r, 30)); }
        setStatus(`Batch ${i + 1} / ${jobs.length}: ${job.layer.name} · ${job.cam.name}${job.seqFrame != null ? ` · sequence frame ${job.seqFrame}` : job.frame != null ? ` · frame ${job.frame}` : ""}`);
        const scene = sceneFor({ layer: job.layer, cameraId: job.cam.id });
        if (!scene.objects.length) continue;
        await withTextures(scene);
        const canvas = $("#renderCanvas", root);
        canvas.width = settings.width; canvas.height = settings.height;
        const frame = await session.start(scene, settings);
        if (!frame || !batchRunning) break;
        const name = job.seqFrame != null
          ? [safe(job.layer.name), `seq_f${String(job.seqFrame).padStart(4, "0")}`].join("_")
          : [safe(job.layer.name), safe(job.cam.name), job.frame != null ? `f${String(job.frame).padStart(4, "0")}` : ""].filter(Boolean).join("_");
        if (format === "png" || format === "both") {
          files.push({ name: `${name}.png`, bytes: new Uint8Array(await (await rgbaToPngBlob(K.toDisplay(finalFrame(frame), settings.colorManagement, settings.transparentBackground), frame.width, frame.height)).arrayBuffer()) });
          for (const [pass] of PASSES.slice(1)) if (settings.aovs[pass]) files.push({ name: `passes/${name}_${pass}.png`, bytes: new Uint8Array(await (await rgbaToPngBlob(K.aovToDisplay(frame, pass), frame.width, frame.height)).arrayBuffer()) });
        }
        if (format === "exr" || format === "both") files.push({ name: `${name}.exr`, bytes: K.encodeExr(frame.width, frame.height, exrWithDenoise(frame)) });
      }
    } catch (error) {
      setStatus(`Batch failed: ${error.message}`);
    } finally {
      if (startTime != null && anim?.setTime) { anim.setTime(startTime); api()?.refreshViewport?.(); }
      const finished = batchRunning;
      batchRunning = false;
      $("#renderStop", root).disabled = true;
      if (files.length) {
        const seqJobs = jobs.filter(j => j.seqFrame != null);
        const manifest = { generator: "Continuum renderer " + K.VERSION, ...(seqJobs.length ? { sequence: seqJobs.filter(j => j.layer === jobs[0].layer).map(j => ({ frame: j.seqFrame, shot: j.shot, camera: j.cam.id, sceneFrame: j.frame })) } : {}), created: new Date().toISOString(), width: settings.width, height: settings.height, samples: settings.samples, colorManagement: settings.colorManagement, files: files.map(f => f.name) };
        files.push({ name: "manifest.json", bytes: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) });
        download(new Blob([K.encodeZip(files)], { type: "application/zip" }), `${stem()}-batch.zip`);
        setStatus(`${finished ? "Batch done" : "Batch stopped"}: ${files.length - 1} file${files.length === 2 ? "" : "s"} in ${fmtTime((performance.now() - started) / 1000)}, saved as one ZIP.`);
      } else if (!finished) setStatus("Batch stopped.");
    }
  }

  // ---------- interactive ----------
  function sceneSignature() {
    const vp = viewport();
    const scene = api()?.scene?.() || [];
    return JSON.stringify([scene.map(o => [o.id, o.position, o.rotation, o.dimensions, o.color, o.material, o.visible, o.operation, o.mesh_hash, o.rig]), vp ? [vp.camera.target, vp.camera.distance, vp.camera.yaw, vp.camera.pitch, vp.camera.fov] : 0]);
  }
  function setInteractive(on) {
    interactive = Boolean(on);
    if (root) $("#renderInteractive", root).checked = interactive;
    global.clearInterval(interactiveTimer);
    if (!interactive) return;
    interactiveSig = sceneSignature();
    renderNow();
    interactiveTimer = global.setInterval(() => {
      if (!isOpen() || batchRunning) return;
      const sig = sceneSignature();
      if (sig !== interactiveSig) { interactiveSig = sig; renderNow(); }
    }, 350);
  }
  function restartIfLive() { if (interactive && isOpen() && !batchRunning) { interactiveSig = sceneSignature(); renderNow(); } }

  // ---------- open / close / commands ----------
  const isOpen = () => Boolean(root && root.classList.contains("open"));
  function open(sectionId) {
    build();
    if (!settings) settings = loadSettings();
    root.classList.add("open");
    placeBelowHeader();
    fillFields();
    if (sectionId) {
      const s = $(`[data-rs-section="${sectionId}"]`, root);
      if (s) { s.classList.remove("collapsed"); s.scrollIntoView({ block: "nearest" }); s.classList.add("flash"); global.setTimeout(() => s.classList.remove("flash"), 900); }
    }
  }
  // Sit directly under the app header and the 3D menu bar, whatever their height.
  function placeBelowHeader() {
    const bar = doc.querySelector(".topbar");
    const bottom = bar ? Math.round(bar.getBoundingClientRect().bottom) : 48;
    root.style.top = `${bottom}px`;
  }
  global.addEventListener("resize", () => { if (isOpen()) placeBelowHeader(); });

  function close() { session.stop(); batchRunning = false; setInteractive(false); root?.classList.remove("open"); }

  function command(name) {
    if (!settings) settings = loadSettings();
    switch (name) {
      case "open": case "production": open("output"); break;
      case "interactive": open(); setInteractive(true); break;
      case "current-frame": open(); renderNow(); break;
      case "batch": open("batch"); batchRender(); break;
      case "layers": open("layers"); break;
      case "aovs": open("passes"); break;
      case "color": open("color"); break;
      case "output": open("output"); break;
      case "dof": open("dof"); break;
      default: break;
    }
  }

  function init() {
    if (!K) return;
    settings = loadSettings();
    build();
  }

  global.ContinuumRender = {
    session, command, open, close, isOpen, renderNow, batchRender, setInteractive,
    settings: () => settings, update(patch) { settings = Object.assign(settings || loadSettings(), patch); saveSettings(); if (root) fillFields(); return settings; },
    scene: options => sceneFor(options || {}),
    withTextures
  };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init); else init();
})(window);
