"use strict";

const crypto = require("crypto");
const path = require("path");
const engine = require("./adaptive-mount-engine");
const { assert, deepClone } = require("./utils");

const PROJECT_ID = "continuum-one-v370";
const CONTRACT_ID = "adaptive-mount-build-contract-v1";
const CAPABILITY_PROFILE_ID = "continuum-one-package-v1";
const OPERATION = "continuum.export.package";
const TARGET = "local.adaptive-mount-build";

function nowIso() {
  return new Date().toISOString();
}

function id(prefix) {
  return prefix + "-" + crypto.randomUUID().replace(/-/g, "");
}

function latestRevision(state, branchId) {
  const branch = state.branches[branchId];
  return branch && branch.head_revision_id ? state.revisions[branch.head_revision_id] : null;
}

function parameterConfig(config) {
  return {
    workspace_profile: "adaptive_mount_v370",
    units: "mm",
    continuum_one_format: config.format,
    continuum_one_engine_version: config.engine_version,
    rail_diameter_mm: config.rail_diameter_mm,
    diametral_clearance_mm: config.diametral_clearance_mm,
    clamp_inner_diameter_mm: config.clamp_inner_diameter_mm,
    wall_thickness_mm: config.wall_thickness_mm,
    rib_thickness_mm: config.rib_thickness_mm,
    arm_height_mm: config.arm_height_mm,
    neck_thickness_mm: config.neck_thickness_mm,
    clamp_width_mm: config.clamp_width_mm,
    base_height_mm: config.base_thickness_mm,
    base_length_mm: config.base_length_mm,
    base_width_mm: config.base_width_mm,
    base_thickness_mm: config.base_thickness_mm,
    finger_height_mm: config.finger_height_mm,
    finger_thickness_mm: config.finger_thickness_mm,
    finger_gap_mm: config.finger_gap_mm,
    camera_bolt_diameter_mm: config.camera_bolt_diameter_mm,
    clamp_bolt_diameter_mm: config.clamp_bolt_diameter_mm,
    clamp_slit_mm: config.clamp_slit_mm,
    lid_clearance_mm: config.lid_clearance_mm,
    lateral_load_n: config.lateral_load_n,
    minimum_safety_factor: config.minimum_safety_factor,
    max_build_hours: config.max_build_hours,
    max_material_cost_usd: config.max_material_cost_usd,
    max_overhang_deg: 42,
    material: config.material,
    machine_profile_id: config.machine_profile_id,
    machine_profile_json: JSON.stringify(config.machine_profile),
    branch_design_id: config.branch_id,
    protected_intent_json: JSON.stringify(config.protected_intent),
    evidence_state_json: JSON.stringify(config.evidence),
    artifact_timestamp: config.artifact_timestamp,
    creator_scene_json: "[]"
  };
}

function configFromRevision(projectId, revision, overrides) {
  const parameters = revision && revision.parameters || {};
  return engine.normalizeConfig(Object.assign({}, parameters, overrides || {}, {
    project_id: projectId,
    branch_id: String(overrides && overrides.branch_id || parameters.branch_design_id || revision && revision.branch_id || "balanced"),
    revision_id: String(overrides && overrides.revision_id || revision && revision.id || "preview"),
    parent_revision_id: overrides && Object.prototype.hasOwnProperty.call(overrides, "parent_revision_id")
      ? overrides.parent_revision_id
      : revision && revision.parent_revision_id || null,
    artifact_timestamp: String(overrides && overrides.artifact_timestamp || parameters.artifact_timestamp || revision && revision.created_at || nowIso()),
    machine_profile_id: String(overrides && overrides.machine_profile_id || parameters.machine_profile_id || "printer-one")
  }));
}

function branchSummary(state) {
  return Object.values(state.branches)
    .filter(function (branch) { return ["low-profile", "balanced", "reinforced"].includes(branch.id); })
    .map(function (branch) {
      const revision = latestRevision(state, branch.id);
      return {
        id: branch.id,
        name: branch.name,
        interpretation: branch.interpretation,
        assumptions: deepClone(branch.assumptions || []),
        selected: state.selected_branch_id === branch.id,
        head_revision_id: branch.head_revision_id || null,
        revision_count: (branch.revision_ids || []).length,
        parameters: deepClone(revision && revision.parameters || {})
      };
    });
}

function latestByDate(values) {
  return values.slice().sort(function (left, right) {
    return String(right.created_at || right.completed_at || "").localeCompare(String(left.created_at || left.completed_at || ""));
  })[0] || null;
}

function createProposalFromRevision(kernel, projectId, branchId, baseRevision, input, actor) {
  const seen = new Set();
  const changes = (input.changes || []).map(function (change) {
    const parameter = String(change && change.parameter || "").trim();
    assert(parameter, "Adaptive Mount proposal parameter is required.", "CONTINUUM_ONE_PROPOSAL_PARAMETER_REQUIRED");
    assert(!seen.has(parameter), "Adaptive Mount proposal repeats " + parameter + ".", "CONTINUUM_ONE_PROPOSAL_PARAMETER_DUPLICATE");
    seen.add(parameter);
    return {
      parameter: parameter,
      from: deepClone(baseRevision.parameters && baseRevision.parameters[parameter]),
      to: deepClone(change && (change.value !== undefined ? change.value : change.to))
    };
  });
  assert(changes.length > 0, "Adaptive Mount proposal requires a change.", "CONTINUUM_ONE_PROPOSAL_CHANGE_REQUIRED");
  const proposal = {
    id: input.id || id("one-proposal"),
    summary: String(input.summary || "Prepare Adaptive Mount revision"),
    branch_id: branchId,
    base_revision_id: baseRevision.id,
    base_artifact_hash: null,
    changes: changes,
    interpreted_intent: String(input.interpreted_intent || input.summary || ""),
    assumptions: Array.from(new Set(input.assumptions || [])),
    status: "proposed",
    created_at: nowIso()
  };
  const action = kernel.createAction(projectId, {
    kind: "continuum.adaptive-mount.prepare",
    summary: proposal.summary,
    branch_id: branchId,
    proposal_id: proposal.id,
    details: { base_revision_id: baseRevision.id, retargeted_from_seed: input.retargeted_from_seed === true }
  }, actor);
  proposal.action_id = action.id;
  kernel.append(projectId, "proposal.created", { proposal: proposal }, actor);
  kernel.transitionAction(projectId, action.id, "propose", actor, { details: { proposal_id: proposal.id } });
  return kernel.loadProject(projectId).proposals[proposal.id];
}

class AdaptiveMountService {
  constructor(kernel) {
    this.kernel = kernel;
  }

  bootstrap(actor) {
    actor = actor || this.kernel.ownerActor;
    if (this.kernel.store.projectExists(PROJECT_ID)) return this.status(PROJECT_ID);

    this.kernel.createProject({
      id: PROJECT_ID,
      name: "Continuum One · Adaptive Mount",
      description: "A continuous Seed → Ripple → Proof → Make → Reality → Time creation loop.",
      category: "intent-native-creation",
      workspace_mode: "adaptive-mount-v370"
    }, actor);

    const expression = this.kernel.recordExpression(
      PROJECT_ID,
      "Create a low-profile action-camera mount for a one-inch boat rail. Keep the camera pose and lid clearance, survive an estimated twenty-pound lateral load, print support-free in PETG on Printer One, and do not contact hardware without exact-artifact approval.",
      actor,
      { id: "seed-expression-v1", modality: "creator_intent" }
    );
    this.kernel.interpretExpression(PROJECT_ID, expression, "sentra");

    const statements = [
      { id: "seed-purpose", type: "PURPOSE", text: "Hold an action camera securely on a one-inch boat rail.", protected: true, evidence_state: "verified" },
      { id: "seed-camera-pose", type: "MUST", text: "Preserve the intended camera pose when geometry or production targets change.", protected: true, evidence_state: "verified" },
      { id: "seed-lid-clearance", type: "MUST", text: "Preserve clearance for the nearby lid path.", protected: true, evidence_state: "inferred" },
      { id: "seed-low-profile", type: "PREFER", text: "Keep the visible mount clean, low, and deliberate.", protected: false, evidence_state: "verified" },
      { id: "seed-material", type: "PREFER", text: "Use PETG and finish within four hours when the declared machine profile supports it.", protected: false, evidence_state: "inferred" },
      { id: "seed-load-proof", type: "VERIFY", text: "Test the estimated 89 N lateral load against a minimum modeled safety factor of 2.0.", protected: false, evidence_state: "inferred" },
      { id: "seed-reality", type: "OBSERVE", text: "Measure rail fit, lid clearance, and camera pose after fabrication.", protected: false, evidence_state: "unknown" },
      { id: "seed-authority", type: "NEVER", text: "Never upload, start, purchase, or control hardware without scoped approval bound to the exact artifact and target.", protected: true, evidence_state: "verified" }
    ];
    statements.forEach(function (statement) {
      this.kernel.addContractStatement(PROJECT_ID, Object.assign({}, statement, {
        source: { kind: "continuum-one-seed", expression_id: expression.id },
        affected_entities: ["rail-interface", "camera-interface", "load-path", "lid-clearance-zone"]
      }), actor);
    }, this);

    this.kernel.addAssumption(PROJECT_ID, {
      id: "assumption-rail-diameter",
      text: "The rail is 25.4 mm until a trusted creator measurement replaces this assumption.",
      status: "unverified",
      confidence: 0.75,
      source_statement_ids: ["seed-purpose"],
      affected_entity_ids: ["rail-interface"]
    }, "sentra");
    this.kernel.addAssumption(PROJECT_ID, {
      id: "assumption-rough-water-load",
      text: "Rough-water behavior is represented by an estimated 89 N lateral static load; dynamic impact remains unverified.",
      status: "unverified",
      confidence: 0.45,
      source_statement_ids: ["seed-load-proof"],
      affected_entity_ids: ["load-path"]
    }, "sentra");
    this.kernel.addAssumption(PROJECT_ID, {
      id: "assumption-printer-one",
      text: "Printer One uses a provisional 220 × 220 × 250 mm PETG profile with a 0.4 mm nozzle until owner-tested machine evidence is attached.",
      status: "unverified",
      confidence: 0.55,
      source_statement_ids: ["seed-material"],
      affected_entity_ids: ["load-path"]
    }, "sentra");

    [
      { id: "rail-interface", name: "Rail Clamp Interface", role: "rail_contact_surface", why: "Fits and retains the measured boat rail.", driven_by: ["seed-purpose"], depends_on: ["assumption-rail-diameter"] },
      { id: "camera-interface", name: "Action-Camera Interface", role: "camera_alignment_axis", why: "Preserves the camera pose across revisions and retargets.", driven_by: ["seed-camera-pose"], depends_on: ["rail-interface"] },
      { id: "load-path", name: "Clamp-to-Camera Load Path", role: "load_bearing_feature", why: "Carries the declared lateral load from camera to rail.", driven_by: ["seed-load-proof"], depends_on: ["rail-interface", "camera-interface", "assumption-rough-water-load"] },
      { id: "lid-clearance-zone", name: "Lid Clearance Zone", role: "clearance_zone", why: "Protects access to the nearby lid.", driven_by: ["seed-lid-clearance"], depends_on: ["rail-interface"] },
      { id: "mounting-interface", name: "Split Clamp Fastener", role: "mounting_interface", why: "Closes the split clamp without changing the rail bore.", driven_by: ["seed-purpose"], depends_on: ["rail-interface"] }
    ].forEach(function (entity) {
      this.kernel.addSemanticEntity(PROJECT_ID, entity, "sentra");
    }, this);

    this.kernel.addInvariant(PROJECT_ID, {
      id: "invariant-camera-pose",
      text: "Protected camera pose must survive branch changes and machine retargeting.",
      protected: true,
      entity_ids: ["camera-interface", "load-path"],
      statement_ids: ["seed-camera-pose"]
    }, actor);
    this.kernel.addInvariant(PROJECT_ID, {
      id: "invariant-no-hardware",
      text: "This release may prepare and export a package only; it has no hardware authority.",
      protected: true,
      entity_ids: ["mounting-interface"],
      statement_ids: ["seed-authority"]
    }, actor);

    [
      { id: "dof-rail", name: "Rail diameter", parameter: "rail_diameter_mm", range: { min: 10, max: 80, units: "mm" }, entity_ids: ["rail-interface", "load-path"] },
      { id: "dof-wall", name: "Clamp wall", parameter: "wall_thickness_mm", range: { min: 2.4, max: 12, units: "mm" }, entity_ids: ["rail-interface", "load-path"] },
      { id: "dof-arm", name: "Arm height", parameter: "arm_height_mm", range: { min: 8, max: 60, units: "mm" }, entity_ids: ["camera-interface", "load-path", "lid-clearance-zone"] },
      { id: "dof-target", name: "Machine profile", parameter: "machine_profile_id", range: { values: ["printer-one", "compact-printer"] }, entity_ids: ["load-path"] }
    ].forEach(function (degree) {
      this.kernel.addDegreeOfFreedom(PROJECT_ID, degree, "sentra");
    }, this);

    this.kernel.createBuildContract(PROJECT_ID, {
      id: CONTRACT_ID,
      name: "Continuum One Adaptive Mount Build Contract",
      artifact_purpose: "Produce a truth-labeled, editable, locally exportable action-camera rail mount.",
      protected_intent_ids: ["seed-purpose", "seed-camera-pose", "seed-lid-clearance", "seed-authority"],
      fit: { diameter_mm: 25.4, tolerance_mm: 0.2 },
      envelope: { target_machine: "printer-one", maximum_mm: { x: 220, y: 220, z: 250 } },
      clearance: { lid_path_min_mm: 3 },
      load: { lateral_n: 89, minimum_safety_factor: 2.0, state: "estimated" },
      manufacturing: { process: "additive.fdm", materials: ["PETG"], support_free: true, compatibility_level: "package-compatible" },
      cost_time: { max_build_hours: 4, max_material_cost_usd: 12 },
      verify: { physical: ["rail fit", "lid clearance", "camera pose", "supervised load behavior"] },
      status: "active"
    }, actor);

    const origin = this.kernel.createBranch(PROJECT_ID, {
      id: "seed-origin",
      name: "Seed Origin",
      interpretation: "Protected purpose and evidence boundary before a design branch is selected.",
      assumptions: ["assumption-rail-diameter", "assumption-rough-water-load", "assumption-printer-one"],
      parent_branch_id: null,
      status: "protected-origin"
    }, actor);
    const seedConfig = engine.normalizeConfig({
      project_id: PROJECT_ID,
      branch_id: "balanced",
      revision_id: "seed-revision",
      artifact_timestamp: nowIso()
    });
    const seedRevision = this.kernel.createRevision(PROJECT_ID, {
      id: "seed-revision",
      branch_id: origin.id,
      label: "Seed · Protected Intent",
      parameters: parameterConfig(seedConfig),
      semantic_bindings: {
        "rail-interface": "adaptive-mount:rail-interface",
        "camera-interface": "adaptive-mount:camera-fingers",
        "load-path": "adaptive-mount:neck-and-gussets",
        "lid-clearance-zone": "adaptive-mount:lid-envelope",
        "mounting-interface": "adaptive-mount:split-clamp"
      },
      status: "protected-origin"
    }, actor);

    engine.defaultBranches({ project_id: PROJECT_ID, machine_profile_id: "printer-one" }).forEach(function (branchConfig) {
      const branch = this.kernel.createBranch(PROJECT_ID, {
        id: branchConfig.branch_id,
        name: branchConfig.branch_name,
        interpretation: branchConfig.branch_id === "low-profile"
          ? "Shortest profile; strength margin is closest to the declared minimum."
          : branchConfig.branch_id === "reinforced"
            ? "More material and height for a larger preliminary load margin."
            : "Balanced height, material, time, and preliminary load margin.",
        assumptions: ["assumption-rail-diameter", "assumption-rough-water-load", "assumption-printer-one"],
        parent_branch_id: origin.id,
        base_revision_id: seedRevision.id,
        status: "reversible"
      }, actor);
      const config = engine.normalizeConfig(Object.assign({}, branchConfig, {
        project_id: PROJECT_ID,
        branch_id: branch.id,
        revision_id: "revision-" + branch.id + "-initial",
        parent_revision_id: seedRevision.id,
        artifact_timestamp: nowIso()
      }));
      this.kernel.createRevision(PROJECT_ID, {
        id: config.revision_id,
        branch_id: branch.id,
        parent_revision_id: seedRevision.id,
        label: config.branch_name + " · Initial Parametric Branch",
        parameters: parameterConfig(config),
        semantic_bindings: {
          "rail-interface": "adaptive-mount:rail-interface",
          "camera-interface": "adaptive-mount:camera-fingers",
          "load-path": "adaptive-mount:neck-and-gussets",
          "lid-clearance-zone": "adaptive-mount:lid-envelope",
          "mounting-interface": "adaptive-mount:split-clamp"
        },
        status: "working"
      }, "sentra");
    }, this);
    this.kernel.selectBranch(PROJECT_ID, "balanced", actor);

    const evidence = this.kernel.addEvidenceItem(PROJECT_ID, {
      id: "evidence-seed-dimensions",
      summary: "Seed dimensions are creator-visible assumptions pending a trusted rail measurement.",
      source: "continuum-one-seed",
      method: "declared-default",
      scope: { project_id: PROJECT_ID, subject_id: "rail-interface" },
      units: "mm",
      confidence: 0.75,
      evidence_state: "inferred",
      truth_layer: "modeled",
      assumptions: ["assumption-rail-diameter"]
    }, "sentra");
    this.kernel.addEvidenceClaim(PROJECT_ID, {
      id: "claim-modeled-rail-diameter",
      statement: "The current modeled rail diameter is 25.4 mm.",
      subject_id: "rail-interface",
      measurement_key: "rail_diameter_mm",
      value: 25.4,
      units: "mm",
      tolerance: 0.2,
      truth_layer: "modeled",
      evidence_state: "modeled",
      evidence_item_ids: [evidence.id],
      assumption_ids: ["assumption-rail-diameter"]
    }, "sentra");
    this.kernel.addEvidenceClaim(PROJECT_ID, {
      id: "claim-modeled-lid-clearance",
      statement: "The current modeled lid clearance is 5 mm.",
      subject_id: "lid-clearance-zone",
      measurement_key: "lid_clearance_mm",
      value: 5,
      units: "mm",
      tolerance: 1,
      truth_layer: "modeled",
      evidence_state: "modeled",
      evidence_item_ids: [evidence.id]
    }, "sentra");

    return this.status(PROJECT_ID);
  }

  status(projectId) {
    projectId = String(projectId || PROJECT_ID);
    assert(this.kernel.store.projectExists(projectId), "Continuum One project not found.", "CONTINUUM_ONE_PROJECT_NOT_FOUND");
    const state = this.kernel.loadProject(projectId);
    const proposals = Object.values(state.proposals);
    const validations = Object.values(state.validations);
    const approvals = Object.values(state.approvals);
    const executions = Object.values(state.executions);
    const observations = Object.values(state.observations);
    const issues = Object.values(state.reconciliation_issues);
    const patches = Object.values(state.reconciliation_patches);
    const selectedRevision = latestRevision(state, state.selected_branch_id);
    return {
      ok: true,
      service: "continuum-one-adaptive-mount",
      version: engine.ENGINE_VERSION,
      project: deepClone(state.project),
      project_id: projectId,
      selected_branch_id: state.selected_branch_id,
      selected_revision_id: selectedRevision && selectedRevision.id || null,
      selected_parameters: deepClone(selectedRevision && selectedRevision.parameters || {}),
      seed: state.creation_contract.order.map(function (statementId) { return deepClone(state.creation_contract.statements[statementId]); }),
      assumptions: Object.values(state.assumptions).map(deepClone),
      branches: branchSummary(state),
      build_contract: deepClone(state.build_contracts[CONTRACT_ID] || null),
      latest_proposal: deepClone(latestByDate(proposals)),
      latest_validation: deepClone(latestByDate(validations)),
      latest_approval: deepClone(latestByDate(approvals)),
      latest_execution: deepClone(latestByDate(executions)),
      observations: observations.map(deepClone),
      reconciliation_issues: issues.map(deepClone),
      reconciliation_patches: patches.map(deepClone),
      audit: deepClone(state.audit),
      authority: {
        operation: OPERATION,
        target: TARGET,
        capability_profile_id: CAPABILITY_PROFILE_ID,
        hardware_commands_available: false,
        external_upload_available: false,
        purchasing_available: false
      }
    };
  }

  selectBranch(projectId, branchId, actor) {
    assert(["low-profile", "balanced", "reinforced"].includes(branchId), "Unknown Adaptive Mount branch.", "CONTINUUM_ONE_BRANCH_INVALID");
    this.kernel.selectBranch(projectId, branchId, actor || this.kernel.ownerActor);
    return this.status(projectId);
  }

  prepare(projectId, input, actor) {
    input = input || {};
    actor = actor || this.kernel.ownerActor;
    const before = this.kernel.loadProject(projectId);
    const branchId = String(input.branch_id || before.selected_branch_id || "balanced");
    assert(["low-profile", "balanced", "reinforced"].includes(branchId), "Choose a valid Adaptive Mount branch.", "CONTINUUM_ONE_BRANCH_INVALID");
    if (before.selected_branch_id !== branchId) this.kernel.selectBranch(projectId, branchId, actor);
    const state = this.kernel.loadProject(projectId);
    const branch = state.branches[branchId];
    const baseRevision = input.from_seed === true && branch && branch.base_revision_id
      ? state.revisions[branch.base_revision_id]
      : latestRevision(state, branchId);
    assert(baseRevision, "Adaptive Mount branch has no source revision.", "CONTINUUM_ONE_REVISION_MISSING");

    const revisionId = id("one-revision");
    const artifactTimestamp = nowIso();
    const nextConfig = configFromRevision(projectId, baseRevision, Object.assign({}, input, {
      branch_id: branchId,
      revision_id: revisionId,
      parent_revision_id: baseRevision.id,
      artifact_timestamp: artifactTimestamp
    }));
    const nextParameters = parameterConfig(nextConfig);
    nextParameters.continuum_one_package_request = id("package-request");
    const changes = [];
    Object.keys(nextParameters).sort().forEach(function (parameter) {
      if (JSON.stringify(baseRevision.parameters && baseRevision.parameters[parameter]) !== JSON.stringify(nextParameters[parameter])) {
        changes.push({ parameter: parameter, value: nextParameters[parameter] });
      }
    });
    assert(changes.length > 0, "No Adaptive Mount change is available to prepare.", "CONTINUUM_ONE_NO_CHANGE");

    const proposal = createProposalFromRevision(this.kernel, projectId, branchId, baseRevision, {
      id: id("one-proposal"),
      summary: (input.from_seed === true ? "Retarget from Seed · " : "Prepare ") + nextConfig.branch_name + " for " + nextConfig.machine_profile.name,
      interpreted_intent: "Keep the protected purpose and camera pose while regenerating a machine-specific local build package.",
      assumptions: ["assumption-rail-diameter", "assumption-rough-water-load", "assumption-printer-one"],
      changes: changes,
      retargeted_from_seed: input.from_seed === true
    }, actor);
    nextConfig.proposal_id = proposal.id;
    const revision = this.kernel.createRevision(projectId, {
      id: revisionId,
      branch_id: branchId,
      parent_revision_id: baseRevision.id,
      label: nextConfig.branch_name + " · " + nextConfig.machine_profile.name + " Preview",
      parameters: nextParameters,
      semantic_bindings: deepClone(baseRevision.semantic_bindings || {}),
      proposal_id: proposal.id,
      status: "preview"
    }, "sentra");

    const packageResult = engine.buildPackage(nextConfig);
    const artifact = this.kernel.artifacts.put(packageResult.bytes, {
      contentType: "application/vnd.sentra.continuum-build+zip",
      name: packageResult.package_name,
      kind: "adaptive_mount_build_package",
      revisionId: revision.id,
      branchId: branchId,
      semanticBindings: deepClone(revision.semantic_bindings || {}),
      provenance: {
        generator: "Continuum One Adaptive Mount Engine " + engine.ENGINE_VERSION,
        actor: "sentra",
        machine_profile_id: nextConfig.machine_profile_id,
        hardware_command: false,
        external_upload: false,
        design_digest_sha256: packageResult.manifest.design_digest_sha256
      }
    });
    assert(artifact.hash === packageResult.package_hash, "Stored build-package bytes do not match the generated hash.", "CONTINUUM_ONE_ARTIFACT_HASH_MISMATCH");
    this.kernel.append(projectId, "artifact.recorded", { artifact: artifact }, "sentra");
    this.kernel.addGraphEdge(projectId, revision.id, "produces", artifact.hash, {
      actor: "sentra",
      description: "Exact preview revision produced this content-addressed local build package."
    });
    this.kernel.addGraphEdge(projectId, CONTRACT_ID, "targets", nextConfig.machine_profile_id, {
      actor: "sentra",
      description: "The Build Contract is evaluated against the selected provisional machine capability profile.",
      impact_category: "automatically_adapted",
      parameters: ["machine_profile_id"]
    });
    const baseConfig = configFromRevision(projectId, baseRevision, { branch_id: branchId, revision_id: baseRevision.id });
    const ripple = { ok: true, project_id: projectId, proposal_id: proposal.id, by_category: engine.ripple(baseConfig, nextConfig) };
    this.kernel.append(projectId, "proposal.previewed", {
      proposal_id: proposal.id,
      revision_id: revision.id,
      artifact_hash: artifact.hash,
      ripple: ripple
    }, "sentra");
    this.kernel.transitionAction(projectId, proposal.action_id, "preview", "sentra", {
      details: {
        revision_id: revision.id,
        artifact_hash: artifact.hash,
        target: TARGET,
        machine_profile_id: nextConfig.machine_profile_id,
        hardware_command: false
      }
    });
    return {
      ok: true,
      proposal: deepClone(this.kernel.loadProject(projectId).proposals[proposal.id]),
      revision: deepClone(revision),
      artifact: deepClone(artifact),
      package: {
        name: packageResult.package_name,
        hash: artifact.hash,
        bytes: packageResult.bytes.length,
        manifest: deepClone(packageResult.manifest)
      },
      ripple: deepClone(ripple),
      proof_preview: deepClone(packageResult.proof)
    };
  }

  prove(projectId, proposalId) {
    let state = this.kernel.loadProject(projectId);
    const proposal = state.proposals[proposalId];
    assert(proposal, "Adaptive Mount proposal not found.", "CONTINUUM_ONE_PROPOSAL_NOT_FOUND");
    if (proposal.validation_id && state.validations[proposal.validation_id]) {
      return { ok: true, validation: deepClone(state.validations[proposal.validation_id]), reused: true };
    }
    assert(proposal.status === "previewed", "Prepare the exact build package before running Proof.", "CONTINUUM_ONE_PREVIEW_REQUIRED");
    const revision = state.revisions[proposal.preview_revision_id];
    const artifact = state.artifacts[proposal.preview_artifact_hash];
    assert(revision && artifact, "Adaptive Mount preview lineage is incomplete.", "CONTINUUM_ONE_LINEAGE_INCOMPLETE");
    const config = configFromRevision(projectId, revision, {
      branch_id: proposal.branch_id,
      revision_id: revision.id,
      parent_revision_id: revision.parent_revision_id,
      proposal_id: proposal.id,
      artifact_timestamp: revision.parameters.artifact_timestamp
    });
    const rebuilt = engine.buildPackage(config);
    assert(rebuilt.package_hash === artifact.hash, "Deterministic regeneration did not reproduce the preview artifact.", "CONTINUUM_ONE_DETERMINISM_FAILED");
    assert(this.kernel.artifacts.verify(artifact.hash).ok, "Stored Adaptive Mount artifact failed its integrity check.", "CONTINUUM_ONE_ARTIFACT_INTEGRITY_FAILED");
    const validation = Object.assign({}, rebuilt.proof, {
      id: id("one-validation"),
      artifact_hash: artifact.hash,
      build_contract_id: CONTRACT_ID,
      deterministic_rebuild_hash: rebuilt.package_hash,
      exact_artifact_verified: true
    });
    this.kernel.append(projectId, "validation.recorded", { validation: validation }, "sentra");
    this.kernel.append(projectId, "proposal.validated", { proposal_id: proposal.id, validation_id: validation.id }, "sentra");
    this.kernel.addGraphEdge(projectId, CONTRACT_ID, "validates", validation.id, {
      actor: "sentra",
      description: "The Adaptive Mount Build Contract defined the deterministic Proof run."
    });
    this.kernel.addGraphEdge(projectId, artifact.hash, "evaluated_by", validation.id, {
      actor: "sentra",
      description: "Proof regenerated and verified the exact content-addressed build package."
    });
    this.kernel.transitionAction(projectId, proposal.action_id, "validate", "sentra", {
      status: validation.status,
      details: { validation_id: validation.id, artifact_hash: artifact.hash, exact_artifact_verified: true }
    });
    return { ok: true, validation: deepClone(validation), reused: false };
  }

  approve(projectId, proposalId, input, actor) {
    input = input || {};
    const state = this.kernel.loadProject(projectId);
    const proposal = state.proposals[proposalId];
    assert(proposal && proposal.validation_id, "Run Proof before approving the build package.", "CONTINUUM_ONE_PROOF_REQUIRED");
    assert(input.confirm_exact_artifact === true, "Confirm the exact content-addressed artifact before approval.", "CONTINUUM_ONE_EXACT_ARTIFACT_CONFIRMATION_REQUIRED");
    assert(String(input.artifact_hash || "") === proposal.preview_artifact_hash, "The confirmed artifact hash does not match this proposal.", "CONTINUUM_ONE_EXACT_ARTIFACT_MISMATCH");
    const issued = this.kernel.issueApproval(projectId, {
      proposal_id: proposal.id,
      artifact_hash: proposal.preview_artifact_hash,
      revision_id: proposal.preview_revision_id,
      branch_id: proposal.branch_id,
      operation: OPERATION,
      target: TARGET,
      capability_profile_id: CAPABILITY_PROFILE_ID,
      expires_in_seconds: 600,
      cost_ceiling: 0
    }, actor || this.kernel.ownerActor);
    return {
      ok: true,
      approval: deepClone(issued.approval),
      token: issued.token,
      exact_artifact_hash: proposal.preview_artifact_hash,
      expires_in_seconds: 600,
      hardware_command: false
    };
  }

  exportApproved(projectId, proposalId, input, actor) {
    input = input || {};
    assert(input.confirm_local_export === true, "Confirm the approved local package export.", "CONTINUUM_ONE_LOCAL_EXPORT_CONFIRMATION_REQUIRED");
    const state = this.kernel.loadProject(projectId);
    const proposal = state.proposals[proposalId];
    assert(proposal && proposal.approval_id, "Approve the exact Adaptive Mount package before export.", "CONTINUUM_ONE_APPROVAL_REQUIRED");
    const artifact = state.artifacts[proposal.preview_artifact_hash];
    assert(artifact && artifact.kind === "adaptive_mount_build_package", "The approved artifact is not an Adaptive Mount build package.", "CONTINUUM_ONE_ARTIFACT_INVALID");
    const result = this.kernel.executeApproved(projectId, {
      proposal_id: proposal.id,
      token: String(input.token || ""),
      artifact_hash: proposal.preview_artifact_hash,
      revision_id: proposal.preview_revision_id,
      branch_id: proposal.branch_id,
      operation: OPERATION,
      target: TARGET,
      capability_profile_id: CAPABILITY_PROFILE_ID,
      cost: 0
    }, actor || this.kernel.ownerActor);
    return {
      ok: true,
      execution: deepClone(result.execution),
      lineage_package_artifact: deepClone(result.package_artifact),
      build_artifact: deepClone(artifact),
      download_path: "/api/sentra/continuum/one/projects/" + encodeURIComponent(projectId) + "/artifacts/" + artifact.hash + "/download",
      hardware_command: false,
      external_upload: false
    };
  }

  download(projectId, artifactHash) {
    const state = this.kernel.loadProject(projectId);
    const artifact = state.artifacts[artifactHash];
    assert(artifact && artifact.kind === "adaptive_mount_build_package", "Adaptive Mount build package not found.", "CONTINUUM_ONE_ARTIFACT_NOT_FOUND");
    const execution = Object.values(state.executions).find(function (item) {
      return item.source_artifact_hash === artifactHash && item.operation === OPERATION && item.target === TARGET;
    });
    assert(execution, "The exact build package has not completed its approved local export action.", "CONTINUUM_ONE_EXPORT_NOT_APPROVED");
    assert(this.kernel.artifacts.verify(artifactHash).ok, "Build package integrity check failed.", "CONTINUUM_ONE_ARTIFACT_INTEGRITY_FAILED");
    return {
      artifact: artifact,
      execution: execution,
      bytes: this.kernel.artifacts.read(artifactHash),
      name: path.basename(artifact.name || "continuum-one-adaptive-mount.continuum-build.zip")
    };
  }

  recordReality(projectId, input, actor) {
    input = input || {};
    actor = actor || this.kernel.ownerActor;
    const state = this.kernel.loadProject(projectId);
    const proposal = state.proposals[input.proposal_id];
    assert(proposal && proposal.preview_artifact_hash, "Reality must bind to an exact prepared Adaptive Mount revision.", "CONTINUUM_ONE_REALITY_LINEAGE_REQUIRED");
    const execution = Object.values(state.executions).find(function (item) {
      return item.source_artifact_hash === proposal.preview_artifact_hash;
    });
    assert(execution, "Export the approved package before recording its Reality Instance.", "CONTINUUM_ONE_REALITY_EXPORT_REQUIRED");
    const realityInstanceId = String(input.reality_instance_id || id("reality-instance"));
    const results = [];
    if (input.rail_diameter_mm !== null && input.rail_diameter_mm !== undefined && String(input.rail_diameter_mm).trim() !== "" && Number.isFinite(Number(input.rail_diameter_mm))) {
      results.push(this.kernel.addObservation(projectId, {
        reality_instance_id: realityInstanceId,
        revision_id: proposal.preview_revision_id,
        artifact_hash: proposal.preview_artifact_hash,
        subject_id: "rail-interface",
        measurement_key: "rail_diameter_mm",
        value: Number(input.rail_diameter_mm),
        units: "mm",
        summary: "Measured physical rail diameter",
        method: "creator_caliper_measurement",
        proposal_id: proposal.id
      }, actor));
    }
    if (input.lid_clearance_mm !== null && input.lid_clearance_mm !== undefined && String(input.lid_clearance_mm).trim() !== "" && Number.isFinite(Number(input.lid_clearance_mm))) {
      results.push(this.kernel.addObservation(projectId, {
        reality_instance_id: realityInstanceId,
        revision_id: proposal.preview_revision_id,
        artifact_hash: proposal.preview_artifact_hash,
        subject_id: "lid-clearance-zone",
        measurement_key: "lid_clearance_mm",
        value: Number(input.lid_clearance_mm),
        units: "mm",
        summary: "Measured physical lid clearance",
        method: "creator_clearance_measurement",
        proposal_id: proposal.id
      }, actor));
    }
    if (input.fit_state || input.notes) {
      results.push(this.kernel.addObservation(projectId, {
        reality_instance_id: realityInstanceId,
        revision_id: proposal.preview_revision_id,
        artifact_hash: proposal.preview_artifact_hash,
        subject_id: "rail-interface",
        measurement_key: "fit_state",
        value: String(input.fit_state || "reported"),
        units: null,
        summary: "Physical fit: " + String(input.fit_state || "reported") + ". " + String(input.notes || "").trim(),
        method: "creator_fit_report",
        proposal_id: proposal.id
      }, actor));
    }
    assert(results.length > 0, "Enter at least one Reality measurement or fit observation.", "CONTINUUM_ONE_REALITY_OBSERVATION_REQUIRED");
    return {
      ok: true,
      reality_instance_id: realityInstanceId,
      observations: deepClone(results),
      status: this.status(projectId)
    };
  }

  reconcile(projectId, issueId, input) {
    input = input || {};
    const state = this.kernel.loadProject(projectId);
    const issue = state.reconciliation_issues[issueId];
    assert(issue, "Reality reconciliation issue not found.", "CONTINUUM_ONE_RECONCILIATION_ISSUE_NOT_FOUND");
    const patch = this.kernel.proposeReconciliation(projectId, issueId, {
      id: id("one-reconciliation"),
      summary: String(input.summary || "Create a reversible fit-compensation branch from the measured Reality difference."),
      changes: Object.assign({
        policy: "project-only",
        source_issue_id: issueId,
        protected_intent_unchanged: true,
        automatic_machine_profile_learning: false
      }, deepClone(input.changes || {})),
      proposal_id: input.proposal_id || null
    }, "sentra");
    return { ok: true, patch: deepClone(patch), status: this.status(projectId) };
  }
}

module.exports = {
  AdaptiveMountService,
  PROJECT_ID,
  CONTRACT_ID,
  CAPABILITY_PROFILE_ID,
  OPERATION,
  TARGET
};
