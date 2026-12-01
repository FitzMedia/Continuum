"use strict";

// CONTINUUM_SENTRA_OPERATOR_R1
// The operator link lets desktop Sentra draft designs inside Continuum.
// Sentra may read, build on her own draft branches, preview and validate.
// She can never approve, execute, export, or touch the owner's branches:
// those methods are simply not reachable from this module.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Worker } = require("worker_threads");
const { ensureDir, atomicWrite, nowIso, createId, assert, deepClone } = require("./utils");

const OPERATOR_SCOPE = "sentra.continuum.operator.v1";
const OPERATOR_PATH = "/api/sentra/continuum/operator";
const OPERATOR_ACTOR = "sentra";
const OPERATOR_MODES = Object.freeze(["off", "live_operator"]);
const CLOCK_WINDOW_MS = 60 * 1000;
const MAX_BODY_BYTES = 512 * 1024;
const MAX_OPS = 40;
const MAX_OBJECTS = 80;
const MAX_PATTERN = 24;
const GEOMETRY_TIMEOUT_MS = Number(process.env.SENTRA_CONTINUUM_OPERATOR_GEOMETRY_TIMEOUT_MS || 90000);
const PRIMITIVES = Object.freeze(["plate", "cylinder", "tube", "cone", "sphere", "wedge"]);

const READ_OPERATIONS = Object.freeze(["capabilities", "list_projects", "read_project", "list_drafts"]);
const DRAFT_OPERATIONS = Object.freeze(["create_draft", "apply_plan", "validate", "abandon_draft"]);
const ALLOWED_OPERATIONS = Object.freeze([...READ_OPERATIONS, ...DRAFT_OPERATIONS]);

function operatorError(message, code, details) {
  const error = new Error(message);
  error.code = code;
  if (details) error.details = details;
  return error;
}

function bodyHash(raw) {
  return crypto.createHash("sha256").update(raw || "").digest("hex");
}

function signingString(method, pathname, timestamp, nonce, raw) {
  return [OPERATOR_SCOPE, String(method).toUpperCase(), pathname, String(timestamp), String(nonce), bodyHash(raw)].join("\n");
}

function sign(key, method, pathname, timestamp, nonce, raw) {
  return crypto.createHmac("sha256", key).update(signingString(method, pathname, timestamp, nonce, raw)).digest("base64url");
}

function num(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw operatorError(`${label} must be a number.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  return n;
}

function vec3(value, label, fallback) {
  if (value == null && fallback) return fallback.slice();
  if (!Array.isArray(value) || value.length !== 3) throw operatorError(`${label} must be [x, y, z].`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  return value.map((v, i) => num(v, `${label}[${i}]`));
}

function positiveSize(value, label) {
  const size = vec3(value, label);
  size.forEach((v, i) => {
    if (!(v > 0) || v > 2000) throw operatorError(`${label}[${i}] must be between 0 and 2000 mm.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  });
  return size;
}

function safeId(value, fallbackPrefix) {
  const text = String(value || "").trim();
  if (!text) return createId(fallbackPrefix);
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(text)) throw operatorError(`Object id "${text}" may only use letters, digits, dot, dash and underscore.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  return text;
}

function sceneBounds(scene) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const item of scene) {
    if (item.visible === false || item.operation === "subtract") continue;
    const rotated = (item.rotation || []).some(v => Number(v) % 360 !== 0);
    const reach = rotated
      ? [1, 1, 1].map(() => Math.hypot(...item.dimensions) / 2)
      : item.dimensions.map(v => v / 2);
    for (let a = 0; a < 3; a += 1) {
      min[a] = Math.min(min[a], item.position[a] - reach[a]);
      max[a] = Math.max(max[a], item.position[a] + reach[a]);
    }
  }
  if (!Number.isFinite(min[0])) return null;
  return { min, max };
}

function sceneObject(input) {
  return {
    id: input.id,
    name: String(input.name || input.id),
    primitive: input.primitive,
    position: input.position,
    rotation: input.rotation || [0, 0, 0],
    dimensions: input.dimensions,
    color: input.color || (input.operation === "subtract" ? "#b04a3a" : "#8fa3b8"),
    visible: true,
    locked: false,
    operation: input.operation || "add",
    group_id: null,
    created_from: "sentra-operator",
    mesh_hash: "",
    mesh: null,
    feature: input.feature || null,
    modifiers: [],
    material: null,
    source_ids: []
  };
}

// Applies an operation plan to a copy of the scene. Pure: no kernel access.
function applyPlan(baseScene, plan) {
  assert(plan && typeof plan === "object", "An operation plan is required.", "CONTINUUM_OPERATOR_PLAN_REQUIRED");
  const units = String(plan.units || "mm");
  if (units !== "mm") throw operatorError("Plans must use millimetres (units: \"mm\").", "CONTINUUM_OPERATOR_PLAN_INVALID");
  const ops = plan.ops;
  if (!Array.isArray(ops) || !ops.length) throw operatorError("The plan has no ops.", "CONTINUUM_OPERATOR_PLAN_INVALID");
  if (ops.length > MAX_OPS) throw operatorError(`Plans are limited to ${MAX_OPS} ops.`, "CONTINUUM_OPERATOR_PLAN_INVALID");

  const scene = deepClone(baseScene || []);
  const byId = id => {
    const found = scene.find(item => item.id === id);
    if (!found) throw operatorError(`No object with id "${id}" in the scene.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
    return found;
  };
  const addObject = object => {
    if (scene.some(item => item.id === object.id)) throw operatorError(`Object id "${object.id}" already exists.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
    scene.push(object);
    if (scene.length > MAX_OBJECTS) throw operatorError(`Scenes are limited to ${MAX_OBJECTS} objects.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
  };
  let printer = null;
  const log = [];

  ops.forEach((op, index) => {
    const where = `op ${index + 1} (${op && op.op})`;
    try {
      if (!op || typeof op !== "object") throw operatorError("Each op must be an object.", "CONTINUUM_OPERATOR_PLAN_INVALID");
      switch (op.op) {
        case "add":
        case "cut": {
          const primitive = String(op.primitive || "");
          if (!PRIMITIVES.includes(primitive)) throw operatorError(`Primitive must be one of ${PRIMITIVES.join(", ")}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
          addObject(sceneObject({
            id: safeId(op.id, "obj"),
            name: op.name,
            primitive,
            position: vec3(op.at, "at", [0, 0, 0]),
            rotation: vec3(op.rotate, "rotate", [0, 0, 0]),
            dimensions: positiveSize(op.size, "size"),
            operation: op.op === "cut" ? "subtract" : "add"
          }));
          break;
        }
        case "hole": {
          const diameter = num(op.diameter, "diameter");
          if (!(diameter > 0) || diameter > 1000) throw operatorError("diameter must be between 0 and 1000 mm.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const axis = ["x", "y", "z"].includes(op.axis) ? op.axis : "y";
          const at = vec3(op.at, "at");
          let depth;
          if (op.depth == null || op.depth === "through") {
            const bounds = sceneBounds(scene);
            if (!bounds) throw operatorError("A through hole needs a solid to go through.", "CONTINUUM_OPERATOR_PLAN_INVALID");
            const a = { x: 0, y: 1, z: 2 }[axis];
            const center = (bounds.min[a] + bounds.max[a]) / 2;
            depth = (bounds.max[a] - bounds.min[a]) * 1.2 + 2;
            at[a] = center;
          } else {
            depth = num(op.depth, "depth");
            if (!(depth > 0)) throw operatorError("depth must be positive.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          }
          const rotation = axis === "x" ? [0, 0, 90] : axis === "z" ? [90, 0, 0] : [0, 0, 0];
          addObject(sceneObject({
            id: safeId(op.id, "hole"),
            name: op.name || `Hole ${diameter} mm`,
            primitive: "cylinder",
            position: at,
            rotation,
            dimensions: [diameter, depth, diameter],
            operation: "subtract",
            feature: { kind: "hole", diameter_mm: diameter, axis, through: op.depth == null || op.depth === "through" }
          }));
          break;
        }
        case "move": {
          const target = byId(op.target);
          if (op.to != null) target.position = vec3(op.to, "to");
          else target.position = target.position.map((v, i) => v + vec3(op.by, "by")[i]);
          break;
        }
        case "resize":
          byId(op.target).dimensions = positiveSize(op.size, "size");
          break;
        case "rotate":
          byId(op.target).rotation = vec3(op.rotate, "rotate");
          break;
        case "remove": {
          const target = byId(op.target);
          scene.splice(scene.indexOf(target), 1);
          break;
        }
        case "pattern": {
          const source = byId(op.target);
          const count = Math.floor(num(op.count, "count"));
          if (count < 2 || count > MAX_PATTERN) throw operatorError(`count must be 2–${MAX_PATTERN}.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
          const kind = op.kind === "circular" ? "circular" : "linear";
          for (let i = 1; i < count; i += 1) {
            const copy = deepClone(source);
            copy.id = `${source.id}-p${i}`;
            copy.name = `${source.name} ${i + 1}`;
            copy.created_from = "sentra-operator";
            if (kind === "linear") {
              const step = vec3(op.step, "step");
              copy.position = source.position.map((v, a) => v + step[a] * i);
            } else {
              const center = vec3(op.center, "center", [0, source.position[1], 0]);
              const angle = (2 * Math.PI * i) / count;
              const dx = source.position[0] - center[0], dz = source.position[2] - center[2];
              copy.position = [
                center[0] + dx * Math.cos(angle) - dz * Math.sin(angle),
                source.position[1],
                center[2] + dx * Math.sin(angle) + dz * Math.cos(angle)
              ];
              copy.rotation = [copy.rotation[0], copy.rotation[1] - (angle * 180) / Math.PI, copy.rotation[2]];
            }
            addObject(copy);
          }
          break;
        }
        case "mirror": {
          const source = byId(op.target);
          const axis = { x: 0, y: 1, z: 2 }[op.axis];
          if (axis == null) throw operatorError("axis must be x, y or z.", "CONTINUUM_OPERATOR_PLAN_INVALID");
          const copy = deepClone(source);
          copy.id = safeId(op.id || `${source.id}-m`, "mirror");
          copy.name = `${source.name} (mirrored)`;
          copy.created_from = "sentra-operator";
          copy.position[axis] = -copy.position[axis];
          addObject(copy);
          break;
        }
        case "printer":
          printer = String(op.profile || "");
          break;
        case "check":
          break;
        default:
          throw operatorError(`Unknown op "${op.op}". Allowed: add, cut, hole, move, resize, rotate, remove, pattern, mirror, printer, check.`, "CONTINUUM_OPERATOR_PLAN_INVALID");
      }
      log.push({ index, op: op.op, ok: true });
    } catch (error) {
      error.message = `${where}: ${error.message}`;
      error.details = { ...(error.details || {}), op_index: index };
      throw error;
    }
  });

  if (!scene.some(item => item.visible !== false && item.operation !== "subtract")) {
    throw operatorError("The plan leaves no solid to build.", "CONTINUUM_OPERATOR_PLAN_INVALID");
  }
  return { scene, printer, log };
}

function geometryFacts(scene, timeoutMs = GEOMETRY_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "sentra-operator-geometry-worker.js"), { workerData: { scene } });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(operatorError(`Geometry check took longer than ${Math.round(timeoutMs / 1000)} s and was stopped. Simplify the part or use fewer holes.`, "CONTINUUM_OPERATOR_GEOMETRY_TIMEOUT"));
    }, timeoutMs);
    worker.once("message", message => {
      clearTimeout(timer);
      worker.terminate();
      if (message && message.ok) resolve(message.facts);
      else reject(operatorError(message?.error || "Geometry check failed.", "CONTINUUM_OPERATOR_GEOMETRY_FAILED"));
    });
    worker.once("error", error => {
      clearTimeout(timer);
      reject(operatorError(error.message, "CONTINUUM_OPERATOR_GEOMETRY_FAILED"));
    });
  });
}

function printerFit(facts, profile) {
  if (!profile || !facts) return null;
  const size = facts.size_mm; // [x, y(up), z]
  const bed = profile.build_volume_mm;
  const asModeled = size[0] <= bed.x && size[2] <= bed.y && size[1] <= bed.z;
  const part = size.slice().sort((a, b) => a - b);
  const box = [bed.x, bed.y, bed.z].sort((a, b) => a - b);
  return {
    profile_id: profile.id,
    profile_name: profile.name,
    build_volume_mm: deepClone(bed),
    fits_as_modeled: asModeled,
    fits_in_some_orientation: part.every((v, i) => v <= box[i]),
    profile_verification: profile.verification
  };
}

class SentraOperatorLink {
  constructor(options = {}) {
    this.dataDir = path.resolve(options.dataDir);
    const requested = String(options.mode || "off");
    this.mode = OPERATOR_MODES.includes(requested) ? requested : "off";
    this.defaultPrinter = String(options.defaultPrinter || "printer-one");
    this.machineProfiles = options.machineProfiles || {};
    this.dir = ensureDir(path.join(this.dataDir, "operator"));
    this.keyFile = path.join(this.dataDir, "authority", "sentra-operator-hmac.key");
    this.registryFile = path.join(this.dir, "drafts.json");
    this.auditFile = path.join(this.dir, "audit.jsonl");
    this.nonces = new Map();
    this.busy = false;
    this.key = null;
    if (this.mode === "live_operator") this.key = this._loadOrCreateKey();
  }

  _loadOrCreateKey() {
    ensureDir(path.dirname(this.keyFile));
    if (fs.existsSync(this.keyFile)) {
      const key = fs.readFileSync(this.keyFile);
      if (key.length >= 32) return key;
    }
    const key = crypto.randomBytes(48);
    atomicWrite(this.keyFile, key, 0o600);
    return key;
  }

  keyFingerprint() {
    return this.key ? crypto.createHash("sha256").update(this.key).digest("hex").slice(0, 16) : null;
  }

  status() {
    return {
      scope: OPERATOR_SCOPE,
      mode: this.mode,
      enabled: this.mode === "live_operator",
      route: OPERATOR_PATH,
      key_file: this.mode === "live_operator" ? this.keyFile : null,
      key_fingerprint: this.keyFingerprint(),
      actor: OPERATOR_ACTOR,
      allowed_operations: ALLOWED_OPERATIONS,
      approval_allowed: false,
      execution_allowed: false,
      export_allowed: false,
      owner_branch_write_allowed: false,
      default_printer: this.defaultPrinter,
      busy: this.busy
    };
  }

  _registry() {
    try { return JSON.parse(fs.readFileSync(this.registryFile, "utf8")); }
    catch (_) { return { drafts: {} }; }
  }

  _saveRegistry(registry) {
    atomicWrite(this.registryFile, JSON.stringify(registry, null, 2), 0o600);
  }

  _audit(entry) {
    try { fs.appendFileSync(this.auditFile, JSON.stringify({ at: nowIso(), ...entry }) + "\n", { mode: 0o600 }); }
    catch (_) {}
  }

  verify(req, pathname, raw) {
    if (this.mode !== "live_operator" || !this.key) {
      throw operatorError("The Sentra operator link is off. The owner enables it with SENTRA_CONTINUUM_OPERATOR_MODE=live_operator.", "CONTINUUM_OPERATOR_AUTHORITY_DISABLED");
    }
    const timestamp = String(req.headers["x-sentra-operator-timestamp"] || "");
    const nonce = String(req.headers["x-sentra-operator-nonce"] || "");
    const signature = String(req.headers["x-sentra-operator-signature"] || "");
    if (!/^\d{10,16}$/.test(timestamp) || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce) || !signature) {
      throw operatorError("Operator request is not signed.", "CONTINUUM_OPERATOR_AUTHORITY_UNSIGNED");
    }
    const now = Date.now();
    if (Math.abs(now - Number(timestamp)) > CLOCK_WINDOW_MS) {
      throw operatorError("Operator request timestamp is outside the allowed window.", "CONTINUUM_OPERATOR_AUTHORITY_STALE");
    }
    for (const [seen, expires] of this.nonces) if (expires < now) this.nonces.delete(seen);
    if (this.nonces.has(nonce)) throw operatorError("Operator request was replayed.", "CONTINUUM_OPERATOR_AUTHORITY_REPLAY");
    const expected = sign(this.key, req.method, pathname, timestamp, nonce, raw);
    const a = Buffer.from(expected), b = Buffer.from(signature);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw operatorError("Operator request signature is invalid.", "CONTINUUM_OPERATOR_AUTHORITY_SIGNATURE_INVALID");
    }
    this.nonces.set(nonce, now + CLOCK_WINDOW_MS * 2);
  }

  _ownedDraft(kernel, projectId, branchId) {
    const registry = this._registry();
    const draft = registry.drafts[branchId];
    assert(draft && draft.project_id === projectId, "That branch is not one of Sentra's drafts.", "CONTINUUM_OPERATOR_AUTHORITY_BRANCH_NOT_OWNED");
    assert(draft.status === "active", "That draft has been abandoned.", "CONTINUUM_OPERATOR_DRAFT_STATE_INVALID");
    const state = kernel.loadProject(projectId);
    assert(state.branches[branchId], "Draft branch not found.", "CONTINUUM_OPERATOR_BRANCH_NOT_FOUND");
    return { registry, draft, state };
  }

  _sceneFor(revision) {
    const raw = revision?.parameters?.creator_scene_json;
    if (!raw) return [];
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) { return []; }
  }

  _headRevision(state, branchId) {
    const branch = state.branches[branchId];
    const ids = branch?.revision_ids || [];
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      const revision = state.revisions[ids[i]];
      if (revision) return revision;
    }
    return branch?.head_revision_id ? state.revisions[branch.head_revision_id]
      : branch?.base_revision_id ? state.revisions[branch.base_revision_id] : null;
  }

  async handle(kernel, body) {
    const operation = String(body?.operation || "");
    if (!ALLOWED_OPERATIONS.includes(operation)) {
      throw operatorError(`Operation "${operation}" is not available to Sentra. Allowed: ${ALLOWED_OPERATIONS.join(", ")}.`, "CONTINUUM_OPERATOR_OPERATION_NOT_AVAILABLE");
    }
    const projectId = body.project_id ? String(body.project_id) : null;
    const audit = { operation, project_id: projectId, branch_id: body.branch_id || null };
    try {
      const result = await this._dispatch(kernel, operation, projectId, body);
      this._audit({ ...audit, ok: true, result_ref: result?.artifact_hash || result?.branch_id || null });
      return { ok: true, scope: OPERATOR_SCOPE, operation, ...result };
    } catch (error) {
      this._audit({ ...audit, ok: false, code: error.code || "ERROR", message: String(error.message).slice(0, 300) });
      throw error;
    }
  }

  async _dispatch(kernel, operation, projectId, body) {
    if (operation === "capabilities") {
      return {
        units: "mm",
        axes: "Y is up. Plates lie flat with size [width, thickness, depth].",
        primitives: PRIMITIVES,
        ops: ["add", "cut", "hole", "move", "resize", "rotate", "remove", "pattern", "mirror", "printer", "check"],
        limits: { max_ops: MAX_OPS, max_objects: MAX_OBJECTS, max_pattern: MAX_PATTERN, geometry_timeout_s: Math.round(GEOMETRY_TIMEOUT_MS / 1000) },
        printers: Object.values(this.machineProfiles).map(p => ({ id: p.id, name: p.name, build_volume_mm: p.build_volume_mm, verification: p.verification })),
        default_printer: this.defaultPrinter,
        approval: "Only the owner can approve, save as final, or export. Sentra's drafts wait for the owner in Continuum."
      };
    }
    if (operation === "list_projects") {
      return { projects: kernel.listProjects().map(p => ({ id: p.id, name: p.name })) };
    }
    if (operation === "list_drafts") {
      const drafts = Object.values(this._registry().drafts).filter(d => !projectId || d.project_id === projectId);
      return { drafts };
    }

    assert(projectId, "project_id is required.", "CONTINUUM_OPERATOR_PROJECT_REQUIRED");
    assert(kernel.store.projectExists(projectId), "Project not found.", "CONTINUUM_OPERATOR_PROJECT_NOT_FOUND");

    if (operation === "read_project") {
      const state = kernel.loadProject(projectId);
      const branchId = String(body.branch_id || state.selected_branch_id || "");
      const branch = state.branches[branchId];
      assert(branch, "Branch not found.", "CONTINUUM_OPERATOR_BRANCH_NOT_FOUND");
      const head = this._headRevision(state, branchId);
      return {
        project: { id: state.project.id, name: state.project.name },
        selected_branch_id: state.selected_branch_id,
        branches: Object.values(state.branches).map(b => ({ id: b.id, name: b.name, approved: Boolean(b.approved), status: b.status })),
        branch: { id: branch.id, name: branch.name, approved: Boolean(branch.approved) },
        head_revision_id: head?.id || null,
        scene: this._sceneFor(head)
      };
    }

    if (operation === "create_draft") {
      const state = kernel.loadProject(projectId);
      const fromBranchId = String(body.from_branch_id || state.selected_branch_id || "");
      assert(state.branches[fromBranchId], "Source branch not found.", "CONTINUUM_OPERATOR_BRANCH_NOT_FOUND");
      const head = this._headRevision(state, fromBranchId);
      assert(head, "The source branch has no revision to start from.", "CONTINUUM_OPERATOR_BASE_REVISION_REQUIRED");
      const title = String(body.title || "Sentra draft").slice(0, 80);
      const branch = kernel.createBranch(projectId, {
        name: `Sentra draft · ${title}`,
        interpretation: String(body.request || "").slice(0, 2000),
        assumptions: Array.isArray(body.assumptions) ? body.assumptions.map(String).slice(0, 20) : [],
        parent_branch_id: fromBranchId,
        base_revision_id: head.id
      }, OPERATOR_ACTOR);
      const registry = this._registry();
      registry.drafts[branch.id] = {
        branch_id: branch.id,
        project_id: projectId,
        title,
        request: String(body.request || "").slice(0, 2000),
        from_branch_id: fromBranchId,
        status: "active",
        proposals: [],
        created_at: nowIso()
      };
      this._saveRegistry(registry);
      return { branch_id: branch.id, base_revision_id: head.id, scene: this._sceneFor(head) };
    }

    const branchId = String(body.branch_id || "");
    const { registry, draft, state } = this._ownedDraft(kernel, projectId, branchId);

    if (operation === "apply_plan") {
      assert(!this.busy, "Continuum is already building one of Sentra's drafts.", "CONTINUUM_OPERATOR_BUSY");
      this.busy = true;
      try {
        const head = this._headRevision(state, branchId);
        assert(head, "Draft has no base revision.", "CONTINUUM_OPERATOR_BASE_REVISION_REQUIRED");
        const replace = body.replace === true;
        const { scene, printer, log } = applyPlan(replace ? [] : this._sceneFor(head), body.plan);
        const profileId = printer || this.defaultPrinter;
        const profile = this.machineProfiles[profileId];
        assert(profile, `Unknown printer profile "${profileId}".`, "CONTINUUM_OPERATOR_PLAN_INVALID");

        // Geometry first: a plan that can't be built never becomes a proposal.
        const facts = await geometryFacts(scene);
        const fit = printerFit(facts, profile);

        const proposal = kernel.createProposal(projectId, {
          branch_id: branchId,
          changes: [{ parameter: "creator_scene_json", value: JSON.stringify(scene) }],
          summary: `Sentra: ${String(body.plan.plan || draft.title).slice(0, 120)}`,
          interpreted_intent: draft.request,
          assumptions: Array.isArray(body.assumptions) ? body.assumptions.map(String).slice(0, 20) : []
        }, OPERATOR_ACTOR);
        const preview = kernel.previewProposal(projectId, proposal.id, OPERATOR_ACTOR);

        const fresh = this._registry();
        fresh.drafts[branchId].proposals.push({ proposal_id: proposal.id, artifact_hash: preview.artifact.hash, at: nowIso() });
        this._saveRegistry(fresh);

        return {
          branch_id: branchId,
          proposal_id: proposal.id,
          revision_id: preview.revision.id,
          artifact_hash: preview.artifact.hash,
          objects: scene.length,
          log,
          facts,
          printer_fit: fit,
          awaiting: "owner review in Continuum"
        };
      } finally {
        this.busy = false;
      }
    }

    if (operation === "validate") {
      const proposalId = String(body.proposal_id || "");
      assert(draft.proposals.some(p => p.proposal_id === proposalId), "That proposal is not one of this draft's.", "CONTINUUM_OPERATOR_AUTHORITY_PROPOSAL_NOT_OWNED");
      const validation = kernel.validateProposal(projectId, proposalId, OPERATOR_ACTOR);
      return { proposal_id: proposalId, validation };
    }

    if (operation === "abandon_draft") {
      const reason = String(body.reason || "Sentra abandoned this draft.").slice(0, 500);
      for (const entry of draft.proposals) {
        const proposal = state.proposals[entry.proposal_id];
        if (proposal && ["proposed", "previewed", "validated"].includes(proposal.status)) {
          try { kernel.rejectProposal(projectId, entry.proposal_id, OPERATOR_ACTOR, reason); } catch (_) {}
        }
      }
      registry.drafts[branchId].status = "abandoned";
      registry.drafts[branchId].abandoned_at = nowIso();
      this._saveRegistry(registry);
      return { branch_id: branchId, status: "abandoned" };
    }

    throw operatorError("Unhandled operator operation.", "CONTINUUM_OPERATOR_OPERATION_NOT_AVAILABLE");
  }
}

module.exports = {
  SentraOperatorLink,
  applyPlan,
  printerFit,
  sign,
  signingString,
  OPERATOR_SCOPE,
  OPERATOR_PATH,
  OPERATOR_ACTOR,
  MAX_BODY_BYTES,
  ALLOWED_OPERATIONS
};
