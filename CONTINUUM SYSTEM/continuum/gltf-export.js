"use strict";
// glTF 2.0 binary (.glb) export for the 3D studio.
//
// Each visible creator object becomes its own named node and mesh, so the
// file opens in Blender, Maya, 3ds Max, Unity, Unreal, and web viewers with
// the part structure intact. Geometry is evaluated through the CSG engine,
// exactly as STL/OBJ export does, so booleans, holes, and editable meshes
// export as modeled. Continuum works in millimeters; glTF is defined in
// meters, so positions are scaled by 0.001 and the source unit is recorded
// in asset.extras.
(function continuumGltfExport(global) {
  const MM_TO_M = 0.001;
  const FLOAT = 5126, UNSIGNED_INT = 5125, ARRAY_BUFFER = 34962, ELEMENT_ARRAY_BUFFER = 34963;

  const clamp01 = value => Math.max(0, Math.min(1, Number(value) || 0));
  const pad4 = length => (4 - (length % 4)) % 4;

  // World-space triangles for one object, with flat per-face normals.
  function objectTriangles(CSG, object, scale = MM_TO_M) {
    // Cloth, ropes and hair are open meshes, not solids: export their triangles as they are.
    if (object.primitive === "mesh" && object.mesh?.positions?.length && CSG.isRig?.(object)) {
      const P = object.mesh.positions, I = object.mesh.indices || [], t = { position: object.position || [0, 0, 0], rotation: object.rotation || [0, 0, 0], dimensions: object.dimensions || [1, 1, 1] };
      const W = i => CSG.worldPoint([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], t);
      const positions = [], normals = [];
      for (let k = 0; k + 2 < I.length; k += 3) {
        const a = W(I[k]), b = W(I[k + 1]), c = W(I[k + 2]);
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(n[0], n[1], n[2]) || 1;
        for (const p of [a, b, c]) { positions.push(p[0] * scale, p[1] * scale, p[2] * scale); normals.push(n[0] / l, n[1] / l, n[2] / l); }
      }
      return { positions, normals };
    }
    const solid = CSG.solidFromObject(object);
    const positions = [], normals = [];
    for (const polygon of solid.polygons || []) {
      if (!polygon || polygon.vertices.length < 3) continue;
      const n = polygon.plane.normal;
      for (let i = 1; i < polygon.vertices.length - 1; i += 1) {
        for (const vertex of [polygon.vertices[0], polygon.vertices[i], polygon.vertices[i + 1]]) {
          positions.push(vertex.pos.x * scale, vertex.pos.y * scale, vertex.pos.z * scale);
          normals.push(n.x, n.y, n.z);
        }
      }
    }
    return { positions, normals };
  }

  function bounds(positions) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) for (let a = 0; a < 3; a += 1) { min[a] = Math.min(min[a], positions[i + a]); max[a] = Math.max(max[a], positions[i + a]); }
    return { min, max };
  }

  function material(object) {
    const color = Array.isArray(object.color) ? object.color : [0.42, 0.63, 0.92, 1];
    const source = object.material || {};
    const alpha = color[3] == null ? 1 : clamp01(color[3]);
    const out = {
      name: `${object.name || "Part"} material`,
      pbrMetallicRoughness: {
        baseColorFactor: [clamp01(color[0]), clamp01(color[1]), clamp01(color[2]), alpha],
        metallicFactor: clamp01(source.metalness ?? 0),
        roughnessFactor: clamp01(source.roughness ?? 0.45)
      },
      doubleSided: false
    };
    const emission = clamp01((Number(source.emission) || 0) / 2);
    if (emission > 0) out.emissiveFactor = [clamp01(color[0]) * emission, clamp01(color[1]) * emission, clamp01(color[2]) * emission];
    if (alpha < 1) out.alphaMode = "BLEND";
    return out;
  }

  function buildGltf(objects, options = {}) {
    const CSG = options.CSG || global.ContinuumCSG;
    if (!CSG?.solidFromObject) throw new Error("The CSG engine is required for glTF export.");
    const all = (objects || []).filter(object => object && object.visible !== false);
    const rigs = all.filter(object => object.primitive === "rig" && object.rig?.kind !== "reference");
    const visible = all.filter(object => object.primitive !== "rig");
    if (!visible.length) throw new Error("There is no visible geometry to export.");

    const json = {
      asset: { version: "2.0", generator: `Continuum ${options.version || ""}`.trim(), extras: { source_units: "millimeters", exported_units: "meters" } },
      scene: 0,
      scenes: [{ name: options.name || "Continuum Model", nodes: [] }],
      nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: []
    };
    const chunks = [];
    let byteLength = 0;
    const addView = (typed, target) => {
      const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
      const view = { buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength };
      if (target) view.target = target;
      json.bufferViews.push(view);
      chunks.push(bytes);
      byteLength += bytes.byteLength;
      const padding = pad4(byteLength);
      if (padding) { chunks.push(new Uint8Array(padding)); byteLength += padding; }
      return json.bufferViews.length - 1;
    };

    // Animated objects keep their mesh in unit local space and get node TRS
    // plus sampled animation channels; static objects are baked in place.
    const anim = options.animation;
    const animated = new Map();
    for (const object of visible) {
      const moving = Boolean(anim?.isAnimated?.(object));
      const { positions, normals } = moving ? objectTriangles(CSG, Object.assign({}, object, { position: [0, 0, 0], rotation: [0, 0, 0], dimensions: [1, 1, 1] }), 1) : objectTriangles(CSG, object);
      if (!positions.length) continue;
      const count = positions.length / 3;
      const box = bounds(positions);
      const positionAccessor = json.accessors.push({ bufferView: addView(new Float32Array(positions), ARRAY_BUFFER), componentType: FLOAT, count, type: "VEC3", min: box.min, max: box.max }) - 1;
      const normalAccessor = json.accessors.push({ bufferView: addView(new Float32Array(normals), ARRAY_BUFFER), componentType: FLOAT, count, type: "VEC3" }) - 1;
      const indexAccessor = json.accessors.push({ bufferView: addView(Uint32Array.from({ length: count }, (_, i) => i), ELEMENT_ARRAY_BUFFER), componentType: UNSIGNED_INT, count, type: "SCALAR" }) - 1;
      const materialIndex = json.materials.push(material(object)) - 1;
      const meshIndex = json.meshes.push({ name: object.name || "Part", primitives: [{ attributes: { POSITION: positionAccessor, NORMAL: normalAccessor }, indices: indexAccessor, material: materialIndex, mode: 4 }] }) - 1;
      const node = { name: object.name || "Part", mesh: meshIndex, extras: { continuum_id: object.id || null, primitive: object.primitive || null } };
      if (moving) {
        const rest = anim.evaluate(object, anim.start);
        node.translation = rest.position.map(v => v * MM_TO_M); node.rotation = anim.quat(rest.rotation); node.scale = rest.dimensions.map(v => v * MM_TO_M);
      }
      const nodeIndex = json.nodes.push(node) - 1;
      if (moving) animated.set(nodeIndex, object);
      json.scenes[0].nodes.push(nodeIndex);
    }
    if (!json.meshes.length) throw new Error("The visible objects produced no triangles to export.");
    if (animated.size) {
      const frames = []; for (let t = anim.start; t <= anim.end; t += 1) frames.push(t);
      const times = Float32Array.from(frames, t => (t - anim.start) / anim.fps);
      const input = json.accessors.push({ bufferView: addView(times, undefined), componentType: FLOAT, count: times.length, type: "SCALAR", min: [times[0]], max: [times[times.length - 1]] }) - 1;
      const channels = [], samplers = [];
      for (const [nodeIndex, object] of animated) {
        const poses = frames.map(t => anim.evaluate(object, t));
        for (const [path, type, get] of [["translation", "VEC3", p => p.position.map(v => v * MM_TO_M)], ["rotation", "VEC4", p => anim.quat(p.rotation)], ["scale", "VEC3", p => p.dimensions.map(v => v * MM_TO_M)]]) {
          const values = poses.map(get);
          // Keep quaternions on one hemisphere so interpolation takes the short path.
          if (path === "rotation") for (let i = 1; i < values.length; i += 1) { const a = values[i - 1], b = values[i]; if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0) values[i] = b.map(v => -v); }
          const output = json.accessors.push({ bufferView: addView(Float32Array.from(values.flat()), undefined), componentType: FLOAT, count: values.length, type }) - 1;
          channels.push({ sampler: samplers.push({ input, output, interpolation: "LINEAR" }) - 1, target: { node: nodeIndex, path } });
        }
      }
      json.animations = [{ name: options.animationName || "Continuum Animation", channels, samplers }];
    }
    addRigs(json, rigs);
    json.buffers.push({ byteLength });

    const binary = new Uint8Array(byteLength);
    let offset = 0;
    for (const chunk of chunks) { binary.set(chunk, offset); offset += chunk.byteLength; }
    return { json, binary };
  }

  // Rotation quaternion that points a glTF camera or light (both look down
  // local -Z with +Y up) from `from` toward `to`.
  function lookQuaternion(from, to) {
    let f = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const fl = Math.hypot(...f) || 1; f = f.map(v => v / fl);
    const upHint = Math.abs(f[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0];
    let r = [f[1] * upHint[2] - f[2] * upHint[1], f[2] * upHint[0] - f[0] * upHint[2], f[0] * upHint[1] - f[1] * upHint[0]];
    const rl = Math.hypot(...r) || 1; r = r.map(v => v / rl);
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const b = [-f[0], -f[1], -f[2]];
    // Columns: r (X), u (Y), b (Z).
    const m00 = r[0], m01 = u[0], m02 = b[0], m10 = r[1], m11 = u[1], m12 = b[1], m20 = r[2], m21 = u[2], m22 = b[2];
    const trace = m00 + m11 + m22;
    let x, y, z, w;
    if (trace > 0) { const s = Math.sqrt(trace + 1) * 2; w = s / 4; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s; }
    else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; w = (m21 - m12) / s; x = s / 4; y = (m01 + m10) / s; z = (m02 + m20) / s; }
    else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; w = (m02 - m20) / s; x = (m01 + m10) / s; y = s / 4; z = (m12 + m21) / s; }
    else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = s / 4; }
    return [x, y, z, w];
  }

  // Cameras become glTF cameras; lights become KHR_lights_punctual lights.
  function addRigs(json, rigs) {
    const lights = [];
    for (const object of rigs) {
      const rig = object.rig || {};
      const position = (object.position || [0, 0, 0]).map(Number);
      const node = { name: object.name || (rig.kind === "light" ? "Light" : "Camera"), translation: position.map(v => v * MM_TO_M), rotation: lookQuaternion(position, (rig.target || [0, 0, 0]).map(Number)), extras: { continuum_id: object.id || null, primitive: "rig" } };
      if (rig.kind === "camera") {
        json.cameras = json.cameras || [];
        node.camera = json.cameras.push({ name: node.name, type: "perspective", perspective: { yfov: Math.max(1, Math.min(170, Number(rig.fov) || 45)) * Math.PI / 180, znear: 0.01, aspectRatio: Number(rig.aspect) || 1.5 } }) - 1;
      } else if (rig.kind === "light") {
        const type = ["point", "spot", "directional"].includes(rig.type) ? rig.type : "point";
        const light = { name: node.name, type, color: (rig.color || [1, 1, 1]).slice(0, 3).map(v => Math.max(0, Math.min(1, Number(v)))), intensity: Math.max(0, Number(rig.intensity) || 1) };
        if (type === "spot") light.spot = { innerConeAngle: 0, outerConeAngle: Math.min(Math.PI / 2, Math.max(0.01, (Number(rig.cone) || 40) * Math.PI / 360)) };
        node.extensions = { KHR_lights_punctual: { light: lights.push(light) - 1 } };
      } else continue;
      json.scenes[0].nodes.push(json.nodes.push(node) - 1);
    }
    if (lights.length) {
      json.extensions = Object.assign(json.extensions || {}, { KHR_lights_punctual: { lights } });
      json.extensionsUsed = Array.from(new Set([...(json.extensionsUsed || []), "KHR_lights_punctual"]));
    }
  }

  // Pack glTF JSON and binary into a single GLB container (glTF 2.0 §4.4).
  function packGlb(json, binary) {
    const encoder = new TextEncoder();
    let jsonBytes = encoder.encode(JSON.stringify(json));
    const jsonPadding = pad4(jsonBytes.byteLength);
    if (jsonPadding) { const padded = new Uint8Array(jsonBytes.byteLength + jsonPadding).fill(0x20); padded.set(jsonBytes); jsonBytes = padded; }
    const binPadding = pad4(binary.byteLength);
    const binLength = binary.byteLength + binPadding;
    const total = 12 + 8 + jsonBytes.byteLength + 8 + binLength;
    const out = new ArrayBuffer(total), view = new DataView(out), bytes = new Uint8Array(out);
    view.setUint32(0, 0x46546c67, true); // "glTF"
    view.setUint32(4, 2, true);
    view.setUint32(8, total, true);
    view.setUint32(12, jsonBytes.byteLength, true);
    view.setUint32(16, 0x4e4f534a, true); // "JSON"
    bytes.set(jsonBytes, 20);
    const binStart = 20 + jsonBytes.byteLength;
    view.setUint32(binStart, binLength, true);
    view.setUint32(binStart + 4, 0x004e4942, true); // "BIN\0"
    bytes.set(binary, binStart + 8);
    return out;
  }

  // Parse a GLB back into { json, binary }; used by tests and round-trips.
  function parseGlb(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    if (view.getUint32(0, true) !== 0x46546c67) throw new Error("Not a GLB file.");
    if (view.getUint32(4, true) !== 2) throw new Error("Unsupported glTF version.");
    const jsonLength = view.getUint32(12, true);
    if (view.getUint32(16, true) !== 0x4e4f534a) throw new Error("GLB JSON chunk missing.");
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(arrayBuffer, 20, jsonLength)));
    const binStart = 20 + jsonLength;
    const binLength = view.getUint32(binStart, true);
    if (view.getUint32(binStart + 4, true) !== 0x004e4942) throw new Error("GLB BIN chunk missing.");
    return { json, binary: new Uint8Array(arrayBuffer, binStart + 8, binLength), totalLength: view.getUint32(8, true) };
  }

  function glbFromObjects(objects, options = {}) {
    const { json, binary } = buildGltf(objects, options);
    return packGlb(json, binary);
  }

  const API = { MM_TO_M, lookQuaternion, buildGltf, packGlb, parseGlb, glbFromObjects };
  global.ContinuumGltfExport = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
