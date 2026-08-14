"use strict";

const fs = require("fs");
const path = require("path");
const {
  ensureDir,
  atomicWrite,
  sha256,
  stableStringify,
  assert
} = require("./utils");

class ContentAddressedArtifactStore {
  constructor(options = {}) {
    this.dataDir = path.resolve(options.dataDir || path.join(__dirname, "..", ".continuum-data"));
    this.root = ensureDir(path.join(this.dataDir, "artifacts"));
  }

  artifactPath(hash) {
    assert(/^[a-f0-9]{64}$/.test(String(hash || "")), "Artifact hash must be a SHA-256 hex digest.", "CONTINUUM_ARTIFACT_HASH_INVALID");
    return path.join(this.root, hash.slice(0, 2), hash.slice(2, 4), hash);
  }

  put(content, options = {}) {
    let bytes;
    let contentType = options.contentType || "application/octet-stream";
    if (Buffer.isBuffer(content)) {
      bytes = content;
    } else if (typeof content === "string") {
      bytes = Buffer.from(content, "utf8");
      if (!options.contentType) contentType = "text/plain; charset=utf-8";
    } else {
      bytes = Buffer.from(stableStringify(content), "utf8");
      if (!options.contentType) contentType = "application/json; charset=utf-8";
    }
    const hash = sha256(bytes);
    const file = this.artifactPath(hash);
    if (!fs.existsSync(file)) atomicWrite(file, bytes, 0o600);
    return {
      hash,
      algorithm: "sha256",
      size_bytes: bytes.length,
      content_type: contentType,
      relative_path: path.relative(this.dataDir, file),
      created_at: options.createdAt || new Date().toISOString(),
      name: options.name || hash,
      kind: options.kind || "artifact",
      revision_id: options.revisionId || null,
      branch_id: options.branchId || null,
      semantic_bindings: options.semanticBindings || {},
      provenance: options.provenance || {}
    };
  }

  exists(hash) {
    return fs.existsSync(this.artifactPath(hash));
  }

  read(hash) {
    return fs.readFileSync(this.artifactPath(hash));
  }

  readJson(hash) {
    return JSON.parse(this.read(hash).toString("utf8"));
  }

  verify(hash) {
    const bytes = this.read(hash);
    const actual = sha256(bytes);
    return { ok: actual === hash, expected: hash, actual, size_bytes: bytes.length };
  }
}

module.exports = { ContentAddressedArtifactStore };
