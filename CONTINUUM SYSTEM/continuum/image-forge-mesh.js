(function (global) {
  "use strict";
  // Image Forge mesh generation: turns masks and reconstructed stations into triangle meshes, plus STL export.

  // Shared parts load first in the browser (script order) or via require in Node tests.
  const parts = global.ContinuumImageForgeParts || {};
  if (!parts.analysis && typeof require === "function") {
    require("./image-forge-analysis");
  }
  const { clamp, boxBlur, sobel, resampleField, distanceTransform, profileSpan } = (global.ContinuumImageForgeParts || {}).analysis;

  class MeshBuilder {
    constructor() {
      this.positions = [];
      this.normals = [];
      this.indices = [];
      this.bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    }

    addVertex(position, normal) {
      const index = this.positions.length / 3;
      this.positions.push(position[0], position[1], position[2]);
      this.normals.push(normal[0], normal[1], normal[2]);
      for (let axis = 0; axis < 3; axis += 1) {
        this.bounds.min[axis] = Math.min(this.bounds.min[axis], position[axis]);
        this.bounds.max[axis] = Math.max(this.bounds.max[axis], position[axis]);
      }
      return index;
    }

    addQuad(a, b, c, d, normal) {
      const base = this.positions.length / 3;
      this.addVertex(a, normal);
      this.addVertex(b, normal);
      this.addVertex(c, normal);
      this.addVertex(d, normal);
      this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    addBox(cx, cy, cz, sx, sy, sz) {
      if (!(sx > 0 && sy > 0 && sz > 0)) return;
      const x0 = cx - sx / 2, x1 = cx + sx / 2;
      const y0 = cy - sy / 2, y1 = cy + sy / 2;
      const z0 = cz - sz / 2, z1 = cz + sz / 2;
      this.addQuad([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],[0,0,1]);
      this.addQuad([x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],[0,0,-1]);
      this.addQuad([x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0],[0,1,0]);
      this.addQuad([x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1],[0,-1,0]);
      this.addQuad([x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[1,0,0]);
      this.addQuad([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],[-1,0,0]);
    }

    finish() {
      if (!this.indices.length) throw new Error("No usable foreground was found. Adjust the mask threshold or paint the object into the source view.");
      return {
        positions: this.positions,
        normals: this.normals,
        indices: this.indices,
        bounds: this.bounds
      };
    }
  }





  function resolveDiagonalPinches(active, cellDepth, confidence, nx, ny) {
    let repairs = 0;
    for (let pass = 0; pass < 2; pass += 1) {
      const snapshot = new Uint8Array(active);
      const fixes = [];
      for (let y = 0; y < ny - 1; y += 1) {
        for (let x = 0; x < nx - 1; x += 1) {
          const tl = y * nx + x, tr = tl + 1, bl = (y + 1) * nx + x, br = bl + 1;
          const a = snapshot[tl], b = snapshot[tr], c = snapshot[bl], d = snapshot[br];
          if (a && d && !b && !c) fixes.push({ target: confidence[tr] >= confidence[bl] ? tr : bl, left: tl, right: br });
          else if (b && c && !a && !d) fixes.push({ target: confidence[tl] >= confidence[br] ? tl : br, left: tr, right: bl });
        }
      }
      if (!fixes.length) break;
      for (const fix of fixes) {
        if (active[fix.target]) continue;
        active[fix.target] = 1;
        cellDepth[fix.target] = Math.max(0.001, (cellDepth[fix.left] + cellDepth[fix.right]) / 2);
        repairs += 1;
      }
    }
    return repairs;
  }

  function buildAdaptiveLayeredMesh(active, cellFront, cellBack, nx, ny, widthMm, heightMm) {
    const cornerWidth = nx + 1;
    const cornerCount = cornerWidth * (ny + 1);
    const frontSum = new Float32Array(cornerCount);
    const backSum = new Float32Array(cornerCount);
    const samples = new Uint16Array(cornerCount);
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const cell = y * nx + x;
        if (!active[cell]) continue;
        const frontValue = Number(cellFront[cell]) || 0;
        const backValue = Number(cellBack[cell]) || 0;
        for (const offset of [[0,0],[1,0],[1,1],[0,1]]) {
          const corner = (y + offset[1]) * cornerWidth + x + offset[0];
          frontSum[corner] += frontValue;
          backSum[corner] += backValue;
          samples[corner] += 1;
        }
      }
    }

    const positions = [];
    const normals = [];
    const indices = [];
    const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    const front = new Int32Array(cornerCount);
    const back = new Int32Array(cornerCount);
    front.fill(-1); back.fill(-1);
    const cellW = widthMm / nx;
    const cellH = heightMm / ny;

    function addVertex(point) {
      const index = positions.length / 3;
      positions.push(point[0], point[1], point[2]);
      normals.push(0, 0, 0);
      for (let axis = 0; axis < 3; axis += 1) {
        bounds.min[axis] = Math.min(bounds.min[axis], point[axis]);
        bounds.max[axis] = Math.max(bounds.max[axis], point[axis]);
      }
      return index;
    }

    function addTriangle(a, b, c) {
      indices.push(a, b, c);
      const pa = [positions[a*3],positions[a*3+1],positions[a*3+2]];
      const pb = [positions[b*3],positions[b*3+1],positions[b*3+2]];
      const pc = [positions[c*3],positions[c*3+1],positions[c*3+2]];
      const normal = normalForTriangle(pa, pb, pc);
      for (const index of [a,b,c]) {
        normals[index*3] += normal[0];
        normals[index*3+1] += normal[1];
        normals[index*3+2] += normal[2];
      }
    }

    function addSideQuad(points) {
      const ids = points.map(addVertex);
      addTriangle(ids[0], ids[1], ids[2]);
      addTriangle(ids[0], ids[2], ids[3]);
    }

    for (let y = 0; y <= ny; y += 1) {
      for (let x = 0; x <= nx; x += 1) {
        const corner = y * cornerWidth + x;
        if (!samples[corner]) continue;
        let frontZ = frontSum[corner] / samples[corner];
        let backZ = backSum[corner] / samples[corner];
        if (frontZ <= backZ) frontZ = backZ + 0.001;
        const px = -widthMm / 2 + x * cellW;
        const py = heightMm / 2 - y * cellH;
        front[corner] = addVertex([px, py, frontZ]);
        back[corner] = addVertex([px, py, backZ]);
      }
    }

    const isActive = (x, y) => x >= 0 && x < nx && y >= 0 && y < ny && Boolean(active[y * nx + x]);
    const point = index => [positions[index*3], positions[index*3+1], positions[index*3+2]];
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        if (!isActive(x, y)) continue;
        const tl = y * cornerWidth + x;
        const tr = tl + 1;
        const bl = (y + 1) * cornerWidth + x;
        const br = bl + 1;
        addTriangle(front[tl], front[br], front[tr]);
        addTriangle(front[tl], front[bl], front[br]);
        addTriangle(back[tl], back[tr], back[br]);
        addTriangle(back[tl], back[br], back[bl]);
        if (!isActive(x, y - 1)) addSideQuad([point(front[tl]), point(front[tr]), point(back[tr]), point(back[tl])]);
        if (!isActive(x, y + 1)) addSideQuad([point(front[bl]), point(back[bl]), point(back[br]), point(front[br])]);
        if (!isActive(x - 1, y)) addSideQuad([point(front[tl]), point(back[tl]), point(back[bl]), point(front[bl])]);
        if (!isActive(x + 1, y)) addSideQuad([point(front[tr]), point(front[br]), point(back[br]), point(back[tr])]);
      }
    }

    if (!indices.length) throw new Error("No usable foreground was found. Adjust the mask threshold or paint the object into the source view.");
    for (let index = 0; index < normals.length; index += 3) {
      const magnitude = Math.hypot(normals[index], normals[index+1], normals[index+2]) || 1;
      normals[index] /= magnitude; normals[index+1] /= magnitude; normals[index+2] /= magnitude;
    }
    return { positions, normals, indices, bounds };
  }

  function buildAdaptiveSolidMesh(active, cellDepth, nx, ny, widthMm, heightMm) {
    const front = new Float32Array(cellDepth.length);
    const back = new Float32Array(cellDepth.length);
    for (let index = 0; index < cellDepth.length; index += 1) {
      const half = Math.max(0.001, Number(cellDepth[index]) || 0.001) / 2;
      front[index] = half;
      back[index] = -half;
    }
    return buildAdaptiveLayeredMesh(active, front, back, nx, ny, widthMm, heightMm);
  }

  function resolveLayerDiagonalPinches(active, cellFront, cellBack, confidence, nx, ny) {
    let repairs = 0;
    for (let pass = 0; pass < 2; pass += 1) {
      const snapshot = new Uint8Array(active);
      const fixes = [];
      for (let y = 0; y < ny - 1; y += 1) {
        for (let x = 0; x < nx - 1; x += 1) {
          const tl = y * nx + x, tr = tl + 1, bl = (y + 1) * nx + x, br = bl + 1;
          const a = snapshot[tl], b = snapshot[tr], c = snapshot[bl], d = snapshot[br];
          if (a && d && !b && !c) fixes.push({ target: confidence[tr] >= confidence[bl] ? tr : bl, left: tl, right: br });
          else if (b && c && !a && !d) fixes.push({ target: confidence[tl] >= confidence[br] ? tl : br, left: tr, right: bl });
        }
      }
      if (!fixes.length) break;
      for (const fix of fixes) {
        if (active[fix.target]) continue;
        active[fix.target] = 1;
        cellFront[fix.target] = (cellFront[fix.left] + cellFront[fix.right]) / 2;
        cellBack[fix.target] = (cellBack[fix.left] + cellBack[fix.right]) / 2;
        repairs += 1;
      }
    }
    return repairs;
  }

  function generateFormMesh(sources, settings) {
    const frontSource = sources.front;
    const nx = Math.round(settings.resolution);
    const ny = Math.max(8, Math.round(nx * frontSource.height / frontSource.width));
    const frontMask = resampleField(frontSource.mask, frontSource.width, frontSource.height, nx, ny);
    const distance = distanceTransform(frontMask, nx, ny);
    const side = sources.side;
    const top = sources.top;
    const profileSourceCount = Number(Boolean(side)) + Number(Boolean(top));
    const minimumDepth = Math.max(0.4, settings.baseMm);
    const roundness = clamp(settings.roundness, 0, 100) / 100;
    const active = new Uint8Array(nx * ny);
    const cellDepth = new Float32Array(nx * ny);
    let activeCells = 0;

    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const index = y * nx + x;
        const occupancy = frontMask[index];
        if (occupancy < 0.44) continue;
        const u = (x + 0.5) / nx;
        const v = (y + 0.5) / ny;
        const organic = Math.pow(clamp(distance[index], 0.03, 1), 0.42 + roundness * 1.55);
        let profile = 1;
        let profileCount = 0;
        if (side) {
          profile = Math.min(profile, Math.max(0.04, profileSpan(side.mask, side.width, side.height, "row", v)));
          profileCount += 1;
        }
        if (top) {
          profile = Math.min(profile, Math.max(0.04, profileSpan(top.mask, top.width, top.height, "column", u)));
          profileCount += 1;
        }
        const inferred = profileCount ? profile * (0.58 + organic * 0.42) : (0.16 + organic * 0.84);
        active[index] = 1;
        cellDepth[index] = settings.assumption === "flat_extrusion"
          ? Math.max(minimumDepth, settings.depthMm)
          : Math.max(minimumDepth, settings.depthMm * inferred * clamp(occupancy, 0.3, 1));
        activeCells += 1;
      }
    }
    const topologyRepairs = resolveDiagonalPinches(active, cellDepth, frontMask, nx, ny);
    activeCells = active.reduce((sum, value) => sum + Number(Boolean(value)), 0);
    const method = settings.assumption === "flat_extrusion"
      ? "continuous constant-depth silhouette extrusion"
      : (profileSourceCount ? "continuous multi-view rounded-volume fusion" : "continuous single-view rounded-volume extrapolation");
    return {
      mesh: buildAdaptiveSolidMesh(active, cellDepth, nx, ny, settings.widthMm, settings.heightMm),
      stats: { nx, ny, activeCells, topologyRepairs, method, assumption: settings.assumption || "rounded_volume", surface: "adaptive continuous skin" }
    };
  }

  function generateRotationalMesh(sources, settings) {
    const front = sources.front;
    const nx = Math.round(settings.resolution);
    const ny = Math.max(10, Math.round(nx * front.height / front.width));
    const frontMask = resampleField(front.mask, front.width, front.height, nx, ny);
    const radii = new Float32Array(ny);
    const centers = new Float32Array(ny);
    let maxRadius = 0;
    for (let y = 0; y < ny; y += 1) {
      let min = nx, max = -1;
      for (let x = 0; x < nx; x += 1) {
        if (frontMask[y * nx + x] >= 0.44) { min = Math.min(min, x); max = Math.max(max, x); }
      }
      if (max >= min) {
        const span = (max - min + 1) / nx;
        radii[y] = Math.max(0.12, span * settings.widthMm / 2);
        centers[y] = 0;
        maxRadius = Math.max(maxRadius, radii[y]);
      }
    }
    if (maxRadius <= 0) throw new Error("No usable rotational profile was found. Adjust the mask or use rounded volume instead.");
    const smoothed = new Float32Array(radii);
    for (let pass = 0; pass < Math.max(1, Math.round(settings.smoothing)); pass += 1) {
      for (let y = 1; y < ny - 1; y += 1) {
        if (!radii[y]) continue;
        const neighbors = [radii[y - 1], radii[y], radii[y + 1]].filter(value => value > 0);
        smoothed[y] = neighbors.reduce((sum, value) => sum + value, 0) / neighbors.length;
      }
      radii.set(smoothed);
    }
    const radialSegments = Math.max(20, Math.round(nx * 1.5));
    const rowHeight = settings.heightMm / ny;
    const builder = new MeshBuilder();
    let activeRows = 0;
    let runStart = -1;

    function ringPoint(radius, y, angle, centerOffset) {
      return [centerOffset + radius * Math.cos(angle), y, radius * Math.sin(angle)];
    }
    function addCap(row, upward) {
      const radius = radii[row];
      if (!(radius > 0)) return;
      const y = settings.heightMm / 2 - (row + 0.5) * rowHeight;
      const center = [centers[row], y, 0];
      const normal = upward ? [0, 1, 0] : [0, -1, 0];
      for (let segment = 0; segment < radialSegments; segment += 1) {
        const a0 = segment / radialSegments * Math.PI * 2;
        const a1 = (segment + 1) / radialSegments * Math.PI * 2;
        const p0 = ringPoint(radius, y, a0, centers[row]);
        const p1 = ringPoint(radius, y, a1, centers[row]);
        const base = builder.positions.length / 3;
        builder.addVertex(center, normal);
        if (upward) { builder.addVertex(p1, normal); builder.addVertex(p0, normal); }
        else { builder.addVertex(p0, normal); builder.addVertex(p1, normal); }
        builder.indices.push(base, base + 1, base + 2);
      }
    }

    for (let y = 0; y < ny; y += 1) {
      if (radii[y] > 0) { activeRows += 1; if (runStart < 0) runStart = y; }
      const nextActive = y + 1 < ny && radii[y + 1] > 0;
      if (radii[y] > 0 && nextActive) {
        const y0 = settings.heightMm / 2 - (y + 0.5) * rowHeight;
        const y1 = settings.heightMm / 2 - (y + 1.5) * rowHeight;
        for (let segment = 0; segment < radialSegments; segment += 1) {
          const a0 = segment / radialSegments * Math.PI * 2;
          const a1 = (segment + 1) / radialSegments * Math.PI * 2;
          const a = ringPoint(radii[y], y0, a0, centers[y]);
          const b = ringPoint(radii[y], y0, a1, centers[y]);
          const c = ringPoint(radii[y + 1], y1, a1, centers[y + 1]);
          const d = ringPoint(radii[y + 1], y1, a0, centers[y + 1]);
          builder.addQuad(a, b, c, d, normalForTriangle(a, b, c));
        }
      }
      if (radii[y] > 0 && !nextActive) {
        addCap(runStart, true);
        addCap(y, false);
        runStart = -1;
      }
    }
    return {
      mesh: builder.finish(),
      stats: { nx, ny, activeRows, radialSegments, method: "vertical-axis rotational profile extrapolation", assumption: "rotational_form" }
    };
  }

  function generateReliefMesh(sources, settings) {
    const frontSource = sources.front;
    const nx = Math.round(settings.resolution);
    const ny = Math.max(8, Math.round(nx * frontSource.height / frontSource.width));
    let light = resampleField(frontSource.luminance, frontSource.width, frontSource.height, nx, ny);
    light = boxBlur(light, nx, ny, settings.smoothing);
    const mask = resampleField(frontSource.mask, frontSource.width, frontSource.height, nx, ny);
    const active = new Uint8Array(nx * ny);
    const cellFront = new Float32Array(nx * ny);
    const cellBack = new Float32Array(nx * ny);
    const base = Math.max(0.4, settings.baseMm);
    let activeCells = 0;
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const index = y * nx + x;
        const occupancy = settings.cropBackground ? mask[index] : 1;
        if (occupancy < 0.22) continue;
        let heightValue = 1 - light[index];
        if (settings.invertDepth) heightValue = 1 - heightValue;
        heightValue = clamp(heightValue, 0, 1) * clamp(occupancy, 0.1, 1);
        active[index] = 1;
        cellBack[index] = -base / 2;
        cellFront[index] = base / 2 + settings.depthMm * heightValue;
        activeCells += 1;
      }
    }
    const topologyRepairs = resolveLayerDiagonalPinches(active, cellFront, cellBack, mask, nx, ny);
    activeCells = active.reduce((sum, value) => sum + Number(Boolean(value)), 0);
    return {
      mesh: buildAdaptiveLayeredMesh(active, cellFront, cellBack, nx, ny, settings.widthMm, settings.heightMm),
      stats: { nx, ny, activeCells, topologyRepairs, method: "continuous single-image luminance depth field", surface: "adaptive continuous skin" }
    };
  }

  function generateLineworkMesh(sources, settings) {
    const frontSource = sources.front;
    const nx = Math.round(settings.resolution);
    const ny = Math.max(8, Math.round(nx * frontSource.height / frontSource.width));
    const edgesRaw = sobel(frontSource.luminance, frontSource.width, frontSource.height);
    const edges = resampleField(edgesRaw, frontSource.width, frontSource.height, nx, ny);
    const darkness = resampleField(frontSource.luminance, frontSource.width, frontSource.height, nx, ny);
    const active = new Uint8Array(nx * ny);
    const cellFront = new Float32Array(nx * ny);
    const cellBack = new Float32Array(nx * ny);
    const confidence = new Float32Array(nx * ny);
    const base = Math.max(0.4, settings.baseMm);
    const edgeThreshold = clamp(settings.threshold, 1, 99) / 100;
    let activeCells = 0;
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const index = y * nx + x;
        const lineScore = Math.max(edges[index], 1 - darkness[index]);
        const score = settings.invertMask ? 1 - lineScore : lineScore;
        confidence[index] = score;
        const raised = score >= edgeThreshold;
        if (!settings.keepPlate && !raised) continue;
        active[index] = 1;
        cellBack[index] = settings.keepPlate ? -base / 2 : 0;
        cellFront[index] = settings.keepPlate
          ? base / 2 + (raised ? settings.depthMm * clamp(score, 0.2, 1) : 0)
          : Math.max(0.6, settings.depthMm * clamp(score, 0.2, 1));
        activeCells += 1;
      }
    }
    const topologyRepairs = settings.keepPlate ? 0 : resolveLayerDiagonalPinches(active, cellFront, cellBack, confidence, nx, ny);
    activeCells = active.reduce((sum, value) => sum + Number(Boolean(value)), 0);
    return {
      mesh: buildAdaptiveLayeredMesh(active, cellFront, cellBack, nx, ny, settings.widthMm, settings.heightMm),
      stats: {
        nx, ny, activeCells, topologyRepairs,
        method: settings.keepPlate ? "continuous raised linework plate" : "continuous free linework extrusion",
        surface: "adaptive continuous skin"
      }
    };
  }

  function encodeMaskRle(mask) {
    if (!mask || !mask.length) return [];
    const out = [];
    let value = mask[0] >= 0.5 ? 1 : 0;
    let count = 1;
    for (let i = 1; i < mask.length; i += 1) {
      const next = mask[i] >= 0.5 ? 1 : 0;
      if (next === value && count < 65535) count += 1;
      else { out.push([value, count]); value = next; count = 1; }
    }
    out.push([value, count]);
    return out;
  }

  function normalForTriangle(a, b, c) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    return [nx / length, ny / length, nz / length];
  }

  function stlBlob(mesh, name) {
    const triangleCount = Math.floor(mesh.indices.length / 3);
    const buffer = new ArrayBuffer(84 + triangleCount * 50);
    const view = new DataView(buffer);
    const header = new TextEncoder().encode(`Z-up mm Continuum inferred draft ${name}`.slice(0, 80));
    new Uint8Array(buffer, 0, header.length).set(header);
    view.setUint32(80, triangleCount, true);
    let offset = 84;
    for (let t = 0; t < triangleCount; t += 1) {
      const ids = [mesh.indices[t * 3], mesh.indices[t * 3 + 1], mesh.indices[t * 3 + 2]];
      // Y-up in Continuum, Z-up on a print bed: (x, y, z) -> (x, -z, y).
      const points = ids.map(id => [mesh.positions[id * 3], -mesh.positions[id * 3 + 2], mesh.positions[id * 3 + 1]]);
      const normal = normalForTriangle(points[0], points[1], points[2]);
      for (const value of normal) { view.setFloat32(offset, value, true); offset += 4; }
      for (const point of points) for (const value of point) { view.setFloat32(offset, value, true); offset += 4; }
      view.setUint16(offset, 0, true); offset += 2;
    }
    return new Blob([buffer], { type: "model/stl" });
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }


  Object.assign(global.ContinuumImageForgeParts, { MeshBuilder, resolveDiagonalPinches, buildAdaptiveLayeredMesh, buildAdaptiveSolidMesh, resolveLayerDiagonalPinches, generateFormMesh, generateRotationalMesh, generateReliefMesh, generateLineworkMesh, encodeMaskRle, normalForTriangle, stlBlob, downloadBlob });
})(window);
