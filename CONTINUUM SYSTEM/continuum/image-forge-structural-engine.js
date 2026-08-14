(function (global) {
  "use strict";

  const VERSION = "3.9.5-contour-safe-bidirectional-blueprints";
  const VIEW_KEYS = Object.freeze(["front", "back", "side", "top"]);
  const VIEW_AXES = Object.freeze({
    front: Object.freeze({ horizontal: "x", vertical: "y", surface: "anterior" }),
    back: Object.freeze({ horizontal: "x", vertical: "y", surface: "posterior" }),
    side: Object.freeze({ horizontal: "z", vertical: "y", surface: "lateral" }),
    top: Object.freeze({ horizontal: "x", vertical: "z", surface: "superior" })
  });
  const TRUTH_STATES = Object.freeze(["observed", "calculated", "inferred", "unknown"]);
  const DEFAULT_TRANSFORM = Object.freeze({
    translateX: 0,
    translateY: 0,
    scaleX: 1,
    scaleY: 1,
    rotateDeg: 0,
    flipX: false,
    lockAspect: true
  });

  const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
  const finite = value => Number.isFinite(Number(value));
  const clone = value => JSON.parse(JSON.stringify(value));

  const REQUIRED_PARTS = Object.freeze([
    "helmet", "chest", "abdomen", "pelvis",
    "right-shoulder", "left-shoulder",
    "right-upper-arm", "left-upper-arm", "right-elbow", "left-elbow",
    "right-forearm", "left-forearm", "right-hand", "left-hand",
    "right-thigh", "left-thigh", "right-knee", "left-knee",
    "right-shin", "left-shin", "right-boot", "left-boot"
  ]);

  const CONNECTION_GRAPH = Object.freeze([
    ["helmet", "chest", "neck"],
    ["chest", "abdomen", "thoracic-lumbar"],
    ["abdomen", "pelvis", "lumbar-pelvic"],
    ["chest", "right-shoulder", "right-shoulder-root"],
    ["chest", "left-shoulder", "left-shoulder-root"],
    ["right-shoulder", "right-upper-arm", "right-shoulder"],
    ["left-shoulder", "left-upper-arm", "left-shoulder"],
    ["right-upper-arm", "right-elbow", "right-elbow"],
    ["left-upper-arm", "left-elbow", "left-elbow"],
    ["right-elbow", "right-forearm", "right-forearm-root"],
    ["left-elbow", "left-forearm", "left-forearm-root"],
    ["right-forearm", "right-hand", "right-wrist"],
    ["left-forearm", "left-hand", "left-wrist"],
    ["pelvis", "right-thigh", "right-hip"],
    ["pelvis", "left-thigh", "left-hip"],
    ["right-thigh", "right-knee", "right-knee"],
    ["left-thigh", "left-knee", "left-knee"],
    ["right-knee", "right-shin", "right-shin-root"],
    ["left-knee", "left-shin", "left-shin-root"],
    ["right-shin", "right-boot", "right-ankle"],
    ["left-shin", "left-boot", "left-ankle"]
  ].map(row => Object.freeze({ parent: row[0], child: row[1], joint: row[2], id: `${row[0]}--${row[1]}` })));

  function sanitizeTransform(value) {
    const source = value && typeof value === "object" ? value : {};
    const finiteValue = (candidate, fallback = 0) => Number.isFinite(Number(candidate)) ? Number(candidate) : fallback;
    const positiveValue = (candidate, fallback = 1) => Number.isFinite(Number(candidate)) && Number(candidate) > 0 ? Number(candidate) : fallback;
    const rawRotation = finiteValue(source.rotateDeg, 0);
    return {
      translateX: finiteValue(source.translateX, 0),
      translateY: finiteValue(source.translateY, 0),
      scaleX: positiveValue(source.scaleX, 1),
      scaleY: positiveValue(source.scaleY, 1),
      rotateDeg: ((rawRotation % 360) + 360) % 360,
      flipX: source.flipX === true,
      lockAspect: source.lockAspect !== false
    };
  }

  function applyReferenceTransform(point, transform) {
    if (!Array.isArray(point) || point.length < 2) return null;
    const t = sanitizeTransform(transform);
    const sign = t.flipX ? -1 : 1;
    const radians = t.rotateDeg * Math.PI / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const x = (Number(point[0]) - 0.5) * t.scaleX * sign;
    const y = (Number(point[1]) - 0.5) * t.scaleY;
    return [
      0.5 + x * cos - y * sin + t.translateX,
      0.5 + x * sin + y * cos + t.translateY
    ];
  }

  function inverseReferenceTransform(point, transform) {
    if (!Array.isArray(point) || point.length < 2) return null;
    const t = sanitizeTransform(transform);
    const sign = t.flipX ? -1 : 1;
    const radians = -t.rotateDeg * Math.PI / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const x = Number(point[0]) - 0.5 - t.translateX;
    const y = Number(point[1]) - 0.5 - t.translateY;
    const unrotatedX = x * cos - y * sin;
    const unrotatedY = x * sin + y * cos;
    return [
      0.5 + (unrotatedX / t.scaleX) * sign,
      0.5 + unrotatedY / t.scaleY
    ];
  }

  function nativeAspect(source) {
    const width = Number(source?.originalWidth || source?.width || 0);
    const height = Number(source?.originalHeight || source?.height || 0);
    return width > 0 && height > 0 ? width / height : null;
  }

  function effectiveAspect(source) {
    const aspect = nativeAspect(source);
    if (!aspect) return null;
    const t = sanitizeTransform(source?.referenceTransform);
    const radians = Math.abs(t.rotateDeg) * Math.PI / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));
    const width = aspect * t.scaleX;
    const height = t.scaleY;
    return (width * cos + height * sin) / Math.max(0.000001, width * sin + height * cos);
  }

  function fitRect(source, viewportWidth, viewportHeight) {
    const aspect = nativeAspect(source);
    const vw = Math.max(1, Number(viewportWidth) || 1);
    const vh = Math.max(1, Number(viewportHeight) || 1);
    if (!aspect) return { x: 0, y: 0, width: vw, height: vh, scale: 1, aspect: vw / vh };
    let width = vw;
    let height = width / aspect;
    if (height > vh) {
      height = vh;
      width = height * aspect;
    }
    return {
      x: (vw - width) / 2,
      y: (vh - height) / 2,
      width,
      height,
      scale: width / Math.max(1, Number(source?.originalWidth || source?.width || 1)),
      aspect
    };
  }

  function imageToWorld(view, point) {
    const u = Number(point?.[0]);
    const v = Number(point?.[1]);
    if (!finite(u) || !finite(v) || !VIEW_AXES[view]) return { x: null, y: null, z: null };
    if (view === "front") return { x: 0.5 - u, y: 0.5 - v, z: null };
    if (view === "back") return { x: u - 0.5, y: 0.5 - v, z: null };
    if (view === "side") return { x: null, y: 0.5 - v, z: u - 0.5 };
    return { x: 0.5 - u, y: null, z: v - 0.5 };
  }

  function worldToImage(view, point) {
    if (!VIEW_AXES[view] || !point) return null;
    if (view === "front" && finite(point.x) && finite(point.y)) return [0.5 - Number(point.x), 0.5 - Number(point.y)];
    if (view === "back" && finite(point.x) && finite(point.y)) return [0.5 + Number(point.x), 0.5 - Number(point.y)];
    if (view === "side" && finite(point.z) && finite(point.y)) return [0.5 + Number(point.z), 0.5 - Number(point.y)];
    if (view === "top" && finite(point.x) && finite(point.z)) return [0.5 - Number(point.x), 0.5 + Number(point.z)];
    return null;
  }

  function sharedAxes(a, b) {
    const left = VIEW_AXES[a];
    const right = VIEW_AXES[b];
    if (!left || !right) return [];
    return ["x", "y", "z"].filter(axis => [left.horizontal, left.vertical].includes(axis) && [right.horizontal, right.vertical].includes(axis));
  }

  function box(value) {
    if (Array.isArray(value) && value.length >= 4) return { x: Number(value[0]), y: Number(value[1]), w: Number(value[2]), h: Number(value[3]) };
    if (value && typeof value === "object") return { x: Number(value.x || 0), y: Number(value.y || 0), w: Number(value.w ?? value.width ?? 0), h: Number(value.h ?? value.height ?? 0) };
    return null;
  }

  function canonicalPartId(value) {
    let id = String(value?.id || value?.label || value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    id = id.replace(/-(armor|cover|shell|gauntlet)$/g, "");
    if (/^(head|head-shell|helmet-shell)$/.test(id)) return "helmet";
    if (/^(torso|torso-armor|chest-plate)$/.test(id)) return "chest";
    if (/^(waist|hip|hip-armor|pelvis-armor)$/.test(id)) return "pelvis";
    if (/lower-leg/.test(id)) id = id.replace(/lower-leg/g, "shin");
    if (/foot/.test(id)) id = id.replace(/foot/g, "boot");
    return id;
  }

  function identityConfirmed(part, view) {
    const state = String(part?.visibility_state || "").toLowerCase();
    if (["occluded", "unknown", "not-visible", "not_visible"].includes(state)) return false;
    if (part?.owner_confirmed === true && state === "user-confirmed") return true;
    if (view === "side" || view === "top") {
      return part?.identity_confirmed === true && Number(part?.evidence_pass_count || 0) >= 2;
    }
    return (part?.identity_confirmed === true || part?.structural_hypothesis_confirmed === true) && Number(part?.evidence_pass_count || 0) >= 2;
  }

  function componentMap(analysis, options = {}) {
    const view = String(options.view || analysis?.view || "front");
    const confirmedOnly = options.confirmedOnly === true;
    const map = new Map();
    for (const part of Array.isArray(analysis?.components) ? analysis.components : []) {
      const id = canonicalPartId(part);
      if (!id || map.has(id)) continue;
      if (confirmedOnly && !identityConfirmed(part, view)) continue;
      const bounds = box(part.bbox || part.image_bbox);
      if (!bounds || !finite(bounds.x) || !finite(bounds.y) || !(bounds.w > 0) || !(bounds.h > 0)) continue;
      map.set(id, { ...part, id, bbox: bounds });
    }
    return map;
  }

  function centerOf(part) {
    const b = box(part?.bbox);
    return b ? [b.x + b.w / 2, b.y + b.h / 2] : null;
  }

  function pointOnBoxToward(part, other) {
    const b = box(part?.bbox);
    const c = centerOf(part);
    const target = centerOf(other);
    if (!b || !c || !target) return null;
    const dx = target[0] - c[0];
    const dy = target[1] - c[1];
    const halfW = Math.max(0.000001, b.w / 2);
    const halfH = Math.max(0.000001, b.h / 2);
    const factor = Math.max(Math.abs(dx) / halfW, Math.abs(dy) / halfH, 0.000001);
    return [c[0] + dx / factor, c[1] + dy / factor];
  }

  function pointDistanceToBox(point, part) {
    const b = box(part?.bbox);
    if (!Array.isArray(point) || point.length < 2 || !b) return Infinity;
    const x = Number(point[0]), y = Number(point[1]);
    if (!finite(x) || !finite(y)) return Infinity;
    const dx = Math.max(b.x - x, 0, x - (b.x + b.w));
    const dy = Math.max(b.y - y, 0, y - (b.y + b.h));
    return Math.hypot(dx, dy);
  }

  function maskSupportAtPoint(source, point, threshold) {
    if (!source?.mask || !source.width || !source.height || !Array.isArray(point) || point.length < 2) return null;
    const width = Math.max(1, Number(source.width)), height = Math.max(1, Number(source.height));
    const cx = Math.round(clamp(point[0], 0, 1) * (width - 1));
    const cy = Math.round(clamp(point[1], 0, 1) * (height - 1));
    const radius = Math.max(2, Math.round(Math.min(width, height) * .009));
    let supported = 0, sampled = 0;
    for (let y = Math.max(0, cy - radius); y <= Math.min(height - 1, cy + radius); y += 1) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(width - 1, cx + radius); x += 1) {
        if ((x-cx)*(x-cx)+(y-cy)*(y-cy) > radius*radius) continue;
        sampled += 1;
        if (Number(source.mask[y * width + x] || 0) >= threshold) supported += 1;
      }
    }
    return { threshold, supported_pixels:supported, sampled_pixels:sampled, coverage:sampled ? supported / sampled : 0 };
  }

  function jointLandmarkKey(edge) {
    const aliases = {
      "right-forearm-root":"right_elbow", "left-forearm-root":"left_elbow",
      "right-shin-root":"right_knee", "left-shin-root":"left_knee",
      "lumbar-pelvic":"pelvis_center", neck:"neck"
    };
    return (aliases[edge?.joint] || String(edge?.joint || "")).replace(/-/g, "_");
  }

  function connectionJointEvidence(view, edge, analysis, parent, child, source) {
    const key = jointLandmarkKey(edge);
    const objectPoint = analysis?.landmarks?.[key];
    if (!key || !Array.isArray(objectPoint) || objectPoint.length < 2) return null;
    const imagePoint = analysis?.image_landmarks?.[key] || (() => {
      const bounds = analysis?.object_bounds;
      if (!bounds) return null;
      return [Number(bounds.x) + Number(objectPoint[0]) * Number(bounds.w), Number(bounds.y) + Number(objectPoint[1]) * Number(bounds.h)];
    })();
    const low = maskSupportAtPoint(source, imagePoint, .34);
    const high = maskSupportAtPoint(source, imagePoint, .54);
    const parentDistance = pointDistanceToBox(objectPoint, parent);
    const childDistance = pointDistanceToBox(objectPoint, child);
    const proximityTolerance = /wrist/.test(key) ? .16 : .13;
    const ownerConfirmed = Array.isArray(analysis?.manual_landmark_ids) && analysis.manual_landmark_ids.includes(key);
    const calculatedMaskSupport = Boolean(low && high && low.coverage >= .35 && high.coverage >= .35 && parentDistance <= proximityTolerance && childDistance <= proximityTolerance);
    // A point placed through the explicit connection-proof editor is direct owner
    // evidence. It is allowed to establish the joint location even when an image
    // mask has a visual gap between separate armor shells. Front/Back residual
    // agreement is still required, and the result remains labeled user-confirmed.
    const supported = ownerConfirmed || calculatedMaskSupport;
    return {
      key,
      object_point: [Number(objectPoint[0]), Number(objectPoint[1])],
      image_point: imagePoint ? [Number(imagePoint[0]), Number(imagePoint[1])] : null,
      parent_distance: parentDistance,
      child_distance: childDistance,
      proximity_tolerance: proximityTolerance,
      threshold_support: [low, high],
      owner_confirmed: ownerConfirmed,
      owner_connection_proof: ownerConfirmed,
      mask_corroborated: calculatedMaskSupport,
      supported,
      truth_state: ownerConfirmed ? (calculatedMaskSupport ? "user-confirmed-mask-corroborated" : "user-confirmed-connection-point") : "calculated-dual-threshold-mask-corroborated"
    };
  }

  function applyOwnerConnectionPoint(analysis, source, edge, imagePoint) {
    const key = jointLandmarkKey(edge);
    if (!analysis || !source || !key || !Array.isArray(imagePoint) || imagePoint.length < 2) return false;
    const point = [clamp(imagePoint[0], 0, 1), clamp(imagePoint[1], 0, 1)];
    const bounds = analysis.object_bounds || source.objectBounds || { x:0, y:0, w:1, h:1 };
    const objectPoint = [
      clamp((point[0] - Number(bounds.x || 0)) / Math.max(0.000001, Number(bounds.w || 1)), 0, 1),
      clamp((point[1] - Number(bounds.y || 0)) / Math.max(0.000001, Number(bounds.h || 1)), 0, 1)
    ];
    analysis.image_landmarks = { ...(analysis.image_landmarks || {}), [key]: point };
    analysis.landmarks = { ...(analysis.landmarks || {}), [key]: objectPoint };
    analysis.manual_landmark_ids = [...new Set([...(analysis.manual_landmark_ids || []), key])];
    return true;
  }

  function transformedPoint(view, point, sources) {
    return applyReferenceTransform(point, sources?.[view]?.referenceTransform || DEFAULT_TRANSFORM);
  }

  function worldComponentCenter(view, part, sources) {
    const point = transformedPoint(view, centerOf(part), sources);
    return point ? imageToWorld(view, point) : { x: null, y: null, z: null };
  }

  function placementRows(analyses, sources, tolerance) {
    const maps = Object.fromEntries(VIEW_KEYS.map(view => [view, componentMap(analyses?.[view], { view, confirmedOnly: true })]));
    const rows = [];
    for (const id of REQUIRED_PARTS) {
      for (let a = 0; a < VIEW_KEYS.length; a += 1) {
        for (let b = a + 1; b < VIEW_KEYS.length; b += 1) {
          const viewA = VIEW_KEYS[a];
          const viewB = VIEW_KEYS[b];
          const axes = sharedAxes(viewA, viewB);
          if (!axes.length || !maps[viewA].has(id) || !maps[viewB].has(id)) continue;
          const pointA = worldComponentCenter(viewA, maps[viewA].get(id), sources);
          const pointB = worldComponentCenter(viewB, maps[viewB].get(id), sources);
          const deltas = axes.map(axis => Math.abs(Number(pointA[axis]) - Number(pointB[axis]))).filter(Number.isFinite);
          if (!deltas.length) continue;
          const residual = Math.sqrt(deltas.reduce((sum, value) => sum + value * value, 0) / deltas.length);
          rows.push({
            id: `${id}:${viewA}-${viewB}`,
            part_id: id,
            views: [viewA, viewB],
            shared_axes: axes,
            residual,
            tolerance,
            passed: residual <= tolerance,
            truth_state: "calculated"
          });
        }
      }
    }
    return rows;
  }

  function connectionObservation(view, edge, map, sources, analysis) {
    const parent = map.get(edge.parent);
    const child = map.get(edge.child);
    if (!parent || !child) return null;
    const parentPoint = transformedPoint(view, pointOnBoxToward(parent, child), sources);
    const childPoint = transformedPoint(view, pointOnBoxToward(child, parent), sources);
    if (!parentPoint || !childPoint) return null;
    const gap = Math.hypot(parentPoint[0] - childPoint[0], parentPoint[1] - childPoint[1]);
    const jointEvidence = connectionJointEvidence(view, edge, analysis, parent, child, sources?.[view]);
    const boxMidpoint = [(parentPoint[0] + childPoint[0]) / 2, (parentPoint[1] + childPoint[1]) / 2];
    const jointPoint = jointEvidence?.supported ? transformedPoint(view, jointEvidence.object_point, sources) : null;
    const midpoint = jointPoint || boxMidpoint;
    return {
      view,
      gap,
      parent_point: parentPoint,
      child_point: childPoint,
      box_midpoint: boxMidpoint,
      midpoint,
      world_midpoint: imageToWorld(view, midpoint),
      joint_evidence: jointEvidence,
      connection_location_basis: jointPoint ? "dual-threshold-mask-corroborated-joint-anchor" : "nearest-component-boundaries",
      truth_state: "calculated"
    };
  }

  function connectionRows(analyses, sources, gapTolerance, residualTolerance) {
    const maps = Object.fromEntries(VIEW_KEYS.map(view => [view, componentMap(analyses?.[view], { view, confirmedOnly: true })]));
    const shapeSupportViews = ["side", "top"].filter(view => analyses?.[view]?.evidence_summary?.usable_for_depth === true);
    const globalShapeSupportViews = shapeSupportViews.filter(view => analyses?.[view]?.evidence_summary?.envelope_only === true);
    const rows = [];
    for (const edge of CONNECTION_GRAPH) {
      const observations = VIEW_KEYS.map(view => connectionObservation(view, edge, maps[view], sources, analyses?.[view])).filter(Boolean);
      const byView = Object.fromEntries(observations.map(item => [item.view, item]));
      const pairResiduals = [];
      for (let a = 0; a < VIEW_KEYS.length; a += 1) {
        for (let b = a + 1; b < VIEW_KEYS.length; b += 1) {
          const viewA = VIEW_KEYS[a], viewB = VIEW_KEYS[b], axes = sharedAxes(viewA, viewB);
          if (!byView[viewA] || !byView[viewB] || !axes.length) continue;
          const deltas = axes
            .map(axis => Math.abs(Number(byView[viewA].world_midpoint[axis]) - Number(byView[viewB].world_midpoint[axis])))
            .filter(Number.isFinite);
          if (!deltas.length) continue;
          const residual = Math.sqrt(deltas.reduce((sum, value) => sum + value * value, 0) / deltas.length);
          pairResiduals.push({ views: [viewA, viewB], shared_axes: axes, residual, tolerance: residualTolerance, passed: residual <= residualTolerance });
        }
      }
      const maxObservedGap = observations.length ? Math.max(...observations.map(item => item.gap)) : 1;
      const maxResidual = pairResiduals.length ? Math.max(...pairResiduals.map(item => item.residual)) : null;
      const requiredSemanticViews = ["front", "back"];
      const missingSemanticComponents = Object.fromEntries(requiredSemanticViews.map(view => [view,[edge.parent,edge.child].filter(id=>!maps[view].has(id))]));
      const missingSemanticViews = requiredSemanticViews.filter(view => missingSemanticComponents[view].length>0);
      const semanticObservations = requiredSemanticViews.map(view => byView[view]).filter(Boolean);
      const maxSemanticGap = semanticObservations.length ? Math.max(...semanticObservations.map(item => item.gap)) : 1;
      const semanticConnectionSupport = semanticObservations.length === requiredSemanticViews.length && semanticObservations.every(item => item.gap <= gapTolerance || item.joint_evidence?.supported === true);
      const occludedViews = VIEW_KEYS.filter(view => !byView[view] && !missingSemanticViews.includes(view));
      const semanticPairResiduals = pairResiduals.filter(item => item.views.includes("front") && item.views.includes("back"));
      const semanticResidualSupport = semanticPairResiduals.length > 0 && semanticPairResiduals.every(item => item.passed);
      const semanticMaxResidual = semanticPairResiduals.length ? Math.max(...semanticPairResiduals.map(item => item.residual)) : null;
      const failureReasons = [];
      if (missingSemanticViews.length) failureReasons.push(`missing confirmed ${missingSemanticViews.map(view=>`${view}: ${missingSemanticComponents[view].join(" + ")}`).join("; ")}`);
      if (shapeSupportViews.length !== 2) failureReasons.push("Side/Top shape support is incomplete");
      if (!semanticConnectionSupport && !missingSemanticViews.length) failureReasons.push("Front/Back component gaps exceed tolerance without a dual-threshold mask-corroborated joint anchor");
      if (!semanticResidualSupport && !missingSemanticViews.length) failureReasons.push("Front/Back connection locations disagree across shared axes");
      const ownerProofViews = requiredSemanticViews.filter(view => byView[view]?.joint_evidence?.owner_connection_proof === true);
      const passed = missingSemanticViews.length === 0 && shapeSupportViews.length === 2 && semanticConnectionSupport && semanticResidualSupport;
      rows.push({
        ...edge,
        observations,
        max_gap: maxSemanticGap,
        max_semantic_gap: maxSemanticGap,
        max_observed_gap: maxObservedGap,
        gap_tolerance: gapTolerance,
        pair_residuals: pairResiduals,
        cross_view_residual: semanticMaxResidual,
        max_observed_cross_view_residual: maxResidual,
        residual_tolerance: residualTolerance,
        required_semantic_views: requiredSemanticViews,
        missing_semantic_views: missingSemanticViews,
        missing_semantic_components: missingSemanticComponents,
        visible_semantic_views: observations.map(item => item.view),
        occluded_or_unconfirmed_views: occludedViews,
        shape_support_views: shapeSupportViews.slice(),
        global_shape_support_views: globalShapeSupportViews.slice(),
        semantic_connection_support: semanticConnectionSupport,
        semantic_residual_support: semanticResidualSupport,
        owner_connection_proof_views: ownerProofViews,
        owner_connection_proof_complete: ownerProofViews.length === requiredSemanticViews.length,
        secondary_component_gaps_are_shape_only: true,
        failure_reasons: failureReasons,
        passed,
        truth_state: passed ? "calculated" : "unknown"
      });
    }
    return rows;
  }

  function evaluateStructure(input = {}) {
    const analyses = input.analyses || {};
    const sources = input.sources || {};
    const options = input.options || {};
    const placementTolerance = clamp(options.placementTolerance ?? 0.095, 0.01, 0.25);
    const gapTolerance = clamp(options.connectionGapTolerance ?? 0.20, 0.02, 0.35);
    const residualTolerance = clamp(options.connectionResidualTolerance ?? 0.105, 0.01, 0.25);
    const missing_sources = VIEW_KEYS.filter(view => !sources[view]);
    const missing_analyses = VIEW_KEYS.filter(view => !analyses[view]);
    const maps = Object.fromEntries(VIEW_KEYS.map(view => [view, componentMap(analyses[view], { view, confirmedOnly: true })]));
    const coverage = Object.fromEntries(VIEW_KEYS.map(view => [view, REQUIRED_PARTS.filter(id => maps[view].has(id)).length / REQUIRED_PARTS.length]));
    const viewEvidence = Object.fromEntries(VIEW_KEYS.map(view => [view, {
      confirmed_components: maps[view].size,
      occluded_or_unconfirmed_components: Math.max(0, (analyses?.[view]?.components?.length || 0) - maps[view].size),
      independent_passes: Number(analyses?.[view]?.evidence_summary?.independent_passes || 0),
      usable_for_depth: view === "front" || view === "back" ? true : analyses?.[view]?.evidence_summary?.usable_for_depth === true,
      depth_sections: Number(analyses?.[view]?.evidence_summary?.depth_sections || 0),
      envelope_only: analyses?.[view]?.evidence_summary?.envelope_only === true,
      evidence_mode: String(analyses?.[view]?.evidence_summary?.evidence_mode || "")
    }]));
    const fabricatedMatches = [];
    for (const view of ["side", "top"]) {
      for (const part of Array.isArray(analyses?.[view]?.components) ? analyses[view].components : []) {
        if (!identityConfirmed(part, view)) fabricatedMatches.push({ view, part_id: canonicalPartId(part), reason: "secondary-view identity was neither independently confirmed twice nor explicitly owner-confirmed with labeled extents" });
      }
    }
    const placements = placementRows(analyses, sources, placementTolerance);
    const connections = connectionRows(analyses, sources, gapTolerance, residualTolerance);
    const failedPlacements = placements.filter(row => !row.passed);
    const failedConnections = connections.filter(row => !row.passed);
    const evidenceChecks = [
      { id: "front-coverage", passed: coverage.front >= 0.9 },
      { id: "back-coverage", passed: coverage.back >= 0.9 },
      { id: "side-depth-evidence", passed: viewEvidence.side.usable_for_depth },
      { id: "top-depth-evidence", passed: viewEvidence.top.usable_for_depth },
      { id: "no-fabricated-secondary-matches", passed: fabricatedMatches.length === 0 }
    ];
    const checked = evidenceChecks.length + placements.length + connections.length;
    const passed = evidenceChecks.filter(row => row.passed).length + placements.filter(row => row.passed).length + connections.filter(row => row.passed).length;
    const registrationPercent = checked ? Math.round(passed / checked * 100) : 0;
    const failures = [];
    missing_sources.forEach(view => failures.push({ type: "missing-reference", view, message: `${view.toUpperCase()} reference is required for structural Build 3D.` }));
    missing_analyses.forEach(view => failures.push({ type: "missing-analysis", view, message: `${view.toUpperCase()} structural analysis is missing.` }));
    if (coverage.front < 0.9) failures.push({ type: "component-coverage", view: "front", message: "Front structural component coverage is incomplete." });
    if (coverage.back < 0.9) failures.push({ type: "component-coverage", view: "back", message: "Back structural component coverage is incomplete." });
    if (!viewEvidence.side.usable_for_depth) failures.push({ type: "view-evidence", view: "side", message: "Side depth evidence was not independently confirmed from visible components or a two-threshold silhouette envelope." });
    if (!viewEvidence.top.usable_for_depth) failures.push({ type: "view-evidence", view: "top", message: "Top width/depth evidence was not independently confirmed from visible components or a two-threshold X/Z envelope." });
    if (fabricatedMatches.length) failures.push({ type: "fabricated-secondary-match", views: ["side", "top"], count: fabricatedMatches.length, message: `${fabricatedMatches.length} Side/Top component match${fabricatedMatches.length === 1 ? " was" : "es were"} projected from another view instead of independently confirmed.` });
    failedPlacements.forEach(row => failures.push({ type: "placement", part_id: row.part_id, views: row.views, residual: row.residual, tolerance: row.tolerance, message: `${row.part_id} placement disagrees between ${row.views.join(" and ")}.` }));
    failedConnections.forEach(row => failures.push({ type: "connection", connection_id: row.id, views: row.missing_semantic_views, missing_components:row.missing_semantic_components, residual: row.cross_view_residual, max_gap: row.max_gap, reasons:row.failure_reasons, message: `${row.parent} → ${row.child} is not confirmed: ${row.failure_reasons.join("; ") || "the structural connection evidence is incomplete"}.` }));
    const ready = missing_sources.length === 0 && missing_analyses.length === 0 && coverage.front >= 0.9 && coverage.back >= 0.9 && viewEvidence.side.usable_for_depth && viewEvidence.top.usable_for_depth && fabricatedMatches.length === 0 && failedPlacements.length === 0 && failedConnections.length === 0 && registrationPercent === 100;
    return {
      format: "sentra.continuum.image-forge-structural-audit.v2",
      version: VERSION,
      ready,
      registration_percent: registrationPercent,
      required_views: VIEW_KEYS.slice(),
      missing_sources,
      missing_analyses,
      component_coverage: coverage,
      view_evidence: viewEvidence,
      fabricated_secondary_matches: fabricatedMatches,
      occlusion_aware: true,
      placements,
      connections,
      failures,
      tolerances: {
        placement_normalized: placementTolerance,
        connection_gap_normalized: gapTolerance,
        connection_residual_normalized: residualTolerance
      },
      truth: {
        references: "observed",
        anchors_and_residuals: "calculated",
        secondary_view_component_identity: "observed only after two independent visibility passes",
        primary_view_recovered_structure: "calculated only after two independent mask-threshold passes; never presented as observed identity",
        occluded_components: "unknown instead of fabricated",
        hidden_surfaces: "inferred",
        physical_accuracy_and_internal_structure: "unknown"
      },
      evaluated_at: new Date().toISOString()
    };
  }

  function buildPassLedger(audit, analyses = {}, meta = {}) {
    const frontParts = componentMap(analyses.front, { view: "front", confirmedOnly: true }).size;
    const backParts = componentMap(analyses.back, { view: "back", confirmedOnly: true }).size;
    const landmarkCount = Object.keys(analyses.front?.landmarks || {}).length;
    const placementPassed = audit.placements.filter(row => row.passed).length;
    const connectionPassed = audit.connections.filter(row => row.passed).length;
    const pass = (id, label, status, summary, truth_state, details = {}) => ({ id, label, status, summary, truth_state, details });
    return [
      pass("evidence", "Evidence quality", audit.missing_sources.length ? "blocked" : "passed", audit.missing_sources.length ? `Missing ${audit.missing_sources.join(", ")}.` : "Front, back, side, and top references are present at native aspect.", "observed", { required_views: audit.required_views, missing: audit.missing_sources }),
      pass("anatomy", "Anatomical scaffold", landmarkCount >= 12 ? "passed" : "review", `${landmarkCount} front scaffold landmarks established.`, "calculated", { landmark_count: landmarkCount }),
      pass("components", "Structural components", frontParts >= 20 && backParts >= 20 ? "passed" : "review", `${frontParts} anterior and ${backParts} posterior components carry stable IDs.`, "calculated", { front_parts: frontParts, back_parts: backParts }),
      pass("correspondence", "Cross-view correspondence", audit.placements.length && placementPassed === audit.placements.length ? "passed" : "review", `${placementPassed}/${audit.placements.length} shared-axis placement checks pass.`, "calculated", { passed: placementPassed, checked: audit.placements.length }),
      pass("sections", "Visibility-gated Side/Top sections", audit.view_evidence?.side?.usable_for_depth && audit.view_evidence?.top?.usable_for_depth ? "passed" : "review", `${audit.view_evidence?.side?.confirmed_components || 0} independently visible Side components / ${audit.view_evidence?.top?.confirmed_components || 0} independently visible Top components.${audit.view_evidence?.side?.envelope_only||audit.view_evidence?.top?.envelope_only?" Two-threshold envelopes supply shape constraints where component identities are unresolved.":""} Occluded parts remain unknown.`, audit.view_evidence?.side?.envelope_only||audit.view_evidence?.top?.envelope_only ? "calculated" : "observed", { side: audit.view_evidence?.side, top: audit.view_evidence?.top }),
      pass("connections", "Connection graph", connectionPassed === audit.connections.length ? "passed" : "review", `${connectionPassed}/${audit.connections.length} parent/child connections agree in Front/Back while Side/Top constrain visible depth.`, "calculated", { passed: connectionPassed, checked: audit.connections.length, occlusion_aware: true }),
      pass("contradictions", "Contradiction rescan", audit.failures.length ? "review" : "passed", audit.failures.length ? `${audit.failures.length} conflicts remain after ${Number(meta.rescanAttempts || 0)} bounded regional rescan(s).` : `No unresolved structural contradiction after ${Number(meta.rescanAttempts || 0)} bounded regional rescan(s).`, audit.failures.length ? "unknown" : "calculated", { attempts: Number(meta.rescanAttempts || 0), maximum: Number(meta.maxRescans ?? 2), failures: audit.failures }),
      pass("readiness", "Build readiness", audit.ready ? "passed" : "blocked", audit.ready ? "100% digital anchor registration. BUILD 3D is enabled." : `${audit.registration_percent}% digital anchor registration. BUILD 3D remains blocked.`, audit.ready ? "calculated" : "unknown", { registration_percent: audit.registration_percent, physical_certification: false })
    ];
  }

  function rescanPlan(audit, attempt = 1) {
    const seen = new Set();
    const rows = [];
    for (const failure of audit?.failures || []) {
      const explicitViews = Array.isArray(failure.views) ? failure.views.filter(view => VIEW_KEYS.includes(view)) : [];
      const views = explicitViews.length ? explicitViews : failure.view ? [failure.view] : failure.type === "connection" ? ["front", "back"] : failure.type === "fabricated-secondary-match" ? ["side", "top"] : [];
      for (const view of views) {
        const region = failure.part_id ? regionForPart(failure.part_id) : failure.connection_id ? regionForPart(String(failure.connection_id).split("--")[1]) : "whole";
        const key = `${view}:${region}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({ attempt, view, region, reason: failure.type, bounded: true });
      }
    }
    return rows;
  }

  function regionForPart(id) {
    const value = canonicalPartId(id);
    if (/helmet|head/.test(value)) return "head";
    if (/chest|abdomen|shoulder/.test(value)) return "torso";
    if (/pelvis/.test(value)) return "pelvis";
    if (/arm|elbow|forearm|hand/.test(value)) return value.startsWith("left-") ? "left-arm" : "right-arm";
    if (/thigh|knee|shin|boot/.test(value)) return value.startsWith("left-") ? "left-leg" : "right-leg";
    return "whole";
  }

  function mirrorAnalysisForBack(analysis) {
    const out = clone(analysis || {});
    out.view = "back";
    for (const part of Array.isArray(out.components) ? out.components : []) {
      const b = box(part.bbox);
      if (b) part.bbox = { x: 1 - b.x - b.w, y: b.y, w: b.w, h: b.h };
      if (Array.isArray(part.outline)) part.outline = part.outline.map(point => [1 - Number(point[0]), Number(point[1])]).reverse();
      if (Array.isArray(part.detail_curves)) part.detail_curves = part.detail_curves.map(curve => (Array.isArray(curve) ? curve : curve?.points || []).map(point => [1 - Number(point[0]), Number(point[1])]).reverse());
      part.source_view = "back";
      part.posterior_evidence = true;
      part.truth_state = "observed_posterior_contour_inferred_hidden_depth";
    }
    if (out.landmarks && typeof out.landmarks === "object") {
      for (const [key, point] of Object.entries(out.landmarks)) {
        if (Array.isArray(point) && point.length >= 2) out.landmarks[key] = [1 - Number(point[0]), Number(point[1])];
      }
    }
    out.notes = [...(Array.isArray(out.notes) ? out.notes : []), "Posterior coordinates preserve anatomical left/right by using the explicit back-view projection transform."];
    out.posterior_structural_evidence = true;
    return out;
  }

  function createEditorHistory(transform = DEFAULT_TRANSFORM) {
    return { entries: [sanitizeTransform(transform)], index: 0 };
  }

  function editReference(history, patch = {}) {
    const current = sanitizeTransform(history?.entries?.[history.index] || DEFAULT_TRANSFORM);
    const requested = { ...current, ...patch };
    if (requested.lockAspect && Object.prototype.hasOwnProperty.call(patch, "scaleX") && !Object.prototype.hasOwnProperty.call(patch, "scaleY")) requested.scaleY = patch.scaleX;
    if (requested.lockAspect && Object.prototype.hasOwnProperty.call(patch, "scaleY") && !Object.prototype.hasOwnProperty.call(patch, "scaleX")) requested.scaleX = patch.scaleY;
    const next = sanitizeTransform(requested);
    const entries = (history?.entries || [current]).slice(0, Number(history?.index ?? 0) + 1);
    entries.push(next);
    return { entries, index: entries.length - 1 };
  }

  function undoReference(history) {
    const entries = Array.isArray(history?.entries) && history.entries.length ? history.entries.map(sanitizeTransform) : [sanitizeTransform(DEFAULT_TRANSFORM)];
    return { entries, index: Math.max(0, Number(history?.index || 0) - 1) };
  }

  function redoReference(history) {
    const entries = Array.isArray(history?.entries) && history.entries.length ? history.entries.map(sanitizeTransform) : [sanitizeTransform(DEFAULT_TRANSFORM)];
    return { entries, index: Math.min(entries.length - 1, Number(history?.index || 0) + 1) };
  }

  function editorValue(history) {
    return sanitizeTransform(history?.entries?.[history.index] || DEFAULT_TRANSFORM);
  }

  const API = Object.freeze({
    VERSION,
    VIEW_KEYS,
    VIEW_AXES,
    TRUTH_STATES,
    DEFAULT_TRANSFORM,
    REQUIRED_PARTS,
    CONNECTION_GRAPH,
    sanitizeTransform,
    applyReferenceTransform,
    inverseReferenceTransform,
    nativeAspect,
    effectiveAspect,
    fitRect,
    imageToWorld,
    worldToImage,
    sharedAxes,
    canonicalPartId,
    identityConfirmed,
    componentMap,
    pointDistanceToBox,
    maskSupportAtPoint,
    jointLandmarkKey,
    connectionJointEvidence,
    applyOwnerConnectionPoint,
    evaluateStructure,
    buildPassLedger,
    rescanPlan,
    regionForPart,
    mirrorAnalysisForBack,
    createEditorHistory,
    editReference,
    undoReference,
    redoReference,
    editorValue
  });

  global.ContinuumImageForgeStructuralEngine = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
