"use strict";

const { createId, normalizeNumber, deepClone } = require("./utils");

function parseCreatorScene(value) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value || "[]") : value;
    return Array.isArray(parsed) ? parsed.filter(item => item && typeof item === "object") : [];
  } catch (_) {
    return [];
  }
}

function calculateLegacyMountMetrics(parameters = {}, buildContract = {}) {
  const railDiameter = normalizeNumber(parameters.rail_diameter_mm, 25.4);
  const clampInner = normalizeNumber(parameters.clamp_inner_diameter_mm, railDiameter + 0.2);
  const wall = normalizeNumber(parameters.wall_thickness_mm, 4.0);
  const rib = normalizeNumber(parameters.rib_thickness_mm, 2.4);
  const armHeight = normalizeNumber(parameters.arm_height_mm, 28);
  const baseHeight = normalizeNumber(parameters.base_height_mm, 8);
  const lidClearance = normalizeNumber(parameters.lid_clearance_mm, 5);
  const overhang = normalizeNumber(parameters.max_overhang_deg, 42);
  const material = String(parameters.material || "PETG");
  const creatorScene = parseCreatorScene(parameters.creator_scene_json);
  const visibleCreatorObjects = creatorScene.filter(item => item.visible !== false);
  const lockedCreatorObjects = creatorScene.filter(item => item.locked === true);
  const groupedCreatorObjects = creatorScene.filter(item => item.group_id);
  const targetLoad = normalizeNumber(buildContract?.load?.lateral_n, 89);
  const modeledCapacity = Number(((wall * wall * 15.5) + (rib * 23) + 36).toFixed(2));
  const safetyFactor = targetLoad > 0 ? Number((modeledCapacity / targetLoad).toFixed(2)) : null;
  const estimatedVolume = Number(((railDiameter * wall * 3.1) + (armHeight * wall * 2.4) + (rib * 18)).toFixed(2));
  const estimatedPrintHours = Number(Math.max(0.6, estimatedVolume / 420).toFixed(2));
  const estimatedCost = Number((estimatedVolume * 0.018).toFixed(2));
  return {
    rail_diameter_mm: railDiameter,
    clamp_inner_diameter_mm: clampInner,
    fit_error_mm: Number(Math.abs(clampInner - railDiameter).toFixed(3)),
    total_height_mm: Number((armHeight + baseHeight).toFixed(2)),
    lid_clearance_mm: lidClearance,
    max_overhang_deg: overhang,
    support_free_modeled: overhang <= 45,
    material,
    modeled_capacity_n: modeledCapacity,
    modeled_safety_factor: safetyFactor,
    estimated_volume_cm3_proxy: estimatedVolume,
    estimated_print_hours: estimatedPrintHours,
    estimated_material_cost_usd: estimatedCost,
    creator_object_count: creatorScene.length,
    visible_creator_object_count: visibleCreatorObjects.length,
    locked_creator_object_count: lockedCreatorObjects.length,
    grouped_creator_object_count: groupedCreatorObjects.length,
    creator_geometry_mode: creatorScene.length ? "separate_editable_solids" : "none",
    model_notice: "Legacy adaptive-mount estimate; not an engineering certification."
  };
}

function result(name, status, message, details = {}) {
  return {
    id: createId("validation"),
    name,
    status,
    message,
    truth_layer: "modeled",
    evidence_state: status === "pass" ? "modeled" : (status === "fail" ? "contradicted" : "unknown"),
    method: "continuum.local-production.deterministic-validation",
    details: deepClone(details)
  };
}

function validateLegacyMountArtifact(buildContract, artifactContent, context = {}) {
  const parameters = artifactContent.parameters || {};
  const metrics = calculateLegacyMountMetrics(parameters, buildContract);
  const validations = [];

  const fitTarget = normalizeNumber(buildContract.fit?.diameter_mm, 25.4);
  const fitTolerance = normalizeNumber(buildContract.fit?.tolerance_mm, 0.2);
  validations.push(result(
    "Rail fit envelope",
    Math.abs(metrics.clamp_inner_diameter_mm - fitTarget) <= fitTolerance ? "pass" : "fail",
    `Modeled clamp diameter ${metrics.clamp_inner_diameter_mm} mm against ${fitTarget} ± ${fitTolerance} mm.`,
    { target_mm: fitTarget, tolerance_mm: fitTolerance, actual_mm: metrics.clamp_inner_diameter_mm }
  ));

  const maxHeight = normalizeNumber(buildContract.envelope?.max_height_mm, 40);
  validations.push(result(
    "Gunnel height envelope",
    metrics.total_height_mm <= maxHeight ? "pass" : "fail",
    `Modeled total height ${metrics.total_height_mm} mm; maximum ${maxHeight} mm.`,
    { maximum_mm: maxHeight, actual_mm: metrics.total_height_mm }
  ));

  const minClearance = normalizeNumber(buildContract.clearance?.lid_path_min_mm, 3);
  validations.push(result(
    "Locker-lid clearance",
    metrics.lid_clearance_mm >= minClearance ? "pass" : "fail",
    `Modeled lid clearance ${metrics.lid_clearance_mm} mm; minimum ${minClearance} mm.`,
    { minimum_mm: minClearance, actual_mm: metrics.lid_clearance_mm }
  ));

  const requiredSafetyFactor = normalizeNumber(buildContract.load?.minimum_safety_factor, 2);
  validations.push(result(
    "Preliminary lateral-load model",
    metrics.modeled_safety_factor >= requiredSafetyFactor ? "pass" : "fail",
    `Modeled safety factor ${metrics.modeled_safety_factor}; minimum ${requiredSafetyFactor}.`,
    { minimum_safety_factor: requiredSafetyFactor, modeled_safety_factor: metrics.modeled_safety_factor, load_n: buildContract.load?.lateral_n }
  ));

  const allowedMaterials = buildContract.manufacturing?.materials || ["PETG"];
  validations.push(result(
    "Material target",
    allowedMaterials.includes(metrics.material) ? "pass" : "fail",
    `Artifact material is ${metrics.material}; allowed: ${allowedMaterials.join(", ")}.`,
    { material: metrics.material, allowed_materials: allowedMaterials }
  ));

  if (buildContract.manufacturing?.support_free) {
    validations.push(result(
      "Support-free print model",
      metrics.support_free_modeled ? "pass" : "fail",
      `Maximum modeled overhang ${metrics.max_overhang_deg}°; local support-free guideline 45°.`,
      { max_overhang_deg: metrics.max_overhang_deg }
    ));
  }

  const maxHours = normalizeNumber(buildContract.cost_time?.max_build_hours, 4);
  validations.push(result(
    "Build-time target",
    metrics.estimated_print_hours <= maxHours ? "pass" : "warn",
    `Estimated build time ${metrics.estimated_print_hours} hours; target ${maxHours} hours.`,
    { target_hours: maxHours, estimated_hours: metrics.estimated_print_hours }
  ));

  const maxCost = normalizeNumber(buildContract.cost_time?.max_material_cost_usd, 12);
  validations.push(result(
    "Material-cost target",
    metrics.estimated_material_cost_usd <= maxCost ? "pass" : "warn",
    `Estimated material cost $${metrics.estimated_material_cost_usd}; target $${maxCost}.`,
    { target_usd: maxCost, estimated_usd: metrics.estimated_material_cost_usd }
  ));

  validations.push(result(
    "Creator-added geometry scope",
    metrics.creator_object_count ? "warn" : "pass",
    metrics.creator_object_count
      ? `${metrics.creator_object_count} creator-added object(s) are preserved as separate editable solids. Boolean union/cut, interference, load transfer, and manufacturability are not yet proven.`
      : "No creator-added objects require separate-solid review.",
    {
      creator_object_count: metrics.creator_object_count,
      visible_creator_object_count: metrics.visible_creator_object_count,
      locked_creator_object_count: metrics.locked_creator_object_count,
      grouped_creator_object_count: metrics.grouped_creator_object_count,
      supported_scope: "reversible separate-solid modeling",
      unverified_scope: ["boolean topology", "interference", "load transfer", "manufacturability"]
    }
  ));

  validations.push(result(
    "Physical evidence required",
    "unknown",
    "No physical fit or load observation can be inferred from the digital model. Record a Reality observation after fabrication.",
    { required_observations: buildContract.verify?.physical || [] }
  ));

  const failed = validations.filter(item => item.status === "fail");
  return {
    id: createId("validation-run"),
    project_id: context.projectId || null,
    branch_id: context.branchId || null,
    revision_id: context.revisionId || null,
    artifact_hash: context.artifactHash || null,
    build_contract_id: buildContract.id,
    name: "Legacy adaptive-mount validation",
    status: failed.length ? "fail" : "pass_with_unverified_physical_evidence",
    ready_for_local_export: failed.length === 0,
    engineering_certification: false,
    metrics,
    results: validations,
    created_at: new Date().toISOString()
  };
}

function validVector(value, positive = false) {
  return Array.isArray(value) && value.length === 3 && value.every(item => {
    const number = Number(item);
    return Number.isFinite(number) && (!positive || number > 0);
  });
}

function validateUniversalArtifact(buildContract, artifactContent, context = {}) {
  const parameters = artifactContent.parameters || {};
  const creatorScene = parseCreatorScene(parameters.creator_scene_json);
  const invalidTransforms = creatorScene.filter(item => !validVector(item.position) || !validVector(item.rotation) || !validVector(item.dimensions, true));
  const invalidMeshes = creatorScene.filter(item => item.primitive === "mesh" && (!item.mesh || !Array.isArray(item.mesh.positions) || !Array.isArray(item.mesh.normals) || !Array.isArray(item.mesh.indices)));
  const validations = [];

  validations.push(result(
    "Production project structure",
    artifactContent.project_id && artifactContent.revision_id && artifactContent.branch_id ? "pass" : "fail",
    "The local artifact must remain bound to an exact project, branch, and immutable revision.",
    { project_id:artifactContent.project_id, branch_id:artifactContent.branch_id, revision_id:artifactContent.revision_id }
  ));
  validations.push(result(
    "Editable scene data",
    invalidTransforms.length ? "fail" : "pass",
    invalidTransforms.length
      ? `${invalidTransforms.length} object(s) contain an invalid position, rotation, or dimension.`
      : `${creatorScene.length} editable object(s) passed deterministic scene-schema checks.`,
    { creator_object_count:creatorScene.length, invalid_object_ids:invalidTransforms.map(item=>item.id || null) }
  ));
  validations.push(result(
    "Embedded mesh data",
    invalidMeshes.length ? "fail" : "pass",
    invalidMeshes.length
      ? `${invalidMeshes.length} mesh object(s) are missing required local geometry arrays.`
      : "Every embedded mesh has the arrays required for local reopening and export.",
    { invalid_mesh_ids:invalidMeshes.map(item=>item.id || null) }
  ));
  validations.push(result(
    "Creation content",
    creatorScene.length ? "pass" : "warn",
    creatorScene.length
      ? "The revision contains editable creator geometry."
      : "The workspace is structurally valid but does not contain creator geometry yet.",
    { creator_object_count:creatorScene.length }
  ));
  validations.push(result(
    "Machine boundary",
    "pass",
    "This validation authorizes only an exact local Continuum package. It cannot start a printer, machine, firmware, purchase, upload, or deployment action.",
    { allowed_operation:"continuum.export.package", machine_authority:false }
  ));
  validations.push(result(
    "Physical and engineering evidence",
    "unknown",
    "Digital structure checks do not prove fit, tolerance, strength, safety, manufacturability, electrical behavior, or physical performance.",
    { engineering_certification:false, required_observations:buildContract?.verify?.physical || [] }
  ));

  const failed = validations.filter(item => item.status === "fail");
  return {
    id:createId("validation-run"),
    project_id:context.projectId || null,
    branch_id:context.branchId || null,
    revision_id:context.revisionId || null,
    artifact_hash:context.artifactHash || null,
    build_contract_id:buildContract.id,
    name:"Continuum local-production validation",
    status:failed.length ? "fail" : "pass_with_unverified_physical_evidence",
    ready_for_local_export:failed.length === 0,
    engineering_certification:false,
    metrics:{
      creator_object_count:creatorScene.length,
      visible_creator_object_count:creatorScene.filter(item=>item.visible !== false).length,
      locked_creator_object_count:creatorScene.filter(item=>item.locked === true).length,
      invalid_transform_count:invalidTransforms.length,
      invalid_mesh_count:invalidMeshes.length,
      model_notice:"Deterministic local project validation; not an engineering certification."
    },
    results:validations,
    created_at:new Date().toISOString()
  };
}

function validateLocalArtifact(buildContract, artifactContent, context = {}) {
  const profile = String(artifactContent?.parameters?.workspace_profile || "");
  return profile === "universal_creator"
    ? validateUniversalArtifact(buildContract, artifactContent, context)
    : validateLegacyMountArtifact(buildContract, artifactContent, context);
}

module.exports = {
  calculateLegacyMountMetrics,
  validateLegacyMountArtifact,
  validateUniversalArtifact,
  validateLocalArtifact
};
