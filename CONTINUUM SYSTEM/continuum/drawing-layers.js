"use strict";
// Drawing Studio: pixel selections, layer groups / clipping / adjustment and
// fill layers, History panel, rulers and guides (Photoshop parity).
//
// Selection math lives in studio2d-tools.js (ContinuumStudio2D.Selection) and
// layer compositing in drawing-studio.js (compositeLayers). This module adds
// the interaction, panels, and menu commands.
(function continuumDrawingLayers(global) {
  const Studio = global.ContinuumStudio2D;
  const DrawingStudio = global.ContinuumDrawingStudio;
  if (!Studio?.Selection || !DrawingStudio?.extend) return;
  const Sel = Studio.Selection;
  const clone = value => JSON.parse(JSON.stringify(value));
  const uid = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const MAX_MASK_SIDE = 2048;

  const CSS = `
.drawingSelectionOverlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;image-rendering:pixelated;z-index:2}
.drawingRuler{position:absolute;z-index:6;background:rgb(var(--bg1-rgb));pointer-events:auto;cursor:crosshair}
.drawingRuler.top{left:18px;top:0;width:calc(100% - 33px);height:18px;border-bottom:1px solid rgb(var(--line-rgb))}
.drawingRuler.left{top:18px;left:0;width:18px;height:calc(100% - 33px);border-right:1px solid rgb(var(--line-rgb))}
.drawingStudio:not(.hideRulers) .drawingNavigator{left:28px;top:28px}
.drawingRulerCorner{position:absolute;left:0;top:0;width:18px;height:18px;z-index:7;background:rgb(var(--bg1-rgb));border-right:1px solid rgb(var(--line-rgb));border-bottom:1px solid rgb(var(--line-rgb))}
.drawingStudio.hideRulers .drawingRuler,.drawingStudio.hideRulers .drawingRulerCorner{display:none}
#drawingStudio[aria-hidden="true"] .drawingRuler,#drawingStudio[aria-hidden="true"] .drawingRulerCorner{pointer-events:none!important;visibility:hidden}
.drawingSelectPanel{position:absolute;right:14px;top:44px;z-index:9;width:236px;border:1px solid rgb(var(--line2-rgb));border-radius:9px;background:rgb(var(--bg1-rgb) / 0.97);box-shadow:0 18px 50px rgba(0,0,0,.6);padding:9px;display:none}
.drawingSelectPanel.open{display:block}
.drawingSelectPanel h3{margin:0 0 7px;color:rgb(var(--accent-rgb));font-size:11.5px;letter-spacing:.14em}
.drawingSelectPanel .row{display:grid;grid-template-columns:72px minmax(0,1fr) 30px;align-items:center;gap:5px;margin:5px 0;color:var(--muted);font-size:11.5px}
.drawingSelectPanel .row input[type=range]{accent-color:rgb(var(--accent-rgb));width:100%}
.drawingSelectPanel .row output{color:var(--text);text-align:right}
.drawingSelectPanel .actions{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-top:8px}
.drawingSelectPanel button{border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg2-rgb));color:var(--text);border-radius:5px;padding:6px;font-size:11.5px;font-weight:800}
.drawingSelectPanel .swatch{display:flex;align-items:center;gap:6px;color:var(--muted);font-size:11.5px}
.drawingSelectPanel .swatch input{width:40px;height:20px;padding:0;border:1px solid rgb(var(--line2-rgb));background:none}
.drawingHistory{display:grid;gap:2px;max-height:180px;overflow:auto;margin-bottom:6px}
.drawingHistory button{display:flex;justify-content:space-between;gap:6px;text-align:left;border:1px solid rgb(var(--line-rgb))!important;background:rgb(var(--bg1-rgb))!important;color:var(--soft)!important;padding:4px 6px!important;font-size:11.5px!important;font-weight:600!important;border-radius:4px!important}
.drawingHistory button.current{border-color:rgb(var(--accent-rgb))!important;color:var(--text)!important}
.drawingHistory button.future{opacity:.45}
.drawingHistory button span{color:var(--muted)}
.layerItem .layerKind{display:inline-block;margin-right:4px;padding:0 3px;border:1px solid rgb(var(--line2-rgb));border-radius:3px;font-size:11.5px;color:var(--soft);letter-spacing:.06em;vertical-align:1px}
.layerItem.clippedLayer strong:before{content:"↳ ";color:rgb(var(--accent-rgb))}
`;

  function attach(studio) {
    if (studio.__layersAttached) return;
    studio.__layersAttached = true;
    const panel = studio.panel;
    const q = id => panel.querySelector(`#${id}`);
    if (!global.document.getElementById("drawingLayersStyle")) {
      const style = global.document.createElement("style");
      style.id = "drawingLayersStyle"; style.textContent = CSS;
      global.document.head.appendChild(style);
    }

    // ------------------------------------------------------------------
    // Pixel selection state and rendering.
    // ------------------------------------------------------------------
    let selection = null, lastSelection = null, modifiers = { shift: false, alt: false }, phase = 0, edges = [], antsTimer = null;
    const maskScale = () => Math.min(1, MAX_MASK_SIDE / Math.max(studio.document.width, studio.document.height));
    const maskSize = () => { const s = maskScale(); return { s, w: Math.max(1, Math.round(studio.document.width * s)), h: Math.max(1, Math.round(studio.document.height * s)) }; };
    const overlay = global.document.createElement("canvas");
    overlay.className = "drawingSelectionOverlay";
    studio.artboard.appendChild(overlay);

    function drawAnts() {
      if (!selection || !edges.length) { overlay.width = 1; overlay.height = 1; return; }
      if (overlay.width !== selection.width || overlay.height !== selection.height) { overlay.width = selection.width; overlay.height = selection.height; }
      const ctx = overlay.getContext("2d"), img = ctx.createImageData(selection.width, selection.height), d = img.data;
      for (const i of edges) {
        const x = i % selection.width, y = (i - x) / selection.width, on = ((x + y + phase) >> 2) & 1, p = i * 4;
        d[p] = d[p + 1] = d[p + 2] = on ? 255 : 0; d[p + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    }
    function setSelection(next, { remember = true } = {}) {
      if (remember && selection && !Sel.isEmptySelection(selection)) lastSelection = selection;
      selection = next && !Sel.isEmptySelection(next) ? next : null;
      edges = selection ? Sel.selectionEdges(selection) : [];
      drawAnts();
      clearInterval(antsTimer);
      if (selection) antsTimer = setInterval(() => { if (!studio.isOpen()) return; phase = (phase + 1) % 8; drawAnts(); }, 140);
      studio.pixelSelection = selection;
    }
    studio.getPixelSelection = () => selection;
    studio.setPixelSelection = sel => setSelection(sel);

    const modeFromModifiers = () => (modifiers.shift && modifiers.alt ? "intersect" : modifiers.shift ? "add" : modifiers.alt ? "subtract" : "replace");
    const originalPointerDown = studio.pointerDown.bind(studio);
    studio.pointerDown = function pointerDownWithSelection(event) { modifiers = { shift: !!event.shiftKey, alt: !!event.altKey }; return originalPointerDown(event); };
    const originalPointerUp = studio.pointerUp.bind(studio);
    studio.pointerUp = function pointerUpWithSelection(...args) {
      const kind = studio.drag?.type, region = studio.selectionRegion ? clone(studio.selectionRegion) : null;
      const result = originalPointerUp(...args);
      if (region && ["marquee", "ellipse-marquee", "lasso"].includes(kind)) {
        const { s, w, h } = maskSize();
        let next;
        if (kind === "lasso") next = Sel.polygonSelection(w, h, (region.points || []).map(p => [p.x * s, p.y * s]));
        else if (kind === "ellipse-marquee") next = Sel.ellipseSelection(w, h, region.x1 * s, region.y1 * s, region.x2 * s, region.y2 * s);
        else next = Sel.rectSelection(w, h, region.x1 * s, region.y1 * s, region.x2 * s, region.y2 * s);
        const area = Sel.selectionArea(next);
        if (area >= 1 || modeFromModifiers() !== "replace") {
          setSelection(Sel.combineSelections(selection, next, modeFromModifiers()));
          studio.selectionRegion = null;
          studio.renderAll();
        } else if (modeFromModifiers() === "replace") setSelection(null);
      }
      return result;
    };

    // Composite (or one layer) rasterized at selection resolution.
    async function rasterize({ layer = null, full = false } = {}) {
      const { s, w, h } = full ? { s: 1, w: studio.document.width, h: studio.document.height } : maskSize();
      let svgBody;
      if (layer) {
        const saved = studio.document;
        const solo = clone(layer); solo.parentId = null; solo.clipped = false; solo.visible = true;
        studio.document = Object.assign({}, saved, { layers: [solo, ...saved.layers.filter(l => l.parentId === layer.id).map(child => Object.assign(clone(child), { visible: child.visible }))] });
        try { svgBody = studio.documentSvg(false); } finally { studio.document = saved; }
      } else svgBody = `<rect width="100%" height="100%" fill="${String(studio.document.background).replace(/"/g, "")}"/>${studio.documentSvg(false)}`;
      const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${studio.document.width}" height="${studio.document.height}" viewBox="0 0 ${studio.document.width} ${studio.document.height}">${svgBody}</svg>`;
      const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml" }));
      try {
        const image = await studio.loadImageElement(url);
        const canvas = global.document.createElement("canvas"); canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(image, 0, 0, w, h);
        return { canvas, ctx, pixels: ctx.getImageData(0, 0, w, h).data, w, h, s };
      } finally { URL.revokeObjectURL(url); }
    }

    // A selection as a document-sized grayscale canvas (white = selected).
    function selectionCanvas(sel, width = studio.document.width, height = studio.document.height) {
      const small = global.document.createElement("canvas"); small.width = sel.width; small.height = sel.height;
      const sctx = small.getContext("2d"), img = sctx.createImageData(sel.width, sel.height);
      for (let i = 0; i < sel.data.length; i += 1) { const p = i * 4; img.data[p] = img.data[p + 1] = img.data[p + 2] = 255; img.data[p + 3] = sel.data[i]; }
      sctx.putImageData(img, 0, 0);
      const canvas = global.document.createElement("canvas"); canvas.width = width; canvas.height = height;
      canvas.getContext("2d").drawImage(small, 0, 0, width, height);
      return canvas;
    }
    const requireSelection = () => { if (!selection) throw new Error("Make a selection first (marquee, lasso, Color Range, or Subject)."); return selection; };
    const run = async (label, fn) => { try { await fn(); } catch (error) { studio.notify(error.message || String(error), true); } void label; };
    const imageElement = (layerId, href, name) => ({ id: uid("image"), layerId, type: "image", x1: 0, y1: 0, x2: studio.document.width, y2: studio.document.height, href, sourceDataUrl: href, sourceName: name, smartObject: true, opacity: 1, rotation: 0, flipX: false, flipY: false });

    // Raster mask of the active layer after `fn(ctx, width, height)` edits it.
    function editLayerMask(layer, fn) {
      const { width, height } = studio.document, canvas = global.document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext("2d");
      return new Promise((resolve, reject) => {
        const finish = () => {
          try { fn(ctx, width, height); layer.mask = Object.assign(layer.mask || {}, { enabled: true, invert: false, raster: canvas.toDataURL("image/png") }); resolve(); } catch (error) { reject(error); }
        };
        if (layer.mask?.enabled && layer.mask.raster) {
          const image = new global.Image(); image.onload = () => { ctx.drawImage(image, 0, 0, width, height); finish(); }; image.onerror = () => { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, width, height); finish(); }; image.src = layer.mask.raster;
        } else { ctx.fillStyle = layer.mask?.enabled && layer.mask.invert ? "#000" : "#fff"; ctx.fillRect(0, 0, width, height); finish(); }
      });
    }

    const commands = {
      "select-all": () => { const { w, h } = maskSize(); setSelection(Sel.fullSelection(w, h)); },
      deselect: () => { setSelection(null); studio.selectedId = null; studio.selectionRegion = null; studio.renderAll(); },
      reselect: () => { if (!lastSelection) return studio.notify("There is no previous selection to restore.", true); setSelection(lastSelection, { remember: true }); },
      inverse: () => { const { w, h } = maskSize(); setSelection(Sel.invertSelection(selection || Sel.emptySelection(w, h))); },
      "color-range": () => openPanel("range"),
      subject: () => run("Subject", async () => {
        const { pixels, w, h } = await rasterize();
        const sel = Sel.subjectSelection(pixels, w, h);
        if (Sel.isEmptySelection(sel)) throw new Error("No subject stands out from the background. Try Color Range or the Lasso.");
        setSelection(sel);
        studio.notify("Selected the subject (largest region that differs from the background). Refine with Select and Mask if needed.");
      }),
      "select-and-mask": () => openPanel("mask"),
      "modify-selection": () => openPanel("mask"),
      "layer-via-copy": () => run("Layer via Copy", async () => layerVia(false)),
      "layer-via-cut": () => run("Layer via Cut", async () => layerVia(true)),
      "mask-from-selection": () => run("Mask", async () => {
        const sel = requireSelection(), layer = studio.activeLayer();
        studio.record();
        await editLayerMask(layer, (ctx, width, height) => { ctx.globalCompositeOperation = "copy"; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, width, height); ctx.globalCompositeOperation = "source-over"; ctx.drawImage(selectionCanvas(sel), 0, 0); });
        setSelection(null); studio.renderAll(); studio.save();
        studio.notify(`Added a layer mask to ${layer.name} that reveals the selection.`);
      }),
      "clear-selection-pixels": () => run("Clear", async () => {
        const sel = requireSelection(), layer = studio.activeLayer();
        studio.record();
        await editLayerMask(layer, ctx => { ctx.globalCompositeOperation = "destination-out"; ctx.drawImage(selectionCanvas(sel), 0, 0); });
        studio.renderAll(); studio.save();
        studio.notify(`Cleared the selected pixels of ${layer.name} through its layer mask (non-destructive).`);
      }),
      "fill-selection": () => run("Fill", async () => {
        const sel = requireSelection(), layer = studio.activeLayer(), color = q("drawingFill")?.value || "#000000";
        const canvas = selectionCanvas(sel), ctx = canvas.getContext("2d");
        ctx.globalCompositeOperation = "source-in"; ctx.fillStyle = color; ctx.fillRect(0, 0, canvas.width, canvas.height);
        studio.record();
        studio.document.elements.push(imageElement(layer.id, canvas.toDataURL("image/png"), "Selection Fill"));
        studio.renderAll(); studio.save();
        studio.notify(`Filled the selection with ${color}.`);
      }),
      "group-layer": () => { const layer = studio.activeLayer(); if (!layer) return; studio.record(); const group = Studio.normalizeLayer({ id: uid("layer"), name: `Group ${studio.document.layers.filter(l => l.kind === "group").length + 1}`, kind: "group", parentId: layer.parentId }, 0); const index = studio.document.layers.indexOf(layer); studio.document.layers.splice(index, 0, group); layer.parentId = group.id; studio.document.activeLayerId = group.id; studio.renderAll(); studio.save(); studio.notify(`Grouped ${layer.name}.`); },
      "ungroup-layer": () => {
        const layer = studio.activeLayer(); if (!layer) return;
        const group = layer.kind === "group" ? layer : studio.document.layers.find(l => l.id === layer.parentId);
        if (!group) return studio.notify("The active layer is not in a group.", true);
        studio.record();
        if (layer.kind === "group") { for (const child of studio.document.layers) if (child.parentId === group.id) child.parentId = group.parentId; studio.document.layers = studio.document.layers.filter(l => l !== group); studio.document.activeLayerId = studio.document.layers.find(l => l.parentId === group.parentId)?.id || studio.document.layers[0].id; }
        else layer.parentId = group.parentId;
        studio.renderAll(); studio.save();
      },
      "clipping-mask": () => { const layer = studio.activeLayer(); if (!layer || layer.kind === "group") return studio.notify("Choose a content, fill, or adjustment layer to clip.", true); const siblings = studio.document.layers.filter(l => (l.parentId || null) === (layer.parentId || null)); if (siblings.indexOf(layer) === 0) return studio.notify("A clipping mask needs a layer below it to clip to.", true); studio.record(); layer.clipped = !layer.clipped; studio.renderAll(); studio.save(); studio.notify(layer.clipped ? `${layer.name} is clipped to the layer below.` : `Released the clipping mask on ${layer.name}.`); },
      "adjustment-layer": () => { const active = studio.activeLayer(); studio.record(); const layer = Studio.normalizeLayer({ id: uid("layer"), name: "Curves Adjustment", kind: "adjustment", parentId: active?.parentId || null }, 0); layer.adjustments.curves.enabled = true; layer.adjustments.curves.points = [[0, 0], [64, 48], [192, 208], [255, 255]]; const index = active ? studio.document.layers.indexOf(active) + 1 : studio.document.layers.length; studio.document.layers.splice(index, 0, layer); studio.document.activeLayerId = layer.id; studio.renderAll(); studio.save(); studio.openAdjustment?.("curves"); studio.notify("Added an adjustment layer. It adjusts every layer below it; edit it in the Adjustments panel."); },
      "fill-layer": () => { const active = studio.activeLayer(); studio.record(); const layer = Studio.normalizeLayer({ id: uid("layer"), name: "Color Fill", kind: "fill", fill: { color: q("drawingFill")?.value || "#7f8c8d" }, parentId: active?.parentId || null }, 0); const index = active ? studio.document.layers.indexOf(active) + 1 : studio.document.layers.length; studio.document.layers.splice(index, 0, layer); studio.document.activeLayerId = layer.id; studio.renderAll(); studio.save(); studio.notify("Added a solid color fill layer (foreground color). Lower its opacity, mask it, or clip it."); },
      rulers: () => { panel.classList.toggle("hideRulers"); drawRulers(); },
      guides: () => { studio.document.showGuides = studio.document.showGuides === false; studio.renderAll(); studio.save(); studio.notify(studio.document.showGuides === false ? "Guides hidden." : "Guides shown."); },
      "clear-guides": () => { studio.record(); studio.document.guides = { horizontal: [], vertical: [] }; studio.renderAll(); studio.save(); },
      history: () => { renderHistory(); q("drawingHistory")?.scrollIntoView({ block: "nearest" }); },
      navigator: () => { const nav = q("drawingNavigator"); if (nav) nav.style.display = nav.style.display === "none" ? "" : "none"; },
      noise: () => studio.openAdjustment?.("noise"),
      distort: () => studio.openAdjustment?.("distort")
    };

    async function layerVia(cut) {
      const sel = requireSelection(), layer = studio.activeLayer();
      if (layer.kind !== "content") throw new Error("Layer via Copy works on a content layer.");
      const { canvas, ctx } = await rasterize({ layer, full: true });
      ctx.globalCompositeOperation = "destination-in"; ctx.drawImage(selectionCanvas(sel), 0, 0);
      studio.record();
      const copy = Studio.normalizeLayer({ id: uid("layer"), name: `${layer.name} ${cut ? "cut" : "copy"}`, parentId: layer.parentId }, 0);
      studio.document.layers.splice(studio.document.layers.indexOf(layer) + 1, 0, copy);
      studio.document.elements.push(imageElement(copy.id, canvas.toDataURL("image/png"), `${layer.name} selection`));
      if (cut) await editLayerMask(layer, c => { c.globalCompositeOperation = "destination-out"; c.drawImage(selectionCanvas(sel), 0, 0); });
      studio.document.activeLayerId = copy.id;
      setSelection(null); studio.renderAll(); studio.save();
      studio.notify(`${cut ? "Cut" : "Copied"} the selection to a new layer.`);
    }

    // ------------------------------------------------------------------
    // Select and Mask / Color Range panel.
    // ------------------------------------------------------------------
    const selectPanel = global.document.createElement("div");
    selectPanel.className = "drawingSelectPanel";
    selectPanel.innerHTML = `<h3 id="drawingSelectPanelTitle">SELECT AND MASK</h3>
<div data-mode="range"><div class="swatch"><input id="drawingRangeColor" type="color" value="#ffffff"> Sample color (or use the Eyedropper, then reopen)</div>
<div class="row"><span>Fuzziness</span><input id="drawingRangeFuzz" type="range" min="1" max="200" value="40"><output id="drawingRangeFuzzValue">40</output></div></div>
<div data-mode="mask"><div class="row"><span>Shift edge</span><input id="drawingMaskShift" type="range" min="-40" max="40" value="0"><output id="drawingMaskShiftValue">0</output></div>
<div class="row"><span>Smooth</span><input id="drawingMaskSmooth" type="range" min="0" max="12" value="0"><output id="drawingMaskSmoothValue">0</output></div>
<div class="row"><span>Feather</span><input id="drawingMaskFeather" type="range" min="0" max="60" value="0"><output id="drawingMaskFeatherValue">0</output></div>
<div class="row"><span>Border</span><input id="drawingMaskBorder" type="range" min="0" max="60" value="0"><output id="drawingMaskBorderValue">0</output></div></div>
<div class="actions"><button type="button" id="drawingSelectApply">APPLY</button><button type="button" id="drawingSelectCancel">CANCEL</button></div>`;
    (panel.querySelector(".drawingStage") || panel).appendChild(selectPanel);
    let panelMode = null, panelBase = null;
    function openPanel(mode) {
      panelMode = mode; panelBase = selection;
      if (mode === "mask" && !selection) return studio.notify("Make a selection first, then use Select and Mask to refine it.", true);
      q("drawingSelectPanelTitle").textContent = mode === "range" ? "COLOR RANGE" : "SELECT AND MASK · MODIFY";
      selectPanel.querySelectorAll("[data-mode]").forEach(node => { node.style.display = node.dataset.mode === mode ? "" : "none"; });
      if (mode === "range") q("drawingRangeColor").value = q("drawingFill")?.value || "#ffffff";
      ["drawingMaskShift", "drawingMaskSmooth", "drawingMaskFeather", "drawingMaskBorder"].forEach(id => { q(id).value = 0; q(`${id}Value`).textContent = "0"; });
      selectPanel.classList.add("open");
      preview();
    }
    let previewTimer = null, rangeCache = null;
    function preview() {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(async () => {
        if (panelMode === "range") {
          if (!rangeCache) rangeCache = await rasterize();
          const hex = q("drawingRangeColor").value, color = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
          setSelection(Sel.colorRangeSelection(rangeCache.pixels, rangeCache.w, rangeCache.h, color, Number(q("drawingRangeFuzz").value)), { remember: false });
        } else if (panelMode === "mask" && panelBase) {
          let next = panelBase;
          const shift = Number(q("drawingMaskShift").value), smooth = Number(q("drawingMaskSmooth").value), feather = Number(q("drawingMaskFeather").value), border = Number(q("drawingMaskBorder").value), s = maskScale();
          if (smooth) next = Sel.smoothSelection(next, smooth * s);
          if (shift) next = Sel.expandSelection(next, shift * s);
          if (border) next = Sel.borderSelection(next, border * s);
          if (feather) next = Sel.featherSelection(next, feather * s);
          setSelection(next, { remember: false });
        }
      }, 60);
    }
    selectPanel.querySelectorAll("input").forEach(input => input.addEventListener("input", () => { const out = q(`${input.id}Value`); if (out) out.textContent = input.value; preview(); }));
    q("drawingSelectApply").addEventListener("click", () => { if (panelBase) lastSelection = panelBase; selectPanel.classList.remove("open"); panelMode = null; rangeCache = null; studio.notify("Selection updated."); });
    q("drawingSelectCancel").addEventListener("click", () => { selectPanel.classList.remove("open"); setSelection(panelBase, { remember: false }); panelMode = null; rangeCache = null; });
    studio.selectColorRange = async (color, fuzziness = 40) => { const r = await rasterize(); setSelection(Sel.colorRangeSelection(r.pixels, r.w, r.h, color, fuzziness)); return selection; };
    studio.modifySelection = ({ expand = 0, smooth = 0, feather = 0, border = 0 } = {}) => { if (!selection) return null; const s = maskScale(); let next = selection; if (smooth) next = Sel.smoothSelection(next, smooth * s); if (expand) next = Sel.expandSelection(next, expand * s); if (border) next = Sel.borderSelection(next, border * s); if (feather) next = Sel.featherSelection(next, feather * s); setSelection(next); return selection; };
    studio.runDrawingCommand = name => commands[name]?.();

    // ------------------------------------------------------------------
    // Layers panel: groups shown as a tree, kind badges, clip markers.
    // ------------------------------------------------------------------
    const originalRenderLayers = studio.renderLayers.bind(studio);
    studio.renderLayers = function renderLayersAsTree(...args) {
      const result = originalRenderLayers(...args);
      const wrap = q("drawingLayers"), items = new Map([...wrap.querySelectorAll(".layerItem")].map(node => [node.dataset.layerId, node]));
      const ordered = [], depthOf = new Map();
      const walk = (parentId, depth) => { for (const layer of studio.document.layers.filter(l => (l.parentId || null) === parentId).reverse()) { depthOf.set(layer.id, depth); ordered.push(layer); if (layer.kind === "group") walk(layer.id, depth + 1); } };
      walk(null, 0);
      for (const layer of ordered) {
        const node = items.get(layer.id);
        if (!node) continue;
        node.style.marginLeft = `${(depthOf.get(layer.id) || 0) * 12}px`;
        node.classList.toggle("clippedLayer", layer.clipped);
        const info = node.querySelector("span");
        if (layer.kind !== "content" && info) {
          const label = { group: "GROUP", adjustment: "ADJUSTMENT", fill: "FILL" }[layer.kind];
          const detail = layer.kind === "group" ? `${studio.document.layers.filter(l => l.parentId === layer.id).length} layer(s)` : layer.kind === "fill" ? layer.fill.color : "affects layers below";
          info.innerHTML = `<i class="layerKind">${label}</i>${detail} · ${String(layer.blendMode).toUpperCase()}${layer.mask?.enabled ? " · MASK" : ""}`;
        }
        wrap.appendChild(node);
      }
      return result;
    };

    // ------------------------------------------------------------------
    // History panel: every undo step, labeled by what changed.
    // ------------------------------------------------------------------
    const layersHeading = [...panel.querySelectorAll("h3,h4")].find(node => /LAYERS/.test(node.textContent));
    const historySection = global.document.createElement("div");
    historySection.innerHTML = `<h4>HISTORY</h4><div class="drawingHistory" id="drawingHistory"></div>`;
    (layersHeading?.parentElement || panel).insertBefore(historySection, layersHeading || null);
    const stamps = new WeakMap();
    const originalRecord = studio.record.bind(studio);
    studio.record = function recordWithTime(...args) { const result = originalRecord(...args); const last = studio.history[studio.history.length - 1]; if (last && typeof last === "object") stamps.set(last, new Date()); return result; };
    function describe(before, after) {
      if (!before || !after) return "Edit";
      if (after.layers.length > before.layers.length) { const added = after.layers.find(l => !before.layers.some(b => b.id === l.id)); return added ? `New ${added.kind === "content" ? "layer" : added.kind} · ${added.name}` : "New layer"; }
      if (after.layers.length < before.layers.length) return after.layers.length === 1 && before.layers.length > 1 ? "Flatten / merge" : "Delete layer";
      if (after.elements.length > before.elements.length) { const added = after.elements[after.elements.length - 1]; return `${{ brush: "Brush stroke", pencil: "Pencil stroke", rect: "Rectangle", ellipse: "Ellipse", text: "Type", image: "Place image", pen: "Path" }[added?.type] || "Add " + (added?.type || "object")}`; }
      if (after.elements.length < before.elements.length) return "Delete";
      if (after.width !== before.width || after.height !== before.height) return "Canvas size";
      const changed = after.layers.find((l, i) => JSON.stringify(l) !== JSON.stringify(before.layers[i]));
      if (changed) { const prev = before.layers.find(l => l.id === changed.id) || {}; if (JSON.stringify(changed.adjustments) !== JSON.stringify(prev.adjustments)) return `Adjust · ${changed.name}`; if (JSON.stringify(changed.mask) !== JSON.stringify(prev.mask)) return `Mask · ${changed.name}`; if (changed.parentId !== prev.parentId) return "Group"; if (changed.clipped !== prev.clipped) return "Clipping mask"; return `Layer · ${changed.name}`; }
      return "Edit object";
    }
    function renderHistory() {
      const list = q("drawingHistory"); if (!list) return;
      const states = [...studio.history, studio.document, ...[...studio.future].reverse()];
      const current = studio.history.length;
      const fmt = date => (date ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
      list.innerHTML = states.map((state, i) => `<button type="button" data-history-index="${i}" class="${i === current ? "current" : i > current ? "future" : ""}">${i === 0 ? "Open" : describe(states[i - 1], state)}<span>${fmt(stamps.get(states[i]))}</span></button>`).join("");
      list.querySelector(".current")?.scrollIntoView({ block: "nearest" });
    }
    q("drawingHistory").addEventListener("click", event => {
      const index = Number(event.target.closest("[data-history-index]")?.dataset.historyIndex);
      if (!Number.isFinite(index)) return;
      let steps = index - studio.history.length;
      while (steps < 0 && studio.history.length) { studio.undo(); steps += 1; }
      while (steps > 0 && studio.future.length) { studio.redo(); steps -= 1; }
    });

    // ------------------------------------------------------------------
    // Rulers and guides.
    // ------------------------------------------------------------------
    const stage = panel.querySelector(".drawingStage");
    const top = global.document.createElement("canvas"), left = global.document.createElement("canvas"), corner = global.document.createElement("div");
    top.className = "drawingRuler top"; left.className = "drawingRuler left"; corner.className = "drawingRulerCorner";
    corner.title = "Rulers (Ctrl+R) · drag from a ruler to place a guide";
    stage.append(top, left, corner);
    function drawRulers() {
      if (panel.classList.contains("hideRulers") || !studio.isOpen()) return;
      const board = studio.artboard.getBoundingClientRect(), dpr = Math.min(2, global.devicePixelRatio || 1);
      for (const [canvas, horizontal] of [[top, true], [left, false]]) {
        const rect = canvas.getBoundingClientRect(); if (!rect.width || !rect.height) continue;
        canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr);
        const ctx = canvas.getContext("2d"); ctx.scale(dpr, dpr); ctx.clearRect(0, 0, rect.width, rect.height);
        ctx.fillStyle = "#0d1316"; ctx.fillRect(0, 0, rect.width, rect.height);
        const zoom = studio.zoom, origin = horizontal ? board.left - rect.left : board.top - rect.top, length = horizontal ? rect.width : rect.height;
        const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
        const step = steps.find(v => v * zoom >= 50) || 5000, minor = step / 5;
        ctx.strokeStyle = "#4a5a61"; ctx.fillStyle = "#7f8f96"; ctx.font = "8px Inter, Arial, sans-serif"; ctx.lineWidth = 1;
        const start = Math.floor(-origin / zoom / minor) * minor, end = (length - origin) / zoom;
        for (let v = start; v <= end; v += minor) {
          const pos = Math.round(origin + v * zoom) + 0.5, major = Math.abs(v / step - Math.round(v / step)) < 1e-6, tick = major ? 10 : 4;
          ctx.beginPath();
          if (horizontal) { ctx.moveTo(pos, 18); ctx.lineTo(pos, 18 - tick); } else { ctx.moveTo(18, pos); ctx.lineTo(18 - tick, pos); }
          ctx.stroke();
          if (major) { if (horizontal) ctx.fillText(String(Math.round(v)), pos + 2, 8); else { ctx.save(); ctx.translate(8, pos - 2); ctx.rotate(-Math.PI / 2); ctx.fillText(String(Math.round(v)), 0, 0); ctx.restore(); } }
        }
      }
    }
    const guideDrag = horizontal => event => {
      event.preventDefault();
      const onUp = up => {
        global.removeEventListener("pointerup", onUp);
        const p = studio.point(up);
        if (p.x <= 0 && p.y <= 0) return;
        studio.record();
        studio.document.guides = studio.document.guides || { horizontal: [], vertical: [] };
        (horizontal ? studio.document.guides.horizontal : studio.document.guides.vertical).push(Math.round(horizontal ? p.y : p.x));
        studio.document.showGuides = true;
        studio.renderAll(); studio.save();
      };
      global.addEventListener("pointerup", onUp);
    };
    top.addEventListener("pointerdown", guideDrag(true));
    left.addEventListener("pointerdown", guideDrag(false));
    const originalApplyTransform = studio.applyTransform.bind(studio);
    studio.applyTransform = function applyTransformWithRulers(...args) { const result = originalApplyTransform(...args); global.requestAnimationFrame?.(drawRulers); return result; };

    // Select › All and Deselect also drive the pixel selection.
    const originalSelectAll = studio.selectAllVisible.bind(studio);
    studio.selectAllVisible = function selectAllWithPixels(...args) { const result = originalSelectAll(...args); commands["select-all"](); studio.selectionRegion = null; studio.renderAll(); return result; };
    q("drawingDeselect")?.addEventListener("click", () => setSelection(null));

    // Keyboard shortcuts that depend on having a pixel selection.
    global.document.addEventListener("keydown", event => {
      if (!studio.isOpen()) return;
      const target = event.target;
      if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
      const key = event.key.toLowerCase(), mod = event.ctrlKey || event.metaKey;
      if (selection && mod && key === "j") { event.preventDefault(); event.stopImmediatePropagation(); commands[event.shiftKey ? "layer-via-cut" : "layer-via-copy"](); }
      else if (selection && !mod && (event.key === "Delete" || event.key === "Backspace") && !studio.selectedId) { event.preventDefault(); event.stopImmediatePropagation(); commands["clear-selection-pixels"](); }
      else if (mod && key === "d" && !event.shiftKey) { setSelection(null); }
    }, true);

    // Menu triggers.
    const triggers = global.document.createElement("div");
    triggers.hidden = true;
    triggers.innerHTML = Object.keys(commands).map(name => `<button type="button" data-drawing-command="${name}"></button>`).join("");
    triggers.addEventListener("click", event => { const name = event.target.closest("[data-drawing-command]")?.getAttribute("data-drawing-command"); if (name) commands[name](); });
    panel.appendChild(triggers);

    const originalRenderAll = studio.renderAll.bind(studio);
    studio.renderAll = function renderAllWithPanels(...args) { const result = originalRenderAll(...args); renderHistory(); if (!studio.artboard.contains(overlay)) studio.artboard.appendChild(overlay); global.requestAnimationFrame?.(drawRulers); return result; };
    renderHistory();
  }

  DrawingStudio.extend(attach);
  global.ContinuumDrawingLayers = { attach };
})(typeof window !== "undefined" ? window : globalThis);
