"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const net = require("net");
const crypto = require("crypto");
const {
  ensureDir,
  atomicWrite,
  nowIso,
  sha256,
  stableStringify,
  assert,
  deepClone
} = require("./utils");
const {
  CORE_BRIDGE_PROTOCOL_VERSION,
  CORE_BRIDGE_SCOPE,
  CORE_BRIDGE_PATH,
  CORE_BRIDGE_HOST,
  CORE_BRIDGE_PORT,
  CORE_BRIDGE_MAX_REQUEST_BYTES,
  CORE_BRIDGE_MAX_RESPONSE_BYTES,
  CORE_BRIDGE_TIMEOUT_MS,
  signCoreRequest,
  createCoreCounselRequest,
  validateCoreCounselResponse
} = require("./core-bridge-protocol");

const CORE_BRIDGE_MODES = Object.freeze(["sealed", "live_readonly"]);
const CORE_BRIDGE_VERSION = "0.8.0-online-link-bridge";

function normalizeMode(value) {
  const mode = String(value || "sealed").trim().toLowerCase();
  return CORE_BRIDGE_MODES.includes(mode) ? mode : "sealed";
}

function safeAppendJsonl(file, record) {
  ensureDir(path.dirname(file));
  const line = stableStringify(record) + "\n";
  fs.appendFileSync(file, line, { encoding: "utf8", mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch (_) {}
}

function safeReadJsonl(file, maximum = 100) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).slice(-maximum).map(line => {
    try { return JSON.parse(line); } catch (_) { return null; }
  }).filter(Boolean);
}

class SentraCoreBridge {
  constructor(options = {}) {
    this.mode = normalizeMode(options.mode || process.env.SENTRA_CONTINUUM_CORE_BRIDGE_MODE || "sealed");
    this.secret = String(options.secret || process.env.SENTRA_CONTINUUM_BRIDGE_SECRET || "");
    this.pinnedIdentityFingerprint = String(options.pinnedIdentityFingerprint || process.env.SENTRA_CONTINUUM_PINNED_IDENTITY_FINGERPRINT || "").trim().toLowerCase();
    const requestedHost = String(options.host || process.env.SENTRA_CONTINUUM_CORE_BRIDGE_HOST || CORE_BRIDGE_HOST).trim().toLowerCase();
    assert(["127.0.0.1", "localhost", "::1"].includes(requestedHost) || options.testOnlyAllowAlternateHost === true, "Sentra Core bridge must terminate on a local protected endpoint. Use the secure online tunnel for remote Sentra.", "CONTINUUM_CORE_NONLOCAL_ENDPOINT_BLOCKED");
    this.host = requestedHost;
    const requestedPort = Number(options.port || process.env.SENTRA_CONTINUUM_CORE_BRIDGE_PORT || CORE_BRIDGE_PORT);
    assert(Number.isInteger(requestedPort) && requestedPort > 0 && requestedPort <= 65535, "Invalid Sentra Core bridge port.", "CONTINUUM_CORE_PORT_INVALID");
    this.port = requestedPort;
    this.path = CORE_BRIDGE_PATH;
    this.transportLabel = String(options.transportLabel || process.env.SENTRA_CONTINUUM_CORE_TRANSPORT_LABEL || "local-protected-endpoint");
    this.remoteLabel = String(options.remoteLabel || process.env.SENTRA_CONTINUUM_CORE_REMOTE_LABEL || `${this.host}:${this.port}`);
    this.timeoutMs = Number(options.timeoutMs || CORE_BRIDGE_TIMEOUT_MS);
    assert(typeof options.transport !== "function" || options.testOnlyAllowTransport === true, "Custom Sentra Core transports are disabled outside controlled tests.", "CONTINUUM_CORE_TRANSPORT_OVERRIDE_BLOCKED");
    this.transport = typeof options.transport === "function" ? options.transport : null;
    this.dataDir = path.resolve(options.dataDir || path.join(__dirname, "..", ".continuum-data"));
    this.bridgeDir = ensureDir(path.join(this.dataDir, "core-bridge"));
    this.auditFile = path.join(this.bridgeDir, "audit.jsonl");
    this.quarantineFile = path.join(this.bridgeDir, "learning-quarantine.jsonl");
    this.pinFile = path.join(this.bridgeDir, "identity-pin.json");
    this.lastResult = null;
    this.lastPresence = {
      checked_at: null,
      endpoint_reachable: false,
      state: "unknown",
      host: this.host,
      port: this.port,
      transport: this.transportLabel,
      remote_target: this.remoteLabel,
      identity_confirmed: false,
      error_code: null
    };

    if (!this.pinnedIdentityFingerprint && fs.existsSync(this.pinFile)) {
      let persisted = null;
      try { persisted = JSON.parse(fs.readFileSync(this.pinFile, "utf8")); }
      catch (_) {
        const error = new Error("The persisted Sentra Core identity pin is unreadable. The bridge closed instead of ignoring it.");
        error.code = "CONTINUUM_CORE_IDENTITY_PIN_CORRUPT";
        throw error;
      }
      const persistedFingerprint = String(persisted && persisted.identity_fingerprint || "").trim().toLowerCase();
      assert(/^[a-f0-9]{64}$/.test(persistedFingerprint), "The persisted Sentra Core identity pin is invalid. The bridge closed instead of ignoring it.", "CONTINUUM_CORE_IDENTITY_PIN_CORRUPT");
      this.pinnedIdentityFingerprint = persistedFingerprint;
    }

    assert(Number.isInteger(this.port) && this.port > 0 && this.port <= 65535, "Invalid Sentra Core bridge port.", "CONTINUUM_CORE_PORT_INVALID");
    if (this.pinnedIdentityFingerprint) {
      assert(/^[a-f0-9]{64}$/.test(this.pinnedIdentityFingerprint), "Pinned Sentra Core identity fingerprint must be a SHA-256 hex value.", "CONTINUUM_CORE_IDENTITY_PIN_INVALID");
    }
  }

  status() {
    const configured = this.mode === "live_readonly" && this.secret.length >= 32;
    return {
      ok: true,
      service: "sentra-continuum-core-bridge",
      version: CORE_BRIDGE_VERSION,
      protocol_version: CORE_BRIDGE_PROTOCOL_VERSION,
      scope: CORE_BRIDGE_SCOPE,
      mode: this.mode,
      configured,
      connected: Boolean(this.lastResult && this.lastResult.ok),
      presence: deepClone(this.lastPresence),
      last_result_at: this.lastResult?.at || null,
      last_identity_fingerprint: this.lastResult?.identity_fingerprint || null,
      identity_pinned: Boolean(this.pinnedIdentityFingerprint),
      pinned_identity_fingerprint: this.pinnedIdentityFingerprint || null,
      endpoint: this.mode === "live_readonly" ? `${this.host}:${this.port}${this.path}` : null,
      transport: this.transportLabel,
      remote_target: this.remoteLabel,
      sentra_core_authoritative: true,
      continuum_has_separate_persona: false,
      advisory_only: true,
      reasoning_provider: "sentra_configured_provider",
      reasoning_context_release: "redacted_structured_project_context_only",
      raw_file_release_allowed: false,
      secret_release_allowed: false,
      learning_allowed: false,
      memory_write_allowed: false,
      identity_change_allowed: false,
      operator_execution_allowed: false,
      project_mutation_allowed: false,
      hardware_authority: false,
      external_action_authority: false,
      quarantine_only_learning_candidates: true
    };
  }

  probePresence(options = {}) {
    const timeoutMs = Math.max(250, Math.min(5000, Number(options.timeoutMs || 900)));
    if (this.transport) {
      this.lastPresence = {
        checked_at: nowIso(), endpoint_reachable: true, state: "test-transport",
        host: this.host, port: this.port, transport: this.transportLabel, remote_target: this.remoteLabel,
        identity_confirmed: Boolean(this.lastResult && this.lastResult.ok), error_code: null
      };
      return Promise.resolve({ ok: true, ...deepClone(this.lastPresence), bridge: this.status() });
    }
    return new Promise(resolve => {
      let settled = false;
      const finish = (reachable, state, errorCode = null) => {
        if (settled) return;
        settled = true;
        try { socket.destroy(); } catch (_) {}
        this.lastPresence = {
          checked_at: nowIso(), endpoint_reachable: Boolean(reachable), state,
          host: this.host, port: this.port, transport: this.transportLabel, remote_target: this.remoteLabel,
          identity_confirmed: Boolean(this.lastResult && this.lastResult.ok),
          error_code: errorCode || null
        };
        resolve({ ok: true, ...deepClone(this.lastPresence), bridge: this.status() });
      };
      const socket = net.createConnection({ host: this.host, port: this.port });
      socket.setTimeout(timeoutMs);
      socket.once("connect", () => finish(true, "endpoint-reachable"));
      socket.once("timeout", () => finish(false, "timeout", "CONTINUUM_SENTRA_PRESENCE_TIMEOUT"));
      socket.once("error", error => finish(false, "offline", String(error && error.code || "CONTINUUM_SENTRA_PRESENCE_ERROR")));
    });
  }

  _audit(type, details = {}) {
    const record = {
      id: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex"),
      type,
      occurred_at: nowIso(),
      bridge_version: CORE_BRIDGE_VERSION,
      mode: this.mode,
      ...deepClone(details)
    };
    safeAppendJsonl(this.auditFile, record);
    return record;
  }

  audit(maximum = 100) {
    return safeReadJsonl(this.auditFile, maximum).map(record => ({
      id: record.id,
      type: record.type,
      occurred_at: record.occurred_at,
      project_id: record.project_id || null,
      request_id: record.request_id || null,
      context_hash: record.context_hash || null,
      identity_fingerprint: record.identity_fingerprint || null,
      accepted: Boolean(record.accepted),
      error_code: record.error_code || null
    }));
  }

  stageLearningCandidate(input = {}) {
    const text = String(input.text || input.lesson || "").trim();
    assert(text, "A learning candidate requires text.", "CONTINUUM_CORE_LEARNING_CANDIDATE_EMPTY");
    const candidate = {
      id: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex"),
      status: "quarantined",
      destination: "continuum_local_only",
      project_id: String(input.project_id || ""),
      category: String(input.category || "continuum-domain-guidance"),
      text: text.slice(0, 12000),
      rationale: String(input.rationale || "").slice(0, 4000),
      created_at: nowIso(),
      sentra_memory_write_applied: false,
      sentra_teach_write_applied: false,
      sentra_identity_change_applied: false,
      promotion_available: false
    };
    safeAppendJsonl(this.quarantineFile, candidate);
    this._audit("core_learning_candidate_quarantined", {
      project_id: candidate.project_id,
      candidate_id: candidate.id,
      accepted: true
    });
    return candidate;
  }

  learningCandidates(maximum = 100) {
    return safeReadJsonl(this.quarantineFile, maximum);
  }

  pinIdentity(fingerprint) {
    const value = String(fingerprint || "").trim().toLowerCase();
    assert(/^[a-f0-9]{64}$/.test(value), "Sentra Core identity pin must be a SHA-256 hex value.", "CONTINUUM_CORE_IDENTITY_PIN_INVALID");
    const record = {
      protocol_version: CORE_BRIDGE_PROTOCOL_VERSION,
      identity_fingerprint: value,
      pinned_at: nowIso(),
      purpose: "Fail closed if the counsel-only Sentra Core identity changes unexpectedly."
    };
    atomicWrite(this.pinFile, stableStringify(record) + "\n");
    this.pinnedIdentityFingerprint = value;
    this._audit("core_identity_pinned", { identity_fingerprint: value, accepted: true });
    return record;
  }

  async counsel(kernel, projectId, input = {}) {
    assert(kernel && typeof kernel.loadProject === "function", "Continuum kernel is required for Sentra Core counsel.", "CONTINUUM_CORE_KERNEL_REQUIRED");
    if (this.mode !== "live_readonly") {
      const error = new Error("Sentra Core bridge is sealed. Continuum remains functional, but no imitation persona will replace Sentra.");
      error.code = "CONTINUUM_CORE_BRIDGE_SEALED";
      error.details = { required_mode: "live_readonly", current_mode: this.mode };
      throw error;
    }
    assert(this.secret.length >= 32, "Sentra Core bridge is not configured with a strong shared secret.", "CONTINUUM_CORE_SECRET_INVALID");

    const state = kernel.loadProject(projectId);
    const request = createCoreCounselRequest(state, input);
    const body = stableStringify(request);
    assert(Buffer.byteLength(body, "utf8") <= CORE_BRIDGE_MAX_REQUEST_BYTES, "Sentra Core counsel request is too large.", "CONTINUUM_CORE_REQUEST_TOO_LARGE");

    try {
      const response = this.transport
        ? await this.transport({ request: deepClone(request), body, bridge: this })
        : await this._sendLive(request, body);
      const validated = validateCoreCounselResponse(response, request, this.secret, this.pinnedIdentityFingerprint);
      this.lastResult = {
        ok: true,
        at: nowIso(),
        identity_fingerprint: validated.identity_fingerprint
      };
      this._audit("core_counsel_accepted", {
        project_id: projectId,
        request_id: request.request_id,
        context_hash: request.context_hash,
        identity_fingerprint: validated.identity_fingerprint,
        accepted: true
      });
      return {
        ok: true,
        service: "sentra-continuum-core-bridge",
        bridge: this.status(),
        counsel: validated
      };
    } catch (error) {
      this.lastResult = { ok: false, at: nowIso(), error_code: error.code || "CONTINUUM_CORE_ERROR" };
      this._audit("core_counsel_rejected", {
        project_id: projectId,
        request_id: request.request_id,
        context_hash: request.context_hash,
        accepted: false,
        error_code: error.code || "CONTINUUM_CORE_ERROR"
      });
      throw error;
    }
  }

  _sendLive(request, body) {
    const timestamp = Date.now().toString();
    const nonce = crypto.randomBytes(24).toString("hex");
    const bodyHash = sha256(body);
    const signature = signCoreRequest(this.secret, {
      protocol: CORE_BRIDGE_PROTOCOL_VERSION,
      scope: CORE_BRIDGE_SCOPE,
      timestamp,
      nonce,
      bodyHash
    });

    return new Promise((resolve, reject) => {
      const upstream = http.request({
        hostname: this.host,
        port: this.port,
        path: this.path,
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": Buffer.byteLength(body),
          "Accept": "application/json",
          "X-Sentra-Continuum-Protocol": CORE_BRIDGE_PROTOCOL_VERSION,
          "X-Sentra-Continuum-Scope": CORE_BRIDGE_SCOPE,
          "X-Sentra-Continuum-Timestamp": timestamp,
          "X-Sentra-Continuum-Nonce": nonce,
          "X-Sentra-Continuum-Body-SHA256": bodyHash,
          "X-Sentra-Continuum-Signature": signature
        },
        timeout: this.timeoutMs
      }, response => {
        const chunks = [];
        let size = 0;
        response.on("data", chunk => {
          size += chunk.length;
          if (size > CORE_BRIDGE_MAX_RESPONSE_BYTES) {
            response.destroy(new Error("Sentra Core response exceeded the bridge limit."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch (_) {}
          if (response.statusCode < 200 || response.statusCode >= 300) {
            const error = new Error(parsed?.error || `Sentra Core bridge returned HTTP ${response.statusCode}.`);
            error.code = parsed?.code || "CONTINUUM_CORE_UPSTREAM_REJECTED";
            return reject(error);
          }
          if (!parsed) {
            const error = new Error("Sentra Core bridge returned invalid JSON.");
            error.code = "CONTINUUM_CORE_RESPONSE_INVALID";
            return reject(error);
          }
          resolve(parsed);
        });
      });
      upstream.on("timeout", () => {
        const error = new Error("Sentra Core counsel request timed out.");
        error.code = "CONTINUUM_CORE_TIMEOUT";
        upstream.destroy(error);
      });
      upstream.on("error", error => {
        if (!error.code || !String(error.code).startsWith("CONTINUUM_")) error.code = "CONTINUUM_CORE_UNAVAILABLE";
        reject(error);
      });
      upstream.end(body);
    });
  }
}

module.exports = {
  CORE_BRIDGE_VERSION,
  CORE_BRIDGE_MODES,
  SentraCoreBridge
};
