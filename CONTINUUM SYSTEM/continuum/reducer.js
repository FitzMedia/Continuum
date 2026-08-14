"use strict";

const { CIR_VERSION } = require("./constants");
const { deepClone } = require("./utils");

function initialContinuumState(projectId) {
  return {
    cir_version: CIR_VERSION,
    project: {
      id: projectId,
      name: "",
      owner: "",
      status: "uninitialized",
      created_at: "",
      updated_at: ""
    },
    expressions: {},
    interpretations: {},
    creation_contract: { statements: {}, order: [] },
    semantic_entities: {},
    invariants: {},
    degrees_of_freedom: {},
    assumptions: {},
    decisions: {},
    evidence_claims: {},
    evidence_items: {},
    branches: {},
    revisions: {},
    artifacts: {},
    build_contracts: {},
    approvals: {},
    executions: {},
    actions: {},
    proposals: {},
    validations: {},
    observations: {},
    source_materials: {},
    reconciliation_issues: {},
    reconciliation_patches: {},
    authority_policies: {},
    provenance_records: {},
    graph: { nodes: {}, edges: {} },
    selected_branch_id: null,
    approved_branch_id: null,
    audit: {
      event_count: 0,
      last_event_id: null,
      head_hash: null,
      blocked_actions: []
    }
  };
}

function upsertNode(state, node) {
  if (!node || !node.id) return;
  state.graph.nodes[node.id] = { ...(state.graph.nodes[node.id] || {}), ...deepClone(node) };
}

function applyContinuumEvent(previousState, event) {
  const state = deepClone(previousState);
  const payload = event.payload || {};

  switch (event.type) {
    case "project.created":
      state.project = {
        ...state.project,
        ...deepClone(payload.project || payload),
        status: "active",
        created_at: payload.project?.created_at || event.occurred_at,
        updated_at: event.occurred_at
      };
      upsertNode(state, { id: state.project.id, type: "Project", label: state.project.name });
      break;

    case "expression.recorded":
      state.expressions[payload.expression.id] = deepClone(payload.expression);
      upsertNode(state, { id: payload.expression.id, type: "Expression", label: payload.expression.text });
      break;

    case "interpretation.proposed":
      state.interpretations[payload.interpretation.id] = deepClone(payload.interpretation);
      upsertNode(state, { id: payload.interpretation.id, type: "Interpretation", label: payload.interpretation.summary || payload.interpretation.id });
      break;

    case "contract.statement.added": {
      const statement = deepClone(payload.statement);
      state.creation_contract.statements[statement.id] = statement;
      if (!state.creation_contract.order.includes(statement.id)) state.creation_contract.order.push(statement.id);
      upsertNode(state, { id: statement.id, type: "IntentStatement", label: statement.text, contract_type: statement.type });
      break;
    }

    case "contract.statement.reclassified": {
      const current = state.creation_contract.statements[payload.statement_id];
      if (current) {
        current.revision_history = current.revision_history || [];
        current.revision_history.push({
          changed_at: event.occurred_at,
          actor: event.actor,
          field: "type",
          from: current.type,
          to: payload.new_type,
          reason: payload.reason || ""
        });
        current.type = payload.new_type;
        current.updated_at = event.occurred_at;
        if (state.graph.nodes[current.id]) state.graph.nodes[current.id].contract_type = payload.new_type;
      }
      break;
    }

    case "contract.statement.edited": {
      const current = state.creation_contract.statements[payload.statement_id];
      if (current) {
        current.revision_history = current.revision_history || [];
        current.revision_history.push({
          changed_at: event.occurred_at,
          actor: event.actor,
          field: "text",
          from: current.text,
          to: payload.text,
          reason: payload.reason || ""
        });
        current.text = payload.text;
        current.updated_at = event.occurred_at;
        if (state.graph.nodes[current.id]) state.graph.nodes[current.id].label = payload.text;
      }
      break;
    }

    case "protected_intent.change_blocked":
      state.audit.blocked_actions.push({ ...deepClone(payload), event_id: event.event_id, occurred_at: event.occurred_at });
      break;

    case "semantic.entity.added":
    case "semantic.entity.updated": {
      const entity = deepClone(payload.entity);
      state.semantic_entities[entity.id] = { ...(state.semantic_entities[entity.id] || {}), ...entity };
      upsertNode(state, { id: entity.id, type: "SemanticEntity", label: entity.name, role: entity.role });
      break;
    }

    case "invariant.added":
      state.invariants[payload.invariant.id] = deepClone(payload.invariant);
      upsertNode(state, { id: payload.invariant.id, type: "Invariant", label: payload.invariant.text });
      break;

    case "degree_of_freedom.added":
      state.degrees_of_freedom[payload.degree_of_freedom.id] = deepClone(payload.degree_of_freedom);
      upsertNode(state, { id: payload.degree_of_freedom.id, type: "DegreeOfFreedom", label: payload.degree_of_freedom.name });
      break;

    case "assumption.recorded":
      state.assumptions[payload.assumption.id] = deepClone(payload.assumption);
      upsertNode(state, { id: payload.assumption.id, type: "Assumption", label: payload.assumption.text });
      break;

    case "decision.recorded":
      state.decisions[payload.decision.id] = deepClone(payload.decision);
      upsertNode(state, { id: payload.decision.id, type: "Decision", label: payload.decision.text });
      break;

    case "branch.created":
      state.branches[payload.branch.id] = deepClone(payload.branch);
      if (!state.selected_branch_id) state.selected_branch_id = payload.branch.id;
      if (payload.branch.approved) state.approved_branch_id = payload.branch.id;
      upsertNode(state, { id: payload.branch.id, type: "Branch", label: payload.branch.name });
      break;

    case "branch.selected":
      state.selected_branch_id = payload.branch_id;
      break;

    case "branch.approved":
      state.approved_branch_id = payload.branch_id;
      if (state.branches[payload.branch_id]) state.branches[payload.branch_id].approved = true;
      break;

    case "revision.created":
      state.revisions[payload.revision.id] = deepClone(payload.revision);
      if (state.branches[payload.revision.branch_id]) {
        state.branches[payload.revision.branch_id].revision_ids = state.branches[payload.revision.branch_id].revision_ids || [];
        state.branches[payload.revision.branch_id].revision_ids.push(payload.revision.id);
        state.branches[payload.revision.branch_id].head_revision_id = payload.revision.id;
      }
      upsertNode(state, { id: payload.revision.id, type: "Revision", label: payload.revision.label || payload.revision.id });
      break;

    case "artifact.recorded":
      state.artifacts[payload.artifact.hash] = deepClone(payload.artifact);
      if (payload.artifact.revision_id && state.revisions[payload.artifact.revision_id]) {
        state.revisions[payload.artifact.revision_id].artifact_hashes = state.revisions[payload.artifact.revision_id].artifact_hashes || [];
        if (!state.revisions[payload.artifact.revision_id].artifact_hashes.includes(payload.artifact.hash)) {
          state.revisions[payload.artifact.revision_id].artifact_hashes.push(payload.artifact.hash);
        }
      }
      upsertNode(state, { id: payload.artifact.hash, type: "Artifact", label: payload.artifact.name || payload.artifact.hash });
      break;

    case "build_contract.created":
    case "build_contract.updated":
      state.build_contracts[payload.build_contract.id] = deepClone(payload.build_contract);
      upsertNode(state, { id: payload.build_contract.id, type: "BuildContract", label: payload.build_contract.name });
      break;

    case "evidence.claim.added":
      state.evidence_claims[payload.claim.id] = deepClone(payload.claim);
      upsertNode(state, { id: payload.claim.id, type: "EvidenceClaim", label: payload.claim.statement, truth_layer: payload.claim.truth_layer, evidence_state: payload.claim.evidence_state });
      break;

    case "evidence.item.added":
      state.evidence_items[payload.evidence.id] = deepClone(payload.evidence);
      upsertNode(state, { id: payload.evidence.id, type: "EvidenceItem", label: payload.evidence.summary || payload.evidence.method });
      break;

    case "graph.node.added":
      upsertNode(state, payload.node);
      break;

    case "graph.edge.added":
      state.graph.edges[payload.edge.id] = deepClone(payload.edge);
      break;

    case "proposal.created":
      state.proposals[payload.proposal.id] = deepClone(payload.proposal);
      upsertNode(state, { id: payload.proposal.id, type: "Proposal", label: payload.proposal.summary });
      break;

    case "proposal.previewed":
      if (state.proposals[payload.proposal_id]) {
        state.proposals[payload.proposal_id].status = "previewed";
        state.proposals[payload.proposal_id].preview_revision_id = payload.revision_id;
        state.proposals[payload.proposal_id].preview_artifact_hash = payload.artifact_hash;
        state.proposals[payload.proposal_id].ripple = deepClone(payload.ripple || null);
      }
      break;

    case "proposal.validated":
      if (state.proposals[payload.proposal_id]) {
        state.proposals[payload.proposal_id].status = "validated";
        state.proposals[payload.proposal_id].validation_id = payload.validation_id;
      }
      break;

    case "proposal.approved":
      if (state.proposals[payload.proposal_id]) {
        state.proposals[payload.proposal_id].status = "approved";
        state.proposals[payload.proposal_id].approval_id = payload.approval_id;
      }
      break;

    case "proposal.rejected":
      if (state.proposals[payload.proposal_id]) {
        state.proposals[payload.proposal_id].status = "rejected";
        state.proposals[payload.proposal_id].rejected_at = event.occurred_at;
        state.proposals[payload.proposal_id].rejection_reason = payload.reason || "";
      }
      break;

    case "action.created":
      state.actions[payload.action.id] = deepClone(payload.action);
      break;

    case "action.transitioned":
      if (state.actions[payload.action_id]) {
        state.actions[payload.action_id].stage = payload.stage;
        state.actions[payload.action_id].status = payload.status || state.actions[payload.action_id].status;
        state.actions[payload.action_id].history = state.actions[payload.action_id].history || [];
        state.actions[payload.action_id].history.push({
          stage: payload.stage,
          status: payload.status || "active",
          occurred_at: event.occurred_at,
          event_id: event.event_id,
          details: deepClone(payload.details || {})
        });
      }
      break;

    case "validation.recorded":
      state.validations[payload.validation.id] = deepClone(payload.validation);
      upsertNode(state, { id: payload.validation.id, type: "Validation", label: payload.validation.name, status: payload.validation.status });
      break;

    case "approval.granted":
      state.approvals[payload.approval.id] = deepClone(payload.approval);
      upsertNode(state, { id: payload.approval.id, type: "Approval", label: payload.approval.operation });
      break;

    case "approval.consumed":
      if (state.approvals[payload.approval_id]) {
        state.approvals[payload.approval_id].uses_consumed = (state.approvals[payload.approval_id].uses_consumed || 0) + 1;
        state.approvals[payload.approval_id].last_used_at = event.occurred_at;
      }
      break;

    case "execution.completed":
      state.executions[payload.execution.id] = deepClone(payload.execution);
      break;

    case "execution.blocked":
      state.audit.blocked_actions.push({ ...deepClone(payload), type: event.type, event_id: event.event_id, occurred_at: event.occurred_at });
      break;

    case "observation.recorded":
      state.observations[payload.observation.id] = deepClone(payload.observation);
      upsertNode(state, { id: payload.observation.id, type: "Observation", label: payload.observation.summary || payload.observation.id });
      break;

    case "source.material.attached": {
      const source = deepClone(payload.source);
      state.source_materials[source.id] = source;
      upsertNode(state, { id: source.id, type: "SourceMaterial", label: source.name || source.id, source_kind: source.kind || "unknown" });
      break;
    }

    case "reconciliation.issue.created":
      state.reconciliation_issues[payload.issue.id] = deepClone(payload.issue);
      upsertNode(state, { id: payload.issue.id, type: "ReconciliationIssue", label: payload.issue.summary });
      break;

    case "reconciliation.patch.proposed":
      state.reconciliation_patches[payload.patch.id] = deepClone(payload.patch);
      upsertNode(state, { id: payload.patch.id, type: "ReconciliationPatch", label: payload.patch.summary });
      break;

    case "authority.policy.recorded":
      state.authority_policies[payload.policy.id] = deepClone(payload.policy);
      break;

    case "provenance.recorded":
      state.provenance_records[payload.provenance.id] = deepClone(payload.provenance);
      break;

    default:
      break;
  }

  state.project.updated_at = event.occurred_at;
  state.audit.event_count = event.sequence;
  state.audit.last_event_id = event.event_id;
  state.audit.head_hash = event.event_hash;
  return state;
}

module.exports = { initialContinuumState, applyContinuumEvent };
