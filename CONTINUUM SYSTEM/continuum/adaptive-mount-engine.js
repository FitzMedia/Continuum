(function (global, factory) {
  "use strict";
  const api = factory(
    typeof require === "function" ? require("./csg-engine") : global.ContinuumCSG,
    typeof require === "function" ? require("crypto") : null
  );
  global.ContinuumAdaptiveMount = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis, function (CSG, crypto) {
  "use strict";

  const ENGINE_VERSION = "3.7.0";
  const FORMAT_VERSION = "sentra.continuum.adaptive-mount.v1";
  const FIXED_ZIP_DATE = new Date("2026-01-01T00:00:00.000Z");

  const MACHINE_PROFILES = Object.freeze({
    "printer-one": Object.freeze({
      id: "printer-one",
      name: "Printer One",
      process: "additive.fdm",
      compatibility_level: "package-compatible",
      verification: "provisional-owner-profile",
      build_volume_mm: Object.freeze({ x: 220, y: 220, z: 250 }),
      materials: Object.freeze(["PETG", "PLA"]),
      nozzle_mm: 0.4,
      layer_height_mm: 0.2,
      volumetric_rate_mm3_s: 5.2,
      controls: Object.freeze([]),
      telemetry: Object.freeze([])
    }),
    "compact-printer": Object.freeze({
      id: "compact-printer",
      name: "Compact Printer",
      process: "additive.fdm",
      compatibility_level: "package-compatible",
      verification: "provisional-retarget-profile",
      build_volume_mm: Object.freeze({ x: 120, y: 120, z: 120 }),
      materials: Object.freeze(["PETG", "PLA"]),
      nozzle_mm: 0.4,
      layer_height_mm: 0.2,
      volumetric_rate_mm3_s: 4.2,
      controls: Object.freeze([]),
      telemetry: Object.freeze([])
    })
  });

  const BRANCH_PRESETS = Object.freeze({
    "low-profile": Object.freeze({
      id: "low-profile",
      name: "Low Profile",
      wall_thickness_mm: 4.4,
      rib_thickness_mm: 2.8,
      arm_height_mm: 17,
      neck_thickness_mm: 8.0,
      clamp_width_mm: 22,
      base_length_mm: 31,
      base_width_mm: 23,
      base_thickness_mm: 4.8,
      finger_height_mm: 12
    }),
    balanced: Object.freeze({
      id: "balanced",
      name: "Balanced",
      wall_thickness_mm: 4.8,
      rib_thickness_mm: 3.2,
      arm_height_mm: 21,
      neck_thickness_mm: 9.0,
      clamp_width_mm: 24,
      base_length_mm: 33,
      base_width_mm: 25,
      base_thickness_mm: 5.2,
      finger_height_mm: 13
    }),
    reinforced: Object.freeze({
      id: "reinforced",
      name: "Reinforced",
      wall_thickness_mm: 5.4,
      rib_thickness_mm: 4.0,
      arm_height_mm: 24,
      neck_thickness_mm: 11.0,
      clamp_width_mm: 26.5,
      base_length_mm: 36,
      base_width_mm: 28,
      base_thickness_mm: 6.0,
      finger_height_mm: 14
    })
  });

  function assert(condition, message, code) {
    if (condition) return;
    const error = new Error(message);
    error.code = code || "CONTINUUM_ADAPTIVE_MOUNT_INVALID";
    throw error;
  }

  function finite(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
  }

  function atLeast(value, minimum) {
    return Math.max(minimum, value);
  }

  function round(value, places) {
    const scale = Math.pow(10, places == null ? 4 : places);
    return Math.round((Number(value) + Number.EPSILON) * scale) / scale;
  }

  function deepClone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function stable(value) {
    if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
    if (value && typeof value === "object") {
      return "{" + Object.keys(value).sort().map(function (key) {
        return JSON.stringify(key) + ":" + stable(value[key]);
      }).join(",") + "}";
    }
    return JSON.stringify(value);
  }

  function sha256(value) {
    assert(crypto, "SHA-256 packaging is available only inside the protected local runtime.", "CONTINUUM_ADAPTIVE_MOUNT_HASH_UNAVAILABLE");
    return crypto.createHash("sha256").update(value).digest("hex");
  }

  function normalizeConfig(input) {
    input = input || {};
    const branchId = Object.prototype.hasOwnProperty.call(BRANCH_PRESETS, input.branch_id) ? input.branch_id : "balanced";
    const preset = BRANCH_PRESETS[branchId];
    const machineId = Object.prototype.hasOwnProperty.call(MACHINE_PROFILES, input.machine_profile_id) ? input.machine_profile_id : "printer-one";
    const machine = MACHINE_PROFILES[machineId];
    const rail = atLeast(finite(input.rail_diameter_mm, 25.4), 10);
    const diametralClearance = atLeast(finite(input.diametral_clearance_mm, 0.35), 0.1);
    const material = machine.materials.includes(String(input.material || "PETG").toUpperCase())
      ? String(input.material || "PETG").toUpperCase()
      : "PETG";
    const config = {
      format: FORMAT_VERSION,
      engine_version: ENGINE_VERSION,
      project_id: String(input.project_id || "continuum-one-v370"),
      branch_id: branchId,
      branch_name: preset.name,
      revision_id: String(input.revision_id || "preview"),
      parent_revision_id: input.parent_revision_id || null,
      proposal_id: input.proposal_id || null,
      artifact_timestamp: String(input.artifact_timestamp || "2026-01-01T00:00:00.000Z"),
      rail_diameter_mm: round(rail, 3),
      diametral_clearance_mm: round(diametralClearance, 3),
      clamp_inner_diameter_mm: round(rail + diametralClearance, 3),
      wall_thickness_mm: round(atLeast(finite(input.wall_thickness_mm, preset.wall_thickness_mm), 2.4), 3),
      rib_thickness_mm: round(atLeast(finite(input.rib_thickness_mm, preset.rib_thickness_mm), 1.2), 3),
      arm_height_mm: round(atLeast(finite(input.arm_height_mm, preset.arm_height_mm), 8), 3),
      neck_thickness_mm: round(atLeast(finite(input.neck_thickness_mm, preset.neck_thickness_mm), 5), 3),
      clamp_width_mm: round(atLeast(finite(input.clamp_width_mm, preset.clamp_width_mm), 14), 3),
      base_length_mm: round(atLeast(finite(input.base_length_mm, preset.base_length_mm), 22), 3),
      base_width_mm: round(atLeast(finite(input.base_width_mm, preset.base_width_mm), 18), 3),
      base_thickness_mm: round(atLeast(finite(input.base_thickness_mm, preset.base_thickness_mm), 3.2), 3),
      finger_height_mm: round(atLeast(finite(input.finger_height_mm, preset.finger_height_mm), 9), 3),
      finger_thickness_mm: round(atLeast(finite(input.finger_thickness_mm, 3.2), 2.5), 3),
      finger_gap_mm: round(atLeast(finite(input.finger_gap_mm, 3.1), 2.5), 3),
      camera_bolt_diameter_mm: round(atLeast(finite(input.camera_bolt_diameter_mm, 5.2), 4), 3),
      clamp_bolt_diameter_mm: round(atLeast(finite(input.clamp_bolt_diameter_mm, 5.2), 4), 3),
      clamp_slit_mm: round(atLeast(finite(input.clamp_slit_mm, 3.4), 2), 3),
      lid_clearance_mm: round(atLeast(finite(input.lid_clearance_mm, 5), 0), 3),
      lateral_load_n: round(atLeast(finite(input.lateral_load_n, 89), 1), 3),
      minimum_safety_factor: round(atLeast(finite(input.minimum_safety_factor, 2), 1), 3),
      max_build_hours: round(atLeast(finite(input.max_build_hours, 4), 0.25), 3),
      max_material_cost_usd: round(atLeast(finite(input.max_material_cost_usd, 12), 0.5), 2),
      material: material,
      machine_profile_id: machineId,
      machine_profile: deepClone(machine),
      protected_intent: {
        purpose: "Hold an action camera on a one-inch boat rail.",
        preserve_camera_pose: true,
        preserve_lid_clearance: true,
        support_free_target: true,
        creator_approval_before_external_action: true
      },
      evidence: {
        rail_diameter: String(input.rail_evidence_state || "assumed"),
        lid_clearance: String(input.lid_evidence_state || "assumed"),
        load_case: "estimated",
        material_properties: "estimated",
        geometry: "calculated",
        physical_fit: "unverified"
      }
    };
    return config;
  }

  function object(id, primitive, position, dimensions, operation, rotation) {
    return {
      id: id,
      name: id,
      primitive: primitive,
      position: position.map(Number),
      dimensions: dimensions.map(Number),
      rotation: (rotation || [0, 0, 0]).map(Number),
      operation: operation || "add",
      visible: true
    };
  }

  function designScene(input) {
    const config = normalizeConfig(input);
    const synthesisEpsilon = clamp(finite(input && input._synthesis_epsilon_mm, 0), 0, 0.12);
    const radialEpsilon = clamp(finite(input && input._synthesis_radial_epsilon_mm, 0), -0.02, 0.02);
    const geometryInnerDiameter = config.clamp_inner_diameter_mm + radialEpsilon;
    const innerRadius = geometryInnerDiameter / 2;
    const outerRadius = innerRadius + config.wall_thickness_mm;
    const overlap = 0.7 + synthesisEpsilon;
    const baseZ = outerRadius + config.arm_height_mm;
    const fingerPitch = config.finger_thickness_mm + config.finger_gap_mm;
    const lugWidth = Math.max(7.5, config.wall_thickness_mm + 3.2);
    const lugZ = -outerRadius + config.wall_thickness_mm * 0.75;
    const scene = [
      object("clamp-outer", "cylinder", [0, 0, 0], [outerRadius * 2, config.clamp_width_mm, outerRadius * 2]),
      object("clamp-lug-left", "box", [-(config.clamp_slit_mm + lugWidth) / 2, 0, lugZ], [lugWidth + overlap, config.clamp_width_mm, lugWidth]),
      object("clamp-lug-right", "box", [(config.clamp_slit_mm + lugWidth) / 2, 0, lugZ], [lugWidth + overlap, config.clamp_width_mm, lugWidth]),
      object("load-neck", "box", [0, 0, outerRadius + config.arm_height_mm / 2 - overlap], [config.neck_thickness_mm, config.base_width_mm, config.arm_height_mm + overlap * 2]),
      object("camera-base", "box", [0, 0, baseZ], [config.base_length_mm, config.base_width_mm, config.base_thickness_mm]),
      object("gusset-left", "wedge", [-(config.neck_thickness_mm + config.rib_thickness_mm) / 2, 0, baseZ - config.base_thickness_mm], [config.rib_thickness_mm * 2.2, config.base_width_mm, config.arm_height_mm * 0.58], "add", [0, 0, 0]),
      object("gusset-right", "wedge", [(config.neck_thickness_mm + config.rib_thickness_mm) / 2, 0, baseZ - config.base_thickness_mm], [config.rib_thickness_mm * 2.2, config.base_width_mm, config.arm_height_mm * 0.58], "add", [0, 180, 0]),
      object("finger-left", "box", [0, -fingerPitch, baseZ + config.base_thickness_mm / 2 + config.finger_height_mm / 2 - overlap], [config.base_length_mm * 0.56, config.finger_thickness_mm, config.finger_height_mm + overlap]),
      object("finger-center", "box", [0, 0, baseZ + config.base_thickness_mm / 2 + config.finger_height_mm / 2 - overlap], [config.base_length_mm * 0.56, config.finger_thickness_mm, config.finger_height_mm + overlap]),
      object("finger-right", "box", [0, fingerPitch, baseZ + config.base_thickness_mm / 2 + config.finger_height_mm / 2 - overlap], [config.base_length_mm * 0.56, config.finger_thickness_mm, config.finger_height_mm + overlap]),
      object("rail-bore", "cylinder", [0, 0, 0], [geometryInnerDiameter, config.clamp_width_mm + 5 + synthesisEpsilon * 2, geometryInnerDiameter], "subtract"),
      object("clamp-opening", "box", [0, 0, -outerRadius], [config.clamp_slit_mm, config.clamp_width_mm + 6 + synthesisEpsilon * 2, outerRadius * 1.35 + synthesisEpsilon], "subtract"),
      object("clamp-bolt-hole", "cylinder", [0, 0, lugZ], [config.clamp_bolt_diameter_mm, outerRadius * 2.8 + synthesisEpsilon * 2, config.clamp_bolt_diameter_mm], "subtract", [0, 0, 90]),
      object("camera-bolt-hole", "cylinder", [0, 0, baseZ + config.base_thickness_mm / 2 + config.finger_height_mm * 0.62], [config.camera_bolt_diameter_mm, config.base_width_mm + 8 + synthesisEpsilon * 2, config.camera_bolt_diameter_mm], "subtract")
    ];
    return { config: config, scene: scene };
  }

  function generateGeometry(input) {
    assert(CSG && typeof CSG.sceneGeometry === "function", "Continuum mechanical CSG engine is unavailable.", "CONTINUUM_ADAPTIVE_MOUNT_CSG_UNAVAILABLE");
    const design = designScene(input);
    try {
      const geometry = CSG.sceneGeometry(design.scene);
      const rawTriangles = trianglesFromGeometry(geometry);
      assert(rawTriangles.length > 0, "Adaptive Mount synthesis produced no triangles.", "CONTINUUM_ADAPTIVE_MOUNT_EMPTY");
      const repaired = repairTJunctions(rawTriangles);
      assert(repaired.triangles.length > 0, "Adaptive Mount mesh repair produced no triangles.", "CONTINUUM_ADAPTIVE_MOUNT_REPAIR_EMPTY");
      return {
        config: design.config,
        scene: design.scene,
        geometry: geometry,
        triangles: repaired.triangles,
        repair: repaired.summary
      };
    } catch (cause) {
      const error = new Error("Adaptive Mount geometry could not be synthesized for the declared inputs. Return to Seed or choose another branch; no artifact was produced.");
      error.code = "CONTINUUM_ADAPTIVE_MOUNT_SYNTHESIS_FAILED";
      error.cause = cause;
      throw error;
    }
  }

  function trianglesFromGeometry(geometry) {
    const mesh = geometry.mesh || geometry;
    const position = geometry.position || [0, 0, 0];
    const dimensions = geometry.dimensions || [1, 1, 1];
    const triangles = [];
    for (let index = 0; index + 2 < mesh.indices.length; index += 3) {
      const triangle = [];
      for (let offset = 0; offset < 3; offset += 1) {
        const vertex = Number(mesh.indices[index + offset]);
        triangle.push([0, 1, 2].map(function (axis) {
          return round(Number(mesh.positions[vertex * 3 + axis] || 0) * Number(dimensions[axis] || 1) + Number(position[axis] || 0), 6);
        }));
      }
      const ab = vectorSubtract(triangle[1], triangle[0]);
      const ac = vectorSubtract(triangle[2], triangle[0]);
      if (magnitude(cross(ab, ac)) > 0.000001) triangles.push(triangle);
    }
    return triangles;
  }

  function repairTJunctions(triangles) {
    const tolerance = 0.00002;
    const points = [];
    const seen = new Map();
    triangles.forEach(function (triangle) {
      triangle.forEach(function (point) {
        const key = point.map(function (value) { return Number(value).toFixed(6); }).join(",");
        if (!seen.has(key)) {
          seen.set(key, points.length);
          points.push(point);
        }
      });
    });
    function pointsBetween(a, b) {
      const ab = vectorSubtract(b, a);
      const denominator = dot(ab, ab);
      const length = Math.sqrt(denominator);
      if (length < tolerance) return [];
      const minimum = a.map(function (value, axis) { return Math.min(value, b[axis]) - tolerance; });
      const maximum = a.map(function (value, axis) { return Math.max(value, b[axis]) + tolerance; });
      const matches = [];
      points.forEach(function (point) {
        if (point[0] < minimum[0] || point[0] > maximum[0] || point[1] < minimum[1] || point[1] > maximum[1] || point[2] < minimum[2] || point[2] > maximum[2]) return;
        const ap = vectorSubtract(point, a);
        const position = dot(ap, ab) / denominator;
        if (position <= tolerance || position >= 1 - tolerance) return;
        if (magnitude(cross(ab, ap)) / length <= tolerance) matches.push({ point: point, position: position });
      });
      matches.sort(function (left, right) { return left.position - right.position; });
      return matches.map(function (match) { return match.point; });
    }

    const repaired = [];
    let splitSourceTriangles = 0;
    let insertedEdgeVertices = 0;
    triangles.forEach(function (triangle) {
      const boundary = [];
      for (let edge = 0; edge < 3; edge += 1) {
        const start = triangle[edge];
        const end = triangle[(edge + 1) % 3];
        boundary.push(start);
        const middle = pointsBetween(start, end);
        insertedEdgeVertices += middle.length;
        boundary.push.apply(boundary, middle);
      }
      if (boundary.length === 3) {
        repaired.push(triangle);
        return;
      }
      splitSourceTriangles += 1;
      const center = [0, 1, 2].map(function (axis) {
        return (triangle[0][axis] + triangle[1][axis] + triangle[2][axis]) / 3;
      });
      const originalNormal = cross(vectorSubtract(triangle[1], triangle[0]), vectorSubtract(triangle[2], triangle[0]));
      for (let index = 0; index < boundary.length; index += 1) {
        const first = boundary[index];
        const second = boundary[(index + 1) % boundary.length];
        let next = [center, first, second];
        const normal = cross(vectorSubtract(first, center), vectorSubtract(second, center));
        if (dot(normal, originalNormal) < 0) next = [center, second, first];
        if (magnitude(normal) > 0.00000001) repaired.push(next);
      }
    });
    return {
      triangles: repaired,
      summary: {
        method: "continuum.deterministic-t-junction-repair.v1",
        tolerance_mm: tolerance,
        raw_triangle_count: triangles.length,
        repaired_triangle_count: repaired.length,
        split_source_triangle_count: splitSourceTriangles,
        inserted_edge_vertex_uses: insertedEdgeVertices
      }
    };
  }

  function vectorSubtract(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  }

  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }

  function dot(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }

  function magnitude(value) {
    return Math.hypot(value[0], value[1], value[2]);
  }

  function meshMetrics(triangles) {
    const minimum = [Infinity, Infinity, Infinity];
    const maximum = [-Infinity, -Infinity, -Infinity];
    let signedVolume = 0;
    let area = 0;
    let degenerate = 0;
    const vertexKeys = new Set();
    const edges = new Map();
    function key(point) {
      return point.map(function (value) { return Math.round(value * 100000); }).join(",");
    }
    triangles.forEach(function (triangle) {
      triangle.forEach(function (point) {
        vertexKeys.add(key(point));
        for (let axis = 0; axis < 3; axis += 1) {
          minimum[axis] = Math.min(minimum[axis], point[axis]);
          maximum[axis] = Math.max(maximum[axis], point[axis]);
        }
      });
      const ab = vectorSubtract(triangle[1], triangle[0]);
      const ac = vectorSubtract(triangle[2], triangle[0]);
      const normal = cross(ab, ac);
      const triangleArea = magnitude(normal) / 2;
      if (triangleArea < 0.000001) degenerate += 1;
      area += triangleArea;
      signedVolume += dot(triangle[0], cross(triangle[1], triangle[2])) / 6;
      for (let edgeIndex = 0; edgeIndex < 3; edgeIndex += 1) {
        const a = key(triangle[edgeIndex]);
        const b = key(triangle[(edgeIndex + 1) % 3]);
        const edge = a < b ? a + "|" + b : b + "|" + a;
        edges.set(edge, (edges.get(edge) || 0) + 1);
      }
    });
    let boundaryEdges = 0;
    let nonManifoldEdges = 0;
    edges.forEach(function (count) {
      if (count === 1) boundaryEdges += 1;
      if (count > 2) nonManifoldEdges += 1;
    });
    return {
      triangle_count: triangles.length,
      welded_vertex_count: vertexKeys.size,
      surface_area_mm2: round(area, 2),
      volume_mm3: round(Math.abs(signedVolume), 2),
      volume_cm3: round(Math.abs(signedVolume) / 1000, 3),
      bounds_mm: {
        min: minimum.map(function (value) { return round(value, 3); }),
        max: maximum.map(function (value) { return round(value, 3); }),
        size: minimum.map(function (value, axis) { return round(maximum[axis] - value, 3); })
      },
      degenerate_triangle_count: degenerate,
      boundary_edge_proxy_count: boundaryEdges,
      non_manifold_edge_proxy_count: nonManifoldEdges,
      watertight_edge_audit_passed: boundaryEdges === 0 && nonManifoldEdges === 0 && degenerate === 0,
      topology_notice: "Exact welded triangle-edge audit after deterministic T-junction repair; slicer inspection remains required."
    };
  }

  function proofResult(id, label, status, claim, details, evidenceState) {
    return {
      id: id,
      label: label,
      status: status,
      claim: claim,
      evidence_state: evidenceState || (status === "pass" ? "calculated" : status === "fail" ? "contradicted" : "unverified"),
      method: "continuum.adaptive-mount.deterministic-proof.v1",
      details: details || {}
    };
  }

  function calculateProof(input, geometryInput) {
    const generated = geometryInput || generateGeometry(input);
    const config = generated.config;
    const metrics = Object.assign(meshMetrics(generated.triangles), {
      manufacturing_mesh_repair: deepClone(generated.repair || null)
    });
    const machine = config.machine_profile;
    const allowableMpa = config.material === "PETG" ? 18 : 16;
    const momentArm = config.arm_height_mm + config.finger_height_mm * 0.55;
    const bendingStress = 6 * config.lateral_load_n * momentArm / (config.clamp_width_mm * Math.pow(config.neck_thickness_mm, 2));
    const modeledSafetyFactor = allowableMpa / Math.max(0.001, bendingStress);
    const density = config.material === "PETG" ? 1.27 : 1.24;
    const mass = metrics.volume_cm3 * density;
    const printSeconds = metrics.volume_mm3 / Math.max(0.1, machine.volumetric_rate_mm3_s) * 1.62 + 900;
    const printHours = printSeconds / 3600;
    const materialCost = mass / 1000 * (config.material === "PETG" ? 24 : 22);
    const fitDelta = config.clamp_inner_diameter_mm - config.rail_diameter_mm;
    const size = metrics.bounds_mm.size;
    const fitsBuild = size[0] <= machine.build_volume_mm.x && size[1] <= machine.build_volume_mm.y && size[2] <= machine.build_volume_mm.z;
    const checks = [
      proofResult("fit", "Rail fit envelope", fitDelta >= 0.2 && fitDelta <= 0.8 ? "pass" : "fail",
        "Diametral clearance is " + round(fitDelta, 3) + " mm.", { minimum_mm: 0.2, maximum_mm: 0.8, actual_mm: round(fitDelta, 3), rail_evidence_state: config.evidence.rail_diameter }),
      proofResult("wall", "Minimum printable wall", config.wall_thickness_mm >= machine.nozzle_mm * 8 ? "pass" : "fail",
        "Clamp wall is " + config.wall_thickness_mm + " mm for a " + machine.nozzle_mm + " mm nozzle.", { minimum_mm: round(machine.nozzle_mm * 8, 2), actual_mm: config.wall_thickness_mm }),
      proofResult("load", "Preliminary lateral-load model", modeledSafetyFactor >= config.minimum_safety_factor ? "pass" : "fail",
        "Modeled neck safety factor is " + round(modeledSafetyFactor, 2) + " at " + config.lateral_load_n + " N.", {
          lateral_load_n: config.lateral_load_n,
          moment_arm_mm: round(momentArm, 2),
          bending_stress_mpa: round(bendingStress, 3),
          provisional_allowable_mpa: allowableMpa,
          modeled_safety_factor: round(modeledSafetyFactor, 2),
          required_safety_factor: config.minimum_safety_factor,
          certification: false
        }, "estimated"),
      proofResult("volume", "Target build envelope", fitsBuild ? "pass" : "fail",
        "Part envelope is " + size.join(" × ") + " mm for " + machine.name + ".", { part_mm: size, build_volume_mm: machine.build_volume_mm, profile_verification: machine.verification }),
      proofResult("mesh", "Deterministic watertight geometry", metrics.degenerate_triangle_count === 0 && metrics.boundary_edge_proxy_count === 0 && metrics.non_manifold_edge_proxy_count === 0 && metrics.volume_mm3 > 100 ? "pass" : "fail",
        metrics.triangle_count + " repaired triangles produce " + metrics.volume_cm3 + " cm³ with " + metrics.boundary_edge_proxy_count + " boundary and " + metrics.non_manifold_edge_proxy_count + " non-manifold welded edges.", metrics),
      proofResult("support", "Support-free design rule", config.finger_gap_mm <= machine.nozzle_mm * 12 && config.clamp_slit_mm <= 8 ? "pass" : "warn",
        "Largest declared bridge/gap is " + Math.max(config.finger_gap_mm, config.clamp_slit_mm) + " mm; final slicer preview is still required.", {
          finger_gap_mm: config.finger_gap_mm,
          clamp_slit_mm: config.clamp_slit_mm,
          support_free_certified: false
        }, "calculated"),
      proofResult("time", "Build-time target", printHours <= config.max_build_hours ? "pass" : "warn",
        "Estimated package print time is " + round(printHours, 2) + " hours against a " + config.max_build_hours + " hour target.", { estimated_hours: round(printHours, 3), target_hours: config.max_build_hours }, "estimated"),
      proofResult("cost", "Material-cost target", materialCost <= config.max_material_cost_usd ? "pass" : "warn",
        "Estimated material cost is $" + round(materialCost, 2) + " against a $" + config.max_material_cost_usd + " target.", { estimated_mass_g: round(mass, 2), estimated_cost_usd: round(materialCost, 2), target_usd: config.max_material_cost_usd }, "estimated"),
      proofResult("machine", "Machine authority boundary", "pass",
        machine.name + " is package-compatible only. Continuum cannot upload or start this build.", { compatibility_level: machine.compatibility_level, controls: machine.controls, hardware_commands_available: false }),
      proofResult("physical", "Physical fit and rough-water performance", "unknown",
        "No digital result proves the physical fit or rough-water load case. Record measurements and a supervised physical test after fabrication.", {
          required_observations: ["rail fit", "lid clearance", "camera pose", "supervised load behavior"],
          professional_review_status: "not_reviewed"
        }, "unverified")
    ];
    const failed = checks.filter(function (item) { return item.status === "fail"; });
    return {
      id: "adaptive-mount-proof-" + config.revision_id,
      name: "Continuum One deterministic Build Contract proof",
      engine_version: ENGINE_VERSION,
      status: failed.length ? "fail" : "pass_with_unverified_physical_evidence",
      ready_for_local_export: failed.length === 0,
      engineering_certification: false,
      artifact_scope: "local build-package export only",
      project_id: config.project_id,
      branch_id: config.branch_id,
      revision_id: config.revision_id,
      proposal_id: config.proposal_id,
      machine_profile_id: machine.id,
      metrics: Object.assign({}, metrics, {
        modeled_safety_factor: round(modeledSafetyFactor, 2),
        estimated_mass_g: round(mass, 2),
        estimated_print_hours: round(printHours, 3),
        estimated_material_cost_usd: round(materialCost, 2)
      }),
      results: checks,
      created_at: config.artifact_timestamp
    };
  }

  function dedupeMesh(triangles) {
    const vertices = [];
    const triangleIndexes = [];
    const indexes = new Map();
    function key(point) {
      return point.map(function (value) { return Number(value).toFixed(6); }).join(",");
    }
    triangles.forEach(function (triangle) {
      triangleIndexes.push(triangle.map(function (point) {
        const value = key(point);
        if (!indexes.has(value)) {
          indexes.set(value, vertices.length);
          vertices.push(point);
        }
        return indexes.get(value);
      }));
    });
    return { vertices: vertices, triangles: triangleIndexes };
  }

  function xmlEscape(value) {
    return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function threeMfBytes(generated) {
    const mesh = dedupeMesh(generated.triangles);
    const config = generated.config;
    const vertexXml = mesh.vertices.map(function (point) {
      return '<vertex x="' + point[0].toFixed(6) + '" y="' + point[1].toFixed(6) + '" z="' + point[2].toFixed(6) + '"/>';
    }).join("");
    const triangleXml = mesh.triangles.map(function (triangle) {
      return '<triangle v1="' + triangle[0] + '" v2="' + triangle[1] + '" v3="' + triangle[2] + '"/>';
    }).join("");
    const model = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">' +
      '<metadata name="Title">Continuum One Adaptive Mount</metadata>' +
      '<metadata name="Designer">SENTRA Continuum</metadata>' +
      '<metadata name="Description">' + xmlEscape(config.branch_name + " · truth-labeled local build derivative") + '</metadata>' +
      '<resources><object id="1" type="model" name="adaptive-mount"><mesh><vertices>' + vertexXml +
      '</vertices><triangles>' + triangleXml + '</triangles></mesh></object></resources><build><item objectid="1"/></build></model>';
    const contentTypes = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';
    const relationships = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
    return zipStore([
      { name: "[Content_Types].xml", bytes: Buffer.from(contentTypes, "utf8") },
      { name: "_rels/.rels", bytes: Buffer.from(relationships, "utf8") },
      { name: "3D/3dmodel.model", bytes: Buffer.from(model, "utf8") }
    ]);
  }

  function stlBytes(generated) {
    const triangles = generated.triangles;
    const buffer = Buffer.alloc(84 + triangles.length * 50);
    const header = Buffer.from("SENTRA Continuum One · watertight repaired Adaptive Mount", "utf8");
    header.copy(buffer, 0, 0, Math.min(80, header.length));
    buffer.writeUInt32LE(triangles.length, 80);
    let offset = 84;
    triangles.forEach(function (triangle) {
      const normal = cross(vectorSubtract(triangle[1], triangle[0]), vectorSubtract(triangle[2], triangle[0]));
      const length = magnitude(normal) || 1;
      for (let axis = 0; axis < 3; axis += 1) { buffer.writeFloatLE(normal[axis] / length, offset); offset += 4; }
      triangle.forEach(function (point) {
        for (let axis = 0; axis < 3; axis += 1) { buffer.writeFloatLE(point[axis], offset); offset += 4; }
      });
      buffer.writeUInt16LE(0, offset);
      offset += 2;
    });
    return buffer;
  }

  function stepBytes(generated) {
    const mesh = dedupeMesh(generated.triangles);
    const config = generated.config;
    const topology = meshMetrics(generated.triangles);
    const closed = topology.watertight_edge_audit_passed;
    const lines = [
      "ISO-10303-21;",
      "HEADER;",
      "FILE_DESCRIPTION(('SENTRA Continuum " + (closed ? "closed faceted mechanical derivative" : "open faceted surface derivative") + "; not exact B-Rep'),'2;1');",
      "FILE_NAME('adaptive-mount.step','" + config.artifact_timestamp.replace(/'/g, "") + "',('Elliott Fitzgerald'),('Fitzgerald Media & Marketing LLC'),'SENTRA Continuum " + ENGINE_VERSION + "','SENTRA Continuum','');",
      "FILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));",
      "ENDSEC;",
      "DATA;"
    ];
    let id = 1;
    const pointIds = mesh.vertices.map(function (point) {
      const pointId = id++;
      lines.push("#" + pointId + "=CARTESIAN_POINT('',(" + point.map(function (value) { return Number(value).toFixed(6); }).join(",") + "));");
      return pointId;
    });
    const faceIds = mesh.triangles.map(function (triangle) {
      const loopId = id++;
      lines.push("#" + loopId + "=POLY_LOOP('',(" + triangle.map(function (index) { return "#" + pointIds[index]; }).join(",") + "));");
      const boundId = id++;
      lines.push("#" + boundId + "=FACE_OUTER_BOUND('',#" + loopId + ",.T.);");
      const faceId = id++;
      lines.push("#" + faceId + "=FACE('',(#" + boundId + "));");
      return faceId;
    });
    const shellId = id++;
    lines.push("#" + shellId + "=" + (closed ? "CLOSED_SHELL" : "OPEN_SHELL") + "('',(" + faceIds.map(function (faceId) { return "#" + faceId; }).join(",") + "));");
    const modelId = id++;
    lines.push("#" + modelId + "=" + (closed ? "FACETED_BREP('Continuum One Adaptive Mount',#" + shellId + ")" : "SHELL_BASED_SURFACE_MODEL('Continuum One Adaptive Mount',(#" + shellId + "))") + ";");
    lines.push("ENDSEC;");
    lines.push("END-ISO-10303-21;");
    return Buffer.from(lines.join("\r\n") + "\r\n", "utf8");
  }

  let crcTable = null;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = [];
      for (let index = 0; index < 256; index += 1) {
        let value = index;
        for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? (0xEDB88320 ^ (value >>> 1)) : (value >>> 1);
        crcTable[index] = value >>> 0;
      }
    }
    let crc = 0xFFFFFFFF;
    for (let index = 0; index < bytes.length; index += 1) crc = crcTable[(crc ^ bytes[index]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function dosDateTime(date) {
    const year = Math.max(1980, date.getUTCFullYear());
    const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2);
    const day = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
    return { time: time, date: day };
  }

  function zipStore(files) {
    assert(typeof Buffer !== "undefined", "ZIP packaging requires the protected local Node runtime.", "CONTINUUM_ADAPTIVE_MOUNT_ZIP_UNAVAILABLE");
    const local = [];
    const central = [];
    let offset = 0;
    const stamp = dosDateTime(FIXED_ZIP_DATE);
    files.forEach(function (file) {
      const name = Buffer.from(file.name.replace(/\\/g, "/"), "utf8");
      const bytes = Buffer.isBuffer(file.bytes) ? file.bytes : Buffer.from(file.bytes);
      const crc = crc32(bytes);
      const header = Buffer.alloc(30);
      header.writeUInt32LE(0x04034b50, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(0x0800, 6);
      header.writeUInt16LE(0, 8);
      header.writeUInt16LE(stamp.time, 10);
      header.writeUInt16LE(stamp.date, 12);
      header.writeUInt32LE(crc, 14);
      header.writeUInt32LE(bytes.length, 18);
      header.writeUInt32LE(bytes.length, 22);
      header.writeUInt16LE(name.length, 26);
      header.writeUInt16LE(0, 28);
      local.push(header, name, bytes);

      const directory = Buffer.alloc(46);
      directory.writeUInt32LE(0x02014b50, 0);
      directory.writeUInt16LE(20, 4);
      directory.writeUInt16LE(20, 6);
      directory.writeUInt16LE(0x0800, 8);
      directory.writeUInt16LE(0, 10);
      directory.writeUInt16LE(stamp.time, 12);
      directory.writeUInt16LE(stamp.date, 14);
      directory.writeUInt32LE(crc, 16);
      directory.writeUInt32LE(bytes.length, 20);
      directory.writeUInt32LE(bytes.length, 24);
      directory.writeUInt16LE(name.length, 28);
      directory.writeUInt16LE(0, 30);
      directory.writeUInt16LE(0, 32);
      directory.writeUInt16LE(0, 34);
      directory.writeUInt16LE(0, 36);
      directory.writeUInt32LE(0, 38);
      directory.writeUInt32LE(offset, 42);
      central.push(directory, name);
      offset += header.length + name.length + bytes.length;
    });
    const centralBytes = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralBytes.length, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);
    return Buffer.concat(local.concat([centralBytes, end]));
  }

  function ripple(baseInput, nextInput) {
    const base = normalizeConfig(baseInput);
    const next = normalizeConfig(nextInput);
    const changed = [];
    Object.keys(next).forEach(function (key) {
      if (stable(base[key]) !== stable(next[key]) && !["artifact_timestamp", "revision_id", "proposal_id"].includes(key)) changed.push(key);
    });
    const direct = changed.map(function (key) {
      return { id: key, description: key.replace(/_/g, " ") + " changes from " + stable(base[key]) + " to " + stable(next[key]) + "." };
    });
    const adapted = [];
    if (changed.includes("rail_diameter_mm") || changed.includes("diametral_clearance_mm")) adapted.push({ id: "clamp_inner_diameter_mm", description: "Clamp bore regenerates from rail evidence plus declared diametral clearance." });
    if (changed.includes("machine_profile_id")) adapted.push({ id: "build_contract.machine", description: "Build envelope, time estimate, and package target recompute for the selected capability profile." });
    if (changed.some(function (key) { return /wall|rib|arm|neck/.test(key); })) adapted.push({ id: "load-model", description: "The preliminary bending model, mass, print time, and cost all recompute." });
    return {
      directly_changed: direct,
      automatically_adapted: adapted,
      newly_invalid: [],
      at_risk: [
        { id: "physical-fit", description: "Any rail or clearance change needs a new physical fit observation." },
        { id: "load-case", description: "Rough-water load remains estimated until a supervised physical test is attached." }
      ],
      unaffected: [
        { id: "protected-purpose", description: "The action-camera purpose, camera pose, lid-clearance intent, and approval boundary remain protected." }
      ],
      unknown: [
        { id: "printer-compensation", description: "Printer dimensional compensation is unknown until Reality measurements exist." }
      ]
    };
  }

  function buildPackage(input) {
    const generated = generateGeometry(input);
    const proof = calculateProof(generated.config, generated);
    const design = {
      format: FORMAT_VERSION,
      engine_version: ENGINE_VERSION,
      source_of_truth: "editable parametric intent and revision parameters",
      geometry_derivatives_are_authoritative_source: false,
      config: generated.config,
      scene_operations: generated.scene,
      truth: {
        intended: generated.config.protected_intent,
        calculated: ["parametric geometry", "fit envelope", "build envelope", "mass/time/cost estimates"],
        estimated: ["material allowable", "lateral load behavior", "print time", "cost"],
        unverified: ["physical fit", "rough-water performance", "printer compensation"]
      },
      manufacturing_mesh: deepClone(generated.repair)
    };
    const contract = {
      id: "adaptive-mount-build-contract-v1",
      purpose: generated.config.protected_intent.purpose,
      must: {
        rail_diameter_mm: generated.config.rail_diameter_mm,
        minimum_safety_factor: generated.config.minimum_safety_factor,
        preserve_camera_pose: true,
        preserve_lid_clearance: true,
        material: generated.config.material,
        machine_profile_id: generated.config.machine_profile_id,
        no_hardware_execution: true
      },
      verify: proof.results.map(function (result) { return result.id; }),
      engineering_certification: false
    };
    const threeMf = threeMfBytes(generated);
    const stl = stlBytes(generated);
    const step = stepBytes(generated);
    const readme = Buffer.from(
      "SENTRA Continuum One · Adaptive Mount\r\n" +
      "Your intent, carried into reality.\r\n\r\n" +
      "This package is bound to project " + generated.config.project_id + ", branch " + generated.config.branch_id + ", revision " + generated.config.revision_id + ".\r\n" +
      "The 3MF and STL are mesh manufacturing derivatives. The STEP file is a faceted interchange derivative, not exact B-Rep.\r\n" +
      "The Proof is deterministic but is not engineering certification. Physical fit and rough-water performance remain unverified.\r\n" +
      "No machine was contacted. No upload, print start, purchase, or external action is contained in this package.\r\n",
      "utf8"
    );
    const baseFiles = [
      { name: "adaptive-mount.3mf", bytes: threeMf, role: "preferred additive derivative" },
      { name: "adaptive-mount.stl", bytes: stl, role: "compatibility mesh derivative" },
      { name: "adaptive-mount.step", bytes: step, role: "faceted CAD interchange derivative" },
      { name: "DESIGN.json", bytes: Buffer.from(stable(design), "utf8"), role: "editable parametric design truth" },
      { name: "BUILD-CONTRACT.json", bytes: Buffer.from(stable(contract), "utf8"), role: "testable outcome contract" },
      { name: "PROOF.json", bytes: Buffer.from(stable(proof), "utf8"), role: "deterministic validation evidence" },
      { name: "README.txt", bytes: readme, role: "truth and authority boundary" }
    ];
    const manifest = {
      format: "sentra.continuum.build-package.v1",
      engine_version: ENGINE_VERSION,
      created_at: generated.config.artifact_timestamp,
      project_id: generated.config.project_id,
      branch_id: generated.config.branch_id,
      revision_id: generated.config.revision_id,
      proposal_id: generated.config.proposal_id,
      target: generated.config.machine_profile_id,
      compatibility_level: generated.config.machine_profile.compatibility_level,
      manufacturing_mesh: {
        deterministic_repair: deepClone(generated.repair),
        watertight_edge_audit_passed: proof.metrics.watertight_edge_audit_passed,
        boundary_edge_count: proof.metrics.boundary_edge_proxy_count,
        non_manifold_edge_count: proof.metrics.non_manifold_edge_proxy_count
      },
      authority: {
        exact_artifact_approval_required: true,
        hardware_execution_available: false,
        external_upload_available: false
      },
      design_digest_sha256: sha256(Buffer.from(stable(design), "utf8")),
      files: baseFiles.map(function (file) {
        return { path: file.name, bytes: file.bytes.length, sha256: sha256(file.bytes), role: file.role };
      })
    };
    const files = baseFiles.concat([{ name: "MANIFEST.json", bytes: Buffer.from(stable(manifest), "utf8") }]);
    const bytes = zipStore(files);
    return {
      bytes: bytes,
      package_hash: sha256(bytes),
      package_name: "continuum-one-adaptive-mount-" + generated.config.branch_id + "-" + generated.config.revision_id + ".continuum-build.zip",
      manifest: manifest,
      proof: proof,
      design: design,
      geometry: generated.geometry,
      triangles: generated.triangles
    };
  }

  function defaultBranches(input) {
    return ["low-profile", "balanced", "reinforced"].map(function (branchId) {
      return normalizeConfig(Object.assign({}, input || {}, { branch_id: branchId }));
    });
  }

  return Object.freeze({
    ENGINE_VERSION: ENGINE_VERSION,
    FORMAT_VERSION: FORMAT_VERSION,
    fixedRepairPointCeiling: false,
    fixedDimensionCeiling: false,
    MACHINE_PROFILES: MACHINE_PROFILES,
    BRANCH_PRESETS: BRANCH_PRESETS,
    normalizeConfig: normalizeConfig,
    defaultBranches: defaultBranches,
    designScene: designScene,
    generateGeometry: generateGeometry,
    calculateProof: calculateProof,
    meshMetrics: meshMetrics,
    repairTJunctions: repairTJunctions,
    ripple: ripple,
    buildPackage: buildPackage,
    zipStore: zipStore,
    stableStringify: stable
  });
});
