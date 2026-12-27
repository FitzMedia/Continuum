"use strict";
/*
 * Everyday tools: the things people expect in any creative program.
 *
 *   - Find a tool (Ctrl+K): search every working command in plain words.
 *   - Save, cut, copy, paste, hide, lock, nudge with the arrow keys.
 *   - Right-click menu on the model and the parts list.
 *   - Recovery copy of unsaved work, offered again after a crash or a close.
 *   - Check for printing, quick tour, sketch files and drawing print.
 *
 * Commands are run by [data-everyday="name"] triggers, so menus, shortcuts and
 * tests all use the same path.
 */
(function (global) {
  // ---------- Pure helpers (tested in Node) ----------
  // Everyday words people type, and the words our menus use for them.
  const SYNONYMS = {
    union: "combine", merge: "combine join", join: "combine join", boolean: "combine cut overlap", add: "combine shape", subtract: "cut", difference: "cut", intersect: "overlap",
    fillet: "round edges", radius: "round edges", bevel: "chamfer round", smooth: "smooth round", hollow: "hollow shell", shell: "hollow", thickness: "hollow wall",
    drill: "hole", screw: "hole", bolt: "hole", countersink: "hole", array: "repeat", pattern: "repeat", clone: "duplicate copy", scale: "resize", size: "resize",
    stl: "stl printing", print: "print printing 3mf", printer: "printing 3mf", slicer: "printing 3mf", "3mf": "printing 3mf", cube: "shape", box: "shape", cylinder: "shape", sphere: "shape", primitive: "shape", pen: "custom shape pen", freehand: "custom shape pen", custom: "custom shape", outline: "custom shape",
    extrude: "sketch finish 3d extrude", text: "text", letters: "text", logo: "text pictures", import: "import open", load: "open import", open: "open", photo: "pictures image photo", picture: "pictures image picture",
    flip: "flip mirror", mirror: "flip mirror", align: "line up", distribute: "space out", center: "center", floor: "ground", ground: "ground", bed: "ground printing", zoom: "fit", frame: "fit",
    hotkeys: "keyboard shortcuts", shortcut: "keyboard shortcuts", keys: "keyboard shortcuts", settings: "preferences", options: "preferences", help: "tour every tool", tutorial: "tour", guide: "tour",
    measure: "measure size", distance: "measure", ruler: "measure", colour: "color material", paint: "brush color", render: "render", animate: "animation timeline key", bones: "joints skeleton", rig: "skeleton joints",
    scan: "scan", scanner: "scan import", transparent: "see through", xray: "see through", hide: "hide", show: "show", weld: "weld join", simplify: "simplify", decimate: "simplify", repair: "fill holes fix", fix: "fix fill"
  };
  const words = text => String(text || "").toLowerCase().replace(/[^a-z0-9+/ ]+/g, " ").split(/\s+/).filter(Boolean);
  const FILLER = new Set("a an the my it this that to in of for with how do i can make want please me into on".split(" "));
  // How well a command answers what was typed. 0 means it does not match.
  function scoreCommand(query, path, detail = "") {
    const typed = words(query), useful = typed.filter(word => !FILLER.has(word)), asked = useful.length ? useful : typed; if (!asked.length) return 1;
    const label = path.split(" › ").pop(), labelWords = words(label), all = words(`${path} ${detail}`);
    let score = 0;
    for (const word of asked) {
      let best = 0;
      if (labelWords.includes(word)) best = 10;
      else if (labelWords.some(w => w.startsWith(word))) best = 8;
      else if (all.some(w => w.startsWith(word))) best = 4;
      const near = words(SYNONYMS[word] || Object.entries(SYNONYMS).filter(([key]) => word.length > 3 && key.startsWith(word)).map(([, value]) => value).join(" "));
      if (best < 10 && near.some(w => labelWords.includes(w))) best = Math.max(best, 9) + near.filter(w => labelWords.includes(w)).length * .5 - near.findIndex(w => labelWords.includes(w)) * .1;
      if (!best) return 0;
      score += best;
    }
    if (label.toLowerCase().startsWith(String(query).trim().toLowerCase())) score += 4;
    return score - labelWords.length * .15;
  }
  function searchCommands(entries, query, front, limit = 14) {
    const seen = new Set();
    return entries.map(entry => ({ entry, score: scoreCommand(query, entry.path, entry.item.detail) + (entry.profile === front ? 5 : 0) - (/^(Rigging|Animation|FX|Rendering) › /.test(entry.path) ? 5 : 0) }))
      .filter(row => scoreCommand(query, row.entry.path, row.entry.item.detail) > 0)
      .sort((a, b) => b.score - a.score)
      .filter(row => { const key = JSON.stringify(row.entry.item.action); if (seen.has(key)) return false; seen.add(key); return true; })
      .slice(0, limit).map(row => row.entry);
  }
  // Copies for pasting: new ids, shared groups kept together, moved by offset.
  function pasteCopies(rows, makeId, offset = [10, 0, 10]) {
    const ids = new Map(rows.map(row => [row.id, makeId()])), groups = new Map();
    return rows.map(row => {
      const text = JSON.stringify(row, (key, value) => typeof value === "string" && ids.has(value) ? ids.get(value) : value);
      const copy = JSON.parse(text);
      copy.position = (row.position || [0, 0, 0]).map((n, i) => Number(n) + offset[i]);
      copy.locked = false; copy.visible = true; copy.source_ids = [];
      if (row.group_id) { if (!groups.has(row.group_id)) groups.set(row.group_id, "group-" + makeId()); copy.group_id = groups.get(row.group_id); }
      return copy;
    });
  }
  function triangleBounds(triangles) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    let volume = 0, downArea = 0, touching = 0;
    for (const t of triangles) for (const p of t) for (let k = 0; k < 3; k += 1) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
    for (const [a, b, c] of triangles) {
      const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      const length = Math.hypot(...n); if (!length) continue;
      const area = length / 2, flat = Math.max(a[1], b[1], c[1]) - min[1] < .05;
      if (flat && n[1] / length < -.9) touching += area;
      else if (n[1] / length < -.7072) downArea += area;
    }
    return { min, max, size: max.map((n, i) => n - min[i]), volume: Math.abs(volume), overhang: downArea, contact: touching };
  }
  // Plain findings about a sealed mesh, for the owner to read before slicing.
  function printFindings(info, bed) {
    const out = [], size = info.size, fits = (size[0] <= bed[0] && size[2] <= bed[1] || size[2] <= bed[0] && size[0] <= bed[1]) && size[1] <= bed[2];
    out.push(info.sealed ? { ok: true, text: "The model is sealed, so a slicer can fill it." } : { ok: false, text: `The surface has ${info.openEdges} open edge${info.openEdges === 1 ? "" : "s"}. Try Mesh › Fill holes, or combine overlapping parts.` });
    out.push(fits ? { ok: true, text: `It fits a ${bed[0]} × ${bed[1]} × ${bed[2]} mm printer.` } : { ok: false, text: `It is too big for a ${bed[0]} × ${bed[1]} × ${bed[2]} mm printer. Resize it, turn it, or split it.` });
    out.push(info.contact >= 20 ? { ok: true, text: `${Math.round(info.contact)} mm² sits flat on the bed.` } : { ok: false, text: "Very little of it sits flat on the bed. Turn it so a flat side is down, or plan on a brim." });
    out.push(info.overhang < 5 ? { ok: true, text: "No steep overhangs, so it should print without supports." } : { ok: false, text: `About ${Math.round(info.overhang)} mm² hangs over open air at a steep angle. Turn on supports in your slicer, or turn the part.` });
    if (Math.min(...size) < 1) out.push({ ok: false, text: `It is only ${Math.min(...size).toFixed(2)} mm thick in one direction, which may be too thin to print well.` });
    return out;
  }

  const PURE = { SYNONYMS, scoreCommand, searchCommands, pasteCopies, triangleBounds, printFindings };
  if (typeof module !== "undefined" && module.exports) module.exports = PURE;
  if (!global.document) return;

  // ---------- Page ----------
  const doc = global.document, $ = selector => doc.querySelector(selector);
  const api = () => global.ContinuumCreatorAPI, menus = () => global.ContinuumProfessionalStudioMenus;
  const notify = (message, error) => api()?.notify?.(message, error);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const icon = name => global.ContinuumIcons?.svg?.(name) || "";
  const local = {
    get(key, fallback) { try { return JSON.parse(global.localStorage.getItem(key)) ?? fallback; } catch (_) { return fallback; } },
    set(key, value) { try { global.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; } }
  };
  const studioInFront = () => (menus()?.frontProfile?.() || "main-3d") !== "main-3d";
  const homeOpen = () => doc.body.classList.contains("shell-home");
  const typing = () => { const el = doc.activeElement; return Boolean(el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) && !["checkbox", "radio", "button", "range"].includes(el.type) || el.isContentEditable)); };
  const dialogOpen = () => Boolean($(".stOverlay,.etOverlay"));

  const CSS = `
.etOverlay{position:fixed;inset:0;z-index:4200;background:rgb(var(--bg0-rgb) / .62);display:flex;justify-content:center;align-items:flex-start;padding:12vh 16px 16px}
.etBox{width:min(620px,100%);max-height:72vh;display:flex;flex-direction:column;background:rgb(var(--bg2-rgb));border:1px solid rgb(var(--line2-rgb));border-radius:12px;box-shadow:var(--shadow);color:var(--text);overflow:hidden}
.etSearch{display:flex;align-items:center;gap:10px;padding:0 16px;border-bottom:1px solid rgb(var(--line-rgb));color:var(--muted)}
body .etSearch input,body .etSearch input:focus-visible{flex:1;height:52px;border:0!important;background:none!important;outline:none!important;box-shadow:none!important;color:var(--text);font-size:16px}
.etResults{overflow:auto;padding:6px}
.etResults .etEmpty{padding:18px 12px;color:var(--muted);line-height:1.5}
body .etRow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center;width:100%;padding:8px 12px;border:0;border-radius:7px;background:none;color:var(--text);text-align:left;cursor:pointer}
.etRow span{display:block;color:var(--muted);font-weight:400;font-size:12px;margin-top:2px}
.etRow.active{background:rgb(var(--accent-rgb) / .2)}
.etRow kbd,.etMenu kbd{font:500 12px/1 var(--font);color:var(--muted)}
.etMenu{position:fixed;z-index:4100;min-width:212px;max-height:calc(100vh - 16px);overflow:auto;padding:5px;background:rgb(var(--bg2-rgb));border:1px solid rgb(var(--line2-rgb));border-radius:10px;box-shadow:var(--shadow)}
body .etMenu button{display:flex;justify-content:space-between;gap:20px;width:100%;padding:6px 10px;border:0;border-radius:6px;background:none;color:var(--text);font-size:12.5px;text-align:left;cursor:pointer}
body .etMenu button:hover:not(:disabled),body .etMenu button:focus-visible{background:rgb(var(--accent-rgb) / .2)}
.etMenu hr{border:0;border-top:1px solid rgb(var(--line-rgb));margin:5px 4px}
.etBanner{position:fixed;left:50%;bottom:92px;transform:translateX(-50%);z-index:1200;display:flex;align-items:center;gap:12px;max-width:calc(100vw - 32px);padding:10px 12px 10px 16px;background:rgb(var(--bg3-rgb));border:1px solid rgb(var(--accent-rgb) / .6);border-radius:10px;box-shadow:var(--shadow);color:var(--text)}
.etBanner p{margin:0;line-height:1.4}
body :is(.etBanner,.etActions) button{padding:8px 13px;border:0;border-radius:7px;background:rgb(var(--bg1-rgb));color:var(--text);cursor:pointer;white-space:nowrap}
body :is(.etBanner,.etActions) button.main{background:rgb(var(--accent-rgb));color:var(--on-accent)}
.etPage{padding:22px 24px;overflow:auto}
.etPage h2{margin:0 0 8px;font-size:19px}.etPage p{margin:0 0 14px;color:var(--soft);line-height:1.55}
.etPage ul{list-style:none;margin:0 0 16px;padding:0;display:grid;gap:9px}.etPage li{display:grid;grid-template-columns:20px 1fr;gap:9px;line-height:1.45}
.etPage li:before{content:"";width:8px;height:8px;margin:6px;border-radius:50%;background:rgb(var(--studio-scan))}.etPage li.warn:before{background:rgb(var(--warn-rgb))}
.etPage dl{display:grid;grid-template-columns:max-content 1fr;gap:9px 18px;margin:0 0 18px;line-height:1.45}.etPage dt{color:var(--text);font-weight:600}.etPage dd{margin:0;color:var(--soft)}
.etFacts{display:flex;flex-wrap:wrap;gap:8px 26px;margin:0 0 16px;color:var(--soft)}.etFacts b{display:block;color:var(--text);font-size:15px}
.etBed{display:flex;align-items:center;gap:7px;margin:0 0 16px;color:var(--soft)}.etBed input{width:68px;padding:6px 8px}
.etActions{display:flex;justify-content:flex-end;gap:8px}.etActions .grow{margin-right:auto}
.shellFind{display:inline-flex!important;align-items:center;gap:8px;height:32px;padding:0 11px;border:0;border-radius:8px;background:rgb(var(--bg2-rgb));color:var(--soft);cursor:pointer;white-space:nowrap}
.shellFind:hover{background:rgb(var(--bg3-rgb));color:var(--text)}.shellFind kbd{font:500 12px/1 var(--font);color:var(--muted)}
@media(max-width:1240px){.shellFind span,.shellFind kbd{display:none}}
@media(max-width:620px){.topbar>.topStatus>.shellFind{display:none!important}}
.objectRow .objectTools{display:flex;gap:1px;align-items:center}
body .objectRow .objectTools button{width:26px;height:26px;display:grid;place-items:center;padding:0;border:0;border-radius:6px;background:none;color:var(--muted);cursor:pointer}
body .objectRow .objectTools button:hover{background:rgb(var(--bg3-rgb));color:var(--text)}
body .objectRow .objectTools button.on{color:rgb(var(--accent-rgb))}
.objectRow.isHidden .objectName{opacity:.5}
.objectRow input.objectRename{width:100%;min-width:0;height:28px;padding:3px 7px}
`;

  // ---------- Overlay ----------
  let returnFocus = null;
  function closeOverlay() { const el = $("#everydayOverlay"); if (!el) return false; el.remove(); returnFocus?.focus?.(); returnFocus = null; return true; }
  function overlay(label, html) {
    closeOverlay(); closeMenu();
    returnFocus = doc.activeElement;
    const el = doc.createElement("div"); el.className = "etOverlay"; el.id = "everydayOverlay";
    el.innerHTML = `<div class="etBox" role="dialog" aria-modal="true" aria-label="${esc(label)}">${html}</div>`;
    el.addEventListener("pointerdown", event => { if (event.target === el) closeOverlay(); });
    el.addEventListener("click", event => { if (event.target.closest("[data-et-close]")) closeOverlay(); });
    el.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Escape") { event.preventDefault(); closeOverlay(); }
      if (event.key === "Tab") {
        const stops = [...el.querySelectorAll("button,input,select")].filter(node => !node.disabled), first = stops[0], last = stops[stops.length - 1];
        if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
    doc.body.appendChild(el);
    return el;
  }

  // ---------- Find a tool ----------
  const RECENT = "continuum.recentTools.v1";
  const STUDIO_TAB = { "main-3d": "model", drawing: "draw", sketch: "sketch", blueprint: "blueprint", scan: "scan", "image-forge": "forge" };
  function find() {
    const system = menus(); if (!system?.commands) return;
    const front = system.frontProfile(), entries = system.commands();
    const el = overlay("Find a tool", `<div class="etSearch">${icon("search")}<input type="text" autocomplete="off" spellcheck="false" aria-label="What do you want to do?" placeholder="What do you want to do? Try: round edges, screw hole, export"></div><div class="etResults" role="listbox"></div>`);
    const input = el.querySelector("input"), results = el.querySelector(".etResults");
    let rows = [], active = 0;
    const draw = () => {
      const query = input.value.trim();
      if (query) rows = system && searchCommands(entries, query, front);
      else {
        const recent = local.get(RECENT, []), starters = ["File › For 3D printing (3MF)", "Add › Shape…", "Modeling › Solid › Hole…", "Modeling › Solid › Round edges…", "File › Import model or 3D scan…", "Help › Quick tour"];
        rows = [...recent, ...starters.map(path => "main-3d|" + path)].filter((key, i, all) => all.indexOf(key) === i).map(key => entries.find(entry => `${entry.profile}|${entry.path}` === key)).filter(Boolean).slice(0, 8);
      }
      active = 0;
      results.innerHTML = rows.length ? rows.map((entry, i) => {
        const parts = entry.path.split(" › "), label = parts.pop();
        return `<button class="etRow ${i ? "" : "active"}" type="button" role="option" aria-selected="${!i}" data-row="${i}" tabindex="-1"><div>${esc(label.replace(/…$/, ""))}<span>${esc([entry.profileLabel, ...parts].join(" › "))}</span></div><kbd>${esc(entry.item.shortcut || "")}</kbd></button>`;
      }).join("") : `<div class="etEmpty">Nothing matches “${esc(query)}”. Try a simpler word, such as cut, hole, mirror or export.</div>`;
    };
    const mark = next => { active = (next + rows.length) % rows.length; results.querySelectorAll(".etRow").forEach((row, i) => { row.classList.toggle("active", i === active); row.setAttribute("aria-selected", String(i === active)); if (i === active) row.scrollIntoView({ block: "nearest" }); }); };
    const pick = entry => {
      if (!entry) return;
      const key = `${entry.profile}|${entry.path}`;
      local.set(RECENT, [key, ...local.get(RECENT, []).filter(row => row !== key)].slice(0, 5));
      returnFocus = null; closeOverlay();
      const file = entry.path.startsWith("File ›") || entry.path.startsWith("Help ›");
      if (homeOpen() && entry.profile === "main-3d" && file) return system.activate(entry);
      // Go to the studio the tool lives in, then run it. A sketch needs a surface
      // first, so its tools wait until one has been picked.
      if (system.frontProfile() !== entry.profile || homeOpen()) {
        $(`[data-studio-tab="${STUDIO_TAB[entry.profile]}"]`)?.click();
        if (entry.profile === "sketch" && system.frontProfile() !== "sketch") return notify(`Pick a flat surface to sketch on. Then ${entry.path.split(" › ").pop()} is in the ${entry.path.split(" › ")[0]} menu.`);
      }
      system.activate(entry);
    };
    input.addEventListener("input", draw);
    input.addEventListener("keydown", event => {
      if (event.key === "ArrowDown" && rows.length) { event.preventDefault(); mark(active + 1); }
      else if (event.key === "ArrowUp" && rows.length) { event.preventDefault(); mark(active - 1); }
      else if (event.key === "Enter") { event.preventDefault(); pick(rows[active]); }
    });
    results.addEventListener("click", event => { const row = event.target.closest("[data-row]"); if (row) pick(rows[Number(row.dataset.row)]); });
    results.addEventListener("pointermove", event => { const row = event.target.closest("[data-row]"); if (row && Number(row.dataset.row) !== active) mark(Number(row.dataset.row)); });
    draw(); input.focus();
  }

  // ---------- Selection actions ----------
  function selection(what = "a part") {
    const rows = api().selectedObjects();
    if (!rows.length) throw new Error(`Select ${what} first.`);
    return rows;
  }
  const count = (rows, word = "part") => `${rows.length} ${word}${rows.length === 1 ? "" : "s"}`;
  const CLIP = "continuum.clipboard.v1";
  let clipboard = null, pastes = 0;
  function copy(quiet) {
    const rows = selection("a part to copy").filter(row => row.rig?.kind !== "scene-settings");
    clipboard = JSON.parse(JSON.stringify(rows)); pastes = 0;
    local.set(CLIP, clipboard); // lets another project paste it; very large meshes stay in this window
    if (!quiet) notify(`Copied ${count(rows)}.`);
    return rows;
  }
  function cut() {
    const rows = copy(true); if (rows.some(row => row.locked)) throw new Error("Unlock the part before cutting it.");
    const ids = new Set(rows.map(row => row.id));
    api().mutateScene(scene => scene.filter(row => !ids.has(row.id)), { selection: [], message: `Cut ${count(rows)}. Paste puts ${rows.length === 1 ? "it" : "them"} back.` });
    pastes = -1;
  }
  function paste() {
    const rows = clipboard || local.get(CLIP, null);
    if (!rows?.length) throw new Error("Nothing to paste yet. Copy a part first.");
    pastes += 1;
    const copies = pasteCopies(rows, api().createId, [10 * pastes, 0, 10 * pastes]);
    api().mutateScene(scene => { scene.push(...copies); }, { selection: copies.map(row => row.id), message: `Pasted ${count(copies)}.` });
  }
  function patch(ids, change, message, options = {}) {
    const wanted = new Set(ids);
    api().mutateScene(scene => { for (const row of scene) if (wanted.has(row.id)) change(row); }, { selection: options.selection || ids, message, recordHistory: options.recordHistory });
  }
  const hide = () => { const rows = selection("a part to hide"); patch(rows.map(row => row.id), row => { row.visible = false; }, `Hid ${count(rows)}. Shift+H shows everything again.`, { selection: [] }); };
  function showAll() {
    const scene = api().scene();
    // Parts used up by a cut or a join are kept hidden on purpose.
    const used = new Set(scene.flatMap(row => row.source_ids || []));
    const hidden = scene.filter(row => row.visible === false && !used.has(row.id));
    if (!hidden.length) return notify("Nothing is hidden.");
    patch(hidden.map(row => row.id), row => { row.visible = true; }, `Showing ${count(hidden)} again.`);
  }
  function lock() { const rows = selection("a part to lock"), on = rows.some(row => !row.locked); patch(rows.map(row => row.id), row => { row.locked = on; }, on ? `Locked ${count(rows)}.` : `Unlocked ${count(rows)}.`); }
  let lastNudge = 0;
  function nudge(axis, amount) {
    const rows = api().selectedObjects().filter(row => !row.locked); if (!rows.length) return false;
    const now = Date.now(), fresh = now - lastNudge > 700; lastNudge = now; // a run of presses undoes in one step
    patch(rows.map(row => row.id), row => { row.position[axis] = Math.round((row.position[axis] + amount) * 1000) / 1000; }, null, { recordHistory: fresh });
    return true;
  }
  function frame() {
    const rows = api().selectedObjects(), view = api().viewport(); if (!view?.camera) return;
    if (!rows.length) return view.fit();
    const min = [Infinity, Infinity, Infinity], max = min.map(() => -Infinity);
    for (const row of rows) { const r = Math.hypot(...(row.dimensions || [10, 10, 10])) / 2; row.position.forEach((n, k) => { min[k] = Math.min(min[k], n - r); max[k] = Math.max(max[k], n + r); }); }
    view.camera.target = min.map((n, k) => (n + max[k]) / 2);
    view.camera.distance = Math.max(5, Math.hypot(...max.map((n, k) => n - min[k])) / 2 / Math.tan((view.camera.fov || Math.PI / 4) / 2) * 1.25);
    view.requestRender();
  }

  // ---------- Right-click menu ----------
  function closeMenu() { const el = $("#everydayMenu"); if (!el) return false; el.remove(); return true; }
  const trigger = selector => () => $(selector)?.click();
  function openMenu(x, y) {
    closeMenu();
    const rows = api().selectedObjects(), one = rows.length === 1, many = rows.length > 1;
    const items = rows.length ? [
      ["Move", "W", () => api().setToolMode("move")], ["Rotate", "E", () => api().setToolMode("rotate")], ["Resize", "R", () => api().setToolMode("scale")], null,
      ["Cut", "Ctrl+X", () => run("cut")], ["Copy", "Ctrl+C", () => run("copy")], ["Paste", "Ctrl+V", () => run("paste")], ["Duplicate", "Ctrl+D", () => api().duplicateSelected()], ["Delete", "Del", () => api().deleteSelected()], null,
      ...(many ? [["Combine", "", trigger("#solidUnion")], ["Cut first with the rest", "", trigger("#solidSubtract")], ["Group", "Ctrl+G", () => api().groupSelected()]] : []),
      ...(one ? [["Hole…", "", trigger("#toolHole")], ["Round edges…", "", () => global.ContinuumSceneTools?.run("round-edges")], ["Rename…", "", () => rename(rows[0].id)]] : []),
      ["Drop to ground", "", () => api().dropSelectedToFloor()], ["Zoom to it", "F", frame], null,
      ["Hide", "H", hide], [rows.every(row => row.locked) ? "Unlock" : "Lock", "", lock]
    ] : [
      ["Add a shape…", "", trigger("#toolAdd")], ["Draw my own shape…", "", pen], ["Paste", "Ctrl+V", () => run("paste")], null,
      ["Select all", "", trigger("#objectSelectAll")], ["Show everything", "Shift+H", showAll], ["Fit everything", "Home", () => api().viewport().fit()], null,
      ["Find a tool…", "Ctrl+K", find]
    ];
    const el = doc.createElement("div"); el.className = "etMenu"; el.id = "everydayMenu"; el.setAttribute("role", "menu");
    for (const item of items) {
      if (!item) { el.appendChild(doc.createElement("hr")); continue; }
      const button = doc.createElement("button"); button.type = "button"; button.setAttribute("role", "menuitem");
      button.innerHTML = `${esc(item[0])}<kbd>${item[1]}</kbd>`;
      button.addEventListener("click", () => { closeMenu(); guard(item[2]); });
      el.appendChild(button);
    }
    el.addEventListener("keydown", event => {
      const buttons = [...el.querySelectorAll("button")], at = buttons.indexOf(doc.activeElement);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); event.stopPropagation(); buttons[(at + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length].focus(); }
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeMenu(); }
    });
    doc.body.appendChild(el);
    const zoom = Number(doc.documentElement.style.zoom) || 1, box = el.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(x, global.innerWidth - box.width - 8)) / zoom + "px";
    el.style.top = Math.max(8, Math.min(y, global.innerHeight - box.height - 8)) / zoom + "px";
    el.querySelector("button").focus({ preventScroll: true });
  }
  function watchCanvas() {
    const view = api()?.viewport(), canvas = view?.canvas, area = $('#viewportWrap'); if (!canvas || !area) return false;
    // Handle labels float over the canvas, so listen on the whole view and skip real controls.
    const onView = event => !event.target.closest('button,input,select,.floatingToolPanel,.etMenu');
    area.addEventListener('contextmenu', event => { if (onView(event)) event.preventDefault(); });
    let press = null;
    // Dragging with the right button still pans; a plain right-click opens the menu.
    area.addEventListener("pointerdown", event => { press = event.button === 2 && onView(event) ? { x: event.clientX, y: event.clientY, moved: false } : null; }, true);
    area.addEventListener("pointermove", event => { if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) press.moved = true; }, true);
    area.addEventListener("pointerup", event => {
      if (event.button !== 2 || !press || press.moved) { press = null; return; }
      press = null;
      if (view.getSceneMode?.() === "image-interpretation") return;
      const rect = canvas.getBoundingClientRect(), hit = view.pick(event.clientX - rect.left, event.clientY - rect.top)?.creatorObject;
      if (hit && !api().selectedIds().includes(hit.id)) api().selectIds([hit.id]);
      if (!hit) api().selectIds([]);
      setTimeout(() => openMenu(event.clientX, event.clientY), 0);
    });
    return true;
  }

  // ---------- Parts list ----------
  function rename(id) {
    if (!$("#objectPanel")?.classList.contains("open")) $("#toolObjects")?.click();
    const name = $(`[data-object-row="${CSS_escape(id)}"] .objectName`), row = api().objectById(id); if (!name || !row) return;
    const input = doc.createElement("input"); input.className = "objectRename"; input.value = row.name; input.setAttribute("aria-label", "New name");
    name.replaceWith(input); input.focus(); input.select();
    let done = false;
    const finish = save => { if (done) return; done = true; const value = input.value.trim(); if (save && value && value !== row.name) patch([id], item => { item.name = value; }, `Renamed to ${value}.`); else api().renderAll(); };
    input.addEventListener("keydown", event => { event.stopPropagation(); if (event.key === "Enter") finish(true); if (event.key === "Escape") finish(false); });
    input.addEventListener("blur", () => finish(true));
  }
  const CSS_escape = value => global.CSS?.escape ? global.CSS.escape(value) : String(value).replace(/["\\]/g, "\\$&");
  function watchPartsList() {
    const list = $("#objectList"); if (!list) return;
    // Selecting redraws the list, so count clicks instead of waiting for "dblclick".
    list.addEventListener("click", event => { const row = event.target.closest("[data-object-row]"); if (event.detail === 2 && row && event.target.closest(".objectName")) setTimeout(() => rename(row.dataset.objectRow), 0); });
    list.addEventListener("contextmenu", event => { const row = event.target.closest("[data-object-row]"); if (!row) return; event.preventDefault(); if (!api().selectedIds().includes(row.dataset.objectRow)) api().selectIds([row.dataset.objectRow]); openMenu(event.clientX, event.clientY); });
    list.addEventListener("click", event => {
      const button = event.target.closest("[data-object-rename],[data-object-delete]"); if (!button) return;
      if (button.dataset.objectRename) return rename(button.dataset.objectRename);
      api().selectIds([button.dataset.objectDelete]); api().deleteSelected();
    });
  }

  // ---------- Recovery copy ----------
  // Unsaved work is copied to the browser's own database every few seconds.
  // Each window keeps its own copy, so two windows never overwrite each other.
  const SESSION = Date.now().toString(36) + Math.random().toString(36).slice(2, 7), DAY = 864e5;
  let database = null, wrote = "", hadUnsaved = false;
  function openDatabase() {
    if (database) return database;
    database = new Promise((resolve, reject) => {
      const request = global.indexedDB.open("continuum-recovery", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("drafts", { keyPath: "key" });
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    return database;
  }
  async function drafts(mode, work) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => { const tx = db.transaction("drafts", mode), request = work(tx.objectStore("drafts")); tx.oncomplete = () => resolve(request?.result); tx.onerror = () => reject(tx.error); });
  }
  async function keepDraft() {
    const app = api(); if (!app?.hasUnsaved) return;
    const key = `${app.projectId()}|${SESSION}`;
    if (!app.hasUnsaved()) { if (hadUnsaved) { hadUnsaved = false; wrote = ""; await drafts("readwrite", store => store.delete(key)); } return; }
    hadUnsaved = true;
    const draft = app.draft(), text = JSON.stringify(draft);
    if (text === wrote) return;
    await drafts("readwrite", store => store.put({ key, project: app.projectId(), at: Date.now(), text }));
    wrote = text;
  }
  async function offerDraft() {
    const app = api(), all = (await drafts("readonly", store => store.getAll())) || [];
    for (const row of all) if (Date.now() - row.at > 30 * DAY) drafts("readwrite", store => store.delete(row.key));
    const mine = all.filter(row => row.project === app.projectId() && !row.key.endsWith("|" + SESSION) && Date.now() - row.at <= 30 * DAY).sort((a, b) => b.at - a.at)[0];
    if (!mine) return;
    const draft = JSON.parse(mine.text), when = new Date(mine.at), today = when.toDateString() === new Date().toDateString();
    const newer = draft.revision && app.draft().revision && draft.revision !== app.draft().revision;
    const el = doc.createElement("div"); el.className = "etBanner"; el.id = "recoveryBanner"; el.setAttribute("role", "alertdialog"); el.setAttribute("aria-label", "Unsaved work found");
    el.innerHTML = `<p>You have unsaved work from ${esc(today ? when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : when.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}.${newer ? " The project was saved again after that." : ""}</p><button class="main" type="button" data-restore>Bring it back</button><button type="button" data-discard>Discard it</button>`;
    const finish = () => { el.remove(); return drafts("readwrite", store => store.delete(mine.key)); };
    el.querySelector("[data-restore]").addEventListener("click", async () => { app.restoreDraft(draft); wrote = ""; await keepDraft(); await finish(); if (homeOpen()) $('[data-studio-tab="model"]')?.click(); notify("Your unsaved work is back. Save when you are happy with it."); });
    el.querySelector("[data-discard]").addEventListener("click", finish);
    doc.body.appendChild(el);
  }

  // ---------- Check for printing ----------
  function printCheck() {
    const kernel = global.ContinuumCSG, scene = api().scene().filter(row => row.visible !== false);
    if (!kernel.solidObjects(scene).length) throw new Error("Add something to the design first.");
    const sealed = kernel.watertightTriangles(kernel.sceneGeometry(scene)), info = triangleBounds(sealed.triangles);
    info.sealed = sealed.integrity.watertight; info.openEdges = sealed.integrity.open_edges || 0;
    const bed = local.get("continuum.printBed.v1", [220, 220, 250]), mm = n => (Math.round(n * 10) / 10).toString();
    const el = overlay("Check for printing", `<div class="etPage"><h2>Check for printing</h2><div class="etFacts"><div><b>${mm(info.size[0])} × ${mm(info.size[2])} × ${mm(info.size[1])} mm</b>width, depth, height</div><div><b>${(info.volume / 1000).toFixed(1)} cm³</b>solid volume</div><div><b>about ${Math.max(1, Math.round(info.volume / 1000 * 1.24))} g</b>in PLA if solid; less with infill</div></div><label class="etBed">Your printer's size in mm ${bed.map((n, i) => `<input type="number" min="10" value="${n}" data-bed="${i}" aria-label="${["Width", "Depth", "Height"][i]}">`).join("×")}</label><ul></ul><div class="etActions"><button type="button" class="grow" data-et-close>Close</button><button type="button" data-ground>Drop to ground</button><button type="button" class="main" data-export>Export for printing (3MF)</button></div></div>`);
    const list = el.querySelector("ul"), draw = () => { list.innerHTML = printFindings(info, bed).map(row => `<li class="${row.ok ? "" : "warn"}">${esc(row.text)}</li>`).join(""); };
    el.querySelectorAll("[data-bed]").forEach(input => input.addEventListener("input", () => { const n = Number(input.value); if (n >= 10) { bed[Number(input.dataset.bed)] = n; local.set("continuum.printBed.v1", bed); draw(); } }));
    el.querySelector("[data-export]").addEventListener("click", () => { closeOverlay(); $("#modelExport3mf")?.click(); });
    // Lower (or raise) the whole design together so parts keep their places.
    el.querySelector("[data-ground]").addEventListener("click", () => { const drop = info.min[1]; closeOverlay(); if (Math.abs(drop) < .001) return notify("The design already sits on the ground."); api().mutateScene(rows => { for (const row of rows) if (row.position && row.rig?.kind !== "scene-settings") row.position[1] -= drop; }, { message: "The design now sits on the ground." }); });
    draw(); el.querySelector("[data-export]").focus();
  }

  // ---------- Quick tour ----------
  const TOUR = [
    ["Make a shape", "Continuum builds things out of parts. Start with one, then add to it, cut into it, or repeat it.", [["Add", "The plus button on the left has boxes, cylinders and more."], ["Sketch", "Draw a flat outline to size, then pull it into 3D."], ["Your own files", "Drop in an STL, OBJ, 3D scan or photo from the File menu or Home."]]],
    ["Look around", "The mouse does most of the work.", [["Drag", "Turn the view."], ["Right-drag", "Slide the view."], ["Scroll", "Zoom in and out."], ["F", "Zoom to what is selected."], ["Right-click", "Everything you can do with a part."]]],
    ["Change a part", "Click it, then use the tools on the left or these keys.", [["W, E, R", "Move, rotate, resize."], ["Arrow keys", "Nudge 1 mm. Hold Shift for 10 mm. Page Up and Page Down raise and lower."], ["Shift-click", "Select more than one, then Combine or Cut."], ["Ctrl+Z", "Undo. Nothing is final until you save, and saved versions stay in the history."]]],
    ["Get it out", "When it looks right:", [["Ctrl+S", "Save. Continuum also keeps a recovery copy while you work."], ["Check for printing", "In the File menu. It looks for gaps, overhangs and size problems."], ["For 3D printing (3MF)", "In File, under Export. Open that file in your slicer."], ["Ctrl+K", "Can't find something? Type what you want to do."]]]
  ];
  function tour(step = 0) {
    const [title, lead, rows] = TOUR[step], last = step === TOUR.length - 1;
    const el = overlay("Quick tour", `<div class="etPage"><h2>${title}</h2><p>${lead}</p><dl>${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("")}</dl><div class="etActions"><button type="button" class="grow" data-et-close>${last ? "Close" : "Skip"}</button>${step ? '<button type="button" data-back>Back</button>' : ""}<button type="button" class="main" data-next>${last ? "Start making" : `Next (${step + 1} of ${TOUR.length})`}</button></div></div>`);
    el.querySelector("[data-back]")?.addEventListener("click", () => tour(step - 1));
    el.querySelector("[data-next]").addEventListener("click", () => { if (!last) return tour(step + 1); closeOverlay(); if (homeOpen()) $('[data-studio-tab="model"]')?.click(); });
    el.querySelector("[data-next]").focus();
  }

  // ---------- Sketch files and drawing print ----------
  const sketchStudio = () => { const studio = global.ContinuumSketchStudio?.instance; if (!studio?.isOpen()) throw new Error("Open a sketch first."); return studio; };
  function setSketch(studio, data) {
    studio.sketch = global.ContinuumSketchKernel.normalizeSketch(data);
    studio.selected.clear(); studio.pending = []; studio.drag = null; studio.solve(true);
  }
  function download(blob, name) { const url = URL.createObjectURL(blob), link = doc.createElement("a"); link.href = url; link.download = name; doc.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); }
  const sketch = {
    new() { const studio = sketchStudio(); if (studio.sketch.entities.length && !global.confirm("Clear everything in this sketch and start again?")) return; setSketch(studio, { grid_mm: studio.sketch.grid_mm, snap: studio.sketch.snap }); },
    save() { const studio = sketchStudio(); download(new Blob([JSON.stringify({ format: "continuum.sketch.v1", sketch: studio.sketch }, null, 2)], { type: "application/json" }), `${api().projectName().replace(/[^\w.-]+/g, "-")}.sketch.json`); notify("Sketch saved as a file."); },
    open() {
      const studio = sketchStudio(), input = doc.createElement("input"); input.type = "file"; input.accept = ".json,application/json"; input.id = "sketchFileInput"; input.hidden = true;
      input.addEventListener("change", () => guard(async () => {
        const file = input.files[0]; input.remove(); if (!file) return;
        let data; try { data = JSON.parse(await file.text()); } catch (_) { data = null; }
        if (data?.format !== "continuum.sketch.v1" || !Array.isArray(data.sketch?.entities)) throw new Error("That file is not a Continuum sketch.");
        if (studio.sketch.entities.length && !global.confirm("Replace what is in this sketch with the file?")) return;
        setSketch(studio, data.sketch); notify(`Opened ${file.name}.`);
      }));
      doc.body.appendChild(input); input.click();
    }
  };
  function printDrawing() {
    const studio = global.ContinuumDrawingStudio?.instance; if (!studio) throw new Error("Open a drawing first.");
    const page = studio.document, w = global.open("", "_blank");
    if (!w) throw new Error("The browser blocked the print window. Allow pop-ups for Continuum and try again.");
    w.document.write(`<!doctype html><title>${esc(page.name)}</title><style>@page{size:${page.width > page.height ? "landscape" : "portrait"};margin:10mm}html,body{margin:0}svg{display:block;width:100%;height:auto;max-height:100vh}</style><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${page.width} ${page.height}"><rect width="100%" height="100%" fill="${esc(page.background)}"/>${studio.documentSvg(false)}</svg>`);
    w.document.close(); w.focus(); setTimeout(() => w.print(), 250);
  }

  // Straight to a blank sketch on the ground with the pen in hand.
  function pen() {
    const studio = global.ContinuumSketchStudio.instance;
    if (!studio?.isOpen()) $("#sketchPlaneGround")?.click();
    if (!studio?.isOpen()) throw new Error("The sketch could not be opened.");
    studio.setTool("pen");
  }

  // ---------- Commands ----------
  const COMMANDS = {
    find, tour: () => tour(0), save: () => { if (!api().hasUnsaved()) return notify("Everything is already saved."); return api().save(); },
    cut, copy: () => copy(), paste, hide, "show-all": showAll, lock, frame,
    "distribute-y": () => api().distributeSelected("y"), "distribute-z": () => api().distributeSelected("z"),
    pen, "print-check": printCheck, package: () => api().startPackage(),
    "sketch-new": sketch.new, "sketch-open": sketch.open, "sketch-save": sketch.save, "draw-print": printDrawing
  };
  function guard(work) {
    try { const out = work(); if (out?.catch) out.catch(error => notify(error.message || String(error), true)); return out; }
    catch (error) { notify(error.message || String(error), true); return undefined; }
  }
  function run(name) { if (!COMMANDS[name]) throw new Error(`Unknown command "${name}".`); return guard(COMMANDS[name]); }

  function keys(event) {
    const key = event.key.toLowerCase(), ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && !event.altKey && !event.shiftKey && key === "k") { event.preventDefault(); event.stopPropagation(); if ($("#everydayOverlay")) closeOverlay(); else if (!dialogOpen()) find(); return; }
    // Ctrl+S always means save here, never the browser's "save this web page".
    if (ctrl && !event.altKey && !event.shiftKey && key === "s") { event.preventDefault(); if (studioInFront()) return; event.stopPropagation(); doc.activeElement?.blur?.(); if (!dialogOpen()) run("save"); }
  }
  function plainKeys(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || typing() || dialogOpen() || studioInFront() || homeOpen()) return;
    if (event.target?.closest?.(".continuumStudioMenuBar,.shellTabs,.etMenu,[role=tablist],select")) return;
    const step = event.shiftKey ? 10 : 1, key = event.key;
    const moves = { ArrowLeft: [0, -step], ArrowRight: [0, step], ArrowUp: [2, -step], ArrowDown: [2, step], PageUp: [1, step], PageDown: [1, -step] };
    if (moves[key]) { if (nudge(...moves[key])) event.preventDefault(); return; }
    if (key === "Home") { event.preventDefault(); api().viewport().fit(); }
    else if (key === "Escape") { if (closeMenu()) return; if ($(".floatingToolPanel.open")) api().closePanels(); else if (api().toolMode() !== "select") api().setToolMode("select"); else if (api().selectedIds().length) api().selectIds([]); }
    else if (key === "Backspace") { if (api().selectedIds().length) { event.preventDefault(); api().deleteSelected(); } }
    else if (event.repeat) return;
    else if (key === "H") guard(showAll);
    else if (key === "h") guard(hide);
    else if (key === "f") frame();
    else if (key === "v") api().setToolMode("select");
    else if (key === "g") $("#toolGrid")?.click();
    else if (key === "?") guard(() => $('[data-scene-command="shortcut-editor"]')?.click());
  }

  function addHeaderButton() {
    const status = $(".topbar .topStatus"); if (!status || $(".shellFind")) return;
    const button = doc.createElement("button"); button.type = "button"; button.className = "shellFind"; button.dataset.everyday = "find"; button.title = "Find a tool (Ctrl+K)"; button.setAttribute("aria-label", "Find a tool");
    button.innerHTML = `${icon("search")}<span>Find a tool</span><kbd>Ctrl+K</kbd>`;
    button.addEventListener("click", find); status.prepend(button);
  }

  function boot() {
    const style = doc.createElement("style"); style.id = "everydayToolsStyle"; style.textContent = CSS; doc.head.appendChild(style);
    const holder = doc.createElement("div"); holder.hidden = true; holder.id = "everydayTriggers";
    holder.innerHTML = Object.keys(COMMANDS).map(name => `<button type="button" data-everyday="${name}"></button>`).join("");
    holder.addEventListener("click", event => { const name = event.target.dataset?.everyday; if (name) run(name); });
    doc.body.prepend(holder);
    addHeaderButton(); watchPartsList();
    $("#addCustomShape")?.addEventListener("click", () => run("pen"));
    $("#homeTour")?.addEventListener("click", () => tour(0));
    doc.addEventListener("keydown", keys, true);
    global.addEventListener("keydown", plainKeys);
    doc.addEventListener("pointerdown", event => { if (!event.target.closest(".etMenu")) closeMenu(); }, true);
    global.addEventListener("blur", closeMenu);
    let tries = 0, offered = false;
    const wait = () => {
      if (!watchCanvas()) { if (++tries < 200) setTimeout(wait, 100); return; }
      const start = () => { if (offered || !api().draft().revision) return void (++tries < 400 && setTimeout(start, 100)); offered = true; offerDraft().catch(() => {}); global.setInterval(() => keepDraft().catch(() => {}), 2000); };
      start();
    };
    wait();
  }

  global.ContinuumEveryday = Object.assign({}, PURE, { run, commands: () => Object.keys(COMMANDS), openMenu, closeMenu, keepDraft });
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot, { once: true }); else boot();
})(typeof window !== "undefined" ? window : globalThis);
