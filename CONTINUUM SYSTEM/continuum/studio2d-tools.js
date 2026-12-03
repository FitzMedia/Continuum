"use strict";

(function continuumStudio2DModule(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ContinuumStudio2D = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function continuumStudio2DFactory() {
  const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
  const clone = value => JSON.parse(JSON.stringify(value));

  const BLEND_MODES = [
    "normal", "multiply", "screen", "overlay", "darken", "lighten",
    "color-dodge", "color-burn", "hard-light", "soft-light", "difference",
    "exclusion", "hue", "saturation", "color", "luminosity"
  ];

  const COLOR_PROFILES = [
    "sRGB IEC61966-2.1",
    "Display P3",
    "Adobe RGB (1998)",
    "Rec.2020",
    "ACEScg",
    "CMYK working space"
  ];

  const defaultFilters = () => ({
    brightness: 100,
    contrast: 100,
    saturation: 100,
    hue: 0,
    blur: 0,
    grayscale: 0,
    sepia: 0,
    invert: 0
  });

  const defaultEffects = () => ({
    dropShadow: {
      enabled: false,
      x: 12,
      y: 12,
      blur: 18,
      color: "#000000",
      opacity: 35
    }
  });

  const defaultMask = () => ({ enabled: false, invert: false, strokes: [] });

  function normalizeLayer(layer, index = 0) {
    const next = Object.assign({
      id: `layer-${index}`,
      name: `Layer ${index + 1}`,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: "normal",
      kind: "content",
      parentId: null,
      filters: defaultFilters(),
      effects: defaultEffects(),
      mask: defaultMask(),
      adjustments: defaultAdjustments()
    }, clone(layer || {}));
    next.adjustments = normalizeAdjustments(next.adjustments);
    next.opacity = clamp(next.opacity == null ? 1 : next.opacity, 0, 1);
    if (!BLEND_MODES.includes(next.blendMode)) next.blendMode = "normal";
    next.filters = Object.assign(defaultFilters(), next.filters || {});
    next.effects = Object.assign(defaultEffects(), next.effects || {});
    next.effects.dropShadow = Object.assign(defaultEffects().dropShadow, next.effects.dropShadow || {});
    next.mask = Object.assign(defaultMask(), next.mask || {});
    if (!Array.isArray(next.mask.strokes)) next.mask.strokes = [];
    return next;
  }

  function migrateDocument(document) {
    const next = clone(document || {});
    next.version = Math.max(2, Number(next.version) || 1);
    next.name = next.name || "Untitled Visual";
    next.width = clamp(next.width || 1600, 100, 30000);
    next.height = clamp(next.height || 900, 100, 30000);
    next.background = next.background || "#f4f1e8";
    next.colorProfile = next.colorProfile || "sRGB IEC61966-2.1";
    next.bitDepth = [8, 16, 32].includes(Number(next.bitDepth)) ? Number(next.bitDepth) : 8;
    next.grid = next.grid !== false;
    next.snap = next.snap !== false;
    next.gridSize = clamp(next.gridSize || 20, 1, 500);
    next.layers = Array.isArray(next.layers) && next.layers.length ? next.layers.map(normalizeLayer) : [normalizeLayer({ name: "Artwork" }, 0)];
    next.activeLayerId = next.activeLayerId || next.layers[next.layers.length - 1].id;
    next.elements = Array.isArray(next.elements) ? next.elements : [];
    next.elements = next.elements.map(element => Object.assign({
      opacity: 1,
      rotation: 0,
      flipX: false,
      flipY: false,
      smartObject: false,
      sourceName: ""
    }, element));
    next.guides = Object.assign({ horizontal: [], vertical: [] }, next.guides || {});
    next.updatedAt = next.updatedAt || new Date().toISOString();
    return next;
  }

  function filterCss(filters, effects) {
    const f = Object.assign(defaultFilters(), filters || {});
    const pieces = [];
    if (Number(f.brightness) !== 100) pieces.push(`brightness(${clamp(f.brightness, 0, 400)}%)`);
    if (Number(f.contrast) !== 100) pieces.push(`contrast(${clamp(f.contrast, 0, 400)}%)`);
    if (Number(f.saturation) !== 100) pieces.push(`saturate(${clamp(f.saturation, 0, 400)}%)`);
    if (Number(f.hue) !== 0) pieces.push(`hue-rotate(${clamp(f.hue, -180, 180)}deg)`);
    if (Number(f.blur) > 0) pieces.push(`blur(${clamp(f.blur, 0, 100)}px)`);
    if (Number(f.grayscale) > 0) pieces.push(`grayscale(${clamp(f.grayscale, 0, 100)}%)`);
    if (Number(f.sepia) > 0) pieces.push(`sepia(${clamp(f.sepia, 0, 100)}%)`);
    if (Number(f.invert) > 0) pieces.push(`invert(${clamp(f.invert, 0, 100)}%)`);
    const shadow = Object.assign(defaultEffects().dropShadow, effects?.dropShadow || {});
    if (shadow.enabled) {
      const opacity = clamp(shadow.opacity, 0, 100) / 100;
      const color = String(shadow.color || "#000000");
      pieces.push(`drop-shadow(${Number(shadow.x) || 0}px ${Number(shadow.y) || 0}px ${Math.max(0, Number(shadow.blur) || 0)}px ${hexWithAlpha(color, opacity)})`);
    }
    return pieces.join(" ") || "none";
  }

  function hexWithAlpha(hex, opacity) {
    const value = /^#[0-9a-f]{6}$/i.test(String(hex || "")) ? String(hex) : "#000000";
    const alpha = Math.round(clamp(opacity, 0, 1) * 255).toString(16).padStart(2, "0");
    return value + alpha;
  }

  function canvasComposite(mode) {
    const map = {
      normal: "source-over",
      multiply: "multiply",
      screen: "screen",
      overlay: "overlay",
      darken: "darken",
      lighten: "lighten",
      "color-dodge": "color-dodge",
      "color-burn": "color-burn",
      "hard-light": "hard-light",
      "soft-light": "soft-light",
      difference: "difference",
      exclusion: "exclusion",
      hue: "hue",
      saturation: "saturation",
      color: "color",
      luminosity: "luminosity"
    };
    return map[mode] || "source-over";
  }

  function summary(document) {
    const doc = migrateDocument(document);
    return {
      version: doc.version,
      layers: doc.layers.length,
      visible_layers: doc.layers.filter(layer => layer.visible).length,
      masked_layers: doc.layers.filter(layer => layer.mask?.enabled).length,
      smart_objects: doc.elements.filter(element => element.smartObject).length,
      raster_images: doc.elements.filter(element => element.type === "image").length,
      text_objects: doc.elements.filter(element => element.type === "text").length,
      vector_objects: doc.elements.filter(element => ["rect", "ellipse", "line", "pen", "brush", "pencil"].includes(element.type)).length,
      clone_heal_strokes: doc.elements.filter(element => element.type === "clonePatch").length,
      local_effect_strokes: doc.elements.filter(element => element.type === "effectPatch").length,
      color_profile: doc.colorProfile,
      bit_depth: doc.bitDepth
    };
  }



  function rgbDistance(data, index, rgb) {
    const dr = data[index] - rgb[0], dg = data[index + 1] - rgb[1], db = data[index + 2] - rgb[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  function hexRgb(value) {
    const hex = /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value) : "#000000";
    return [parseInt(hex.slice(1,3),16), parseInt(hex.slice(3,5),16), parseInt(hex.slice(5,7),16)];
  }

  function sampleRgb(data, width, height, x, y) {
    x = clamp(Math.round(x), 0, width - 1); y = clamp(Math.round(y), 0, height - 1);
    const i = (y * width + x) * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  }

  function eraseAlpha(data, index, strength) {
    const s = clamp(strength, 0, 1);
    data[index + 3] = Math.max(0, Math.round(data[index + 3] * (1 - s)));
  }

  function stampStrength(distance, radius, hardness, opacity) {
    if (distance > radius) return 0;
    const h = clamp(hardness, 0, 1), o = clamp(opacity, 0, 1);
    if (radius <= 0) return o;
    const t = distance / radius;
    if (t <= h || h >= .999) return o;
    return o * clamp(1 - ((t - h) / Math.max(.001, 1 - h)), 0, 1);
  }

  function strokeStamps(points, radius, callback) {
    const pts = Array.isArray(points) ? points : [];
    if (!pts.length) return;
    callback(pts[0], 0);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      const steps = Math.max(1, Math.ceil(d / Math.max(1, radius * .35)));
      for (let s = 1; s <= steps; s++) callback({ x: a.x + dx * (s / steps), y: a.y + dy * (s / steps) }, i);
    }
  }

  function regularErase(imageData, width, height, points, options = {}) {
    const data = imageData.data || imageData;
    const radius = Math.max(.5, Number(options.size) / 2 || 12), hardness = clamp(options.hardness == null ? .85 : options.hardness, 0, 1), opacity = clamp(options.opacity == null ? 1 : options.opacity, 0, 1);
    let changed = 0;
    strokeStamps(points, radius, stamp => {
      const x0 = Math.max(0, Math.floor(stamp.x - radius)), x1 = Math.min(width - 1, Math.ceil(stamp.x + radius));
      const y0 = Math.max(0, Math.floor(stamp.y - radius)), y1 = Math.min(height - 1, Math.ceil(stamp.y + radius));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const strength = stampStrength(Math.hypot(x - stamp.x, y - stamp.y), radius, hardness, opacity);
        if (strength <= 0) continue;
        const i = (y * width + x) * 4, before = data[i + 3]; eraseAlpha(data, i, strength); if (data[i + 3] !== before) changed++;
      }
    });
    return { changed };
  }

  function pixelEdgeMagnitude(data, width, height, x, y) {
    const lum = (xx, yy) => { xx = clamp(xx,0,width-1); yy=clamp(yy,0,height-1); const i=(yy*width+xx)*4; return data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722; };
    const gx = lum(x+1,y)-lum(x-1,y), gy = lum(x,y+1)-lum(x,y-1);
    return Math.hypot(gx, gy);
  }

  function backgroundErase(imageData, width, height, points, options = {}) {
    const data = imageData.data || imageData, original = new Uint8ClampedArray(data);
    const radius = Math.max(.5, Number(options.size) / 2 || 12), hardness = clamp(options.hardness == null ? .85 : options.hardness, 0, 1), opacity = clamp(options.opacity == null ? 1 : options.opacity, 0, 1);
    const tolerance = clamp(options.tolerance == null ? 50 : options.tolerance, 0, 255) * Math.sqrt(3);
    const sampling = options.sampling || "continuous", limits = options.limits || "contiguous";
    const protect = options.protectForeground ? hexRgb(options.foregroundColor) : null, protectThreshold = Math.max(12, tolerance * .45);
    const backgroundSample = hexRgb(options.backgroundColor || "#ffffff");
    const onceSample = points && points.length ? sampleRgb(original,width,height,points[0].x,points[0].y).slice(0,3) : backgroundSample;
    let changed = 0;

    function qualifies(i, sample) {
      if (original[i+3] === 0) return false;
      if (rgbDistance(original,i,sample) > tolerance) return false;
      if (protect && rgbDistance(original,i,protect) <= protectThreshold) return false;
      return true;
    }

    strokeStamps(points, radius, stamp => {
      const sample = sampling === "background" ? backgroundSample : sampling === "once" ? onceSample : sampleRgb(original,width,height,stamp.x,stamp.y).slice(0,3);
      const x0=Math.max(0,Math.floor(stamp.x-radius)),x1=Math.min(width-1,Math.ceil(stamp.x+radius)),y0=Math.max(0,Math.floor(stamp.y-radius)),y1=Math.min(height-1,Math.ceil(stamp.y+radius));
      let allowed = null;
      if (limits !== "discontiguous") {
        allowed = new Set();
        const sx=clamp(Math.round(stamp.x),x0,x1), sy=clamp(Math.round(stamp.y),y0,y1), start=(sy*width+sx)*4;
        if (qualifies(start,sample)) {
          const queue=[[sx,sy]]; allowed.add(sy*width+sx);
          while(queue.length){const [x,y]=queue.shift();for(const [nx,ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]){if(nx<x0||nx>x1||ny<y0||ny>y1)continue;if(Math.hypot(nx-stamp.x,ny-stamp.y)>radius)continue;const key=ny*width+nx;if(allowed.has(key))continue;const ii=key*4;if(qualifies(ii,sample)){allowed.add(key);queue.push([nx,ny]);}}}
        }
      }
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
        const key=y*width+x,i=key*4;if(allowed && !allowed.has(key))continue;if(!allowed && !qualifies(i,sample))continue;
        let strength=stampStrength(Math.hypot(x-stamp.x,y-stamp.y),radius,hardness,opacity);if(strength<=0)continue;
        if(limits==="find-edges"){const edge=pixelEdgeMagnitude(original,width,height,x,y);if(edge>70)strength*=.2;else if(edge>35)strength*=.55;}
        const before=data[i+3];eraseAlpha(data,i,strength);if(data[i+3]!==before)changed++;
      }
    });
    return { changed };
  }

  function magicErase(imageData, width, height, x, y, options = {}) {
    const data = imageData.data || imageData, original = new Uint8ClampedArray(data);
    const sample = sampleRgb(original,width,height,x,y).slice(0,3);
    const toleranceRaw=clamp(options.tolerance==null?32:options.tolerance,0,255), tolerance=toleranceRaw*Math.sqrt(3), opacity=clamp(options.opacity==null?1:options.opacity,0,1), antiAlias=options.antiAlias!==false, contiguous=options.contiguous!==false;
    const fringe = Math.max(6, 24 * Math.sqrt(3));
    let changed=0;
    const qualify=(i)=>rgbDistance(original,i,sample)<=tolerance;
    const apply=(key)=>{const i=key*4,dist=rgbDistance(original,i,sample);let strength=dist<=tolerance?opacity:0;if(!strength&&antiAlias&&dist<tolerance+fringe)strength=opacity*.5*(1-(dist-tolerance)/fringe);if(strength>0){const before=data[i+3];eraseAlpha(data,i,strength);if(data[i+3]!==before)changed++;}};
    if(contiguous){const sx=clamp(Math.round(x),0,width-1),sy=clamp(Math.round(y),0,height-1),start=sy*width+sx,seen=new Set([start]),queue=[start];while(queue.length){const key=queue.shift(),px=key%width,py=Math.floor(key/width),i=key*4;if(!qualify(i))continue;apply(key);for(const [nx,ny] of [[px+1,py],[px-1,py],[px,py+1],[px,py-1]]){if(nx<0||nx>=width||ny<0||ny>=height)continue;const n=ny*width+nx;if(!seen.has(n)){seen.add(n);queue.push(n);}}}}
    else{for(let key=0;key<width*height;key++)apply(key);}
    return { changed, sample };
  }

  const EraserKernel = { regularErase, backgroundErase, magicErase, sampleRgb, hexRgb };

  // ---------------------------------------------------------------------------
  // Image adjustments (Photoshop Image › Adjustments parity).
  //
  // Each layer carries a non-destructive adjustment stack that compiles to SVG
  // filter primitives. Because the Drawing document renders through SVG, the
  // adjustments are live on the canvas and survive SVG, PNG, JPEG, and WebP
  // export without ever rewriting source pixels. Order matches Photoshop's
  // usual stack: Levels → Curves → Color Balance → Black & White → Invert →
  // Posterize → Threshold.
  // ---------------------------------------------------------------------------
  const ADJUSTMENT_TABLE_SIZE = 256;
  const LUMA = [0.2126, 0.7152, 0.0722];

  function defaultChannelLevels() { return { inBlack: 0, inWhite: 255, gamma: 1, outBlack: 0, outWhite: 255 }; }

  function defaultAdjustments() {
    return {
      levels: { enabled: false, master: defaultChannelLevels(), red: defaultChannelLevels(), green: defaultChannelLevels(), blue: defaultChannelLevels() },
      curves: { enabled: false, points: [[0, 0], [255, 255]] },
      colorBalance: { enabled: false, cyanRed: 0, magentaGreen: 0, yellowBlue: 0 },
      blackWhite: { enabled: false },
      invert: { enabled: false },
      posterize: { enabled: false, levels: 4 },
      threshold: { enabled: false, level: 128 }
    };
  }

  function normalizeChannelLevels(value) {
    const next = Object.assign(defaultChannelLevels(), value || {});
    next.inBlack = clamp(Math.round(next.inBlack), 0, 253);
    next.inWhite = clamp(Math.round(next.inWhite), next.inBlack + 2, 255);
    next.gamma = clamp(Number(next.gamma) || 1, 0.1, 9.99);
    next.outBlack = clamp(Math.round(next.outBlack), 0, 255);
    next.outWhite = clamp(Math.round(next.outWhite), 0, 255);
    return next;
  }

  function normalizeAdjustments(value) {
    const base = defaultAdjustments(), input = value || {};
    const next = {};
    for (const key of Object.keys(base)) next[key] = Object.assign(base[key], clone(input[key] || {}));
    for (const channel of ["master", "red", "green", "blue"]) next.levels[channel] = normalizeChannelLevels(next.levels[channel]);
    const points = Array.isArray(next.curves.points) ? next.curves.points : [];
    const cleaned = points
      .filter(point => Array.isArray(point) && point.length >= 2)
      .map(point => [clamp(Math.round(point[0]), 0, 255), clamp(Math.round(point[1]), 0, 255)])
      .sort((a, b) => a[0] - b[0])
      .filter((point, index, list) => index === 0 || point[0] !== list[index - 1][0]);
    next.curves.points = cleaned.length >= 2 ? cleaned : [[0, 0], [255, 255]];
    for (const key of ["cyanRed", "magentaGreen", "yellowBlue"]) next.colorBalance[key] = clamp(Math.round(next.colorBalance[key]), -100, 100);
    next.posterize.levels = clamp(Math.round(next.posterize.levels), 2, 255);
    next.threshold.level = clamp(Math.round(next.threshold.level), 1, 255);
    for (const key of Object.keys(next)) next[key].enabled = next[key].enabled === true;
    return next;
  }

  function hasAdjustments(value) {
    const adjustments = value || {};
    return Object.keys(defaultAdjustments()).some(key => adjustments[key]?.enabled === true);
  }

  // Map one 0..255 input through a Levels channel, returning 0..1.
  function levelsValue(input, levels) {
    const l = normalizeChannelLevels(levels);
    const t = clamp((input - l.inBlack) / (l.inWhite - l.inBlack), 0, 1);
    const curved = Math.pow(t, 1 / l.gamma);
    return clamp((l.outBlack + curved * (l.outWhite - l.outBlack)) / 255, 0, 1);
  }

  function levelsTable(levels) {
    return Array.from({ length: ADJUSTMENT_TABLE_SIZE }, (_, i) => levelsValue(i, levels));
  }

  // Monotone cubic (Fritsch–Carlson) interpolation through curve points, so
  // the curve never overshoots between control points the way a plain
  // Catmull–Rom spline can. Returns a 256-entry table of 0..1 values.
  function curveTable(points) {
    const p = normalizeAdjustments({ curves: { points } }).curves.points;
    const n = p.length, xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    const slopes = [], tangents = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i += 1) slopes.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
    tangents[0] = slopes[0];
    tangents[n - 1] = slopes[n - 2];
    for (let i = 1; i < n - 1; i += 1) tangents[i] = slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
    for (let i = 0; i < n - 1; i += 1) {
      if (slopes[i] === 0) { tangents[i] = 0; tangents[i + 1] = 0; continue; }
      const a = tangents[i] / slopes[i], b = tangents[i + 1] / slopes[i], h = a * a + b * b;
      if (h > 9) { const s = 3 / Math.sqrt(h); tangents[i] = s * a * slopes[i]; tangents[i + 1] = s * b * slopes[i]; }
    }
    const table = [];
    for (let x = 0; x < ADJUSTMENT_TABLE_SIZE; x += 1) {
      let y;
      if (x <= xs[0]) y = ys[0];
      else if (x >= xs[n - 1]) y = ys[n - 1];
      else {
        let i = 0;
        while (x > xs[i + 1]) i += 1;
        const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
        y = (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * tangents[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * tangents[i + 1];
      }
      table.push(clamp(y / 255, 0, 1));
    }
    return table;
  }

  // Midtone color balance: push each channel's midpoint toward or away from
  // its color while pinning black and white, like Photoshop's Midtones mode.
  function colorBalanceTables(balance) {
    const b = normalizeAdjustments({ colorBalance: balance }).colorBalance;
    const shift = amount => curveTable([[0, 0], [128, clamp(128 + amount * 0.6, 1, 254)], [255, 255]]);
    return { red: shift(b.cyanRed), green: shift(b.magentaGreen), blue: shift(b.yellowBlue) };
  }

  const tableString = table => table.map(value => Number(value).toFixed(4).replace(/\.?0+$/, "") || "0").join(" ");
  const transfer = (r, g, b) => `<feComponentTransfer><feFuncR type="table" tableValues="${tableString(r)}"/><feFuncG type="table" tableValues="${tableString(g)}"/><feFuncB type="table" tableValues="${tableString(b)}"/></feComponentTransfer>`;
  const lumaMatrix = `<feColorMatrix type="matrix" values="${[0, 1, 2].map(() => `${LUMA.join(" ")} 0 0`).join(" ")} 0 0 0 1 0"/>`;

  function adjustmentFilterPrimitives(value) {
    const a = normalizeAdjustments(value), parts = [];
    if (a.levels.enabled) {
      const master = levelsTable(a.levels.master);
      const channel = name => levelsTable(a.levels[name]).map(v => master[Math.round(v * 255)]);
      parts.push(transfer(channel("red"), channel("green"), channel("blue")));
    }
    if (a.curves.enabled) { const table = curveTable(a.curves.points); parts.push(transfer(table, table, table)); }
    if (a.colorBalance.enabled) { const t = colorBalanceTables(a.colorBalance); parts.push(transfer(t.red, t.green, t.blue)); }
    if (a.blackWhite.enabled) parts.push(lumaMatrix);
    if (a.invert.enabled) parts.push(transfer([1, 0], [1, 0], [1, 0]));
    if (a.posterize.enabled) {
      const n = a.posterize.levels, steps = Array.from({ length: n }, (_, i) => i / (n - 1));
      parts.push(`<feComponentTransfer><feFuncR type="discrete" tableValues="${tableString(steps)}"/><feFuncG type="discrete" tableValues="${tableString(steps)}"/><feFuncB type="discrete" tableValues="${tableString(steps)}"/></feComponentTransfer>`);
    }
    if (a.threshold.enabled) {
      const level = a.threshold.level, table = Array.from({ length: ADJUSTMENT_TABLE_SIZE }, (_, i) => (i >= level ? 1 : 0));
      parts.push(lumaMatrix);
      parts.push(`<feComponentTransfer><feFuncR type="discrete" tableValues="${tableString(table)}"/><feFuncG type="discrete" tableValues="${tableString(table)}"/><feFuncB type="discrete" tableValues="${tableString(table)}"/></feComponentTransfer>`);
    }
    return parts.join("");
  }

  // A complete <filter> definition, or "" when no adjustment is enabled.
  // sRGB interpolation makes table values operate on the displayed values,
  // matching how Photoshop applies 8-bit adjustments.
  function adjustmentFilterSvg(id, value) {
    if (!hasAdjustments(value)) return "";
    return `<filter id="${String(id).replace(/[^A-Za-z0-9_-]/g, "")}" x="0" y="0" width="100%" height="100%" filterUnits="objectBoundingBox" color-interpolation-filters="sRGB">${adjustmentFilterPrimitives(value)}</filter>`;
  }

  // Histograms from RGBA pixel data: { red, green, blue, luma } of 256 counts.
  function histogram(data) {
    const red = new Array(256).fill(0), green = new Array(256).fill(0), blue = new Array(256).fill(0), luma = new Array(256).fill(0);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      red[data[i]] += 1; green[data[i + 1]] += 1; blue[data[i + 2]] += 1;
      luma[Math.round(LUMA[0] * data[i] + LUMA[1] * data[i + 1] + LUMA[2] * data[i + 2])] += 1;
    }
    return { red, green, blue, luma };
  }

  // Black and white points that clip `clip` (default 0.1%) of pixels at each
  // end, the same default Photoshop uses for Auto Tone and Auto Color.
  function clipPoints(counts, clip = 0.001) {
    const total = counts.reduce((sum, value) => sum + value, 0);
    if (!total) return { inBlack: 0, inWhite: 255 };
    const limit = total * clip;
    let low = 0, high = 255, seen = 0;
    while (low < 255 && seen + counts[low] <= limit) { seen += counts[low]; low += 1; }
    seen = 0;
    while (high > 0 && seen + counts[high] <= limit) { seen += counts[high]; high -= 1; }
    if (high - low < 2) return { inBlack: 0, inWhite: 255 };
    return { inBlack: low, inWhite: high };
  }

  // Auto Tone stretches each channel's own range (it can shift color casts);
  // Auto Color does the same but also neutralizes midtones by matching each
  // channel's mean to the luminance mean. Both return a Levels adjustment.
  function autoLevels(hist, mode = "tone", clip = 0.001) {
    const levels = defaultAdjustments().levels;
    levels.enabled = true;
    const mean = counts => { let total = 0, sum = 0; counts.forEach((count, value) => { total += count; sum += count * value; }); return total ? sum / total : 128; };
    const lumaMean = mean(hist.luma);
    for (const channel of ["red", "green", "blue"]) {
      const points = clipPoints(hist[channel], clip);
      const entry = Object.assign(defaultChannelLevels(), points);
      if (mode === "color") {
        const stretchedMean = clamp((mean(hist[channel]) - points.inBlack) / (points.inWhite - points.inBlack), 0.01, 0.99);
        const target = clamp((lumaMean - points.inBlack) / (points.inWhite - points.inBlack), 0.01, 0.99);
        entry.gamma = clamp(Math.log(stretchedMean) / Math.log(target), 0.1, 9.99);
      }
      levels[channel] = normalizeChannelLevels(entry);
    }
    return levels;
  }

  // Apply an adjustment stack to RGBA pixel data on the CPU. The canvas uses
  // the SVG filter; this mirror exists for tests and for baking (Flatten).
  function applyAdjustmentsToPixels(data, value) {
    const a = normalizeAdjustments(value), out = new Uint8ClampedArray(data);
    const tables = [];
    if (a.levels.enabled) {
      const master = levelsTable(a.levels.master);
      tables.push(["red", "green", "blue"].map(name => levelsTable(a.levels[name]).map(v => master[Math.round(v * 255)])));
    }
    if (a.curves.enabled) { const t = curveTable(a.curves.points); tables.push([t, t, t]); }
    if (a.colorBalance.enabled) { const t = colorBalanceTables(a.colorBalance); tables.push([t.red, t.green, t.blue]); }
    for (let i = 0; i < out.length; i += 4) {
      let r = out[i], g = out[i + 1], b = out[i + 2];
      for (const [tr, tg, tb] of tables) { r = Math.round(tr[r] * 255); g = Math.round(tg[g] * 255); b = Math.round(tb[b] * 255); }
      if (a.blackWhite.enabled) { const y = Math.round(LUMA[0] * r + LUMA[1] * g + LUMA[2] * b); r = g = b = y; }
      if (a.invert.enabled) { r = 255 - r; g = 255 - g; b = 255 - b; }
      // Quantize exactly as SVG feFunc type="discrete" does: k = floor(C·n), C = v/255.
      const discrete = (v, n) => Math.min(n - 1, Math.floor((v / 255) * n));
      if (a.posterize.enabled) { const n = a.posterize.levels, q = v => Math.round(discrete(v, n) * 255 / (n - 1)); r = q(r); g = q(g); b = q(b); }
      if (a.threshold.enabled) { const y = Math.round(LUMA[0] * r + LUMA[1] * g + LUMA[2] * b); r = g = b = discrete(y, ADJUSTMENT_TABLE_SIZE) >= a.threshold.level ? 255 : 0; }
      out[i] = r; out[i + 1] = g; out[i + 2] = b;
    }
    return out;
  }

  const Adjustments = {
    defaultAdjustments,
    normalizeAdjustments,
    hasAdjustments,
    levelsValue,
    levelsTable,
    curveTable,
    colorBalanceTables,
    adjustmentFilterPrimitives,
    adjustmentFilterSvg,
    histogram,
    clipPoints,
    autoLevels,
    applyAdjustmentsToPixels
  };

  return {
    VERSION: "1.3.0",
    Adjustments,
    BLEND_MODES,
    COLOR_PROFILES,
    clamp,
    clone,
    defaultFilters,
    defaultEffects,
    defaultMask,
    normalizeLayer,
    migrateDocument,
    filterCss,
    canvasComposite,
    summary,
    EraserKernel
  };
});
