(function (global) {
  "use strict";

  const EPSILON = 1e-5;

  class Vector {
    constructor(x = 0, y = 0, z = 0) { this.x = Number(x) || 0; this.y = Number(y) || 0; this.z = Number(z) || 0; }
    clone() { return new Vector(this.x, this.y, this.z); }
    negated() { return new Vector(-this.x, -this.y, -this.z); }
    plus(a) { return new Vector(this.x + a.x, this.y + a.y, this.z + a.z); }
    minus(a) { return new Vector(this.x - a.x, this.y - a.y, this.z - a.z); }
    times(a) { return new Vector(this.x * a, this.y * a, this.z * a); }
    dividedBy(a) { return Math.abs(a) < EPSILON ? this.clone() : this.times(1 / a); }
    dot(a) { return this.x * a.x + this.y * a.y + this.z * a.z; }
    lerp(a, t) { return this.plus(a.minus(this).times(t)); }
    length() { return Math.sqrt(this.dot(this)); }
    unit() { const length = this.length(); return length > EPSILON ? this.dividedBy(length) : new Vector(0, 1, 0); }
    cross(a) { return new Vector(this.y * a.z - this.z * a.y, this.z * a.x - this.x * a.z, this.x * a.y - this.y * a.x); }
    toArray() { return [this.x, this.y, this.z]; }
    static from(value) { return value instanceof Vector ? value : new Vector(value?.[0], value?.[1], value?.[2]); }
  }

  class Vertex {
    constructor(pos, normal) { this.pos = Vector.from(pos); this.normal = Vector.from(normal || [0, 1, 0]); }
    clone() { return new Vertex(this.pos.clone(), this.normal.clone()); }
    flip() { this.normal = this.normal.negated(); }
    interpolate(other, t) { return new Vertex(this.pos.lerp(other.pos, t), this.normal.lerp(other.normal, t).unit()); }
  }

  class Plane {
    constructor(normal, w) { this.normal = Vector.from(normal); this.w = Number(w) || 0; }
    clone() { return new Plane(this.normal.clone(), this.w); }
    flip() { this.normal = this.normal.negated(); this.w = -this.w; }
    static fromPoints(a, b, c) {
      const normal = Vector.from(b).minus(Vector.from(a)).cross(Vector.from(c).minus(Vector.from(a))).unit();
      return new Plane(normal, normal.dot(Vector.from(a)));
    }
    splitPolygon(polygon, coplanarFront, coplanarBack, front, back) {
      const COPLANAR = 0, FRONT = 1, BACK = 2, SPANNING = 3;
      let polygonType = 0;
      const types = polygon.vertices.map(vertex => {
        const t = this.normal.dot(vertex.pos) - this.w;
        const type = t < -EPSILON ? BACK : t > EPSILON ? FRONT : COPLANAR;
        polygonType |= type;
        return type;
      });
      if (polygonType === COPLANAR) {
        (this.normal.dot(polygon.plane.normal) > 0 ? coplanarFront : coplanarBack).push(polygon);
      } else if (polygonType === FRONT) {
        front.push(polygon);
      } else if (polygonType === BACK) {
        back.push(polygon);
      } else {
        const f = [], b = [];
        for (let i = 0; i < polygon.vertices.length; i += 1) {
          const j = (i + 1) % polygon.vertices.length;
          const ti = types[i], tj = types[j];
          const vi = polygon.vertices[i], vj = polygon.vertices[j];
          if (ti !== BACK) f.push(vi);
          if (ti !== FRONT) b.push(ti !== BACK ? vi.clone() : vi);
          if ((ti | tj) === SPANNING) {
            const denominator = this.normal.dot(vj.pos.minus(vi.pos));
            if (Math.abs(denominator) < EPSILON) continue;
            const t = (this.w - this.normal.dot(vi.pos)) / denominator;
            const v = vi.interpolate(vj, t);
            f.push(v);
            b.push(v.clone());
          }
        }
        // Fragments inherit the parent's exact plane. Recomputing it from three
        // vertices of a thin sliver gives a garbage plane that later booleans
        // then use as a splitter, which can make BSP splitting run away.
        if (f.length >= 3) front.push(new Polygon(f, polygon.shared, polygon.plane));
        if (b.length >= 3) back.push(new Polygon(b, polygon.shared, polygon.plane));
      }
    }
  }

  class Polygon {
    constructor(vertices, shared = null, plane = null) {
      this.vertices = vertices;
      this.shared = shared;
      this.plane = plane ? plane.clone() : Plane.fromPoints(vertices[0].pos, vertices[1].pos, vertices[2].pos);
      this.vertices.forEach(vertex => { vertex.normal = this.plane.normal.clone(); });
    }
    clone() { return new Polygon(this.vertices.map(vertex => vertex.clone()), this.shared, this.plane); }
    flip() { this.vertices.reverse().forEach(vertex => vertex.flip()); this.plane.flip(); }
  }

  class Node {
    constructor(polygons) {
      this.plane = null;
      this.front = null;
      this.back = null;
      this.polygons = [];
      if (polygons?.length) this.build(polygons);
    }
    // BSP traversals use explicit stacks rather than recursion: detailed
    // scenes (spheres plus several cut features) built trees deep enough to
    // overflow the call stack. Output order matches the recursive versions
    // exactly, so geometry and package hashes are unchanged.
    clone() {
      const root = new Node(), stack = [[this, root]];
      while (stack.length) {
        const [source, target] = stack.pop();
        target.plane = source.plane?.clone() || null;
        target.polygons = source.polygons.map(polygon => polygon.clone());
        if (source.front) { target.front = new Node(); stack.push([source.front, target.front]); }
        if (source.back) { target.back = new Node(); stack.push([source.back, target.back]); }
      }
      return root;
    }
    nodes() {
      const out = [], stack = [this];
      while (stack.length) { const node = stack.pop(); out.push(node); if (node.back) stack.push(node.back); if (node.front) stack.push(node.front); }
      return out;
    }
    invert() {
      for (const node of this.nodes()) {
        node.polygons.forEach(polygon => polygon.flip());
        node.plane?.flip();
        const temp = node.front; node.front = node.back; node.back = temp;
      }
    }
    clipPolygons(polygons) {
      // Equivalent to: clip(front, f) ++ (back ? clip(back, b) : []).
      const out = [], stack = [["clip", this, polygons]];
      while (stack.length) {
        const [kind, node, list] = stack.pop();
        if (kind === "emit") { for (const polygon of list) out.push(polygon); continue; }
        if (!node.plane) { for (const polygon of list) out.push(polygon); continue; }
        const front = [], back = [];
        list.forEach(polygon => node.plane.splitPolygon(polygon, front, back, front, back));
        if (node.back) stack.push(["clip", node.back, back]);
        stack.push(node.front ? ["clip", node.front, front] : ["emit", null, front]);
      }
      return out;
    }
    clipTo(node) {
      for (const each of this.nodes()) each.polygons = node.clipPolygons(each.polygons);
    }
    allPolygons() {
      const out = [];
      for (const node of this.nodes()) for (const polygon of node.polygons) out.push(polygon);
      return out;
    }
    build(polygons) {
      const stack = [[this, polygons]];
      while (stack.length) {
        const [node, list] = stack.pop();
        if (!list.length) continue;
        if (!node.plane) node.plane = list[0].plane.clone();
        const front = [], back = [];
        list.forEach(polygon => node.plane.splitPolygon(polygon, node.polygons, node.polygons, front, back));
        if (back.length) { if (!node.back) node.back = new Node(); stack.push([node.back, back]); }
        if (front.length) { if (!node.front) node.front = new Node(); stack.push([node.front, front]); }
      }
    }
  }

  class Solid {
    constructor(polygons) { this.polygons = polygons || []; }
    clone() { return new Solid(this.polygons.map(polygon => polygon.clone())); }
    toPolygons() { return this.polygons; }
    union(other) {
      const a = new Node(this.clone().polygons), b = new Node(other.clone().polygons);
      a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.allPolygons());
      return protect(new Solid(a.allPolygons()));
    }
    subtract(other) {
      const a = new Node(this.clone().polygons), b = new Node(other.clone().polygons);
      a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.allPolygons()); a.invert();
      return protect(new Solid(a.allPolygons()));
    }
    intersect(other) {
      const a = new Node(this.clone().polygons), b = new Node(other.clone().polygons);
      a.invert(); b.clipTo(a); b.invert(); a.clipTo(b); b.clipTo(a); a.build(b.allPolygons()); a.invert();
      return protect(new Solid(a.allPolygons()));
    }
    inverse() { const result = this.clone(); result.polygons.forEach(polygon => polygon.flip()); return result; }
  }

  function protect(solid) {
    return solid;
  }

  function polygon(points, shared) {
    const vertices = points.map(point => new Vertex(point, [0, 1, 0]));
    return new Polygon(vertices, shared);
  }

  function boxSolid() {
    const p = [
      [-.5,-.5,-.5],[.5,-.5,-.5],[.5,.5,-.5],[-.5,.5,-.5],
      [-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5]
    ];
    const faces = [[0,3,2,1],[4,5,6,7],[0,4,7,3],[1,2,6,5],[0,1,5,4],[3,7,6,2]];
    return new Solid(faces.map(face => polygon(face.map(index => p[index]))));
  }

  function cylinderSolid(segments = 32) {
    const polygons = [];
    const bottom = [], top = [];
    for (let i = 0; i < segments; i += 1) {
      const angle = i * Math.PI * 2 / segments;
      bottom.push([Math.cos(angle) * .5, -.5, Math.sin(angle) * .5]);
      top.push([Math.cos(angle) * .5, .5, Math.sin(angle) * .5]);
    }
    polygons.push(polygon(bottom));
    polygons.push(polygon(top.slice().reverse()));
    for (let i = 0; i < segments; i += 1) {
      const j = (i + 1) % segments;
      polygons.push(polygon([bottom[i], top[i], top[j], bottom[j]]));
    }
    return new Solid(polygons);
  }

  function coneSolid(segments = 32) {
    const polygons = [];
    const bottom = [];
    for (let i = 0; i < segments; i += 1) {
      const angle = i * Math.PI * 2 / segments;
      bottom.push([Math.cos(angle) * .5, -.5, Math.sin(angle) * .5]);
    }
    polygons.push(polygon(bottom));
    const apex = [0,.5,0];
    for (let i = 0; i < segments; i += 1) {
      const j = (i + 1) % segments;
      polygons.push(polygon([bottom[i],apex,bottom[j]]));
    }
    return new Solid(polygons);
  }

  function sphereSolid(latSegments = 12, lonSegments = 20) {
    const polygons = [];
    function point(lat, lon) {
      const phi = lat * Math.PI / latSegments;
      const theta = lon * Math.PI * 2 / lonSegments;
      return [Math.cos(theta) * Math.sin(phi) * .5, Math.cos(phi) * .5, Math.sin(theta) * Math.sin(phi) * .5];
    }
    for (let lat = 0; lat < latSegments; lat += 1) {
      for (let lon = 0; lon < lonSegments; lon += 1) {
        const a = point(lat,lon), b = point(lat,lon+1), c = point(lat+1,lon+1), d = point(lat+1,lon);
        if (lat === 0) polygons.push(polygon([a,c,d]));
        else if (lat === latSegments - 1) polygons.push(polygon([a,b,d]));
        else polygons.push(polygon([a,b,c,d]));
      }
    }
    return new Solid(polygons);
  }

  function wedgeSolid() {
    const p = [
      [-.5,-.5,-.5],[-.5,-.5,.5],[-.5,.5,-.5],
      [.5,-.5,-.5],[.5,.5,-.5],[.5,-.5,.5]
    ];
    const faces = [[1,2,0],[4,5,3],[3,5,1,0],[2,4,3,0],[5,4,2,1]];
    return new Solid(faces.map(face => polygon(face.map(index=>p[index]))));
  }

  function primitiveSolid(primitive) {
    if (primitive === "cylinder") return cylinderSolid();
    if (primitive === "sphere") return sphereSolid();
    if (primitive === "cone") return coneSolid();
    if (primitive === "wedge") return wedgeSolid();
    if (primitive === "tube") return cylinderSolid(36).subtract(transformSolid(cylinderSolid(36), { dimensions:[.62,1.04,.62] }));
    return boxSolid();
  }

  function rotatePoint(point, rotationDegrees) {
    let x = point.x, y = point.y, z = point.z;
    const rx = (Number(rotationDegrees?.[0]) || 0) * Math.PI / 180;
    const ry = (Number(rotationDegrees?.[1]) || 0) * Math.PI / 180;
    const rz = (Number(rotationDegrees?.[2]) || 0) * Math.PI / 180;
    let c = Math.cos(rx), s = Math.sin(rx), ny = y*c-z*s, nz = y*s+z*c; y=ny; z=nz;
    c = Math.cos(ry); s = Math.sin(ry); let nx=x*c+z*s; nz=-x*s+z*c; x=nx; z=nz;
    c = Math.cos(rz); s = Math.sin(rz); nx=x*c-y*s; ny=x*s+y*c; x=nx; y=ny;
    return new Vector(x,y,z);
  }

  function transformPoint(point, transform) {
    const dimensions = transform?.dimensions || [1,1,1];
    const position = transform?.position || [0,0,0];
    const scaled = new Vector(point.x * (Number(dimensions[0]) || 1), point.y * (Number(dimensions[1]) || 1), point.z * (Number(dimensions[2]) || 1));
    const rotated = rotatePoint(scaled, transform?.rotation || [0,0,0]);
    return rotated.plus(Vector.from(position));
  }

  function transformSolid(solid, transform = {}) {
    return new Solid(solid.polygons.map(source => {
      const points = source.vertices.map(vertex => transformPoint(vertex.pos, transform));
      return polygon(points.map(point => point.toArray()), source.shared);
    }));
  }

  function meshSolid(mesh, transform = {}) {
    if (!mesh || !Array.isArray(mesh.positions) || !Array.isArray(mesh.indices)) throw new Error("The selected mesh is incomplete.");
    const polygons = [];
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const points = [];
      for (let j = 0; j < 3; j += 1) {
        const index = Number(mesh.indices[i+j]) * 3;
        const point = new Vector(mesh.positions[index],mesh.positions[index+1],mesh.positions[index+2]);
        points.push(transformPoint(point, transform).toArray());
      }
      // Skip zero-area (collinear) triangles: their plane normal is NaN, and a
      // NaN plane makes BSP splitting loop forever. They enclose no volume, so
      // dropping them does not change the solid.
      const [a,b,c]=points,ab=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],ac=[c[0]-a[0],c[1]-a[1],c[2]-a[2]];
      const cross=Math.hypot(ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]);
      const longest=Math.max(Math.hypot(...ab),Math.hypot(...ac),Math.hypot(c[0]-b[0],c[1]-b[1],c[2]-b[2]));
      if(!(cross>1e-12)||cross<longest*longest*1e-10)continue;
      try { polygons.push(polygon(points)); } catch (_) {}
    }
    if (!polygons.length) throw new Error("The selected mesh does not contain usable closed geometry.");
    return new Solid(polygons);
  }

  // Cameras and lights ("rig" objects) live in the scene but carry no solid geometry.
  // Not solid geometry: cameras, lights and other rigs, and effects that are open surfaces or
  // strands (cloth, ropes, hair, particles). They render, but never join booleans, STL or print checks.
  function isRig(object) { return Boolean(object && (object.primitive === "rig" || object.fxDisplay || (object.fx && (object.fx.cloth || object.fx.rope || object.fx.hair)))); }
  function solidObjects(objects) { return (objects || []).filter(object => object && !isRig(object)); }


  // ---------- Rounded and chamfered edges on primitives (exact) ----------
  // object.edge = { kind: "round" | "chamfer", size: mm }. Built at the object's real size
  // (so a 3 mm round stays 3 mm on any box), centred, with analytic normals.
  const EDGED_PRIMITIVES = ["box", "plate", "cylinder", "tube", "cone"];
  function edgeSpec(object) {
    const e = object && object.edge;
    if (!e || !EDGED_PRIMITIVES.includes(object.primitive)) return null;
    const size = Number(e.size);
    if (!(size > 0)) return null;
    return { kind: e.kind === "chamfer" ? "chamfer" : "round", size, segments: Math.max(1, Math.min(24, Math.round(Number(e.segments) || 8))) };
  }
  // Largest edge size a shape can take (keeps faces from inverting).
  function maxEdgeSize(primitive, dims) {
    const d = dims.map(v => Math.abs(Number(v) || 1));
    if (primitive === "box" || primitive === "plate") return Math.min(d[0], d[1], d[2]) / 2 * 0.999;
    const R = Math.min(d[0], d[2]) / 2;
    if (primitive === "tube") return Math.min(R * 0.38 / 2, d[1] / 2) * 0.999;
    if (primitive === "cone") return Math.min(R, d[1]) * 0.45;
    return Math.min(R, d[1] / 2) * 0.999;
  }
  function roundedBoxMesh(dims, size, chamfer, segs) {
    const h = dims.map(v => Math.abs(Number(v) || 1) / 2);
    const r = Math.min(size, Math.min(h[0], h[1], h[2]) * 0.999);
    const e = h.map(v => v - r), s = chamfer ? 1 : segs;
    const P = [], N = [], I = [];
    // Rings from the top pole to the bottom pole, each quarter arc with its own end rows,
    // so the rows between quarters become the flat faces of the box.
    const rows = [];
    for (let half = 0; half < 2; half++) for (let i = 0; i <= s; i++) { const t = (half * 90 + (i / s) * 90) * Math.PI / 180; rows.push({ t, sy: half === 0 ? 1 : -1 }); }
    const cols = [];
    for (let q = 0; q < 4; q++) for (let j = 0; j <= s; j++) { const ph = (q * 90 + (j / s) * 90) * Math.PI / 180; cols.push({ ph, sx: q === 0 || q === 3 ? 1 : -1, sz: q < 2 ? 1 : -1 }); }
    const W = cols.length;
    for (const row of rows) for (const c of cols) {
      const n = [Math.sin(row.t) * Math.cos(c.ph), Math.cos(row.t), Math.sin(row.t) * Math.sin(c.ph)];
      P.push(n[0] * r + c.sx * e[0], n[1] * r + row.sy * e[1], n[2] * r + c.sz * e[2]); N.push(n[0], n[1], n[2]);
    }
    const at = (i, j) => i * W + (j % W);
    for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j < W; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1);
      I.push(a, b, d, a, d, c); // outward: rows go down, columns go round counter-clockwise seen from above
    }
    // Flat top and bottom caps between the four corner points of the polar rows.
    const corner = (i, q) => at(i, q * (s + 1));
    const top = [0, 1, 2, 3].map(q => corner(0, q)), bot = [0, 1, 2, 3].map(q => corner(rows.length - 1, q));
    I.push(top[0], top[2], top[1], top[0], top[3], top[2]);
    I.push(bot[0], bot[1], bot[2], bot[0], bot[2], bot[3]);
    return finishEdged(P, N, I, chamfer);
  }
  // Fillet the corners of a 2D profile (rho, y) where rho ≥ 0. corners: indices to round.
  function filletPolyline(points, corners, size, segs, chamfer) {
    const out = [];
    for (let i = 0; i < points.length; i++) {
      if (!corners.includes(i)) { out.push(points[i].slice()); continue; }
      const p = points[i], a = points[i - 1], b = points[i + 1];
      const da = [a[0] - p[0], a[1] - p[1]], db = [b[0] - p[0], b[1] - p[1]];
      const la = Math.hypot(da[0], da[1]), lb = Math.hypot(db[0], db[1]);
      const ua = [da[0] / la, da[1] / la], ub = [db[0] / lb, db[1] / lb];
      const ang = Math.acos(Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1])));
      let t = size / Math.tan(ang / 2);
      t = Math.min(t, la * 0.499, lb * 0.499);
      const r = t * Math.tan(ang / 2);
      const pa = [p[0] + ua[0] * t, p[1] + ua[1] * t], pb = [p[0] + ub[0] * t, p[1] + ub[1] * t];
      if (chamfer) { out.push(pa, pb); continue; }
      const bis = [ua[0] + ub[0], ua[1] + ub[1]], bl = Math.hypot(bis[0], bis[1]);
      const c = [p[0] + bis[0] / bl * (r / Math.sin(ang / 2)), p[1] + bis[1] / bl * (r / Math.sin(ang / 2))];
      const a0 = Math.atan2(pa[1] - c[1], pa[0] - c[0]);
      let a1 = Math.atan2(pb[1] - c[1], pb[0] - c[0]);
      let sweep = a1 - a0; while (sweep > Math.PI) sweep -= 2 * Math.PI; while (sweep < -Math.PI) sweep += 2 * Math.PI;
      for (let k = 0; k <= segs; k++) { const an = a0 + sweep * (k / segs); out.push([c[0] + Math.cos(an) * r, c[1] + Math.sin(an) * r]); }
    }
    return out;
  }
  // Revolve a profile around Y. closed = profile is a loop (tube); otherwise it runs
  // from the axis (bottom) to the axis (top). Elliptical sections scale X and Z.
  function revolveProfile(profile, dims, closed, around = 48) {
    const sx = 1, sz = (Math.abs(dims[2]) || 1) / (Math.abs(dims[0]) || 1);
    const P = [], N = [], I = [], n = profile.length;
    const tang = i => { const a = profile[Math.max(0, i - 1)], b = profile[Math.min(n - 1, i + 1)]; if (closed) { const pa = profile[(i - 1 + n) % n], pb = profile[(i + 1) % n]; return [pb[0] - pa[0], pb[1] - pa[1]]; } return [b[0] - a[0], b[1] - a[1]]; };
    for (let j = 0; j < around; j++) {
      const ph = j / around * Math.PI * 2, c = Math.cos(ph), s = Math.sin(ph);
      for (let i = 0; i < n; i++) {
        const [rho, y] = profile[i], t = tang(i), nl = Math.hypot(t[0], t[1]) || 1;
        // Outward normal of the profile (rotate the tangent by -90°).
        const nr = t[1] / nl, ny = -t[0] / nl;
        P.push(rho * c * sx, y, rho * s * sz); N.push(nr * c, ny, nr * s / sz);
      }
    }
    const at = (j, i) => (j % around) * n + i;
    const segCount = closed ? n : n - 1;
    for (let j = 0; j < around; j++) for (let i = 0; i < segCount; i++) {
      const i2 = (i + 1) % n, a = at(j, i), b = at(j, i2), c = at(j + 1, i), d = at(j + 1, i2);
      if (!closed && profile[i][0] === 0) { I.push(a, b, d); continue; }
      if (!closed && profile[i2][0] === 0) { I.push(a, b, c); continue; }
      I.push(a, b, d, a, d, c);
    }
    return { P, N, I };
  }
  function finishEdged(P, N, I, flatShade) {
    // Drop degenerate triangles (poles), then optionally split for flat (chamfer) shading.
    const tri = [];
    for (let k = 0; k < I.length; k += 3) {
      const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3;
      const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const cx = u[1] * v[2] - u[2] * v[1], cy = u[2] * v[0] - u[0] * v[2], cz = u[0] * v[1] - u[1] * v[0];
      if (Math.hypot(cx, cy, cz) > 1e-9) tri.push(I[k], I[k + 1], I[k + 2]);
    }
    if (!flatShade) return { positions: P, normals: N, indices: tri };
    const positions = [], normals = [], indices = [];
    for (let k = 0; k < tri.length; k += 3) {
      const ids = [tri[k], tri[k + 1], tri[k + 2]].map(i => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
      const u = ids[1].map((x, q) => x - ids[0][q]), v = ids[2].map((x, q) => x - ids[0][q]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
      for (const p of ids) { positions.push(...p); normals.push(n[0] / l, n[1] / l, n[2] / l); indices.push(indices.length); }
    }
    return { positions, normals, indices };
  }
  function edgedPrimitiveMesh(primitive, dims, edge) {
    const d = dims.map(v => Math.abs(Number(v) || 1));
    const size = Math.min(edge.size, maxEdgeSize(primitive, d)), chamfer = edge.kind === "chamfer", segs = edge.segments || 8;
    if (primitive === "box" || primitive === "plate") return roundedBoxMesh(d, size, chamfer, segs);
    const R = d[0] / 2, H = d[1] / 2;
    let out;
    if (primitive === "tube") {
      // Wall cross-section (inner radius 62 % of outer, as the tube primitive), all four corners rounded.
      const Ri = R * 0.62, loop = [[Ri, -H], [R, -H], [R, H], [Ri, H]];
      const wrapped = [loop[3]].concat(loop, [loop[0]]);
      const prof = filletPolyline(wrapped, [1, 2, 3, 4], size, Math.max(2, Math.round(segs / 2)), chamfer).slice(1, -1);
      out = revolveProfile(prof, d, true);
    } else if (primitive === "cone") {
      const prof = filletPolyline([[0, -H], [R, -H], [0, H]], [1], size, segs, chamfer);
      out = revolveProfile(prof, d, false);
    } else {
      const prof = filletPolyline([[0, -H], [R, -H], [R, H], [0, H]], [1, 2], size, segs, chamfer);
      out = revolveProfile(prof, d, false);
    }
    return finishEdged(out.P, out.N, out.I, chamfer);
  }
  function edgedSolid(object) {
    const spec = edgeSpec(object);
    const mesh = edgedPrimitiveMesh(object.primitive, object.dimensions || [1, 1, 1], spec);
    const polygons = [];
    for (let k = 0; k < mesh.indices.length; k += 3) {
      const pts = [0, 1, 2].map(q => { const i = mesh.indices[k + q] * 3; return [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]; });
      polygons.push(polygon(pts));
    }
    return transformSolid(new Solid(polygons), { position: object.position || [0, 0, 0], rotation: object.rotation || [0, 0, 0], dimensions: [1, 1, 1] });
  }

  function solidFromObject(object) {
    if (!object || object.visible === false) throw new Error("The selected object is hidden.");
    if (isRig(object)) throw new Error(object.primitive === "rig" ? "Cameras and lights have no solid geometry." : "Cloth, ropes, hair and particles are not solid geometry.");
    const transform = { position:object.position || [0,0,0], rotation:object.rotation || [0,0,0], dimensions:object.dimensions || [1,1,1] };
    if (object.primitive === "mesh") return meshSolid(object.mesh, transform);
    if (edgeSpec(object)) return edgedSolid(object);
    return transformSolid(primitiveSolid(object.primitive === "plate" ? "box" : object.primitive), transform);
  }

  function profilePoints(profile, width, height, segments = 32) {
    width = Math.max(.1, Number(width) || 20); height = Math.max(.1, Number(height) || width);
    if (profile === "circle") {
      return Array.from({length:segments},(_,i)=>{
        const a=i*Math.PI*2/segments;return [Math.cos(a)*width/2,Math.sin(a)*height/2];
      });
    }
    if (profile === "slot") {
      const radius = Math.min(width,height)/2;
      const straight = Math.max(0,width/2-radius);
      const points=[];
      for(let i=0;i<=segments/2;i+=1){const a=-Math.PI/2+i*Math.PI/(segments/2);points.push([straight+Math.cos(a)*radius,Math.sin(a)*radius]);}
      for(let i=0;i<=segments/2;i+=1){const a=Math.PI/2+i*Math.PI/(segments/2);points.push([-straight+Math.cos(a)*radius,Math.sin(a)*radius]);}
      return points;
    }
    return [[-width/2,-height/2],[width/2,-height/2],[width/2,height/2],[-width/2,height/2]];
  }

  function mapSketchPoint(u,v,w,plane,center) {
    const c = center || [0,0,0];
    if (plane === "top") return [u+c[0],w+c[1],-v+c[2]];
    if (plane === "right") return [w+c[0],v+c[1],-u+c[2]];
    return [u+c[0],v+c[1],w+c[2]];
  }

  function extrudeProfile(options = {}) {
    const points = profilePoints(options.profile || "rectangle", options.width, options.height, options.segments || 32);
    const depth = Math.max(.1, Number(options.depth) || 10);
    const half = depth/2;
    const plane = ["top","front","right"].includes(options.plane) ? options.plane : "top";
    const center = (options.center || [0,0,0]).map(value=>Number(value)||0);
    const bottom = points.map(([u,v])=>mapSketchPoint(u,v,-half,plane,center));
    const top = points.map(([u,v])=>mapSketchPoint(u,v,half,plane,center));
    const polygons=[polygon(bottom.slice().reverse()),polygon(top)];
    for(let i=0;i<points.length;i+=1){const j=(i+1)%points.length;polygons.push(polygon([bottom[i],bottom[j],top[j],top[i]]));}
    return new Solid(polygons);
  }

  function normalizedFaceFrame(options = {}) {
    const normal = Vector.from(options.normal || [0,1,0]).unit();
    let u = Vector.from(options.uAxis || [1,0,0]);
    u = u.minus(normal.times(u.dot(normal)));
    if (u.length() < EPSILON) {
      const fallback = Math.abs(normal.y) < 0.9 ? new Vector(0,1,0) : new Vector(1,0,0);
      u = fallback.minus(normal.times(fallback.dot(normal)));
    }
    u = u.unit();
    let v = normal.cross(u).unit();
    if (v.length() < EPSILON) v = new Vector(0,0,1);
    return {
      center: Vector.from(options.center || [0,0,0]),
      normal,
      u,
      v
    };
  }

  function solveSketchConstraints(options = {}) {
    const constraints = options.constraints && typeof options.constraints === "object" ? options.constraints : {};
    let width = Math.max(.1, Number(options.width) || 20);
    let height = Math.max(.1, Number(options.height) || width);
    let offsetU = Number(options.offsetU);
    let offsetV = Number(options.offsetV);
    const widthKnown = Number.isFinite(Number(options.width));
    const heightKnown = Number.isFinite(Number(options.height));
    const uKnown = Number.isFinite(offsetU);
    const vKnown = Number.isFinite(offsetV);
    if (!uKnown) offsetU = 0;
    if (!vKnown) offsetV = 0;
    if (constraints.equal_sides) height = width;
    if (constraints.center_u || constraints.symmetric) offsetU = 0;
    if (constraints.center_v || constraints.symmetric) offsetV = 0;
    const unresolved = [];
    if (!widthKnown) unresolved.push("width");
    if (!heightKnown && !constraints.equal_sides) unresolved.push("height");
    if (!uKnown && !constraints.center_u && !constraints.symmetric) unresolved.push("horizontal position");
    if (!vKnown && !constraints.center_v && !constraints.symmetric) unresolved.push("vertical position");
    const applied = [];
    if (constraints.equal_sides) applied.push("equal width and height");
    if (constraints.center_u || constraints.symmetric) applied.push("centered on face U axis");
    if (constraints.center_v || constraints.symmetric) applied.push("centered on face V axis");
    if (constraints.symmetric) applied.push("symmetric about selected face center");
    if (widthKnown) applied.push(`width = ${width} mm`);
    if (heightKnown && !constraints.equal_sides) applied.push(`height = ${height} mm`);
    if (uKnown && !constraints.center_u && !constraints.symmetric) applied.push(`U offset = ${offsetU} mm`);
    if (vKnown && !constraints.center_v && !constraints.symmetric) applied.push(`V offset = ${offsetV} mm`);
    return {
      width,
      height,
      offsetU,
      offsetV,
      constraints: applied,
      unresolved,
      degrees_of_freedom: unresolved.length,
      status: unresolved.length ? "under_constrained" : "fully_constrained"
    };
  }

  function faceProfileSolid(options = {}) {
    const frame = normalizedFaceFrame(options);
    const solved = solveSketchConstraints(options);
    const points = profilePoints(options.profile || "rectangle", solved.width, solved.height, options.segments || 36);
    const start = Number.isFinite(Number(options.start)) ? Number(options.start) : 0;
    const end = Number.isFinite(Number(options.end)) ? Number(options.end) : Math.max(.1, Number(options.depth) || 10);
    if (Math.abs(end - start) < EPSILON) throw new Error("Face extrusion distance must be greater than zero.");
    const faceCenter = frame.center.plus(frame.u.times(solved.offsetU)).plus(frame.v.times(solved.offsetV));
    const mapPoint = (uv, w) => faceCenter.plus(frame.u.times(uv[0])).plus(frame.v.times(uv[1])).plus(frame.normal.times(w)).toArray();
    const low = Math.min(start,end), high = Math.max(start,end);
    const bottom = points.map(point => mapPoint(point, low));
    const top = points.map(point => mapPoint(point, high));
    const polygons = [polygon(bottom.slice().reverse()), polygon(top)];
    for (let i=0;i<points.length;i+=1) {
      const j=(i+1)%points.length;
      polygons.push(polygon([bottom[i],bottom[j],top[j],top[i]]));
    }
    return { solid:new Solid(polygons), frame, solved, start:low, end:high, center:faceCenter };
  }

  function faceSketchGeometry(baseObject, options = {}) {
    const operation = ["new_body","join","cut"].includes(options.operation) ? options.operation : "new_body";
    const depth = Math.max(.1, Number(options.depth) || 8);
    const flip = options.flip_direction === true;
    const normal = Vector.from(options.normal || [0,1,0]).unit().times(flip ? -1 : 1);
    const overlap = Math.min(.2, Math.max(.02, depth * .01));
    let start = 0, end = depth;
    if (operation === "join") { start = -overlap; end = depth; }
    if (operation === "cut") { start = -depth; end = overlap; }
    const tool = faceProfileSolid(Object.assign({}, options, { normal:normal.toArray(), start, end, depth }));
    let solid = tool.solid;
    if (operation !== "new_body") {
      if (!baseObject) throw new Error("Select the solid that should receive this face sketch feature.");
      const base = solidFromObject(baseObject);
      solid = operation === "cut" ? base.subtract(tool.solid) : base.union(tool.solid);
      if (!solid.polygons.length) throw new Error("The face sketch operation removed all solid geometry. Reduce the profile or extrusion depth.");
    }
    const geometry = solidToCreatorGeometry(solid);
    return Object.assign({}, geometry, {
      sketch: {
        operation,
        profile:String(options.profile || "rectangle"),
        width_mm:tool.solved.width,
        height_mm:tool.solved.height,
        depth_mm:depth,
        offset_u_mm:tool.solved.offsetU,
        offset_v_mm:tool.solved.offsetV,
        constraint_status:tool.solved.status,
        degrees_of_freedom:tool.solved.degrees_of_freedom,
        constraints:tool.solved.constraints.slice(),
        unresolved:tool.solved.unresolved.slice(),
        face_point_mm:tool.frame.center.toArray(),
        face_normal:tool.frame.normal.toArray(),
        face_u_axis:tool.frame.u.toArray(),
        face_v_axis:tool.frame.v.toArray(),
        flip_direction:flip
      }
    });
  }


  function sketchKernel() {
    let kernel = global.ContinuumSketchKernel;
    if (!kernel && typeof require === "function") {
      try { require("./sketch-kernel.js"); kernel = global.ContinuumSketchKernel; }
      catch (_) {}
    }
    if (!kernel) throw new Error("The Continuum Sketch Kernel is not loaded.");
    return kernel;
  }

  function triangulateLoop2d(input) {
    const points=(input||[]).map(p=>[Number(p[0])||0,Number(p[1])||0]);
    if(points.length<3)throw new Error("A closed sketch profile needs at least three points.");
    const area=sketchKernel().signedArea(points);
    const order=Array.from({length:points.length},(_,i)=>i);
    if(area<0)order.reverse();
    const tris=[];
    const cross2=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    const inTri=(p,a,b,c)=>{
      const c1=cross2(p,a,b),c2=cross2(p,b,c),c3=cross2(p,c,a);
      const neg=(c1<-EPSILON)||(c2<-EPSILON)||(c3<-EPSILON),pos=(c1>EPSILON)||(c2>EPSILON)||(c3>EPSILON);
      return !(neg&&pos);
    };
    let guard=0;
    while(order.length>3&&guard++<points.length*points.length){
      let ear=false;
      for(let k=0;k<order.length;k+=1){
        const ia=order[(k-1+order.length)%order.length],ib=order[k],ic=order[(k+1)%order.length];
        const a=points[ia],b=points[ib],c=points[ic];
        if(cross2(a,b,c)<=EPSILON)continue;
        let contains=false;
        for(const idx of order){if(idx===ia||idx===ib||idx===ic)continue;if(inTri(points[idx],a,b,c)){contains=true;break;}}
        if(contains)continue;
        tris.push([ia,ib,ic]);order.splice(k,1);ear=true;break;
      }
      if(!ear)break;
    }
    if(order.length===3)tris.push(order.slice());
    if(!tris.length)throw new Error("The sketch contour could not be triangulated. Remove self-intersections or overlapping entities.");
    return {points,triangles:tris,ccw:area>=0};
  }

  function extrudeSketchLoop(points, frame, start, end) {
    // Side walls follow the loop order, so a clockwise loop (e.g. a rectangle
    // dragged right-to-left) produced inward-facing walls and an inside-out
    // solid that broke later booleans. Always extrude counter-clockwise.
    const ccw=(points||[]).map(p=>[Number(p[0])||0,Number(p[1])||0]);
    if(sketchKernel().signedArea(ccw)<0)ccw.reverse();
    points=ccw;
    const tri=triangulateLoop2d(points);
    const center=frame.center,normal=frame.normal,u=frame.u,v=frame.v;
    const map=(p,w)=>center.plus(u.times(p[0])).plus(v.times(p[1])).plus(normal.times(w)).toArray();
    const low=Math.min(start,end),high=Math.max(start,end);
    const bottom=tri.points.map(p=>map(p,low)),top=tri.points.map(p=>map(p,high));
    const polygons=[];
    for(const t of tri.triangles){polygons.push(polygon([bottom[t[2]],bottom[t[1]],bottom[t[0]]]));polygons.push(polygon([top[t[0]],top[t[1]],top[t[2]]]));}
    for(let i=0;i<tri.points.length;i+=1){const j=(i+1)%tri.points.length;polygons.push(polygon([bottom[i],bottom[j],top[j],top[i]]));}
    return protect(new Solid(polygons));
  }

  // Move every edge of a counter-clockwise loop inward by d (outward if negative).
  function insetLoop(points, d) {
    const n=points.length,edge=i=>{const a=points[i],b=points[(i+1)%n],l=Math.hypot(b[0]-a[0],b[1]-a[1])||1;return [(b[0]-a[0])/l,(b[1]-a[1])/l];};
    const steep=()=>new Error("The draft angle is too steep for this depth: the sides would cross. Use a smaller angle or less depth.");
    const out=points.map((p,i)=>{
      const e1=edge((i-1+n)%n),e2=edge(i),n1=[-e1[1],e1[0]],n2=[-e2[1],e2[0]],k=1+n1[0]*n2[0]+n1[1]*n2[1];
      if(k<.02)throw steep();
      return [p[0]+(n1[0]+n2[0])/k*d,p[1]+(n1[1]+n2[1])/k*d];
    });
    for(let i=0;i<n;i+=1){const e=edge(i),a=out[i],b=out[(i+1)%n];if((b[0]-a[0])*e[0]+(b[1]-a[1])*e[1]<=1e-6)throw steep();}
    const side=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    for(let i=0;i<n;i+=1)for(let j=i+2;j<n;j+=1){
      if(i===0&&j===n-1)continue;
      const a=out[i],b=out[i+1],c=out[j],e=out[(j+1)%n];
      if(side(a,b,c)*side(a,b,e)<0&&side(c,e,a)*side(c,e,b)<0)throw steep();
    }
    return out;
  }

  // Extrusion whose sides lean: sections run low to high along the normal and
  // each one insets the outline by its own amount. Edges stay parallel, so every
  // side face is flat.
  function extrudeSections(loop, frame, sections) {
    let points=loop.map(p=>[Number(p[0])||0,Number(p[1])||0]);
    points=points.filter((p,i)=>{const q=points[(i+1)%points.length];return Math.hypot(p[0]-q[0],p[1]-q[1])>1e-6;});
    if(sketchKernel().signedArea(points)<0)points.reverse();
    const rings2=sections.map(s=>Math.abs(s.inset)<1e-9?points:insetLoop(points,s.inset));
    const {center,normal,u,v}=frame,map=(p,w)=>center.plus(u.times(p[0])).plus(v.times(p[1])).plus(normal.times(w)).toArray();
    const rings=rings2.map((ring,i)=>ring.map(p=>map(p,sections[i].w))),polygons=[],last=rings.length-1,n=points.length;
    for(const t of triangulateLoop2d(rings2[0]).triangles)polygons.push(polygon([rings[0][t[2]],rings[0][t[1]],rings[0][t[0]]]));
    for(const t of triangulateLoop2d(rings2[last]).triangles)polygons.push(polygon([rings[last][t[0]],rings[last][t[1]],rings[last][t[2]]]));
    for(let r=0;r<last;r+=1)for(let i=0;i<n;i+=1){const j=(i+1)%n;polygons.push(polygon([rings[r][i],rings[r][j],rings[r+1][j],rings[r+1][i]]));}
    return protect(new Solid(polygons));
  }

  // Where an extrusion starts and stops along the sketch normal.
  //   one side - from the sketch outward (or into the part, for a cut)
  //   both     - half the depth each way
  //   through  - cuts only: past the far side of the part, whatever its size
  function extrusionSpan(options) {
    const {operation,depth,extent}=options,overlap=Math.min(.2,Math.max(.02,depth*.01));
    if(extent==="through"){
      if(operation!=="cut")throw new Error("Through all is for cuts. Choose Cut, or give this extrusion a depth.");
      if(!options.base)throw new Error("Select the part to cut through first.");
      let low=Infinity,high=-Infinity;
      for(const poly of options.base.polygons)for(const vertex of poly.vertices){const w=vertex.pos.minus(options.center).dot(options.normal);low=Math.min(low,w);high=Math.max(high,w);}
      // From a face, only material behind that face is removed. A sketch on an
      // open plane can sit in the middle of a part, so it cuts both ways.
      return {start:low-1,end:options.openPlane?high+1:overlap};
    }
    if(extent==="both")return {start:-depth/2,end:depth/2};
    if(operation==="join")return {start:-overlap,end:depth};
    if(operation==="cut")return {start:-depth,end:overlap};
    return {start:0,end:depth};
  }

  // Extrude nested closed 2D loops (outer boundaries, holes, islands in holes)
  // between start and end along the frame normal. Nesting is decided by
  // containment, so loop winding does not matter.
  function solidFromLoops(loops, frame, start, end, draft = 0) {
    const kernel=sketchKernel();
    const loopInfo=loops.map((loop,index)=>({loop,index,area:kernel.signedArea(loop),absArea:Math.abs(kernel.signedArea(loop)),sample:loop[0]})).sort((a,b)=>b.absArea-a.absArea);
    const roots=[];
    for(const info of loopInfo){
      let parent=null;
      for(const candidate of roots.concat(loopInfo.filter(x=>x!==info&&x.absArea>info.absArea))){
        if(candidate.loop&&kernel.pointInPolygon(info.sample,candidate.loop)){if(!parent||candidate.absArea<parent.absArea)parent=candidate;}
      }
      info.parent=parent;
      let depth=0,p=parent;while(p){depth+=1;p=p.parent;}info.nesting=depth;
    }
    let result=null;
    for(const info of loopInfo){
      const hole=info.nesting%2===1;let solid;
      if(draft){
        // Material narrows away from the sketch: outlines shrink, holes open up.
        // A span that crosses the sketch plane leans both ways from it.
        const lean=Math.tan(draft*Math.PI/180)*(hole?-1:1),low=Math.min(start,end),high=Math.max(start,end),far=high-low;
        const away=low<0&&high>0&&Math.min(-low,high)>.25?null:Math.abs(high)>=Math.abs(low)?1:-1;
        const at=w=>({w,inset:lean*(away===null?Math.abs(w):w*away)});
        solid=extrudeSections(info.loop,frame,away===null&&far>0?[at(low),at(0),at(high)]:[at(low),at(high)]);
      } else solid=extrudeSketchLoop(info.loop,frame,start,end);
      if(info.nesting%2===0)result=result?result.union(solid):solid;
      else if(result)result=result.subtract(solid);
    }
    return result;
  }

  // Loops in frame coordinates (e.g. traced text outlines) to creator geometry.
  function loopsGeometry(loops, options = {}) {
    const clean=(loops||[]).map(loop=>(loop||[]).map(p=>[Number(p[0])||0,Number(p[1])||0])).filter(loop=>loop.length>=3&&Math.abs(sketchKernel().signedArea(loop))>1e-6);
    if(!clean.length)throw new Error("There are no closed outlines to extrude.");
    const depth=Math.max(.1,Number(options.depth)||5);
    const frame=normalizedFaceFrame({normal:options.normal||[0,0,1],uAxis:options.uAxis||[1,0,0],center:options.center||[0,0,0]});
    const solid=solidFromLoops(clean,frame,0,depth);
    if(!solid||!solid.polygons.length)throw new Error("The outlines did not produce a closed solid.");
    return solidToCreatorGeometry(solid);
  }

  function sketchProfileSolidFromEntities(options = {}) {
    const kernel=sketchKernel();
    const solved=kernel.solveSketch(options.sketch||{}, {iterations:16, contourTolerance:Math.max(.05,Number(options.contourTolerance)||.35)});
    if(solved.status==="constraint_conflict")throw new Error("The sketch contains conflicting constraints. Resolve the highlighted relationships before creating a solid feature.");
    const loops=kernel.buildContours(solved.sketch,{tolerance:Math.max(.05,Number(options.contourTolerance)||.35)});
    if(!loops.length)throw new Error("The sketch does not contain a closed profile. Close the endpoints before creating a solid feature.");
    const frame=normalizedFaceFrame(options);
    const start=Number.isFinite(Number(options.start))?Number(options.start):0;
    const end=Number.isFinite(Number(options.end))?Number(options.end):Math.max(.1,Number(options.depth)||8);
    const result=solidFromLoops(loops,frame,start,end,Number(options.draft)||0);
    if(!result||!result.polygons.length)throw new Error("The sketch profiles did not produce a valid closed solid.");
    return {solid:result,frame,solved,loops,start,end};
  }

  // Shared by the real feature and its preview, so the two can never disagree.
  function entitySketchTool(baseObject, options = {}) {
    const operation=["new_body","join","cut"].includes(options.operation)?options.operation:"new_body";
    const depth=Math.max(.1,Number(options.depth)||8),flip=options.flip_direction===true;
    const normal=Vector.from(options.normal||[0,1,0]).unit().times(flip?-1:1);
    const extent=["both","through"].includes(options.extent)?options.extent:"one";
    const draft=Number(options.draft)||0;
    if(Math.abs(draft)>60)throw new Error("Keep the draft angle between -60 and 60 degrees.");
    const {start,end}=extrusionSpan({operation,depth,extent,normal,center:Vector.from(options.center||[0,0,0]),openPlane:options.openPlane===true,base:extent==="through"&&baseObject?solidFromObject(baseObject):null});
    const tool=sketchProfileSolidFromEntities(Object.assign({},options,{normal:normal.toArray(),start,end,depth,draft}));
    return {tool,operation,depth,flip,extent,draft,start,end,normal};
  }

  // Plain triangles for drawing: the shape being added or removed, and the part.
  function extrusionPreview(baseObject, options = {}) {
    const {tool,operation,start,end,normal}=entitySketchTool(baseObject,options);
    const fan=solid=>solid.polygons.flatMap(poly=>poly.vertices.slice(2).map((vertex,i)=>[poly.vertices[0],poly.vertices[i+1],vertex].map(v=>v.pos.toArray())));
    const middle=[0,1].map(axis=>{const v=tool.loops.flat().map(p=>p[axis]);return (Math.min(...v)+Math.max(...v))/2;});
    const center=tool.frame.center.plus(tool.frame.u.times(middle[0])).plus(tool.frame.v.times(middle[1]));
    return {tool:fan(tool.solid),base:baseObject?fan(solidFromObject(baseObject)):[],center:center.toArray(),normal:normal.toArray(),reach:operation==="cut"&&options.extent!=="both"?start:end};
  }

  function entitySketchGeometry(baseObject, options = {}) {
    const {tool,operation,depth,flip,extent,draft,start,end}=entitySketchTool(baseObject,options);
    let solid=tool.solid;
    if(operation!=="new_body"){
      if(!baseObject)throw new Error("Select the source solid for this sketch feature.");
      const base=solidFromObject(baseObject);solid=operation==="cut"?base.subtract(tool.solid):base.union(tool.solid);
      if(!solid.polygons.length)throw new Error("The sketch operation removed all solid geometry. Adjust the profile or feature depth.");
    }
    const geometry=solidToCreatorGeometry(solid);
    return Object.assign({},geometry,{sketch:{
      operation,depth_mm:extent==="through"?end-start:depth,extent,draft_deg:draft,flip_direction:flip,entity_count:tool.solved.sketch.entities.length,constraint_count:tool.solved.sketch.constraints.length,
      constraint_status:tool.solved.status,degrees_of_freedom:tool.solved.degrees_of_freedom,closed_profiles:tool.loops.length,
      entities:JSON.parse(JSON.stringify(tool.solved.sketch.entities)),constraints:JSON.parse(JSON.stringify(tool.solved.sketch.constraints)),
      face_point_mm:tool.frame.center.toArray(),face_normal:tool.frame.normal.toArray(),face_u_axis:tool.frame.u.toArray(),face_v_axis:tool.frame.v.toArray()
    }});
  }

  function combineSolids(solids, mode) {
    if (!solids.length) throw new Error("No solid geometry was selected.");
    // Reject unknown operations instead of silently falling back to a union.
    if (!["union", "subtract", "intersect"].includes(mode)) throw new Error(`Unknown solid operation "${mode}". Use union, subtract, or intersect.`);
    let result = solids[0];
    if (mode === "subtract") {
      for (let i=1;i<solids.length;i+=1) result = result.subtract(solids[i]);
    } else if (mode === "intersect") {
      for (let i=1;i<solids.length;i+=1) result = result.intersect(solids[i]);
    } else {
      for (let i=1;i<solids.length;i+=1) result = result.union(solids[i]);
    }
    if (!result.polygons.length) throw new Error("The operation produced no remaining solid. Check the object positions and sizes.");
    return result;
  }

  function hashMesh(mesh) {
    let hash = 2166136261;
    const sample = [].concat(mesh.positions || [], mesh.indices || []);
    for (let i=0;i<sample.length;i+=1) {
      const text=String(Number(sample[i]).toFixed(5));
      for(let j=0;j<text.length;j+=1){hash^=text.charCodeAt(j);hash=Math.imul(hash,16777619);}
    }
    return (hash>>>0).toString(16).padStart(8,"0")+"-"+(mesh.positions?.length||0)+"-"+(mesh.indices?.length||0);
  }

  // BSP boolean results contain T-junctions: a vertex of one polygon lies in the
  // middle of a neighbouring polygon's edge. The mesh then has open edges even
  // though the solid is closed, and STL exports are flagged non-manifold. Insert
  // every such vertex into the edge it touches so neighbouring faces share
  // vertices exactly. Returns one vertex loop (arrays of [x,y,z]) per polygon.
  function resolveTJunctions(polygons) {
    const loops=polygons.filter(poly=>poly.vertices.length>=3).map(poly=>poly.vertices.map(vertex=>[vertex.pos.x,vertex.pos.y,vertex.pos.z]));
    const unique=new Map();
    for(const loop of loops)for(const p of loop){const key=p.map(v=>v.toFixed(7)).join(",");if(!unique.has(key))unique.set(key,p);}
    const points=Array.from(unique.values());
    if(points.length<3)return loops;
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(const p of points)for(let a=0;a<3;a+=1){min[a]=Math.min(min[a],p[a]);max[a]=Math.max(max[a],p[a]);}
    const diagonal=Math.hypot(max[0]-min[0],max[1]-min[1],max[2]-min[2])||1;
    const tolerance=Math.max(EPSILON*10,diagonal*1e-7);
    const cell=Math.max(diagonal/Math.max(1,Math.cbrt(points.length)),tolerance*4);
    const cellKey=(x,y,z)=>`${x},${y},${z}`,grid=new Map();
    for(const p of points){const key=cellKey(Math.floor((p[0]-min[0])/cell),Math.floor((p[1]-min[1])/cell),Math.floor((p[2]-min[2])/cell));if(!grid.has(key))grid.set(key,[]);grid.get(key).push(p);}
    const pointsOnEdge=(a,b)=>{
      const ab=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],lengthSq=ab[0]*ab[0]+ab[1]*ab[1]+ab[2]*ab[2];
      if(lengthSq<tolerance*tolerance)return[];
      const lo=[0,1,2].map(i=>Math.floor((Math.min(a[i],b[i])-tolerance-min[i])/cell)),hi=[0,1,2].map(i=>Math.floor((Math.max(a[i],b[i])+tolerance-min[i])/cell));
      const found=[];
      for(let x=lo[0];x<=hi[0];x+=1)for(let y=lo[1];y<=hi[1];y+=1)for(let z=lo[2];z<=hi[2];z+=1){
        for(const p of grid.get(cellKey(x,y,z))||[]){
          const ap=[p[0]-a[0],p[1]-a[1],p[2]-a[2]],t=(ap[0]*ab[0]+ap[1]*ab[1]+ap[2]*ab[2])/lengthSq;
          if(t<=1e-9||t>=1-1e-9)continue;
          const off=[ap[0]-ab[0]*t,ap[1]-ab[1]*t,ap[2]-ab[2]*t];
          if(Math.hypot(off[0],off[1],off[2])<=tolerance)found.push({p,t});
        }
      }
      found.sort((l,r)=>l.t-r.t);
      return found.map(entry=>entry.p);
    };
    return loops.map(loop=>{
      const out=[];
      for(let i=0;i<loop.length;i+=1){out.push(loop[i]);out.push(...pointsOnEdge(loop[i],loop[(i+1)%loop.length]));}
      return out;
    });
  }

  function faceMerge() {
    let module_=global.ContinuumFaceMerge;
    if(!module_&&typeof require==="function"){
      try{require("./face-merge.js");module_=global.ContinuumFaceMerge;}
      catch(_){}
    }
    return module_||null;
  }

  function solidToCreatorGeometry(solid, options = {}) {
    const positions=[],normals=[],indices=[];
    let vertexCount=0;
    const pushTriangle=(tri,normal)=>{for(const p of tri){positions.push(p[0],p[1],p[2]);normals.push(normal.x,normal.y,normal.z);indices.push(vertexCount++);}};
    const sourcePolygons=solid.polygons.filter(poly=>poly.vertices.length>=3);
    // Whole faces when they can be rebuilt sealed; otherwise the original pieces.
    const merged=options.merge===false?null:faceMerge()?.merge(sourcePolygons.map(poly=>({loop:poly.vertices.map(vertex=>vertex.pos.toArray()),normal:poly.plane.normal.toArray(),w:poly.plane.w})));
    if(merged)merged.triangles.forEach((ids,i)=>pushTriangle(ids.map(id=>merged.points[id]),Vector.from(merged.normals[i])));
    const loops=merged?[]:resolveTJunctions(sourcePolygons);
    if(!merged)sourcePolygons.forEach((poly,index)=>{
      const loop=loops[index],normal=poly.plane.normal;
      if(loop.length===poly.vertices.length){
        // Untouched convex polygon: a simple fan from its first vertex.
        for(let i=1;i<loop.length-1;i+=1)pushTriangle([loop[0],loop[i],loop[i+1]],normal);
        return;
      }
      // Edges gained collinear vertices, so a corner fan would create
      // zero-area slivers. Fan from the centroid instead; it is interior to the
      // convex polygon, so every triangle keeps positive area and the original
      // winding.
      const center=[0,1,2].map(axis=>loop.reduce((sum,p)=>sum+p[axis],0)/loop.length);
      for(let i=0;i<loop.length;i+=1)pushTriangle([center,loop[i],loop[(i+1)%loop.length]],normal);
    });
    if(!positions.length)throw new Error("The modeling result contains no renderable surface.");
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<positions.length;i+=3){for(let a=0;a<3;a+=1){min[a]=Math.min(min[a],positions[i+a]);max[a]=Math.max(max[a],positions[i+a]);}}
    const center=min.map((value,a)=>(value+max[a])/2);
    const dimensions=min.map((value,a)=>Math.max(.1,max[a]-value));
    const normalized=positions.map((value,index)=>(value-center[index%3])/dimensions[index%3]);
    const mesh={positions:normalized,normals,indices,bounds:{min:[-.5,-.5,-.5],max:[.5,.5,.5]}};
    return { mesh, mesh_hash:hashMesh(mesh), position:center, rotation:[0,0,0], dimensions, triangle_count:indices.length/3, world_bounds:{min,max} };
  }

  function combineObjects(objects, mode = "union") {
    if(!Array.isArray(objects)||objects.length<(mode==="union"?2:2))throw new Error("Select at least two creator objects for this operation.");
    objects=solidObjects(objects);
    if(objects.length<2)throw new Error("Select at least two solid objects; cameras and lights cannot be combined.");
    const solids=objects.map(solidFromObject);
    return solidToCreatorGeometry(combineSolids(solids,mode));
  }

  function sketchGeometry(options = {}) { return solidToCreatorGeometry(extrudeProfile(options)); }

  function holeGeometry(baseObject, options = {}) {
    if(!baseObject)throw new Error("Select the solid that should receive the hole.");
    const diameter=Math.max(.1,Number(options.diameter)||6);
    const depth=Math.max(.1,Number(options.depth)||Math.max(...(baseObject.dimensions||[20,20,20]))*1.25);
    const axis=["x","y","z"].includes(options.axis)?options.axis:"y";
    const position=(options.position||baseObject.position||[0,0,0]).map(value=>Number(value)||0);
    const rotation=axis==="x"?[0,0,90]:axis==="z"?[90,0,0]:[0,0,0];
    const dimensions=axis==="x"?[diameter,depth,diameter]:axis==="z"?[diameter,depth,diameter]:[diameter,depth,diameter];
    const cutter=transformSolid(cylinderSolid(36),{position,rotation,dimensions});
    const base=solidFromObject(baseObject);
    let tool=cutter;
    // A screw head sits in a cone (countersink) or a wider flat pocket
    // (counterbore) cut from the face the hole enters.
    const head=options.head;
    if(head&&(head.type==="countersink"||head.type==="counterbore")&&Number(head.diameter)>diameter){
      const k={x:0,y:1,z:2}[axis],flip=options.from==="low";
      const ends=[Infinity,-Infinity];
      for(const face of base.toPolygons())for(const vertex of face.vertices){const v=vertex.pos.toArray?.()||[vertex.pos.x,vertex.pos.y,vertex.pos.z];ends[0]=Math.min(ends[0],v[k]);ends[1]=Math.max(ends[1],v[k]);}
      const sink=head.type==="countersink",wide=Number(head.diameter),lift=.02,sign=flip?-1:1;
      const height=Math.max(.05,sink?(wide-diameter)/2/Math.tan((Number(head.angle)||90)*Math.PI/360):Number(head.depth)||3);
      const surface=sign*(flip?ends[0]:ends[1]),start=Math.min(sign*position[k]-depth/2,surface-height-.5);
      // One revolved tool for the bore and the head, so no two cutters share a face.
      const rings=[[start,diameter/2],[surface-height,diameter/2],...(sink?[]:[[surface-height,wide/2]]),[surface+lift,wide/2+(sink?lift*(wide-diameter)/2/height:0)]];
      const segments=36,ring=([along,radius])=>Array.from({length:segments},(_,i)=>{const t=i/segments*Math.PI*2,p=position.slice();p[k]=sign*along;p[(k+1)%3]+=Math.cos(t)*radius;p[(k+2)%3]+=Math.sin(t)*radius;return p;});
      const loops=rings.map(ring),faces=[],face=points=>faces.push(polygon(flip?points.slice().reverse():points));
      face(loops[0].slice().reverse());face(loops[loops.length-1]);
      for(let row=1;row<loops.length;row+=1)for(let i=0;i<segments;i+=1){const j=(i+1)%segments,low=loops[row-1],high=loops[row];face([low[i],low[j],high[j],high[i]]);}
      tool=new Solid(faces);
    }
    return solidToCreatorGeometry(base.subtract(tool));
  }

  function sceneSolid(scene) {
    const visible=solidObjects(scene).filter(item=>item.visible!==false);
    const adds=visible.filter(item=>item.operation!=="subtract");
    const cuts=visible.filter(item=>item.operation==="subtract");
    if(!adds.length)throw new Error("There are no visible additive solids to export.");
    let result=solidFromObject(adds[0]);
    for(let i=1;i<adds.length;i+=1)result=result.union(solidFromObject(adds[i]));
    for(const cut of cuts)result=result.subtract(solidFromObject(cut));
    return result;
  }

  function sceneGeometry(scene) { return solidToCreatorGeometry(sceneSolid(scene)); }

  function drawingProfileGeometry(points, options = {}) {
    const cleaned = [];
    for (const value of points || []) {
      if (!Array.isArray(value) || value.length < 2) continue;
      const point = [Number(value[0]), Number(value[1])];
      if (!point.every(Number.isFinite)) continue;
      const previous = cleaned[cleaned.length - 1];
      if (!previous || Math.hypot(point[0] - previous[0], point[1] - previous[1]) > EPSILON) cleaned.push(point);
    }
    if (cleaned.length > 2 && Math.hypot(
      cleaned[0][0] - cleaned[cleaned.length - 1][0],
      cleaned[0][1] - cleaned[cleaned.length - 1][1]
    ) <= EPSILON) cleaned.pop();
    if (cleaned.length < 3) throw new Error("A Drawing-to-3D profile needs at least three distinct points.");
    const depth = Math.max(.1, Number(options.depth) || 8);
    const frame = normalizedFaceFrame({
      center:options.center || [0,0,0],
      normal:options.normal || [0,1,0],
      uAxis:options.uAxis || [1,0,0]
    });
    const solid = extrudeSketchLoop(cleaned, frame, 0, depth);
    const geometry = solidToCreatorGeometry(solid);
    return Object.assign({}, geometry, {
      drawing_profile: {
        point_count:cleaned.length,
        depth_mm:depth,
        closed:true
      }
    });
  }

  function trianglesToCreatorGeometry(triangles) {
    if (!Array.isArray(triangles) || !triangles.length) throw new Error("The imported model contains no triangle surfaces.");
    const positions = [], normals = [], indices = [];
    const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity];
    let vertexCount = 0;
    for (const triangle of triangles) {
      if (!Array.isArray(triangle) || triangle.length !== 3) continue;
      const points = triangle.map(point => (point || []).slice(0,3).map(Number));
      if (points.some(point => point.length !== 3 || point.some(value => !Number.isFinite(value)))) continue;
      const ab = points[1].map((value,index) => value - points[0][index]);
      const ac = points[2].map((value,index) => value - points[0][index]);
      const normal = [
        ab[1]*ac[2]-ab[2]*ac[1],
        ab[2]*ac[0]-ab[0]*ac[2],
        ab[0]*ac[1]-ab[1]*ac[0]
      ];
      const magnitude = Math.hypot(...normal);
      if (magnitude <= EPSILON) continue;
      const unit = normal.map(value => value / magnitude);
      for (const point of points) {
        positions.push(...point); normals.push(...unit); indices.push(vertexCount++);
        for (let axis=0;axis<3;axis+=1) {
          min[axis] = Math.min(min[axis], point[axis]);
          max[axis] = Math.max(max[axis], point[axis]);
        }
      }
    }
    if (!indices.length) throw new Error("The imported model contains no valid non-degenerate triangles.");
    const center = min.map((value,axis) => (value + max[axis]) / 2);
    const dimensions = min.map((value,axis) => Math.max(.0001, max[axis] - value));
    const normalized = positions.map((value,index) => (value - center[index%3]) / dimensions[index%3]);
    const mesh = { positions:normalized, normals, indices, bounds:{min:[-.5,-.5,-.5],max:[.5,.5,.5]} };
    return {
      mesh,
      mesh_hash:hashMesh(mesh),
      position:center,
      rotation:[0,0,0],
      dimensions,
      triangle_count:indices.length/3,
      world_bounds:{min,max}
    };
  }

  function trianglesFromObjects(objects) {
    const triangles = [];
    for (const object of objects || []) {
      if (!object || object.visible === false || isRig(object)) continue;
      const solid = solidFromObject(object);
      for (const poly of solid.polygons) {
        if (!poly || poly.vertices.length < 3) continue;
        for (let index=1;index<poly.vertices.length-1;index+=1) {
          triangles.push([
            poly.vertices[0].pos.toArray(),
            poly.vertices[index].pos.toArray(),
            poly.vertices[index+1].pos.toArray()
          ]);
        }
      }
    }
    return triangles;
  }

  function creatorGeometryFromMesh(mesh) {
    if (!mesh || !Array.isArray(mesh.positions) || !Array.isArray(mesh.indices)) {
      throw new Error("The generated projection is missing local mesh geometry.");
    }
    const triangles = [];
    for (let index=0;index+2<mesh.indices.length;index+=3) {
      triangles.push([0,1,2].map(offset => {
        const vertex = Number(mesh.indices[index+offset]);
        return [
          Number(mesh.positions[vertex*3] || 0),
          Number(mesh.positions[vertex*3+1] || 0),
          Number(mesh.positions[vertex*3+2] || 0)
        ];
      }));
    }
    return trianglesToCreatorGeometry(triangles);
  }

  function splitTriangleComponents(triangles) {
    const count = triangles.length;
    if (count < 2) return [triangles];
    const parent = new Int32Array(count);
    const rank = new Uint8Array(count);
    for (let index=0;index<count;index+=1) parent[index]=index;
    const find = value => {
      let root=value;
      while(parent[root]!==root)root=parent[root];
      while(parent[value]!==value){const next=parent[value];parent[value]=root;value=next;}
      return root;
    };
    const union = (left,right) => {
      left=find(left);right=find(right);if(left===right)return;
      if(rank[left]<rank[right])parent[left]=right;
      else if(rank[left]>rank[right])parent[right]=left;
      else {parent[right]=left;rank[left]+=1;}
    };
    const owners = new Map();
    const keyOf = point => point.map(value => Math.round(Number(value)*100000)).join(",");
    for (let index=0;index<count;index+=1) {
      for (const point of triangles[index]) {
        const key=keyOf(point),owner=owners.get(key);
        if(owner==null)owners.set(key,index);else union(index,owner);
      }
    }
    const groups = new Map();
    for (let index=0;index<count;index+=1) {
      const root=find(index);
      if(!groups.has(root))groups.set(root,[]);
      groups.get(root).push(triangles[index]);
    }
    const sorted=Array.from(groups.values()).sort((left,right)=>right.length-left.length);
    if(sorted.length<2)return [triangles];
    return sorted;
  }

  function parseBinaryStl(buffer) {
    const view = new DataView(buffer);
    if (view.byteLength < 84) return null;
    const count = view.getUint32(80, true);
    if (!count || 84 + count * 50 > view.byteLength) return null;
    const triangles = [];
    let offset = 84;
    for (let index=0;index<count;index+=1) {
      offset += 12;
      const triangle = [];
      for (let vertex=0;vertex<3;vertex+=1) {
        triangle.push([
          view.getFloat32(offset,true),
          view.getFloat32(offset+4,true),
          view.getFloat32(offset+8,true)
        ]);
        offset += 12;
      }
      offset += 2;
      triangles.push(triangle);
    }
    return triangles;
  }

  function parseAsciiStl(text) {
    const values = [];
    const pattern = /\bvertex\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/ig;
    let match;
    while ((match = pattern.exec(String(text || "")))) values.push([Number(match[1]),Number(match[2]),Number(match[3])]);
    const triangles = [];
    for (let index=0;index+2<values.length;index+=3) triangles.push([values[index],values[index+1],values[index+2]]);
    return triangles;
  }

  function parseObj(text) {
    const vertices = [], triangles = [];
    for (const raw of String(text || "").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const parts = line.split(/\s+/);
      if (parts[0] === "v" && parts.length >= 4) {
        const point = parts.slice(1,4).map(Number);
        if (point.every(Number.isFinite)) vertices.push(point);
      } else if (parts[0] === "f" && parts.length >= 4) {
        const face = parts.slice(1).map(token => {
          const value = Number(String(token).split("/")[0]);
          return value < 0 ? vertices.length + value : value - 1;
        }).filter(index => Number.isInteger(index) && index >= 0 && index < vertices.length);
        for (let index=1;index+1<face.length;index+=1) triangles.push([
          vertices[face[0]], vertices[face[index]], vertices[face[index+1]]
        ]);
      }
    }
    return triangles;
  }

  // PLY (the usual 3D scanner format): ASCII and binary, either byte order.
  // Only positions and faces are read; colours and normals are skipped.
  function parsePly(buffer) {
    const bytes=new Uint8Array(buffer);
    const head=new TextDecoder("latin1").decode(bytes.subarray(0,Math.min(bytes.length,65536)));
    const marker=head.match(/end_header\r?\n/);
    if(!/^ply\r?\n/.test(head)||!marker)throw new Error("This PLY file has no readable header.");
    const header=head.slice(0,marker.index),bodyStart=marker.index+marker[0].length;
    const format=(header.match(/^format\s+(\S+)/m)||[])[1];
    if(!["ascii","binary_little_endian","binary_big_endian"].includes(format))throw new Error("This PLY format is not supported.");
    const SIZE={char:1,uchar:1,int8:1,uint8:1,short:2,ushort:2,int16:2,uint16:2,int:4,uint:4,int32:4,uint32:4,float:4,float32:4,double:8,float64:8};
    const elements=[];
    for(const line of header.split(/\r?\n/)){
      const word=line.trim().split(/\s+/);
      if(word[0]==="element")elements.push({name:word[1],count:Number(word[2]),props:[]});
      else if(word[0]==="property"&&elements.length){
        const list=word[1]==="list",types=list?[word[2],word[3]]:[word[1]];
        if(types.some(type=>!SIZE[type]))throw new Error("This PLY file uses a number type Continuum does not know.");
        elements[elements.length-1].props.push({list,types,name:word[word.length-1]});
      }
    }
    if(elements.some(e=>!Number.isInteger(e.count)||e.count<0||e.count>2e7))throw new Error("This PLY file is damaged or too large.");
    let next;
    if(format==="ascii"){
      const words=new TextDecoder("latin1").decode(bytes.subarray(bodyStart)).split(/\s+/);let at=words[0]===""?1:0;
      next=()=>{if(at>=words.length)throw new Error("This PLY file ends too early.");return Number(words[at++]);};
    } else {
      const view=new DataView(buffer),little=format==="binary_little_endian";let at=bodyStart;
      next=type=>{
        const size=SIZE[type];if(at+size>bytes.length)throw new Error("This PLY file ends too early.");
        let value;
        if(type==="float"||type==="float32")value=view.getFloat32(at,little);else if(size===8)value=view.getFloat64(at,little);
        else if(type==="char"||type==="int8")value=view.getInt8(at);else if(size===1)value=view.getUint8(at);
        else if(type==="short"||type==="int16")value=view.getInt16(at,little);else if(size===2)value=view.getUint16(at,little);
        else if(type==="int"||type==="int32")value=view.getInt32(at,little);else value=view.getUint32(at,little);
        at+=size;return value;
      };
    }
    const points=[],triangles=[];
    for(const element of elements)for(let i=0;i<element.count;i+=1){
      const point=[0,0,0];
      for(const prop of element.props){
        if(!prop.list){const value=next(prop.types[0]);const axis=element.name==="vertex"?"xyz".indexOf(prop.name):-1;if(axis>=0&&prop.name.length===1)point[axis]=value;continue;}
        const count=next(prop.types[0]),ids=[];
        if(!(count>=0&&count<=100000))throw new Error("This PLY file is damaged.");
        for(let k=0;k<count;k+=1)ids.push(next(prop.types[1]));
        if(element.name==="face"&&/^vertex_(index|indices)$/.test(prop.name))for(let k=1;k+1<ids.length;k+=1){const t=[points[ids[0]],points[ids[k]],points[ids[k+1]]];if(t.every(Boolean))triangles.push(t);}
      }
      if(element.name==="vertex"){if(!point.every(Number.isFinite))throw new Error("This PLY file has a point that is not a number.");points.push(point);}
    }
    if(!triangles.length)throw new Error(points.length?"This scan is only loose points, with no surface yet. In your scanner's software, export it as a mesh and open that.":"This PLY file is empty.");
    return {header,triangles};
  }

  function declaredUpAxis(text) {
    const source=String(text||"");
    const patterns=[/\bup[_ -]?axis\s*[:=]?\s*([xyz])\b/i,/\baxis[_ -]?up\s*[:=]?\s*([xyz])\b/i,/\b([xyz])\s*[- ]?up\b/i];
    for(const pattern of patterns){const match=source.match(pattern);if(match)return String(match[1]).toLowerCase();}
    return null;
  }

  function triangleSpans(triangles) {
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(const triangle of triangles||[])for(const point of triangle||[])for(let axis=0;axis<3;axis+=1){const value=Number(point?.[axis]);if(!Number.isFinite(value))continue;min[axis]=Math.min(min[axis],value);max[axis]=Math.max(max[axis],value);}
    const spans=min.map((value,axis)=>Number.isFinite(value)&&Number.isFinite(max[axis])?Math.max(0,max[axis]-value):0);
    return{min,max,spans};
  }

  function resolveSourceUpAxis(triangles,requested="auto",declared=null) {
    const choice=String(requested||"auto").toLowerCase();
    if(["x","y","z"].includes(choice))return{axis:choice,reason:"owner-selected",confidence:1};
    if(["x","y","z"].includes(declared))return{axis:declared,reason:"file-declared",confidence:1};
    const spans=triangleSpans(triangles).spans,x=spans[0],y=spans[1],z=spans[2],other=Math.max(x,y,1e-9);
    if(z>other*1.35)return{axis:"z",reason:"auto-dominant-z-height",confidence:Math.min(1,z/other/2)};
    return{axis:"y",reason:x>Math.max(y,z)*1.35?"auto-preserve-y-for-long-horizontal-model":"auto-y-up-or-ambiguous",confidence:y>Math.max(x,z)*1.20?Math.min(1,y/Math.max(x,z,1e-9)/2):.5};
  }

  function orientPointToYUp(point,sourceUpAxis) {
    const x=Number(point?.[0])||0,y=Number(point?.[1])||0,z=Number(point?.[2])||0;
    if(sourceUpAxis==="z")return[x,z,-y];
    if(sourceUpAxis==="x")return[-y,x,z];
    return[x,y,z];
  }

  function orientTrianglesToYUp(triangles,options={},declared=null) {
    const resolution=resolveSourceUpAxis(triangles,options.sourceUpAxis,declared),oriented=(triangles||[]).map(triangle=>triangle.map(point=>orientPointToYUp(point,resolution.axis))),ground=options.ground!==false;
    let groundOffset=0;if(ground&&oriented.length){const bounds=triangleSpans(oriented);if(Number.isFinite(bounds.min[1])){groundOffset=-bounds.min[1];for(const triangle of oriented)for(const point of triangle)point[1]+=groundOffset;}}
    return{triangles:oriented,source_up_axis:resolution.axis,workspace_up_axis:"y",axis_transform_applied:resolution.axis!=="y",axis_detection_reason:resolution.reason,axis_detection_confidence:resolution.confidence,ground_applied:ground,ground_offset:groundOffset};
  }

  function importModel(fileName, arrayBuffer, options={}) {
    const name = String(fileName || "").toLowerCase();
    if (!(arrayBuffer instanceof ArrayBuffer)) throw new Error("Continuum could not read the selected model bytes.");
    let triangles = [];
    let format = "";
    let sourceText = "";
    if (name.endsWith(".stl")) {
      format = "stl";
      sourceText = new TextDecoder("utf-8").decode(arrayBuffer);
      triangles = parseBinaryStl(arrayBuffer) || parseAsciiStl(sourceText);
    } else if (name.endsWith(".obj")) {
      format = "obj";
      sourceText = new TextDecoder("utf-8").decode(arrayBuffer);
      triangles = parseObj(sourceText);
    } else if (name.endsWith(".ply")) {
      format = "ply";
      const ply = parsePly(arrayBuffer);
      sourceText = ply.header;
      triangles = ply.triangles;
    } else {
      throw new Error("Choose an STL, OBJ or PLY model.");
    }
    const orientation=orientTrianglesToYUp(triangles,options,declaredUpAxis(sourceText));
    triangles=orientation.triangles;
    const geometry = trianglesToCreatorGeometry(triangles);
    const componentTriangles = splitTriangleComponents(triangles);
    geometry.components = componentTriangles.length > 1
      ? componentTriangles.map(component => trianglesToCreatorGeometry(component))
      : [];
    geometry.import = {
      format,
      triangle_count:geometry.triangle_count,
      disconnected_component_count:geometry.components.length || 1,
      source_up_axis:orientation.source_up_axis,
      workspace_up_axis:orientation.workspace_up_axis,
      axis_transform_applied:orientation.axis_transform_applied,
      axis_detection_reason:orientation.axis_detection_reason,
      axis_detection_confidence:orientation.axis_detection_confidence,
      ground_applied:orientation.ground_applied,
      ground_offset:orientation.ground_offset
    };
    return geometry;
  }

  // CONTINUUM_WATERTIGHT_EXPORT_R1
  // BSP CSG leaves T-junctions where a cut or join splits one face's edge but not its
  // neighbour's. Slicers and print services can reject such meshes as non-manifold.
  // Every STL/OBJ export now resolves T-junctions first; volume and shape are unchanged.
  function v3sub(a,b){return [a[0]-b[0],a[1]-b[1],a[2]-b[2]];}
  function v3cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
  function v3dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
  function v3len(a){return Math.sqrt(v3dot(a,a));}
  function round6(value){return Math.round(Number(value)*1e6)/1e6;}

  function worldTrianglesFromGeometry(geometry) {
    const mesh=geometry.mesh||geometry;const position=geometry.position||[0,0,0];const dimensions=geometry.dimensions||[1,1,1];const out=[];
    for(let index=0;index+2<mesh.indices.length;index+=3){
      const triangle=[];
      for(let offset=0;offset<3;offset+=1){const vertex=Number(mesh.indices[index+offset]);triangle.push([0,1,2].map(axis=>round6(Number(mesh.positions[vertex*3+axis]||0)*Number(dimensions[axis]||1)+Number(position[axis]||0))));}
      if(v3len(v3cross(v3sub(triangle[1],triangle[0]),v3sub(triangle[2],triangle[0])))>0.000001)out.push(triangle);
    }
    return out;
  }

  // Deterministic T-junction repair (continuum.deterministic-t-junction-repair.v1), shared with
  // the Adaptive Mount engine. A uniform grid limits each edge to nearby points; the accepted
  // points and their order are identical to checking every point.
  function repairTJunctions(triangles) {
    const tolerance=0.00002;const points=[];const seen=new Map();
    for(const triangle of triangles)for(const point of triangle){const key=point.map(value=>Number(value).toFixed(6)).join(",");if(!seen.has(key)){seen.set(key,points.length);points.push(point);}}
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(const point of points)for(let axis=0;axis<3;axis+=1){lo[axis]=Math.min(lo[axis],point[axis]);hi[axis]=Math.max(hi[axis],point[axis]);}
    const span=Math.max(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2],1e-9);
    const cell=Math.max(span/Math.max(1,Math.cbrt(points.length)),tolerance*4);
    const cellOf=value=>value.map((v,axis)=>Math.floor((v-lo[axis])/cell));
    const grid=new Map();
    points.forEach((point,index)=>{const c=cellOf(point);const key=c.join(",");if(!grid.has(key))grid.set(key,[]);grid.get(key).push(index);});
    function pointsBetween(a,b){
      const ab=v3sub(b,a);const denominator=v3dot(ab,ab);const length=Math.sqrt(denominator);
      if(length<tolerance)return [];
      const minimum=a.map((value,axis)=>Math.min(value,b[axis])-tolerance);const maximum=a.map((value,axis)=>Math.max(value,b[axis])+tolerance);
      const c0=cellOf(minimum),c1=cellOf(maximum);const candidates=[];
      for(let x=c0[0];x<=c1[0];x+=1)for(let y=c0[1];y<=c1[1];y+=1)for(let z=c0[2];z<=c1[2];z+=1){const bucket=grid.get(x+","+y+","+z);if(bucket)for(const i of bucket)candidates.push(i);}
      candidates.sort((l,r)=>l-r);
      const matches=[];
      for(const i of candidates){
        const point=points[i];
        if(point[0]<minimum[0]||point[0]>maximum[0]||point[1]<minimum[1]||point[1]>maximum[1]||point[2]<minimum[2]||point[2]>maximum[2])continue;
        const ap=v3sub(point,a);const where=v3dot(ap,ab)/denominator;
        if(where<=tolerance||where>=1-tolerance)continue;
        if(v3len(v3cross(ab,ap))/length<=tolerance)matches.push({point,position:where});
      }
      matches.sort((l,r)=>l.position-r.position);
      return matches.map(match=>match.point);
    }
    const repaired=[];let splitSourceTriangles=0;let insertedEdgeVertices=0;
    for(const triangle of triangles){
      const boundary=[];
      for(let edge=0;edge<3;edge+=1){const startPoint=triangle[edge];const endPoint=triangle[(edge+1)%3];boundary.push(startPoint);const middle=pointsBetween(startPoint,endPoint);insertedEdgeVertices+=middle.length;boundary.push(...middle);}
      if(boundary.length===3){repaired.push(triangle);continue;}
      splitSourceTriangles+=1;
      const center=[0,1,2].map(axis=>(triangle[0][axis]+triangle[1][axis]+triangle[2][axis])/3);
      const originalNormal=v3cross(v3sub(triangle[1],triangle[0]),v3sub(triangle[2],triangle[0]));
      for(let index=0;index<boundary.length;index+=1){
        const first=boundary[index];const second=boundary[(index+1)%boundary.length];let next=[center,first,second];
        const normal=v3cross(v3sub(first,center),v3sub(second,center));
        if(v3dot(normal,originalNormal)<0)next=[center,second,first];
        if(v3len(normal)>0.00000001)repaired.push(next);
      }
    }
    return {triangles:repaired,summary:{method:"continuum.deterministic-t-junction-repair.v1",tolerance_mm:tolerance,raw_triangle_count:triangles.length,repaired_triangle_count:repaired.length,split_source_triangle_count:splitSourceTriangles,inserted_edge_vertex_uses:insertedEdgeVertices}};
  }

  // Edge audit after repair: every edge must be shared by exactly two triangles.
  function meshIntegrity(triangles) {
    const key=point=>point.map(value=>Number(value).toFixed(6)).join(",");const edges=new Map();
    for(const triangle of triangles)for(let i=0;i<3;i+=1){const a=triangle[i],b=triangle[(i+1)%3];const ka=key(a),kb=key(b);const k=ka<kb?ka+"|"+kb:kb+"|"+ka;const record=edges.get(k)||{count:0,length:Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])};record.count+=1;edges.set(k,record);}
    let open=0,nonManifold=0,largestGap=0;
    for(const record of edges.values()){if(record.count===1){open+=1;largestGap=Math.max(largestGap,record.length);}else if(record.count>2)nonManifold+=1;}
    return {watertight:open===0&&nonManifold===0,open_edges:open,non_manifold_edges:nonManifold,largest_open_edge_mm:Math.round(largestGap*1e6)/1e6};
  }

  // Merge vertices closer than `tolerance` (mm), the way slicers close BSP
  // micro-gaps, and drop triangles that collapse. Clusters are formed on a
  // hash grid; each vertex snaps to the first vertex seen within tolerance.
  function weldTriangles(triangles, tolerance = 0.005) {
    const cell=tolerance*2,grid=new Map(),reps=[];
    const keyOf=(x,y,z)=>`${x},${y},${z}`;
    const snap=point=>{
      const c=point.map(v=>Math.floor(v/cell));
      for(let dx=-1;dx<=1;dx+=1)for(let dy=-1;dy<=1;dy+=1)for(let dz=-1;dz<=1;dz+=1){
        for(const index of grid.get(keyOf(c[0]+dx,c[1]+dy,c[2]+dz))||[]){const r=reps[index];if(Math.hypot(r[0]-point[0],r[1]-point[1],r[2]-point[2])<=tolerance)return r;}
      }
      const k=keyOf(c[0],c[1],c[2]);if(!grid.has(k))grid.set(k,[]);grid.get(k).push(reps.length);reps.push(point);return point;
    };
    const out=[];
    for(const triangle of triangles){
      const t=triangle.map(snap);
      if(t[0]===t[1]||t[1]===t[2]||t[0]===t[2])continue;
      out.push(t.map(p=>p.slice()));
    }
    return out;
  }

  function signedVolume(triangles){let v=0;for(const [a,b,c] of triangles)v+=(a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;return v;}

  function watertightTriangles(geometry) {
    const raw=worldTrianglesFromGeometry(geometry),sealed=meshIntegrity(raw);
    // Already closed (whole faces from face-merge.js): repairing could only add splinters.
    if(sealed.watertight)return {triangles:raw,integrity:sealed,summary:{method:"continuum.already-sealed.v1",raw_triangle_count:raw.length,repaired_triangle_count:raw.length,split_source_triangle_count:0,inserted_edge_vertex_uses:0}};
    const result=repairTJunctions(raw);
    result.integrity=meshIntegrity(result.triangles);
    if(!result.integrity.watertight&&result.integrity.largest_open_edge_mm<=0.01){
      // Close sub-0.01 mm BSP micro-gaps by welding; keep the result only if it
      // actually seals more edges and leaves the enclosed volume unchanged.
      const welded=weldTriangles(result.triangles,0.005),integrity=meshIntegrity(welded);
      const before=signedVolume(result.triangles),after=signedVolume(welded);
      if(integrity.open_edges<result.integrity.open_edges&&integrity.non_manifold_edges<=result.integrity.non_manifold_edges&&Math.abs(after-before)<=Math.max(1e-6,Math.abs(before)*1e-6)){
        result.triangles=welded;result.integrity=integrity;
        result.summary=Object.assign({},result.summary,{micro_gap_weld_mm:0.005,micro_gap_welded:true});
      }
    }
    return result;
  }

  function exportIntegrity(geometry) { return watertightTriangles(geometry).integrity; }

  function faceNormal(triangle){const n=v3cross(v3sub(triangle[1],triangle[0]),v3sub(triangle[2],triangle[0]));const l=v3len(n)||1;return [n[0]/l,n[1]/l,n[2]/l];}

  function exportTriangles(geometry, zUp) {
    const triangles=watertightTriangles(geometry).triangles;
    // (x, y, z) -> (x, -z, y): a rotation, so faces stay outward and nothing mirrors.
    return zUp?triangles.map(triangle=>triangle.map(p=>[p[0],p[2]===0?0:-p[2],p[1]])):triangles;
  }

  function binaryStlFromGeometry(geometry, name = "Continuum Model", options = {}) {
    // Up axis defaults to Z: slicers and printers stand a part on X/Y. The label
    // goes first so a long project name can never push it out of the 80 bytes.
    const zUp=options.upAxis!=="y";
    const triangles=exportTriangles(geometry,zUp);
    const buffer=new ArrayBuffer(84+triangles.length*50);const view=new DataView(buffer);const header=new Uint8Array(buffer,0,80);
    const text=((zUp?"Z-up":"Y-up")+" mm Continuum "+String(name)).slice(0,80);for(let i=0;i<text.length;i+=1)header[i]=text.charCodeAt(i)&255;
    view.setUint32(80,triangles.length,true);let offset=84;
    for(const triangle of triangles){
      for(const value of faceNormal(triangle)){view.setFloat32(offset,value,true);offset+=4;}
      for(const point of triangle)for(let a=0;a<3;a+=1){view.setFloat32(offset,point[a],true);offset+=4;}
      view.setUint16(offset,0,true);offset+=2;
    }
    return buffer;
  }

  function objFromGeometry(geometry, name = "Continuum Model", options = {}) {
    const zUp=options.upAxis!=="y";
    const triangles=exportTriangles(geometry,zUp);
    const lines=["# Continuum model export (watertight, millimetres)","# up axis: "+(zUp?"z":"y"),"o "+String(name||"Continuum_Model").replace(/\s+/g,"_")];
    const index=new Map();const faces=[];
    const vertexId=point=>{const key=point.map(value=>Number(value).toFixed(6)).join(" ");if(!index.has(key)){index.set(key,index.size+1);lines.push("v "+key);}return index.get(key);};
    triangles.forEach(triangle=>faces.push([triangle.map(vertexId),faceNormal(triangle)]));
    faces.forEach(([,normal])=>lines.push("vn "+normal.map(value=>value.toFixed(6)).join(" ")));
    faces.forEach(([ids],face)=>lines.push("f "+ids.map(id=>id+"//"+(face+1)).join(" ")));
    return lines.join("\n") + "\n";
  }

  // Clearance hole, countersunk head and cap-head pocket for common metric and
  // US screws, in millimetres: [hole, countersink head, cap head, cap depth].
  const SCREW_SIZES={m2:[2.4,4.4,4.4,2.2],m2_5:[2.9,5.5,5.5,2.7],m3:[3.4,6.6,6.5,3.3],m4:[4.5,9,8,4.4],m5:[5.5,11,10,5.4],m6:[6.6,13,11,6.5],m8:[9,17,15,8.6],m10:[11,21,18,10.8],n4:[3.3,6.3,5.6,3.2],n6:[3.9,7.7,7,3.9],n8:[4.5,9.1,8.3,4.6],n10:[5.1,10.5,9.5,5.3],q20:[6.8,13.8,11.2,6.9]};
  const API={SCREW_SIZES,edgedPrimitiveMesh,maxEdgeSize,edgeSpec,EDGED_PRIMITIVES,worldPoint:(point,transform)=>transformPoint(Vector.from(point),transform).toArray(),solidFromLoops,loopsGeometry,isRig,solidObjects,repairTJunctions,watertightTriangles,meshIntegrity,exportIntegrity,worldTrianglesFromGeometry,Vector,Vertex,Plane,Polygon,Node,Solid,solidFromObject,combineObjects,sketchGeometry,faceSketchGeometry,entitySketchGeometry,extrusionPreview,insetLoop,parsePly,solveSketchConstraints,holeGeometry,sceneGeometry,drawingProfileGeometry,trianglesFromObjects,creatorGeometryFromMesh,importModel,binaryStlFromGeometry,objFromGeometry,hashMesh,declaredUpAxis,triangleSpans,resolveSourceUpAxis,orientPointToYUp,orientTrianglesToYUp};
  global.ContinuumCSG=API;
  if(typeof module!=="undefined"&&module.exports)module.exports=API;
})(typeof window!=="undefined"?window:globalThis);
