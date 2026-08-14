"use strict";

const { sanitizeId } = require("./utils");

const PRIMARY_PROJECT_ID = "continuum-main";

function projectSummary(project) {
  return String(project?.description || project?.name || "Local Continuum creation").trim();
}

function isLegacySample(project) {
  const id = String(project?.id || "").trim().toLowerCase();
  const name = String(project?.name || "").trim().toLowerCase();
  const mode = String(project?.runtime_mode || project?.workspace_mode || "").trim().toLowerCase();
  return id === "continuum-one-adaptive-mount"
    || name === "adaptive mount practice"
    || mode === "legacy-practice"
    || mode === "phase0-laboratory";
}

function bootstrapProductionProject(kernel, input = {}, actor = kernel.ownerActor) {
  const requestedId = input.id ? sanitizeId(input.id, "project id") : null;
  const state = kernel.createProject({
    ...input,
    id: requestedId || undefined,
    name: String(input.name || "Untitled Creation").trim() || "Untitled Creation",
    description: String(input.description || input.expression || "").trim(),
    workspace_mode: "local-production"
  }, actor);

  if (!Object.keys(state.branches || {}).length) {
    const branch = kernel.createBranch(state.project.id, {
      id: "main",
      name: "Main Design",
      interpretation: "The active production design line.",
      parent_branch_id: null,
      status: "active"
    }, actor);
    kernel.createRevision(state.project.id, {
      id: "revision-initial",
      branch_id: branch.id,
      label: "Initial Workspace",
      parameters: {
        workspace_profile: "universal_creator",
        units: "mm",
        creator_scene_json: "[]"
      },
      status: "working"
    }, actor);
    kernel.createBuildContract(state.project.id, {
      id: "local-creation-contract",
      name: "Local Creation Contract",
      artifact_purpose: projectSummary(state.project),
      protected_intent_ids: [],
      fit: {},
      envelope: {},
      clearance: {},
      load: {},
      manufacturing: {},
      cost_time: {},
      verify: { physical: [] },
      status: "active"
    }, actor);
  }

  return kernel.loadProject(state.project.id);
}

function ensureProductionProject(kernel) {
  const projects = kernel.listProjects()
    .filter(project => project.status !== "archived" && !isLegacySample(project))
    .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
  if (projects.length) return bootstrapProductionProject(kernel, { id: projects[0].id }, kernel.ownerActor);
  return bootstrapProductionProject(kernel, {
    id: PRIMARY_PROJECT_ID,
    name: "My First Creation",
    description: "A clean, persistent Continuum production workspace."
  }, kernel.ownerActor);
}

function decorateProjects(projects) {
  return projects.map(project => {
    const legacySample = isLegacySample(project);
    return {
      ...project,
      runtime_mode: legacySample ? (project.runtime_mode || "legacy-practice") : "local-production",
      legacy_sample: legacySample
    };
  });
}

module.exports = {
  PRIMARY_PROJECT_ID,
  bootstrapProductionProject,
  ensureProductionProject,
  decorateProjects,
  isLegacySample
};
