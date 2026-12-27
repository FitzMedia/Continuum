(function (global) {
  "use strict";

  const EPS = 1e-6;
  const TAU = Math.PI * 2;

  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function positiveFinite(value, fallback = 1) {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
  }
  function niceStep(value) {
    const raw = positiveFinite(value, 1);
    const power = Math.pow(10, Math.floor(Math.log10(raw)));
    const fraction = raw / power;
    const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
    return nice * power;
  }
  function magnitude3(values) {
    const numeric = values.map(value => Math.abs(Number(value) || 0));
    const largest = Math.max(...numeric);
    if (!largest) return 0;
    return largest * Math.hypot(...numeric.map(value => value / largest));
  }
  function boundsSpans(bounds) {
    return [0,1,2].map(axis => Math.max(EPS, Math.abs(Number(bounds?.max?.[axis]) - Number(bounds?.min?.[axis])) || EPS));
  }
  function fitDistanceForSpans(spans, aspect = 1, verticalFov = Math.PI / 4) {
    const radius = Math.max(EPS, magnitude3(spans) / 2);
    const safeAspect = Math.max(0.05, positiveFinite(aspect, 1));
    const safeVerticalFov = Math.max(0.01, Math.min(Math.PI - 0.01, positiveFinite(verticalFov, Math.PI / 4)));
    const horizontalFov = 2 * Math.atan(Math.tan(safeVerticalFov / 2) * safeAspect);
    const limitingFov = Math.max(0.01, Math.min(safeVerticalFov, horizontalFov));
    const result = radius / Math.sin(limitingFov / 2) * 1.08;
    return Number.isFinite(result) ? result : Number.MAX_VALUE / 1024;
  }
  function adaptiveGridSpec(bounds, radiusHint) {
    const spans = boundsSpans(bounds);
    const radius = positiveFinite(radiusHint, magnitude3(spans) / 2 || 1);
    const sceneSpan = Math.max(spans[0], spans[2], radius * 2);
    const step = niceStep(sceneSpan / 12);
    const centerX = (Number(bounds.min[0]) + Number(bounds.max[0])) / 2;
    const centerZ = (Number(bounds.min[2]) + Number(bounds.max[2])) / 2;
    const required = Math.max(
      Math.abs(Number(bounds.min[0]) - centerX), Math.abs(Number(bounds.max[0]) - centerX),
      Math.abs(Number(bounds.min[2]) - centerZ), Math.abs(Number(bounds.max[2]) - centerZ),
      sceneSpan * 0.55
    ) * 1.35;
    const extent = Math.max(step, Math.ceil(required / step) * step);
    return { step, extent, center:[centerX,0,centerZ], sceneSpan, lineCount:Math.floor(extent * 2 / step + 1.5) };
  }
  function clipPlanes(distanceValue, radiusValue) {
    const radius = Math.max(EPS, positiveFinite(radiusValue, 1));
    const distance = Math.max(radius * 1e-9, positiveFinite(distanceValue, radius));
    const numericalNear = Math.max(Number.MIN_VALUE, radius * 1e-7);
    // A near plane much closer than this leaves the depth buffer too coarse, and
    // surfaces and grid lines show through each other when you zoom in.
    const near = Math.max(numericalNear, distance * .01);
    const requestedFar = Math.max(near * 1024, distance + radius * 8);
    const far = Number.isFinite(requestedFar) ? requestedFar : Number.MAX_VALUE / 512;
    return { near, far };
  }
  function roundStep(value, step) { return Math.round(value / step) * step; }
  function v3(x = 0, y = 0, z = 0) { return [x, y, z]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function length(a) { return Math.sqrt(dot(a, a)); }
  function normalize(a) { const l = length(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

  function mat4Identity() {
    return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  }

  function mat4Multiply(a, b) {
    const out = new Array(16);
    for (let c = 0; c < 4; c += 1) {
      for (let r = 0; r < 4; r += 1) {
        out[c * 4 + r] =
          a[0 * 4 + r] * b[c * 4 + 0] +
          a[1 * 4 + r] * b[c * 4 + 1] +
          a[2 * 4 + r] * b[c * 4 + 2] +
          a[3 * 4 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  function mat4Translation(x, y, z) {
    const out = mat4Identity();
    out[12] = x; out[13] = y; out[14] = z;
    return out;
  }

  function mat4Scale(x, y, z) {
    return [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
  }

  function mat4RotationX(rad) {
    const c = Math.cos(rad), s = Math.sin(rad);
    return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  }

  function mat4RotationY(rad) {
    const c = Math.cos(rad), s = Math.sin(rad);
    return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  }

  function mat4RotationZ(rad) {
    const c = Math.cos(rad), s = Math.sin(rad);
    return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  }

  function compose(position, rotation, dimensions) {
    let m = mat4Translation(position[0], position[1], position[2]);
    m = mat4Multiply(m, mat4RotationZ(rotation[2] || 0));
    m = mat4Multiply(m, mat4RotationY(rotation[1] || 0));
    m = mat4Multiply(m, mat4RotationX(rotation[0] || 0));
    return mat4Multiply(m, mat4Scale(dimensions[0], dimensions[1], dimensions[2]));
  }

  function mat4Perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2);
    const nf = 1 / (near - far);
    return [
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, (2 * far * near) * nf, 0
    ];
  }

  function mat4Flat(halfHeight, aspect, reach) {
    return [1 / (halfHeight * aspect), 0, 0, 0, 0, 1 / halfHeight, 0, 0, 0, 0, -1 / reach, 0, 0, 0, 0, 1];
  }

  function mat4LookAt(eye, center, up) {
    const z = normalize(sub(eye, center));
    const x = normalize(cross(up, z));
    const y = cross(z, x);
    return [
      x[0], y[0], z[0], 0,
      x[1], y[1], z[1], 0,
      x[2], y[2], z[2], 0,
      -dot(x, eye), -dot(y, eye), -dot(z, eye), 1
    ];
  }

  function mat4Invert(a) {
    const out = new Array(16);
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
    const b00 = a00 * a11 - a01 * a10;
    const b01 = a00 * a12 - a02 * a10;
    const b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11;
    const b04 = a01 * a13 - a03 * a11;
    const b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30;
    const b07 = a20 * a32 - a22 * a30;
    const b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31;
    const b10 = a21 * a33 - a23 * a31;
    const b11 = a22 * a33 - a23 * a32;
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) return null;
    det = 1 / det;
    out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
    out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
    out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
    out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
    out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
    out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
    out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
    out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
    out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return out;
  }

  function transformPoint(m, p) {
    const x = p[0], y = p[1], z = p[2];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    const iw = Math.abs(w) > EPS ? 1 / w : 1;
    return [
      (m[0] * x + m[4] * y + m[8] * z + m[12]) * iw,
      (m[1] * x + m[5] * y + m[9] * z + m[13]) * iw,
      (m[2] * x + m[6] * y + m[10] * z + m[14]) * iw
    ];
  }

  function transformDirection(m, p) {
    return [
      m[0] * p[0] + m[4] * p[1] + m[8] * p[2],
      m[1] * p[0] + m[5] * p[1] + m[9] * p[2],
      m[2] * p[0] + m[6] * p[1] + m[10] * p[2]
    ];
  }

  function createBoxData() {
    const p = [
      -0.5,-0.5, 0.5,  0.5,-0.5, 0.5,  0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
       0.5,-0.5,-0.5, -0.5,-0.5,-0.5, -0.5, 0.5,-0.5,  0.5, 0.5,-0.5,
      -0.5, 0.5, 0.5,  0.5, 0.5, 0.5,  0.5, 0.5,-0.5, -0.5, 0.5,-0.5,
      -0.5,-0.5,-0.5,  0.5,-0.5,-0.5,  0.5,-0.5, 0.5, -0.5,-0.5, 0.5,
       0.5,-0.5, 0.5,  0.5,-0.5,-0.5,  0.5, 0.5,-0.5,  0.5, 0.5, 0.5,
      -0.5,-0.5,-0.5, -0.5,-0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5,-0.5
    ];
    const n = [
      0,0,1,0,0,1,0,0,1,0,0,1, 0,0,-1,0,0,-1,0,0,-1,0,0,-1,
      0,1,0,0,1,0,0,1,0,0,1,0, 0,-1,0,0,-1,0,0,-1,0,0,-1,0,
      1,0,0,1,0,0,1,0,0,1,0,0, -1,0,0,-1,0,0,-1,0,0,-1,0,0
    ];
    const i = [];
    for (let face = 0; face < 6; face += 1) {
      const o = face * 4;
      i.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    return { positions: p, normals: n, indices: i, bounds: { min: [-0.5,-0.5,-0.5], max: [0.5,0.5,0.5] } };
  }

  function createCylinderData(segments = 32) {
    const p = [], n = [], i = [];
    for (let s = 0; s <= segments; s += 1) {
      const a = (s / segments) * TAU, x = Math.cos(a) * 0.5, z = Math.sin(a) * 0.5;
      p.push(x, -0.5, z, x, 0.5, z);
      n.push(Math.cos(a), 0, Math.sin(a), Math.cos(a), 0, Math.sin(a));
    }
    for (let s = 0; s < segments; s += 1) {
      const o = s * 2;
      i.push(o, o + 1, o + 3, o, o + 3, o + 2);
    }
    const bottomCenter = p.length / 3;
    p.push(0,-0.5,0); n.push(0,-1,0);
    const topCenter = p.length / 3;
    p.push(0,0.5,0); n.push(0,1,0);
    for (let s = 0; s <= segments; s += 1) {
      const a = (s / segments) * TAU, x = Math.cos(a) * 0.5, z = Math.sin(a) * 0.5;
      p.push(x,-0.5,z); n.push(0,-1,0);
      p.push(x,0.5,z); n.push(0,1,0);
    }
    const capStart = bottomCenter + 2;
    for (let s = 0; s < segments; s += 1) {
      const b0 = capStart + s * 2, b1 = capStart + (s + 1) * 2;
      const t0 = b0 + 1, t1 = b1 + 1;
      i.push(bottomCenter, b1, b0);
      i.push(topCenter, t0, t1);
    }
    return { positions: p, normals: n, indices: i, bounds: { min: [-0.5,-0.5,-0.5], max: [0.5,0.5,0.5] } };
  }

  function createTubeXData(innerRatio = 0.72, segments = 40, gapRadians = 0.34) {
    const p = [], n = [], i = [];
    const start = gapRadians / 2;
    const sweep = TAU - gapRadians;
    const inner = clamp(innerRatio, 0.15, 0.94) * 0.5;
    const outer = 0.5;
    for (let s = 0; s <= segments; s += 1) {
      const a = start + (s / segments) * sweep;
      const cy = Math.cos(a), sz = Math.sin(a);
      for (const x of [-0.5, 0.5]) {
        p.push(x, cy * outer, sz * outer); n.push(0, cy, sz);
        p.push(x, cy * inner, sz * inner); n.push(0, -cy, -sz);
      }
    }
    for (let s = 0; s < segments; s += 1) {
      const o = s * 4, q = o + 4;
      i.push(o, q, q + 2, o, q + 2, o + 2);
      i.push(o + 1, o + 3, q + 3, o + 1, q + 3, q + 1);
      i.push(o, o + 1, q + 1, o, q + 1, q);
      i.push(o + 2, q + 2, q + 3, o + 2, q + 3, o + 3);
    }
    for (const s of [0, segments]) {
      const o = s * 4;
      const outward = s === 0 ? -1 : 1;
      const base = p.length / 3;
      const verts = [
        [-0.5, p[o * 3 + 1], p[o * 3 + 2]],
        [-0.5, p[(o + 1) * 3 + 1], p[(o + 1) * 3 + 2]],
        [0.5, p[(o + 3) * 3 + 1], p[(o + 3) * 3 + 2]],
        [0.5, p[(o + 2) * 3 + 1], p[(o + 2) * 3 + 2]]
      ];
      verts.forEach(v => { p.push(v[0], v[1], v[2]); n.push(0, Math.cos(start + (s / segments) * sweep) * outward, Math.sin(start + (s / segments) * sweep) * outward); });
      i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return { positions: p, normals: n, indices: i, bounds: { min: [-0.5,-0.5,-0.5], max: [0.5,0.5,0.5] } };
  }

  function createWedgeData() {
    const p = [
      -0.5,-0.5,-0.5, -0.5,-0.5,0.5, -0.5,0.5,-0.5,
       0.5,-0.5,-0.5,  0.5,0.5,-0.5,  0.5,-0.5,0.5,
      -0.5,-0.5,-0.5,  0.5,-0.5,-0.5,  0.5,-0.5,0.5, -0.5,-0.5,0.5,
      -0.5,-0.5,-0.5, -0.5,0.5,-0.5,  0.5,0.5,-0.5,  0.5,-0.5,-0.5,
      -0.5,-0.5,0.5,  0.5,-0.5,0.5,  0.5,0.5,-0.5, -0.5,0.5,-0.5,
      -0.5,-0.5,-0.5, -0.5,-0.5,0.5, -0.5,0.5,-0.5,
       0.5,-0.5,-0.5,  0.5,0.5,-0.5,  0.5,-0.5,0.5
    ];
    const n = [];
    for (let k = 0; k < p.length; k += 9) {
      const a = [p[k],p[k+1],p[k+2]], b=[p[k+3],p[k+4],p[k+5]], c=[p[k+6],p[k+7],p[k+8]];
      const normal = normalize(cross(sub(b,a),sub(c,a)));
      for (let j=0;j<3;j+=1) n.push(normal[0],normal[1],normal[2]);
    }
    const i = Array.from({length:p.length/3},(_,idx)=>idx);
    return { positions:p,normals:n,indices:i,bounds:{min:[-0.5,-0.5,-0.5],max:[0.5,0.5,0.5]} };
  }

  function createSphereData(latSegments = 20, lonSegments = 28) {
    const p = [], n = [], i = [];
    for (let lat = 0; lat <= latSegments; lat += 1) {
      const v = lat / latSegments;
      const phi = v * Math.PI;
      const sy = Math.cos(phi) * 0.5;
      const radius = Math.sin(phi) * 0.5;
      for (let lon = 0; lon <= lonSegments; lon += 1) {
        const u = lon / lonSegments;
        const theta = u * TAU;
        const x = Math.cos(theta) * radius;
        const z = Math.sin(theta) * radius;
        p.push(x, sy, z);
        const normal = normalize([x, sy, z]);
        n.push(normal[0], normal[1], normal[2]);
      }
    }
    const row = lonSegments + 1;
    for (let lat = 0; lat < latSegments; lat += 1) {
      for (let lon = 0; lon < lonSegments; lon += 1) {
        const a = lat * row + lon;
        const b = a + row;
        i.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    return { positions:p, normals:n, indices:i, bounds:{ min:[-0.5,-0.5,-0.5], max:[0.5,0.5,0.5] } };
  }

  function createConeData(segments = 36) {
    const p = [], n = [], i = [];
    for (let s = 0; s <= segments; s += 1) {
      const a = (s / segments) * TAU;
      const x = Math.cos(a) * 0.5, z = Math.sin(a) * 0.5;
      const sideNormal = normalize([Math.cos(a), 0.5, Math.sin(a)]);
      p.push(x,-0.5,z, 0,0.5,0);
      n.push(...sideNormal, ...sideNormal);
    }
    for (let s = 0; s < segments; s += 1) {
      const o = s * 2;
      i.push(o, o + 2, o + 1);
    }
    const center = p.length / 3;
    p.push(0,-0.5,0); n.push(0,-1,0);
    const start = p.length / 3;
    for (let s = 0; s <= segments; s += 1) {
      const a = (s / segments) * TAU;
      p.push(Math.cos(a)*0.5,-0.5,Math.sin(a)*0.5); n.push(0,-1,0);
    }
    for (let s = 0; s < segments; s += 1) i.push(center, start + s + 1, start + s);
    return { positions:p, normals:n, indices:i, bounds:{ min:[-0.5,-0.5,-0.5], max:[0.5,0.5,0.5] } };
  }

  function createMesh(gl, data) {
    const position = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, position);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data.positions), gl.STATIC_DRAW);
    const normal = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normal);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data.normals), gl.STATIC_DRAW);
    const index = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
    const maxIndex = data.indices.reduce((max, value) => Math.max(max, Number(value) || 0), 0);
    let indexType = gl.UNSIGNED_SHORT;
    let IndexArray = Uint16Array;
    if (maxIndex > 65535) {
      if (!gl.getExtension("OES_element_index_uint")) {
        throw new Error("This browser/GPU cannot address this mesh's full index range. The model size is not capped; use a WebGL device with 32-bit mesh-index support.");
      }
      indexType = gl.UNSIGNED_INT;
      IndexArray = Uint32Array;
    }
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new IndexArray(data.indices), gl.STATIC_DRAW);
    return { position, normal, index, indexType, count: data.indices.length, bounds: data.bounds, source: {
      positions: data.positions.slice(), normals: data.normals.slice(), indices: data.indices.slice(),
      uvs: Array.isArray(data.uvs) && data.uvs.length === (data.positions.length / 3) * 2 ? data.uvs.slice() : null
    } };
  }

  // Feature edges for wireframe display: boundary edges plus edges whose two
  // faces meet at more than `angleDegrees`. Coplanar triangles inside a flat
  // polygon are hidden, so CSG solids read as clean polygons while curved
  // surfaces still show their full tessellation.
  function featureEdgePositions(source, angleDegrees = 0.75) {
    const positions = source?.positions || [], indices = source?.indices || [];
    const keyOf = i => `${positions[i * 3].toFixed(4)},${positions[i * 3 + 1].toFixed(4)},${positions[i * 3 + 2].toFixed(4)}`;
    const weld = new Map(), welded = [];
    for (let i = 0; i < positions.length / 3; i += 1) { const key = keyOf(i); if (!weld.has(key)) weld.set(key, i); welded.push(weld.get(key)); }
    const edges = new Map(), cosLimit = Math.cos(angleDegrees * Math.PI / 180);
    for (let t = 0; t < indices.length; t += 3) {
      const tri = [welded[indices[t]], welded[indices[t + 1]], welded[indices[t + 2]]];
      if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) continue;
      const p = tri.map(i => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]);
      const u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], len = Math.hypot(n[0], n[1], n[2]);
      if (len < 1e-12) continue;
      const normal = n.map(value => value / len);
      for (const [a, b] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]) {
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        if (!edges.has(key)) edges.set(key, { a, b, normals: [] });
        edges.get(key).normals.push(normal);
      }
    }
    const out = [];
    for (const edge of edges.values()) {
      const [n0, n1] = edge.normals;
      const crease = edge.normals.length !== 2 || (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]) < cosLimit;
      if (!crease) continue;
      out.push(positions[edge.a * 3], positions[edge.a * 3 + 1], positions[edge.a * 3 + 2], positions[edge.b * 3], positions[edge.b * 3 + 1], positions[edge.b * 3 + 2]);
    }
    return out;
  }

  function createLineMesh(gl, positions) {
    const position = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, position);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
    return { position, count: positions.length / 3 };
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader) || "Unknown shader error";
      gl.deleteShader(shader);
      throw new Error(message);
    }
    return shader;
  }

  function createProgram(gl, vertexSource, fragmentSource) {
    const program = gl.createProgram();
    gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "Program link failed");
    return program;
  }

  function rayAabb(origin, direction, min, max) {
    let tmin = -Infinity, tmax = Infinity;
    for (let axis = 0; axis < 3; axis += 1) {
      if (Math.abs(direction[axis]) < EPS) {
        if (origin[axis] < min[axis] || origin[axis] > max[axis]) return null;
      } else {
        let t1 = (min[axis] - origin[axis]) / direction[axis];
        let t2 = (max[axis] - origin[axis]) / direction[axis];
        if (t1 > t2) { const temp = t1; t1 = t2; t2 = temp; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) return null;
      }
    }
    if (tmax < 0) return null;
    return tmin >= 0 ? tmin : tmax;
  }

  function rayTriangle(origin, direction, a, b, c) {
    const edge1 = sub(b,a), edge2 = sub(c,a);
    const h = cross(direction,edge2);
    const det = dot(edge1,h);
    if (Math.abs(det) < EPS) return null;
    const invDet = 1 / det;
    const s = sub(origin,a);
    const u = invDet * dot(s,h);
    if (u < -EPS || u > 1 + EPS) return null;
    const q = cross(s,edge1);
    const v = invDet * dot(direction,q);
    if (v < -EPS || u + v > 1 + EPS) return null;
    const t = invDet * dot(edge2,q);
    return t > EPS ? { t,u,v } : null;
  }

  function faceLabelFromNormal(normal) {
    const axes=[{name:"RIGHT",axis:0,sign:1},{name:"LEFT",axis:0,sign:-1},{name:"TOP",axis:1,sign:1},{name:"BOTTOM",axis:1,sign:-1},{name:"FRONT",axis:2,sign:1},{name:"BACK",axis:2,sign:-1}];
    let best=axes[0],score=-Infinity;
    for(const item of axes){const value=normal[item.axis]*item.sign;if(value>score){score=value;best=item;}}
    return score > .92 ? best.name : "ANGLED";
  }

  const PART_EDITORS = {
    "entity.rail-contact-surface": [
      { parameter: "rail_diameter_mm", label: "Rail diameter", axis: "radial", min: 12, max: 60, step: 0.1, units: "mm" }
    ],
    "entity.mounting-interface": [
      { parameter: "wall_thickness_mm", label: "Clamp wall", axis: "radial", min: 2.4, max: 10, step: 0.1, units: "mm" },
      { parameter: "base_height_mm", label: "Base height", axis: "y", min: 4, max: 20, step: 0.1, units: "mm" },
      { parameter: "mounting_hole_diameter_mm", label: "Fastener hole", axis: "radial2", min: 3, max: 12, step: 0.1, units: "mm" }
    ],
    "entity.load-bearing-feature": [
      { parameter: "rib_thickness_mm", label: "Rib thickness", axis: "radial", min: 2, max: 10, step: 0.1, units: "mm" },
      { parameter: "arm_height_mm", label: "Arm height", axis: "y", min: 12, max: 50, step: 0.1, units: "mm" }
    ],
    "entity.camera-alignment-axis": [
      { parameter: "camera_offset_mm", label: "Camera reach", axis: "x", min: 18, max: 90, step: 0.5, units: "mm" },
      { parameter: "arm_height_mm", label: "Camera height", axis: "y", min: 12, max: 50, step: 0.1, units: "mm" }
    ],
    "image.interpretation": [
      { parameter: "image_width_mm", label: "Draft width", axis: "x", min: 1, max: null, unbounded: true, step: 0.5, units: "mm" },
      { parameter: "image_height_mm", label: "Draft height", axis: "y", min: 1, max: null, unbounded: true, step: 0.5, units: "mm" },
      { parameter: "image_depth_mm", label: "Draft depth", axis: "radial", min: 0.4, max: null, unbounded: true, step: 0.5, units: "mm" }
    ]
  };

  class ContinuumViewport3D {
    constructor(options) {
      this.canvas = options.canvas;
      this.wrapper = options.wrapper || this.canvas.parentElement;
      this.gizmoLayer = options.gizmoLayer || null;
      this.onSelect = typeof options.onSelect === "function" ? options.onSelect : function () {};
      this.onParameterChange = typeof options.onParameterChange === "function" ? options.onParameterChange : function () {};
      this.onInteraction = typeof options.onInteraction === "function" ? options.onInteraction : function () {};
      this.parameters = {};
      this.selectedSemanticId = null;
      this.objects = [];
      this.baseObjects = [];
      this.creatorScene = [];
      this.selectedCreatorIds = new Set();
      this.toolMode = "select";
      this.snapEnabled = true;
      this.snapSize = 1;
      this.measurePoints = [];
      this.measurement = null;
      this.selectedFace = null;
      this.activeGizmoPointer = null;
      this.showGrid = true;
      this.showConstraints = true;
      this.xray = false;
      this.displayMode = "shaded";
      this.lightingMode = "default";
      this.showFaceNormals = false;
      this.lineCache = new Map();
      this.edgeMeshes = new WeakMap();
      this.camera = { yaw: 0.82, pitch: 0.48, distance: 155, target: [18, 24, 0] };
      this.pointer = null;
      this.viewProj = mat4Identity();
      this.eye = [0,0,0];
      this.destroyed = false;
      this.frameRequested = false;
      this.sceneMode = "parametric";
      this.customMeshBuffer = null;
      this.customAssemblyBuffers = [];
      this.customMeshData = null;
      this.fitDistance = 155;
      this.modelRadius = 70;
      this.sceneBounds = { min:[-40,-4,-40], max:[40,76,40] };
      this.gridStep = 10;
      this.gridExtent = 120;
      this.gridCenter = [0,0,0];
      this.gl = this.canvas.getContext("webgl", { alpha: true, antialias: true, preserveDrawingBuffer: true });
      if (!this.gl) throw new Error("WebGL is not available in this browser.");
      this.initGl();
      this.initMeshes();
      this.initInteraction();
      this.resizeObserver = new ResizeObserver(() => this.requestRender());
      this.resizeObserver.observe(this.wrapper);
      this.requestRender();
    }

    initGl() {
      const gl = this.gl;
      this.solidProgram = createProgram(gl, `
        attribute vec3 aPosition;
        attribute vec3 aNormal;
        uniform mat4 uModel;
        uniform mat4 uViewProj;
        varying vec3 vNormal;
        varying vec3 vWorld;
        void main(){
          vec4 world = uModel * vec4(aPosition,1.0);
          vWorld = world.xyz;
          vNormal = normalize(mat3(uModel) * aNormal);
          gl_Position = uViewProj * world;
        }
      `, `
        precision mediump float;
        uniform vec4 uColor;
        uniform float uSelected;
        uniform float uXray;
        uniform float uMetalness;
        uniform float uRoughness;
        uniform float uEmission;
        uniform vec3 uEye;
        uniform float uLightMode;
        uniform float uLightCount;
        uniform vec4 uLightPos[4];
        uniform vec3 uLightColor[4];
        uniform vec4 uLightSpot[4];
        varying vec3 vNormal;
        varying vec3 vWorld;
        vec3 shade(vec3 N,vec3 V,vec3 L,vec3 radiance,float rough,float metal,vec3 f0){
          vec3 H=normalize(L+V);
          float diffuse=max(dot(N,L),0.0);
          float spec=pow(max(dot(N,H),0.0),mix(110.0,7.0,rough))*(1.0-rough*0.72);
          return radiance*(uColor.rgb*diffuse*(0.86-0.30*metal) + f0*spec*1.8*step(0.0001,diffuse));
        }
        void main(){
          vec3 N=normalize(vNormal);
          vec3 V=normalize(uEye-vWorld);
          float rough=clamp(uRoughness,0.03,1.0);
          float metal=clamp(uMetalness,0.0,1.0);
          vec3 f0=mix(vec3(0.04),uColor.rgb,metal);
          float rim=pow(1.0-max(dot(N,V),0.0),2.0);
          vec3 lit;
          if(uLightMode>2.5){
            // Flat: unlit color, for silhouettes and color checks.
            lit=uColor.rgb;
          } else if(uLightMode>1.5){
            // Scene lights: the project's light rigs (point, spot, directional).
            lit=uColor.rgb*0.06;
            for(int i=0;i<4;i++){
              if(float(i)>=uLightCount)break;
              vec3 L;float atten=1.0;
              if(uLightPos[i].w>0.5){vec3 d=uLightPos[i].xyz-vWorld;float dist=length(d);L=d/max(dist,0.0001);atten=1.0/(1.0+dist*dist*0.00008);}
              else L=normalize(-uLightPos[i].xyz);
              if(uLightSpot[i].w>-1.5){float c=dot(-L,normalize(uLightSpot[i].xyz));atten*=smoothstep(uLightSpot[i].w,uLightSpot[i].w+0.06,c);}
              lit+=shade(N,V,L,uLightColor[i]*atten,rough,metal,f0);
            }
          } else if(uLightMode>0.5){
            // Studio three-point: key, fill, and back light.
            lit=uColor.rgb*0.10+shade(N,V,normalize(vec3(0.55,0.75,0.45)),vec3(0.95),rough,metal,f0)+shade(N,V,normalize(vec3(-0.7,0.25,0.35)),vec3(0.38,0.42,0.48),rough,metal,f0)+shade(N,V,normalize(vec3(-0.1,0.45,-0.9)),vec3(0.55),rough,metal,f0);
          } else {
            vec3 L=normalize(vec3(0.35,0.82,0.42));
            lit=uColor.rgb*0.20+shade(N,V,L,vec3(1.0),rough,metal,f0)+vec3(0.05,0.13,0.15)*rim;
          }
          vec3 base=lit + uColor.rgb*uEmission;
          base=mix(base,vec3(0.58,0.67,1.0),uSelected*0.38);
          float alpha=uXray>0.5?min(uColor.a,0.34):uColor.a;
          gl_FragColor=vec4(base,alpha);
        }
      `);
      this.solidLoc = {
        position: gl.getAttribLocation(this.solidProgram, "aPosition"),
        normal: gl.getAttribLocation(this.solidProgram, "aNormal"),
        model: gl.getUniformLocation(this.solidProgram, "uModel"),
        viewProj: gl.getUniformLocation(this.solidProgram, "uViewProj"),
        color: gl.getUniformLocation(this.solidProgram, "uColor"),
        selected: gl.getUniformLocation(this.solidProgram, "uSelected"),
        xray: gl.getUniformLocation(this.solidProgram, "uXray"),
        metalness: gl.getUniformLocation(this.solidProgram, "uMetalness"),
        roughness: gl.getUniformLocation(this.solidProgram, "uRoughness"),
        emission: gl.getUniformLocation(this.solidProgram, "uEmission"),
        eye: gl.getUniformLocation(this.solidProgram, "uEye"),
        lightMode: gl.getUniformLocation(this.solidProgram, "uLightMode"),
        lightCount: gl.getUniformLocation(this.solidProgram, "uLightCount"),
        lightPos: gl.getUniformLocation(this.solidProgram, "uLightPos"),
        lightColor: gl.getUniformLocation(this.solidProgram, "uLightColor"),
        lightSpot: gl.getUniformLocation(this.solidProgram, "uLightSpot")
      };
      this.lineProgram = createProgram(gl, `
        attribute vec3 aPosition;
        uniform mat4 uViewProj;
        uniform mat4 uModel;
        void main(){ gl_Position = uViewProj * uModel * vec4(aPosition,1.0); }
      `, `
        precision mediump float;
        uniform vec4 uColor;
        void main(){ gl_FragColor=uColor; }
      `);
      this.lineLoc = {
        position: gl.getAttribLocation(this.lineProgram,"aPosition"),
        viewProj: gl.getUniformLocation(this.lineProgram,"uViewProj"),
        model: gl.getUniformLocation(this.lineProgram,"uModel"),
        color: gl.getUniformLocation(this.lineProgram,"uColor")
      };
      this.pictureProgram = createProgram(gl, `
        attribute vec2 aCorner; uniform mat4 uViewProj; uniform mat4 uModel; uniform float uFlip; varying vec2 vAt;
        void main(){ vAt = vec2(uFlip > .5 ? .5 - aCorner.x : aCorner.x + .5, .5 - aCorner.y); gl_Position = uViewProj * uModel * vec4(aCorner, 0.0, 1.0); }
      `, `
        precision mediump float; uniform sampler2D uPicture; uniform float uAlpha; uniform float uHideWhite; varying vec2 vAt;
        void main(){ vec4 c = texture2D(uPicture, vAt); float low = min(c.r, min(c.g, c.b)); float a = c.a * uAlpha * mix(1.0, 1.0 - smoothstep(.82, .97, low), uHideWhite); if(a < .01) discard; gl_FragColor = vec4(c.rgb, a); }
      `);
      this.pictureLoc = { corner: gl.getAttribLocation(this.pictureProgram, "aCorner") };
      for (const name of ["ViewProj", "Model", "Flip", "Picture", "Alpha", "HideWhite"]) this.pictureLoc[name] = gl.getUniformLocation(this.pictureProgram, "u" + name);
      this.pictureCorners = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.pictureCorners);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-.5, -.5, .5, -.5, -.5, .5, .5, .5]), gl.STATIC_DRAW);
      this.pictures = new Map();
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }

    initMeshes() {
      const gl = this.gl;
      this.meshData = {
        box: createBoxData(),
        cylinder: createCylinderData(40),
        sphere: createSphereData(20,28),
        cone: createConeData(40),
        wedge: createWedgeData()
      };
      this.meshes = {
        box: createMesh(gl, this.meshData.box),
        cylinder: createMesh(gl, this.meshData.cylinder),
        sphere: createMesh(gl, this.meshData.sphere),
        cone: createMesh(gl, this.meshData.cone),
        wedge: createMesh(gl, this.meshData.wedge)
      };
      this.gridMesh = null;
      this.axisMesh = null;
      this.updateAdaptiveGrid(this.sceneBounds, true);
      this.clearanceMesh = createLineMesh(gl, this.boxLinePositions());
      this.tubeCache = new Map();
      this.creatorMeshCache = new Map();
    }

    fitDistanceForBounds(bounds) {
      const rect = this.canvas.getBoundingClientRect();
      const aspect = Math.max(0.05, positiveFinite(rect.width, 1) / positiveFinite(rect.height, 1));
      return fitDistanceForSpans(boundsSpans(bounds), aspect);
    }

    updateAdaptiveGrid(bounds = this.sceneBounds, force = false) {
      if (!bounds?.min || !bounds?.max) return;
      const spec = adaptiveGridSpec(bounds, this.modelRadius);
      const {step,extent,sceneSpan} = spec;
      const [centerX,,centerZ] = spec.center;
      const signature = [step, extent, centerX, centerZ].map(value => Number(value).toPrecision(8)).join(":");
      if (!force && signature === this.gridSignature) return;
      if (this.gridMesh?.position) this.gl.deleteBuffer(this.gridMesh.position);
      if (this.axisMesh?.position) this.gl.deleteBuffer(this.axisMesh.position);
      const grid = [];
      for (let value = -extent; value <= extent + step * 0.25; value += step) {
        grid.push(value,0,-extent,value,0,extent, -extent,0,value,extent,0,value);
      }
      const axisLength = Math.max(step * 3, sceneSpan * 0.35);
      this.gridMesh = createLineMesh(this.gl, grid);
      this.axisMesh = createLineMesh(this.gl, [0,0,0,axisLength,0,0, 0,0,0,0,axisLength,0, 0,0,0,0,0,axisLength]);
      this.gridStep = step;
      this.gridExtent = extent;
      this.gridCenter = [centerX,0,centerZ];
      this.gridSignature = signature;
    }

    boxLinePositions() {
      const c = [
        [-.5,-.5,-.5],[.5,-.5,-.5],[.5,.5,-.5],[-.5,.5,-.5],
        [-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5]
      ];
      const e = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
      const out=[]; e.forEach(pair=>out.push(...c[pair[0]],...c[pair[1]])); return out;
    }

    tubeMesh(innerRatio) {
      const key = innerRatio.toFixed(3);
      if (!this.tubeCache.has(key)) this.tubeCache.set(key, createMesh(this.gl, createTubeXData(innerRatio, 44, 0.42)));
      return this.tubeCache.get(key);
    }

    update(parameters, creatorScene) {
      this.parameters = Object.assign({}, parameters || {});
      if (Array.isArray(creatorScene)) this.creatorScene = creatorScene.map(item => this.normalizeCreatorObject(item)).filter(Boolean);
      this.sceneMode = "parametric";
      this.disposeCustomMesh();
      this.rebuildScene();
      this.requestRender();
    }

    normalizeCreatorObject(input) {
      if (!input || typeof input !== "object") return null;
      if (input.primitive === "rig" && input.rig?.kind === "scene-settings") return null; // timeline/layer settings: not drawable
      const id = String(input.id || ("object-" + Math.random().toString(36).slice(2,10))).replace(/[^a-zA-Z0-9_.-]/g,"-");
      const primitive = ["box","cylinder","sphere","cone","wedge","tube","plate","mesh","rig"].includes(String(input.primitive)) ? String(input.primitive) : "box";
      const numberArray = (value, fallback) => [0,1,2].map(index => Number.isFinite(Number(value?.[index])) ? Number(value[index]) : fallback[index]);
      return {
        id,
        name: String(input.name || primitive.charAt(0).toUpperCase() + primitive.slice(1)),
        primitive,
        position: numberArray(input.position,[0,15,0]),
        rotation: numberArray(input.rotation,[0,0,0]),
        dimensions: numberArray(input.dimensions, primitive === "plate" ? [40,3,40] : [20,20,20]).map(value=>Math.max(0.1,Math.abs(value))),
        color: Array.isArray(input.color) && input.color.length >= 3 ? input.color.slice(0,4) : [0.42,0.63,0.92,1],
        visible: input.visible !== false,
        locked: input.locked === true,
        operation: input.operation === "subtract" ? "subtract" : "add",
        group_id: input.group_id ? String(input.group_id) : null,
        created_from: String(input.created_from || "creator-tool"),
        rig: primitive === "rig" && input.rig && typeof input.rig === "object" ? JSON.parse(JSON.stringify(input.rig)) : null,
        mesh: primitive === "mesh" && input.mesh && Array.isArray(input.mesh.positions) && Array.isArray(input.mesh.normals) && Array.isArray(input.mesh.indices) ? {
          positions: input.mesh.positions.map(Number), normals: input.mesh.normals.map(Number), indices: input.mesh.indices.map(Number),
          bounds: input.mesh.bounds && Array.isArray(input.mesh.bounds.min) && Array.isArray(input.mesh.bounds.max) ? { min:input.mesh.bounds.min.map(Number), max:input.mesh.bounds.max.map(Number) } : { min:[-.5,-.5,-.5],max:[.5,.5,.5] }
        } : null,
        mesh_hash: input.mesh_hash ? String(input.mesh_hash) : "",
        feature: input.feature && typeof input.feature === "object" ? JSON.parse(JSON.stringify(input.feature)) : null,
        modifiers: Array.isArray(input.modifiers) ? JSON.parse(JSON.stringify(input.modifiers)) : [],
        material: input.material && typeof input.material === "object" ? JSON.parse(JSON.stringify(input.material)) : { model:"continuum-standard", metalness:0, roughness:0.45, emission:0 },
        source_ids: Array.isArray(input.source_ids) ? input.source_ids.map(String) : [],
        edge: input.edge && typeof input.edge === "object" && Number(input.edge.size) > 0 ? { kind: input.edge.kind === "chamfer" ? "chamfer" : "round", size: Number(input.edge.size), segments: Number(input.edge.segments) || 8 } : null
      };
    }

    // Rounded or chamfered primitive: the CSG engine's exact mesh, put in unit space so the
    // object's own size scales it back (one geometry for view, render, booleans and export).
    edgedMesh(creator) {
      const C = global.ContinuumCSG;
      if (!creator.edge || !C?.edgedPrimitiveMesh || !C.EDGED_PRIMITIVES.includes(creator.primitive)) return null;
      const key = [creator.primitive, creator.dimensions.join(","), creator.edge.kind, creator.edge.size, creator.edge.segments].join("|");
      this.edgedMeshCache = this.edgedMeshCache || new Map();
      const cached = this.edgedMeshCache.get(key);
      if (cached) return cached;
      const m = C.edgedPrimitiveMesh(creator.primitive, creator.dimensions, creator.edge);
      const d = creator.dimensions, data = { positions: m.positions.map((v, i) => v / d[i % 3]), normals: m.normals.map((v, i) => v * d[i % 3]), indices: m.indices };
      for (let i = 0; i < data.normals.length; i += 3) { const l = Math.hypot(data.normals[i], data.normals[i + 1], data.normals[i + 2]) || 1; data.normals[i] /= l; data.normals[i + 1] /= l; data.normals[i + 2] /= l; }
      const entry = { mesh: createMesh(this.gl, data), data };
      if (this.edgedMeshCache.size > 64) { const [k, old] = this.edgedMeshCache.entries().next().value; this.disposeMeshBuffer(old.mesh); this.edgedMeshCache.delete(k); }
      this.edgedMeshCache.set(key, entry);
      return entry;
    }

    setCreatorScene(scene) {
      this.creatorScene = Array.isArray(scene) ? scene.map(item=>this.normalizeCreatorObject(item)).filter(Boolean) : [];
      const valid = new Set(this.creatorScene.map(item=>item.id));
      for (const [id, cached] of this.creatorMeshCache.entries()) {
        const current = this.creatorScene.find(item=>item.id===id);
        if (!current || current.primitive !== "mesh" || cached.key !== (current.mesh_hash || "")) {
          this.disposeMeshBuffer(cached.mesh);
          this.creatorMeshCache.delete(id);
        }
      }
      this.selectedCreatorIds = new Set(Array.from(this.selectedCreatorIds).filter(id=>valid.has(id)));
      if (this.selectedSemanticId?.startsWith("creator.") && !valid.has(this.selectedSemanticId.slice(8))) this.selectedSemanticId = null;
      if (this.sceneMode === "parametric") this.rebuildScene();
      this.requestRender();
    }

    disposeMeshBuffer(mesh) {
      if (!mesh) return;
      const gl=this.gl;
      if(mesh.position)gl.deleteBuffer(mesh.position);
      if(mesh.normal)gl.deleteBuffer(mesh.normal);
      if(mesh.index)gl.deleteBuffer(mesh.index);
    }

    creatorMesh(creator) {
      if (creator.primitive !== "mesh" || !creator.mesh) return null;
      const key=creator.mesh_hash || (creator.mesh.positions.length+":"+creator.mesh.indices.length);
      const cached=this.creatorMeshCache.get(creator.id);
      if(cached && cached.key===key)return cached.mesh;
      if(cached)this.disposeMeshBuffer(cached.mesh);
      const mesh=createMesh(this.gl,creator.mesh);
      this.creatorMeshCache.set(creator.id,{key,mesh});
      return mesh;
    }

    getCreatorScene() { return this.creatorScene.map(item=>JSON.parse(JSON.stringify(item))); }
    setToolMode(mode) {
      this.toolMode = ["select","move","rotate","scale","measure","face-sketch","geometry-component"].includes(mode) ? mode : "select";
      if (this.toolMode !== "measure") { this.measurePoints=[]; this.measurement=null; }
      if (this.toolMode !== "face-sketch" && this.selectedFace?.transient) this.selectedFace=null;
      this.updateCanvasCursor(false);
      this.requestRender();
    }
    setSelectedFace(face, options = {}) {
      this.selectedFace = face ? Object.assign({}, JSON.parse(JSON.stringify(face)), { transient:Boolean(options.transient) }) : null;
      this.requestRender();
    }
    clearSelectedFace() { this.selectedFace=null; this.requestRender(); }
    getSelectedFace() { return this.selectedFace ? JSON.parse(JSON.stringify(this.selectedFace)) : null; }
    getToolMode() { return this.toolMode; }
    setSnap(enabled, size) {
      this.snapEnabled = Boolean(enabled);
      if (Number.isFinite(Number(size)) && Number(size) > 0) this.snapSize = Number(size);
    }
    snapValue(value, step) {
      const actual = this.snapEnabled ? (Number(step)||this.snapSize||1) : (Number(step)||0.01);
      return roundStep(Number(value)||0, actual);
    }
    selectedCreatorObjects() {
      return this.creatorScene.filter(item=>this.selectedCreatorIds.has(item.id));
    }
    getSelectedCreatorIds() { return Array.from(this.selectedCreatorIds); }
    selectCreatorIds(ids) {
      const valid = new Set(this.creatorScene.map(item=>item.id));
      this.selectedCreatorIds = new Set((ids||[]).filter(id=>valid.has(id)));
      const first = this.selectedCreatorObjects()[0];
      this.selectedSemanticId = first ? "creator."+first.id : null;
      this.onSelect(first ? this.creatorSelectionPayload(first) : null);
      this.requestRender();
    }
    creatorSelectionPayload(item) {
      return { semanticId:"creator."+item.id, objectId:item.id, label:item.name, creatorObject:JSON.parse(JSON.stringify(item)), selectedIds:this.getSelectedCreatorIds(), editors:[] };
    }
    transformCreatorObject(id, patch = {}) {
      const object = this.creatorScene.find(item=>item.id===id);
      if (!object || object.locked) return false;
      if (patch.position) object.position = patch.position.map((value,index)=>this.snapValue(value, this.snapSize));
      if (patch.rotation) object.rotation = patch.rotation.map(value=>this.snapValue(value, this.snapEnabled ? 5 : 0.1));
      if (patch.dimensions) object.dimensions = patch.dimensions.map(value=>Math.max(0.1,this.snapValue(value,this.snapSize)));
      if (patch.name != null) object.name = String(patch.name) || object.name;
      if (patch.visible != null) object.visible = Boolean(patch.visible);
      if (patch.locked != null) object.locked = Boolean(patch.locked);
      if (patch.group_id !== undefined) object.group_id = patch.group_id ? String(patch.group_id) : null;
      this.rebuildScene();
      const active = this.creatorScene.find(item=>item.id===id);
      if (active) this.onSelect(this.creatorSelectionPayload(active));
      this.requestRender();
      return true;
    }

    disposeCustomMesh() {
      const gl = this.gl;
      // A deleted custom buffer must never remain attached to an enabled attribute.
      // Windows/Chromium otherwise reports INVALID_OPERATION when the grid is drawn next.
      if (this.solidLoc?.position >= 0) gl.disableVertexAttribArray(this.solidLoc.position);
      if (this.solidLoc?.normal >= 0) gl.disableVertexAttribArray(this.solidLoc.normal);
      const buffers=[this.customMeshBuffer,...(this.customAssemblyBuffers||[])].filter(Boolean);for(const buffer of new Set(buffers))for (const key of ["position", "normal", "index"]) if (buffer[key]) gl.deleteBuffer(buffer[key]);
      this.customMeshBuffer = null;
      this.customAssemblyBuffers = [];
      this.customMeshData = null;
    }

    setCustomMesh(data, options = {}) {
      if (!data || !Array.isArray(data.positions) || !Array.isArray(data.normals) || !Array.isArray(data.indices)) {
        throw new Error("Image interpretation did not provide a valid 3D mesh.");
      }
      if (!data.positions.length || data.positions.length !== data.normals.length || data.positions.length % 3 !== 0) {
        throw new Error("Image interpretation mesh arrays are incomplete.");
      }
      const vertexCount = data.positions.length / 3;
      const maxIndex = data.indices.reduce((max, value) => Math.max(max, Number(value) || 0), 0);
      if (maxIndex >= vertexCount) throw new Error("Image interpretation mesh indices are invalid.");
      const bounds = data.bounds || (() => {
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < data.positions.length; i += 3) {
          for (let axis = 0; axis < 3; axis += 1) {
            min[axis] = Math.min(min[axis], data.positions[i + axis]);
            max[axis] = Math.max(max[axis], data.positions[i + axis]);
          }
        }
        return { min, max };
      })();
      this.disposeCustomMesh();
      this.customMeshData = {
        positions: data.positions.slice(),
        normals: data.normals.slice(),
        indices: data.indices.slice(),
        bounds: { min: bounds.min.slice(), max: bounds.max.slice() }
      };
      this.customMeshBuffer = createMesh(this.gl, this.customMeshData);
      const center = [
        (bounds.min[0] + bounds.max[0]) / 2,
        (bounds.min[1] + bounds.max[1]) / 2,
        (bounds.min[2] + bounds.max[2]) / 2
      ];
      const semanticId = String(options.semanticId || "image.interpretation");
      const label = String(options.label || "Image-Derived 3D Draft");
      this.sceneMode = "image-interpretation";
      const suppliedParameters = options.parameters || {};
      this.parameters = {
        image_width_mm: Number(suppliedParameters.image_width_mm ?? (bounds.max[0] - bounds.min[0])),
        image_height_mm: Number(suppliedParameters.image_height_mm ?? (bounds.max[1] - bounds.min[1])),
        image_depth_mm: Number(suppliedParameters.image_depth_mm ?? (bounds.max[2] - bounds.min[2]))
      };
      this.objects = [{
        objectId: "image-interpretation",
        semanticId,
        label,
        mesh: this.customMeshBuffer,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        dimensions: [bounds.max[0]-bounds.min[0], bounds.max[1]-bounds.min[1], bounds.max[2]-bounds.min[2]],
        model: mat4Identity(),
        color: options.color || [0.22, 0.63, 0.58, 1],
        alpha: options.alpha == null ? 1 : Number(options.alpha),
        anchor: center,
        pickable: true,
        editors: PART_EDITORS[semanticId] || []
      }];
      this.clearance = null;
      this.modelCenter = center;
      this.sceneBounds = { min:bounds.min.slice(), max:bounds.max.slice() };
      this.modelRadius = Math.max(EPS, Math.hypot(
        bounds.max[0]-bounds.min[0], bounds.max[1]-bounds.min[1], bounds.max[2]-bounds.min[2]
      ) / 2);
      this.fitDistance = this.fitDistanceForBounds(this.sceneBounds);
      this.updateAdaptiveGrid(this.sceneBounds);
      this.camera.target = center.slice();
      this.camera.distance = this.fitDistance;
      this.selectedSemanticId = semanticId;
      this.onSelect({ semanticId, label, editors: PART_EDITORS[semanticId] || [], imageInterpretation: true, metadata: options.metadata || {} });
      this.requestRender();
      return { vertexCount, triangleCount: Math.floor(data.indices.length / 3), bounds: this.customMeshData.bounds };
    }

    setCustomAssembly(components, options = {}) {
      if(!Array.isArray(components)||!components.length)throw new Error("Image interpretation did not provide editable component meshes.");
      const preview=options.previewMesh;if(!preview)throw new Error("Image interpretation did not provide an assembly preview mesh.");
      const previewStats=this.setCustomMesh(preview,options),palette=options.palette||[[.28,.72,.66,1],[.24,.63,.72,1],[.38,.68,.58,1],[.32,.58,.68,1]],objects=[],buffers=[];
      try{
        for(let index=0;index<components.length;index++){
          const component=components[index],mesh=component?.mesh;if(!mesh||!Array.isArray(mesh.positions)||!Array.isArray(mesh.normals)||!Array.isArray(mesh.indices)||!mesh.positions.length||mesh.positions.length!==mesh.normals.length)throw new Error(`${component?.label||component?.id||`Component ${index+1}`} has an invalid editable mesh.`);
          const buffer=createMesh(this.gl,mesh),bounds=mesh.bounds||buffer.bounds,center=[(bounds.min[0]+bounds.max[0])/2,(bounds.min[1]+bounds.max[1])/2,(bounds.min[2]+bounds.max[2])/2],id=String(component.id||`component-${index+1}`).replace(/[^a-zA-Z0-9_.-]/g,"-");buffers.push(buffer);objects.push({objectId:`image-component-${id}`,semanticId:`image.component.${id}`,label:String(component.label||component.id||`Component ${index+1}`),mesh:buffer,position:[0,0,0],rotation:[0,0,0],dimensions:[bounds.max[0]-bounds.min[0],bounds.max[1]-bounds.min[1],bounds.max[2]-bounds.min[2]],model:mat4Identity(),color:palette[index%palette.length],alpha:options.alpha==null?1:Number(options.alpha),anchor:center,pickable:true,editors:[],metadata:{component_id:component.id,component_index:index,category:component.category,truth_state:component.truth_state,geometry_method:component.geometry_method,geometry_operator:component.geometry_operator,source_view:component.source_view,contour_source:component.contour_source,evidence_mode:component.evidence_mode,reprojection_validation:component.reprojection_validation,surface_stats:component.surface_stats,manipulable_component:component.manipulable_component===true}});
        }
      }catch(error){for(const buffer of buffers)this.disposeMeshBuffer(buffer);throw error;}
      this.customAssemblyBuffers=buffers;this.objects=objects;const first=objects[0];this.selectedSemanticId=first.semanticId;this.onSelect({semanticId:first.semanticId,label:first.label,editors:[],imageInterpretation:true,imageComponent:true,metadata:first.metadata});this.requestRender();return{...previewStats,componentCount:objects.length,separatelyPickableComponents:objects.length};
    }

    restoreParametricScene(parameters) {
      this.update(parameters || this.parameters, this.creatorScene);
      this.camera.target = (this.modelCenter || [15,20,0]).slice();
      this.camera.distance = this.fitDistance;
      this.requestRender();
    }

    getSceneMode() { return this.sceneMode; }
    getCustomMeshData() {
      if (!this.customMeshData) return null;
      return {
        positions: this.customMeshData.positions.slice(),
        normals: this.customMeshData.normals.slice(),
        indices: this.customMeshData.indices.slice(),
        bounds: { min: this.customMeshData.bounds.min.slice(), max: this.customMeshData.bounds.max.slice() }
      };
    }

    rebuildScene() {
      const p = this.parameters;
      const legacyModel = p.workspace_profile !== "universal_creator";
      const rail = Number(p.rail_diameter_mm || 25.4);
      const clampInner = Number(p.clamp_inner_diameter_mm || rail + 0.18);
      const wall = Number(p.wall_thickness_mm || 4.6);
      const rib = Number(p.rib_thickness_mm || 3);
      const arm = Number(p.arm_height_mm || 24);
      const base = Number(p.base_height_mm || 8);
      const cameraOffset = Number(p.camera_offset_mm || 42);
      const hole = Number(p.mounting_hole_diameter_mm || 6.6);
      const lid = Number(p.lid_clearance_mm || 5.4);
      const outer = clampInner / 2 + wall;
      const baseBottom = outer - 1.5;
      const baseCenterY = baseBottom + base / 2;
      const armBottom = baseBottom + base;
      const armCenterY = armBottom + arm / 2;
      const topY = armBottom + arm;
      const platformLength = Math.max(42, cameraOffset + 18);
      const platformCenterX = cameraOffset / 2;
      const cameraY = topY + 12;
      const cameraX = cameraOffset;
      const tubeInnerRatio = clampInner / (clampInner + wall * 2);
      const objects = [];
      const addObject = (input) => {
        objects.push(Object.assign({ rotation:[0,0,0], pickable:true, alpha:1, anchor:input.position }, input));
      };

      if (legacyModel) {
      addObject({
        objectId:"rail", semanticId:"entity.rail-contact-surface", label:"Boat Rail", mesh:this.meshes.cylinder,
        position:[0,0,0], rotation:[0,0,Math.PI/2], dimensions:[rail,150,rail],
        model:compose([0,0,0],[0,0,Math.PI/2],[rail,150,rail]), color:[0.24,0.35,0.44,1], anchor:[0,0,0]
      });
      addObject({
        objectId:"clamp", semanticId:"entity.mounting-interface", label:"Clamp Body", mesh:this.tubeMesh(tubeInnerRatio),
        position:[0,0,0], rotation:[0,0,0], dimensions:[30,outer*2,outer*2],
        model:compose([0,0,0],[0,0,0],[30,outer*2,outer*2]), color:[0.12,0.38,0.38,1], anchor:[0,outer,0]
      });
      addObject({
        objectId:"base", semanticId:"entity.mounting-interface", label:"Mounting Base", mesh:this.meshes.box,
        position:[0,baseCenterY,0], rotation:[0,0,0], dimensions:[34,base,30],
        model:compose([0,baseCenterY,0],[0,0,0],[34,base,30]), color:[0.12,0.46,0.42,1], anchor:[0,baseCenterY,0]
      });
      addObject({
        objectId:"arm", semanticId:"entity.load-bearing-feature", label:"Support Arm", mesh:this.meshes.box,
        position:[0,armCenterY,0], rotation:[0,0,0], dimensions:[Math.max(7,wall*1.7),arm,14],
        model:compose([0,armCenterY,0],[0,0,0],[Math.max(7,wall*1.7),arm,14]), color:[0.16,0.53,0.45,1], anchor:[0,topY,0]
      });
      addObject({
        objectId:"rib-left", semanticId:"entity.load-bearing-feature", label:"Load-Bearing Rib", mesh:this.meshes.wedge,
        position:[-7,armBottom+Math.min(12,arm*.35),0], rotation:[0,0,0], dimensions:[Math.max(11,rib*3.4),Math.max(16,arm*.65),Math.max(8,rib*2.4)],
        model:compose([-7,armBottom+Math.min(12,arm*.35),0],[0,0,0],[Math.max(11,rib*3.4),Math.max(16,arm*.65),Math.max(8,rib*2.4)]), color:[0.22,0.63,0.50,1], anchor:[-6,armBottom+8,0]
      });
      addObject({
        objectId:"platform", semanticId:"entity.camera-alignment-axis", label:"Camera Platform", mesh:this.meshes.box,
        position:[platformCenterX,topY+2.5,0], rotation:[0,0,0], dimensions:[platformLength,5,30],
        model:compose([platformCenterX,topY+2.5,0],[0,0,0],[platformLength,5,30]), color:[0.20,0.55,0.58,1], anchor:[cameraX,topY+5,0]
      });
      addObject({
        objectId:"camera-body", semanticId:"entity.camera-alignment-axis", label:"Camera Position", mesh:this.meshes.box,
        position:[cameraX,cameraY,0], rotation:[0,0,0], dimensions:[24,18,28],
        model:compose([cameraX,cameraY,0],[0,0,0],[24,18,28]), color:[0.15,0.25,0.31,1], anchor:[cameraX,cameraY,0]
      });
      addObject({
        objectId:"camera-lens", semanticId:"entity.camera-alignment-axis", label:"Camera Lens", mesh:this.meshes.cylinder,
        position:[cameraX,cameraY,15], rotation:[Math.PI/2,0,0], dimensions:[12,9,12],
        model:compose([cameraX,cameraY,15],[Math.PI/2,0,0],[12,9,12]), color:[0.20,0.62,0.64,1], anchor:[cameraX,cameraY,0]
      });
      addObject({
        objectId:"fastener", semanticId:"entity.mounting-interface", label:"Fastener Hole", mesh:this.meshes.cylinder,
        position:[0,baseCenterY+base/2+0.5,0], rotation:[0,0,0], dimensions:[hole,base+2,hole],
        model:compose([0,baseCenterY+base/2+0.5,0],[0,0,0],[hole,base+2,hole]), color:[0.04,0.08,0.10,1], anchor:[0,baseCenterY,0]
      });
      }
      this.baseObjects = objects.slice();
      for (const creator of this.creatorScene) {
        if (!creator.visible) continue;
        if (creator.primitive === "rig") {
          if (creator.rig?.kind === "reference") {
            const turn = creator.rotation.map(value => Number(value || 0) * Math.PI / 180), size = [creator.dimensions[0], creator.dimensions[1], 0.1];
            addObject({ objectId:creator.id, semanticId:"creator."+creator.id, label:creator.name, mesh:this.meshes.box, position:creator.position.slice(), rotation:turn, dimensions:size, model:compose(creator.position,turn,size),
              color:[1,1,1,1], alpha:1, anchor:creator.position.slice(), creatorObject:creator, locked:creator.locked, reference:creator.rig, pickable:!creator.locked, cpuMesh:this.meshData.box });
            continue;
          }
          // Cameras and lights: a small pickable marker; the gizmo is drawn as lines.
          const rigColor = creator.rig?.kind === "joint" ? [0.9,0.6,0.95,0.6] : creator.rig?.kind === "control" ? [0.35,0.75,1,0.35] : creator.rig?.kind === "ik" ? [0.95,0.45,0.45,0.6] : creator.rig?.kind === "light" ? [...(creator.rig.color || [1, 0.85, 0.4]).slice(0, 3), 0.55] : [0.38, 0.86, 0.75, 0.55];
          const markerSize = ["joint","control","ik","cluster"].includes(creator.rig?.kind) ? 3.5 : 6;
          addObject({ objectId:creator.id, semanticId:"creator."+creator.id, label:creator.name, mesh:["light","joint"].includes(creator.rig?.kind) ? this.meshes.sphere : this.meshes.box,
            position:creator.position.slice(), rotation:[0,0,0], dimensions:[markerSize,markerSize,markerSize], model:compose(creator.position,[0,0,0],[markerSize,markerSize,markerSize]), color:rigColor, alpha:0.55,
            anchor:creator.position.slice(), creatorObject:creator, locked:creator.locked, rigObject:true, material:{metalness:0,roughness:0.6,emission:0.4},
            cpuMesh:creator.rig?.kind === "light" ? this.meshData.sphere : this.meshData.box });
          continue;
        }
        let mesh = creator.primitive === "mesh" ? this.creatorMesh(creator) : (this.meshes[creator.primitive] || this.meshes.box);
        let rotation = creator.rotation.map(value=>Number(value||0)*Math.PI/180);
        if (creator.primitive === "tube") mesh = this.tubeMesh(0.62);
        if (creator.primitive === "plate") mesh = this.meshes.box;
        const edged = creator.edge ? this.edgedMesh(creator) : null;
        if (edged) mesh = edged.mesh;
        if (!mesh) continue;
        const color = creator.operation === "subtract" ? [0.90,0.30,0.34,0.34] : creator.color;
        const semanticId = "creator." + creator.id;
        addObject({
          objectId:creator.id, semanticId, label:creator.name, mesh,
          position:creator.position.slice(), rotation, dimensions:creator.dimensions.slice(),
          model:compose(creator.position,rotation,creator.dimensions), color,
          alpha:creator.operation === "subtract" ? 0.34 : (color[3] == null ? 1 : color[3]),
          anchor:creator.position.slice(), creatorObject:creator, locked:creator.locked,
          material:creator.material || {metalness:0,roughness:0.45,emission:0},
          cpuMesh: edged ? edged.data : creator.primitive === "mesh" ? creator.mesh : (creator.primitive === "plate" ? this.meshData.box : this.meshData[creator.primitive] || null)
        });
      }
      this.objects = objects;
      this.clearance = legacyModel ? {
        position:[cameraOffset*0.46, topY + lid + 20, -38],
        dimensions:[Math.max(90,cameraOffset+45),36,34],
        model:compose([cameraOffset*0.46, topY + lid + 20, -38],[0,0,0],[Math.max(90,cameraOffset+45),36,34])
      } : null;
      const boundsMin = legacyModel ? [-82, -28, -82] : [-40, -4, -40];
      const boundsMax = legacyModel ? [Math.max(82, cameraX + 34), Math.max(82, cameraY + 30), 82] : [40, 76, 40];
      // "Fit" frames the parts themselves; the wider bounds still size the grid.
      const partsMin = [Infinity, Infinity, Infinity], partsMax = [-Infinity, -Infinity, -Infinity];
      for (const creator of this.creatorScene) {
        if (creator.visible === false || (creator.primitive === "rig" && creator.rig?.kind !== "reference")) continue;
        const turned = (creator.rotation || []).some(value => Number(value)), reach = Math.hypot(...creator.dimensions.map(value => Number(value) || 0)) / 2;
        const facing = creator.primitive === "rig" ? compose([0, 0, 0], creator.rotation.map(value => Number(value || 0) * Math.PI / 180), creator.dimensions) : null;
        for (let axis = 0; axis < 3; axis += 1) {
          const half = facing ? (Math.abs(facing[axis]) + Math.abs(facing[4 + axis])) / 2 : turned ? reach : Math.max(0.1, Number(creator.dimensions[axis]) || 0.1) / 2;
          partsMin[axis] = Math.min(partsMin[axis], Number(creator.position[axis] || 0) - half);
          partsMax[axis] = Math.max(partsMax[axis], Number(creator.position[axis] || 0) + half);
          boundsMin[axis] = Math.min(boundsMin[axis], Number(creator.position[axis] || 0) - half);
          boundsMax[axis] = Math.max(boundsMax[axis], Number(creator.position[axis] || 0) + half);
        }
      }
      this.modelCenter = [
        (boundsMin[0] + boundsMax[0]) / 2,
        (boundsMin[1] + boundsMax[1]) / 2,
        (boundsMin[2] + boundsMax[2]) / 2
      ];
      const span = Math.max(
        boundsMax[0] - boundsMin[0],
        boundsMax[1] - boundsMin[1],
        boundsMax[2] - boundsMin[2],
        40
      );
      this.sceneBounds = { min:boundsMin.slice(), max:boundsMax.slice() };
      this.modelRadius = Math.max(EPS, Math.hypot(
        boundsMax[0]-boundsMin[0], boundsMax[1]-boundsMin[1], boundsMax[2]-boundsMin[2]
      ) / 2);
      this.fitDistance = this.fitDistanceForBounds(this.sceneBounds);
      if (!legacyModel && Number.isFinite(partsMin[0])) {
        this.modelCenter = partsMin.map((value, axis) => (value + partsMax[axis]) / 2);
        const room = partsMin.map((value, axis) => Math.max(0, 30 - (partsMax[axis] - value)) / 2);
        this.fitDistance = this.fitDistanceForBounds({ min: partsMin.map((value, axis) => value - room[axis]), max: partsMax.map((value, axis) => value + room[axis]) });
      }
      this.updateAdaptiveGrid(this.sceneBounds);
    }

    canvasRay(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const ndcX = (x / Math.max(1, rect.width)) * 2 - 1;
      const ndcY = 1 - (y / Math.max(1, rect.height)) * 2;
      const inv = mat4Invert(this.viewProj);
      if (!inv) return null;
      const origin = transformPoint(inv, [ndcX, ndcY, -1]);
      const far = transformPoint(inv, [ndcX, ndcY, 1]);
      return { origin, direction:normalize(sub(far, origin)) };
    }

    intersectHorizontalPlane(clientX, clientY, planeY) {
      const ray = this.canvasRay(clientX, clientY);
      if (!ray || Math.abs(ray.direction[1]) < 0.0001) return null;
      const distance = (Number(planeY) - ray.origin[1]) / ray.direction[1];
      if (!Number.isFinite(distance) || distance < 0) return null;
      return add(ray.origin, scale(ray.direction, distance));
    }

    updateCanvasCursor(activeDrag = false) {
      if (!this.canvas) return;
      const cursors = {
        select: "default",
        move: "grab",
        rotate: "crosshair",
        scale: "nwse-resize",
        measure: "crosshair",
        "face-sketch": "crosshair",
        "geometry-component": "crosshair"
      };
      if (this.wrapper) this.wrapper.dataset.toolMode = this.toolMode;
      this.canvas.removeAttribute("data-tool-mode");
      this.canvas.style.cursor = activeDrag && this.toolMode === "move"
        ? "grabbing"
        : (cursors[this.toolMode] || "default");
    }

    initInteraction() {
      const canvas = this.canvas;
      this.updateCanvasCursor(false);
      canvas.addEventListener("contextmenu", event => event.preventDefault());
      canvas.addEventListener("pointerdown", event => {
        const rect = canvas.getBoundingClientRect();
        let hit = event.button === 0
          ? this.pick(event.clientX - rect.left, event.clientY - rect.top)
          : null;

        // A chosen reference picture can be dragged even where a part stands in front of it.
        const picture = event.button === 0 && this.toolMode === "move" ? this.objects.find(object => object.reference && object.semanticId === this.selectedSemanticId && object.pickable !== false && this.facesCamera(object)) : null;
        const over = picture && this.pick(event.clientX - rect.left, event.clientY - rect.top, [picture]);
        if (over) hit = over;

        // Move mode must behave like a creator tool: grab the object itself.
        // Axis handles remain available for exact one-axis movement.
        if (event.button === 0 && this.toolMode === "move" && hit?.creatorObject) {
          const objectId = hit.creatorObject.id;
          if (!this.selectedCreatorIds.has(objectId)) this.select(hit.semanticId, { toggle:false });
          const current = this.creatorScene.find(item => item.id === objectId) || hit.creatorObject;
          if (current.locked) {
            this.onInteraction({ type:"creator-object-locked", objectId });
            this.updateCanvasCursor(false);
            return;
          }
          const verticalOnly = Boolean(event.shiftKey);
          canvas.setPointerCapture(event.pointerId);
          this.pointer = {
            id:event.pointerId,
            startX:event.clientX,
            startY:event.clientY,
            lastX:event.clientX,
            lastY:event.clientY,
            moved:false,
            mode:"creator-direct-move",
            verticalOnly,
            objectId,
            original:JSON.parse(JSON.stringify(current)),
            planeY:Number(current.position[1] || 0),
            startPlanePoint:verticalOnly ? null : this.intersectHorizontalPlane(event.clientX, event.clientY, Number(current.position[1] || 0)),
            gestureId:"direct-move-" + objectId + "-" + Date.now().toString(36)
          };
          this.updateCanvasCursor(true);
          this.onInteraction({ type:"creator-direct-move-start", objectId, gestureId:this.pointer.gestureId });
          event.preventDefault();
          return;
        }

        canvas.setPointerCapture(event.pointerId);
        this.pointer = {
          id:event.pointerId,
          startX:event.clientX,
          startY:event.clientY,
          lastX:event.clientX,
          lastY:event.clientY,
          moved:false,
          mode:(event.button===2 || event.button===1 || event.shiftKey)?"pan":"orbit"
        };
        this.onInteraction(this.pointer.mode === "pan" ? "Pan view" : "Orbit view");
      });
      canvas.addEventListener("pointermove", event => {
        if (!this.pointer || this.pointer.id !== event.pointerId) return;
        const dx = event.clientX - this.pointer.lastX;
        const dy = event.clientY - this.pointer.lastY;
        const totalX = event.clientX - this.pointer.startX;
        const totalY = event.clientY - this.pointer.startY;
        if (Math.abs(totalX) + Math.abs(totalY) > 3) this.pointer.moved = true;

        if (this.pointer.mode === "creator-direct-move") {
          let position;
          if (this.pointer.original.rig?.kind === "reference") {
            // Pictures slide in the plane of the screen, exactly under the pointer.
            const forward = normalize(sub(this.camera.target, this.eye)), right = normalize(cross(forward, Math.abs(forward[1]) > .999 ? [0, 0, -1] : [0, 1, 0])), up = cross(right, forward);
            const perPixel = 2 * this.camera.distance * Math.tan((this.camera.fov || Math.PI / 4) / 2) / Math.max(1, canvas.clientHeight);
            position = this.pointer.original.position.map((value, axis) => value + right[axis] * totalX * perPixel - up[axis] * totalY * perPixel);
          } else if (this.pointer.verticalOnly) {
            const worldPerPixel = this.camera.distance / Math.max(420, Number(canvas.clientHeight) || 620);
            position = this.pointer.original.position.slice();
            position[1] = this.snapValue(Number(position[1]) - totalY * worldPerPixel, this.snapSize);
          } else {
            const planePoint = this.pointer.startPlanePoint
              ? this.intersectHorizontalPlane(event.clientX, event.clientY, this.pointer.planeY)
              : null;
            if (planePoint && this.pointer.startPlanePoint) {
              const delta = sub(planePoint, this.pointer.startPlanePoint);
              position = this.pointer.original.position.slice();
              position[0] = this.snapValue(Number(position[0]) + Number(delta[0] || 0), this.snapSize);
              position[2] = this.snapValue(Number(position[2]) + Number(delta[2] || 0), this.snapSize);
            } else {
              // Front/side views can be parallel to the work plane. Fall back to
              // a camera-facing drag plane while keeping the object's height fixed.
              const forward = normalize(sub(this.camera.target, this.eye));
              const right = normalize(cross(forward, [0,1,0]));
              const horizontalForward = normalize([forward[0], 0, forward[2]]);
              const viewportHeight = Math.max(420, Number(canvas.clientHeight) || 620);
              const worldPerPixel = this.camera.distance / viewportHeight;
              const delta = add(scale(right, totalX * worldPerPixel), scale(horizontalForward, -totalY * worldPerPixel));
              position = this.pointer.original.position.slice();
              position[0] = this.snapValue(Number(position[0]) + Number(delta[0] || 0), this.snapSize);
              position[2] = this.snapValue(Number(position[2]) + Number(delta[2] || 0), this.snapSize);
            }
          }
          this.onParameterChange("creator_object", { position }, {
            source:"creator-direct-drag",
            creatorAction:"move",
            objectId:this.pointer.objectId,
            axis:"work-plane",
            gestureId:this.pointer.gestureId
          });
          this.pointer.lastX = event.clientX;
          this.pointer.lastY = event.clientY;
          event.preventDefault();
          this.requestRender();
          return;
        }

        if (this.pointer.mode === "orbit") {
          this.camera.flat = false;
          this.camera.yaw -= dx * 0.008;
          this.camera.pitch = clamp(this.camera.pitch - dy * 0.008, -1.35, 1.35);
        } else {
          const forward = normalize(sub(this.camera.target,this.eye));
          const right = normalize(cross(forward,[0,1,0]));
          const up = normalize(cross(right,forward));
          const factor = this.camera.distance * 0.0018;
          this.camera.target = add(this.camera.target,add(scale(right,-dx*factor),scale(up,dy*factor)));
        }
        this.pointer.lastX=event.clientX;
        this.pointer.lastY=event.clientY;
        this.requestRender();
      });
      const finish = event => {
        if (!this.pointer || this.pointer.id !== event.pointerId) return;
        const pointer = this.pointer;
        this.pointer = null;
        if (pointer.mode === "creator-direct-move") {
          this.updateCanvasCursor(false);
          this.onInteraction({
            type:"creator-direct-move-end",
            objectId:pointer.objectId,
            gestureId:pointer.gestureId,
            moved:pointer.moved
          });
          return;
        }
        const wasMoved = pointer.moved;
        if (!wasMoved && event.button === 0) {
          const rect=canvas.getBoundingClientRect();
          const hit=this.pick(event.clientX-rect.left,event.clientY-rect.top);
          if (this.toolMode === "measure") this.captureMeasure(hit);
          else if (this.toolMode === "face-sketch") {
            const face=this.pickFace(event.clientX-rect.left,event.clientY-rect.top);
            if(face?.supported){
              this.select("creator."+face.objectId,{toggle:false});
              this.setSelectedFace(face,{transient:false});
              this.onInteraction({type:"face-selected",face:JSON.parse(JSON.stringify(face))});
            } else if(face){
              this.onInteraction({type:"face-sketch-rejected",face:JSON.parse(JSON.stringify(face)),reason:face.reason||"That surface is not a supported planar sketch face."});
            } else this.onInteraction({type:"face-sketch-missed"});
          } else if (this.toolMode === "geometry-component") {
            const face=this.pickFace(event.clientX-rect.left,event.clientY-rect.top);
            if(face){
              this.select("creator."+face.objectId,{toggle:false});
              this.onInteraction({type:"geometry-component-selected",face:JSON.parse(JSON.stringify(face)),shift:Boolean(event.shiftKey)});
            } else this.onInteraction({type:"geometry-component-missed"});
          } else this.select(hit ? hit.semanticId : null, { toggle:Boolean(event.shiftKey) });
        }
      };
      canvas.addEventListener("pointerup",finish);
      canvas.addEventListener("pointercancel",finish);
      canvas.addEventListener("wheel", event => {
        event.preventDefault();
        const factor = Math.exp(clamp(event.deltaY * 0.0011, -50, 50));
        const next = this.camera.distance * factor;
        const numericalFloor = Math.max(Number.MIN_VALUE, positiveFinite(this.modelRadius, 1) * 1e-9);
        this.camera.distance = Number.isFinite(next) ? Math.max(numericalFloor, next) : Number.MAX_VALUE / 1024;
        this.requestRender();
      },{passive:false});
      canvas.addEventListener("dblclick",()=>this.fit());
    }

    select(semanticId, options = {}) {
      const object = this.objects.find(item=>item.semanticId===semanticId) || null;
      if (object?.creatorObject) {
        const id = object.creatorObject.id;
        if (options.toggle) {
          if (this.selectedCreatorIds.has(id)) this.selectedCreatorIds.delete(id); else this.selectedCreatorIds.add(id);
        } else if (object.creatorObject.group_id && object.creatorObject.feature?.manipulable_component !== true && object.creatorObject.feature?.type !== "intelligent_image_component") {
          this.selectedCreatorIds = new Set(
            this.creatorScene.filter(item => item.group_id === object.creatorObject.group_id).map(item => item.id)
          );
        } else {
          this.selectedCreatorIds = new Set([id]);
        }
        const first = this.creatorScene.find(item => item.id === id) || this.selectedCreatorObjects()[0] || object.creatorObject;
        this.selectedSemanticId = "creator." + first.id;
        this.onSelect(this.creatorSelectionPayload(first));
      } else {
        this.selectedCreatorIds.clear();
        this.selectedSemanticId = semanticId;
        this.onSelect(object ? { semanticId, label:object.label, editors:object.editors || PART_EDITORS[semanticId] || [], imageInterpretation:this.sceneMode === "image-interpretation", imageComponent:String(semanticId||"").startsWith("image.component."), metadata:object.metadata||{} } : null);
      }
      this.requestRender();
    }

    captureMeasure(hit) {
      if (!hit) return;
      const point = hit.position ? hit.position.slice() : (hit.anchor ? hit.anchor.slice() : [0,0,0]);
      this.measurePoints.push({ point, label:hit.label || hit.objectId || "Point" });
      if (this.measurePoints.length > 2) this.measurePoints = [this.measurePoints[this.measurePoints.length-1]];
      if (this.measurePoints.length === 2) {
        const a=this.measurePoints[0],b=this.measurePoints[1],delta=sub(b.point,a.point);
        this.measurement={
          a,b, delta,
          distance:length(delta)
        };
        this.onInteraction({ type:"measurement", measurement:JSON.parse(JSON.stringify(this.measurement)) });
      } else this.onInteraction({ type:"measurement-start", point:JSON.parse(JSON.stringify(this.measurePoints[0])) });
      this.requestRender();
    }

    setSelected(semanticId) {
      this.selectedSemanticId = semanticId;
      if (!String(semanticId||"").startsWith("creator.")) this.selectedCreatorIds.clear();
      this.requestRender();
    }

    setGrid(value) { this.showGrid=Boolean(value); this.requestRender(); }
    setConstraints(value) { this.showConstraints=Boolean(value); this.requestRender(); }
    setXray(value) { this.xray=Boolean(value); this.requestRender(); }
    // Viewport lighting: "default" headlight, "studio" three-point, "scene"
    // (the project's light rigs), or "flat" (unlit).
    setLightingMode(mode) { this.lightingMode=["default","studio","scene","flat"].includes(mode)?mode:"default"; this.requestRender(); return this.lightingMode; }
    setFaceNormals(value) { this.showFaceNormals=Boolean(value); this.requestRender(); return this.showFaceNormals; }
    sceneLightUniforms() {
      const pos=new Float32Array(16),color=new Float32Array(12),spot=new Float32Array(16).fill(0);let count=0;
      for(const item of this.creatorScene||[]){
        if(count>=4||item.primitive!=="rig"||item.visible===false||item.rig?.kind!=="light")continue;
        const rig=item.rig,type=rig.type||"point",intensity=Math.max(0,Number(rig.intensity)||1),c=(rig.color||[1,1,1]).slice(0,3);
        const dir=normalize(sub(rig.target||[0,0,0],item.position));
        if(type==="directional"){pos.set([dir[0],dir[1],dir[2],0],count*4);}else pos.set([item.position[0],item.position[1],item.position[2],1],count*4);
        color.set(c.map(v=>v*intensity),count*3);
        spot.set(type==="spot"?[dir[0],dir[1],dir[2],Math.cos((Number(rig.cone)||40)*Math.PI/360)]:[0,0,0,-2],count*4);
        count+=1;
      }
      return {count,pos,color,spot};
    }
    // World-space triangles, lights and camera for the path tracer (render-kernel.js).
    // Ghost (subtract) bodies, rig markers and hidden objects are left out.
    renderSnapshot(options = {}) {
      const objects = [];
      const only = options.objectIds ? new Set(options.objectIds.map(String)) : null;
      for (const o of this.objects || []) {
        if (o.rigObject || !o.mesh || o.alpha === 0) continue;
        const creator = o.creatorObject;
        if (creator && (creator.operation === "subtract" || creator.visible === false)) continue;
        if (only && !only.has(String(creator ? creator.id : o.objectId))) continue;
        const data = o.cpuMesh || o.mesh.source;
        if (!data || !data.positions || !data.indices) continue;
        const m = o.model;
        // Normals use the inverse transpose of the upper 3x3 (column-major), so scaled parts shade correctly.
        const a = [m[0], m[1], m[2]], b = [m[4], m[5], m[6]], c = [m[8], m[9], m[10]];
        const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]);
        const inv = Math.abs(det) > 1e-12 ? 1 / det : 0;
        const nm = [ // rows of (M^-1)^T
          [(b[1] * c[2] - b[2] * c[1]) * inv, (c[1] * a[2] - c[2] * a[1]) * inv, (a[1] * b[2] - a[2] * b[1]) * inv],
          [(b[2] * c[0] - b[0] * c[2]) * inv, (c[2] * a[0] - c[0] * a[2]) * inv, (a[2] * b[0] - a[0] * b[2]) * inv],
          [(b[0] * c[1] - b[1] * c[0]) * inv, (c[0] * a[1] - c[1] * a[0]) * inv, (a[0] * b[1] - a[1] * b[0]) * inv]
        ];
        const p = data.positions, n = data.normals || [];
        const positions = new Array(p.length), normals = new Array(p.length);
        for (let i = 0; i < p.length; i += 3) {
          const x = p[i], y = p[i + 1], z = p[i + 2];
          positions[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
          positions[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
          positions[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
          const nx = n[i] || 0, ny = n[i + 1] || 0, nz = n[i + 2] || 0;
          normals[i] = nm[0][0] * nx + nm[0][1] * ny + nm[0][2] * nz;
          normals[i + 1] = nm[1][0] * nx + nm[1][1] * ny + nm[1][2] * nz;
          normals[i + 2] = nm[2][0] * nx + nm[2][1] * ny + nm[2][2] * nz;
        }
        // Object-space position in millimetres (the model's scale, without its rotation or
        // position), so textures stay put on the object when it moves or turns.
        const sx = Math.hypot(a[0], a[1], a[2]), sy = Math.hypot(b[0], b[1], b[2]), sz = Math.hypot(c[0], c[1], c[2]);
        const localPositions = new Array(p.length);
        for (let i = 0; i < p.length; i += 3) { localPositions[i] = p[i] * sx; localPositions[i + 1] = p[i + 1] * sy; localPositions[i + 2] = p[i + 2] * sz; }
        const uvs = data.uvs || (creator && creator.mesh && Array.isArray(creator.mesh.uvs) && creator.mesh.uvs.length === (p.length / 3) * 2 ? creator.mesh.uvs : null);
        const material = Object.assign({}, o.material || {});
        objects.push({ id: creator ? creator.id : (o.objectId || o.label), name: o.label || (creator && creator.name) || "", positions, normals, indices: Array.from(data.indices), localPositions, uvs: uvs ? Array.from(uvs) : null, material: Object.assign(material, { color: (o.color || [0.8, 0.8, 0.8, 1]).slice(0, 4) }) });
      }
      const lights = (this.creatorScene || []).filter(item => item.primitive === "rig" && item.visible !== false && item.rig?.kind === "light").map(item => ({
        id: item.id, type: item.rig.type || "point", position: item.position.slice(), target: (item.rig.target || [0, 0, 0]).slice(),
        color: (item.rig.color || [1, 1, 1]).slice(0, 3), intensity: Number(item.rig.intensity ?? 1), cone: Number(item.rig.cone) || 40,
        radius: item.rig.radius == null ? undefined : Number(item.rig.radius)
      }));
      const cp = Math.cos(this.camera.pitch), sp = Math.sin(this.camera.pitch), sy = Math.sin(this.camera.yaw), cy = Math.cos(this.camera.yaw);
      const eye = add(this.camera.target, [this.camera.distance * cp * sy, this.camera.distance * sp, this.camera.distance * cp * cy]);
      const cameras = (this.creatorScene || []).filter(item => item.primitive === "rig" && item.rig?.kind === "camera").map(item => ({
        id: item.id, name: item.name, eye: item.position.slice(), target: (item.rig.target || [0, 0, 0]).slice(), up: [0, 1, 0],
        fov: Math.max(5, Math.min(150, Number(item.rig.fov) || 45)) * Math.PI / 180,
        fStop: Number(item.rig.fStop) || 0, focusDistance: Number(item.rig.focusDistance) || 0
      }));
      return { objects, lights, cameras, camera: { id: "view", name: "Current view", eye, target: this.camera.target.slice(), up: [0, 1, 0], fov: Number(this.camera.fov) || Math.PI / 4 } };
    }

    // Look through a camera rig: orbit target, distance, angles, and field of view.
    lookThrough(item) {
      if(!item||item.primitive!=="rig"||item.rig?.kind!=="camera")return false;
      const target=(item.rig.target||[0,0,0]).map(Number),v=sub(item.position,target),d=Math.max(1e-3,Math.hypot(v[0],v[1],v[2]));
      this.camera.flat=false;this.camera.target=target.slice();this.camera.distance=d;this.camera.pitch=Math.asin(Math.max(-1,Math.min(1,v[1]/d)));this.camera.yaw=Math.atan2(v[0],v[2]);
      this.camera.fov=Math.max(5,Math.min(150,Number(item.rig.fov)||45))*Math.PI/180;
      this.requestRender();return true;
    }
    cachedLines(key,build){let mesh=this.lineCache.get(key);if(!mesh){mesh=createLineMesh(this.gl,build());this.lineCache.set(key,mesh);if(this.lineCache.size>400){const first=this.lineCache.keys().next().value;const old=this.lineCache.get(first);try{this.gl.deleteBuffer(old.position);}catch(_){}this.lineCache.delete(first);}}return mesh;}
    drawRigGizmos() {
      if(this.showRigs===false)return;
      for(const item of this.creatorScene||[]){
        if(item.primitive!=="rig"||item.visible===false||item.rig?.kind==="reference")continue;
        const rig=item.rig||{},target=rig.target||[0,0,0],selected=this.selectedCreatorIds.has(item.id);
        if(["joint","ik","control","cluster"].includes(rig.kind)){this.drawRigControlGizmo(item,selected);continue;}
        const key=JSON.stringify([item.position,target,rig.kind,rig.type,rig.fov,rig.cone]);
        const mesh=this.cachedLines(key,()=>{
          const p=item.position,d=normalize(sub(target,p)),up=Math.abs(d[1])>0.95?[1,0,0]:[0,1,0],r=normalize(cross(d,up)),u=normalize(cross(r,d)),out=[];
          const seg=(a,b)=>out.push(a[0],a[1],a[2],b[0],b[1],b[2]),at=(t,x,y)=>[p[0]+d[0]*t+r[0]*x+u[0]*y,p[1]+d[1]*t+r[1]*x+u[1]*y,p[2]+d[2]*t+r[2]*x+u[2]*y];
          if(rig.kind==="camera"){const L=24,h=Math.tan((Number(rig.fov)||45)*Math.PI/360)*L,w=h*1.5,c=[at(L,-w,-h),at(L,w,-h),at(L,w,h),at(L,-w,h)];for(let i=0;i<4;i++){seg(p,c[i]);seg(c[i],c[(i+1)%4]);}seg(at(L,-w*0.4,h*1.15),at(L,0,h*1.5));seg(at(L,0,h*1.5),at(L,w*0.4,h*1.15));}
          else if(rig.type==="directional"){for(const [x,y] of [[0,0],[4,0],[-4,0],[0,4],[0,-4]])seg(at(0,x,y),at(18,x,y));}
          else if(rig.type==="spot"){const L=22,R=Math.tan((Number(rig.cone)||40)*Math.PI/360)*L;for(let i=0;i<8;i++){const a=i/8*Math.PI*2,b=(i+1)/8*Math.PI*2;seg(p,at(L,Math.cos(a)*R,Math.sin(a)*R));seg(at(L,Math.cos(a)*R,Math.sin(a)*R),at(L,Math.cos(b)*R,Math.sin(b)*R));}}
          else{for(const v of [[1,0,0],[0,1,0],[0,0,1],[.7,.7,0],[.7,-.7,0],[0,.7,.7],[0,.7,-.7],[.7,0,.7],[-.7,0,.7]]){seg([p[0]-v[0]*8,p[1]-v[1]*8,p[2]-v[2]*8],[p[0]+v[0]*8,p[1]+v[1]*8,p[2]+v[2]*8]);}}
          return out;
        });
        this.drawLineMesh(mesh,mat4Identity(),selected?[0.98,0.78,0.35,1]:rig.kind==="camera"?[0.38,0.86,0.75,0.9]:[1,0.85,0.4,0.9],1);
      }
    }
    // Joints (bones to parents), IK handles (goal + chain line), control
    // curves (oriented circles/squares), and cluster handles.
    drawRigControlGizmo(item,selected) {
      const rig=item.rig,p=item.position,R=rig._worldR||null,out=[];
      const seg=(a,b)=>out.push(a[0],a[1],a[2],b[0],b[1],b[2]);
      const rot=v=>{if(!R){const r=item.rotation||[0,0,0];const m=compose([0,0,0],r.map(x=>x*Math.PI/180),[1,1,1]);return [m[0]*v[0]+m[4]*v[1]+m[8]*v[2],m[1]*v[0]+m[5]*v[1]+m[9]*v[2],m[2]*v[0]+m[6]*v[1]+m[10]*v[2]];}return [R[0]*v[0]+R[1]*v[1]+R[2]*v[2],R[3]*v[0]+R[4]*v[1]+R[5]*v[2],R[6]*v[0]+R[7]*v[1]+R[8]*v[2]];};
      let color=selected?[0.98,0.78,0.35,1]:[0.95,0.72,0.3,0.95];
      if(rig.kind==="joint"){
        const r=Math.max(1.2,(this.modelRadius||40)*0.012);
        for(const [a,b] of [[[r,0,0],[0,r,0]],[[0,r,0],[-r,0,0]],[[-r,0,0],[0,-r,0]],[[0,-r,0],[r,0,0]],[[r,0,0],[0,0,r]],[[0,0,r],[-r,0,0]],[[-r,0,0],[0,0,-r]],[[0,0,-r],[r,0,0]],[[0,r,0],[0,0,r]],[[0,0,r],[0,-r,0]],[[0,-r,0],[0,0,-r]],[[0,0,-r],[0,r,0]]])seg([p[0]+a[0],p[1]+a[1],p[2]+a[2]],[p[0]+b[0],p[1]+b[1],p[2]+b[2]]);
        const q=rig._parentP;if(q){const d=sub(p,q),L=Math.hypot(...d);if(L>1e-6){const n=normalize(d),u=normalize(Math.abs(n[1])<0.9?cross(n,[0,1,0]):cross(n,[1,0,0])),v=cross(n,u),w=Math.min(L*0.12,r*1.4),m=[q[0]+n[0]*L*0.2,q[1]+n[1]*L*0.2,q[2]+n[2]*L*0.2];const ring=[add(m,scale(u,w)),add(m,scale(v,w)),add(m,scale(u,-w)),add(m,scale(v,-w))];for(let i=0;i<4;i++){seg(q,ring[i]);seg(ring[i],p);seg(ring[i],ring[(i+1)%4]);}}}
        if(!selected)color=[0.9,0.6,0.95,0.95];
      } else if(rig.kind==="ik"){
        const r=Math.max(2,(this.modelRadius||40)*0.02);seg([p[0]-r,p[1],p[2]],[p[0]+r,p[1],p[2]]);seg([p[0],p[1]-r,p[2]],[p[0],p[1]+r,p[2]]);seg([p[0],p[1],p[2]-r],[p[0],p[1],p[2]+r]);
        const start=(this.creatorScene||[]).find(o=>o.id===rig.start);if(start)seg(start.position,p);
        if(rig.pole){seg(p,rig.pole);const q=rig.pole;seg([q[0]-r/2,q[1],q[2]],[q[0]+r/2,q[1],q[2]]);seg([q[0],q[1]-r/2,q[2]],[q[0],q[1]+r/2,q[2]]);}
        if(!selected)color=[0.95,0.45,0.45,0.95];
      } else if(rig.kind==="control"){
        const radius=Number(rig.radius)||12,shape=rig.shape||"circle",pts=[];
        if(shape==="square")for(const [x,z] of [[1,1],[1,-1],[-1,-1],[-1,1]])pts.push(rot([x*radius,0,z*radius]));
        else if(shape==="arrow")for(const [x,z] of [[0,1.2],[0.7,0.3],[0.3,0.3],[0.3,-1],[-0.3,-1],[-0.3,0.3],[-0.7,0.3]])pts.push(rot([x*radius,0,z*radius]));
        else for(let i=0;i<32;i++){const a=i/32*Math.PI*2;pts.push(rot([Math.cos(a)*radius,0,Math.sin(a)*radius]));}
        for(let i=0;i<pts.length;i++)seg(add(p,pts[i]),add(p,pts[(i+1)%pts.length]));
        if(!selected)color=[0.35,0.75,1,0.95];
      } else {
        const r=Math.max(2,(this.modelRadius||40)*0.018);for(const [a,b] of [[[-r,-r,-r],[r,-r,-r]],[[r,-r,-r],[r,r,-r]],[[r,r,-r],[-r,r,-r]],[[-r,r,-r],[-r,-r,-r]],[[-r,-r,r],[r,-r,r]],[[r,-r,r],[r,r,r]],[[r,r,r],[-r,r,r]],[[-r,r,r],[-r,-r,r]],[[-r,-r,-r],[-r,-r,r]],[[r,-r,-r],[r,-r,r]],[[r,r,-r],[r,r,r]],[[-r,r,-r],[-r,r,r]]])seg(add(p,rot(a)),add(p,rot(b)));
        if(!selected)color=[0.6,0.95,0.55,0.95];
      }
      const mesh=this.cachedLines("rigc:"+JSON.stringify([item.id,p,rig._parentP,R,item.rotation,rig.radius,rig.shape,rig.pole,this.modelRadius|0]),()=>out);
      this.drawLineMesh(mesh,mat4Identity(),color,1);
    }
    drawFaceNormals() {
      const targets=this.objects.filter(o=>o.creatorObject&&!o.rigObject&&o.mesh?.source&&(this.selectedCreatorIds.size?this.selectedCreatorIds.has(o.creatorObject.id):true));
      for(const object of targets){
        const key="normals:"+object.creatorObject.id+":"+JSON.stringify(object.model.map(v=>+v.toFixed(4)))+":"+object.mesh.count;
        const mesh=this.cachedLines(key,()=>{
          const src=object.mesh.source,m=object.model,out=[],idx=src.indices,P=src.positions,len=Math.max(1.5,Math.min(6,(this.modelRadius||20)*0.04));
          const tp=(x,y,z)=>[m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]];
          for(let t=0;t<idx.length&&out.length<6*6000;t+=3){const a=tp(P[idx[t]*3],P[idx[t]*3+1],P[idx[t]*3+2]),b=tp(P[idx[t+1]*3],P[idx[t+1]*3+1],P[idx[t+1]*3+2]),c=tp(P[idx[t+2]*3],P[idx[t+2]*3+1],P[idx[t+2]*3+2]);const n=normalize(cross(sub(b,a),sub(c,a)));if(!Number.isFinite(n[0]))continue;const ctr=[(a[0]+b[0]+c[0])/3,(a[1]+b[1]+c[1])/3,(a[2]+b[2]+c[2])/3];out.push(...ctr,ctr[0]+n[0]*len,ctr[1]+n[1]*len,ctr[2]+n[2]*len);}
          return out;
        });
        this.drawLineMesh(mesh,mat4Identity(),[0.95,0.42,0.85,0.9],1);
      }
    }

    // Maya-style display modes: "shaded", "wireframe", or "shaded-wireframe".
    setDisplayMode(mode) {
      this.displayMode=["shaded","wireframe","shaded-wireframe"].includes(mode)?mode:"shaded";
      this.wrapper?.setAttribute?.("data-display-mode",this.displayMode);
      this.requestRender();
      return this.displayMode;
    }
    edgeMeshFor(mesh) {
      if(!mesh?.source)return null;
      let edges=this.edgeMeshes.get(mesh);
      if(!edges){edges=createLineMesh(this.gl,featureEdgePositions(mesh.source));this.edgeMeshes.set(mesh,edges);}
      return edges.count?edges:null;
    }
    drawObjectEdges(object,shaded) {
      const edges=this.edgeMeshFor(object.mesh);if(!edges)return;
      const selected=(object.semanticId===this.selectedSemanticId)||(object.creatorObject&&this.selectedCreatorIds.has(object.creatorObject.id));
      const base=object.color||[0.6,0.8,0.8];
      const color=selected?[0.98,0.78,0.35,1]:shaded?[0.02,0.06,0.07,0.78]:[Math.min(1,base[0]*0.6+0.4),Math.min(1,base[1]*0.6+0.4),Math.min(1,base[2]*0.6+0.4),0.95];
      this.drawLineMesh(edges,object.model,color,1);
    }

    setView(name) {
      this.camera.fov = Math.PI / 4;
      const target = this.modelCenter || [15,20,0];
      this.camera.target = target.slice();
      // Straight-on views are flat, with no perspective, so parts and reference pictures line up.
      const straight = { front: [0, 0], back: [Math.PI, 0], right: [Math.PI / 2, 0], left: [-Math.PI / 2, 0], top: [0, 1.5705], bottom: [0, -1.5705] }[name];
      this.camera.flat = Boolean(straight);
      if (straight) { this.camera.yaw = straight[0]; this.camera.pitch = straight[1]; }
      else { this.camera.yaw=0.82; this.camera.pitch=0.48; }
      this.camera.distance=this.fitDistance || 155;
      this.requestRender();
    }

    fit() {
      this.camera.fov = Math.PI / 4;
      this.camera.target=(this.modelCenter||[15,20,0]).slice();
      this.camera.distance=this.fitDistance || 155;
      this.requestRender();
    }

    resize() {
      const dpr=Math.min(2,global.devicePixelRatio||1);
      const rect=this.canvas.getBoundingClientRect();
      const width=Math.max(1,Math.floor(rect.width*dpr)),height=Math.max(1,Math.floor(rect.height*dpr));
      if(this.canvas.width!==width||this.canvas.height!==height){this.canvas.width=width;this.canvas.height=height;}
      this.gl.viewport(0,0,width,height);
      return {width,height,cssWidth:rect.width,cssHeight:rect.height};
    }

    requestRender() {
      if(this.frameRequested||this.destroyed)return;
      this.frameRequested=true;
      requestAnimationFrame(()=>{this.frameRequested=false;this.render();});
    }

    cameraMatrices(size) {
      const cp=Math.cos(this.camera.pitch),sp=Math.sin(this.camera.pitch),sy=Math.sin(this.camera.yaw),cy=Math.cos(this.camera.yaw);
      this.eye=add(this.camera.target,[this.camera.distance*cp*sy,this.camera.distance*sp,this.camera.distance*cp*cy]);
      const view=mat4LookAt(this.eye,this.camera.target,[0,1,0]);
      const radius=Math.max(EPS,positiveFinite(this.modelRadius,1)),distance=Math.max(radius*1e-9,positiveFinite(this.camera.distance,radius));
      const {near,far}=clipPlanes(distance,radius);
      const projection=this.camera.flat?mat4Flat(distance*Math.tan((Number(this.camera.fov)||Math.PI/4)/2),Math.max(.05,size.width/size.height),distance+radius*12):mat4Perspective(Number(this.camera.fov)||Math.PI/4,Math.max(.05,size.width/size.height),near,far);
      this.viewProj=mat4Multiply(projection,view);
    }

    render() {
      if(this.destroyed)return;
      const gl=this.gl,size=this.resize();
      this.cameraMatrices(size);
      gl.clearColor(0.118,0.128,0.145,1);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      if(this.showGrid)this.drawGrid();
      this.drawPictures(false);
      const shown=this.objects.filter(o=>!o.reference);
      const opaque=shown.filter(o=>o.alpha>=0.99);
      const translucent=shown.filter(o=>o.alpha<0.99);
      const mode=this.displayMode||"shaded";
      if(mode==="wireframe"){
        // Pure wireframe shows hidden edges too, like Maya's default wireframe.
        gl.disable(gl.DEPTH_TEST);
        shown.forEach(o=>this.drawObjectEdges(o,false));
        gl.enable(gl.DEPTH_TEST);
      } else {
        // Push filled triangles back slightly so overlaid edges never z-fight.
        if(mode==="shaded-wireframe"){gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1,1);}
        opaque.forEach(o=>this.drawObject(o));
        translucent.forEach(o=>this.drawObject(o));
        if(mode==="shaded-wireframe"){gl.disable(gl.POLYGON_OFFSET_FILL);shown.forEach(o=>this.drawObjectEdges(o,true));}
      }
      this.drawPictures(true);
      this.drawRigGizmos();
      if(this.showFaceNormals)this.drawFaceNormals();
      if(this.showConstraints && this.clearance)this.drawClearance();
      this.drawAxes();
      this.updateGizmo();
    }

    drawObject(object) {
      const gl=this.gl,loc=this.solidLoc;
      gl.useProgram(this.solidProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER,object.mesh.position);
      gl.enableVertexAttribArray(loc.position);
      gl.vertexAttribPointer(loc.position,3,gl.FLOAT,false,0,0);
      gl.bindBuffer(gl.ARRAY_BUFFER,object.mesh.normal);
      gl.enableVertexAttribArray(loc.normal);
      gl.vertexAttribPointer(loc.normal,3,gl.FLOAT,false,0,0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,object.mesh.index);
      gl.uniformMatrix4fv(loc.model,false,new Float32Array(object.model));
      gl.uniformMatrix4fv(loc.viewProj,false,new Float32Array(this.viewProj));
      const alpha=object.alpha==null?1:object.alpha;
      gl.uniform4fv(loc.color,new Float32Array([object.color[0],object.color[1],object.color[2],alpha]));
      const isCreatorSelected = object.creatorObject && this.selectedCreatorIds.has(object.creatorObject.id);
      gl.uniform1f(loc.selected,(object.semanticId===this.selectedSemanticId || isCreatorSelected)?1:0);
      gl.uniform1f(loc.xray,this.xray?1:0);
      const material=object.material||{};
      gl.uniform1f(loc.metalness,Math.max(0,Math.min(1,Number(material.metalness)||0)));
      gl.uniform1f(loc.roughness,Math.max(0.03,Math.min(1,Number(material.roughness)||0.45)));
      gl.uniform1f(loc.emission,Math.max(0,Math.min(2,Number(material.emission)||0)));
      gl.uniform3fv(loc.eye,new Float32Array(this.eye));
      const lights=this.sceneLightUniforms();
      gl.uniform1f(loc.lightMode,{default:0,studio:1,scene:2,flat:3}[this.lightingMode]||0);
      gl.uniform1f(loc.lightCount,lights.count);
      gl.uniform4fv(loc.lightPos,lights.pos);gl.uniform3fv(loc.lightColor,lights.color);gl.uniform4fv(loc.lightSpot,lights.spot);
      if(this.xray)gl.disable(gl.CULL_FACE);else gl.enable(gl.CULL_FACE);
      gl.drawElements(gl.TRIANGLES,object.mesh.count,object.mesh.indexType||gl.UNSIGNED_SHORT,0);
    }

    drawLineMesh(mesh,model,color,width=1) {
      const gl=this.gl,loc=this.lineLoc;
      gl.useProgram(this.lineProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER,mesh.position);
      gl.enableVertexAttribArray(loc.position);
      gl.vertexAttribPointer(loc.position,3,gl.FLOAT,false,0,0);
      gl.uniformMatrix4fv(loc.viewProj,false,new Float32Array(this.viewProj));
      gl.uniformMatrix4fv(loc.model,false,new Float32Array(model));
      gl.uniform4fv(loc.color,new Float32Array(color));
      gl.lineWidth(width);
      gl.drawArrays(gl.LINES,0,mesh.count);
    }

    // Reference pictures: shown only from the side they face, so they never block the other views.
    pictureTexture(hash) {
      const known = this.pictures.get(hash); if (known) return known.texture;
      const entry = { texture: null }; this.pictures.set(hash, entry);
      const image = new Image();
      image.onload = () => {
        const gl = this.gl, fit = n => Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 4096, 2 ** Math.round(Math.log2(Math.max(2, n)) + .2)), canvas = document.createElement("canvas");
        canvas.width = fit(image.naturalWidth); canvas.height = fit(image.naturalHeight); canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas); gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        entry.texture = texture; this.requestRender();
      };
      image.onerror = () => { entry.failed = true; };
      image.src = `/api/sentra/continuum/artifacts/${hash}`;
      return null;
    }
    facesCamera(object) {
      const m = object.model, normal = [m[8], m[9], m[10]], toEye = this.camera.flat ? sub(this.eye, this.camera.target) : sub(this.eye, object.position);
      return normal[0] * toEye[0] + normal[1] * toEye[1] + normal[2] * toEye[2] > 1e-4 * Math.hypot(...normal) * Math.hypot(...toEye); // edge-on is not facing
    }
    drawPictures(over) {
      const gl = this.gl, loc = this.pictureLoc;
      for (const object of this.objects) {
        const picture = object.reference; if (!picture || Boolean(picture.over) !== over || !this.facesCamera(object)) continue;
        const texture = /^[a-f0-9]{64}$/.test(picture.image || "") ? this.pictureTexture(picture.image) : null; if (!texture) continue;
        gl.useProgram(this.pictureProgram); gl.bindBuffer(gl.ARRAY_BUFFER, this.pictureCorners); gl.enableVertexAttribArray(loc.corner); gl.vertexAttribPointer(loc.corner, 2, gl.FLOAT, false, 0, 0);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture); gl.uniform1i(loc.Picture, 0);
        gl.uniformMatrix4fv(loc.ViewProj, false, new Float32Array(this.viewProj)); gl.uniformMatrix4fv(loc.Model, false, new Float32Array(object.model));
        gl.uniform1f(loc.Flip, picture.flip ? 1 : 0); gl.uniform1f(loc.Alpha, clamp(Number(picture.opacity ?? .7), .05, 1)); gl.uniform1f(loc.HideWhite, picture.hideWhite ? 1 : 0);
        gl.disable(gl.CULL_FACE); gl.depthMask(false); if (over) gl.disable(gl.DEPTH_TEST);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
        if (this.selectedCreatorIds.has(object.creatorObject.id)) { const [w, h] = [.5, .5], p = (x, y) => transformPoint(object.model, [x, y, 0]), c = [p(-w, -h), p(w, -h), p(w, h), p(-w, h)]; this.drawLineMesh(this.cachedLines("picture" + JSON.stringify(c), () => c.flatMap((a, i) => [...a, ...c[(i + 1) % 4]])), mat4Identity(), [0.98, 0.78, 0.35, 1], 1); }
      }
    }

    drawGrid() {
      this.drawLineMesh(this.gridMesh,mat4Translation(this.gridCenter[0],-Math.max(EPS,this.gridStep*.005),this.gridCenter[2]),[0.62,0.67,0.77,0.42],1);
      // Seen straight from the side the ground is only a line, so the grid stands up behind the work too.
      if (this.camera.flat && Math.abs(this.camera.pitch) < .01) {
        const side = Math.abs(Math.sin(this.camera.yaw)) > .5, c = this.gridCenter;
        this.gl.depthMask(false);
        this.drawLineMesh(this.gridMesh, side ? compose([0, 0, c[2]], [0, 0, Math.PI / 2], [1, 1, 1]) : compose([c[0], 0, 0], [Math.PI / 2, 0, 0], [1, 1, 1]), [0.62,0.67,0.77,0.2], 1);
        this.gl.depthMask(true);
      }
    }

    drawAxes() {
      const gl=this.gl,loc=this.lineLoc;
      gl.useProgram(this.lineProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.axisMesh.position);
      gl.enableVertexAttribArray(loc.position);gl.vertexAttribPointer(loc.position,3,gl.FLOAT,false,0,0);
      gl.uniformMatrix4fv(loc.viewProj,false,new Float32Array(this.viewProj));
      gl.uniformMatrix4fv(loc.model,false,new Float32Array(mat4Identity()));
      const colors=[[0.95,0.32,0.35,0.82],[0.35,0.9,0.58,0.82],[0.36,0.58,1,0.82]];
      for(let k=0;k<3;k+=1){gl.uniform4fv(loc.color,new Float32Array(colors[k]));gl.drawArrays(gl.LINES,k*2,2);}
    }

    drawClearance() {
      if (!this.clearance) return;
      this.gl.disable(this.gl.DEPTH_TEST);
      this.drawLineMesh(this.clearanceMesh,this.clearance.model,[0.96,0.72,0.32,0.68],1);
      this.gl.enable(this.gl.DEPTH_TEST);
    }

    pickFace(x,y) {
      const rect=this.canvas.getBoundingClientRect();
      const ndcX=(x/rect.width)*2-1,ndcY=1-(y/rect.height)*2;
      const inv=mat4Invert(this.viewProj);if(!inv)return null;
      const near=transformPoint(inv,[ndcX,ndcY,-1]),far=transformPoint(inv,[ndcX,ndcY,1]);
      const worldDir=normalize(sub(far,near));
      let best=null,bestDistance=Infinity;
      for(const object of this.objects){
        if(!object.creatorObject || object.pickable===false || object.creatorObject.visible===false)continue;
        const data=object.cpuMesh;
        if(!data || !Array.isArray(data.positions) || !Array.isArray(data.indices))continue;
        const invModel=mat4Invert(object.model);if(!invModel)continue;
        const localOrigin=transformPoint(invModel,near),localDir=normalize(transformDirection(invModel,worldDir));
        for(let tri=0;tri<data.indices.length;tri+=3){
          const ids=[data.indices[tri],data.indices[tri+1],data.indices[tri+2]];
          const points=ids.map(index=>[data.positions[index*3],data.positions[index*3+1],data.positions[index*3+2]]);
          const hit=rayTriangle(localOrigin,localDir,points[0],points[1],points[2]);if(!hit)continue;
          const localHit=add(localOrigin,scale(localDir,hit.t));
          const worldHit=transformPoint(object.model,localHit);
          const distance=length(sub(worldHit,near));if(distance>=bestDistance)continue;
          const worldPoints=points.map(point=>transformPoint(object.model,point));
          let worldNormal=normalize(cross(sub(worldPoints[1],worldPoints[0]),sub(worldPoints[2],worldPoints[0])));
          if(dot(worldNormal,worldDir)>0)worldNormal=scale(worldNormal,-1);
          let uAxis=normalize(sub(worldPoints[1],worldPoints[0]));
          if(length(uAxis)<EPS)uAxis=[1,0,0];
          let vAxis=normalize(cross(worldNormal,uAxis));
          if(length(vAxis)<EPS)vAxis=[0,0,1];
          const primitive=String(object.creatorObject.primitive||"box");
          let supported=true,reason="";
          const localNormal=normalize(cross(sub(points[1],points[0]),sub(points[2],points[0])));
          const planeW=dot(localNormal,points[0]);
          const localPlaneOrigin=scale(localNormal,planeW);
          const worldPlaneOrigin=transformPoint(object.model,localPlaneOrigin);
          if(primitive==="sphere"){supported=false;reason="Sphere surfaces are curved. Choose a planar face or create a reference plane first.";}
          if(primitive==="tube"){supported=false;reason="Tube surfaces are curved in this release. Choose a planar solid face.";}
          if(primitive==="cylinder" && Math.abs(localNormal[1])<.96){supported=false;reason="The cylinder wall is curved. Sketch on one of its flat end caps instead.";}
          if(primitive==="cone" && Math.abs(localNormal[1])<.96){supported=false;reason="The cone wall is curved. Sketch on its flat base instead.";}
          bestDistance=distance;
          best={
            supported,reason,
            objectId:object.creatorObject.id,
            objectName:object.creatorObject.name,
            primitive,
            triangle_index:Math.floor(tri/3),
            triangle_vertex_indices:ids.slice(),
            local_hit_point:localHit.map(value=>Number(value.toFixed(6))),
            point:worldPlaneOrigin.map(value=>Number(value.toFixed(5))),
            hit_point:worldHit.map(value=>Number(value.toFixed(5))),
            normal:worldNormal.map(value=>Number(value.toFixed(6))),
            uAxis:uAxis.map(value=>Number(value.toFixed(6))),
            vAxis:vAxis.map(value=>Number(value.toFixed(6))),
            label:faceLabelFromNormal(worldNormal),
            evidence:"ray-triangle surface selection"
          };
        }
      }
      return best;
    }

    pick(x,y,among) {
      const rect=this.canvas.getBoundingClientRect();
      const ndcX=(x/rect.width)*2-1,ndcY=1-(y/rect.height)*2;
      const inv=mat4Invert(this.viewProj);if(!inv)return null;
      const near=transformPoint(inv,[ndcX,ndcY,-1]),far=transformPoint(inv,[ndcX,ndcY,1]);
      const dir=normalize(sub(far,near));
      let best=null,bestDistance=Infinity;
      for(const object of among||this.objects){
        if(object.pickable===false||(object.reference&&!this.facesCamera(object)))continue;
        const invModel=mat4Invert(object.model);if(!invModel)continue;
        const localOrigin=transformPoint(invModel,near),localDir=normalize(transformDirection(invModel,dir));
        const t=rayAabb(localOrigin,localDir,object.mesh.bounds.min,object.mesh.bounds.max);if(t==null)continue;
        const localHit=add(localOrigin,scale(localDir,t)),worldHit=transformPoint(object.model,localHit),distance=length(sub(worldHit,near));
        if(distance<bestDistance){bestDistance=distance;best=object;}
      }
      return best;
    }

    project(point) {
      const clipX=this.viewProj[0]*point[0]+this.viewProj[4]*point[1]+this.viewProj[8]*point[2]+this.viewProj[12];
      const clipY=this.viewProj[1]*point[0]+this.viewProj[5]*point[1]+this.viewProj[9]*point[2]+this.viewProj[13];
      const clipW=this.viewProj[3]*point[0]+this.viewProj[7]*point[1]+this.viewProj[11]*point[2]+this.viewProj[15];
      if(clipW<=0)return null;
      const rect=this.canvas.getBoundingClientRect();
      return {x:(clipX/clipW*.5+.5)*rect.width,y:(1-(clipY/clipW*.5+.5))*rect.height};
    }

    updateGizmo() {
      if(!this.gizmoLayer)return;
      // Preserve the active transform handle until pointer-up. Replacing the
      // target during a drag makes Chromium cancel the gesture after one frame.
      if(this.activeGizmoPointer)return;
      this.gizmoLayer.innerHTML="";
      if (this.measurement) this.drawMeasurementOverlay();
      if (this.selectedFace) this.drawFaceMarker();
      const selectedObjects=this.objects.filter(o=>o.semanticId===this.selectedSemanticId);
      if(!selectedObjects.length)return;
      const selected = selectedObjects[0];
      const anchor=selected.anchor||selected.position;
      const point=this.project(anchor);if(!point)return;
      const origin=document.createElement("div");origin.className="gizmo-origin";origin.style.left=point.x+"px";origin.style.top=point.y+"px";this.gizmoLayer.appendChild(origin);

      if (selected.creatorObject && ["move","rotate","scale"].includes(this.toolMode)) {
        const axes=[
          {axis:"x",label:this.toolMode.toUpperCase()+" X"},
          {axis:"y",label:this.toolMode.toUpperCase()+" Y"},
          {axis:"z",label:this.toolMode.toUpperCase()+" Z"}
        ];
        axes.forEach((editor,index)=>{
          const handle=document.createElement("button");
          handle.type="button";
          handle.className="gizmo-handle transform-gizmo gizmo-"+editor.axis+(index?" secondary":"");
          handle.title=editor.label;
          handle.innerHTML='<span class="gizmo-line"></span><span class="gizmo-knob"></span><span class="gizmo-label">'+editor.label+'</span>';
          handle.style.left=point.x+"px";handle.style.top=point.y+"px";
          this.bindCreatorGizmo(handle,selected.creatorObject.id,editor.axis,this.toolMode);
          this.gizmoLayer.appendChild(handle);
        });
        return;
      }

      const editors=PART_EDITORS[this.selectedSemanticId]||[];
      editors.forEach((editor,index)=>{
        const handle=document.createElement("button");
        handle.type="button";
        handle.className="gizmo-handle gizmo-"+editor.axis+(index?" secondary":"");
        handle.dataset.parameter=editor.parameter;
        handle.title="Drag to change "+editor.label;
        handle.innerHTML='<span class="gizmo-line"></span><span class="gizmo-knob"></span><span class="gizmo-label">'+editor.label+'</span>';
        handle.style.left=point.x+"px";handle.style.top=point.y+"px";
        this.bindGizmo(handle,editor);
        this.gizmoLayer.appendChild(handle);
      });
    }

    drawFaceMarker() {
      if(!this.selectedFace || !this.gizmoLayer)return;
      const point=this.project(this.selectedFace.point);if(!point)return;
      const marker=document.createElement("div");
      marker.className="face-sketch-marker";
      marker.style.left=point.x+"px";marker.style.top=point.y+"px";
      marker.innerHTML='<span></span><b>'+String(this.selectedFace.selection_kind==="geometry"?"COMPONENT ":"SKETCH ")+String(this.selectedFace.label||"FACE")+'</b>';
      this.gizmoLayer.appendChild(marker);
    }

    drawMeasurementOverlay() {
      const a=this.project(this.measurement.a.point),b=this.project(this.measurement.b.point);
      if(!a||!b)return;
      const dx=b.x-a.x,dy=b.y-a.y,distance=Math.sqrt(dx*dx+dy*dy);
      const line=document.createElement("div");line.className="measure-line";line.style.left=a.x+"px";line.style.top=a.y+"px";line.style.width=distance+"px";line.style.transform=`rotate(${Math.atan2(dy,dx)}rad)`;this.gizmoLayer.appendChild(line);
      const label=document.createElement("div");label.className="measure-label";label.style.left=((a.x+b.x)/2)+"px";label.style.top=((a.y+b.y)/2)+"px";label.textContent=this.measurement.distance.toFixed(2)+" mm center-to-center";this.gizmoLayer.appendChild(label);
    }

    beginGizmoPointer(pointerId, onMove, onEnd) {
      if (this.activeGizmoPointer?.cleanup) this.activeGizmoPointer.cleanup(null, true);
      let finished = false;
      const move = event => {
        if (finished || event.pointerId !== pointerId) return;
        event.preventDefault();
        onMove(event);
      };
      const cleanup = (event, cancelled = false) => {
        if (finished) return;
        if (event?.pointerId != null && event.pointerId !== pointerId) return;
        finished = true;
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", finish, true);
        window.removeEventListener("pointercancel", cancel, true);
        window.removeEventListener("blur", blur, true);
        document.body.classList.remove("continuum-transforming");
        this.activeGizmoPointer = null;
        if (typeof onEnd === "function") onEnd(Boolean(cancelled));
        this.requestRender();
      };
      const finish = event => cleanup(event, false);
      const cancel = event => cleanup(event, true);
      const blur = () => cleanup(null, true);
      this.activeGizmoPointer = { pointerId, cleanup };
      document.body.classList.add("continuum-transforming");
      window.addEventListener("pointermove", move, { capture:true, passive:false });
      window.addEventListener("pointerup", finish, true);
      window.addEventListener("pointercancel", cancel, true);
      window.addEventListener("blur", blur, true);
    }

    bindCreatorGizmo(handle,objectId,axis,mode) {
      handle.addEventListener("pointerdown",event=>{
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        // Resolve the object at gesture start. Undo, redo, inspector edits, and
        // scene synchronization replace object instances; a closure over an old
        // instance can otherwise snap the design back to stale coordinates.
        const current=this.creatorScene.find(item=>item.id===objectId);
        if(!current)return;
        if(current.locked){
          this.onInteraction({type:"creator-object-locked",objectId});
          return;
        }
        const startX=event.clientX,startY=event.clientY;
        const original=JSON.parse(JSON.stringify(current));
        const gestureId="gizmo-"+objectId+"-"+mode+"-"+Date.now().toString(36);
        const axisIndex={x:0,y:1,z:2}[axis];
        this.onInteraction({type:"creator-gizmo-start",objectId,gestureId,axis,mode});
        this.beginGizmoPointer(event.pointerId,e=>{
          const rawDelta = axis === "y" ? (startY-e.clientY) : axis === "z" ? ((e.clientX-startX)+(e.clientY-startY))*0.5 : (e.clientX-startX);
          const patch={};
          if(mode==="move") {
            const position=original.position.slice();position[axisIndex]=this.snapValue(original.position[axisIndex]+rawDelta*this.camera.distance/620,this.snapSize);patch.position=position;
          } else if(mode==="scale") {
            const dimensions=original.dimensions.slice();dimensions[axisIndex]=Math.max(0.1,this.snapValue(original.dimensions[axisIndex]+rawDelta*this.camera.distance/620,this.snapSize));patch.dimensions=dimensions;
          } else {
            const rotation=original.rotation.slice();rotation[axisIndex]=this.snapValue(original.rotation[axisIndex]+rawDelta*0.5,this.snapEnabled?5:0.1);patch.rotation=rotation;
          }
          this.onParameterChange("creator_object",patch,{source:"creator-gizmo",creatorAction:mode,objectId,axis,gestureId});
        },cancelled=>{
          this.onInteraction({type:"creator-gizmo-end",objectId,gestureId,axis,mode,cancelled});
        });
      });
    }

    bindGizmo(handle,editor) {
      handle.addEventListener("pointerdown",event=>{
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const startX=event.clientX,startY=event.clientY,startValue=Number(this.parameters[editor.parameter]||0);
        const range=String(editor.parameter||"").startsWith("image_")
          ? Math.max(Math.abs(startValue)*2,20)
          : Math.max(1,Number(editor.max)-Number(editor.min));
        this.beginGizmoPointer(event.pointerId,e=>{
          let delta=0;
          if(editor.axis==="x")delta=(e.clientX-startX)*range/520;
          else if(editor.axis==="y")delta=(startY-e.clientY)*range/430;
          else if(editor.axis==="radial2")delta=((e.clientX-startX)+(startY-e.clientY))*range/620;
          else delta=((e.clientX-startX)+(startY-e.clientY))*range/520;
          let value=roundStep(startValue+delta,editor.step);
          if(Number.isFinite(Number(editor.min)))value=Math.max(Number(editor.min),value);
          if(Number.isFinite(Number(editor.max)))value=Math.min(Number(editor.max),value);
          this.onParameterChange(editor.parameter,Number(value.toFixed(4)),{source:"3d-handle",editor});
        });
      });
    }

    snapshot(type="image/png") { return this.canvas.toDataURL(type); }

    destroy() {
      this.destroyed=true;
      if (this.activeGizmoPointer?.cleanup) this.activeGizmoPointer.cleanup(null, true);
      document.body.classList.remove("continuum-transforming");
      this.disposeCustomMesh();
      if(this.gridMesh?.position)this.gl.deleteBuffer(this.gridMesh.position);
      if(this.axisMesh?.position)this.gl.deleteBuffer(this.axisMesh.position);
      for(const cached of this.creatorMeshCache.values())this.disposeMeshBuffer(cached.mesh);
      this.creatorMeshCache.clear();
      if(this.resizeObserver)this.resizeObserver.disconnect();
    }
  }

  ContinuumViewport3D.PART_EDITORS=PART_EDITORS;
  ContinuumViewport3D.UNBOUNDED_SCENE=true;
  ContinuumViewport3D.sceneMath=Object.freeze({positiveFinite,niceStep,magnitude3,boundsSpans,fitDistanceForSpans,adaptiveGridSpec,clipPlanes});
  global.ContinuumViewport3D=ContinuumViewport3D;
})(typeof window!=="undefined"?window:globalThis);
