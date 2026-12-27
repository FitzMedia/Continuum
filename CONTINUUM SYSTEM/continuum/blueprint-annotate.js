"use strict";
// Blueprint studio: AutoCAD-style dimensions and annotations, zoom/pan, and
// vector PDF / plot output.
//
// Annotations live in sheet coordinates on top of the generated orthographic
// sheet. Dimension values are measured live from the drawing scale, so they
// always report true model units (and stay "relative" until scale is
// confirmed, matching the sheet's own truth labeling). Annotations are part
// of SVG, PDF, and plot output.
(function continuumBlueprintAnnotate(global) {
  const Studio = global.ContinuumBlueprintStudio;
  const Pdf = global.ContinuumSvgPdf;
  if (!Studio?.extend || !Pdf) return;

  const INK = "#ffd27a", SELECTED = "#ff8f6b";
  const TOOLS = {
    select: { label: "SELECT", points: 0, hint: "Click an annotation to select it. Delete removes it. Drag with the middle button or Space to pan; wheel zooms." },
    linear: { label: "LINEAR", points: 3, hint: "Linear: click two points, then place the dimension line (above/below = horizontal, left/right = vertical)." },
    aligned: { label: "ALIGNED", points: 3, hint: "Aligned: click two points, then the offset of the dimension line." },
    angular: { label: "ANGULAR", points: 3, hint: "Angular: click the vertex, then a point on each side." },
    radius: { label: "RADIUS", points: 2, hint: "Radius: click the center, then a point on the rim." },
    diameter: { label: "DIAMETER", points: 2, hint: "Diameter: click the center, then a point on the rim." },
    text: { label: "TEXT", points: 1, hint: "Text: type the note in the box, then click where it goes." },
    leader: { label: "LEADER", points: 2, hint: "Leader: type the note, click the arrow tip, then where the note sits." },
    measure: { label: "MEASURE", points: 2, hint: "Measure: click two points to read the true distance (nothing is added to the sheet)." }
  };
  const CSS = `
.blueprintAnnotateBar{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:0 0 8px;padding:5px;border:1px solid rgb(var(--accent-rgb) / 0.22);border-radius:8px;background:rgb(var(--bg2-rgb))}
.blueprintAnnotateBar button{border:1px solid rgb(var(--accent-rgb));background:rgb(var(--bg3-rgb));color:var(--text);border-radius:5px;padding:5px 7px;font-size:11.5px;font-weight:800;letter-spacing:.05em}
.blueprintAnnotateBar button.active{border-color:rgb(var(--warn-rgb));color:rgb(var(--warn-rgb));background:rgb(var(--bg3-rgb))}
.blueprintAnnotateBar button:disabled{opacity:.4}
.blueprintAnnotateBar .sep{width:1px;align-self:stretch;background:rgb(var(--accent-rgb) / 0.22);margin:0 3px}
.blueprintAnnotateBar input[type=text]{width:130px;border:1px solid rgb(var(--accent-rgb));background:rgb(var(--bg1-rgb));color:var(--text);border-radius:5px;padding:5px;font-size:11.5px}
.blueprintAnnotateBar label{display:flex;align-items:center;gap:4px;color:rgb(var(--accent-rgb));font-size:11.5px}
.blueprintAnnotateHint{flex-basis:100%;color:rgb(var(--accent-rgb));font-size:11.5px;line-height:1.4;padding:2px 3px 0}
.blueprintPreview.annotating{overflow:hidden}
.blueprintSheet.annotating svg{cursor:crosshair}
.blueprintSheet{transform-origin:0 0}
`;

  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const fmt = v => Number(v.toFixed(2));
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));

  function arrow(tip, from, size = 7) {
    const d = [tip[0] - from[0], tip[1] - from[1]], l = Math.hypot(d[0], d[1]) || 1, u = [d[0] / l, d[1] / l], n = [-u[1], u[0]];
    const base = [tip[0] - u[0] * size, tip[1] - u[1] * size];
    return `<polygon points="${fmt(tip[0])},${fmt(tip[1])} ${fmt(base[0] + n[0] * size * 0.32)},${fmt(base[1] + n[1] * size * 0.32)} ${fmt(base[0] - n[0] * size * 0.32)},${fmt(base[1] - n[1] * size * 0.32)}" fill="currentColor" stroke="none"/>`;
  }
  const line = (a, b) => `<line x1="${fmt(a[0])}" y1="${fmt(a[1])}" x2="${fmt(b[0])}" y2="${fmt(b[1])}"/>`;
  // Readable rotation: never upside down.
  const readable = angle => { let a = angle; while (a > 90) a -= 180; while (a <= -90) a += 180; return a; };
  const label = (at, text, angle = 0, anchor = "middle") => `<text x="${fmt(at[0])}" y="${fmt(at[1])}" font-size="11" font-weight="700" text-anchor="${anchor}" fill="currentColor" stroke="none"${angle ? ` transform="rotate(${fmt(angle)} ${fmt(at[0])} ${fmt(at[1])})"` : ""}>${esc(text)}</text>`;

  // Geometry for one annotation: { svg, segments } in sheet units. `measure`
  // turns a sheet distance into a labeled model value.
  function annotationGeometry(a, measure) {
    const [p1, p2, p3] = a.points, parts = [], segments = [];
    const seg = (x, y) => { parts.push(line(x, y)); segments.push([x, y]); };
    if (a.type === "linear" || a.type === "aligned") {
      let d1, d2, value;
      if (a.type === "linear") {
        const horizontal = p3[1] < Math.min(p1[1], p2[1]) || p3[1] > Math.max(p1[1], p2[1]);
        if (horizontal) { d1 = [p1[0], p3[1]]; d2 = [p2[0], p3[1]]; value = Math.abs(p2[0] - p1[0]); }
        else { d1 = [p3[0], p1[1]]; d2 = [p3[0], p2[1]]; value = Math.abs(p2[1] - p1[1]); }
      } else {
        const d = [p2[0] - p1[0], p2[1] - p1[1]], l = Math.hypot(d[0], d[1]) || 1, n = [-d[1] / l, d[0] / l];
        const off = (p3[0] - p1[0]) * n[0] + (p3[1] - p1[1]) * n[1];
        d1 = [p1[0] + n[0] * off, p1[1] + n[1] * off]; d2 = [p2[0] + n[0] * off, p2[1] + n[1] * off]; value = l;
      }
      seg(p1, d1); seg(p2, d2); seg(d1, d2);
      parts.push(arrow(d1, d2), arrow(d2, d1));
      const mid = [(d1[0] + d2[0]) / 2, (d1[1] + d2[1]) / 2], angle = readable(Math.atan2(d2[1] - d1[1], d2[0] - d1[0]) * 180 / Math.PI);
      const t = angle * Math.PI / 180, above = [mid[0] + Math.sin(t) * 5, mid[1] - Math.cos(t) * 5];
      parts.push(label(above, measure(value), angle));
      return { svg: parts.join(""), segments, value };
    }
    if (a.type === "angular") {
      const r = Math.max(14, Math.min(dist(p1, p2), dist(p1, p3)) * 0.55);
      const a1 = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]), a2 = Math.atan2(p3[1] - p1[1], p3[0] - p1[0]);
      let sweep = a2 - a1; while (sweep > Math.PI) sweep -= 2 * Math.PI; while (sweep < -Math.PI) sweep += 2 * Math.PI;
      seg(p1, p2); seg(p1, p3);
      const pts = Array.from({ length: 33 }, (_, i) => { const t = a1 + sweep * i / 32; return [p1[0] + Math.cos(t) * r, p1[1] + Math.sin(t) * r]; });
      parts.push(`<polyline points="${pts.map(p => `${fmt(p[0])},${fmt(p[1])}`).join(" ")}" fill="none"/>`);
      for (let i = 0; i < pts.length - 1; i += 1) segments.push([pts[i], pts[i + 1]]);
      const degrees = Math.abs(sweep) * 180 / Math.PI, mid = a1 + sweep / 2;
      parts.push(label([p1[0] + Math.cos(mid) * (r + 12), p1[1] + Math.sin(mid) * (r + 12) + 4], `${degrees.toFixed(1)}°`));
      return { svg: parts.join(""), segments, value: degrees };
    }
    if (a.type === "radius" || a.type === "diameter") {
      const r = dist(p1, p2), d = [(p2[0] - p1[0]) / (r || 1), (p2[1] - p1[1]) / (r || 1)];
      const start = a.type === "diameter" ? [p1[0] - d[0] * r, p1[1] - d[1] * r] : p1;
      seg(start, p2); parts.push(arrow(p2, start));
      if (a.type === "diameter") parts.push(arrow(start, p2));
      parts.push(`<circle cx="${fmt(p1[0])}" cy="${fmt(p1[1])}" r="1.6" fill="currentColor" stroke="none"/>`);
      const angle = readable(Math.atan2(d[1], d[0]) * 180 / Math.PI), mid = [(start[0] + p2[0]) / 2, (start[1] + p2[1]) / 2], t = angle * Math.PI / 180;
      parts.push(label([mid[0] + Math.sin(t) * 5, mid[1] - Math.cos(t) * 5], `${a.type === "radius" ? "R" : "Ø"} ${measure(a.type === "radius" ? r : 2 * r)}`, angle));
      return { svg: parts.join(""), segments, value: a.type === "radius" ? r : 2 * r };
    }
    if (a.type === "leader") {
      seg(p1, p2); parts.push(arrow(p1, p2));
      const right = p2[0] >= p1[0], shelf = [p2[0] + (right ? 10 : -10), p2[1]];
      seg(p2, shelf);
      parts.push(label([shelf[0] + (right ? 3 : -3), p2[1] + 4], a.text || "NOTE", 0, right ? "start" : "end"));
      return { svg: parts.join(""), segments };
    }
    if (a.type === "text") {
      const width = Pdf.textWidth(a.text || "NOTE", 11, true);
      segments.push([[p1[0], p1[1] - 6], [p1[0] + width, p1[1] - 6]]);
      parts.push(label(p1, a.text || "NOTE", 0, "start"));
      return { svg: parts.join(""), segments };
    }
    return { svg: "", segments };
  }

  function segmentDistance(p, [a, b]) {
    const ab = [b[0] - a[0], b[1] - a[1]], den = ab[0] * ab[0] + ab[1] * ab[1] || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / den));
    return dist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]);
  }

  function attach(studio) {
    if (studio.__annotateAttached) return;
    studio.__annotateAttached = true;
    const panel = studio.panel;
    const q = id => panel.querySelector(`#${id}`);
    if (!global.document.getElementById("blueprintAnnotateStyle")) {
      const style = global.document.createElement("style");
      style.id = "blueprintAnnotateStyle"; style.textContent = CSS;
      global.document.head.appendChild(style);
    }
    const sheet = q("blueprintSheet"), preview = sheet.closest(".blueprintPreview") || sheet.parentElement;
    const bar = global.document.createElement("div");
    bar.className = "blueprintAnnotateBar";
    bar.innerHTML = `${Object.entries(TOOLS).map(([key, tool]) => `<button type="button" data-blueprint-tool="${key}">${tool.label}</button>`).join("")}
<span class="sep"></span><input id="blueprintNoteText" type="text" value="NOTE" aria-label="Annotation text" title="Text used by TEXT and LEADER">
<span class="sep"></span><button type="button" id="blueprintUndo" disabled>UNDO</button><button type="button" id="blueprintRedo" disabled>REDO</button><button type="button" id="blueprintDeleteAnnotation" disabled>DELETE</button>
<span class="sep"></span><button type="button" id="blueprintZoomExtents" title="Zoom Extents">ZOOM EXTENTS</button>
<span class="sep"></span><label><input id="blueprintMonochrome" type="checkbox" checked> MONOCHROME</label><button type="button" id="blueprintExportPdf">EXPORT PDF</button><button type="button" id="blueprintPlot">PLOT / PRINT</button>
<div class="blueprintAnnotateHint" id="blueprintAnnotateHint">${TOOLS.select.hint}</div>`;
    preview.insertBefore(bar, sheet);

    let annotations = [], undo = [], redo = [], tool = "select", pending = [], selectedId = null, baseSvg = "", cursor = null;
    let view = { scale: 1, x: 0, y: 0 }, panning = null, spaceDown = false;

    const modelScale = () => Number(studio.lastData?.result?.modelScale) || 0;
    const measure = sheetDistance => {
      const scale = modelScale();
      if (!scale) return fmt(sheetDistance);
      const settings = studio.lastData?.settings || {};
      return studio.valueText(sheetDistance / scale, settings.units || "mm", settings.confirmed !== false);
    };

    const record = () => { undo.push(JSON.stringify(annotations)); if (undo.length > 200) undo.shift(); redo = []; };
    function compose(previewOnly = null) {
      if (!baseSvg) return "";
      const items = annotations.map(a => {
        const g = annotationGeometry(a, measure);
        const color = a.id === selectedId ? SELECTED : INK;
        // Resolve currentColor here so every SVG consumer (and the PDF writer) sees a real color.
        return `<g data-annotation-id="${esc(a.id)}" stroke="${color}" stroke-width="1.1" fill="none">${g.svg.replace(/currentColor/g, color)}</g>`;
      }).join("");
      const ghost = previewOnly ? `<g stroke="${INK}" stroke-width="1" fill="none" opacity="0.6">${annotationGeometry(previewOnly, measure).svg.replace(/currentColor/g, INK)}</g>` : "";
      return baseSvg.replace(/<\/svg>\s*$/, `<g id="blueprintAnnotations" font-family="Arial,sans-serif">${items}${ghost}</g></svg>`);
    }
    function render(ghost = null) {
      if (!baseSvg) return;
      // The exported drawing always includes annotations (never the ghost).
      studio.svg = compose();
      sheet.innerHTML = ghost ? compose(ghost) : studio.svg;
      applyView();
      q("blueprintUndo").disabled = !undo.length;
      q("blueprintRedo").disabled = !redo.length;
      q("blueprintDeleteAnnotation").disabled = !selectedId;
    }
    function applyView() { sheet.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`; }

    // Keep annotations through regeneration (units, scope, scale changes).
    const originalGenerate = studio.generate.bind(studio);
    studio.generate = function generateWithAnnotations(...args) {
      const result = originalGenerate(...args);
      if (studio.svg && !studio.svg.includes('id="blueprintAnnotations"')) baseSvg = studio.svg;
      render();
      return result;
    };

    // Snap targets: endpoints of the projected model edges.
    function snapTargets() {
      const svg = sheet.querySelector("svg");
      if (!svg) return [];
      const out = [];
      for (const node of svg.querySelectorAll("g[stroke='#d9f1ff'] line")) {
        out.push([Number(node.getAttribute("x1")), Number(node.getAttribute("y1"))], [Number(node.getAttribute("x2")), Number(node.getAttribute("y2"))]);
      }
      return out;
    }
    function sheetPoint(event, snap = true) {
      const svg = sheet.querySelector("svg");
      if (!svg) return null;
      const point = svg.createSVGPoint(); point.x = event.clientX; point.y = event.clientY;
      const local = point.matrixTransform(svg.getScreenCTM().inverse());
      let p = [local.x, local.y];
      if (snap && !event.altKey) {
        const ctm = svg.getScreenCTM(), pixels = 9 / (ctm?.a || 1);
        let best = null, bestD = pixels;
        for (const t of snapTargets()) { const d = dist(p, t); if (d < bestD) { bestD = d; best = t; } }
        if (best) p = best.slice();
      }
      return p;
    }

    function setTool(next) {
      tool = TOOLS[next] ? next : "select";
      pending = [];
      bar.querySelectorAll("[data-blueprint-tool]").forEach(button => button.classList.toggle("active", button.dataset.blueprintTool === tool));
      sheet.classList.toggle("annotating", tool !== "select");
      q("blueprintAnnotateHint").textContent = TOOLS[tool].hint;
      render();
    }
    studio.setBlueprintTool = setTool;

    function finish(points) {
      if (tool === "measure") {
        const scale = modelScale();
        studio.notify(`Distance: ${measure(dist(points[0], points[1]))}${scale ? "" : " (sheet units)"} · ΔX ${measure(Math.abs(points[1][0] - points[0][0]))} · ΔY ${measure(Math.abs(points[1][1] - points[0][1]))}`);
        return;
      }
      record();
      const note = (q("blueprintNoteText").value || "NOTE").trim() || "NOTE";
      annotations.push({ id: `ann-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, type: tool, points, text: ["text", "leader"].includes(tool) ? note : undefined });
      selectedId = null;
      render();
    }

    sheet.addEventListener("pointerdown", event => {
      if (!baseSvg) return;
      if (event.button === 1 || spaceDown) { panning = { x: event.clientX, y: event.clientY, view: { ...view } }; sheet.setPointerCapture?.(event.pointerId); event.preventDefault(); return; }
      if (event.button !== 0) return;
      const p = sheetPoint(event, tool !== "select");
      if (!p) return;
      if (tool === "select") {
        let best = null, bestD = 6;
        for (const a of annotations) for (const s of annotationGeometry(a, measure).segments) { const d = segmentDistance(p, s); if (d < bestD) { bestD = d; best = a.id; } }
        selectedId = best;
        render();
        return;
      }
      pending.push(p);
      if (pending.length >= TOOLS[tool].points) { const points = pending; pending = []; finish(points); }
      else render(ghostFor());
    });
    function ghostFor() {
      if (!pending.length || !cursor) return null;
      const need = TOOLS[tool].points, pts = [...pending, cursor];
      if (tool === "linear" || tool === "aligned") return pts.length >= 3 ? { type: tool, points: pts } : pts.length === 2 ? { type: "aligned", points: [pts[0], pts[1], pts[1]] } : null;
      if (pts.length < need) return null;
      return { type: tool === "measure" ? "aligned" : tool, points: tool === "measure" ? [pts[0], pts[1], pts[1]] : pts, text: q("blueprintNoteText").value };
    }
    sheet.addEventListener("pointermove", event => {
      if (panning) { view.x = panning.view.x + (event.clientX - panning.x); view.y = panning.view.y + (event.clientY - panning.y); applyView(); return; }
      if (tool === "select" || !pending.length) return;
      cursor = sheetPoint(event, true);
      render(ghostFor());
    });
    const endPan = () => { panning = null; };
    sheet.addEventListener("pointerup", endPan);
    sheet.addEventListener("pointercancel", endPan);
    preview.addEventListener("wheel", event => {
      if (!baseSvg) return;
      event.preventDefault();
      const rect = preview.getBoundingClientRect(), mx = event.clientX - rect.left - sheet.offsetLeft, my = event.clientY - rect.top - sheet.offsetTop;
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15, next = Math.max(0.25, Math.min(12, view.scale * factor));
      view.x = mx - (mx - view.x) * (next / view.scale); view.y = my - (my - view.y) * (next / view.scale); view.scale = next;
      applyView();
    }, { passive: false });
    studio.zoomExtents = () => { view = { scale: 1, x: 0, y: 0 }; applyView(); };

    const deleteSelected = () => { if (!selectedId) return; record(); annotations = annotations.filter(a => a.id !== selectedId); selectedId = null; render(); };
    studio.undoAnnotation = () => { if (!undo.length) return; redo.push(JSON.stringify(annotations)); annotations = JSON.parse(undo.pop()); selectedId = null; render(); };
    studio.redoAnnotation = () => { if (!redo.length) return; undo.push(JSON.stringify(annotations)); annotations = JSON.parse(redo.pop()); selectedId = null; render(); };
    studio.annotations = () => JSON.parse(JSON.stringify(annotations));

    function pdfBytes() {
      if (!studio.svg) throw new Error("Generate a blueprint first.");
      return Pdf.svgToPdf(studio.svg, { monochrome: q("blueprintMonochrome").checked, title: studio.lastData?.settings?.name || "Continuum Blueprint" });
    }
    const fileStem = () => String(studio.lastData?.settings?.name || "continuum-blueprint").replace(/[^A-Za-z0-9 _.-]+/g, "").trim() || "continuum-blueprint";
    studio.exportPdf = () => {
      try {
        studio.download(new Blob([pdfBytes()], { type: "application/pdf" }), `${fileStem()}.pdf`);
        const ratio = studio.lastData?.result?.ratio;
        studio.notify(`Vector PDF exported on a 420 × 270 mm sheet${ratio && ratio !== "RELATIVE" ? ` at ${ratio}` : ""}. Print at 100% (actual size) to keep the scale.`);
      } catch (error) { studio.notify(error.message || String(error), true); }
    };
    studio.plot = () => {
      try {
        const url = URL.createObjectURL(new Blob([pdfBytes()], { type: "application/pdf" }));
        const win = global.open(url, "_blank");
        if (!win) studio.download(new Blob([pdfBytes()], { type: "application/pdf" }), `${fileStem()}.pdf`);
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        studio.notify(win ? "Plot opened as a PDF. Print at 100% / actual size on A3 landscape or larger." : "Pop-ups are blocked, so the plot was downloaded as a PDF instead.");
      } catch (error) { studio.notify(error.message || String(error), true); }
    };

    bar.querySelectorAll("[data-blueprint-tool]").forEach(button => button.addEventListener("click", () => setTool(button.dataset.blueprintTool)));
    q("blueprintUndo").addEventListener("click", () => studio.undoAnnotation());
    q("blueprintRedo").addEventListener("click", () => studio.redoAnnotation());
    q("blueprintDeleteAnnotation").addEventListener("click", deleteSelected);
    q("blueprintZoomExtents").addEventListener("click", () => studio.zoomExtents());
    q("blueprintExportPdf").addEventListener("click", () => studio.exportPdf());
    q("blueprintPlot").addEventListener("click", () => studio.plot());

    const isOpen = () => panel.getAttribute("aria-hidden") !== "true" && panel.classList.contains("open");
    global.document.addEventListener("keydown", event => {
      if (!isOpen()) return;
      const target = event.target;
      if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
      if (event.key === " ") { spaceDown = true; return; }
      if (event.key === "Escape") { pending = []; setTool("select"); return; }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) { event.preventDefault(); deleteSelected(); return; }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? studio.redoAnnotation() : studio.undoAnnotation(); }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") { event.preventDefault(); studio.redoAnnotation(); }
    });
    global.document.addEventListener("keyup", event => { if (event.key === " ") spaceDown = false; });

    // Hidden menu triggers.
    const triggers = global.document.createElement("div");
    triggers.hidden = true;
    const commands = { "export-pdf": () => studio.exportPdf(), plot: () => studio.plot(), undo: () => studio.undoAnnotation(), redo: () => studio.redoAnnotation(), "zoom-extents": () => studio.zoomExtents(), pan: () => studio.notify("Pan: drag with the middle mouse button, or hold Space and drag. The wheel zooms around the cursor."), delete: deleteSelected };
    for (const key of Object.keys(TOOLS)) commands[`tool-${key}`] = () => setTool(key);
    triggers.innerHTML = Object.keys(commands).map(name => `<button type="button" data-blueprint-command="${name}"></button>`).join("");
    triggers.addEventListener("click", event => { const name = event.target.closest("[data-blueprint-command]")?.getAttribute("data-blueprint-command"); if (name) commands[name](); });
    panel.appendChild(triggers);
    setTool("select");
  }

  Studio.extend(attach);
  global.ContinuumBlueprintAnnotate = { attach, annotationGeometry };
})(typeof window !== "undefined" ? window : globalThis);
