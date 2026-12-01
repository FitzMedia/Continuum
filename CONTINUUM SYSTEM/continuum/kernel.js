"use strict";

const fs = require("fs");
const path = require("path");
const {
  CONTINUUM_VERSION,
  CIR_VERSION,
  CONTRACT_TYPES,
  TRUTH_LAYERS,
  EVIDENCE_STATES,
  LIFECYCLE_STAGES,
  SEMANTIC_ROLES
} = require("./constants");
const { ContinuumEventStore } = require("./event-store");
const { ContentAddressedArtifactStore } = require("./artifact-store");
const { AuthorityKernel } = require("./authority");
const { initialContinuumState, applyContinuumEvent } = require("./reducer");
const { extractCreationContract } = require("./contract-extractor");
const graph = require("./graph");
const { validateLocalArtifact } = require("./validation");
const {
  nowIso,
  createId,
  stableStringify,
  deepClone,
  sanitizeId,
  assert,
  normalizeNumber,
  unique,
  ensureDir,
  atomicWrite,
  sha256
} = require("./utils");

const AI_ACTORS = new Set(["sentra", "ai", "assistant", "model", "agent"]);

function latestRevisionForBranch(state, branchId) {
  const branch = state.branches[branchId];
  return branch && branch.head_revision_id ? state.revisions[branch.head_revision_id] : null;
}

function artifactForRevision(state, revisionId) {
  const revision = state.revisions[revisionId];
  if (!revision || !revision.artifact_hashes || !revision.artifact_hashes.length) return null;
  return state.artifacts[revision.artifact_hashes[revision.artifact_hashes.length - 1]] || null;
}

function lifecycleIndex(stage) {
  return LIFECYCLE_STAGES.indexOf(stage);
}

function safeFileStem(value, fallback = "continuum-project") {
  const stem = String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 100);
  return stem || fallback;
}

class ContinuumKernel {
  constructor(options = {}) {
    this.dataDir = path.resolve(options.dataDir || path.join(__dirname, "..", ".continuum-data"));
    ensureDir(this.dataDir);
    this.ownerActor = String(options.ownerActor || "elliott");
    this.store = new ContinuumEventStore({ dataDir: this.dataDir });
    this.artifacts = new ContentAddressedArtifactStore({ dataDir: this.dataDir });
    this.authority = new AuthorityKernel({ dataDir: this.dataDir, secret: options.authoritySecret });
    this.exportsDir = ensureDir(path.join(this.dataDir, "exports"));
  }

  append(projectId, type, payload, actor) {
    return this.store.append(projectId, type, payload, actor || this.ownerActor);
  }

  loadProject(projectId) {
    projectId = sanitizeId(projectId, "project id");
    assert(this.store.projectExists(projectId), `Continuum project ${projectId} does not exist.`, "CONTINUUM_PROJECT_NOT_FOUND");
    this.store.verify(projectId);
    return this.store.replay(projectId, applyContinuumEvent, initialContinuumState);
  }

  listProjects() {
    return this.store.listProjectIds().map(id => {
      const state = this.loadProject(id);
      return {
        id,
        name: state.project.name,
        description: state.project.description,
        category: state.project.category,
        runtime_mode: state.project.runtime_mode || "local-production",
        owner: state.project.owner,
        status: state.project.status,
        created_at: state.project.created_at,
        updated_at: state.project.updated_at,
        event_count: state.audit.event_count,
        selected_branch_id: state.selected_branch_id,
        approved_branch_id: state.approved_branch_id
      };
    });
  }

  createProject(input = {}, actor = this.ownerActor) {
    const id = sanitizeId(input.id || createId("project"), "project id");
    if (this.store.projectExists(id)) return this.loadProject(id);
    const project = {
      id,
      name: String(input.name || "Untitled Continuum Project"),
      owner: String(input.owner || actor),
      description: String(input.description || ""),
      category: String(input.category || "intent-native-creation"),
      runtime_mode: String(input.workspace_mode || "local-production"),
      continuum_version: CONTINUUM_VERSION,
      cir_version: CIR_VERSION,
      created_at: nowIso(),
      status: "active"
    };
    this.append(id, "project.created", { project }, actor);
    this.append(id, "authority.policy.recorded", {
      policy: {
        id: "protected-local-authority",
        name: "Continuum Protected Local Authority",
        owner_actor: this.ownerActor,
        hardware_commands_available: false,
        external_upload_available: false,
        purchasing_available: false,
        allowed_operations: ["continuum.export.package", "continuum.preview.accept"],
        created_at: nowIso()
      }
    }, "sentra");
    return this.loadProject(id);
  }

  recordExpression(projectId, text, actor = this.ownerActor, options = {}) {
    const expression = {
      id: options.id || createId("expr"),
      text: String(text || "").trim(),
      modality: options.modality || "text",
      actor,
      created_at: nowIso(),
      source_context: deepClone(options.source_context || {})
    };
    assert(expression.text, "Creator expression cannot be empty.", "CONTINUUM_EXPRESSION_EMPTY");
    this.append(projectId, "expression.recorded", { expression }, actor);
    return expression;
  }

  interpretExpression(projectId, expression, actor = "sentra") {
    const extracted = extractCreationContract(expression.text, { expressionId: expression.id });
    const interpretation = {
      id: createId("interpretation"),
      expression_id: expression.id,
      summary: `Structured ${extracted.statements.length} Creation Contract statements from the creator expression.`,
      ambiguity_visible: true,
      confidence: 0.78,
      created_at: nowIso(),
      status: "proposed"
    };
    this.append(projectId, "interpretation.proposed", { interpretation }, actor);
    for (const statement of extracted.statements) this.append(projectId, "contract.statement.added", { statement }, actor);
    this.addGraphEdge(projectId, expression.id, "interpreted_as", interpretation.id, {
      actor,
      description: "Creator expression was converted into an inspectable interpretation."
    });
    for (const statement of extracted.statements) {
      this.addGraphEdge(projectId, interpretation.id, "contains", statement.id, {
        actor,
        description: "Interpretation proposed this editable Creation Contract statement."
      });
    }
    return { interpretation, statements: extracted.statements };
  }

  addContractStatement(projectId, input = {}, actor = this.ownerActor) {
    assert(CONTRACT_TYPES.includes(input.type), `Invalid Creation Contract type ${input.type}.`, "CONTINUUM_CONTRACT_TYPE_INVALID");
    const timestamp = nowIso();
    const statement = {
      id: input.id || createId("intent"),
      type: input.type,
      text: String(input.text || "").trim(),
      author: actor,
      source: deepClone(input.source || { kind: "manual" }),
      created_at: timestamp,
      updated_at: timestamp,
      confidence: Number.isFinite(input.confidence) ? input.confidence : 1,
      status: input.status || "accepted",
      affected_entities: unique(input.affected_entities || []),
      protected: Boolean(input.protected),
      truth_layer: "intended",
      evidence_state: input.evidence_state || "inferred",
      revision_history: []
    };
    assert(statement.text, "Creation Contract statement text is required.", "CONTINUUM_CONTRACT_TEXT_REQUIRED");
    this.append(projectId, "contract.statement.added", { statement }, actor);
    return statement;
  }

  reclassifyStatement(projectId, statementId, newType, actor = this.ownerActor, options = {}) {
    assert(CONTRACT_TYPES.includes(newType), `Invalid Creation Contract type ${newType}.`, "CONTINUUM_CONTRACT_TYPE_INVALID");
    const state = this.loadProject(projectId);
    const current = state.creation_contract.statements[statementId];
    assert(current, "Creation Contract statement not found.", "CONTINUUM_CONTRACT_STATEMENT_NOT_FOUND");
    if (current.protected && current.type !== newType && options.confirm_protected_change !== true) {
      this.append(projectId, "protected_intent.change_blocked", {
        statement_id: statementId,
        attempted_change: { field: "type", from: current.type, to: newType },
        reason: "Protected intent requires an explicit confirmed creator decision."
      }, actor);
      const error = new Error("Protected intent cannot be silently reclassified.");
      error.code = "CONTINUUM_PROTECTED_INTENT_CONFIRMATION_REQUIRED";
      throw error;
    }
    this.append(projectId, "contract.statement.reclassified", {
      statement_id: statementId,
      new_type: newType,
      reason: String(options.reason || "Creator reclassified the extracted statement."),
      protected_change_confirmed: options.confirm_protected_change === true
    }, actor);
    return this.loadProject(projectId).creation_contract.statements[statementId];
  }

  editStatement(projectId, statementId, text, actor = this.ownerActor, options = {}) {
    const state = this.loadProject(projectId);
    const current = state.creation_contract.statements[statementId];
    assert(current, "Creation Contract statement not found.", "CONTINUUM_CONTRACT_STATEMENT_NOT_FOUND");
    text = String(text || "").trim();
    assert(text, "Creation Contract statement text cannot be empty.", "CONTINUUM_CONTRACT_TEXT_REQUIRED");
    if (current.protected && current.text !== text && options.confirm_protected_change !== true) {
      this.append(projectId, "protected_intent.change_blocked", {
        statement_id: statementId,
        attempted_change: { field: "text", from: current.text, to: text },
        reason: "Protected intent requires an explicit confirmed creator decision."
      }, actor);
      const error = new Error("Protected intent cannot be silently edited.");
      error.code = "CONTINUUM_PROTECTED_INTENT_CONFIRMATION_REQUIRED";
      throw error;
    }
    this.append(projectId, "contract.statement.edited", {
      statement_id: statementId,
      text,
      reason: String(options.reason || "Creator edited the statement."),
      protected_change_confirmed: options.confirm_protected_change === true
    }, actor);
    return this.loadProject(projectId).creation_contract.statements[statementId];
  }

  addAssumption(projectId, input = {}, actor = "sentra") {
    const assumption = {
      id: input.id || createId("assumption"),
      text: String(input.text || "").trim(),
      status: input.status || "unverified",
      confidence: Number.isFinite(input.confidence) ? input.confidence : 0.5,
      source_statement_ids: unique(input.source_statement_ids || []),
      affected_entity_ids: unique(input.affected_entity_ids || []),
      created_at: nowIso()
    };
    assert(assumption.text, "Assumption text is required.", "CONTINUUM_ASSUMPTION_TEXT_REQUIRED");
    this.append(projectId, "assumption.recorded", { assumption }, actor);
    for (const entityId of assumption.affected_entity_ids) {
      this.addGraphEdge(projectId, assumption.id, "supports", entityId, {
        actor,
        impact_category: "unknown",
        description: "This unverified assumption influences the semantic entity."
      });
    }
    return assumption;
  }

  addDecision(projectId, input = {}, actor = this.ownerActor) {
    const decision = {
      id: input.id || createId("decision"),
      text: String(input.text || "").trim(),
      selected_option: input.selected_option || null,
      alternatives: deepClone(input.alternatives || []),
      source_expression_id: input.source_expression_id || null,
      affected_entity_ids: unique(input.affected_entity_ids || []),
      created_at: nowIso()
    };
    assert(decision.text, "Decision text is required.", "CONTINUUM_DECISION_TEXT_REQUIRED");
    this.append(projectId, "decision.recorded", { decision }, actor);
    for (const entityId of decision.affected_entity_ids) {
      this.addGraphEdge(projectId, decision.id, "selects", entityId, {
        actor,
        description: "Creator decision selected the current semantic implementation."
      });
    }
    return decision;
  }

  addSemanticEntity(projectId, input = {}, actor = "sentra") {
    assert(SEMANTIC_ROLES.includes(input.role), `Unsupported semantic role ${input.role}.`, "CONTINUUM_SEMANTIC_ROLE_INVALID");
    const entity = {
      id: input.id || createId("entity"),
      name: String(input.name || input.role),
      role: input.role,
      why: String(input.why || ""),
      driven_by: unique(input.driven_by || []),
      depends_on: unique(input.depends_on || []),
      evidence_ids: unique(input.evidence_ids || []),
      invariants: unique(input.invariants || []),
      degrees_of_freedom: unique(input.degrees_of_freedom || []),
      geometry_bindings: deepClone(input.geometry_bindings || {}),
      created_at: input.created_at || nowIso(),
      updated_at: nowIso()
    };
    this.append(projectId, "semantic.entity.added", { entity }, actor);
    for (const statementId of entity.driven_by) {
      this.addGraphEdge(projectId, statementId, "drives", entity.id, {
        actor,
        description: `Creation Contract statement drives ${entity.name}.`
      });
    }
    for (const dependencyId of entity.depends_on) {
      this.addGraphEdge(projectId, entity.id, "depends_on", dependencyId, {
        actor,
        description: `${entity.name} depends on ${dependencyId}.`
      });
    }
    return entity;
  }

  updateSemanticBinding(projectId, entityId, revisionId, geometryId, actor = "sentra") {
    const state = this.loadProject(projectId);
    const current = state.semantic_entities[entityId];
    assert(current, "Semantic entity not found.", "CONTINUUM_SEMANTIC_ENTITY_NOT_FOUND");
    const entity = deepClone(current);
    entity.geometry_bindings = entity.geometry_bindings || {};
    entity.geometry_bindings[revisionId] = geometryId;
    entity.updated_at = nowIso();
    this.append(projectId, "semantic.entity.updated", { entity }, actor);
    return entity;
  }

  addInvariant(projectId, input = {}, actor = this.ownerActor) {
    const invariant = {
      id: input.id || createId("invariant"),
      text: String(input.text || "").trim(),
      protected: input.protected !== false,
      entity_ids: unique(input.entity_ids || []),
      statement_ids: unique(input.statement_ids || []),
      created_at: nowIso()
    };
    this.append(projectId, "invariant.added", { invariant }, actor);
    for (const entityId of invariant.entity_ids) {
      this.addGraphEdge(projectId, invariant.id, "constrains", entityId, {
        actor,
        impact_category: "newly_invalid",
        description: invariant.text
      });
    }
    return invariant;
  }

  addDegreeOfFreedom(projectId, input = {}, actor = "sentra") {
    const degree = {
      id: input.id || createId("dof"),
      name: String(input.name || "Adjustable parameter"),
      parameter: String(input.parameter || ""),
      range: deepClone(input.range || {}),
      entity_ids: unique(input.entity_ids || []),
      created_at: nowIso()
    };
    this.append(projectId, "degree_of_freedom.added", { degree_of_freedom: degree }, actor);
    for (const entityId of degree.entity_ids) {
      this.addGraphEdge(projectId, degree.id, "permits_change_to", entityId, {
        actor,
        parameters: degree.parameter ? [degree.parameter] : [],
        impact_category: "automatically_adapted",
        description: `${degree.name} may change within its declared range.`
      });
    }
    return degree;
  }

  addGraphEdge(projectId, from, type, to, options = {}) {
    const edge = {
      id: options.id || createId("edge", `${projectId}|${from}|${type}|${to}|${options.description || ""}`),
      from,
      to,
      type,
      description: String(options.description || ""),
      impact_category: options.impact_category || null,
      parameters: unique(options.parameters || []),
      metadata: deepClone(options.metadata || {}),
      created_at: nowIso()
    };
    const state = this.store.projectExists(projectId) ? this.loadProject(projectId) : null;
    if (state && state.graph.edges[edge.id]) return state.graph.edges[edge.id];
    this.append(projectId, "graph.edge.added", { edge }, options.actor || "sentra");
    return edge;
  }

  createBranch(projectId, input = {}, actor = this.ownerActor) {
    const state = this.loadProject(projectId);
    const parentBranchId = input.parent_branch_id || state.selected_branch_id || null;
    if (parentBranchId) assert(state.branches[parentBranchId], "Parent branch not found.", "CONTINUUM_BRANCH_PARENT_NOT_FOUND");
    const branch = {
      id: input.id || createId("branch"),
      name: String(input.name || "Alternative"),
      interpretation: String(input.interpretation || ""),
      assumptions: unique(input.assumptions || []),
      parent_branch_id: parentBranchId,
      base_revision_id: input.base_revision_id || (parentBranchId ? state.branches[parentBranchId].head_revision_id : null),
      revision_ids: [],
      approved: Boolean(input.approved),
      status: input.status || "active",
      created_at: nowIso()
    };
    this.append(projectId, "branch.created", { branch }, actor);
    if (parentBranchId) this.addGraphEdge(projectId, parentBranchId, "branches_to", branch.id, { actor, description: "Reversible alternative branch." });
    return branch;
  }

  selectBranch(projectId, branchId, actor = this.ownerActor) {
    const state = this.loadProject(projectId);
    assert(state.branches[branchId], "Branch not found.", "CONTINUUM_BRANCH_NOT_FOUND");
    this.append(projectId, "branch.selected", { branch_id: branchId }, actor);
    return this.loadProject(projectId).branches[branchId];
  }

  approveBranch(projectId, branchId, actor = this.ownerActor) {
    const state = this.loadProject(projectId);
    assert(state.branches[branchId], "Branch not found.", "CONTINUUM_BRANCH_NOT_FOUND");
    this.append(projectId, "branch.approved", { branch_id: branchId }, actor);
    return this.loadProject(projectId).branches[branchId];
  }

  createRevision(projectId, input = {}, actor = "sentra") {
    const state = this.loadProject(projectId);
    const branchId = input.branch_id || state.selected_branch_id;
    assert(state.branches[branchId], "Branch not found.", "CONTINUUM_BRANCH_NOT_FOUND");
    const parentRevision = input.parent_revision_id ? state.revisions[input.parent_revision_id] : latestRevisionForBranch(state, branchId);
    const revision = {
      id: input.id || createId("revision"),
      branch_id: branchId,
      parent_revision_id: parentRevision ? parentRevision.id : null,
      label: String(input.label || "Continuum revision"),
      parameters: deepClone(input.parameters || (parentRevision ? parentRevision.parameters : {})),
      semantic_bindings: deepClone(input.semantic_bindings || {}),
      artifact_hashes: [],
      proposal_id: input.proposal_id || null,
      created_at: nowIso(),
      status: input.status || "draft"
    };
    this.append(projectId, "revision.created", { revision }, actor);
    this.addGraphEdge(projectId, branchId, "contains", revision.id, { actor, description: "Branch contains this immutable revision." });
    if (parentRevision) this.addGraphEdge(projectId, parentRevision.id, "supersedes_with", revision.id, { actor, description: "Revision was derived without rewriting its parent." });
    for (const [entityId, geometryId] of Object.entries(revision.semantic_bindings || {})) {
      if (state.semantic_entities[entityId]) this.updateSemanticBinding(projectId, entityId, revision.id, geometryId, actor);
    }
    return revision;
  }

  synthesizeMechanicalArtifact(projectId, revisionId, actor = "sentra") {
    const state = this.loadProject(projectId);
    const revision = state.revisions[revisionId];
    assert(revision, "Revision not found.", "CONTINUUM_REVISION_NOT_FOUND");
    const branch = state.branches[revision.branch_id];
    const entities = Object.values(state.semantic_entities).map(entity => ({
      semantic_id: entity.id,
      role: entity.role,
      name: entity.name,
      geometry_id: revision.semantic_bindings?.[entity.id] || entity.geometry_bindings?.[revision.id] || null
    }));
    const universalWorkspace = revision.parameters?.workspace_profile === "universal_creator";
    const content = {
      format: universalWorkspace ? "continuum.creator-ir.v1" : "continuum.mechanical-ir.v0.1",
      project_id: projectId,
      branch_id: revision.branch_id,
      branch_name: branch?.name || revision.branch_id,
      revision_id: revision.id,
      parent_revision_id: revision.parent_revision_id,
      protected_intent_ids: Object.values(state.creation_contract.statements).filter(item => item.protected).map(item => item.id),
      parameters: deepClone(revision.parameters),
      semantic_entities: entities,
      geometry: {
        representation: universalWorkspace ? "editable-local-creator-scene" : "legacy-adaptive-parametric-model",
        editable: true,
        deterministic: true,
        exact_brep_available: false,
        exact_brep_adapter_status: "not-connected"
      },
      generated_at: nowIso(),
      generator: `sentra-continuum/${CONTINUUM_VERSION}`
    };
    const artifact = this.artifacts.put(content, {
      contentType: "application/vnd.sentra.continuum-mechanical+json",
      name: `${safeFileStem(state.project.name, projectId)}-${revision.id}.continuum.json`,
      kind: universalWorkspace ? "creator_ir" : "mechanical_ir",
      revisionId: revision.id,
      branchId: revision.branch_id,
      semanticBindings: revision.semantic_bindings,
      provenance: { generator: "Continuum Local Production Synthesis Kernel", actor }
    });
    this.append(projectId, "artifact.recorded", { artifact }, actor);
    this.addGraphEdge(projectId, revision.id, "produces", artifact.hash, { actor, description: "Immutable revision produced this content-addressed artifact." });
    for (const entity of entities) {
      this.addGraphEdge(projectId, entity.semantic_id, "represented_in", artifact.hash, { actor, description: `${entity.name} is represented in the artifact by semantic identity.` });
    }
    return artifact;
  }

  createBuildContract(projectId, input = {}, actor = this.ownerActor) {
    const buildContract = {
      id: input.id || createId("build-contract"),
      name: String(input.name || "Continuum Build Contract"),
      artifact_purpose: String(input.artifact_purpose || ""),
      protected_intent_ids: unique(input.protected_intent_ids || []),
      fit: deepClone(input.fit || {}),
      envelope: deepClone(input.envelope || {}),
      clearance: deepClone(input.clearance || {}),
      load: deepClone(input.load || {}),
      manufacturing: deepClone(input.manufacturing || {}),
      cost_time: deepClone(input.cost_time || {}),
      verify: deepClone(input.verify || {}),
      engineering_certification: false,
      created_at: nowIso(),
      status: input.status || "active"
    };
    this.append(projectId, "build_contract.created", { build_contract: buildContract }, actor);
    for (const statementId of buildContract.protected_intent_ids) {
      this.addGraphEdge(projectId, statementId, "implemented_by", buildContract.id, { actor, description: "Build Contract carries protected intent into validation." });
    }
    return buildContract;
  }

  addEvidenceItem(projectId, input = {}, actor = "sentra") {
    const evidence = {
      id: input.id || createId("evidence"),
      summary: String(input.summary || input.method || "Evidence item"),
      source: String(input.source || "continuum"),
      method: String(input.method || "unspecified"),
      scope: deepClone(input.scope || {}),
      units: input.units || null,
      confidence: Number.isFinite(input.confidence) ? input.confidence : null,
      evidence_state: EVIDENCE_STATES.includes(input.evidence_state) ? input.evidence_state : "unknown",
      truth_layer: TRUTH_LAYERS.includes(input.truth_layer) ? input.truth_layer : "modeled",
      tool_version: input.tool_version || CONTINUUM_VERSION,
      assumptions: unique(input.assumptions || []),
      professional_review_status: input.professional_review_status || "not_reviewed",
      created_at: nowIso()
    };
    if (AI_ACTORS.has(String(actor).toLowerCase()) && evidence.evidence_state === "verified") evidence.evidence_state = "modeled";
    this.append(projectId, "evidence.item.added", { evidence }, actor);
    return evidence;
  }

  addEvidenceClaim(projectId, input = {}, actor = "sentra") {
    assert(TRUTH_LAYERS.includes(input.truth_layer), "Evidence claim truth layer is invalid.", "CONTINUUM_TRUTH_LAYER_INVALID");
    let evidenceState = EVIDENCE_STATES.includes(input.evidence_state) ? input.evidence_state : "unknown";
    if (AI_ACTORS.has(String(actor).toLowerCase()) && evidenceState === "verified") {
      evidenceState = input.truth_layer === "modeled" ? "modeled" : "inferred";
    }
    const claim = {
      id: input.id || createId("claim"),
      statement: String(input.statement || "").trim(),
      subject_id: input.subject_id || null,
      measurement_key: input.measurement_key || null,
      value: input.value === undefined ? null : input.value,
      units: input.units || null,
      tolerance: input.tolerance === undefined ? null : input.tolerance,
      truth_layer: input.truth_layer,
      evidence_state: evidenceState,
      evidence_item_ids: unique(input.evidence_item_ids || []),
      assumption_ids: unique(input.assumption_ids || []),
      author: actor,
      created_at: nowIso()
    };
    assert(claim.statement, "Evidence claim statement is required.", "CONTINUUM_EVIDENCE_CLAIM_TEXT_REQUIRED");
    this.append(projectId, "evidence.claim.added", { claim }, actor);
    if (claim.subject_id) {
      this.addGraphEdge(projectId, claim.id, "describes", claim.subject_id, {
        actor,
        description: `${claim.truth_layer} claim describes the semantic subject.`
      });
    }
    for (const evidenceId of claim.evidence_item_ids) {
      this.addGraphEdge(projectId, evidenceId, "supports", claim.id, { actor, description: "Evidence item supports the claim." });
    }
    for (const assumptionId of claim.assumption_ids) {
      this.addGraphEdge(projectId, assumptionId, "supports", claim.id, { actor, description: "Assumption supports the claim but does not verify it.", impact_category: "unknown" });
    }
    return claim;
  }

  addSourceMaterial(projectId, input = {}, actor = this.ownerActor) {
    const state = this.loadProject(projectId);
    const bytes = Buffer.isBuffer(input.bytes) ? input.bytes : null;
    const suppliedFingerprint = String(input.fingerprint || "").trim().slice(0, 500);
    const fingerprint = suppliedFingerprint || (bytes ? sha256(bytes) : "");
    let existing = null;
    if (fingerprint) {
      existing = Object.values(state.source_materials || {}).find(item => item.fingerprint === fingerprint) || null;
      if (existing && (!bytes || (existing.artifact_hash && this.artifacts.exists(existing.artifact_hash)))) {
        return { ...deepClone(existing), deduplicated: true };
      }
    }
    let artifact = null;
    if (bytes) {
      assert(bytes.length > 0, "Source material bytes are required.", "CONTINUUM_SOURCE_BYTES_REQUIRED");
      assert(bytes.length <= 64 * 1024 * 1024, "Keep each local source material under 64 MiB.", "CONTINUUM_SOURCE_TOO_LARGE");
      artifact = this.artifacts.put(bytes, {
        contentType: String(input.mime || "application/octet-stream").trim().slice(0, 200),
        name: String(input.name || "Unnamed source").trim().slice(0, 500),
        kind: "source_material",
        provenance: { project_id: projectId, actor, source_fingerprint: fingerprint }
      });
      if (!state.artifacts?.[artifact.hash]) this.append(projectId, "artifact.recorded", { artifact }, actor);
    }
    const source = {
      id: existing?.id || input.id || createId("source"),
      name: String(input.name || "Unnamed source").trim().slice(0, 500),
      kind: String(input.kind || "unrecognized format").trim().slice(0, 120),
      route: String(input.route || "Universal Project Center").trim().slice(0, 300),
      extension: String(input.extension || "none").trim().slice(0, 40),
      mime: String(input.mime || "application/octet-stream").trim().slice(0, 200),
      size_bytes: artifact?.size_bytes || Math.max(0, Number(input.size_bytes || input.size || 0) || 0),
      confidence: String(input.confidence || "adapter required").trim().slice(0, 200),
      mismatch: Boolean(input.mismatch),
      view_role: String(input.view_role || "reference").trim().slice(0, 80),
      fingerprint,
      artifact_hash: artifact?.hash || existing?.artifact_hash || null,
      artifact_url: artifact ? `/api/sentra/continuum/artifacts/${artifact.hash}` : (existing?.artifact_url || null),
      original_preserved: Boolean(artifact || existing?.artifact_hash),
      integrity_verified: Boolean(artifact),
      local_only: true,
      raw_file_released_to_sentra: false,
      project_reference: true,
      status: artifact ? "preserved" : "metadata-only",
      attached_at: existing?.attached_at || nowIso(),
      preserved_at: artifact ? nowIso() : (existing?.preserved_at || null),
      actor
    };
    assert(source.name, "Source material name is required.", "CONTINUUM_SOURCE_NAME_REQUIRED");
    this.append(projectId, "source.material.attached", { source }, actor);
    this.addGraphEdge(projectId, source.id, "references", projectId, {
      actor,
      description: "Local source material is attached as untrusted reference evidence. Raw file bytes remain local."
    });
    if (artifact) this.addGraphEdge(projectId, source.id, "backed_by", artifact.hash, {
      actor,
      description: "The local source is preserved as an immutable content-addressed artifact for project rehydration."
    });
    return source;
  }

  addObservation(projectId, input = {}, actor = this.ownerActor) {
    const stateBefore = this.loadProject(projectId);
    const observation = {
      id: input.id || createId("observation"),
      reality_instance_id: input.reality_instance_id || createId("reality-instance"),
      revision_id: input.revision_id || null,
      artifact_hash: input.artifact_hash || null,
      subject_id: input.subject_id || null,
      measurement_key: input.measurement_key || null,
      value: input.value,
      units: input.units || null,
      summary: String(input.summary || "Physical observation"),
      method: String(input.method || "creator_measurement"),
      created_at: nowIso()
    };
    this.append(projectId, "observation.recorded", { observation }, actor);
    const evidence = this.addEvidenceItem(projectId, {
      summary: observation.summary,
      source: `reality:${observation.reality_instance_id}`,
      method: observation.method,
      scope: { revision_id: observation.revision_id, artifact_hash: observation.artifact_hash, subject_id: observation.subject_id },
      units: observation.units,
      evidence_state: "observed",
      truth_layer: "observed",
      professional_review_status: "not_reviewed"
    }, actor);
    const observedClaim = this.addEvidenceClaim(projectId, {
      statement: `${observation.measurement_key || "Observed value"} measured ${observation.value}${observation.units ? ` ${observation.units}` : ""}.`,
      subject_id: observation.subject_id,
      measurement_key: observation.measurement_key,
      value: observation.value,
      units: observation.units,
      truth_layer: "observed",
      evidence_state: "observed",
      evidence_item_ids: [evidence.id]
    }, actor);
    this.addGraphEdge(projectId, observation.id, "produces", observedClaim.id, { actor, description: "Physical observation produced an observed truth claim." });

    const modeledClaims = Object.values(stateBefore.evidence_claims).filter(claim =>
      claim.truth_layer === "modeled" &&
      claim.measurement_key &&
      claim.measurement_key === observation.measurement_key &&
      (!observation.subject_id || claim.subject_id === observation.subject_id)
    );
    const issues = [];
    for (const modeled of modeledClaims) {
      const tolerance = normalizeNumber(modeled.tolerance, 0);
      const delta = Math.abs(normalizeNumber(modeled.value, 0) - normalizeNumber(observation.value, 0));
      if (delta > tolerance) {
        const issue = {
          id: createId("reconciliation-issue"),
          summary: `Modeled and observed ${observation.measurement_key} differ by ${delta.toFixed(3)}${observation.units ? ` ${observation.units}` : ""}.`,
          modeled_claim_id: modeled.id,
          observed_claim_id: observedClaim.id,
          status: "open",
          overwrite_prevented: true,
          created_at: nowIso()
        };
        this.append(projectId, "reconciliation.issue.created", { issue }, "sentra");
        this.addGraphEdge(projectId, observedClaim.id, "contradicts", modeled.id, { actor: "sentra", impact_category: "newly_invalid", description: issue.summary });
        issues.push(issue);
      }
    }

    if (input.proposal_id) {
      const latest = this.loadProject(projectId);
      const proposal = latest.proposals[input.proposal_id];
      const action = proposal ? latest.actions[proposal.action_id] : null;
      if (action && action.stage === "execute") {
        this.transitionAction(projectId, action.id, "observe", actor, {
          status: issues.length ? "needs_reconciliation" : "observed",
          details: {
            observation_id: observation.id,
            reality_instance_id: observation.reality_instance_id,
            reconciliation_issue_ids: issues.map(issue => issue.id)
          }
        });
      }
    }
    return { observation, evidence, observed_claim: observedClaim, reconciliation_issues: issues };
  }

  proposeReconciliation(projectId, issueId, input = {}, actor = "sentra") {
    const state = this.loadProject(projectId);
    const issue = state.reconciliation_issues[issueId];
    assert(issue, "Reconciliation issue not found.", "CONTINUUM_RECONCILIATION_ISSUE_NOT_FOUND");
    const patch = {
      id: input.id || createId("reconciliation-patch"),
      issue_id: issueId,
      summary: String(input.summary || "Propose a reversible compensation patch based on the observed difference."),
      changes: deepClone(input.changes || {}),
      status: "proposed",
      creator_approval_required: true,
      created_at: nowIso()
    };
    this.append(projectId, "reconciliation.patch.proposed", { patch }, actor);
    this.addGraphEdge(projectId, issueId, "proposes", patch.id, { actor, description: "Reality conflict produced a reversible reconciliation proposal." });

    if (input.proposal_id) {
      const latest = this.loadProject(projectId);
      const proposal = latest.proposals[input.proposal_id];
      const action = proposal ? latest.actions[proposal.action_id] : null;
      if (action && action.stage === "observe") {
        this.transitionAction(projectId, action.id, "learn", actor, {
          status: "learned",
          details: { reconciliation_issue_id: issueId, reconciliation_patch_id: patch.id }
        });
      }
    }
    return patch;
  }

  createAction(projectId, input = {}, actor = this.ownerActor) {
    const action = {
      id: input.id || createId("action"),
      kind: String(input.kind || "continuum.change"),
      summary: String(input.summary || "Continuum action"),
      stage: "understand",
      status: "active",
      branch_id: input.branch_id || null,
      proposal_id: input.proposal_id || null,
      history: [{ stage: "understand", status: "active", occurred_at: nowIso(), details: deepClone(input.details || {}) }],
      created_at: nowIso()
    };
    this.append(projectId, "action.created", { action }, actor);
    return action;
  }

  transitionAction(projectId, actionId, stage, actor = this.ownerActor, options = {}) {
    assert(LIFECYCLE_STAGES.includes(stage), `Unknown lifecycle stage ${stage}.`, "CONTINUUM_LIFECYCLE_STAGE_INVALID");
    const state = this.loadProject(projectId);
    const action = state.actions[actionId];
    assert(action, "Action not found.", "CONTINUUM_ACTION_NOT_FOUND");
    const currentIndex = lifecycleIndex(action.stage);
    const nextIndex = lifecycleIndex(stage);
    assert(nextIndex === currentIndex || nextIndex === currentIndex + 1, `Lifecycle cannot jump from ${action.stage} to ${stage}.`, "CONTINUUM_LIFECYCLE_TRANSITION_INVALID");
    this.append(projectId, "action.transitioned", {
      action_id: actionId,
      stage,
      status: options.status || "active",
      details: deepClone(options.details || {})
    }, actor);
    return this.loadProject(projectId).actions[actionId];
  }

  createProposal(projectId, input = {}, actor = this.ownerActor) {
    let state = this.loadProject(projectId);
    let branchId = input.branch_id || state.selected_branch_id;
    assert(state.branches[branchId], "Proposal branch not found.", "CONTINUUM_BRANCH_NOT_FOUND");

    if (state.branches[branchId].approved) {
      const derived = this.createBranch(projectId, {
        name: `${state.branches[branchId].name} · Working Change`,
        interpretation: "Automatically isolated working branch so the approved branch remains immutable.",
        parent_branch_id: branchId,
        base_revision_id: state.branches[branchId].head_revision_id
      }, actor);
      branchId = derived.id;
      this.selectBranch(projectId, branchId, actor);
      state = this.loadProject(projectId);
    }

    const baseRevision = latestRevisionForBranch(state, branchId) || (state.branches[branchId].base_revision_id ? state.revisions[state.branches[branchId].base_revision_id] : null);
    assert(baseRevision, "Proposal requires a base revision.", "CONTINUUM_PROPOSAL_BASE_REVISION_REQUIRED");
    const requestedChanges = Array.isArray(input.changes) && input.changes.length
      ? input.changes
      : [{ parameter: input.parameter, value: input.value }];
    const seenParameters = new Set();
    const changes = requestedChanges.map(change => {
      const parameter = String(change?.parameter || "").trim();
      assert(parameter, "Proposal parameter is required.", "CONTINUUM_PROPOSAL_PARAMETER_REQUIRED");
      assert(!seenParameters.has(parameter), `Proposal repeats parameter ${parameter}.`, "CONTINUUM_PROPOSAL_PARAMETER_DUPLICATE");
      seenParameters.add(parameter);
      return {
        parameter,
        from: baseRevision.parameters?.[parameter],
        to: change?.value !== undefined ? change.value : change?.to
      };
    });
    const proposal = {
      id: input.id || createId("proposal"),
      summary: String(input.summary || `Change ${changes.map(change => change.parameter).join(", ")}`),
      branch_id: branchId,
      base_revision_id: baseRevision.id,
      base_artifact_hash: artifactForRevision(state, baseRevision.id)?.hash || null,
      changes,
      interpreted_intent: String(input.interpreted_intent || input.summary || ""),
      assumptions: unique(input.assumptions || []),
      status: "proposed",
      created_at: nowIso()
    };
    const action = this.createAction(projectId, {
      kind: "continuum.parameter.change",
      summary: proposal.summary,
      branch_id: branchId,
      proposal_id: proposal.id,
      details: { base_revision_id: baseRevision.id }
    }, actor);
    proposal.action_id = action.id;
    this.append(projectId, "proposal.created", { proposal }, actor);
    this.transitionAction(projectId, action.id, "propose", actor, { details: { proposal_id: proposal.id } });
    return this.loadProject(projectId).proposals[proposal.id];
  }

  previewProposal(projectId, proposalId, actor = "sentra") {
    const state = this.loadProject(projectId);
    const proposal = state.proposals[proposalId];
    assert(proposal, "Proposal not found.", "CONTINUUM_PROPOSAL_NOT_FOUND");
    assert(proposal.status === "proposed", "Only a proposed change can be previewed.", "CONTINUUM_PROPOSAL_STATE_INVALID");
    const baseRevision = state.revisions[proposal.base_revision_id];
    const parameters = deepClone(baseRevision.parameters || {});
    for (const change of proposal.changes) parameters[change.parameter] = change.to;

    const semanticBindings = {};
    for (const entity of Object.values(state.semantic_entities)) {
      semanticBindings[entity.id] = `geom:${entity.role}:${createId("shape").slice(-10)}`;
    }
    const revision = this.createRevision(projectId, {
      branch_id: proposal.branch_id,
      parent_revision_id: baseRevision.id,
      label: `${proposal.summary} · Preview`,
      parameters,
      semantic_bindings: semanticBindings,
      proposal_id: proposal.id,
      status: "preview"
    }, actor);
    const artifact = this.synthesizeMechanicalArtifact(projectId, revision.id, actor);
    const categories = ["directly_changed", "automatically_adapted", "newly_invalid", "at_risk", "unaffected", "unknown"];
    const ripple = { ok: true, project_id: projectId, proposal_id: proposal.id, by_category: {} };
    for (const category of categories) ripple.by_category[category] = [];
    for (const change of proposal.changes) {
      const result = graph.whatBreaksIf(this.loadProject(projectId), change.parameter, {
        current_value: change.from,
        value: change.to,
        proposal_id: proposal.id
      });
      for (const category of categories) {
        for (const item of result.by_category?.[category] || []) {
          const key = `${item.id || ""}|${item.description || ""}`;
          if (!ripple.by_category[category].some(existing => `${existing.id || ""}|${existing.description || ""}` === key)) ripple.by_category[category].push(item);
        }
      }
    }
    this.append(projectId, "proposal.previewed", {
      proposal_id: proposal.id,
      revision_id: revision.id,
      artifact_hash: artifact.hash,
      ripple
    }, actor);
    this.transitionAction(projectId, proposal.action_id, "preview", actor, { details: { revision_id: revision.id, artifact_hash: artifact.hash } });
    return { proposal: this.loadProject(projectId).proposals[proposal.id], revision, artifact, ripple };
  }

  validateProposal(projectId, proposalId, actor = "sentra") {
    const state = this.loadProject(projectId);
    const proposal = state.proposals[proposalId];
    assert(proposal && proposal.preview_revision_id && proposal.preview_artifact_hash, "Proposal must be previewed before validation.", "CONTINUUM_PROPOSAL_PREVIEW_REQUIRED");
    const buildContract = Object.values(state.build_contracts)[0];
    assert(buildContract, "Build Contract not found.", "CONTINUUM_BUILD_CONTRACT_NOT_FOUND");
    const artifactContent = this.artifacts.readJson(proposal.preview_artifact_hash);
    const validation = validateLocalArtifact(buildContract, artifactContent, {
      projectId,
      branchId: proposal.branch_id,
      revisionId: proposal.preview_revision_id,
      artifactHash: proposal.preview_artifact_hash
    });
    this.append(projectId, "validation.recorded", { validation }, actor);
    this.append(projectId, "proposal.validated", { proposal_id: proposal.id, validation_id: validation.id }, actor);
    this.addGraphEdge(projectId, buildContract.id, "validates", validation.id, { actor, description: "Build Contract defined the deterministic validation run." });
    this.addGraphEdge(projectId, proposal.preview_artifact_hash, "evaluated_by", validation.id, { actor, description: "Content-addressed artifact was evaluated without mutation." });
    for (const statementId of buildContract.protected_intent_ids || []) {
      this.addGraphEdge(projectId, statementId, "validated_by", validation.id, { actor, description: "Validation evaluated this protected intent requirement." });
    }
    this.transitionAction(projectId, proposal.action_id, "validate", actor, { details: { validation_id: validation.id, status: validation.status } });
    return validation;
  }

  issueApproval(projectId, input = {}, actor = this.ownerActor) {
    // CONTINUUM_SENTRA_OPERATOR_R1: approval and execution are owner-only, whoever calls.
    assert(String(actor) === String(this.ownerActor), "Only the owner can approve or execute a Continuum design.", "CONTINUUM_APPROVAL_OWNER_ONLY");
    const state = this.loadProject(projectId);
    const artifact = state.artifacts[input.artifact_hash];
    assert(artifact, "Artifact is not recorded in this project.", "CONTINUUM_ARTIFACT_NOT_FOUND");

    const proposal = state.proposals[input.proposal_id];
    assert(proposal, "Approval requires the exact proposal that produced the preview.", "CONTINUUM_APPROVAL_PROPOSAL_REQUIRED");
    assert(proposal.preview_artifact_hash === artifact.hash, "Approval artifact does not match the proposal preview.", "CONTINUUM_APPROVAL_PROPOSAL_ARTIFACT_MISMATCH");
    assert(proposal.preview_revision_id === (input.revision_id || artifact.revision_id), "Approval revision does not match the proposal preview.", "CONTINUUM_APPROVAL_PROPOSAL_REVISION_MISMATCH");
    assert(proposal.branch_id === (input.branch_id || artifact.branch_id), "Approval branch does not match the proposal preview.", "CONTINUUM_APPROVAL_PROPOSAL_BRANCH_MISMATCH");
    assert(proposal.validation_id, "The exact preview must be validated before approval.", "CONTINUUM_ARTIFACT_VALIDATION_REQUIRED");

    const validation = state.validations[proposal.validation_id];
    assert(validation, "The proposal validation record is missing.", "CONTINUUM_ARTIFACT_VALIDATION_MISSING");
    assert(validation.artifact_hash === artifact.hash, "Validation does not belong to the artifact being approved.", "CONTINUUM_APPROVAL_VALIDATION_ARTIFACT_MISMATCH");
    assert(validation.revision_id === proposal.preview_revision_id, "Validation does not belong to the proposal revision.", "CONTINUUM_APPROVAL_VALIDATION_REVISION_MISMATCH");
    assert(validation.ready_for_local_export, "Artifact has not passed the protected local-export checks.", "CONTINUUM_ARTIFACT_NOT_VALIDATED");

    const issued = this.authority.issue({
      actor,
      artifact_hash: artifact.hash,
      revision_id: proposal.preview_revision_id,
      branch_id: proposal.branch_id,
      operation: input.operation || "continuum.export.package",
      target: input.target || "local.continuum-package",
      capability_profile_id: input.capability_profile_id || "local-authoring-package-v1",
      cost_ceiling: normalizeNumber(input.cost_ceiling, 0),
      expires_in_seconds: normalizeNumber(input.expires_in_seconds, 600),
      max_uses: 1
    });
    this.append(projectId, "approval.granted", { approval: issued.approval }, actor);
    this.append(projectId, "proposal.approved", { proposal_id: proposal.id, approval_id: issued.approval.id }, actor);
    this.transitionAction(projectId, proposal.action_id, "approve", actor, { details: { approval_id: issued.approval.id } });
    return issued;
  }

  executeApproved(projectId, input = {}, actor = this.ownerActor) {
    // CONTINUUM_SENTRA_OPERATOR_R1: approval and execution are owner-only, whoever calls.
    assert(String(actor) === String(this.ownerActor), "Only the owner can approve or execute a Continuum design.", "CONTINUUM_APPROVAL_OWNER_ONLY");
    let state = this.loadProject(projectId);
    const request = {
      actor,
      artifact_hash: input.artifact_hash,
      revision_id: input.revision_id,
      branch_id: input.branch_id,
      operation: input.operation || "continuum.export.package",
      target: input.target || "local.continuum-package",
      capability_profile_id: input.capability_profile_id || "local-authoring-package-v1",
      cost: normalizeNumber(input.cost, 0)
    };
    let authorization;
    try {
      authorization = this.authority.authorize(state, input.token, request);
      const proposal = state.proposals[input.proposal_id];
      assert(proposal, "Execution requires the exact approved proposal.", "CONTINUUM_EXECUTION_PROPOSAL_REQUIRED");
      assert(proposal.approval_id === authorization.payload.approval_id, "Execution proposal does not match the approval token.", "CONTINUUM_EXECUTION_PROPOSAL_APPROVAL_MISMATCH");
      assert(proposal.preview_artifact_hash === request.artifact_hash, "Execution artifact does not match the approved proposal preview.", "CONTINUUM_EXECUTION_PROPOSAL_ARTIFACT_MISMATCH");
      assert(proposal.preview_revision_id === request.revision_id, "Execution revision does not match the approved proposal preview.", "CONTINUUM_EXECUTION_PROPOSAL_REVISION_MISMATCH");
      assert(proposal.branch_id === request.branch_id, "Execution branch does not match the approved proposal preview.", "CONTINUUM_EXECUTION_PROPOSAL_BRANCH_MISMATCH");
    } catch (error) {
      this.append(projectId, "execution.blocked", {
        operation: request.operation,
        target: request.target,
        artifact_hash: request.artifact_hash,
        actor,
        error_code: error.code || "CONTINUUM_EXECUTION_BLOCKED",
        reason: error.message
      }, actor);
      throw error;
    }
    const artifactVerification = this.artifacts.verify(request.artifact_hash);
    assert(artifactVerification.ok, "Artifact bytes no longer match the approved hash.", "CONTINUUM_ARTIFACT_INTEGRITY_FAILED");

    state = this.loadProject(projectId);
    const projectPackage = this.buildPortablePackage(projectId, {
      approved_artifact_hash: request.artifact_hash,
      approval_id: authorization.payload.approval_id
    });
    const packageBytes = Buffer.from(stableStringify(projectPackage), "utf8");
    const packageHash = sha256(packageBytes);
    const exportName = `${projectId}-${packageHash.slice(0, 12)}.continuum.json`;
    const exportPath = path.join(this.exportsDir, exportName);
    atomicWrite(exportPath, packageBytes, 0o600);
    const packageArtifact = this.artifacts.put(packageBytes, {
      contentType: "application/vnd.sentra.continuum-project+json",
      name: exportName,
      kind: "continuum_project_package",
      revisionId: request.revision_id,
      branchId: request.branch_id,
      provenance: { source_artifact_hash: request.artifact_hash, approval_id: authorization.payload.approval_id }
    });
    this.append(projectId, "artifact.recorded", { artifact: packageArtifact }, actor);
    this.append(projectId, "approval.consumed", { approval_id: authorization.payload.approval_id }, actor);
    const execution = {
      id: createId("execution"),
      operation: request.operation,
      target: request.target,
      source_artifact_hash: request.artifact_hash,
      output_artifact_hash: packageArtifact.hash,
      approval_id: authorization.payload.approval_id,
      local_export_path: exportPath,
      hardware_command: false,
      external_upload: false,
      completed_at: nowIso()
    };
    this.append(projectId, "execution.completed", { execution }, actor);
    if (input.proposal_id && state.proposals[input.proposal_id]) {
      const proposal = state.proposals[input.proposal_id];
      this.transitionAction(projectId, proposal.action_id, "execute", actor, { status: "completed", details: { execution_id: execution.id } });
    }
    return { execution, package_artifact: packageArtifact, export_path: exportPath };
  }

  rejectProposal(projectId, proposalId, actor = this.ownerActor, reason = "Creator rejected the preview.") {
    const before = this.loadProject(projectId);
    const proposal = before.proposals[proposalId];
    assert(proposal, "Proposal not found.", "CONTINUUM_PROPOSAL_NOT_FOUND");
    const approvedBefore = before.approved_branch_id ? deepClone(before.branches[before.approved_branch_id]) : null;
    this.append(projectId, "proposal.rejected", { proposal_id: proposalId, reason }, actor);
    const after = this.loadProject(projectId);
    const approvedAfter = after.approved_branch_id ? after.branches[after.approved_branch_id] : null;
    return {
      proposal: after.proposals[proposalId],
      approved_branch_unchanged: stableStringify(approvedBefore) === stableStringify(approvedAfter),
      approved_branch: approvedAfter
    };
  }

  why(projectId, entityId) {
    return graph.why(this.loadProject(projectId), entityId);
  }

  ripple(projectId, target, change = {}) {
    return graph.whatBreaksIf(this.loadProject(projectId), target, change);
  }

  query(projectId, kind, input = {}) {
    const state = this.loadProject(projectId);
    if (kind === "unverified_claims") return graph.unverifiedClaims(state);
    if (kind === "assumptions_affecting") return graph.assumptionsAffecting(state, input.entity_id);
    if (kind === "requirements_without_evidence") return graph.requirementsWithoutEvidence(state);
    throw Object.assign(new Error(`Unknown Continuum graph query ${kind}.`), { code: "CONTINUUM_GRAPH_QUERY_INVALID" });
  }

  buildPortablePackage(projectId, options = {}) {
    const state = this.loadProject(projectId);
    const events = this.store.export(projectId);
    return {
      format: "sentra.continuum.project-package.v0.1",
      cir_version: CIR_VERSION,
      continuum_version: CONTINUUM_VERSION,
      exported_at: nowIso(),
      project: deepClone(state.project),
      creation_contract: deepClone(state.creation_contract),
      semantic_entities: deepClone(state.semantic_entities),
      invariants: deepClone(state.invariants),
      degrees_of_freedom: deepClone(state.degrees_of_freedom),
      assumptions: deepClone(state.assumptions),
      decisions: deepClone(state.decisions),
      evidence_claims: deepClone(state.evidence_claims),
      evidence_items: deepClone(state.evidence_items),
      branches: deepClone(state.branches),
      revisions: deepClone(state.revisions),
      artifacts: deepClone(state.artifacts),
      build_contracts: deepClone(state.build_contracts),
      approvals: deepClone(state.approvals),
      observations: deepClone(state.observations),
      source_materials: deepClone(state.source_materials || {}),
      reconciliation_issues: deepClone(state.reconciliation_issues),
      reconciliation_patches: deepClone(state.reconciliation_patches),
      graph: deepClone(state.graph),
      provenance: {
        event_chain_head: state.audit.head_hash,
        event_count: state.audit.event_count,
        approved_artifact_hash: options.approved_artifact_hash || null,
        approval_id: options.approval_id || null
      },
      immutable_events: events
    };
  }

  fullTrace(projectId) {
    const state = this.loadProject(projectId);
    const events = this.store.export(projectId);
    return {
      ok: true,
      project_id: projectId,
      event_chain: this.store.verify(projectId),
      human_summary: {
        expression_count: Object.keys(state.expressions).length,
        contract_statement_count: state.creation_contract.order.length,
        semantic_entity_count: Object.keys(state.semantic_entities).length,
        branch_count: Object.keys(state.branches).length,
        revision_count: Object.keys(state.revisions).length,
        artifact_count: Object.keys(state.artifacts).length,
        evidence_claim_count: Object.keys(state.evidence_claims).length,
        approval_count: Object.keys(state.approvals).length,
        observation_count: Object.keys(state.observations).length,
        source_material_count: Object.keys(state.source_materials || {}).length,
        reconciliation_issue_count: Object.keys(state.reconciliation_issues).length
      },
      lifecycle: events.filter(event => [
        "expression.recorded", "interpretation.proposed", "contract.statement.added",
        "semantic.entity.added", "branch.created", "revision.created", "artifact.recorded",
        "validation.recorded", "approval.granted", "execution.completed", "observation.recorded", "source.material.attached",
        "reconciliation.issue.created", "reconciliation.patch.proposed"
      ].includes(event.type)).map(event => ({
        sequence: event.sequence,
        type: event.type,
        actor: event.actor,
        occurred_at: event.occurred_at,
        event_id: event.event_id,
        payload: deepClone(event.payload)
      })),
      machine_readable: {
        state,
        events
      }
    };
  }

  health() {
    const projects = this.listProjects();
    return {
      ok: true,
      service: "sentra-continuum",
      version: CONTINUUM_VERSION,
      cir_version: CIR_VERSION,
      project_count: projects.length,
      event_sourced: true,
      content_addressed_artifacts: true,
      exact_artifact_authority: true,
      truth_layers: TRUTH_LAYERS,
      evidence_states: EVIDENCE_STATES,
      hardware_commands_available: false,
      printer_control_available: false,
      pcb_control_available: false,
      purchasing_available: false,
      external_cloud_source_of_truth: false,
      runtime_mode: "local-production",
      demo_seed_enabled: false,
      data_dir: this.dataDir
    };
  }
}

module.exports = {
  ContinuumKernel,
  latestRevisionForBranch,
  artifactForRevision
};
