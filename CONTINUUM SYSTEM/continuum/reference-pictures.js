"use strict";
/*
 * Reference pictures in the 3D view.
 *
 * Each picture stands behind the work, facing the direction it was drawn from:
 * a front picture is seen in Front view, a right-side one in Right view, and so
 * on. They are lined up by the object in them, not the paper around it, and the
 * owner can then slide and resize each one until they agree.
 *
 * A picture is a scene object ({ primitive: "rig", rig: { kind: "reference" } }),
 * so it saves with the project, undoes, hides and locks like anything else, and
 * is never part of an export or a print.
 */
(function (global) {
  const RAD = Math.PI / 180;
  const VIEWS = { front: [0, 0, 0], back: [0, 180, 0], right: [0, 90, 0], left: [0, -90, 0], top: [-90, 0, 0], bottom: [90, 0, 0] };
  // Where the picture's own right and up point in the scene.
  function axes(view) {
    const [rx, ry] = VIEWS[view].map(n => n * RAD), turn = ([x, y, z]) => { const y1 = y * Math.cos(rx) - z * Math.sin(rx), z1 = y * Math.sin(rx) + z * Math.cos(rx); return [x * Math.cos(ry) + z1 * Math.sin(ry), y1, -x * Math.sin(ry) + z1 * Math.cos(ry)].map(n => Math.round(n * 1e6) / 1e6); };
    return { right: turn([1, 0, 0]), up: turn([0, 1, 0]), out: turn([0, 0, 1]) };
  }
  // Which view a file name says it is.
  function viewOf(name) { const n = String(name || "").toLowerCase(); return /bottom|below|under/.test(n) ? "bottom" : /top|above|overhead/.test(n) ? "top" : /back|rear|behind/.test(n) ? "back" : /left/.test(n) ? "left" : /right|side|profile/.test(n) ? "right" : /front|face/.test(n) ? "front" : null; }
  // Size and place for each picture so the object in them is the same height, centered, and standing on the ground.
  // pictures: [{ id, view, width, height, subject: { x, y, w, h } }] with subject as fractions of the picture.
  function lineUp(pictures, height) {
    const upright = pictures.filter(p => !["top", "bottom"].includes(p.view)), face = upright.find(p => p.view === "front") || upright.find(p => p.view === "back"), edge = upright.find(p => ["right", "left"].includes(p.view));
    const wide = face ? height * face.subject.w * face.width / (face.subject.h * face.height) : null, deep = edge ? height * edge.subject.w * edge.width / (edge.subject.h * edge.height) : null;
    const gap = Math.max(wide || 0, deep || 0, height * .3) * .62;
    return pictures.map(p => {
      const flat = ["top", "bottom"].includes(p.view), { right, up, out } = axes(p.view);
      const perPixel = flat ? (wide ? wide / (p.subject.w * p.width) : deep ? deep / (p.subject.h * p.height) : height / (Math.max(p.subject.w * p.width, p.subject.h * p.height))) : height / (p.subject.h * p.height);
      const w = p.width * perPixel, h = p.height * perPixel, dx = (p.subject.x + p.subject.w / 2 - .5) * w, dy = (.5 - p.subject.y - p.subject.h / 2) * h;
      const middle = flat ? [0, p.view === "top" ? -.5 : height * 1.05, 0] : [-out[0] * gap, height / 2, -out[2] * gap];
      return { id: p.id, position: middle.map((v, k) => v - right[k] * dx - up[k] * dy), dimensions: [w, h, .1] };
    });
  }

  // Which way a standing figure's toes point in a side picture: 1 right, -1 left, 0 can't tell.
  function toes(mask, width, height, box) {
    const w = box.w * width, h = box.h * height; if (h < w * 1.6) return 0;
    const middle = (from, to) => { let low = Infinity, high = -Infinity; for (let y = Math.floor(box.y * height + h * from); y < Math.min(height, box.y * height + h * to); y++) for (let x = 0; x < width; x++) if (mask[y * width + x] > .42) { low = Math.min(low, x); high = Math.max(high, x); } return high < low ? NaN : (low + high) / 2; };
    const lean = (middle(.95, 1) - middle(.8, .9)) / w; return lean > .08 ? 1 : lean < -.08 ? -1 : 0;
  }
  // Drawings of people are often named for the person's own left and right. In Right view the front is on the left,
  // so a "right" picture that faces right is really seen in Left view.
  function namedForTheFigure(pictures) { return pictures.reduce((sum, p) => sum + (p.view === "right" ? p.faces : p.view === "left" ? -p.faces : 0), 0) > 0; }

  const PURE = { VIEWS, axes, viewOf, lineUp, toes, namedForTheFigure };
  if (typeof module !== "undefined" && module.exports) module.exports = PURE;
  if (!global.document) return;

  const doc = global.document, $ = selector => doc.querySelector(selector), api = () => global.ContinuumCreatorAPI;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const notify = (message, error) => api().notify(message, error), title = view => view[0].toUpperCase() + view.slice(1), icon = name => global.ContinuumIcons?.svg?.(name) || "";
  const list = () => api().scene().filter(row => row.rig?.kind === "reference");
  const asPicture = row => ({ id: row.id, view: row.rig.view, width: row.rig.width, height: row.rig.height, subject: row.rig.subject });

  const CSS = `
#referencePanel{width:336px}
#referencePanel .rpTop{display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:end;margin:12px 0}body #referencePanel .rpTop button{height:32px;margin:0;padding:0 10px}#referencePanel .rpTop input{width:100%;height:32px;margin-top:3px;padding:3px 7px;box-sizing:border-box}
#referencePanel .rpRow{padding:12px 0;border-top:1px solid rgb(var(--line-rgb))}
#referencePanel .rpHead{display:flex;align-items:center;gap:6px;margin-bottom:8px}
#referencePanel .rpHead select{flex:0 0 84px;height:30px;padding:2px 6px}
#referencePanel .rpHead span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:12px}
body #referencePanel .rpIcon{width:28px;height:28px;display:grid;place-items:center;padding:0;border:0;border-radius:6px;background:none;color:var(--muted);cursor:pointer}
body #referencePanel .rpIcon:hover{background:rgb(var(--bg3-rgb));color:var(--text)}body #referencePanel .rpIcon.on{color:rgb(var(--accent-rgb))}
#referencePanel .rpGrid{display:grid;grid-template-columns:repeat(3,1fr);gap:7px}
#referencePanel label{display:block;color:var(--muted);font-size:12px}
#referencePanel .rpGrid input{width:100%;height:30px;margin-top:3px;padding:3px 7px;box-sizing:border-box}
#referencePanel .rpLine{display:flex;align-items:center;gap:8px;margin-top:8px}#referencePanel .rpLine input[type=range]{flex:1}
#referencePanel .rpChecks{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:6px}#referencePanel .rpChecks input{margin-right:5px}
`;

  // ---------- Adding ----------
  async function measure(file) {
    const url = URL.createObjectURL(file);
    try {
      const image = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error(`${file.name} could not be opened as a picture.`)); i.src = url; });
      const width = image.naturalWidth, height = image.naturalHeight, scale = Math.min(1, 700 / Math.max(width, height)), canvas = doc.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext("2d", { willReadFrequently: true }); ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data, tools = global.ContinuumImageForgeParts.analysis; let clear = 0; for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 245) clear += 1;
      const mask = tools.inferAutomaticMask({ pixels, width: canvas.width, height: canvas.height, luminance: tools.luminanceFromPixels(pixels) }, { threshold: 24, smoothing: 0, mode: "form", keepLargest: true, invertMask: false });
      const box = tools.maskBounds(mask, canvas.width, canvas.height), sound = box.w > .05 && box.h > .05;
      return { width, height, faces: sound ? toes(mask, canvas.width, canvas.height, box) : 0, seeThrough: clear > pixels.length / 4 * .005, subject: sound ? { x: box.x, y: box.y, w: box.w, h: box.h } : { x: 0, y: 0, w: 1, h: 1 } };
    } finally { URL.revokeObjectURL(url); }
  }
  async function upload(file) {
    const query = new URLSearchParams({ name: file.name, kind: "reference picture", route: "Model", extension: (file.name.split(".").pop() || "none").toLowerCase(), mime: file.type || "image/png", view_role: "reference" });
    const reply = await fetch(`/api/sentra/continuum/projects/${encodeURIComponent(api().projectId())}/sources/upload?${query}`, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream", "X-Sentra-Continuum-CSRF": String(global.CONTINUUM_BOOT?.csrfToken || "") }, body: file });
    const body = await reply.json().catch(() => ({})); if (!reply.ok || !body.source?.artifact_hash) throw new Error(body.error?.message || body.message || `${file.name} could not be added.`);
    return body.source.artifact_hash;
  }
  function commonHeight(rows) {
    const known = rows.find(row => !["top", "bottom"].includes(row.rig.view)); if (known) return known.dimensions[1] * known.rig.subject.h;
    const solids = api().scene().filter(row => row.visible !== false && row.primitive !== "rig" && row.dimensions); if (!solids.length) return 200;
    return Math.max(10, Math.max(...solids.map(row => row.position[1] + row.dimensions[1] / 2)));
  }
  async function add(files) {
    const taken = new Set(list().map(row => row.rig.view)), read = [], rows = [], failed = [], guessed = [];
    notify(`Adding ${files.length} picture${files.length === 1 ? "" : "s"}…`);
    for (let file of files) {
      try {
        const name = file.name; if (global.ContinuumPsd?.isPsd(file)) file = await global.ContinuumPsd.flatten(file);
        const facts = await measure(file); read.push({ name, facts, faces: facts.faces, view: viewOf(name), image: await upload(file) });
      } catch (error) { failed.push(error.message); }
    }
    const swapped = namedForTheFigure(read), other = { left: "right", right: "left" };
    for (const { name, facts, image, view: said } of read) {
      let view = swapped && other[said] || said;
      if (!view || taken.has(view)) { guessed.push(name); view = Object.keys(VIEWS).find(v => !taken.has(v)) || view || "front"; }
      taken.add(view);
      rows.push({ id: api().createId(), name: `${title(view)} picture`, primitive: "rig", position: [0, 0, 0], rotation: VIEWS[view].slice(), dimensions: [100, 100, .1], color: [1, 1, 1, 1], visible: true, locked: false, operation: "add", group_id: null, created_from: "reference-picture", source_ids: [], modifiers: [], material: null, feature: null, rig: { kind: "reference", view, image, file: name, width: facts.width, height: facts.height, subject: facts.subject, opacity: .7, hideWhite: !facts.seeThrough, over: false, flip: false } });
    }
    if (rows.length) {
      const all = [...list(), ...rows], placed = new Map(lineUp(all.map(asPicture), commonHeight(list())).map(item => [item.id, item]));
      for (const row of rows) Object.assign(row, { position: placed.get(row.id).position, dimensions: placed.get(row.id).dimensions });
      api().mutateScene(scene => { scene.push(...rows); }, { selection: rows.length === 1 ? [rows[0].id] : [], message: null });
      look(rows[0].rig.view);
    }
    notify([rows.length ? `Added ${rows.map(row => row.rig.view).join(", ")}.` : "", swapped ? "The side pictures are named for the figure's own left and right, so they show in the opposite views." : "", guessed.length ? `Check the direction of ${guessed.join(", ")}; the name did not say.` : "", ...failed].filter(Boolean).join(" "), !rows.length);
    open();
  }

  // ---------- Changing ----------
  function change(id, work, message) { api().mutateScene(scene => { const row = scene.find(item => item.id === id); if (row) work(row); }, { message: message || null }); }
  function alignAll() {
    const rows = list(); if (!rows.length) return notify("Add a picture first.", true);
    const placed = new Map(lineUp(rows.map(asPicture), commonHeight(rows)).map(item => [item.id, item]));
    api().mutateScene(scene => { for (const row of scene) if (placed.has(row.id) && !row.locked) Object.assign(row, { position: placed.get(row.id).position, dimensions: placed.get(row.id).dimensions }); }, { message: "Lined up by the object in each picture: same height, centered, feet on the ground." });
  }
  function swapSides() {
    const rows = list().filter(row => ["left", "right"].includes(row.rig.view)), turned = new Map(rows.map(row => [row.id, row.rig.view === "left" ? "right" : "left"]));
    const placed = new Map(lineUp(list().map(row => ({ ...asPicture(row), view: turned.get(row.id) || row.rig.view })), commonHeight(list())).map(item => [item.id, item]));
    api().mutateScene(scene => { for (const row of scene) if (turned.has(row.id)) { row.rig.view = turned.get(row.id); row.rotation = VIEWS[row.rig.view].slice(); row.name = `${title(row.rig.view)} picture`; row.position = placed.get(row.id).position; row.dimensions = placed.get(row.id).dimensions; } }, { message: "Left and right swapped." });
  }
  function resizeAll(height) {
    const rows = list(), now = commonHeight(rows); if (!(height > 0) || !rows.length) return; const k = height / now;
    api().mutateScene(scene => { for (const row of scene) if (row.rig?.kind === "reference") { row.position = row.position.map(n => n * k); row.dimensions = [row.dimensions[0] * k, row.dimensions[1] * k, .1]; } }, { message: `The object in the pictures is now ${height} mm tall.` });
    api().viewport().fit();
  }
  function look(view) { $(`.viewControls [data-view="${view}"]`)?.click(); if (!$(`.viewControls [data-view="${view}"]`)) api().viewport().setView(view); }

  // ---------- Panel ----------
  function panel() {
    let el = $("#referencePanel"); if (el) return el;
    const style = doc.createElement("style"); style.textContent = CSS; doc.head.appendChild(style);
    el = doc.createElement("aside"); el.className = "floatingToolPanel mechanicalPanel"; el.id = "referencePanel"; el.setAttribute("aria-hidden", "true");
    el.innerHTML = `<div class="floatingToolHeader"><strong>Reference pictures</strong><button type="button" data-rp="close" aria-label="Close">×</button></div><div class="floatingToolBody"><p class="floatingToolIntro">Put pictures behind your model and build to match them. Choose several at once: Continuum reads front, back, left, right or top from the file names.</p><button class="modelFileChoice" type="button" data-rp="choose">Choose pictures (PNG, JPG or PSD)</button><input type="file" id="referenceFiles" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,.psd,.psb" multiple hidden><div class="rpAll"></div><div class="rpRows"></div></div>`;
    $("#objectPanel").insertAdjacentElement("afterend", el);
    el.querySelector("#referenceFiles").addEventListener("change", event => { const files = [...event.target.files]; event.target.value = ""; if (files.length) add(files).catch(error => notify(error.message, true)); });
    el.addEventListener("click", event => {
      const button = event.target.closest("[data-rp]"); if (!button) return; const id = button.closest("[data-rp-row]")?.dataset.rpRow, row = id && api().objectById(id);
      ({ close: () => api().closePanels(), choose: () => el.querySelector("#referenceFiles").click(), align: alignAll, swap: swapSides, look: () => { look(row.rig.view); if (!row.locked) { api().selectIds([id]); api().setToolMode("move"); } }, show: () => change(id, r => { r.visible = r.visible === false; }), lock: () => change(id, r => { r.locked = !r.locked; }, row?.locked ? "Unlocked. Drag it in its own view to move it." : "Locked, so you won't move it by accident."), remove: () => api().mutateScene(scene => scene.filter(r => r.id !== id), { selection: [], message: "Picture removed." }) })[button.dataset.rp]?.();
    });
    el.addEventListener("change", event => {
      const input = event.target, key = input.dataset.rpSet, id = input.closest("[data-rp-row]")?.dataset.rpRow; if (!key) return;
      const value = Number(input.value);
      if (key === "height") return resizeAll(value);
      if (key === "view") { change(id, r => { r.rig.view = input.value; r.rotation = VIEWS[input.value].slice(); r.name = `${title(input.value)} picture`; const all = list().map(row => row.id === id ? { ...asPicture(row), view: input.value } : asPicture(row)), spot = lineUp(all, commonHeight(list())).find(item => item.id === id); r.position = spot.position; r.dimensions = spot.dimensions; }); return look(input.value); }
      if (key === "size" && value > 0) return change(id, r => { const k = value / (r.dimensions[1] * r.rig.subject.h), box = r.rig.subject, { right, up } = axes(r.rig.view), dx = (box.x + box.w / 2 - .5) * r.dimensions[0] * (1 - k), dy = (.5 - box.y - box.h) * r.dimensions[1] * (1 - k); r.position = r.position.map((n, i) => n + right[i] * dx + up[i] * dy); /* the feet stay where they are */ r.dimensions = [r.dimensions[0] * k, r.dimensions[1] * k, .1]; });
      if (key === "across" || key === "updown") return change(id, r => { const a = axes(r.rig.view)[key === "across" ? "right" : "up"], now = a.reduce((sum, n, k) => sum + n * r.position[k], 0); r.position = r.position.map((n, k) => n + a[k] * (value - now)); });
      if (["hideWhite", "over", "flip"].includes(key)) return change(id, r => { r.rig[key] = input.checked; });
      if (key === "opacity") change(id, r => { r.rig.opacity = value / 100; });
    });
    return el;
  }
  let drawn = "";
  function draw() {
    const el = $("#referencePanel"); if (!el?.classList.contains("open") || el.contains(doc.activeElement) && doc.activeElement.type === "range") return;
    const rows = list(), mark = JSON.stringify(rows); if (mark === drawn) return; drawn = mark; const mm = n => Math.round(n * 10) / 10;
    el.querySelector(".rpAll").innerHTML = rows.length ? `<div class="rpTop"><button type="button" class="modelFileChoice rpAlign" data-rp="align" title="Same height, centered, feet on the ground">Line them up</button><label>Object height (mm)<input type="number" min="1" step="1" data-rp-set="height" value="${mm(commonHeight(rows))}"></label>${rows.some(row => ["left", "right"].includes(row.rig.view)) ? `<button type="button" class="modelFileChoice" data-rp="swap" title="In Right view the front should be on the left">Swap left and right</button>` : ""}</div>` : "";
    el.querySelector(".rpRows").innerHTML = rows.map(row => { const r = row.rig, a = axes(r.view), along = v => mm(v.reduce((sum, n, k) => sum + n * row.position[k], 0)); return `<div class="rpRow" data-rp-row="${esc(row.id)}"><div class="rpHead"><select data-rp-set="view" aria-label="Direction">${Object.keys(VIEWS).map(v => `<option value="${v}" ${v === r.view ? "selected" : ""}>${title(v)}</option>`).join("")}</select><span title="${esc(r.file)}">${esc(r.file)}</span><button class="rpIcon" type="button" data-rp="look" title="Look at it straight on and move it" aria-label="Look at it">${icon("focus-2")}</button><button class="rpIcon" type="button" data-rp="show" title="${row.visible === false ? "Show" : "Hide"}" aria-label="Show or hide">${icon(row.visible === false ? "eye-off" : "eye")}</button><button class="rpIcon ${row.locked ? "on" : ""}" type="button" data-rp="lock" title="${row.locked ? "Unlock" : "Lock in place"}" aria-label="Lock">${icon(row.locked ? "lock" : "lock-open")}</button><button class="rpIcon" type="button" data-rp="remove" title="Remove" aria-label="Remove">${icon("trash")}</button></div>
<div class="rpGrid"><label>Size (mm)<input type="number" min="1" step="1" data-rp-set="size" value="${mm(row.dimensions[1] * r.subject.h)}" ${row.locked ? "disabled" : ""}></label><label>Left / right<input type="number" step="0.5" data-rp-set="across" value="${along(a.right)}" ${row.locked ? "disabled" : ""}></label><label>Up / down<input type="number" step="0.5" data-rp-set="updown" value="${along(a.up)}" ${row.locked ? "disabled" : ""}></label></div>
<label class="rpLine">Strength<input type="range" min="10" max="100" data-rp-set="opacity" value="${Math.round((r.opacity ?? .7) * 100)}"></label><div class="rpChecks"><label><input type="checkbox" data-rp-set="over" ${r.over ? "checked" : ""}>In front of parts</label><label><input type="checkbox" data-rp-set="hideWhite" ${r.hideWhite ? "checked" : ""}>Hide white paper</label><label><input type="checkbox" data-rp-set="flip" ${r.flip ? "checked" : ""}>Mirror</label></div></div>`; }).join("");
  }
  function open() { const el = panel(); api().closePanels("referencePanel"); el.classList.add("open"); el.setAttribute("aria-hidden", "false"); drawn = ""; draw(); }

  function boot() {
    const button = doc.createElement("button"); button.type = "button"; button.hidden = true; button.id = "openReferencePictures"; button.addEventListener("click", open); doc.body.appendChild(button);
    global.setInterval(draw, 400);
  }
  global.ContinuumReferencePictures = Object.assign({}, PURE, { open, add, alignAll });
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot, { once: true }); else boot();
})(typeof window !== "undefined" ? window : globalThis);
