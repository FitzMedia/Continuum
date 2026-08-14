"use strict";

const fs = require("fs");
const path = require("path");
const {
  EVENT_SCHEMA_VERSION
} = require("./constants");
const {
  nowIso,
  stableStringify,
  sha256,
  createId,
  ensureDir,
  flushFileSync,
  readJsonl,
  sanitizeId,
  assert,
  deepClone
} = require("./utils");

class ContinuumEventStore {
  constructor(options = {}) {
    this.dataDir = path.resolve(options.dataDir || path.join(__dirname, "..", ".continuum-data"));
    this.eventsDir = ensureDir(path.join(this.dataDir, "events"));
    this.locksDir = ensureDir(path.join(this.dataDir, "locks"));
  }

  eventFile(projectId) {
    return path.join(this.eventsDir, sanitizeId(projectId, "project id") + ".jsonl");
  }

  lockFile(projectId) {
    return path.join(this.locksDir, sanitizeId(projectId, "project id") + ".lock");
  }

  projectExists(projectId) {
    return fs.existsSync(this.eventFile(projectId));
  }

  listProjectIds() {
    return fs.readdirSync(this.eventsDir, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith(".jsonl"))
      .map(entry => entry.name.slice(0, -6))
      .sort();
  }

  read(projectId) {
    return readJsonl(this.eventFile(projectId));
  }

  append(projectId, type, payload = {}, actor = "sentra") {
    projectId = sanitizeId(projectId, "project id");
    assert(type && typeof type === "string", "Event type is required.", "CONTINUUM_EVENT_TYPE_REQUIRED");
    const lockPath = this.lockFile(projectId);
    let lockFd;
    try {
      lockFd = fs.openSync(lockPath, "wx", 0o600);
    } catch (error) {
      if (error && error.code === "EEXIST") {
        const busy = new Error(`Project ${projectId} is busy. Retry the operation.`);
        busy.code = "CONTINUUM_PROJECT_BUSY";
        throw busy;
      }
      throw error;
    }

    try {
      const events = this.read(projectId);
      const previous = events.length ? events[events.length - 1] : null;
      const core = {
        schema_version: EVENT_SCHEMA_VERSION,
        event_id: createId("evt"),
        project_id: projectId,
        sequence: previous ? previous.sequence + 1 : 1,
        type,
        actor: String(actor || "sentra"),
        occurred_at: nowIso(),
        payload: deepClone(payload || {}),
        previous_hash: previous ? previous.event_hash : null
      };
      const event = { ...core, event_hash: sha256(stableStringify(core)) };
      const file = this.eventFile(projectId);
      const fd = fs.openSync(file, "a", 0o600);
      try {
        fs.writeSync(fd, JSON.stringify(event) + "\n", null, "utf8");
        flushFileSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      try { fs.chmodSync(file, 0o600); } catch (_) {}
      return event;
    } finally {
      try { if (lockFd !== undefined) fs.closeSync(lockFd); } catch (_) {}
      try { fs.unlinkSync(lockPath); } catch (_) {}
    }
  }

  appendMany(projectId, entries = []) {
    const events = [];
    for (const entry of entries) {
      events.push(this.append(projectId, entry.type, entry.payload, entry.actor));
    }
    return events;
  }

  verify(projectId) {
    const events = this.read(projectId);
    let previousHash = null;
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index];
      assert(event.sequence === index + 1, `Event sequence mismatch at ${index + 1}.`, "CONTINUUM_EVENT_SEQUENCE_INVALID");
      assert(event.previous_hash === previousHash, `Event chain mismatch at sequence ${event.sequence}.`, "CONTINUUM_EVENT_CHAIN_INVALID");
      const { event_hash, ...core } = event;
      const expected = sha256(stableStringify(core));
      assert(event_hash === expected, `Event hash mismatch at sequence ${event.sequence}.`, "CONTINUUM_EVENT_HASH_INVALID");
      previousHash = event_hash;
    }
    return {
      ok: true,
      project_id: projectId,
      event_count: events.length,
      head_hash: previousHash
    };
  }

  replay(projectId, reducer, initialStateFactory) {
    const events = this.read(projectId);
    let state = initialStateFactory(projectId);
    for (const event of events) state = reducer(state, event);
    return state;
  }

  export(projectId) {
    this.verify(projectId);
    return deepClone(this.read(projectId));
  }
}

module.exports = { ContinuumEventStore };
