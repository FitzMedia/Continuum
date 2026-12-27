"use strict";
// Camera Sequencer (Rendering › Cameras › Camera Sequencer).
// Lay out shots on a track: each shot is one camera over a range of scene frames.
// Shots play back to back, cutting between cameras, and the whole sequence can be
// previewed, playblasted to video, rendered as numbered frames (through the Render
// window's batch) or saved as an EDL for an editing app. Shots are stored on the
// scene settings, so they travel with the project and take part in undo.
(function continuumCameraSequencer(global) {
  const doc = global.document;
  const K = global.ContinuumAnimationKernel;
  if (!doc || !K) return;
  const api = () => global.ContinuumCreatorAPI;
  const anim = () => global.ContinuumAnimation;
  const notify = (message, error = false) => api()?.notify?.(message, error);
  const clone = v => JSON.parse(JSON.stringify(v));
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const $ = (sel, scope = root) => scope?.querySelector(sel);

  const STYLE = `
.csqDock{position:fixed;left:0;right:0;bottom:0;height:248px;z-index:109;display:none;grid-template-rows:42px minmax(0,1fr);background:rgb(var(--bg1-rgb));border-top:1px solid rgb(var(--line-rgb));color:var(--text);font:500 13px/1.35 var(--font);box-shadow:0 -12px 32px rgba(0,0,0,.45)}
.csqDock.open{display:grid}
.csqHeader{display:flex;align-items:center;gap:8px;padding:0 12px;border-bottom:1px solid rgb(var(--line-rgb));background:rgb(var(--bg1-rgb))}
.csqHeader strong{font-size:12.5px;letter-spacing:.08em;text-transform:uppercase;margin-right:4px}
.csqStatus{flex:1;min-width:0;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.csqBtn{height:28px;padding:0 11px;border:1px solid rgb(var(--line2-rgb));border-radius:7px;background:transparent;color:var(--text);font:600 12px var(--font);cursor:pointer;white-space:nowrap}
.csqBtn:hover{background:rgba(255,255,255,.05)}.csqBtn.primary{border-color:transparent;background:var(--signal,rgb(var(--accent-rgb)));color:var(--on-accent)}
.csqBtn:disabled{opacity:.4;cursor:default}
.csqIcon{width:28px;height:28px;border:1px solid rgb(var(--line2-rgb));border-radius:6px;background:transparent;color:var(--soft);cursor:pointer}
.csqBody{display:grid;grid-template-columns:minmax(0,1fr) 270px;min-height:0}
.csqTrackWrap{position:relative;overflow-x:auto;overflow-y:hidden;padding:0 12px}
.csqRuler{position:relative;height:26px;border-bottom:1px solid rgb(var(--line-rgb));cursor:ew-resize;user-select:none}
.csqTick{position:absolute;top:0;height:100%;border-left:1px solid rgb(var(--line-rgb));color:var(--muted);font-size:11.5px;padding:2px 0 0 3px}
.csqTrack{position:relative;height:92px;margin-top:12px}
.csqShot{position:absolute;top:0;height:100%;box-sizing:border-box;border:1px solid rgb(var(--line2-rgb));border-radius:8px;background:linear-gradient(rgb(var(--bg3-rgb)),rgb(var(--bg2-rgb)));padding:6px 8px;overflow:hidden;cursor:grab;user-select:none}
.csqShot.selected{border-color:var(--signal,rgb(var(--accent-rgb)));box-shadow:inset 0 0 0 1px var(--signal,rgb(var(--accent-rgb)))}
.csqShot.off{opacity:.45;background:repeating-linear-gradient(135deg,rgb(var(--bg2-rgb)) 0 6px,rgb(var(--bg2-rgb)) 6px 12px)}
.csqShot b{display:block;font:650 12px var(--font);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.csqShot span{display:block;color:var(--muted);font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.csqShot.dragging{opacity:.7;cursor:grabbing;z-index:2}
.csqHead{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:rgb(var(--warn-rgb));pointer-events:none;z-index:3}
.csqEmpty{position:absolute;inset:40px 12px 0;display:grid;place-items:center;color:var(--muted);text-align:center}
.csqEmpty[hidden]{display:none}
.csqSide{overflow-x:hidden;overflow-y:auto;min-width:0;border-left:1px solid rgb(var(--line-rgb));background:rgb(var(--bg1-rgb));padding:10px 12px;display:grid;align-content:start;gap:8px}
.csqSide label{display:grid;gap:3px;min-width:0;color:var(--muted);font-size:11.5px}
.csqSide .row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px}
.csqSide input,.csqSide select{box-sizing:border-box;width:100%;min-width:0;height:28px;border:1px solid rgb(var(--line2-rgb));border-radius:6px;background:rgb(var(--bg1-rgb));color:var(--text);font:500 12.5px var(--font);padding:0 6px}
.csqSide .chk{display:flex;align-items:center;gap:6px;color:var(--soft)}
.csqSide .chk input{width:auto;height:auto}
.csqSide .btns{display:flex;flex-wrap:wrap;gap:6px}
.csqHint{color:var(--muted);font-size:11.5px;line-height:1.45}
#csqCommands{display:none}`;

  let root = null, selectedShot = null, seqFrame = 1, playing = false, playHandle = 0, drag = null;

  // ---------- data ----------
  const scene = () => api()?.scene?.() || [];
  const settings = () => K.settingsOf(scene());
  const shots = () => settings().shots || [];
  const cameras = () => scene().filter(o => o.primitive === "rig" && o.rig?.kind === "camera");
  const cameraName = id => cameras().find(c => c.id === id)?.name || "Missing camera";
  const newShotId = () => `shot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  // Save shots; widen the animation range so every shot frame can be shown.
  function saveShots(list, message) {
    const next = settings();
    next.shots = list.map(s => ({ id: s.id, name: String(s.name || "Shot"), cameraId: s.cameraId || "", start: Math.round(Number(s.start) || 1), end: Math.max(Math.round(Number(s.start) || 1), Math.round(Number(s.end) || 1)), enabled: s.enabled !== false }));
    for (const s of next.shots) { next.min = Math.min(next.min, s.start); next.max = Math.max(next.max, s.end); }
    api().mutateScene(objects => {
      const i = objects.findIndex(K.isSettings);
      const node = K.settingsObject(next);
      if (i >= 0) objects[i] = node; else objects.push(node);
    }, { message });
    draw();
  }

  function addShot(cameraId) {
    const list = shots(), cams = cameras();
    if (!cams.length) { notify("Create a camera first (Rendering › Cameras › Create Camera), then add shots for it.", true); return null; }
    const picked = (api()?.selectedObjects?.() || []).find(o => o.rig?.kind === "camera");
    const used = new Set(list.map(s => s.cameraId));
    const cam = cams.find(c => c.id === cameraId) || picked || cams.find(c => !used.has(c.id)) || cams[0];
    const s = settings(), last = list[list.length - 1];
    const length = Math.max(1, Math.round(s.fps * 2));
    const start = last ? last.end + 1 : s.start;
    const shot = { id: newShotId(), name: `Shot ${list.length + 1}`, cameraId: cam.id, start, end: start + length - 1, enabled: true };
    selectedShot = shot.id;
    saveShots(list.concat([shot]), `Add ${shot.name}`);
    return shot.id;
  }
  function updateShot(id, patch, message = "Edit shot") {
    const list = shots().map(s => (s.id === id ? Object.assign({}, s, patch) : s));
    saveShots(list, message);
  }
  function removeShot(id) {
    const list = shots(), i = list.findIndex(s => s.id === id);
    if (i < 0) return;
    const name = list[i].name;
    list.splice(i, 1);
    selectedShot = list[Math.min(i, list.length - 1)]?.id || null;
    saveShots(list, `Delete ${name}`);
  }
  function duplicateShot(id) {
    const list = shots(), i = list.findIndex(s => s.id === id);
    if (i < 0) return;
    const copy = Object.assign({}, list[i], { id: newShotId(), name: `${list[i].name} copy` });
    list.splice(i + 1, 0, copy);
    selectedShot = copy.id;
    saveShots(list, `Duplicate ${list[i].name}`);
  }
  function moveShot(id, toIndex) {
    const list = shots(), i = list.findIndex(s => s.id === id);
    if (i < 0) return;
    const [shot] = list.splice(i, 1);
    list.splice(Math.max(0, Math.min(list.length, toIndex)), 0, shot);
    saveShots(list, `Move ${shot.name}`);
  }

  // ---------- playback ----------
  // Show one sequence frame: set the scene frame, then look through that shot's camera.
  function goto(frame) {
    const s = settings(), seq = K.sequenceOf(s);
    if (!seq.length) { draw(); return null; }
    seqFrame = Math.max(1, Math.min(seq.length, Math.round(Number(frame) || 1)));
    const at = K.shotAt(s, seqFrame);
    if (!at) return null;
    anim()?.setTime?.(at.frame, { quiet: true });
    const vp = api()?.viewport?.();
    const cam = (vp?.creatorScene || scene()).find(o => o.id === at.shot.cameraId);
    if (cam) vp?.lookThrough?.(cam);
    vp?.render?.();
    drawHead(at);
    return at;
  }
  function play(toggle = true) {
    if (playing && toggle) { stop(); return; }
    const seq = K.sequenceOf(settings());
    if (!seq.length) { notify("Add a shot first.", true); return; }
    playing = true;
    if (seqFrame >= seq.length) seqFrame = 1;
    goto(seqFrame);
    let last = performance.now(), acc = 0;
    const tick = now => {
      if (!playing) return;
      acc += (now - last) / 1000 * settings().fps; last = now;
      if (acc >= 1) {
        const steps = Math.floor(acc); acc -= steps;
        const len = K.sequenceOf(settings()).length;
        let next = seqFrame + steps;
        if (next > len) next = 1 + ((next - 1) % Math.max(1, len));
        goto(next);
      }
      playHandle = global.requestAnimationFrame(tick);
    };
    playHandle = global.requestAnimationFrame(tick);
    drawButtons();
  }
  function stop() { playing = false; global.cancelAnimationFrame(playHandle); drawButtons(); }

  // Playblast the cut: the viewport recorded through each shot's camera, in order.
  async function playblast() {
    const vp = api()?.viewport?.(), canvas = vp?.canvas;
    const s = settings(), seq = K.sequenceOf(s);
    if (!seq.length) { notify("Add a shot first.", true); return null; }
    if (!canvas?.captureStream || typeof global.MediaRecorder === "undefined") { notify("This browser cannot record the viewport (MediaRecorder is unavailable).", true); return null; }
    stop();
    const stream = canvas.captureStream(0), track = stream.getVideoTracks()[0];
    const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(t => global.MediaRecorder.isTypeSupported?.(t)) || "video/webm";
    const recorder = new global.MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
    const done = new Promise(resolve => { recorder.onstop = resolve; });
    const restore = anim()?.time?.();
    recorder.start();
    setStatus(`Recording ${seq.length} frames…`);
    for (let f = 1; f <= seq.length; f++) {
      goto(f);
      track.requestFrame?.();
      await new Promise(r => global.setTimeout(r, 1000 / s.fps));
    }
    recorder.stop();
    await done;
    if (restore != null) anim()?.setTime?.(restore);
    const blob = new Blob(chunks, { type: "video/webm" });
    download(blob, `${stem()}-sequence.webm`);
    setStatus(`Sequence playblast saved: ${seq.length} frames, ${(blob.size / 1048576).toFixed(2)} MB WebM.`);
    return blob;
  }

  function saveEdl() {
    const s = settings(), seq = K.sequenceOf(s);
    if (!seq.length) { notify("Add a shot first.", true); return null; }
    const text = K.sequenceEdl(s, { title: api()?.projectName?.() || "Continuum sequence" });
    download(new Blob([text], { type: "text/plain" }), `${stem()}-sequence.edl`);
    setStatus(`EDL saved: ${seq.shots.length} shot${seq.shots.length === 1 ? "" : "s"}, ${seq.length} frames at ${s.fps} fps.`);
    return text;
  }

  // Render every sequence frame through the Render window's batch (layers, passes, format).
  function renderSequence() {
    const R = global.ContinuumRender;
    if (!R) { notify("The renderer is not loaded.", true); return; }
    if (!K.sequenceOf(settings()).length) { notify("Add a shot first.", true); return; }
    stop();
    const settingsNow = R.settings() || R.update({});
    R.update({ batch: Object.assign({}, settingsNow.batch, { cameras: "sequence" }) });
    return R.batchRender();
  }

  const stem = () => (api()?.projectName?.() || "continuum").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "continuum";
  function download(blob, name) { const url = URL.createObjectURL(blob), a = doc.createElement("a"); a.href = url; a.download = name; doc.body.appendChild(a); a.click(); a.remove(); global.setTimeout(() => URL.revokeObjectURL(url), 2000); }

  // ---------- drawing ----------
  function setStatus(text) { const el = $("#csqStatus"); if (el) el.textContent = text; }
  // Every shot on the track in list order (disabled ones too, greyed), with the
  // track frame it starts at and, for enabled shots, its sequence start.
  function layout() {
    const seq = K.sequenceOf(settings()), bySeq = new Map(seq.shots.map(x => [x.id, x]));
    let t = 0;
    const items = shots().map(shot => {
      const frames = Math.max(1, Math.round(shot.end) - Math.round(shot.start) + 1);
      const item = { shot, trackStart: t, frames, seq: bySeq.get(shot.id) || null };
      t += frames;
      return item;
    });
    return { items, length: Math.max(1, t), seq };
  }
  // Track position (0-based frames) of a sequence frame, and back.
  function trackOf(seqF) { const L = layout(), it = L.items.find(i => i.seq && seqF >= i.seq.seqStart && seqF <= i.seq.seqEnd); return it ? it.trackStart + (seqF - it.seq.seqStart) : 0; }
  function seqOfTrack(trackF) {
    const L = layout();
    const it = L.items.find(i => trackF >= i.trackStart && trackF < i.trackStart + i.frames && i.seq) || L.items.find(i => i.seq && i.trackStart >= trackF) || [...L.items].reverse().find(i => i.seq);
    if (!it) return 1;
    return it.seq.seqStart + Math.max(0, Math.min(it.frames - 1, trackF - it.trackStart));
  }
  function pxPerFrame(length) {
    const wrap = $(".csqTrackWrap"), width = Math.max(200, (wrap?.clientWidth || 800) - 24);
    return Math.max(2, width / Math.max(1, length));
  }
  function draw() {
    if (!root || !isOpen()) return;
    const s = settings(), list = s.shots || [], seq = K.sequenceOf(s);
    if (selectedShot && !list.some(x => x.id === selectedShot)) selectedShot = null;
    if (!selectedShot && list.length) selectedShot = list[0].id;
    const L = layout(), len = L.length, ppf = pxPerFrame(len);
    const track = $("#csqTrack"), ruler = $("#csqRuler");
    track.innerHTML = L.items.map(({ shot, trackStart, frames }) => {
      const left = trackStart * ppf, w = frames * ppf;
      return `<div class="csqShot${shot.id === selectedShot ? " selected" : ""}${shot.enabled === false || !shot.cameraId ? " off" : ""}" data-shot-id="${esc(shot.id)}" style="left:${left}px;width:${Math.max(6, w - 3)}px" title="${esc(shot.name)} · ${esc(cameraName(shot.cameraId))} · frames ${shot.start}–${shot.end}"><b>${esc(shot.name)}</b><span>${esc(cameraName(shot.cameraId))}</span><span>${shot.start}–${shot.end} · ${frames} fr</span></div>`;
    }).join("") + `<div class="csqHead" id="csqHeadTrack"></div>`;
    track.style.width = ruler.style.width = `${Math.max(len * ppf, 10)}px`;
    const every = [1, 2, 5, 10, 12, 24, 48, 96, 240, 480].find(n => n * ppf >= 46) || 960;
    let ticks = "";
    for (let f = 1; f <= len; f += every) ticks += `<span class="csqTick" style="left:${(f - 1) * ppf}px">${f}</span>`;
    ruler.innerHTML = ticks + `<div class="csqHead" id="csqHeadRuler"></div>`;
    $("#csqEmpty").hidden = list.length > 0;
    $("#csqEmpty").innerHTML = cameras().length ? "No shots yet. Press <b>Add shot</b> to cut to a camera for a range of frames." : "Create a camera first (Rendering › Cameras › Create Camera), then add shots for it.";
    drawSide();
    drawButtons();
    drawHead(K.shotAt(s, seqFrame));
    if (!playing) setStatus(seq.length ? `${seq.shots.length} shot${seq.shots.length === 1 ? "" : "s"} · ${seq.length} frames · ${(seq.length / s.fps).toFixed(1)} s at ${s.fps} fps` : "");
  }
  function drawHead(at) {
    const ppf = pxPerFrame(layout().length), x = (trackOf(seqFrame) + 0.5) * ppf;
    for (const id of ["csqHeadTrack", "csqHeadRuler"]) { const el = doc.getElementById(id); if (el) { el.hidden = !at; el.style.left = `${x}px`; } }
    if (at && playing) setStatus(`Frame ${at.seqFrame} · ${at.shot.name} · ${cameraName(at.shot.cameraId)} · scene frame ${at.frame}`);
  }
  function drawButtons() {
    if (!root) return;
    const any = K.sequenceOf(settings()).length > 0;
    $("#csqPlay").textContent = playing ? "Stop" : "Play sequence";
    for (const id of ["#csqPlay", "#csqPlayblast", "#csqRender", "#csqEdl"]) $(id).disabled = !any;
  }
  function drawSide() {
    const side = $("#csqSide"), shot = shots().find(s => s.id === selectedShot);
    if (!shot) { side.innerHTML = `<p class="csqHint">Select a shot to edit it. Drag shots to change their order; double-click one to look through its camera.</p>`; return; }
    const opts = cameras().map(c => `<option value="${esc(c.id)}"${c.id === shot.cameraId ? " selected" : ""}>${esc(c.name)}</option>`).join("");
    side.innerHTML = `
<label>Shot name<input data-shot-field="name" value="${esc(shot.name)}"></label>
<label>Camera<select data-shot-field="cameraId">${opts || `<option value="">No cameras</option>`}</select></label>
<div class="row"><label>Start frame<input type="number" step="1" data-shot-field="start" value="${shot.start}"></label><label>End frame<input type="number" step="1" data-shot-field="end" value="${shot.end}"></label></div>
<label class="chk"><input type="checkbox" data-shot-field="enabled"${shot.enabled !== false ? " checked" : ""}> Include in the sequence</label>
<div class="btns"><button class="csqBtn" type="button" data-shot-action="look">Look through</button><button class="csqBtn" type="button" data-shot-action="duplicate">Duplicate</button><button class="csqBtn" type="button" data-shot-action="delete">Delete</button></div>
<p class="csqHint">Start and end are scene frames, so a camera's animation plays inside its shot. Shots can reuse the same frames from different cameras.</p>`;
  }

  // ---------- build ----------
  function build() {
    if (root) return root;
    const style = doc.createElement("style");
    style.textContent = STYLE;
    doc.head.appendChild(style);
    root = doc.createElement("section");
    root.id = "cameraSequencer";
    root.className = "csqDock";
    root.setAttribute("aria-label", "Camera sequencer");
    root.innerHTML = `
<div class="csqHeader">
  <strong>Camera Sequencer</strong>
  <span class="csqStatus" id="csqStatus" role="status"></span>
  <button class="csqBtn" id="csqAdd" type="button">Add shot</button>
  <button class="csqBtn primary" id="csqPlay" type="button">Play sequence</button>
  <button class="csqBtn" id="csqPlayblast" type="button">Playblast</button>
  <button class="csqBtn" id="csqRender" type="button">Render sequence</button>
  <button class="csqBtn" id="csqEdl" type="button">Save EDL</button>
  <button class="csqIcon" id="csqClose" type="button" aria-label="Close camera sequencer">✕</button>
</div>
<div class="csqBody">
  <div class="csqTrackWrap"><div class="csqRuler" id="csqRuler"></div><div class="csqTrack" id="csqTrack"></div><div class="csqEmpty" id="csqEmpty"></div></div>
  <aside class="csqSide" id="csqSide"></aside>
</div>
<div id="csqCommands"><button type="button" data-sequencer-command="open"></button></div>`;
    doc.body.appendChild(root);
    wire();
    return root;
  }
  function wire() {
    $("#csqAdd").addEventListener("click", () => addShot());
    $("#csqPlay").addEventListener("click", () => play());
    $("#csqPlayblast").addEventListener("click", () => playblast().catch(error => notify(error.message, true)));
    $("#csqRender").addEventListener("click", renderSequence);
    $("#csqEdl").addEventListener("click", saveEdl);
    $("#csqClose").addEventListener("click", close);
    root.querySelector('[data-sequencer-command="open"]').addEventListener("click", open);
    const ruler = $("#csqRuler");
    const scrub = e => {
      const rect = ruler.getBoundingClientRect(), ppf = pxPerFrame(layout().length);
      goto(seqOfTrack(Math.floor((e.clientX - rect.left) / ppf)));
    };
    ruler.addEventListener("pointerdown", e => { stop(); ruler.setPointerCapture(e.pointerId); scrub(e); ruler.onpointermove = scrub; });
    ruler.addEventListener("pointerup", () => { ruler.onpointermove = null; });
    const track = $("#csqTrack");
    track.addEventListener("pointerdown", e => {
      const el = e.target.closest(".csqShot");
      if (!el) return;
      selectedShot = el.dataset.shotId;
      root.querySelectorAll(".csqShot").forEach(n => n.classList.toggle("selected", n === el));
      drawSide();
      drag = { id: el.dataset.shotId, el, x: e.clientX, left: el.offsetLeft, moved: false };
      track.setPointerCapture(e.pointerId);
    });
    track.addEventListener("pointermove", e => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 5) return;
      drag.moved = true;
      drag.el.classList.add("dragging");
      drag.el.style.left = `${drag.left + dx}px`;
    });
    track.addEventListener("pointerup", e => {
      if (!drag) return;
      const d = drag; drag = null;
      if (!d.moved) return;
      // Drop position: index among the other shots by their centres.
      const centre = d.left + (e.clientX - d.x) + d.el.offsetWidth / 2;
      const others = [...root.querySelectorAll(".csqShot")].filter(n => n !== d.el);
      const index = others.filter(n => n.offsetLeft + n.offsetWidth / 2 < centre).length;
      moveShot(d.id, index);
    });
    track.addEventListener("dblclick", e => {
      const el = e.target.closest(".csqShot");
      if (el) lookThrough(el.dataset.shotId);
    });
    const side = $("#csqSide");
    side.addEventListener("change", e => {
      const field = e.target.dataset.shotField;
      if (!field || !selectedShot) return;
      const value = field === "enabled" ? e.target.checked : (field === "start" || field === "end") ? Math.round(Number(e.target.value)) : e.target.value;
      const shot = shots().find(s => s.id === selectedShot);
      const patch = { [field]: value };
      if (field === "start" && value > shot.end) patch.end = value;
      if (field === "end" && value < shot.start) patch.start = value;
      updateShot(selectedShot, patch, field === "cameraId" ? "Change shot camera" : "Edit shot");
    });
    side.addEventListener("click", e => {
      const action = e.target.closest("[data-shot-action]")?.dataset.shotAction;
      if (!action || !selectedShot) return;
      if (action === "look") lookThrough(selectedShot);
      else if (action === "duplicate") duplicateShot(selectedShot);
      else if (action === "delete") removeShot(selectedShot);
    });
    root.addEventListener("keydown", e => {
      if ((e.key === "Delete" || e.key === "Backspace") && selectedShot && !/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) { e.preventDefault(); e.stopPropagation(); removeShot(selectedShot); }
      if (e.key === " " && !/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) { e.preventDefault(); play(); }
    });
    global.addEventListener("resize", () => { if (isOpen()) draw(); });
  }
  // Jump to a shot's first frame and look through its camera.
  function lookThrough(id) {
    stop();
    const seq = K.sequenceOf(settings()), shot = seq.shots.find(s => s.id === id);
    if (shot) { goto(shot.seqStart); return; }
    const raw = shots().find(s => s.id === id), cam = cameras().find(c => c.id === raw?.cameraId);
    if (raw) anim()?.setTime?.(raw.start, { quiet: true });
    if (cam) api()?.viewport?.()?.lookThrough?.(cam);
  }

  const isOpen = () => Boolean(root?.classList.contains("open"));
  function open() { build(); root.classList.add("open"); root.tabIndex = -1; draw(); }
  function close() { stop(); root?.classList.remove("open"); }

  // Keep the track in step with undo, Sentra and edits made elsewhere.
  let lastSig = "";
  global.setInterval(() => {
    if (!isOpen() || drag) return;
    const sig = JSON.stringify([shots(), cameras().map(c => [c.id, c.name])]);
    if (sig !== lastSig) { lastSig = sig; draw(); }
  }, 500);

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", build); else build();

  global.ContinuumCameraSequencer = {
    open, close, isOpen, addShot, updateShot, removeShot, duplicateShot, moveShot, goto, play, stop, playblast, saveEdl, renderSequence,
    shots: () => clone(shots()), sequence: () => K.sequenceOf(settings()), frame: () => seqFrame, isPlaying: () => playing
  };
})(typeof window !== "undefined" ? window : globalThis);
