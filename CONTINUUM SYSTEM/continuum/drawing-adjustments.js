"use strict";
// Drawing Studio: Image › Adjustments panel, Flatten Image, and Merge Visible.
//
// The math lives in studio2d-tools.js (ContinuumStudio2D.Adjustments) so it can
// be unit tested. This module adds the panel UI, binds it to the active layer,
// and registers the commands the studio menus call.
(function continuumDrawingAdjustments(global) {
  const Studio = global.ContinuumStudio2D;
  const DrawingStudio = global.ContinuumDrawingStudio;
  if (!Studio?.Adjustments || !DrawingStudio?.extend) return;
  const A = Studio.Adjustments;
  const clone = value => JSON.parse(JSON.stringify(value));
  const CHANNELS = ["master", "red", "green", "blue"];
  const LEVEL_FIELDS = [["inBlack", "In black", 0, 253], ["gamma", "Gamma", 0.1, 9.99], ["inWhite", "In white", 2, 255], ["outBlack", "Out black", 0, 255], ["outWhite", "Out white", 0, 255]];
  const CURVE_PRESETS = {
    linear: [[0, 0], [255, 255]],
    contrast: [[0, 0], [64, 48], [192, 208], [255, 255]],
    strong: [[0, 0], [64, 36], [192, 220], [255, 255]],
    lighter: [[0, 0], [128, 160], [255, 255]],
    darker: [[0, 0], [128, 96], [255, 255]],
    fade: [[0, 32], [255, 230]]
  };

  const CSS = `
.drawingAdjustments{display:grid;gap:6px;margin:4px 0 8px}
.drawingAdjBlock{border:1px solid rgb(var(--line-rgb));border-radius:6px;padding:6px;background:rgb(var(--bg1-rgb))}
.drawingAdjBlock.on{border-color:rgb(var(--accent-rgb) / 0.5);box-shadow:inset 2px 0 rgb(var(--accent-rgb))}
.drawingAdjBlock.flash{animation:drawingAdjFlash .9s ease}
@keyframes drawingAdjFlash{0%{box-shadow:0 0 0 2px rgb(var(--accent-rgb) / 0.75)}100%{box-shadow:none}}
.drawingAdjHead{display:flex;align-items:center;justify-content:space-between;gap:6px}
.drawingAdjHead label{display:flex;align-items:center;gap:5px;color:var(--soft);font-size:11.5px;font-weight:800;letter-spacing:.08em;margin:0}
.drawingAdjHead input{accent-color:rgb(var(--accent-rgb))}
.drawingAdjHead select{width:auto;border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg0-rgb));color:var(--text);border-radius:5px;padding:3px 4px;font-size:11.5px}
.drawingAdjBody{margin-top:6px}
.drawingAdjGrid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:3px}
.drawingAdjGrid label{display:block;color:var(--muted);font-size:11.5px;margin-bottom:2px;white-space:nowrap}
.drawingAdjGrid input{width:100%;box-sizing:border-box;border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg0-rgb));color:var(--text);border-radius:4px;padding:4px 3px;font-size:11.5px}
.drawingCurveEditor{display:block;width:100%;aspect-ratio:1;background:rgb(var(--bg0-rgb));border:1px solid rgb(var(--line2-rgb));border-radius:5px;touch-action:none;cursor:crosshair}
.drawingCurveEditor .grid{stroke:var(--on-accent);stroke-width:1}
.drawingCurveEditor .hist{fill:var(--muted)}
.drawingCurveEditor .diag{stroke:var(--dim);stroke-dasharray:3 3}
.drawingCurveEditor .curve{fill:none;stroke:rgb(var(--accent-rgb));stroke-width:1.6}
.drawingCurveEditor .pt{fill:var(--on-accent);stroke:rgb(var(--accent-rgb));stroke-width:1.5;cursor:grab}
.drawingCurveEditor .pt.active{fill:rgb(var(--accent-rgb))}
.drawingAdjSlider{display:grid;grid-template-columns:58px minmax(0,1fr) 28px;align-items:center;gap:5px;color:var(--muted);font-size:11.5px;margin-top:3px}
.drawingAdjSlider input{accent-color:rgb(var(--accent-rgb));width:100%}
.drawingAdjSlider output{color:var(--soft);text-align:right;font-size:11.5px}
.drawingAdjNote{color:var(--muted);font-size:11.5px;line-height:1.45;margin-top:4px}
`;

  function sliderRow(id, label, min, max, value) {
    return `<div class="drawingAdjSlider"><span>${label}</span><input id="${id}" type="range" min="${min}" max="${max}" value="${value}"><output id="${id}Value">${value}</output></div>`;
  }

  function panelHtml() {
    return `
<h4 id="drawingAdjustmentsHeading">ADJUSTMENTS · ACTIVE LAYER</h4>
<div class="drawingAdjustments" id="drawingAdjustments">
  <div class="drawingSectionActions" style="grid-template-columns:1fr 1fr 1fr">
    <button id="drawingAutoTone" type="button" title="Stretch each channel to its full range (clips 0.1%)">AUTO TONE</button>
    <button id="drawingAutoColor" type="button" title="Auto Tone plus midtone neutralization of color casts">AUTO COLOR</button>
    <button id="drawingAdjReset" class="drawingDanger" type="button" title="Turn off every adjustment on this layer">RESET</button>
  </div>
  <div class="drawingAdjBlock" data-adjust-block="levels">
    <div class="drawingAdjHead"><label><input id="drawingLevelsEnable" data-adjust-enable="levels" type="checkbox"> LEVELS</label>
      <select id="drawingLevelsChannel" aria-label="Levels channel">${CHANNELS.map(c => `<option value="${c}">${c === "master" ? "RGB" : c.toUpperCase()}</option>`).join("")}</select></div>
    <div class="drawingAdjBody"><div class="drawingAdjGrid">${LEVEL_FIELDS.map(([key, label, min, max]) => `<div><label for="drawingLevels_${key}">${label}</label><input id="drawingLevels_${key}" data-levels-field="${key}" type="number" min="${min}" max="${max}" step="${key === "gamma" ? "0.01" : "1"}"></div>`).join("")}</div></div>
  </div>
  <div class="drawingAdjBlock" data-adjust-block="curves">
    <div class="drawingAdjHead"><label><input id="drawingCurvesEnable" data-adjust-enable="curves" type="checkbox"> CURVES</label>
      <select id="drawingCurvePreset" aria-label="Curve preset"><option value="">Preset…</option><option value="linear">Linear</option><option value="contrast">Increase contrast</option><option value="strong">Strong contrast</option><option value="lighter">Lighter</option><option value="darker">Darker</option><option value="fade">Matte fade</option></select></div>
    <div class="drawingAdjBody"><svg id="drawingCurveEditor" class="drawingCurveEditor" viewBox="0 0 256 256" aria-label="Curve editor"></svg>
      <div class="drawingAdjNote">Click to add a point, drag to shape, double-click a point to remove it. The histogram shows the active layer.</div></div>
  </div>
  <div class="drawingAdjBlock" data-adjust-block="colorBalance">
    <div class="drawingAdjHead"><label><input id="drawingColorBalanceEnable" data-adjust-enable="colorBalance" type="checkbox"> COLOR BALANCE · MIDTONES</label></div>
    <div class="drawingAdjBody">
      ${sliderRow("drawingBalanceCyanRed", "Cyan ↔ Red", -100, 100, 0)}
      ${sliderRow("drawingBalanceMagentaGreen", "Magenta ↔ Green", -100, 100, 0)}
      ${sliderRow("drawingBalanceYellowBlue", "Yellow ↔ Blue", -100, 100, 0)}
    </div>
  </div>
  <div class="drawingAdjBlock" data-adjust-block="tone">
    <label class="drawingCheck"><input id="drawingBlackWhiteEnable" data-adjust-enable="blackWhite" type="checkbox"> Black &amp; White (luminance)</label>
    <label class="drawingCheck"><input id="drawingInvertEnable" data-adjust-enable="invert" type="checkbox"> Invert</label>
    <label class="drawingCheck"><input id="drawingPosterizeEnable" data-adjust-enable="posterize" type="checkbox"> Posterize</label>
    ${sliderRow("drawingPosterizeLevels", "Levels", 2, 32, 4)}
    <label class="drawingCheck"><input id="drawingThresholdEnable" data-adjust-enable="threshold" type="checkbox"> Threshold</label>
    ${sliderRow("drawingThresholdLevel", "Level", 1, 255, 128)}
  </div>
  <div class="drawingAdjBlock" data-adjust-block="noise">
    <div class="drawingAdjHead"><label><input id="drawingNoiseEnable" data-adjust-enable="noise" type="checkbox"> NOISE</label><label><input id="drawingNoiseMono" type="checkbox" checked> MONO</label></div>
    ${sliderRow("drawingNoiseAmount", "Amount", 0, 100, 12)}
  </div>
  <div class="drawingAdjBlock" data-adjust-block="distort">
    <div class="drawingAdjHead"><label><input id="drawingDistortEnable" data-adjust-enable="distort" type="checkbox"> DISTORT</label>
      <select id="drawingDistortKind" aria-label="Distort kind"><option value="ripple">RIPPLE</option><option value="wave">WAVE</option><option value="glass">GLASS</option></select></div>
    ${sliderRow("drawingDistortAmount", "Amount", 0, 200, 12)}
    ${sliderRow("drawingDistortScale", "Size", 2, 400, 40)}
  </div>
  <div class="drawingAdjNote">Non-destructive: adjustments live on the layer, render live, and are kept in SVG and raster exports. Source pixels are never rewritten.</div>
</div>
<h4>MERGE</h4>
<div class="drawingSectionActions">
  <button id="drawingMergeVisible" type="button" title="Combine every visible layer into one new raster layer">MERGE VISIBLE</button>
  <button id="drawingFlattenImage" type="button" title="Flatten the whole document onto one background layer">FLATTEN IMAGE</button>
</div>`;
  }

  function attach(studio) {
    if (studio.__adjustmentsAttached) return;
    studio.__adjustmentsAttached = true;
    const panel = studio.panel;
    const q = id => panel.querySelector(`#${id}`);
    if (!global.document.getElementById("drawingAdjustmentsStyle")) {
      const style = global.document.createElement("style");
      style.id = "drawingAdjustmentsStyle";
      style.textContent = CSS;
      global.document.head.appendChild(style);
    }

    // Insert the panel just before the layer-effect section of the Layers panel.
    const anchor = Array.from(panel.querySelectorAll("h4")).find(node => node.textContent.trim() === "LAYER EFFECT");
    const holder = global.document.createElement("div");
    holder.innerHTML = panelHtml();
    if (anchor) anchor.before(...holder.childNodes);
    else (panel.querySelector(".drawingRight") || panel).append(...holder.childNodes);

    let histogram = null, histogramLayerId = null, activePoint = -1, gestureRecorded = false, dragIndex = -1;

    const layer = () => studio.activeLayer();
    const adjustments = () => { const l = layer(); if (!l) return null; l.adjustments = A.normalizeAdjustments(l.adjustments); return l.adjustments; };
    const commit = () => { studio.renderAll(); studio.save(); };
    // Record one undo step per user gesture rather than per input event.
    const beginGesture = () => { if (!gestureRecorded) { studio.record(); gestureRecorded = true; } };
    const endGesture = () => { gestureRecorded = false; };

    // Render only the active layer, without its own adjustments, so the
    // histogram and Auto Tone/Color see the source tones.
    function layerSourceSvg(target) {
      const saved = studio.document;
      const source = clone(target);
      source.adjustments = A.defaultAdjustments();
      source.visible = true;
      // Render the layer on its own: detach it from any group and clipping base.
      source.parentId = null;
      source.clipped = false;
      studio.document = Object.assign({}, saved, { layers: [source] });
      try {
        const { width, height } = saved;
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${studio.documentSvg(false)}</svg>`;
      } finally { studio.document = saved; }
    }

    async function rasterize(svgSource, maxSide = 512) {
      const { width, height } = studio.document;
      const scale = Math.min(1, maxSide / Math.max(width, height));
      const url = URL.createObjectURL(new Blob([svgSource], { type: "image/svg+xml" }));
      try {
        const image = await studio.loadImageElement(url);
        const canvas = global.document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        return { canvas, context };
      } finally { URL.revokeObjectURL(url); }
    }

    async function layerHistogram(target) {
      const { context, canvas } = await rasterize(layerSourceSvg(target));
      return A.histogram(context.getImageData(0, 0, canvas.width, canvas.height).data);
    }

    async function refreshHistogram() {
      const target = layer();
      if (!target) return;
      histogramLayerId = target.id;
      try { histogram = await layerHistogram(target); } catch (_) { histogram = null; }
      if (histogramLayerId === target.id) renderCurve();
    }

    function renderCurve() {
      const svg = q("drawingCurveEditor"), a = adjustments();
      if (!svg || !a) return;
      const points = a.curves.points, table = A.curveTable(points);
      const y = v => 255 - v;
      let hist = "";
      if (histogram) {
        const counts = histogram.luma, peak = Math.max(1, ...counts.slice(1, 255));
        hist = `<path class="hist" d="M0 256 ${counts.map((count, x) => `L${x} ${256 - Math.min(256, (count / peak) * 220)}`).join(" ")} L255 256 Z"/>`;
      }
      const grid = [64, 128, 192].map(v => `<line class="grid" x1="${v}" y1="0" x2="${v}" y2="256"/><line class="grid" x1="0" y1="${v}" x2="256" y2="${v}"/>`).join("");
      const curve = `<polyline class="curve" points="${table.map((v, x) => `${x},${y(v * 255).toFixed(1)}`).join(" ")}"/>`;
      const dots = points.map(([px, py], index) => `<circle class="pt${index === activePoint ? " active" : ""}" data-curve-index="${index}" cx="${px}" cy="${y(py)}" r="5"/>`).join("");
      svg.innerHTML = `${hist}${grid}<line class="diag" x1="0" y1="256" x2="256" y2="0"/>${curve}${dots}`;
    }

    function sync() {
      const a = adjustments();
      if (!a) return;
      for (const input of panel.querySelectorAll("[data-adjust-enable]")) input.checked = a[input.dataset.adjustEnable].enabled;
      for (const block of panel.querySelectorAll("[data-adjust-block]")) {
        const key = block.dataset.adjustBlock;
        block.classList.toggle("on", key === "tone" ? ["blackWhite", "invert", "posterize", "threshold"].some(k => a[k].enabled) : a[key].enabled);
      }
      const channel = q("drawingLevelsChannel").value || "master";
      for (const input of panel.querySelectorAll("[data-levels-field]")) input.value = a.levels[channel][input.dataset.levelsField];
      const balance = [["drawingBalanceCyanRed", "cyanRed"], ["drawingBalanceMagentaGreen", "magentaGreen"], ["drawingBalanceYellowBlue", "yellowBlue"]];
      for (const [id, key] of balance) { q(id).value = a.colorBalance[key]; q(`${id}Value`).textContent = a.colorBalance[key]; }
      q("drawingPosterizeLevels").value = a.posterize.levels; q("drawingPosterizeLevelsValue").textContent = a.posterize.levels;
      q("drawingThresholdLevel").value = a.threshold.level; q("drawingThresholdLevelValue").textContent = a.threshold.level;
      q("drawingNoiseAmount").value = a.noise.amount; q("drawingNoiseAmountValue").textContent = Math.round(a.noise.amount); q("drawingNoiseMono").checked = a.noise.monochrome;
      q("drawingDistortKind").value = a.distort.kind; q("drawingDistortAmount").value = a.distort.amount; q("drawingDistortAmountValue").textContent = Math.round(a.distort.amount); q("drawingDistortScale").value = a.distort.scale; q("drawingDistortScaleValue").textContent = Math.round(a.distort.scale);
      const active = layer(); if (active) q("drawingAdjustmentsHeading").title = active.kind === "adjustment" ? "Adjustment layer: these settings affect every layer below it." : "These settings affect only this layer.";
      q("drawingAdjustmentsHeading").textContent = `ADJUSTMENTS · ${String(layer()?.name || "ACTIVE LAYER").toUpperCase()}`;
      renderCurve();
      scheduleHistogram();
    }

    // Recompute the histogram when the active layer or its content changes,
    // debounced so painting strokes do not trigger a render per event.
    let histogramSignature = "", histogramTimer = null;
    function contentSignature() {
      const target = layer();
      if (!target) return "";
      const parts = studio.document.elements.filter(e => e.layerId === target.id).map(e => `${e.id}:${e.type}:${(e.href || "").length}:${(e.points || []).length}:${e.x1},${e.y1},${e.x2},${e.y2}:${e.fill || ""}`);
      return `${target.id}|${parts.join(";")}`;
    }
    function scheduleHistogram() {
      const signature = contentSignature();
      if (signature === histogramSignature) return;
      histogramSignature = signature;
      clearTimeout(histogramTimer);
      histogramTimer = setTimeout(refreshHistogram, 350);
    }

    function update(mutator, { gesture = false } = {}) {
      const a = adjustments();
      if (!a) return;
      if (gesture) beginGesture(); else studio.record();
      mutator(a);
      layer().adjustments = A.normalizeAdjustments(a);
      commit();
    }

    // Enable toggles.
    for (const input of panel.querySelectorAll("[data-adjust-enable]")) {
      input.addEventListener("change", () => update(a => { a[input.dataset.adjustEnable].enabled = input.checked; }));
    }

    // Levels.
    q("drawingLevelsChannel").addEventListener("change", sync);
    for (const input of panel.querySelectorAll("[data-levels-field]")) {
      input.addEventListener("change", () => update(a => {
        const channel = q("drawingLevelsChannel").value || "master";
        a.levels[channel][input.dataset.levelsField] = Number(input.value);
        a.levels.enabled = true;
      }));
    }

    // Sliders: one undo step per drag.
    const slider = (id, apply) => {
      q(id).addEventListener("input", () => update(a => apply(a, Number(q(id).value)), { gesture: true }));
      q(id).addEventListener("change", endGesture);
    };
    slider("drawingBalanceCyanRed", (a, v) => { a.colorBalance.cyanRed = v; a.colorBalance.enabled = true; });
    slider("drawingBalanceMagentaGreen", (a, v) => { a.colorBalance.magentaGreen = v; a.colorBalance.enabled = true; });
    slider("drawingBalanceYellowBlue", (a, v) => { a.colorBalance.yellowBlue = v; a.colorBalance.enabled = true; });
    slider("drawingPosterizeLevels", (a, v) => { a.posterize.levels = v; a.posterize.enabled = true; });
    slider("drawingThresholdLevel", (a, v) => { a.threshold.level = v; a.threshold.enabled = true; });
    slider("drawingNoiseAmount", (a, v) => { a.noise.amount = v; a.noise.enabled = true; });
    slider("drawingDistortAmount", (a, v) => { a.distort.amount = v; a.distort.enabled = true; });
    slider("drawingDistortScale", (a, v) => { a.distort.scale = v; a.distort.enabled = true; });
    q("drawingNoiseMono").addEventListener("change", () => update(a => { a.noise.monochrome = q("drawingNoiseMono").checked; a.noise.enabled = true; }));
    q("drawingDistortKind").addEventListener("change", () => update(a => { a.distort.kind = q("drawingDistortKind").value; a.distort.enabled = true; }));

    // Curves editor.
    q("drawingCurvePreset").addEventListener("change", event => {
      const preset = CURVE_PRESETS[event.target.value];
      event.target.value = "";
      if (preset) update(a => { a.curves.points = clone(preset); a.curves.enabled = true; });
    });
    const editor = q("drawingCurveEditor");
    const editorPoint = event => {
      const rect = editor.getBoundingClientRect();
      return [Math.round(Math.max(0, Math.min(255, ((event.clientX - rect.left) / rect.width) * 256))), Math.round(Math.max(0, Math.min(255, 255 - ((event.clientY - rect.top) / rect.height) * 256)))];
    };
    editor.addEventListener("pointerdown", event => {
      const a = adjustments();
      if (!a) return;
      const hit = event.target.closest?.("[data-curve-index]");
      beginGesture();
      if (hit) dragIndex = Number(hit.dataset.curveIndex);
      else {
        const [x, y] = editorPoint(event);
        const points = a.curves.points.filter(p => p[0] !== x);
        points.push([x, y]);
        points.sort((l, r) => l[0] - r[0]);
        a.curves.points = points;
        a.curves.enabled = true;
        dragIndex = points.findIndex(p => p[0] === x);
        commit();
      }
      activePoint = dragIndex;
      editor.setPointerCapture?.(event.pointerId);
      renderCurve();
    });
    editor.addEventListener("pointermove", event => {
      if (dragIndex < 0) return;
      const a = adjustments(), points = a.curves.points;
      let [x, y] = editorPoint(event);
      const lo = dragIndex > 0 ? points[dragIndex - 1][0] + 1 : 0;
      const hi = dragIndex < points.length - 1 ? points[dragIndex + 1][0] - 1 : 255;
      x = Math.max(lo, Math.min(hi, x));
      points[dragIndex] = [x, y];
      a.curves.enabled = true;
      studio.renderAll();
    });
    const finishDrag = () => { if (dragIndex >= 0) { dragIndex = -1; studio.save(); } endGesture(); };
    editor.addEventListener("pointerup", finishDrag);
    editor.addEventListener("pointercancel", finishDrag);
    editor.addEventListener("dblclick", event => {
      const hit = event.target.closest?.("[data-curve-index]");
      if (!hit) return;
      const index = Number(hit.dataset.curveIndex);
      update(a => { if (a.curves.points.length > 2) a.curves.points.splice(index, 1); });
      activePoint = -1;
    });

    // Auto Tone / Auto Color / Reset.
    const auto = async mode => {
      const target = layer();
      if (!target) return;
      try {
        const hist = await layerHistogram(target);
        if (!hist.luma.some(Boolean)) return studio.notify("This layer has no visible pixels to analyze.", true);
        update(a => { a.levels = A.autoLevels(hist, mode); });
        studio.notify(`${mode === "color" ? "Auto Color" : "Auto Tone"} set Levels on ${target.name} (clipping 0.1% of shadows and highlights).`);
      } catch (error) { studio.notify(`Could not analyze this layer: ${error.message || error}`, true); }
    };
    q("drawingAutoTone").addEventListener("click", () => auto("tone"));
    q("drawingAutoColor").addEventListener("click", () => auto("color"));
    q("drawingAdjReset").addEventListener("click", () => update(a => Object.assign(a, A.defaultAdjustments())));

    // Menu entry points: open (enable, reveal, highlight) one adjustment.
    studio.openAdjustment = key => {
      const a = adjustments();
      if (!a) return;
      if (a[key] && !a[key].enabled) update(next => { next[key].enabled = true; });
      const block = panel.querySelector(`[data-adjust-block="${["blackWhite", "invert", "posterize", "threshold"].includes(key) ? "tone" : key}"]`);
      block?.scrollIntoView({ block: "nearest" });
      block?.classList.remove("flash"); void block?.offsetWidth; block?.classList.add("flash");
    };

    // Merge Visible and Flatten Image bake every effect, mask, blend mode,
    // and adjustment into pixels by rendering through the export path.
    async function bake({ visibleOnly }) {
      const { width, height, background } = studio.document;
      const includeBackground = !visibleOnly;
      const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${includeBackground ? `<rect width="100%" height="100%" fill="${String(background).replace(/"/g, "")}"/>` : ""}${studio.documentSvg(false)}</svg>`;
      const { canvas } = await rasterize(source, Math.max(width, height));
      return canvas.toDataURL("image/png");
    }
    const imageElement = (layerId, href, name) => ({ id: `image-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, layerId, type: "image", x1: 0, y1: 0, x2: studio.document.width, y2: studio.document.height, href, sourceDataUrl: href, sourceName: name, smartObject: true, opacity: 1, rotation: 0, flipX: false, flipY: false });

    studio.flattenImage = async () => {
      try {
        const href = await bake({ visibleOnly: false });
        studio.record();
        const base = Studio.normalizeLayer({ id: `layer-${Date.now().toString(36)}`, name: "Background" }, 0);
        studio.document.layers = [base];
        studio.document.elements = [imageElement(base.id, href, "Flattened Image")];
        studio.document.activeLayerId = base.id;
        studio.selectedId = null;
        commit();
        studio.notify("Flattened the document onto one Background layer. Undo restores every layer.");
      } catch (error) { studio.notify(`Flatten failed: ${error.message || error}`, true); }
    };

    studio.mergeVisible = async () => {
      const visible = studio.document.layers.filter(l => l.visible);
      if (visible.length < 2) return studio.notify("Merge Visible needs at least two visible layers.", true);
      try {
        const href = await bake({ visibleOnly: true });
        studio.record();
        const ids = new Set(visible.map(l => l.id));
        const merged = Studio.normalizeLayer({ id: `layer-${Date.now().toString(36)}`, name: "Merged" }, studio.document.layers.length);
        const firstIndex = studio.document.layers.findIndex(l => ids.has(l.id));
        studio.document.layers = studio.document.layers.filter(l => !ids.has(l.id));
        studio.document.layers.splice(firstIndex, 0, merged);
        studio.document.elements = studio.document.elements.filter(e => !ids.has(e.layerId));
        studio.document.elements.push(imageElement(merged.id, href, "Merged Visible"));
        studio.document.activeLayerId = merged.id;
        studio.selectedId = null;
        commit();
        studio.notify(`Merged ${visible.length} visible layers into one. Hidden layers were kept. Undo restores them.`);
      } catch (error) { studio.notify(`Merge Visible failed: ${error.message || error}`, true); }
    };
    q("drawingFlattenImage").addEventListener("click", () => studio.flattenImage());
    q("drawingMergeVisible").addEventListener("click", () => studio.mergeVisible());

    // Hidden triggers so menu commands can open a specific adjustment.
    const triggers = global.document.createElement("div");
    triggers.hidden = true;
    triggers.innerHTML = ["levels", "curves", "colorBalance", "blackWhite", "invert", "posterize", "threshold", "noise", "distort"].map(key => `<button type="button" data-adjust-open="${key}"></button>`).join("");
    panel.appendChild(triggers);
    triggers.addEventListener("click", event => { const key = event.target.closest("[data-adjust-open]")?.dataset.adjustOpen; if (key) studio.openAdjustment(key); });

    // Keep the panel in step with the active layer and with undo/redo.
    const renderAll = studio.renderAll.bind(studio);
    studio.renderAll = function renderAllWithAdjustments(...args) {
      const result = renderAll(...args);
      if (dragIndex < 0) sync();
      return result;
    };
    sync();
  }

  DrawingStudio.extend(attach);
  global.ContinuumDrawingAdjustments = { attach, CURVE_PRESETS };
})(typeof window !== "undefined" ? window : globalThis);
