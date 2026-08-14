"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function nowIso() {
  return new Date().toISOString();
}

function deepClone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function canonicalize(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return value.toString();
  if (Buffer.isBuffer(value)) return { $buffer: value.toString("base64") };
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(item => canonicalize(item));
  if (typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return String(value);
}

function stableStringify(value) {
  return JSON.stringify(canonicalize(value));
}

function sha256(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "utf8");
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function hmacSha256(secret, value) {
  return crypto.createHmac("sha256", secret).update(value).digest();
}

function createId(prefix, seed = "") {
  const safePrefix = String(prefix || "id").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "id";
  if (seed) return safePrefix + "_" + sha256(seed).slice(0, 16);
  const body = crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : crypto.randomBytes(16).toString("hex");
  return safePrefix + "_" + body;
}

function ensureDir(dir, mode = 0o700) {
  fs.mkdirSync(dir, { recursive: true, mode });
  try { fs.chmodSync(dir, mode); } catch (_) {}
  return dir;
}

const NON_FATAL_WINDOWS_SYNC_ERROR_CODES = new Set(["EPERM", "EACCES", "EINVAL", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EBUSY"]);

function sleepSync(milliseconds) {
  const ms = Math.max(0, Number(milliseconds) || 0);
  if (!ms) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function flushFileSync(fd, options = {}) {
  const platform = String(options.platform || process.platform);
  // Windows/Node 22 can reject fsync on valid local files, especially on a
  // secondary drive. Closing before rename is the safe Windows path here.
  if (platform === "win32") {
    return { flushed: false, fallback: true, code: "WINDOWS_FSYNC_SKIPPED" };
  }
  try {
    fs.fsyncSync(fd);
    return { flushed: true, fallback: false, code: null };
  } catch (error) {
    if (platform === "win32" && error && NON_FATAL_WINDOWS_SYNC_ERROR_CODES.has(error.code)) {
      return { flushed: false, fallback: true, code: error.code };
    }
    throw error;
  }
}

function replaceFileSync(temp, file) {
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(temp, file);
      return;
    } catch (error) {
      lastError = error;
      const retryable = process.platform === "win32" && error && ["EPERM", "EACCES", "EEXIST", "EBUSY"].includes(error.code);
      if (!retryable) throw error;
      try { if (fs.existsSync(file)) fs.rmSync(file, { force: true }); } catch (_) {}
      sleepSync(50 * (attempt + 1));
    }
  }
  throw lastError || new Error("Continuum could not replace its local data file.");
}

function atomicWrite(file, content, mode = 0o600) {
  ensureDir(path.dirname(file));
  const temp = file + ".tmp-" + process.pid + "-" + crypto.randomBytes(4).toString("hex");
  let fd;
  try {
    fd = fs.openSync(temp, "wx", mode);
    fs.writeFileSync(fd, content);
    flushFileSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    replaceFileSync(temp, file);
    try { fs.chmodSync(file, mode); } catch (_) {}
  } catch (error) {
    try { if (fd !== undefined) fs.closeSync(fd); } catch (_) {}
    try { fs.unlinkSync(temp); } catch (_) {}
    throw error;
  }
}

function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, "utf8");
  return text.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); }
    catch (error) {
      const wrapped = new Error(`Invalid JSONL at ${file}:${index + 1}: ${error.message}`);
      wrapped.code = "CONTINUUM_CORRUPT_EVENT_LOG";
      throw wrapped;
    }
  });
}

function sanitizeId(value, label = "identifier") {
  const id = String(value || "").trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(id)) {
    const error = new Error(`Invalid ${label}.`);
    error.code = "CONTINUUM_INVALID_IDENTIFIER";
    throw error;
  }
  return id;
}

function assert(condition, message, code = "CONTINUUM_ASSERTION_FAILED", details = undefined) {
  if (condition) return;
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) error.details = details;
  throw error;
}

function toBase64Url(value) {
  return Buffer.from(value).toString("base64url");
}

function fromBase64Url(value) {
  return Buffer.from(String(value), "base64url");
}

function timingSafeEqualText(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function normalizeNumber(value, fallback = null) {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function unique(values) {
  return [...new Set((values || []).filter(value => value !== undefined && value !== null && value !== ""))];
}

module.exports = {
  nowIso,
  deepClone,
  canonicalize,
  stableStringify,
  sha256,
  hmacSha256,
  createId,
  ensureDir,
  atomicWrite,
  flushFileSync,
  readJsonl,
  sanitizeId,
  assert,
  toBase64Url,
  fromBase64Url,
  timingSafeEqualText,
  escapeHtml,
  normalizeNumber,
  unique
};
