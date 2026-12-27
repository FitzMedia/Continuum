"use strict";

(function continuumStudio2DModule(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ContinuumStudio2D = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function continuumStudio2DFactory() {
  const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
  // A copy that shares text instead of duplicating it. Pictures are kept as
  // long text, so copying them for every undo step would fill the memory.
  const clone = value => {
    if (Array.isArray(value)) return value.map(item => item === undefined || typeof item === "function" ? null : clone(item));
    if (!value || typeof value !== "object") return typeof value === "number" && !Number.isFinite(value) ? null : value;
    if (typeof value.toJSON === "function") return value.toJSON();
    const out = {};
    for (const key of Object.keys(value)) if (value[key] !== undefined && typeof value[key] !== "function") out[key] = clone(value[key]);
    return out;
  };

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
    // Layer kinds: content (objects), group (contains layers with parentId),
    // adjustment (adjusts everything below it in its group), fill (solid color).
    if (!["content", "group", "adjustment", "fill"].includes(next.kind)) next.kind = "content";
    next.parentId = next.parentId ? String(next.parentId) : null;
    next.clipped = next.clipped === true;
    next.fill = Object.assign({ color: "#7f8c8d" }, next.fill || {});
    if (next.mask.raster != null && typeof next.mask.raster !== "string") next.mask.raster = null;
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
    next.width = clamp(next.width || 1600, 1, 30000);
    next.height = clamp(next.height || 900, 1, 30000);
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
      threshold: { enabled: false, level: 128 },
      noise: { enabled: false, amount: 12, monochrome: true, seed: 7 },
      distort: { enabled: false, kind: "ripple", amount: 12, scale: 40, seed: 3 }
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
    next.noise.amount = clamp(Number(next.noise.amount) || 0, 0, 100);
    next.noise.monochrome = next.noise.monochrome !== false;
    next.noise.seed = clamp(Math.round(Number(next.noise.seed) || 7), 0, 9999);
    next.distort.kind = ["ripple", "wave", "glass"].includes(next.distort.kind) ? next.distort.kind : "ripple";
    next.distort.amount = clamp(Number(next.distort.amount) || 0, 0, 200);
    next.distort.scale = clamp(Number(next.distort.scale) || 40, 2, 1000);
    next.distort.seed = clamp(Math.round(Number(next.distort.seed) || 3), 0, 9999);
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
    // Filter › Noise and Filter › Distort run after the tonal stack. They need
    // named intermediate results, so the stack so far is captured as "base".
    if (a.noise.enabled || a.distort.enabled) {
      parts.push(`<feComponentTransfer result="base"/>`);
      let current = "base";
      if (a.distort.enabled && a.distort.amount > 0) {
        const f = 1 / a.distort.scale, freq = a.distort.kind === "wave" ? `${f.toFixed(5)} ${(f * 0.08).toFixed(5)}` : a.distort.kind === "glass" ? (f * 4).toFixed(5) : f.toFixed(5);
        parts.push(`<feTurbulence type="${a.distort.kind === "glass" ? "turbulence" : "fractalNoise"}" baseFrequency="${freq}" numOctaves="2" seed="${a.distort.seed}" result="warp"/><feDisplacementMap in="${current}" in2="warp" scale="${a.distort.amount}" xChannelSelector="R" yChannelSelector="G" result="distorted"/>`);
        current = "distorted";
      }
      if (a.noise.enabled && a.noise.amount > 0) {
        const k = (a.noise.amount / 100) * 1.2, gray = a.noise.monochrome ? "1 0 0 0 0 1 0 0 0 0 1 0 0 0 0" : "1 0 0 0 0 0 1 0 0 0 0 0 1 0 0";
        parts.push(`<feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${a.noise.seed}" result="grain"/><feColorMatrix in="grain" type="matrix" values="${gray} 0 0 0 0 0.5" result="grain2"/><feComposite in="${current}" in2="grain2" operator="arithmetic" k1="0" k2="1" k3="${k.toFixed(4)}" k4="${(-k / 2).toFixed(4)}" result="noisy"/><feComposite in="noisy" in2="${current}" operator="in"/>`);
      } else parts.push(`<feComposite in="${current}" in2="${current}" operator="over"/>`);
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

  // ---------------------------------------------------------------------------
  // Pixel selections (Photoshop Select menu parity).
  //
  // A selection is { width, height, data } where data is a Uint8ClampedArray of
  // per-pixel coverage 0..255 (255 = fully selected). Feathering produces
  // partial coverage. All operations are pure and return new selections.
  // ---------------------------------------------------------------------------
  function emptySelection(width, height) { return { width, height, data: new Uint8ClampedArray(width * height) }; }
  function fullSelection(width, height) { const s = emptySelection(width, height); s.data.fill(255); return s; }
  function selectionArea(sel) { let n = 0; for (const v of sel.data) n += v; return n / 255; }
  function isEmptySelection(sel) { return !sel || !sel.data.some(v => v > 0); }

  function rectSelection(width, height, x1, y1, x2, y2) {
    const s = emptySelection(width, height);
    const left = clamp(Math.round(Math.min(x1, x2)), 0, width), right = clamp(Math.round(Math.max(x1, x2)), 0, width);
    const top = clamp(Math.round(Math.min(y1, y2)), 0, height), bottom = clamp(Math.round(Math.max(y1, y2)), 0, height);
    for (let y = top; y < bottom; y += 1) s.data.fill(255, y * width + left, y * width + right);
    return s;
  }

  function ellipseSelection(width, height, x1, y1, x2, y2) {
    const s = emptySelection(width, height);
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2;
    if (rx < 0.5 || ry < 0.5) return s;
    for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(height, Math.ceil(cy + ry)); y += 1) {
      const dy = (y + 0.5 - cy) / ry;
      if (Math.abs(dy) > 1) continue;
      const half = rx * Math.sqrt(1 - dy * dy);
      const left = clamp(Math.round(cx - half), 0, width), right = clamp(Math.round(cx + half), 0, width);
      s.data.fill(255, y * width + left, y * width + right);
    }
    return s;
  }

  // Even-odd scanline fill of a polygon given as [{x, y}] or [[x, y]].
  function polygonSelection(width, height, points) {
    const s = emptySelection(width, height);
    const pts = (points || []).map(p => (Array.isArray(p) ? p : [p.x, p.y]));
    if (pts.length < 3) return s;
    for (let y = 0; y < height; y += 1) {
      const sy = y + 0.5, xs = [];
      for (let i = 0; i < pts.length; i += 1) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if ((a[1] <= sy && b[1] > sy) || (b[1] <= sy && a[1] > sy)) xs.push(a[0] + (sy - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
      }
      xs.sort((p, q) => p - q);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const left = clamp(Math.round(xs[i]), 0, width), right = clamp(Math.round(xs[i + 1]), 0, width);
        if (right > left) s.data.fill(255, y * width + left, y * width + right);
      }
    }
    return s;
  }

  // Combine with an existing selection: replace | add | subtract | intersect.
  function combineSelections(base, next, mode = "replace") {
    if (mode === "replace" || !base) return next;
    const out = emptySelection(next.width, next.height);
    for (let i = 0; i < out.data.length; i += 1) {
      const a = base.data[i], b = next.data[i];
      out.data[i] = mode === "add" ? Math.max(a, b) : mode === "subtract" ? Math.min(a, 255 - b) : Math.min(a, b);
    }
    return out;
  }

  function invertSelection(sel) { const out = emptySelection(sel.width, sel.height); for (let i = 0; i < out.data.length; i += 1) out.data[i] = 255 - sel.data[i]; return out; }

  // Color Range: select pixels within `fuzziness` (0..200, Photoshop scale) of
  // a sampled color, with a soft falloff like Photoshop's fuzziness.
  function colorRangeSelection(pixels, width, height, color, fuzziness = 40) {
    const s = emptySelection(width, height), [r0, g0, b0] = color, radius = Math.max(1, fuzziness) * 1.2;
    for (let i = 0, p = 0; i < s.data.length; i += 1, p += 4) {
      if (pixels[p + 3] === 0) continue;
      const d = Math.hypot(pixels[p] - r0, pixels[p + 1] - g0, pixels[p + 2] - b0);
      s.data[i] = d <= radius * 0.5 ? 255 : d >= radius ? 0 : Math.round(255 * (1 - (d - radius * 0.5) / (radius * 0.5)));
    }
    return s;
  }

  // Select Subject (deterministic): model the background from the image
  // border, mark pixels that differ from every border cluster, keep the
  // largest connected region, and fill its holes. Works for product shots,
  // logos, and subjects on plain or simple backgrounds; it is not a learned
  // segmentation model, so cluttered scenes need Select and Mask refinement.
  function subjectSelection(pixels, width, height, options = {}) {
    const tolerance = Number(options.tolerance) || 38;
    const border = [];
    const sample = (x, y) => { const p = (y * width + x) * 4; if (pixels[p + 3] > 0) border.push([pixels[p], pixels[p + 1], pixels[p + 2]]); };
    const step = Math.max(1, Math.floor((width + height) / 400));
    for (let x = 0; x < width; x += step) { sample(x, 0); sample(x, height - 1); }
    for (let y = 0; y < height; y += step) { sample(0, y); sample(width - 1, y); }
    // A few k-means centers summarize the background colors.
    const k = Math.min(6, Math.max(1, border.length));
    let centers = Array.from({ length: k }, (_, i) => border[Math.floor(i * border.length / k)] || [255, 255, 255]);
    for (let iter = 0; iter < 8; iter += 1) {
      const sums = centers.map(() => [0, 0, 0, 0]);
      for (const c of border) { let best = 0, bd = Infinity; centers.forEach((m, j) => { const d = (c[0] - m[0]) ** 2 + (c[1] - m[1]) ** 2 + (c[2] - m[2]) ** 2; if (d < bd) { bd = d; best = j; } }); const s = sums[best]; s[0] += c[0]; s[1] += c[1]; s[2] += c[2]; s[3] += 1; }
      centers = centers.map((m, j) => (sums[j][3] ? [sums[j][0] / sums[j][3], sums[j][1] / sums[j][3], sums[j][2] / sums[j][3]] : m));
    }
    const fg = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < fg.length; i += 1, p += 4) {
      if (pixels[p + 3] < 16) continue;
      let near = Infinity;
      for (const m of centers) near = Math.min(near, Math.hypot(pixels[p] - m[0], pixels[p + 1] - m[1], pixels[p + 2] - m[2]));
      fg[i] = near > tolerance ? 1 : 0;
    }
    // Largest 4-connected foreground component.
    const label = new Int32Array(width * height).fill(-1);
    let bestLabel = -1, bestSize = 0, next = 0;
    const queue = new Int32Array(width * height);
    for (let i = 0; i < fg.length; i += 1) {
      if (!fg[i] || label[i] >= 0) continue;
      let head = 0, tail = 0, size = 0; queue[tail++] = i; label[i] = next;
      while (head < tail) {
        const c = queue[head++], x = c % width, y = (c - x) / width; size += 1;
        for (const n of [x > 0 ? c - 1 : -1, x < width - 1 ? c + 1 : -1, y > 0 ? c - width : -1, y < height - 1 ? c + width : -1]) {
          if (n >= 0 && fg[n] && label[n] < 0) { label[n] = next; queue[tail++] = n; }
        }
      }
      if (size > bestSize) { bestSize = size; bestLabel = next; }
      next += 1;
    }
    const s = emptySelection(width, height);
    if (bestLabel < 0) return s;
    // Fill holes: flood the outside from the border; everything not reached is inside.
    const outside = new Uint8Array(width * height);
    let head = 0, tail = 0;
    const push = c => { if (!outside[c] && label[c] !== bestLabel) { outside[c] = 1; queue[tail++] = c; } };
    for (let x = 0; x < width; x += 1) { push(x); push((height - 1) * width + x); }
    for (let y = 0; y < height; y += 1) { push(y * width); push(y * width + width - 1); }
    while (head < tail) {
      const c = queue[head++], x = c % width, y = (c - x) / width;
      if (x > 0) push(c - 1); if (x < width - 1) push(c + 1); if (y > 0) push(c - width); if (y < height - 1) push(c + width);
    }
    for (let i = 0; i < s.data.length; i += 1) s.data[i] = outside[i] ? 0 : 255;
    return s;
  }

  // Exact Euclidean distance transform (Felzenszwalb–Huttenlocher) to the
  // nearest pixel where `inside(i)` is true.
  function distanceTransform(width, height, inside) {
    const INF = 1e20, f = new Float64Array(Math.max(width, height)), d = new Float64Array(Math.max(width, height));
    const v = new Int32Array(Math.max(width, height)), z = new Float64Array(Math.max(width, height) + 1);
    const grid = new Float64Array(width * height);
    for (let i = 0; i < grid.length; i += 1) grid[i] = inside(i) ? 0 : INF;
    const pass = n => {
      let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < n; q += 1) {
        let s;
        do { const p = v[k]; s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p); if (s <= z[k]) k -= 1; else break; } while (k >= 0);
        k += 1; v[k] = q; z[k] = s; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < n; q += 1) { while (z[k + 1] < q) k += 1; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
    };
    for (let x = 0; x < width; x += 1) { for (let y = 0; y < height; y += 1) f[y] = grid[y * width + x]; pass(height); for (let y = 0; y < height; y += 1) grid[y * width + x] = d[y]; }
    for (let y = 0; y < height; y += 1) { for (let x = 0; x < width; x += 1) f[x] = grid[y * width + x]; pass(width); for (let x = 0; x < width; x += 1) grid[y * width + x] = Math.sqrt(d[x]); }
    return grid;
  }

  // Modify › Expand / Contract (pixels; negative contracts).
  function expandSelection(sel, amount) {
    const r = Number(amount) || 0;
    if (!r) return sel;
    const out = emptySelection(sel.width, sel.height);
    if (r > 0) { const dist = distanceTransform(sel.width, sel.height, i => sel.data[i] >= 128); for (let i = 0; i < out.data.length; i += 1) out.data[i] = dist[i] <= r ? 255 : 0; }
    else { const dist = distanceTransform(sel.width, sel.height, i => sel.data[i] < 128); for (let i = 0; i < out.data.length; i += 1) out.data[i] = dist[i] > -r ? 255 : 0; }
    return out;
  }

  // Modify › Feather: Gaussian falloff of the selection edge (radius px).
  function featherSelection(sel, radius) {
    const sigma = Math.max(0, Number(radius) || 0) / 2;
    if (sigma < 0.3) return sel;
    const size = Math.ceil(sigma * 3), kernel = [];
    let sum = 0;
    for (let i = -size; i <= size; i += 1) { const w = Math.exp(-(i * i) / (2 * sigma * sigma)); kernel.push(w); sum += w; }
    const k = kernel.map(w => w / sum), { width, height } = sel, tmp = new Float32Array(width * height), out = emptySelection(width, height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { let acc = 0; for (let j = -size; j <= size; j += 1) acc += sel.data[y * width + clamp(x + j, 0, width - 1)] * k[j + size]; tmp[y * width + x] = acc; }
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { let acc = 0; for (let j = -size; j <= size; j += 1) acc += tmp[clamp(y + j, 0, height - 1) * width + x] * k[j + size]; out.data[y * width + x] = Math.round(acc); }
    return out;
  }

  // Modify › Border: a band of `width` px centered on the selection edge.
  function borderSelection(sel, width) {
    const w = Math.max(1, Number(width) || 1);
    const outer = expandSelection(sel, Math.ceil(w / 2)), inner = expandSelection(sel, -Math.floor(w / 2));
    return combineSelections(outer, inner, "subtract");
  }

  // Modify › Smooth: majority filter that removes stray pixels and rounds corners.
  function smoothSelection(sel, radius) {
    const r = Math.max(1, Math.round(Number(radius) || 1)), { width, height } = sel, out = emptySelection(width, height);
    // Summed-area table for fast box counts.
    const sat = new Float64Array((width + 1) * (height + 1));
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) sat[(y + 1) * (width + 1) + x + 1] = (sel.data[y * width + x] >= 128 ? 1 : 0) + sat[y * (width + 1) + x + 1] + sat[(y + 1) * (width + 1) + x] - sat[y * (width + 1) + x];
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(width, x + r + 1), y1 = Math.min(height, y + r + 1);
      const count = sat[y1 * (width + 1) + x1] - sat[y0 * (width + 1) + x1] - sat[y1 * (width + 1) + x0] + sat[y0 * (width + 1) + x0];
      out.data[y * width + x] = count * 2 > (x1 - x0) * (y1 - y0) ? 255 : 0;
    }
    return out;
  }

  // Boundary pixels (selected pixels with an unselected 4-neighbour) for
  // drawing marching ants.
  function selectionEdges(sel) {
    const { width, height, data } = sel, edges = [];
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (data[i] < 128) continue;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1 || data[i - 1] < 128 || data[i + 1] < 128 || data[i - width] < 128 || data[i + width] < 128) edges.push(i);
    }
    return edges;
  }

  // Bounding box of the selected area, or null.
  function selectionBounds(sel) {
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0; y < sel.height; y += 1) for (let x = 0; x < sel.width; x += 1) if (sel.data[y * sel.width + x] > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  }

  const Selection = { emptySelection, fullSelection, selectionArea, isEmptySelection, rectSelection, ellipseSelection, polygonSelection, combineSelections, invertSelection, colorRangeSelection, subjectSelection, distanceTransform, expandSelection, featherSelection, borderSelection, smoothSelection, selectionEdges, selectionBounds };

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
    VERSION: "1.4.0",
    Adjustments,
    Selection,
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
