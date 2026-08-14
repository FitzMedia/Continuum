"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {
  ALLOWED_LOCAL_OPERATIONS,
  FORBIDDEN_OPERATION_PATTERNS
} = require("./constants");
const {
  ensureDir,
  atomicWrite,
  nowIso,
  createId,
  stableStringify,
  hmacSha256,
  toBase64Url,
  fromBase64Url,
  timingSafeEqualText,
  sha256,
  assert,
  normalizeNumber
} = require("./utils");

function localOperationAllowed(operation) {
  const value = String(operation || "");
  if (FORBIDDEN_OPERATION_PATTERNS.some(pattern => pattern.test(value))) return false;
  return ALLOWED_LOCAL_OPERATIONS.includes(value);
}

class AuthorityKernel {
  constructor(options = {}) {
    this.dataDir = path.resolve(options.dataDir || path.join(__dirname, "..", ".continuum-data"));
    const authorityDir = ensureDir(path.join(this.dataDir, "authority"));
    this.secretFile = path.join(authorityDir, "local-authority-hmac.key");
    const legacySecretFile = path.join(authorityDir, "phase0-hmac.key");
    if (options.secret) {
      this.secret = Buffer.isBuffer(options.secret) ? options.secret : Buffer.from(String(options.secret), "utf8");
    } else if (fs.existsSync(this.secretFile)) {
      this.secret = fs.readFileSync(this.secretFile);
    } else if (fs.existsSync(legacySecretFile)) {
      this.secret = fs.readFileSync(legacySecretFile);
      atomicWrite(this.secretFile, this.secret, 0o600);
    } else {
      this.secret = crypto.randomBytes(48);
      atomicWrite(this.secretFile, this.secret, 0o600);
    }
  }

  assertAllowed(operation) {
    assert(localOperationAllowed(operation), `Operation ${operation} is not available in the protected local Continuum runtime.`, "CONTINUUM_OPERATION_NOT_AVAILABLE", {
      allowed_operations: ALLOWED_LOCAL_OPERATIONS
    });
  }

  issue(input = {}) {
    this.assertAllowed(input.operation);
    assert(/^[a-f0-9]{64}$/.test(String(input.artifact_hash || "")), "Approval requires an exact artifact SHA-256 hash.", "CONTINUUM_APPROVAL_ARTIFACT_REQUIRED");
    assert(input.actor, "Approval actor is required.", "CONTINUUM_APPROVAL_ACTOR_REQUIRED");
    assert(input.target, "Approval target is required.", "CONTINUUM_APPROVAL_TARGET_REQUIRED");

    const issuedAt = new Date(input.issued_at || Date.now());
    const expiresAt = new Date(input.expires_at || issuedAt.getTime() + Math.max(30, normalizeNumber(input.expires_in_seconds, 600)) * 1000);
    const payload = {
      version: 1,
      approval_id: createId("approval"),
      nonce: crypto.randomBytes(16).toString("hex"),
      actor: String(input.actor),
      artifact_hash: String(input.artifact_hash),
      revision_id: input.revision_id || null,
      branch_id: input.branch_id || null,
      operation: String(input.operation),
      target: String(input.target),
      capability_profile_id: input.capability_profile_id || null,
      cost_ceiling: normalizeNumber(input.cost_ceiling, 0),
      issued_at: issuedAt.toISOString(),
      expires_at: expiresAt.toISOString(),
      max_uses: Math.max(1, Math.min(10, Math.trunc(normalizeNumber(input.max_uses, 1))))
    };
    const encoded = toBase64Url(stableStringify(payload));
    const signature = toBase64Url(hmacSha256(this.secret, encoded));
    const token = `ctm1.${encoded}.${signature}`;
    const approval = {
      id: payload.approval_id,
      ...payload,
      token_hash: sha256(token),
      uses_consumed: 0,
      status: "active"
    };
    return { token, approval };
  }

  decode(token) {
    const parts = String(token || "").split(".");
    assert(parts.length === 3 && parts[0] === "ctm1", "Approval token format is invalid.", "CONTINUUM_APPROVAL_TOKEN_INVALID");
    const expected = toBase64Url(hmacSha256(this.secret, parts[1]));
    assert(timingSafeEqualText(expected, parts[2]), "Approval token signature is invalid.", "CONTINUUM_APPROVAL_SIGNATURE_INVALID");
    let payload;
    try { payload = JSON.parse(fromBase64Url(parts[1]).toString("utf8")); }
    catch (_) { throw Object.assign(new Error("Approval token payload is invalid."), { code: "CONTINUUM_APPROVAL_PAYLOAD_INVALID" }); }
    return payload;
  }

  authorize(state, token, request = {}) {
    const payload = this.decode(token);
    this.assertAllowed(request.operation);
    const approval = state.approvals[payload.approval_id];
    assert(approval, "Approval record does not exist in the project event history.", "CONTINUUM_APPROVAL_NOT_FOUND");
    assert(approval.token_hash === sha256(token), "Approval token does not match the recorded approval.", "CONTINUUM_APPROVAL_RECORD_MISMATCH");
    assert(Date.now() < Date.parse(payload.expires_at), "Approval token has expired.", "CONTINUUM_APPROVAL_EXPIRED");
    assert((approval.uses_consumed || 0) < payload.max_uses, "Approval token has already been consumed.", "CONTINUUM_APPROVAL_CONSUMED");
    assert(String(request.actor) === payload.actor, "Approval actor does not match.", "CONTINUUM_APPROVAL_ACTOR_MISMATCH");
    assert(String(request.artifact_hash) === payload.artifact_hash, "Artifact changed after approval.", "CONTINUUM_APPROVAL_ARTIFACT_MISMATCH");
    assert(String(request.operation) === payload.operation, "Approval operation does not match.", "CONTINUUM_APPROVAL_OPERATION_MISMATCH");
    assert(String(request.target) === payload.target, "Approval target does not match.", "CONTINUUM_APPROVAL_TARGET_MISMATCH");
    if (payload.revision_id) assert(String(request.revision_id || "") === payload.revision_id, "Approval revision does not match.", "CONTINUUM_APPROVAL_REVISION_MISMATCH");
    if (payload.branch_id) assert(String(request.branch_id || "") === payload.branch_id, "Approval branch does not match.", "CONTINUUM_APPROVAL_BRANCH_MISMATCH");
    if (payload.capability_profile_id) {
      assert(String(request.capability_profile_id || "") === payload.capability_profile_id, "Approval capability profile does not match.", "CONTINUUM_APPROVAL_CAPABILITY_MISMATCH");
    }
    const cost = normalizeNumber(request.cost, 0);
    assert(cost <= payload.cost_ceiling, "Requested cost exceeds the approved ceiling.", "CONTINUUM_APPROVAL_COST_EXCEEDED");
    return { ok: true, payload, approval };
  }
}

module.exports = { AuthorityKernel, localOperationAllowed };
