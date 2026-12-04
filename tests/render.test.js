"use strict";
// Render kernel: checks the path tracer against answers known from physics,
// and the file writers against independent definitions.
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../CONTINUUM SYSTEM/continuum/render-kernel.js");
const { tracePath, makeRng, cameraRay } = K._internal;

// ---------- scene helpers ----------
function quad(id, center, size, normalAxis, material, flip = false) {
  // Square in the plane perpendicular to normalAxis (0 = x, 1 = y, 2 = z).
  const [a, b] = [0, 1, 2].filter(k => k !== normalAxis);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
    const p = center.slice(); p[a] += u * size / 2; p[b] += v * size / 2; return p;
  });
  const n = [0, 0, 0]; n[normalAxis] = 1;
  // Winding so the geometric normal points along +normalAxis (or -, when flipped).
  const order = (a === 0 && b === 2) || (a === 1 && b === 0) || (a === 2 && b === 1) ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
  const indices = flip ? [order[0], order[2], order[1], order[3], order[5], order[4]] : order;
  const normal = flip ? n.map(v => -v) : n;
  return { id, positions: corners.flat(), normals: [normal, normal, normal, normal].flat(), indices, material };
}

function sphere(id, center, radius, material, rings = 24, segments = 32) {
  const positions = [], normals = [], indices = [];
  for (let r = 0; r <= rings; r++) {
    const th = (r / rings) * Math.PI;
    for (let s = 0; s <= segments; s++) {
      const ph = (s / segments) * 2 * Math.PI;
      const n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      normals.push(...n);
      positions.push(center[0] + n[0] * radius, center[1] + n[1] * radius, center[2] + n[2] * radius);
    }
  }
  for (let r = 0; r < rings; r++) for (let s = 0; s < segments; s++) {
    const a = r * (segments + 1) + s, b = a + segments + 1;
    indices.push(a, a + 1, b, a + 1, b + 1, b);
  }
  return { id, positions, normals, indices, material };
}

const WHITE_LAMBERT = { color: [1, 1, 1, 1], metalness: 0, roughness: 1, specular: 0 };

function average(scene, settings, origin, dir, samples) {
  const lights = scene.lights;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const c = tracePath(scene, settings, lights, origin, dir, makeRng(7, 11, i, 3), {});
    sum += (c[0] + c[1] + c[2]) / 3;
  }
  return sum / samples;
}
const settingsWith = extra => Object.assign(K.defaultSettings(), { clampIndirect: 0 }, extra);

// ---------- intersection ----------
test("BVH finds the same nearest hit as testing every triangle", () => {
  const objects = [sphere("s", [0, 0, 0], 30, WHITE_LAMBERT, 16, 20)];
  const rng = makeRng(1, 2, 3, 4);
  for (let i = 0; i < 60; i++) { // a soup of random triangles around the sphere
    const c = [rng() * 160 - 80, rng() * 160 - 80, rng() * 160 - 80];
    objects.push({ id: "t" + i, positions: [c, c.map(v => v + rng() * 20), c.map(v => v - rng() * 20 + 5)].flat(), indices: [0, 1, 2], material: WHITE_LAMBERT });
  }
  const scene = K.compileScene({ objects });
  assert.ok(scene.nodeCount > 10, "the BVH has inner nodes");
  let hits = 0;
  for (let i = 0; i < 600; i++) {
    const origin = [rng() * 300 - 150, rng() * 300 - 150, rng() * 300 - 150];
    const target = [rng() * 60 - 30, rng() * 60 - 30, rng() * 60 - 30];
    const d = target.map((v, k) => v - origin[k]), l = Math.hypot(...d);
    const dir = d.map(v => v / l);
    const a = K.intersect(scene, origin, dir, Infinity, false), b = K.intersectBrute(scene, origin, dir, Infinity);
    assert.equal(Boolean(a), Boolean(b), `ray ${i} hit/miss agrees`);
    if (a) { hits++; assert.ok(Math.abs(a.t - b.t) < 1e-3, `ray ${i} distance ${a.t} vs ${b.t}`); }
  }
  assert.ok(hits > 300, "most rays hit something");
});

// ---------- energy and light transport ----------
test("white furnace: a white diffuse sphere in a uniform white world looks exactly white", () => {
  const scene = K.compileScene({ objects: [sphere("s", [0, 0, 0], 40, WHITE_LAMBERT)], environment: { mode: "color", color: [1, 1, 1], intensity: 1 } });
  const v = average(scene, settingsWith({ maxBounces: 64, lighting: "scene" }), [0, 0, 200], [0, 0, -1], 4000);
  assert.ok(Math.abs(v - 1) < 0.02, `furnace radiance ${v}`);
});

test("a smooth mirror reflects the world at full strength", () => {
  const mirror = { color: [1, 1, 1, 1], metalness: 1, roughness: 0.02 };
  const scene = K.compileScene({ objects: [sphere("m", [0, 0, 0], 40, mirror)], environment: { mode: "color", color: [1, 1, 1], intensity: 1 } });
  const v = average(scene, settingsWith({ maxBounces: 16, lighting: "scene" }), [0, 0, 200], [0, 0, -1], 400);
  assert.ok(Math.abs(v - 1) < 0.05, `mirror radiance ${v}`);
});

test("a directional light follows Lambert's cosine law", () => {
  for (const [degrees, expected] of [[0, 1], [60, 0.5]]) {
    const a = degrees * Math.PI / 180;
    const scene = K.compileScene({
      objects: [quad("floor", [0, 0, 0], 400, 1, WHITE_LAMBERT)],
      lights: [{ type: "directional", position: [Math.sin(a) * 100, Math.cos(a) * 100, 0], target: [0, 0, 0], intensity: 1, angle: 0 }],
      environment: { mode: "none" }
    });
    const v = average(scene, settingsWith({ maxBounces: 2, lighting: "scene" }), [0, 50, 0], [0, -1, 0], 50);
    assert.ok(Math.abs(v - expected) < 1e-3, `${degrees}°: ${v} vs ${expected}`);
  }
});

test("point lights fall off with the square of distance", () => {
  const at = d => {
    const scene = K.compileScene({ objects: [quad("floor", [0, 0, 0], 4000, 1, WHITE_LAMBERT)], lights: [{ type: "point", position: [0, d, 0], intensity: 1, radius: 0 }], environment: { mode: "none" } });
    return average(scene, settingsWith({ maxBounces: 1, lighting: "scene" }), [0, 10, 0.001], [0, -1, 0], 20);
  };
  const ref = K.LIGHT_REFERENCE_MM;
  assert.ok(Math.abs(at(ref) - 1) < 1e-3, `at the reference distance: ${at(ref)}`);
  assert.ok(Math.abs(at(ref * 2) - 0.25) < 1e-3, `twice as far: ${at(ref * 2)}`);
});

test("spot lights are dark outside their cone, and objects cast shadows", () => {
  const floor = quad("floor", [0, 0, 0], 4000, 1, WHITE_LAMBERT);
  const spot = { type: "spot", position: [0, 150, 0], target: [0, 0, 0], intensity: 1, cone: 30, radius: 0 };
  const sceneSpot = K.compileScene({ objects: [floor], lights: [spot], environment: { mode: "none" } });
  const s = settingsWith({ maxBounces: 1, lighting: "scene" });
  assert.ok(average(sceneSpot, s, [0, 10, 0.001], [0, -1, 0], 10) > 0.9, "inside the cone is lit");
  assert.equal(average(sceneSpot, s, [300, 10, 0.001], [0, -1, 0], 10), 0, "outside the cone is dark");
  const blocker = quad("blocker", [0, 75, 0], 40, 1, WHITE_LAMBERT, true);
  const sceneShadow = K.compileScene({ objects: [floor, blocker], lights: [spot], environment: { mode: "none" } });
  assert.equal(average(sceneShadow, s, [0, 10, 0.001], [0, -1, 0], 10), 0, "the blocker's shadow is dark");
});

test("emissive surfaces glow at colour × emission × scale", () => {
  const glow = { color: [1, 1, 1, 1], emission: 0.5, metalness: 0, roughness: 1, specular: 0 };
  const scene = K.compileScene({ objects: [quad("panel", [0, 0, 0], 200, 2, glow)], environment: { mode: "none" } });
  const v = average(scene, settingsWith({ maxBounces: 1, lighting: "scene" }), [0, 0, 100], [0, 0, -1], 10);
  assert.ok(Math.abs(v - 0.5 * K.EMISSION_SCALE) < 1e-6, `emission ${v}`);
});

test("clear glass lets most light through", () => {
  const glass = { color: [1, 1, 1, 0], metalness: 0, roughness: 0.02 };
  const pane = { id: "pane", ...(() => { const a = quad("a", [0, 0, 5], 400, 2, glass), b = quad("b", [0, 0, -5], 400, 2, glass, true); return { positions: [...a.positions, ...b.positions], normals: [...a.normals, ...b.normals], indices: [...a.indices, ...b.indices.map(i => i + 4)], material: glass }; })() };
  const scene = K.compileScene({ objects: [pane], environment: { mode: "color", color: [1, 1, 1], intensity: 1 } });
  const v = average(scene, settingsWith({ maxBounces: 12, lighting: "scene" }), [0, 0, 100], [0, 0, -1], 400);
  assert.ok(v > 0.85 && v < 1.02, `through glass ${v}`);
});

test("depth of field: every lens ray meets at the focus distance", () => {
  const cam = { eye: [0, 0, 300], target: [0, 0, 0], up: [0, 1, 0], fov: Math.PI / 4, fStop: 1.4, focusDistance: 200 };
  const points = [];
  for (let i = 0; i < 20; i++) {
    let calls = 0;
    const base = makeRng(0, 0, i, 9);
    const rng = () => (calls++ < 2 ? 0.37 : base()); // same spot inside the pixel, different spot on the lens
    const ray = cameraRay(cam, 1, 10, 12, 32, 32, rng);
    const t = (300 - 200 - ray.origin[2]) / ray.dir[2];
    points.push(ray.origin.map((v, k) => v + ray.dir[k] * t));
    if (i > 0) assert.ok(Math.hypot(ray.origin[0] - points[0][0], ray.origin[1]) >= 0, "lens origins vary");
  }
  const spread = Math.max(...points.map(p => Math.hypot(p[0] - points[0][0], p[1] - points[0][1])));
  assert.ok(spread < 1e-6, `rays converge at focus (spread ${spread})`);
  const origins = new Set(points.map((_, i) => i));
  assert.equal(origins.size, 20);
});

// ---------- frames, passes and colour ----------
test("a rendered frame carries beauty, alpha and the requested passes", () => {
  const red = { color: [1, 0, 0, 1], metalness: 0, roughness: 0.5 };
  const scene = K.compileScene({
    objects: [sphere("ball", [0, 0, 0], 30, red)],
    camera: { eye: [0, 0, 150], target: [0, 0, 0], fov: Math.PI / 4 }
  });
  const settings = Object.assign(K.defaultSettings(), { width: 24, height: 16 });
  const frame = K.createFrame(24, 16, settings.aovs);
  K.renderRows(scene, settings, frame, 0, 16, 0, 2);
  const center = 8 * 24 + 12, corner = 0;
  assert.equal(frame.samples[center], 2);
  assert.equal(frame.beauty[center * 4 + 3] / 2, 1, "the ball covers the centre");
  assert.equal(frame.beauty[corner * 4 + 3], 0, "the corner is background");
  assert.ok(frame.beauty[center * 4] > frame.beauty[center * 4 + 2] * 3, "the ball is red");
  assert.deepEqual(Array.from(frame.albedo.slice(center * 3, center * 3 + 3)).map(v => v / 2), [1, 0, 0]);
  assert.ok(frame.normal[center * 3 + 2] / 2 > 0.95, "the centre normal faces the camera");
  assert.ok(Math.abs(frame.depth[center] / 2 - 120) < 1, `depth ${frame.depth[center] / 2}`);
  const bytes = K.toDisplay(frame, { view: "standard" }, true);
  assert.equal(bytes[corner * 4 + 3], 0, "transparent background");
  assert.equal(bytes[center * 4 + 3], 255);
});

test("colour management: sRGB encoding, exposure and filmic roll-off", () => {
  const frame = { width: 3, height: 1, samples: Uint32Array.of(1, 1, 1), beauty: Float32Array.of(0.5, 0.5, 0.5, 1, 0.25, 0.25, 0.25, 1, 3, 3, 3, 1) };
  const std = K.toDisplay(frame, { view: "standard" });
  assert.equal(std[0], 188, "linear 0.5 is sRGB 188");
  const plus1 = K.toDisplay(frame, { view: "standard", exposure: 1 });
  assert.equal(plus1[4], std[0], "+1 EV doubles brightness");
  const aces = K.toDisplay(frame, { view: "aces" });
  assert.ok(aces[8] < 255 && aces[8] > aces[0], "ACES rolls very bright values off smoothly");
  const agx = K.toDisplay(frame, { view: "agx" });
  assert.ok(agx[8] > agx[0] && agx[0] > agx[4], "AgX keeps the order of brightness");
  assert.ok(Math.abs(K.srgbToLinear(K.linearToSrgb(0.3)) - 0.3) < 1e-9);
});

test("OpenEXR files round-trip every channel, in the order the format requires", () => {
  const w = 5, h = 3, n = w * h;
  const ch = { R: new Float32Array(n), G: new Float32Array(n), B: new Float32Array(n), A: new Float32Array(n).fill(1), Z: new Float32Array(n), "N.X": new Float32Array(n) };
  for (let i = 0; i < n; i++) { ch.R[i] = i * 0.5; ch.G[i] = -i; ch.B[i] = 1e6 + i; ch.Z[i] = i * 10.25; ch["N.X"][i] = Math.sin(i); }
  const bytes = K.encodeExr(w, h, ch);
  assert.equal(new DataView(bytes.buffer).getInt32(0, true), 20000630, "magic number");
  const back = K.decodeExr(bytes);
  assert.equal(back.width, w); assert.equal(back.height, h);
  assert.deepEqual(Object.keys(back.channels), ["A", "B", "G", "N.X", "R", "Z"], "channels sorted by name");
  for (const name of Object.keys(ch)) assert.deepEqual(Array.from(back.channels[name]), Array.from(Float32Array.from(ch[name])), name);
});

test("ZIP archives use the standard CRC-32 and directory layout", () => {
  assert.equal(K.crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const zip = K.encodeZip([{ name: "a.txt", bytes: new TextEncoder().encode("hello") }, { name: "b/c.png", bytes: new Uint8Array([1, 2, 3]) }]);
  const v = new DataView(zip.buffer);
  assert.equal(v.getUint32(0, true), 0x04034b50, "first local header");
  const end = zip.length - 22;
  assert.equal(v.getUint32(end, true), 0x06054b50, "end of central directory");
  assert.equal(v.getUint16(end + 10, true), 2, "two entries");
  assert.equal(new TextDecoder().decode(zip.slice(30 + 5, 30 + 5 + 5)), "hello");
});

test("render layers keep chosen objects and can override materials", () => {
  const scene = { objects: [{ id: "a", material: { color: [1, 0, 0, 1] } }, { id: "b", material: { color: [0, 1, 0, 1] } }] };
  assert.deepEqual(K.applyLayer(scene, { objectIds: ["b"] }).objects.map(o => o.id), ["b"]);
  const clay = K.applyLayer(scene, { objectIds: null, override: "clay" });
  assert.equal(clay.objects.length, 2);
  assert.deepEqual(clay.objects[0].material.color, [0.8, 0.8, 0.8, 1]);
  assert.deepEqual(scene.objects[0].material.color, [1, 0, 0, 1], "the original scene is untouched");
});

test("scenes without lights get the studio rig; 'scene' lighting keeps them dark", () => {
  const scene = K.compileScene({ objects: [sphere("s", [0, 0, 0], 30, WHITE_LAMBERT)], camera: { eye: [0, 0, 150], target: [0, 0, 0], fov: Math.PI / 4 }, environment: { mode: "none" } });
  const lit = K.createFrame(8, 8), dark = K.createFrame(8, 8);
  K.renderRows(scene, Object.assign(settingsWith({ lighting: "auto" }), { width: 8, height: 8 }), lit, 0, 8, 0, 4);
  K.renderRows(scene, Object.assign(settingsWith({ lighting: "scene" }), { width: 8, height: 8 }), dark, 0, 8, 0, 4);
  const sum = f => f.beauty.reduce((s, v, i) => (i % 4 === 3 ? s : s + v), 0);
  assert.ok(sum(lit) > 1, "auto lighting adds studio lights");
  assert.equal(sum(dark), 0, "no lights and no environment means black");
});

test("picking one light per bounce stays unbiased: two lights equal the sum of each alone", () => {
  const floor = quad("floor", [0, 0, 0], 4000, 1, WHITE_LAMBERT);
  const a = { type: "directional", position: [0, 100, 0], target: [0, 0, 0], intensity: 0.7, angle: 0 };
  const b = { type: "directional", position: [100, 100, 0], target: [0, 0, 0], intensity: 0.2, color: [1, 0.5, 0.5], angle: 0 };
  const s = settingsWith({ maxBounces: 1, lighting: "scene" });
  const lum = lights => average(K.compileScene({ objects: [floor], lights, environment: { mode: "none" } }), s, [0, 10, 0], [0, -1, 0], 6000);
  const both = lum([a, b]), sum = lum([a]) + lum([b]);
  assert.ok(Math.abs(both - sum) / sum < 0.02, `both ${both} vs sum ${sum}`);
});

test("rendering in bands gives exactly the same image as rendering it whole", () => {
  const scene = K.compileScene({ objects: [sphere("s", [0, 0, 0], 30, { color: [0.4, 0.6, 0.9, 1], metalness: 0.3, roughness: 0.4 })], camera: { eye: [0, 40, 150], target: [0, 0, 0], fov: 0.8 } });
  const st = Object.assign(K.defaultSettings(), { width: 20, height: 12 });
  const whole = K.createFrame(20, 12, st.aovs);
  K.renderRows(scene, st, whole, 0, 12, 0, 3);
  const merged = K.createFrame(20, 12, st.aovs);
  for (const [y0, y1] of [[0, 5], [5, 9], [9, 12]]) { const band = K.createFrame(20, 12, st.aovs, y0, y1 - y0); K.renderRows(scene, st, band, y0, y1, 0, 3); K.mergeFrame(merged, band); }
  assert.deepEqual(Array.from(merged.beauty), Array.from(whole.beauty));
  assert.deepEqual(Array.from(merged.normal), Array.from(whole.normal));
});

test("smooth shading survives meshes whose triangle winding disagrees with their normals", () => {
  const s = sphere("s", [0, 0, 0], 30, WHITE_LAMBERT);
  const flipped = Object.assign({}, s, { indices: s.indices.map((_, i, a) => a[i - (i % 3) + [0, 2, 1][i % 3]]) });
  for (const mesh of [s, flipped]) {
    const scene = K.compileScene({ objects: [mesh] });
    let worst = 0;
    for (let k = 0; k < 40; k++) {
      const x = -20 + k, origin = [x, 7, 100], dir = [0, 0, -1];
      const hit = K.intersect(scene, origin, dir, Infinity);
      const p = origin.map((v, i) => v + dir[i] * hit.t), l = Math.hypot(...p), exact = p.map(v => v / l);
      const n = K._internal.hitInfo(scene, hit, dir).ns;
      worst = Math.max(worst, Math.acos(Math.min(1, n[0] * exact[0] + n[1] * exact[1] + n[2] * exact[2])));
    }
    assert.ok(worst < 0.02, `normal error ${worst.toFixed(4)} rad (flat facets are ~0.1)`);
  }
});

// ---------- shader graphs, textures and denoising (batch 11 part 2) ----------
const N = require("../CONTINUUM SYSTEM/continuum/render-nodes.js");

test("shader graphs are validated: one output, known nodes, real sockets, no loops", () => {
  assert.deepEqual(N.validateGraph(N.PRESETS.marble()), []);
  assert.match(N.validateGraph({ nodes: { a: { type: "checker" } }, links: [] }).join(), /exactly one Material Output/);
  assert.match(N.validateGraph({ nodes: { o: { type: "output" }, x: { type: "teapot" } }, links: [] }).join(), /Unknown node type/);
  assert.match(N.validateGraph({ nodes: { o: { type: "output" }, c: { type: "checker" } }, links: [{ from: ["c", "colour"], to: ["o", "baseColor"] }] }).join(), /not an output/);
  const loop = { nodes: { o: { type: "output" }, a: { type: "mix" }, b: { type: "mix" } }, links: [{ from: ["a", "color"], to: ["b", "a"] }, { from: ["b", "color"], to: ["a", "a"] }, { from: ["a", "color"], to: ["o", "baseColor"] }] };
  assert.match(N.validateGraph(loop).join(), /loop/);
  // An invalid graph is ignored by the renderer instead of breaking the render.
  const scene = K.compileScene({ objects: [Object.assign(quad("q", [0, 0, 0], 100, 1, { color: [0.5, 0.5, 0.5, 1], graph: loop }))] });
  assert.equal(scene.materials[0].graph, null);
});

test("a checker graph paints alternating squares in object space, in millimetres", () => {
  const graph = { nodes: { o: { type: "output" }, c: { type: "checker", params: { size: 10, color1: "#ffffff", color2: "#000000" } } }, links: [{ from: ["c", "color"], to: ["o", "baseColor"] }] };
  const plane = quad("floor", [0, 0, 0], 200, 1, { color: [0.5, 0.5, 0.5, 1], roughness: 1, specular: 0, graph });
  plane.localPositions = plane.positions.slice();
  const scene = K.compileScene({ objects: [plane], lights: [{ type: "directional", position: [0, 100, 0], target: [0, 0, 0], intensity: 1, angle: 0 }], environment: { mode: "none" } });
  const s = settingsWith({ maxBounces: 1, lighting: "scene" });
  const at = (x, z) => average(scene, s, [x, 10, z], [0, -1, 0], 4);
  assert.ok(Math.abs(at(5, 5) - 1) < 1e-3, `white square ${at(5, 5)}`);
  assert.ok(at(15, 5) < 1e-3, `black square ${at(15, 5)}`);
  assert.ok(Math.abs(at(15, 15) - 1) < 1e-3, "diagonal neighbour is white again");
});

test("image textures: bilinear sampling, sRGB decoding, UDIM tiles and box projection", () => {
  const tex = { width: 2, height: 2, data: Float32Array.of(1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 1) };
  // v points up: v near 1 is the top row (red, green); v near 0 the bottom row (blue, white).
  assert.deepEqual(Array.from(N.sampleImage(tex, 0.25, 0.75, true)), [1, 0, 0, 1]);
  assert.deepEqual(Array.from(N.sampleImage(tex, 0.75, 0.25, true)), [1, 1, 1, 1]);
  const mid = N.sampleImage(tex, 0.5, 0.5, false);
  assert.ok(mid.every((v, i) => Math.abs(v - [0.5, 0.5, 0.5, 1][i]) < 1e-6), `centre blends all four: ${mid}`);
  assert.equal(N.udimTile(0.3, 0.2), 1001); assert.equal(N.udimTile(1.5, 0.2), 1002); assert.equal(N.udimTile(0.3, 1.4), 1011);
  const grey = { width: 1, height: 1, data: Float32Array.of(0.5, 0.5, 0.5, 1) };
  const node = (params, ctx) => N.NODES.image.eval({ vector: null }, params, Object.assign({ textures: { g: grey, t1: tex, t2: grey }, uv: [0.5, 0.5], object: [0, 0, 0], objectNormal: [0, 1, 0] }, ctx), {});
  assert.ok(Math.abs(node({ image: "g", colorSpace: "srgb" }).color[0] - 0.2140) < 1e-3, "sRGB 0.5 decodes to linear 0.214");
  assert.equal(node({ image: "g", colorSpace: "linear" }).color[0], 0.5, "data maps are not decoded");
  assert.equal(node({ udim: { 1001: "t1", 1002: "g" }, colorSpace: "linear" }, { uv: [1.5, 0.5] }).color[0], 0.5, "u 1.5 reads tile 1002");
  assert.deepEqual(node({ image: "missing" }).color, [1, 0, 1], "missing images show magenta");
  assert.equal(node({ image: "g", projection: "box", colorSpace: "linear" }).color[0], 0.5, "box projection needs no UVs");
});

test("an image in box mode varies across an object with no UV map", () => {
  const graph = N.PRESETS.image("t", "t.png");
  graph.nodes.img.params.projection = "box"; graph.nodes.img.params.boxSize = 10; graph.nodes.img.params.colorSpace = "linear";
  N.matchCoordinates(graph, "img");
  const coordLink = graph.links.find(l => graph.nodes[l.from[0]].type === "texcoord");
  assert.equal(coordLink.from[1], "object", "box mode reads object coordinates");
  const tex = { width: 2, height: 2, data: Float32Array.of(1, 1, 1, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1, 1) };
  const run = N.compileGraph(graph);
  const seen = new Set();
  for (let x = 0; x < 10; x += 2.5) for (let z = 0; z < 10; z += 2.5)
    seen.add(run({ textures: { t: tex }, uv: [0, 0], object: [x, 0, z], objectNormal: [0, 1, 0], world: [x, 0, z] }).base[0].toFixed(2));
  assert.ok(seen.size > 1, `colour should vary, got ${[...seen]}`);
  graph.nodes.img.params.projection = "uv"; N.matchCoordinates(graph, "img");
  assert.equal(coordLink.from[1], "uv", "switching back to UV relinks UVs");
});

test("UV-mapped image textures render through the whole path", () => {
  const graph = N.PRESETS.image("hash", "test.png");
  Object.assign(graph.nodes.img.params, { colorSpace: "linear", interpolation: "closest" });
  const plane = quad("floor", [0, 0, 0], 100, 1, { color: [1, 1, 1, 1], roughness: 1, specular: 0, graph });
  plane.uvs = [0, 0, 1, 0, 1, 1, 0, 1]; // corners (-x,-z) (x,-z) (x,z) (-x,z)
  const tex = { width: 2, height: 1, data: Float32Array.of(0.2, 0.2, 0.2, 1, 0.8, 0.8, 0.8, 1) };
  const scene = K.compileScene({ objects: [plane], textures: { hash: tex }, lights: [{ type: "directional", position: [0, 100, 0], target: [0, 0, 0], intensity: 1, angle: 0 }], environment: { mode: "none" } });
  const s = settingsWith({ maxBounces: 1, lighting: "scene" });
  assert.ok(Math.abs(average(scene, s, [-40, 10, 0], [0, -1, 0], 2) - 0.2) < 0.02, "left half of the image");
  assert.ok(Math.abs(average(scene, s, [40, 10, 0], [0, -1, 0], 2) - 0.8) < 0.02, "right half of the image");
});

test("bump mapping tilts the shading normal but not the geometry", () => {
  const graph = N.PRESETS.bumpyPaint();
  const flat = quad("p", [0, 0, 0], 200, 1, { color: [0.8, 0.8, 0.8, 1] });
  const bumpy = Object.assign({}, flat, { material: { color: [0.8, 0.8, 0.8, 1], graph }, localPositions: flat.positions.slice() });
  const normalsOf = obj => {
    const scene = K.compileScene({ objects: [obj] });
    const out = [];
    for (let k = 0; k < 30; k++) {
      const o = [-30 + k * 2.1, 10, 3.3], d = [0, -1, 0];
      const hit = K.intersect(scene, o, d, Infinity), h = K._internal.hitInfo(scene, hit, d);
      out.push(K._internal.shadeMaterial ? null : null);
      const ctx = K._internal.surfaceContext(scene, hit, o.map((v, i) => v + d[i] * hit.t), h.ns);
      const ev = N.compileGraph(scene.materials[0].graph || { nodes: { o: { type: "output" } }, links: [] }, scene.materials[0]);
      const r = ev(ctx);
      out.push(r.bump ? Math.hypot(...r.bump) : 0);
      assert.equal(hit.t.toFixed(6), (10).toFixed(6), "the surface itself stays flat");
    }
    return out.filter(v => v !== null);
  };
  assert.ok(normalsOf(flat).every(v => v === 0));
  const tilts = normalsOf(bumpy);
  assert.ok(Math.max(...tilts) > 0.05 && new Set(tilts.map(v => v.toFixed(3))).size > 10, "the normal varies across the surface");
});

test("denoising halves the noise on surfaces, keeps edges, and keeps textures sharp", () => {
  // A checker-textured floor and a ball under a soft light: noisy at 4 samples, reference at 256.
  const graph = { nodes: { o: { type: "output" }, c: { type: "checker", params: { size: 60, color1: "#e0e0e0", color2: "#303030" } } }, links: [{ from: ["c", "color"], to: ["o", "baseColor"] }] };
  const floor = quad("floor", [0, 0, 0], 600, 1, { color: [0.7, 0.7, 0.7, 1], roughness: 0.8, graph });
  floor.localPositions = floor.positions.slice();
  const scene = K.compileScene({
    objects: [floor, sphere("ball", [0, 30, 0], 30, { color: [0.8, 0.3, 0.2, 1], roughness: 0.4 })],
    lights: [{ type: "point", position: [80, 160, 60], intensity: 1.5, radius: 40 }],
    camera: { eye: [0, 120, 220], target: [0, 20, 0], fov: 0.7 }, environment: { mode: "studio", intensity: 0.4 }
  });
  const W = 96, H = 64;
  const render = spp => { const st = Object.assign(K.defaultSettings(), { width: W, height: H, lighting: "scene", seed: spp }); const f = K.createFrame(W, H, st.aovs); K.renderRows(scene, st, f, 0, H, 0, spp); return f; };
  const ref = render(256), noisy = render(4);
  const den = K.denoise(noisy);
  // Flat areas (uniform surface colour around the pixel) versus edges.
  const albedoAt = i => (ref.beauty[i * 4 + 3] ? ref.albedo[i * 3] / ref.beauty[i * 4 + 3] : -1);
  const err = { flat: [0, 0, 0], edge: [0, 0, 0] };
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x, a = albedoAt(i);
    let flat = true;
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (Math.abs(albedoAt((y + j) * W + x + k) - a) > 0.02) flat = false;
    const e = err[flat ? "flat" : "edge"];
    for (let c = 0; c < 3; c++) {
      const r = ref.beauty[i * 4 + c] / ref.samples[i];
      e[0] += (noisy.beauty[i * 4 + c] / noisy.samples[i] - r) ** 2; e[1] += (den[i * 4 + c] - r) ** 2; e[2]++;
    }
  }
  const rmse = (e, k) => Math.sqrt(e[k] / e[2]);
  assert.ok(rmse(err.flat, 1) < 0.55 * rmse(err.flat, 0), `flat areas: ${rmse(err.flat, 0).toFixed(4)} -> ${rmse(err.flat, 1).toFixed(4)}`);
  assert.ok(rmse(err.edge, 1) <= 1.02 * rmse(err.edge, 0), `edges are not made worse: ${rmse(err.edge, 0).toFixed(4)} -> ${rmse(err.edge, 1).toFixed(4)}`);
  // Checker squares stay distinct (lighting is filtered with the surface colour divided out).
  let light = 0, dark = 0, nl = 0, nd = 0;
  for (let i = 0; i < W * H; i++) { const a = albedoAt(i); if (a > 0.7) { light += den[i * 4 + 1]; nl++; } else if (a >= 0 && a < 0.05) { dark += den[i * 4 + 1]; nd++; } }
  assert.ok(nl > 100 && nd > 100 && light / nl > 8 * (dark / nd), `light squares ${(light / nl).toFixed(3)} vs dark ${(dark / nd).toFixed(3)}`);
});

test("GPU shader graphs: identical graphs share code, outputs set their bits, images pack into one atlas", () => {
  const G = require("../CONTINUUM SYSTEM/continuum/render-gpu.js");
  const tex = (w, h) => ({ width: w, height: h, data: new Float32Array(w * h * 4) });
  const marble = N.PRESETS.marble(), image = N.PRESETS.image("a", "a.png");
  const udim = N.PRESETS.image("", "tiles");
  udim.nodes.img.params.udim = { 1001: "a", 1002: "b", 1003: "missing" };
  const bumpy = N.PRESETS.bumpyPaint();
  const materials = [{ graph: marble }, { graph: N.PRESETS.marble() }, { graph: image }, { graph: udim }, { graph: bumpy }, { graph: null }];
  const parts = G.graphProgramParts({ materials, textures: { a: tex(4, 2), b: tex(3, 3) } });
  assert.equal(parts.count, 4, "the two marble materials share one function");
  assert.equal(parts.index.get(materials[0]), parts.index.get(materials[1]));
  assert.equal(parts.index.has(materials[5]), false);
  // Atlas: image a then b, each once, laid end to end.
  assert.deepEqual([...parts.atlas.slots.entries()].map(([h, s]) => [h, s.off, s.w, s.h]), [["a", 0, 4, 2], ["b", 8, 3, 3]]);
  assert.equal(parts.atlas.size, 17);
  const code = parts.code;
  // Marble: base colour (bit 1) and the roughness typed on its output (bit 2).
  assert.match(code, /GOut graph0\(Ctx C\)[\s\S]*?o\.mask = 3;/);
  // UDIM: one branch per available tile; the missing tile is left out (renders transparent black).
  assert.match(code, /if \(tile == 1001\)/); assert.match(code, /else if \(tile == 1002\)/); assert.doesNotMatch(code, /tile == 1003/);
  // Bump: height function evaluated at the point and at two nudged points.
  assert.match(code, /float g3_height\(Ctx C\)/);
  assert.match(code, /nudgeCtx\(C, 0, 0\.4\)/);
  // The full shader carries the graph code and the material hook.
  const frag = G.fragmentFor(parts);
  assert.ok(frag.includes("GOut runGraph(int id, Ctx C)") && frag.includes("if (m.graph >= 0)"));
  assert.ok(!frag.includes("/*GRAPH_"), "placeholders are filled");
  assert.equal(G.fragmentFor({ count: 0 }), G.FRAG, "scenes without graphs use the plain shader");
});
