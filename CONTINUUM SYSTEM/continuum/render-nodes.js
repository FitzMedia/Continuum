"use strict";
/*
 * Continuum material nodes: the shader graph the renderer evaluates at each
 * surface point.
 *
 * Graph format (stored on an object's material as material.graph):
 *   { nodes: { <id>: { type, params, x, y } },
 *     links: [ { from: [nodeId, outputName], to: [nodeId, inputName] } ] }
 * Exactly one node has type "output". Inputs that are not linked use the
 * node's params of the same name. Values are numbers (value) or arrays of
 * three numbers (color / vector); they convert automatically.
 *
 * Texture coordinates:
 *   object: position on the object in millimetres (moves and turns with it)
 *   world:  position in the scene in millimetres
 *   uv:     the mesh's UV map (u, v, 0) where the mesh has one
 * Images are passed in scene.textures as { width, height, data: Float32Array
 * (RGBA as stored, 0–1) }, keyed by the image's artifact hash. The image node's
 * colorSpace decides whether to decode sRGB (colour maps) or not (data maps).
 */
(function (root) {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const fract = v => v - Math.floor(v);
  const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const asColor = v => (Array.isArray(v) ? v : [v, v, v]);
  const asValue = v => (Array.isArray(v) ? lum(v) : v);
  const srgbToLinear = v => { v = clamp(Number(v) || 0, 0, 1); return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const hexOrArray = (c, fallback) => {
    if (Array.isArray(c)) return c.slice(0, 3).map(srgbToLinear);
    if (typeof c === "string" && /^#?[0-9a-f]{6}$/i.test(c)) { const h = c.replace("#", ""); return [0, 2, 4].map(i => srgbToLinear(parseInt(h.slice(i, i + 2), 16) / 255)); }
    return fallback;
  };

  // ---------- noise ----------
  // Integer hash -> [0, 1).
  function hash3(x, y, z) {
    let h = Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841) ^ Math.imul(z | 0, 0xcb1ab31f);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  }
  const GRAD = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  // Gradient (Perlin) noise in about [-1, 1].
  function perlin(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const g = (i, j, k, dx, dy, dz) => { const d = GRAD[Math.floor(hash3(xi + i, yi + j, zi + k) * 12)]; return d[0] * dx + d[1] * dy + d[2] * dz; };
    const u = fade(xf), v = fade(yf), w = fade(zf);
    const x00 = lerp(g(0, 0, 0, xf, yf, zf), g(1, 0, 0, xf - 1, yf, zf), u);
    const x10 = lerp(g(0, 1, 0, xf, yf - 1, zf), g(1, 1, 0, xf - 1, yf - 1, zf), u);
    const x01 = lerp(g(0, 0, 1, xf, yf, zf - 1), g(1, 0, 1, xf - 1, yf, zf - 1), u);
    const x11 = lerp(g(0, 1, 1, xf, yf - 1, zf - 1), g(1, 1, 1, xf - 1, yf - 1, zf - 1), u);
    return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
  }
  // Fractal noise in [0, 1].
  function fbm(p, octaves, roughness) {
    let sum = 0, amp = 1, norm = 0, f = 1;
    const n = clamp(Math.round(octaves), 1, 10);
    for (let i = 0; i < n; i++) { sum += amp * perlin(p[0] * f, p[1] * f, p[2] * f); norm += amp; amp *= roughness; f *= 2; }
    return clamp(0.5 + 0.5 * (sum / norm) * 1.4, 0, 1);
  }
  // Distance to the nearest feature point (F1) and that cell's random colour.
  function voronoi(p) {
    const xi = Math.floor(p[0]), yi = Math.floor(p[1]), zi = Math.floor(p[2]);
    let best = Infinity, cell = [0, 0, 0];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const cx = xi + i, cy = yi + j, cz = zi + k;
      const fx = cx + hash3(cx, cy, cz), fy = cy + hash3(cx + 17, cy, cz), fz = cz + hash3(cx, cy + 31, cz);
      const d = Math.hypot(fx - p[0], fy - p[1], fz - p[2]);
      if (d < best) { best = d; cell = [cx, cy, cz]; }
    }
    return { distance: best, color: [hash3(cell[0], cell[1], cell[2] + 101), hash3(cell[0] + 7, cell[1], cell[2] + 13), hash3(cell[0], cell[1] + 3, cell[2] + 57)] };
  }

  // ---------- images ----------
  // Bilinear lookup with repeat (or clip) wrapping. data is RGBA floats 0–1.
  function sampleImage(tex, u, v, closest, clip) {
    if (!tex) return [1, 0, 1, 1]; // missing image shows magenta
    if (clip && (u < 0 || u > 1 || v < 0 || v > 1)) return [0, 0, 0, 0];
    const w = tex.width, h = tex.height, d = tex.data;
    const x = fract(u) * w - 0.5, y = (1 - fract(v)) * h - 0.5; // v up, image rows down
    const at = (ix, iy) => { ix = ((ix % w) + w) % w; iy = ((iy % h) + h) % h; const o = (iy * w + ix) * 4; return [d[o], d[o + 1], d[o + 2], d[o + 3]]; };
    if (closest) return at(Math.round(x), Math.round(y));
    const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
    const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), e = at(x0 + 1, y0 + 1);
    return [0, 1, 2, 3].map(k => lerp(lerp(a[k], b[k], tx), lerp(c[k], e[k], tx), ty));
  }
  // UDIM: tile 1001 covers u 0–1, v 0–1; tile number = 1001 + floor(u) + 10 * floor(v).
  function udimTile(u, v) { return 1001 + Math.floor(u) + 10 * Math.floor(v); }

  // ---------- node types ----------
  // inputs: name -> default; outputs: names; eval(input, params, ctx) -> { output: value }.
  const NODES = {
    output: {
      label: "Material Output", category: "Output",
      inputs: { baseColor: "color", roughness: "value", metalness: "value", emission: "value", alpha: "value", normal: "vector" },
      outputs: [],
      eval: () => ({})
    },
    texcoord: {
      label: "Texture Coordinates", category: "Input", inputs: {}, outputs: ["object", "world", "uv", "normal"],
      eval: (i, p, ctx) => ({ object: ctx.object, world: ctx.world, uv: [ctx.uv[0], ctx.uv[1], 0], normal: ctx.normal })
    },
    rgb: { label: "Colour", category: "Input", inputs: {}, outputs: ["color"], params: { color: "#c8c8c8" }, eval: (i, p) => ({ color: hexOrArray(p.color, [0.6, 0.6, 0.6]) }) },
    value: { label: "Value", category: "Input", inputs: {}, outputs: ["value"], params: { value: 0.5 }, eval: (i, p) => ({ value: Number(p.value) || 0 }) },
    mapping: {
      label: "Texture Placement", category: "Vector", inputs: { vector: "vector" }, outputs: ["vector"],
      params: { scale: [1, 1, 1], rotation: [0, 0, 0], offset: [0, 0, 0] },
      // out = rotate(vector * scale) + offset   (rotation in degrees, X then Y then Z)
      eval: (i, p) => {
        const s = p.scale || [1, 1, 1], r = (p.rotation || [0, 0, 0]).map(d => (Number(d) || 0) * Math.PI / 180), o = p.offset || [0, 0, 0];
        let v = [i.vector[0] * s[0], i.vector[1] * s[1], i.vector[2] * s[2]];
        const rot = (v, a, b, ang) => { const c = Math.cos(ang), sn = Math.sin(ang), out = v.slice(); out[a] = v[a] * c - v[b] * sn; out[b] = v[a] * sn + v[b] * c; return out; };
        v = rot(v, 1, 2, r[0]); v = rot(v, 2, 0, r[1]); v = rot(v, 0, 1, r[2]);
        return { vector: [v[0] + (Number(o[0]) || 0), v[1] + (Number(o[1]) || 0), v[2] + (Number(o[2]) || 0)] };
      }
    },
    checker: {
      label: "Checker", category: "Texture", inputs: { vector: "vector", color1: "color", color2: "color" }, outputs: ["color", "fac"],
      params: { size: 10, color1: "#e6e6e6", color2: "#262626" },
      eval: (i, p) => {
        const size = Math.max(1e-6, Number(p.size) || 10);
        const parity = (Math.floor(i.vector[0] / size + 1e-6) + Math.floor(i.vector[1] / size + 1e-6) + Math.floor(i.vector[2] / size + 1e-6)) & 1;
        return { color: parity ? i.color2 : i.color1, fac: parity };
      }
    },
    noise: {
      label: "Noise", category: "Texture", inputs: { vector: "vector" }, outputs: ["fac", "color"],
      params: { size: 20, detail: 4, roughness: 0.5, distortion: 0 },
      eval: (i, p) => {
        const s = 1 / Math.max(1e-6, Number(p.size) || 20);
        let q = [i.vector[0] * s, i.vector[1] * s, i.vector[2] * s];
        const dist = Number(p.distortion) || 0;
        if (dist) q = [q[0] + dist * perlin(q[0] + 5.2, q[1], q[2]), q[1] + dist * perlin(q[0], q[1] + 1.3, q[2]), q[2] + dist * perlin(q[0], q[1], q[2] + 7.7)];
        const r = clamp(Number(p.roughness ?? 0.5), 0, 1), d = Number(p.detail) || 4;
        const fac = fbm(q, d, r);
        return { fac, color: [fac, fbm([q[0] + 31.4, q[1], q[2]], d, r), fbm([q[0], q[1] + 47.1, q[2]], d, r)] };
      }
    },
    voronoi: {
      label: "Voronoi", category: "Texture", inputs: { vector: "vector" }, outputs: ["distance", "color"], params: { size: 15 },
      eval: (i, p) => { const s = 1 / Math.max(1e-6, Number(p.size) || 15); const v = voronoi([i.vector[0] * s, i.vector[1] * s, i.vector[2] * s]); return { distance: v.distance, color: v.color }; }
    },
    wave: {
      label: "Waves / Rings", category: "Texture", inputs: { vector: "vector" }, outputs: ["fac"],
      params: { size: 8, kind: "bands", axis: "x", distortion: 0 },
      eval: (i, p) => {
        const s = 1 / Math.max(1e-6, Number(p.size) || 8), q = i.vector.map(c => c * s), ax = { x: 0, y: 1, z: 2 }[p.axis] ?? 0;
        let t = p.kind === "rings" ? Math.hypot(q[(ax + 1) % 3], q[(ax + 2) % 3]) : q[ax];
        const dist = Number(p.distortion) || 0;
        if (dist) t += dist * (fbm([q[0] * 0.5, q[1] * 0.5, q[2] * 0.5], 3, 0.5) - 0.5) * 4;
        return { fac: 0.5 + 0.5 * Math.sin(t * 2 * Math.PI) };
      }
    },
    gradient: {
      label: "Gradient", category: "Texture", inputs: { vector: "vector" }, outputs: ["fac"], params: { axis: "y", from: 0, to: 100 },
      eval: (i, p) => { const ax = { x: 0, y: 1, z: 2 }[p.axis] ?? 1, a = Number(p.from) || 0, b = Number(p.to ?? 100); return { fac: clamp((i.vector[ax] - a) / ((b - a) || 1), 0, 1) }; }
    },
    image: {
      label: "Image Texture", category: "Texture", inputs: { vector: "vector" }, outputs: ["color", "alpha"],
      params: { image: "", name: "", udim: null, projection: "uv", boxSize: 50, blend: 0.2, interpolation: "linear", extension: "repeat", colorSpace: "srgb" },
      // projection "uv" uses the mesh UVs (or the vector input when linked); "box" projects from
      // three sides in object space (for shapes without UVs), blending across edges.
      eval: (i, p, ctx, linked) => {
        const closest = p.interpolation === "closest", clip = p.extension === "clip";
        const fetch = (u, v) => {
          let tex = ctx.textures[p.image];
          if (p.udim && typeof p.udim === "object") { tex = ctx.textures[p.udim[udimTile(u, v)]]; if (!tex) return [0, 0, 0, 0]; u = fract(u); v = fract(v); }
          const c = sampleImage(tex, u, v, closest, clip);
          // Images hold their stored values; colour images are sRGB-encoded, data maps (roughness, height) are not.
          return p.colorSpace === "linear" || !tex ? c : [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2]), c[3]];
        };
        let c;
        if (p.projection === "box") {
          const size = Math.max(1e-6, Number(p.boxSize) || 50);
          const q = linked.vector ? i.vector : ctx.object, n = ctx.objectNormal;
          let w = [Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])].map(a => Math.pow(a, 1 + 8 * (1 - clamp(Number(p.blend ?? 0.2), 0, 1))));
          const ws = w[0] + w[1] + w[2] || 1;
          w = w.map(x => x / ws);
          const cx = fetch(q[2] / size, q[1] / size), cy = fetch(q[0] / size, q[2] / size), cz = fetch(q[0] / size, q[1] / size);
          c = [0, 1, 2, 3].map(k => cx[k] * w[0] + cy[k] * w[1] + cz[k] * w[2]);
        } else {
          const uv = linked.vector ? i.vector : [ctx.uv[0], ctx.uv[1], 0];
          c = fetch(uv[0], uv[1]);
        }
        return { color: [c[0], c[1], c[2]], alpha: c[3] };
      }
    },
    colorRamp: {
      label: "Colour Ramp", category: "Convert", inputs: { fac: "value" }, outputs: ["color", "alpha"],
      params: { stops: [{ pos: 0, color: "#000000" }, { pos: 1, color: "#ffffff" }], interpolation: "linear" },
      eval: (i, p) => {
        const stops = (p.stops || []).map(s => ({ pos: clamp(Number(s.pos) || 0, 0, 1), color: hexOrArray(s.color, [0, 0, 0]) })).sort((a, b) => a.pos - b.pos);
        if (!stops.length) return { color: [0, 0, 0], alpha: 1 };
        const f = clamp(i.fac, 0, 1);
        if (f <= stops[0].pos) return { color: stops[0].color, alpha: 1 };
        for (let k = 1; k < stops.length; k++) {
          if (f <= stops[k].pos) {
            if (p.interpolation === "constant") return { color: stops[k - 1].color, alpha: 1 };
            const t = (f - stops[k - 1].pos) / ((stops[k].pos - stops[k - 1].pos) || 1);
            return { color: [0, 1, 2].map(c => lerp(stops[k - 1].color[c], stops[k].color[c], t)), alpha: 1 };
          }
        }
        return { color: stops[stops.length - 1].color, alpha: 1 };
      }
    },
    mix: {
      label: "Mix Colours", category: "Colour", inputs: { fac: "value", a: "color", b: "color" }, outputs: ["color"],
      params: { blend: "mix", fac: 0.5, a: "#808080", b: "#ffffff", clamp: true },
      eval: (i, p) => {
        const f = clamp(i.fac, 0, 1), a = i.a, b = i.b;
        const ops = {
          mix: (x, y) => y, multiply: (x, y) => x * y, add: (x, y) => x + y, subtract: (x, y) => x - y,
          screen: (x, y) => 1 - (1 - x) * (1 - y), overlay: (x, y) => (x < 0.5 ? 2 * x * y : 1 - 2 * (1 - x) * (1 - y)),
          darken: Math.min, lighten: Math.max, difference: (x, y) => Math.abs(x - y)
        };
        const op = ops[p.blend] || ops.mix;
        const out = [0, 1, 2].map(k => lerp(a[k], op(a[k], b[k]), f));
        return { color: p.clamp === false ? out : out.map(v => clamp(v, 0, 1e6)) };
      }
    },
    math: {
      label: "Maths", category: "Convert", inputs: { a: "value", b: "value" }, outputs: ["value"], params: { op: "multiply", a: 0.5, b: 0.5, clamp: false },
      eval: (i, p) => {
        const a = i.a, b = i.b;
        const ops = { add: a + b, subtract: a - b, multiply: a * b, divide: b ? a / b : 0, power: Math.pow(Math.abs(a), b), minimum: Math.min(a, b), maximum: Math.max(a, b), sine: Math.sin(a), absolute: Math.abs(a), greater: a > b ? 1 : 0, less: a < b ? 1 : 0, modulo: b ? a - b * Math.floor(a / b) : 0 };
        const v = ops[p.op] ?? a * b;
        return { value: p.clamp ? clamp(v, 0, 1) : v };
      }
    },
    invert: { label: "Invert", category: "Colour", inputs: { color: "color", fac: "value" }, outputs: ["color"], params: { fac: 1, color: "#000000" }, eval: i => ({ color: i.color.map(c => lerp(c, 1 - c, clamp(i.fac, 0, 1))) }) },
    bump: {
      label: "Bump", category: "Vector", inputs: { height: "value" }, outputs: ["normal"], params: { strength: 1, distance: 0.5, height: 0 },
      // Evaluated by the renderer with nudged positions (see evaluateGraph).
      eval: () => ({ normal: null })
    }
  };

  // Default value for an input when nothing is linked to it.
  function inputDefault(node, name, kind, material) {
    const p = node.params || {};
    if (p[name] != null) return kind === "color" ? hexOrArray(p[name], [0.5, 0.5, 0.5]) : kind === "vector" ? (Array.isArray(p[name]) ? p[name] : [0, 0, 0]) : Number(p[name]) || 0;
    if (node.type === "output" && material) {
      if (name === "baseColor") return material.base;
      if (name === "roughness") return material.rough;
      if (name === "metalness") return material.metal;
      if (name === "emission") return material.emissionStrength || 0;
      if (name === "alpha") return 1 - material.transmission;
    }
    return kind === "color" ? [0.5, 0.5, 0.5] : kind === "vector" ? null : 0;
  }

  // Validate a graph and return the problems found (empty = valid).
  function validateGraph(graph) {
    const problems = [];
    if (!graph || typeof graph !== "object" || !graph.nodes) return ["Material graph is missing its nodes."];
    const ids = Object.keys(graph.nodes);
    const outputs = ids.filter(id => graph.nodes[id].type === "output");
    if (outputs.length !== 1) problems.push(`A material graph needs exactly one Material Output (found ${outputs.length}).`);
    for (const id of ids) if (!NODES[graph.nodes[id].type]) problems.push(`Unknown node type "${graph.nodes[id].type}".`);
    for (const link of graph.links || []) {
      const [a, out] = link.from || [], [b, inp] = link.to || [];
      if (!graph.nodes[a] || !graph.nodes[b]) { problems.push("A link points at a node that does not exist."); continue; }
      if (!NODES[graph.nodes[a].type]?.outputs.includes(out)) problems.push(`"${out}" is not an output of ${NODES[graph.nodes[a].type]?.label || a}.`);
      if (!(inp in (NODES[graph.nodes[b].type]?.inputs || {}))) problems.push(`"${inp}" is not an input of ${NODES[graph.nodes[b].type]?.label || b}.`);
    }
    // Cycles
    const into = new Map();
    for (const link of graph.links || []) { if (!into.has(link.to[0])) into.set(link.to[0], []); into.get(link.to[0]).push(link.from[0]); }
    const state = {};
    const visit = id => { if (state[id] === 1) return true; if (state[id] === 2) return false; state[id] = 1; for (const up of into.get(id) || []) if (visit(up)) return true; state[id] = 2; return false; };
    if (ids.some(id => visit(id))) problems.push("The graph has a loop; connections must flow one way.");
    return problems;
  }

  // Build an evaluator: (ctx) -> { base, rough, metal, emission, alpha, bumpNormal? }.
  function compileGraph(graph, material) {
    if (validateGraph(graph).length) return null;
    const nodes = graph.nodes;
    const outId = Object.keys(nodes).find(id => nodes[id].type === "output");
    const linkTo = new Map();
    for (const l of graph.links || []) linkTo.set(`${l.to[0]}:${l.to[1]}`, l.from);
    const run = (ctx, cache) => {
      const evalNode = id => {
        if (cache.has(id)) return cache.get(id);
        const node = nodes[id], def = NODES[node.type], inputs = {}, linked = {};
        for (const [name, kind] of Object.entries(def.inputs)) {
          const from = linkTo.get(`${id}:${name}`);
          if (from) {
            linked[name] = true;
            const v = evalNode(from[0])[from[1]];
            inputs[name] = kind === "value" ? asValue(v ?? 0) : kind === "color" ? asColor(v ?? 0) : (v == null ? null : asColor(v));
          } else inputs[name] = inputDefault(node, name, kind, material);
        }
        if (def.inputs.vector && !linked.vector && inputs.vector == null) inputs.vector = node.type === "image" ? [ctx.uv[0], ctx.uv[1], 0] : ctx.object;
        const result = def.eval(inputs, node.params || {}, ctx, linked);
        cache.set(id, result);
        return result;
      };
      return { evalNode, value: (name, kind) => {
        const from = linkTo.get(`${outId}:${name}`);
        if (!from) {
          // A value typed on the output node itself overrides the object's material.
          const typed = (nodes[outId].params || {})[name];
          if (typed == null || name === "normal") return undefined;
          return kind === "value" ? Number(typed) || 0 : hexOrArray(typed, undefined);
        }
        const v = evalNode(from[0])[from[1]];
        return kind === "value" ? asValue(v) : asColor(v);
      } };
    };
    const bumpFrom = linkTo.get(`${outId}:normal`);
    const bumpNode = bumpFrom && nodes[bumpFrom[0]]?.type === "bump" ? bumpFrom[0] : null;
    const heightFrom = bumpNode ? linkTo.get(`${bumpNode}:height`) : null;
    return ctx => {
      const r = run(ctx, new Map());
      const out = {};
      const base = r.value("baseColor", "color"); if (base) out.base = base.map(v => Math.max(0, v));
      const rough = r.value("roughness", "value"); if (rough !== undefined) out.rough = clamp(rough, 0.02, 1);
      const metal = r.value("metalness", "value"); if (metal !== undefined) out.metal = clamp(metal, 0, 1);
      const emission = r.value("emission", "value"); if (emission !== undefined) out.emission = Math.max(0, emission);
      const alpha = r.value("alpha", "value"); if (alpha !== undefined) out.alpha = clamp(alpha, 0, 1);
      if (heightFrom && ctx.nudge) {
        // Height at the point and nudged along the two surface directions -> tilted normal.
        const bp = nodes[bumpNode].params || {};
        const h = Math.max(1e-4, Number(bp.distance) || 0.5);
        const height = c => asValue(run(c, new Map()).evalNode(heightFrom[0])[heightFrom[1]]);
        const h0 = asValue(r.evalNode(heightFrom[0])[heightFrom[1]]);
        const ht = height(ctx.nudge(0, h)), hb = height(ctx.nudge(1, h));
        const k = (Number(bp.strength ?? 1)) / h;
        out.bump = [-(ht - h0) * k, -(hb - h0) * k]; // slope along tangent and bitangent
      }
      return out;
    };
  }

  // Starter graphs for the editor and for Sentra.
  const PRESETS = {
    checker: () => ({ nodes: { out: { type: "output", x: 520, y: 80 }, tex: { type: "checker", params: { size: 10, color1: "#e8e8e8", color2: "#2a2a2a" }, x: 240, y: 60 } }, links: [{ from: ["tex", "color"], to: ["out", "baseColor"] }] }),
    marble: () => ({ nodes: { out: { type: "output", params: { roughness: 0.15 }, x: 640, y: 80 }, wave: { type: "wave", params: { size: 30, kind: "bands", axis: "x", distortion: 3 }, x: 200, y: 60 }, ramp: { type: "colorRamp", params: { stops: [{ pos: 0, color: "#f4f1ea" }, { pos: 0.7, color: "#d9d4c8" }, { pos: 1, color: "#5b5650" }] }, x: 420, y: 60 } }, links: [{ from: ["wave", "fac"], to: ["ramp", "fac"] }, { from: ["ramp", "color"], to: ["out", "baseColor"] }] }),
    wood: () => ({ nodes: { out: { type: "output", params: { roughness: 0.45 }, x: 640, y: 80 }, rings: { type: "wave", params: { size: 4, kind: "rings", axis: "y", distortion: 0.6 }, x: 200, y: 60 }, ramp: { type: "colorRamp", params: { stops: [{ pos: 0, color: "#6b3f1f" }, { pos: 0.55, color: "#a8703f" }, { pos: 1, color: "#c58f5b" }] }, x: 420, y: 60 } }, links: [{ from: ["rings", "fac"], to: ["ramp", "fac"] }, { from: ["ramp", "color"], to: ["out", "baseColor"] }] }),
    rustyMetal: () => ({ nodes: { out: { type: "output", x: 700, y: 80 }, noise: { type: "noise", params: { size: 12, detail: 6, roughness: 0.6 }, x: 160, y: 80 }, ramp: { type: "colorRamp", params: { stops: [{ pos: 0.45, color: "#9aa0a6" }, { pos: 0.62, color: "#7a3d1c" }] , interpolation: "linear" }, x: 400, y: 20 }, metal: { type: "math", params: { op: "less", b: 0.55 }, x: 400, y: 180 } }, links: [{ from: ["noise", "fac"], to: ["ramp", "fac"] }, { from: ["ramp", "color"], to: ["out", "baseColor"] }, { from: ["noise", "fac"], to: ["metal", "a"] }, { from: ["metal", "value"], to: ["out", "metalness"] }] }),
    bumpyPaint: () => ({ nodes: { out: { type: "output", params: { roughness: 0.4 }, x: 640, y: 80 }, noise: { type: "noise", params: { size: 3, detail: 3, roughness: 0.5 }, x: 200, y: 160 }, bump: { type: "bump", params: { strength: 0.4, distance: 0.4 }, x: 420, y: 180 } }, links: [{ from: ["noise", "fac"], to: ["bump", "height"] }, { from: ["bump", "normal"], to: ["out", "normal"] }] }),
    image: (hash, name) => ({ nodes: { out: { type: "output", x: 620, y: 80 }, coords: { type: "texcoord", x: 20, y: 80 }, place: { type: "mapping", x: 200, y: 80 }, img: { type: "image", params: { image: hash || "", name: name || "", projection: "uv" }, x: 400, y: 60 } }, links: [{ from: ["coords", "uv"], to: ["place", "vector"] }, { from: ["place", "vector"], to: ["img", "vector"] }, { from: ["img", "color"], to: ["out", "baseColor"] }] })
  };

  // Box projection needs a 3D position and UV projection needs UVs. Point the Texture
  // Coordinates output feeding an image node (directly or through Texture Placement)
  // at the one its projection uses. Changes the graph in place; returns it.
  function matchCoordinates(graph, imageId) {
    const want = graph.nodes[imageId]?.params?.projection === "box" ? "object" : "uv";
    let link = graph.links.find(l => l.to[0] === imageId && l.to[1] === "vector");
    for (let hops = 0; link && hops < 4; hops++) {
      const src = graph.nodes[link.from[0]];
      if (src?.type === "texcoord") { if (link.from[1] === "uv" || link.from[1] === "object") link.from[1] = want; break; }
      if (src?.type !== "mapping") break;
      const from = link.from[0];
      link = graph.links.find(l => l.to[0] === from && l.to[1] === "vector");
    }
    return graph;
  }

  const RenderNodes = { NODES, PRESETS, compileGraph, matchCoordinates, validateGraph, sampleImage, udimTile, perlin, fbm, voronoi };
  if (typeof module === "object" && module.exports) module.exports = RenderNodes;
  root.ContinuumRenderNodes = RenderNodes;
})(typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : globalThis);
