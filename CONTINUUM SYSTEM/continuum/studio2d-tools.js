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
      mask: defaultMask()
    }, clone(layer || {}));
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

  return {
    VERSION: "1.2.0",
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
