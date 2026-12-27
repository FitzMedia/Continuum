"use strict";
/*
 * Opens PSD and PSB files in Draw with their layers, groups, masks, clipping,
 * blend modes and opacity. Reading is done by psd-reader.js; this file turns
 * the result into a Draw document, and gives the picture studios a flat copy.
 *
 * What Draw cannot show (adjustment layers, layer effects, gradient and
 * pattern fills, shape outlines) is listed to the owner, never dropped
 * silently, and the saved flat picture comes along as a hidden top layer.
 */
(function (global) {
  const doc = global.document, reader = () => global.ContinuumPsdReader;
  const uid = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const isPsd = file => reader().isPsd(file?.name) || /photoshop/i.test(file?.type || "");
  const LIMIT = 300e6; // total layer pixels before only the flat picture is opened

  function canvas(width, height) {
    const out = doc.createElement("canvas"); out.width = Math.max(1, width); out.height = Math.max(1, height);
    const ctx = out.getContext("2d"); if (!ctx) throw new Error("This picture is too big for the browser to open.");
    return { out, ctx };
  }
  const asPng = surface => new Promise((resolve, reject) => surface.toBlob(blob => {
    if (!blob) return reject(new Error("This picture is too big for the browser to open."));
    const file = new FileReader(); file.onload = () => resolve({ url: file.result, blob }); file.onerror = () => reject(new Error("A layer could not be prepared.")); file.readAsDataURL(blob);
  }, "image/png"));
  function paint(pixels) { const { out, ctx } = canvas(pixels.width, pixels.height); ctx.putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0); return out; }

  // White where the outline shows, black where it hides.
  function paintPath(path, width, height) {
    const { out, ctx } = canvas(width, height), at = ([x, y]) => [x * width, y * height];
    if (path.shapes[0]?.op === 2) ctx.fillRect(0, 0, width, height); // starts by cutting away
    const joined = []; for (const shape of path.shapes) { if (shape.op === -1 && joined.length) joined[joined.length - 1].push(shape); else joined.push([shape]); }
    for (const group of joined) {
      const line = new Path2D();
      for (const { knots, closed } of group) {
        if (knots.length < 2) continue;
        line.moveTo(...at(knots[0].at));
        for (let i = 1; i <= (closed ? knots.length : knots.length - 1); i += 1) { const a = knots[i - 1], b = knots[i % knots.length]; line.bezierCurveTo(...at(a.out), ...at(b.in), ...at(b.at)); }
        line.closePath();
      }
      ctx.globalCompositeOperation = { 0: "xor", 2: "destination-out", 3: "destination-in" }[group[0].op] || "source-over"; ctx.fill(line, "evenodd");
    }
    ctx.globalCompositeOperation = path.inverted ? "source-out" : "source-in"; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "destination-over"; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, width, height);
    return out;
  }
  async function paintMask(psd, layer) {
    const mask = await psd.mask(layer), path = layer.path && !layer.path.disabled ? layer.path : null;
    if (!mask && !path) return null;
    // A "rendered" mask is the outline already drawn, before softness and strength.
    const settled = Boolean(mask?.rendered && mask.data), m = layer.mask;
    const soft = !m ? null : settled ? { feather: m.pathFeather, density: m.pathDensity } : m;
    const { out, ctx } = canvas(psd.width, psd.height);
    ctx.fillStyle = mask ? `rgb(${mask.base},${mask.base},${mask.base})` : "#fff"; ctx.fillRect(0, 0, psd.width, psd.height);
    if (mask?.data) {
      const grey = new Uint8ClampedArray(mask.width * mask.height * 4);
      for (let i = 0, o = 0; i < mask.data.length; i += 1, o += 4) { grey[o] = grey[o + 1] = grey[o + 2] = mask.data[i]; grey[o + 3] = 255; }
      if (soft?.feather) ctx.filter = `blur(${soft.feather}px)`;
      ctx.drawImage(paint({ width: mask.width, height: mask.height, data: grey }), mask.left, mask.top); ctx.filter = "none";
    }
    if (soft && soft.density < 1) { ctx.fillStyle = `rgba(255,255,255,${1 - soft.density})`; ctx.fillRect(0, 0, psd.width, psd.height); }
    if (path && !settled) {
      const shape = canvas(psd.width, psd.height); if (soft?.pathFeather) shape.ctx.filter = `blur(${soft.pathFeather}px)`;
      shape.ctx.drawImage(paintPath(path, psd.width, psd.height), 0, 0); shape.ctx.filter = "none";
      if (soft && soft.pathDensity < 1) { shape.ctx.fillStyle = `rgba(255,255,255,${1 - soft.pathDensity})`; shape.ctx.fillRect(0, 0, psd.width, psd.height); }
      ctx.globalCompositeOperation = "multiply"; ctx.drawImage(shape.out, 0, 0);
    }
    return (await asPng(out)).url;
  }

  // PSD bytes to a Draw document plus plain notes about what did not carry over.
  async function toDocument(buffer, name, progress = () => {}) {
    const Studio = global.ContinuumStudio2D, psd = reader().readPsd(buffer);
    const layers = [], elements = [], missed = new Map(), miss = what => missed.set(what, (missed.get(what) || 0) + 1), notes = [];
    const list = []; (function walk(rows) { for (const row of rows) { list.push(row); if (row.children) walk(row.children); } })(psd.layers);
    const picture = (layer, pixels, url) => elements.push({ id: uid("image"), layerId: layer.id, type: "image", x1: pixels.left, y1: pixels.top, x2: pixels.left + pixels.width, y2: pixels.top + pixels.height, href: url, sourceName: name, smartObject: true, opacity: 1, rotation: 0, flipX: false, flipY: false });
    const tooMuch = list.reduce((sum, row) => sum + row.width * row.height, 0) > LIMIT;
    if (tooMuch && psd.hasFlattened) notes.push("It has more layers than fit in memory, so only the flat picture was opened.");
    let done = 0;
    const add = async (rows, parentId) => {
      for (const row of rows) {
        progress(done += 1, list.length);
        if (row.kind === "adjustment") { miss("adjustment layer"); continue; }
        const layer = { id: uid("layer"), name: row.name || "Layer", visible: row.visible, opacity: row.opacity * row.fillOpacity, blendMode: row.blendMode, clipped: row.clipped, parentId, kind: row.children ? "group" : "content" };
        if (!row.blendExact) miss("blend mode shown with the closest match");
        if (row.effects) miss("layer effect");
        if (row.stroke) miss("shape outline");
        if (row.clipApart && rows[rows.indexOf(row) + 1]?.clipped && (row.blendMode !== "normal" || row.opacity * row.fillOpacity < 1)) miss("clipped layer mixed a different way");
        if (row.artboard) miss("artboard background");
        if (row.knockout) miss("knockout effect");
        if (row.text) miss("text layer turned into a picture");
        const pixels = row.children ? null : await psd.pixels(row);
        if (pixels) picture(layer, pixels, (await asPng(paint(pixels))).url);
        else if (row.kind === "color" && row.color) { layer.kind = "fill"; layer.fill = { color: "#" + row.color.map(n => n.toString(16).padStart(2, "0")).join("") }; }
        else if (row.kind === "gradient" || row.kind === "pattern") miss(`${row.kind} fill`);
        // Shapes are normally saved already cut to their outline. A solid block means it still has to be cut.
        const cut = pixels && row.path && row.kind !== "pixels" && (() => { for (let i = 3; i < pixels.data.length; i += 4) if (pixels.data[i] < 255) return true; return false; })();
        const raster = await paintMask(psd, cut ? { ...row, path: null } : row);
        if (raster) layer.mask = { enabled: true, invert: false, strokes: [], raster };
        layers.push(layer);
        if (row.children) await add(row.children, layer.id);
      }
    };
    if (!(tooMuch && psd.hasFlattened)) await add(psd.layers, null);
    const changed = [...missed.keys()].some(what => !what.startsWith("text"));
    if (!layers.length || changed) {
      const flat = await psd.flattened();
      if (flat) { const only = !layers.length, layer = { id: uid("layer"), name: only ? "Picture" : "Original look (flat copy)", visible: only, opacity: 1, blendMode: "normal", kind: "content", parentId: null }; layers.push(layer); picture(layer, flat, (await asPng(paint(flat))).url); }
      else if (!layers.length) throw new Error("There is nothing in this PSD that Continuum can show.");
    }
    if (psd.mode === 4 || psd.mode === 9 || (psd.profile === "other" && psd.mode === 3)) notes.push(`Its colors were converted from ${psd.mode === 3 ? "another color profile" : psd.modeName}, so they may look slightly different.`);
    if (psd.depth > 8) notes.push(`It has ${psd.depth}-bit color; Draw works in 8-bit.`);
    if (missed.size) notes.push(`Not the same as in the file: ${[...missed].map(([what, n]) => `${n} ${n === 1 ? what : what.replace(/^(\w+ (?:layer|effect|outline|fill|mode))/, "$1s").replace("into a picture", "into pictures")}`).join(", ")}.${changed && layers[layers.length - 1].name.startsWith("Original look") ? " Turn on the top layer to see the original look." : ""}`);
    return { notes, layerCount: list.length, document: Studio.migrateDocument({ version: 2, name: String(name || "Picture").replace(/\.ps[db]$/i, ""), width: psd.width, height: psd.height, background: "#ffffff", grid: false, activeLayerId: (layers.filter(layer => layer.visible && layer.kind === "content").pop() || layers[layers.length - 1]).id, layers, elements }) };
  }

  // One flat PNG for studios that need a single picture.
  async function flatten(file) {
    const buffer = await file.arrayBuffer(), flat = await reader().readPsd(buffer).flattened(); let blob;
    if (flat) blob = (await asPng(paint(flat))).blob;
    else {
      const studio = Object.create(global.ContinuumDrawingStudio.instance), made = await toDocument(buffer, file.name); studio.document = made.document;
      const { width, height } = made.document, url = URL.createObjectURL(new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${studio.documentSvg(false)}</svg>`], { type: "image/svg+xml" }));
      try { const image = await studio.loadImageElement(url), { out, ctx } = canvas(width, height); ctx.drawImage(image, 0, 0); blob = (await asPng(out)).blob; } finally { URL.revokeObjectURL(url); }
    }
    return new File([blob], file.name.replace(/\.ps[db]$/i, "") + ".png", { type: "image/png" });
  }

  function attach(studio) {
    const importPicture = studio.importImage.bind(studio);
    studio.importImage = async file => {
      if (!file || !isPsd(file)) return importPicture(file);
      const input = studio.panel.querySelector("#drawingImageFile");
      try {
        studio.notify(`Opening ${file.name}…`);
        let shown = Date.now();
        const made = await toDocument(await file.arrayBuffer(), file.name, (n, all) => { if (Date.now() - shown > 700) { shown = Date.now(); studio.notify(`Opening ${file.name}: layer ${n} of ${all}…`); } });
        const replaced = studio.document.elements.length > 0;
        studio.record(); studio.document = made.document; studio.selectedId = null; studio.renderAll(); studio.save(); studio.fit();
        studio.lastPsdNotes = made.notes;
        studio.notify([`Opened ${file.name}${made.layerCount ? ` with ${made.layerCount} layer${made.layerCount === 1 ? "" : "s"}` : ""}.`, ...made.notes, replaced ? "Undo brings back your last drawing." : ""].filter(Boolean).join(" "));
      } catch (error) { studio.notify(error.message || String(error), true); }
      finally { if (input) input.value = ""; }
    };
    // Drop a picture or PSD anywhere on the canvas.
    const area = studio.viewport;
    area.addEventListener("dragover", event => { if ([...(event.dataTransfer?.types || [])].includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } });
    area.addEventListener("drop", async event => { const files = [...(event.dataTransfer?.files || [])]; if (!files.length) return; event.preventDefault(); for (const file of files.slice(0, 20)) await studio.importImage(file); });
  }

  global.ContinuumPsd = { isPsd, toDocument, flatten };
  global.ContinuumDrawingStudio.extend(attach);
})(window);
