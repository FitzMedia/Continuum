"use strict";

const { RIPPLE_CATEGORIES } = require("./constants");
const { unique, deepClone } = require("./utils");

function incomingEdges(state, nodeId) {
  return Object.values(state.graph.edges).filter(edge => edge.to === nodeId);
}

function outgoingEdges(state, nodeId) {
  return Object.values(state.graph.edges).filter(edge => edge.from === nodeId);
}

function resolveNode(state, id) {
  return state.graph.nodes[id] ||
    state.semantic_entities[id] ||
    state.creation_contract.statements[id] ||
    state.assumptions[id] ||
    state.decisions[id] ||
    state.evidence_claims[id] ||
    state.evidence_items[id] ||
    state.branches[id] ||
    state.revisions[id] ||
    state.validations[id] ||
    null;
}

function why(state, entityId) {
  const entity = state.semantic_entities[entityId] || resolveNode(state, entityId);
  if (!entity) return { ok: false, entity_id: entityId, error: "Semantic entity not found." };

  const visited = new Set([entityId]);
  const queue = [{ id: entityId, depth: 0, path: [] }];
  const paths = [];
  const requirements = [];
  const assumptions = [];
  const evidence = [];
  const decisions = [];

  while (queue.length) {
    const current = queue.shift();
    if (current.depth >= 4) continue;
    for (const edge of incomingEdges(state, current.id)) {
      const source = resolveNode(state, edge.from);
      const nextPath = [{ edge: deepClone(edge), node: deepClone(source) }, ...current.path];
      paths.push({ source_id: edge.from, target_id: entityId, path: nextPath });
      if (state.creation_contract.statements[edge.from]) requirements.push(state.creation_contract.statements[edge.from]);
      if (state.assumptions[edge.from]) assumptions.push(state.assumptions[edge.from]);
      if (state.evidence_claims[edge.from] || state.evidence_items[edge.from]) evidence.push(source);
      if (state.decisions[edge.from]) decisions.push(state.decisions[edge.from]);
      if (!visited.has(edge.from)) {
        visited.add(edge.from);
        queue.push({ id: edge.from, depth: current.depth + 1, path: nextPath });
      }
    }
  }

  const dedupe = list => {
    const seen = new Set();
    return list.filter(item => item && item.id && !seen.has(item.id) && seen.add(item.id));
  };

  return {
    ok: true,
    entity: deepClone(entity),
    answers: {
      what_are_you: entity.name || entity.label || entity.role || entity.id,
      why_do_you_exist: entity.why || requirements.map(item => item.text),
      what_depends_on_you: outgoingEdges(state, entityId).map(edge => ({ edge, node: resolveNode(state, edge.to) })),
      what_evidence_supports_you: dedupe(evidence),
      what_is_fixed: deepClone(entity.invariants || []),
      what_may_change: deepClone(entity.degrees_of_freedom || [])
    },
    requirements: dedupe(requirements),
    assumptions: dedupe(assumptions),
    evidence: dedupe(evidence),
    decisions: dedupe(decisions),
    paths
  };
}

function whatBreaksIf(state, target, change = {}) {
  const parameter = typeof target === "string" ? target : target?.parameter || target?.id;
  const targetId = typeof target === "string" ? target : target?.id;
  const edges = Object.values(state.graph.edges).filter(edge => {
    const parameters = edge.parameters || edge.metadata?.parameters || [];
    return edge.from === targetId || edge.to === targetId || parameters.includes(parameter);
  });

  const impacts = [];
  for (const edge of edges) {
    const category = RIPPLE_CATEGORIES.includes(edge.impact_category) ? edge.impact_category : "unknown";
    impacts.push({
      id: edge.id,
      category,
      from: edge.from,
      to: edge.to,
      relationship: edge.type,
      description: edge.description || `${edge.from} ${edge.type} ${edge.to}`,
      node: deepClone(resolveNode(state, edge.to)),
      proposed_value: change.value,
      current_value: change.current_value
    });
  }

  if (!impacts.length) {
    impacts.push({
      id: `unknown:${parameter || targetId}`,
      category: "unknown",
      from: targetId || parameter,
      to: null,
      relationship: "insufficient_evidence",
      description: "No causal edge currently explains the consequences of this change.",
      proposed_value: change.value,
      current_value: change.current_value
    });
  }

  const byCategory = Object.fromEntries(RIPPLE_CATEGORIES.map(category => [category, []]));
  for (const impact of impacts) byCategory[impact.category].push(impact);

  return {
    ok: true,
    target: targetId || parameter,
    parameter: parameter || null,
    change: deepClone(change),
    impacts,
    by_category: byCategory,
    affected_node_ids: unique(impacts.flatMap(impact => [impact.from, impact.to]))
  };
}

function unverifiedClaims(state) {
  return Object.values(state.evidence_claims).filter(claim => !["verified", "observed"].includes(claim.evidence_state));
}

function assumptionsAffecting(state, entityId) {
  const result = why(state, entityId);
  return result.ok ? result.assumptions : [];
}

function requirementsWithoutEvidence(state) {
  const requirements = Object.values(state.creation_contract.statements).filter(statement => ["MUST", "NEVER", "VERIFY"].includes(statement.type));
  return requirements.filter(statement => {
    const edges = outgoingEdges(state, statement.id);
    return !edges.some(edge => ["validated_by", "supported_by", "verified_by"].includes(edge.type) && (state.evidence_items[edge.to] || state.evidence_claims[edge.to] || state.validations[edge.to]));
  });
}

module.exports = {
  incomingEdges,
  outgoingEdges,
  resolveNode,
  why,
  whatBreaksIf,
  unverifiedClaims,
  assumptionsAffecting,
  requirementsWithoutEvidence
};
