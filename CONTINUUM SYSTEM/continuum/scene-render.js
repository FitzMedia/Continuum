"use strict";
/*
 * Render a Continuum scene to a PNG without the browser: used by Sentra's workbench to
 * show what she built, and by tests. Same path tracer as Rendering › Render
 * (render-kernel.js), single-threaded, with the edge-aware denoiser.
 *
 *   renderScenePng(scene, { width, height, samples, camera }) → { png: Uint8Array, width, height, camera, ms }
 *
 * The camera is, in order: options.camera (a camera id or { eye, target, fov }), the
 * first shot's camera, the first camera in the scene, or an automatic three-quarter view
 * that frames everything.
 */
(function (root) {
  // Literal require() calls, so Sentra's installer can follow them to copy what this needs.
  const node = typeof require === "function";
  const CSG = () => root.ContinuumCSG || (node ? require("./csg-engine.js") : null);
  const K = () => root.ContinuumRenderKernel || (node ? require("./render-kernel.js") : null);
  const Tools = () => root.ContinuumSceneTools || (node ? require("./scene-tools.js") : null);
  const zlib = typeof require === "function" ? (() => { try { return require("zlib"); } catch (_) { return null; } })() : null;

  // Normals that keep hard edges hard: faces meeting at more than `crease` degrees get split.
  function creaseNormals(positions, indices, crease = 35) {
    const cos = Math.cos(crease * Math.PI / 180), faceN = [];
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
      const u = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]];
      const v = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(n[0], n[1], n[2]);
      faceN.push(l > 0 ? [n[0] / l, n[1] / l, n[2] / l, l] : [0, 1, 0, 0]);
    }
    // Faces around each welded position.
    const key = i => `${positions[i * 3].toFixed(4)},${positions[i * 3 + 1].toFixed(4)},${positions[i * 3 + 2].toFixed(4)}`;
    const around = new Map();
    for (let t = 0; t < indices.length; t++) { const k = key(indices[t]); if (!around.has(k)) around.set(k, []); around.get(k).push(t / 3 | 0); }
    const P = [], N = [], I = [];
    for (let t = 0; t < indices.length; t++) {
      const f = t / 3 | 0, me = faceN[f], k = key(indices[t]);
      let nx = 0, ny = 0, nz = 0;
      for (const g of around.get(k)) { const o = faceN[g]; if (o[0] * me[0] + o[1] * me[1] + o[2] * me[2] >= cos) { nx += o[0] * o[3]; ny += o[1] * o[3]; nz += o[2] * o[3]; } }
      const l = Math.hypot(nx, ny, nz) || 1, i = indices[t] * 3;
      P.push(positions[i], positions[i + 1], positions[i + 2]); N.push(nx / l, ny / l, nz / l); I.push(t);
    }
    return { positions: P, normals: N, indices: I };
  }

  const toRgb = c => Array.isArray(c) ? c.slice(0, 4) : typeof c === "string" && /^#?[0-9a-f]{6}$/i.test(c) ? [0, 2, 4].map(k => parseInt(c.replace("#", "").slice(k, k + 2), 16) / 255).concat(1) : [0.8, 0.8, 0.8, 1];

  // The renderer's scene: world triangles with materials, lights and cameras.
  function snapshot(scene) {
    const C = CSG(), T = Tools();
    const solids = scene.filter(o => o && o.primitive !== "rig" && o.visible !== false && o.operation !== "subtract" && !(C.isRig && C.isRig(o)));
    const cuts = scene.filter(o => o && o.primitive !== "rig" && o.visible !== false && o.operation === "subtract");
    const objects = [];
    for (const o of solids) {
      let mesh;
      try {
        if (cuts.length) {
          const g = C.sceneGeometry([Object.assign({}, o, { operation: "add" })].concat(cuts));
          const pos = new Array(g.mesh.positions.length);
          for (let i = 0; i < pos.length; i++) pos[i] = g.mesh.positions[i] * g.dimensions[i % 3] + g.position[i % 3];
          mesh = { positions: pos, indices: g.mesh.indices };
        } else mesh = T.worldMeshOf(o, C);
      } catch (_) { continue; }
      if (!mesh.indices || mesh.indices.length < 3) continue;
      const m = creaseNormals(mesh.positions, mesh.indices);
      objects.push({ id: o.id, name: o.name || o.id, positions: m.positions, normals: m.normals, indices: m.indices, localPositions: null, uvs: null, material: Object.assign({}, o.material || {}, { color: toRgb(o.color) }) });
    }
    const lights = scene.filter(o => o.primitive === "rig" && o.visible !== false && o.rig?.kind === "light").map(o => ({
      id: o.id, type: o.rig.type || "point", position: o.position.slice(), target: (o.rig.target || [0, 0, 0]).slice(),
      color: (o.rig.color || [1, 1, 1]).slice(0, 3), intensity: Number(o.rig.intensity ?? 1), cone: Number(o.rig.cone) || 40, radius: o.rig.radius == null ? undefined : Number(o.rig.radius)
    }));
    const cameras = scene.filter(o => o.primitive === "rig" && o.rig?.kind === "camera").map(o => ({
      id: o.id, name: o.name, eye: o.position.slice(), target: (o.rig.target || [0, 0, 0]).slice(), up: [0, 1, 0],
      fov: Math.max(5, Math.min(150, Number(o.rig.fov) || 45)) * Math.PI / 180, fStop: Number(o.rig.fStop) || 0, focusDistance: Number(o.rig.focusDistance) || 0
    }));
    return { objects, lights, cameras };
  }

  // A three-quarter view that fits every object.
  function autoCamera(objects, aspect, fovDeg = 35) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const o of objects) for (let i = 0; i < o.positions.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], o.positions[i + k]); hi[k] = Math.max(hi[k], o.positions[i + k]); }
    if (!Number.isFinite(lo[0])) return { eye: [300, 200, 300], target: [0, 0, 0], up: [0, 1, 0], fov: fovDeg * Math.PI / 180 };
    const c = lo.map((v, k) => (v + hi[k]) / 2), r = Math.max(1, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);
    const fov = fovDeg * Math.PI / 180, fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * aspect));
    const d = r / Math.sin(fit / 2) * 1.05, yaw = 0.62, pitch = 0.42;
    return { id: "auto", name: "Automatic", eye: [c[0] + d * Math.cos(pitch) * Math.sin(yaw), c[1] + d * Math.sin(pitch), c[2] + d * Math.cos(pitch) * Math.cos(yaw)], target: c, up: [0, 1, 0], fov };
  }

  // Minimal PNG writer (RGBA, filter 0).
  function crcTable() { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; }
  let CRC = null;
  function crc(bytes) { CRC = CRC || crcTable(); let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function encodePng(rgba, width, height) {
    if (!zlib) throw new Error("PNG output needs Node's zlib.");
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) { raw[y * (width * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1); }
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, "ascii"), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 6 })), chunk("IEND", Buffer.alloc(0))]));
  }

  function renderScenePng(scene, options = {}) {
    const R = K(), t0 = Date.now();
    const width = Math.max(16, Math.min(2048, Math.round(Number(options.width) || 800)));
    const height = Math.max(16, Math.min(2048, Math.round(Number(options.height) || 600)));
    const samples = Math.max(1, Math.min(1024, Math.round(Number(options.samples) || 32)));
    const snap = snapshot(Array.isArray(scene) ? scene : []);
    if (!snap.objects.length) throw new Error("There is nothing solid in the scene to render.");
    // Camera: explicit, the first shot's, the first camera, or automatic.
    let cam = null;
    const want = options.camera;
    if (want && typeof want === "object" && want.eye) cam = Object.assign({ up: [0, 1, 0], fov: 40 * Math.PI / 180 }, want);
    else if (typeof want === "string") cam = snap.cameras.find(c => c.id === want) || null;
    if (!cam && Array.isArray(options.shots) && options.shots[0]) cam = snap.cameras.find(c => c.id === options.shots[0].camera) || null;
    if (!cam) cam = snap.cameras[0] || autoCamera(snap.objects, width / height);
    const settings = Object.assign(R.defaultSettings(), { width, height, samples, seed: Number(options.seed) || 0 });
    if (cam.fStop) settings.camera = { fStop: cam.fStop, focusDistance: cam.focusDistance || 0 };
    const compiled = R.compileScene({ objects: snap.objects, lights: snap.lights, camera: cam });
    const frame = R.createFrame(width, height, settings.aovs);
    const step = Math.max(1, Math.min(8, samples));
    for (let s = 0; s < samples; s += step) R.renderRows(compiled, settings, frame, 0, height, s, Math.min(step, samples - s));
    const final = options.denoise === false ? frame : R.denoisedFrame(frame, { strength: 1 });
    const rgba = R.toDisplay(final, settings.colorManagement, false);
    return { png: encodePng(rgba, width, height), width, height, samples, camera: { id: cam.id || "custom", eye: cam.eye, target: cam.target }, objects: snap.objects.length, ms: Date.now() - t0 };
  }

  const API = { renderScenePng, snapshot, autoCamera, creaseNormals, encodePng };
  if (typeof module === "object" && module.exports) module.exports = API;
  root.ContinuumSceneRender = API;
})(typeof window !== "undefined" ? window : globalThis);
