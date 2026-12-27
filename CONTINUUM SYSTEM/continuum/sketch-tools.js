"use strict";
// Sketch studio: Fusion-style creation and modify tools, undo/redo, and DXF.
//
// Adds Polygon, Slot, Ellipse, and Point creation; Trim and Extend pick
// tools; Offset, Mirror, Move/Copy, Rotate, and Scale; Concentric, Midpoint,
// and Collinear constraints; construction geometry; undo/redo; and DXF
// export. Geometry math lives in sketch-ops.js and sketch-kernel.js.
(function continuumSketchTools(global) {
  const Studio = global.ContinuumSketchStudio;
  const Ops = global.ContinuumSketchOps;
  const K = () => global.ContinuumSketchKernel;
  if (!Studio?.extend || !Ops) return;
  const clone = value => JSON.parse(JSON.stringify(value));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  const CREATE_TOOLS = { polygon: "POLYGON", slot: "SLOT", ellipse: "ELLIPSE", point: "POINT" };
  const PICK_TOOLS = { trim: "TRIM", extend: "EXTEND" };
  const HINTS = {
    polygon: "Click the center, then a corner. Sides and inscribed/circumscribed are set in Modify.",
    slot: "Click the first center, the second center, then a point that sets the width.",
    ellipse: "Click the center, the end of the major axis, then a point that sets the minor radius.",
    point: "Click to place a sketch point. Points snap and can be constrained.",
    trim: "Click the part of a curve to remove. It is cut at the nearest intersections.",
    extend: "Click near the end of a line to extend it to the next boundary."
  };
  const CSS = `
.sketchToolGrid .sketchTool.newTool{border-color:rgb(var(--line2-rgb))}
.sketchModify{display:grid;gap:6px}
.sketchModify .row{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.sketchModify .row3{display:grid;grid-template-columns:repeat(3,1fr);gap:5px}
.sketchModify label{display:block;color:var(--muted);font-size:11.5px;margin-bottom:2px}
.sketchModify input,.sketchModify select{width:100%;min-width:0;box-sizing:border-box;border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg0-rgb));color:var(--text);border-radius:6px;padding:5px 4px;font-size:11.5px}
.sketchModify .row>*{min-width:0}
.sketchModify .check input{width:auto;flex:none;accent-color:rgb(var(--accent-rgb))}
.sketchModify .check{display:flex;align-items:center;gap:5px;color:var(--soft);font-size:11.5px}
.sketchUndoBar{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:6px}
`;

  function attach(studio) {
    if (studio.__sketchToolsAttached) return;
    studio.__sketchToolsAttached = true;
    const panel = studio.panel;
    const q = id => panel.querySelector(`#${id}`);
    const num = (id, fallback) => { const v = Number(q(id)?.value); return Number.isFinite(v) ? v : fallback; };
    if (!global.document.getElementById("sketchToolsStyle")) {
      const style = global.document.createElement("style");
      style.id = "sketchToolsStyle";
      style.textContent = CSS;
      global.document.head.appendChild(style);
    }

    // ---- Undo / redo -------------------------------------------------------
    let undo = [], redo = [];
    const snapshot = () => clone(studio.sketch);
    const record = () => { undo.push(snapshot()); if (undo.length > 200) undo.shift(); redo = []; syncUndo(); };
    const restore = next => { studio.sketch = K().normalizeSketch(next); studio.selected.clear(); studio.pending = []; studio.solve(); syncUndo(); };
    studio.undoSketch = () => { if (!undo.length) return; redo.push(snapshot()); restore(undo.pop()); };
    studio.redoSketch = () => { if (!redo.length) return; undo.push(snapshot()); restore(redo.pop()); };
    function syncUndo() { if (q("studioUndo")) q("studioUndo").disabled = !undo.length; if (q("studioRedo")) q("studioRedo").disabled = !redo.length; }

    // Every built-in mutation records an undo step first.
    for (const name of ["addEntity", "deleteSelected", "addConstraint", "addDimension", "removeSelectedConstraints", "finishPen"]) {
      const original = studio[name].bind(studio);
      studio[name] = function recorded(...args) { record(); return original(...args); };
    }
    const originalOpen = studio.open.bind(studio);
    studio.open = function openWithFreshHistory(...args) { undo = []; redo = []; const result = originalOpen(...args); syncUndo(); return result; };

    // ---- Panel UI -----------------------------------------------------------
    const drawGrid = panel.querySelector(".sketchToolGrid");
    const finish = q("studioFinishSpline");
    const newButtons = Object.entries({ ...CREATE_TOOLS, ...PICK_TOOLS }).map(([tool, label]) => `<button class="sketchTool newTool" data-studio-tool="${tool}" type="button">${label}</button>`).join("");
    finish.insertAdjacentHTML("beforebegin", newButtons);
    finish.closest(".sketchToolGrid").insertAdjacentHTML("beforebegin", `<div class="sketchUndoBar"><button class="sketchTool" id="studioUndo" type="button" title="Undo (Ctrl+Z)" disabled>UNDO</button><button class="sketchTool" id="studioRedo" type="button" title="Redo (Ctrl+Shift+Z)" disabled>REDO</button></div>`);
    drawGrid.insertAdjacentHTML("afterend", `
<div class="sketchDivider"></div><h4>MODIFY</h4>
<div class="sketchModify">
  <div class="row"><div><label>Polygon sides</label><input id="studioPolygonSides" type="number" min="3" max="64" value="6"></div><div><label>Fit</label><select id="studioPolygonMode" title="Inscribed: corners on the click radius. Circumscribed: edges touch it."><option value="inscribed">IN</option><option value="circumscribed">OUT</option></select></div></div>
  <div class="row"><div><label>Offset (mm, − inward)</label><input id="studioOffsetDistance" type="number" step="0.1" value="2"></div><div><label>&nbsp;</label><button class="sketchTool" id="studioOffset" type="button">OFFSET</button></div></div>
  <button class="sketchTool" id="studioMirror" type="button" title="Select curves, then the axis line last">MIRROR (AXIS LAST)</button>
  <div class="row"><div><label>Move Δ X</label><input id="studioMoveX" type="number" step="0.5" value="10"></div><div><label>Move Δ Y</label><input id="studioMoveY" type="number" step="0.5" value="0"></div></div>
  <div class="row"><div><label>Rotate °</label><input id="studioRotate" type="number" step="5" value="0"></div><div><label>Scale ×</label><input id="studioScale" type="number" step="0.1" min="0.01" value="1"></div></div>
  <label class="check"><input id="studioCopy" type="checkbox"> Keep original (copy)</label>
  <button class="sketchTool" id="studioTransform" type="button">APPLY MOVE / ROTATE / SCALE</button>
  <button class="sketchTool" id="studioConstruction" type="button" title="Toggle construction geometry (not part of profiles)">CONSTRUCTION (X)</button>
  <button class="sketchTool" id="studioExportDxf" type="button">EXPORT DXF</button>
</div>`);
    const constraintGrid = panel.querySelector(".constraintGrid");
    constraintGrid.insertAdjacentHTML("beforeend", `<button class="constraintBtn" data-constraint-extra="concentric" type="button">CONCENTRIC</button><button class="constraintBtn" data-constraint-extra="midpoint" type="button">MIDPOINT</button><button class="constraintBtn" data-constraint-extra="collinear" type="button">COLLINEAR</button>`);

    // New tool buttons need their own listeners (the studio bound its buttons
    // before these existed). The original setTool still handles highlighting.
    panel.querySelectorAll(".newTool[data-studio-tool]").forEach(button => button.addEventListener("click", () => studio.setTool(button.dataset.studioTool)));
    const originalSetTool = studio.setTool.bind(studio);
    studio.setTool = function setToolWithHints(tool) {
      originalSetTool(tool);
      if (HINTS[tool]) q("studioHint").textContent = HINTS[tool];
    };
    panel.querySelectorAll("[data-constraint-extra]").forEach(button => button.addEventListener("click", () => studio.addConstraint(button.dataset.constraintExtra)));
    q("studioUndo").addEventListener("click", () => studio.undoSketch());
    q("studioRedo").addEventListener("click", () => studio.redoSketch());

    const selectedIds = () => Array.from(studio.selected);
    // Ordered selection: Mirror needs to know which line was picked last.
    let selectionOrder = [];
    const apply = (label, fn) => {
      try {
        const before = snapshot();
        const result = fn();
        undo.push(before); if (undo.length > 200) undo.shift(); redo = [];
        studio.sketch = result.sketch;
        studio.selected.clear();
        for (const id of result.created || result.entities || []) studio.selected.add(id);
        studio.solve();
        syncUndo();
        return result;
      } catch (error) { studio.notify(error.message || String(error), true); return null; }
    };
    studio.sketchOffset = distance => apply("Offset", () => Ops.offset(studio.sketch, selectedIds(), distance ?? num("studioOffsetDistance", 2)));
    studio.sketchMirror = () => {
      const ids = selectedIds();
      const ordered = selectionOrder.filter(id => ids.includes(id));
      const axis = ordered[ordered.length - 1] || ids[ids.length - 1];
      return apply("Mirror", () => Ops.mirror(studio.sketch, ids, axis));
    };
    studio.sketchTransform = (options = {}) => apply("Transform", () => Ops.transform(studio.sketch, selectedIds(), Object.assign({ dx: num("studioMoveX", 0), dy: num("studioMoveY", 0), angleDegrees: num("studioRotate", 0), factor: num("studioScale", 1), copy: q("studioCopy").checked }, options)));
    studio.toggleConstruction = () => {
      const ids = new Set(selectedIds());
      if (!ids.size) return studio.notify("Select sketch geometry to toggle construction.", true);
      record();
      const anyNormal = studio.sketch.entities.some(e => ids.has(e.id) && !e.construction);
      for (const e of studio.sketch.entities) if (ids.has(e.id)) e.construction = anyNormal;
      studio.solve();
      studio.notify(anyNormal ? "Marked as construction geometry. It guides constraints but never becomes a profile." : "Returned to normal sketch geometry.");
    };
    studio.exportDxf = () => {
      if (!studio.sketch.entities.length) return studio.notify("The sketch is empty.", true);
      const text = Ops.toDxf(studio.sketch);
      const url = URL.createObjectURL(new Blob([text], { type: "application/dxf" }));
      const link = global.document.createElement("a");
      link.href = url; link.download = "continuum-sketch.dxf";
      global.document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      studio.notify("Sketch exported as DXF (R12, millimeters). Opens in AutoCAD, Fusion, Inventor, and laser/CNC software.");
      return text;
    };
    q("studioOffset").addEventListener("click", () => studio.sketchOffset());
    q("studioMirror").addEventListener("click", () => studio.sketchMirror());
    q("studioTransform").addEventListener("click", () => studio.sketchTransform());
    q("studioConstruction").addEventListener("click", () => studio.toggleConstruction());
    q("studioExportDxf").addEventListener("click", () => studio.exportDxf());

    // ---- Pointer handling for the new tools --------------------------------
    const originalPointerDown = studio.pointerDown.bind(studio);
    studio.pointerDown = function pointerDownWithTools(event) {
      const tool = studio.tool;
      if (tool === "select") {
        const before = snapshot();
        originalPointerDown(event);
        // Remember selection order and record an undo step when a drag starts.
        for (const id of studio.selected) if (!selectionOrder.includes(id)) selectionOrder.push(id);
        selectionOrder = selectionOrder.filter(id => studio.selected.has(id));
        if (studio.drag && studio.drag.kind !== "pan") { undo.push(before); redo = []; syncUndo(); }
        return;
      }
      if (!CREATE_TOOLS[tool] && !PICK_TOOLS[tool]) return originalPointerDown(event);
      studio.canvas.setPointerCapture?.(event.pointerId);
      const world = studio.screenToWorld(event.offsetX, event.offsetY);
      studio.pointer = world;
      if (PICK_TOOLS[tool]) {
        const hit = studio.findEntity(world, 9 / studio.zoom);
        if (!hit) return studio.notify(`Click a curve to ${tool}.`, true);
        apply(PICK_TOOLS[tool], () => (tool === "trim" ? Ops.trim(studio.sketch, hit.id, world) : Ops.extend(studio.sketch, hit.id, world)));
        return;
      }
      const p = studio.snapped(world);
      studio.pending.push(p);
      const pending = studio.pending;
      const build = buildFromPending(tool, pending, true);
      if (!build) { studio.render(); return; }
      record();
      studio.sketch.entities.push(...build.entities);
      studio.sketch.constraints.push(...(build.constraints || []));
      studio.selected.clear();
      build.entities.forEach(e => studio.selected.add(e.id));
      studio.pending = [];
      studio.solve();
    };

    // Build entities for a creation tool from clicked points (and, while
    // drawing, the cursor as the next point for a live preview).
    function buildFromPending(tool, points, final) {
      const need = { point: 1, polygon: 2, slot: 3, ellipse: 3 }[tool];
      if (points.length < need) return null;
      if (tool === "point") return { entities: [K().normalizeEntity({ type: "point", p: points[0] })] };
      if (tool === "polygon") {
        const [c, corner] = points, r = dist(c, corner);
        if (r < 1e-6) return null;
        const rotation = Math.atan2(corner[1] - c[1], corner[0] - c[0]) * 180 / Math.PI;
        const mode = q("studioPolygonMode").value;
        const sides = Math.max(3, Math.min(64, Math.round(num("studioPolygonSides", 6))));
        // For circumscribed polygons the click sets the edge midpoint (apothem).
        return Ops.polygon({ center: c, radius: r, sides, mode, rotationDegrees: mode === "circumscribed" ? rotation + 180 / sides : rotation });
      }
      if (tool === "slot") {
        const [a, b, w] = points;
        if (dist(a, b) < 1e-6) return null;
        const d = [b[0] - a[0], b[1] - a[1]], len = Math.hypot(d[0], d[1]), n = [-d[1] / len, d[0] / len];
        const width = Math.max(0.1, 2 * Math.abs((w[0] - a[0]) * n[0] + (w[1] - a[1]) * n[1]));
        return Ops.slot({ p1: a, p2: b, width });
      }
      if (tool === "ellipse") {
        const [c, major, minor] = points, rx = dist(c, major);
        if (rx < 1e-6) return null;
        const angle = Math.atan2(major[1] - c[1], major[0] - c[0]);
        const ry = Math.max(0.05, Math.abs(-(minor[0] - c[0]) * Math.sin(angle) + (minor[1] - c[1]) * Math.cos(angle)));
        return { entities: [K().normalizeEntity({ type: "ellipse", c, rx, ry, angle })] };
      }
      void final;
      return null;
    }

    // ---- Drawing: construction style, points, closed ellipses, previews ---
    const originalDrawEntity = studio.drawEntity.bind(studio);
    studio.drawEntity = function drawEntityExtended(ctx, entity, selected) {
      if (entity.construction) ctx.setLineDash([6, 4]);
      if (entity.type === "point") {
        const s = studio.worldToScreen(entity.p);
        ctx.strokeStyle = selected ? "#ffffff" : "#f4d060"; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(s[0] - 5, s[1]); ctx.lineTo(s[0] + 5, s[1]); ctx.moveTo(s[0], s[1] - 5); ctx.lineTo(s[0], s[1] + 5); ctx.stroke();
      } else if (entity.type === "ellipse") {
        const pts = K().tessellateEntity(entity, 96).map(p => studio.worldToScreen(p));
        ctx.strokeStyle = selected ? "#ffffff" : (entity.fixed ? "#94aaff" : "#f4d060"); ctx.lineWidth = selected ? 2.2 : 1.5;
        ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.stroke();
        const c = studio.worldToScreen(entity.c); ctx.fillStyle = selected ? "#ffffff" : "#f4d060"; ctx.fillRect(c[0] - 3, c[1] - 3, 6, 6);
      } else {
        if (entity.construction) ctx.globalAlpha = 0.7;
        originalDrawEntity(ctx, entity, selected);
        ctx.globalAlpha = 1;
      }
      ctx.setLineDash([]);
    };
    const originalDrawPending = studio.drawPending.bind(studio);
    studio.drawPending = function drawPendingWithPreview(ctx) {
      const tool = studio.tool;
      if (CREATE_TOOLS[tool] && studio.pointer) {
        const preview = buildFromPending(tool, [...studio.pending, studio.snapped(studio.pointer)], false);
        if (preview) {
          ctx.save(); ctx.globalAlpha = 0.55; ctx.setLineDash([4, 4]);
          for (const e of preview.entities) studio.drawEntity(ctx, e, true);
          ctx.restore(); ctx.setLineDash([]);
        }
      }
      originalDrawPending(ctx);
    };

    // Ellipse and point handles for dragging in Select.
    const originalFindHandle = studio.findHandle.bind(studio);
    studio.findHandle = function findHandleExtended(p, tol) {
      const base = originalFindHandle(p, tol);
      let best = base, bestD = base ? dist(p, base.point) : Infinity;
      for (const e of studio.sketch.entities) {
        const handles = e.type === "point" ? [["p", e.p]] : e.type === "ellipse" ? [["center", e.c]] : [];
        for (const [key, point] of handles) { const d = dist(p, point); if (d <= tol && d < bestD) { best = { entity: e, key, point }; bestD = d; } }
      }
      return best;
    };
    const originalSetHandle = studio.setHandle.bind(studio);
    studio.setHandle = function setHandleExtended(entity, key, p) {
      if (entity.type === "point") entity.p = p.slice();
      else if (entity.type === "ellipse" && key === "center") entity.c = p.slice();
      else originalSetHandle(entity, key, p);
    };

    // Keyboard: undo/redo and Fusion-style tool keys while the sketch is open.
    global.document.addEventListener("keydown", event => {
      if (!studio.isOpen()) return;
      const target = event.target;
      if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === "z") { event.preventDefault(); event.shiftKey ? studio.redoSketch() : studio.undoSketch(); return; }
      if ((event.ctrlKey || event.metaKey) && key === "y") { event.preventDefault(); studio.redoSketch(); return; }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const tools = { l: "line", r: "rectangle", c: "circle", t: "trim", e: "extend", p: "polygon", n: "pen", x: "construction", o: "offset" };
      const tool = tools[key];
      if (!tool) return;
      event.preventDefault();
      if (tool === "construction") studio.toggleConstruction();
      else if (tool === "offset") studio.sketchOffset();
      else studio.setTool(tool);
    });

    // Menu triggers (always present, so menu commands work in any state).
    const triggers = global.document.createElement("div");
    triggers.hidden = true;
    const commands = { undo: () => studio.undoSketch(), redo: () => studio.redoSketch(), offset: () => studio.sketchOffset(), mirror: () => studio.sketchMirror(), transform: () => studio.sketchTransform(), scale: () => studio.sketchTransform({ dx: 0, dy: 0, angleDegrees: 0 }), construction: () => studio.toggleConstruction(), "export-dxf": () => studio.exportDxf() };
    for (const tool of [...Object.keys(CREATE_TOOLS), ...Object.keys(PICK_TOOLS)]) commands[`tool-${tool}`] = () => studio.setTool(tool);
    for (const type of ["concentric", "midpoint", "collinear"]) commands[`constraint-${type}`] = () => studio.addConstraint(type);
    triggers.innerHTML = Object.keys(commands).map(name => `<button type="button" data-sketch-command="${name}"></button>`).join("");
    triggers.addEventListener("click", event => { const name = event.target.closest("[data-sketch-command]")?.getAttribute("data-sketch-command"); if (name) commands[name](); });
    panel.appendChild(triggers);
    syncUndo();
  }

  Studio.extend(attach);
  global.ContinuumSketchTools = { attach };
})(typeof window !== "undefined" ? window : globalThis);
