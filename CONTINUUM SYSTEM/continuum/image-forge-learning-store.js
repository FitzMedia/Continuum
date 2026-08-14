"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const FORMAT = "sentra.continuum.image-forge-learning.v1";
const VIEW_KEYS = new Set(["front", "back", "side", "top"]);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number(value) || 0));
}

function cleanText(value) {
  return String(value == null ? "" : value).trim();
}

function cleanPoint(value) {
  if (!Array.isArray(value) || value.length < 2 || !Number.isFinite(Number(value[0])) || !Number.isFinite(Number(value[1]))) return null;
  return [clamp(value[0], 0, 1), clamp(value[1], 0, 1)];
}

function cleanLandmarks(value) {
  const out = {};
  if (!value || typeof value !== "object") return out;
  for (const [rawKey, rawPoint] of Object.entries(value)) {
    const key = cleanText(rawKey, 80).toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
    const point = cleanPoint(rawPoint);
    if (key && point) out[key] = point;
  }
  return out;
}

function cleanEvidencePoints(value, view) {
  const roles = new Set(["center","x_min","x_max","y_min","y_max"]),out=[];
  for (const [index,raw] of (Array.isArray(value)?value:[]).entries()) {
    const point=cleanPoint(raw?.point),role=cleanText(raw?.role,20).toLowerCase(),componentId=cleanText(raw?.component_id||raw?.componentId,80).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
    if(!point||!roles.has(role)||!componentId)continue;
    out.push({
      id:cleanText(raw?.id||`owner-point-${index+1}`,100).toLowerCase().replace(/[^a-z0-9_-]+/g,"-"),
      view,
      component_id:componentId,
      label:cleanText(raw?.label||componentId.replace(/-/g," "),100),
      role,
      point,
      owner_confirmed:true,
      truth_state:"user-confirmed-correction-evidence"
    });
  }
  return out;
}

function cleanTransform(value) {
  const source = value && typeof value === "object" ? value : {};
  const finite=(value,fallback)=>Number.isFinite(Number(value))?Number(value):fallback;
  const positive=(value,fallback)=>Number.isFinite(Number(value))&&Number(value)>0?Number(value):fallback;
  return {
    translateX: finite(source.translateX, 0),
    translateY: finite(source.translateY, 0),
    scaleX: positive(source.scaleX, 1),
    scaleY: positive(source.scaleY, 1),
    rotateDeg: ((finite(source.rotateDeg, 0) % 360) + 360) % 360,
    flipX: source.flipX === true,
    lockAspect: source.lockAspect !== false
  };
}

function cleanContext(value, view) {
  const context = cleanText(value, 180).toLowerCase().replace(/[^a-z0-9:._-]+/g, "-").replace(/^-+|-+$/g, "");
  return context || `${view}:full:whole:unknown:a0`;
}

function freshDocument() {
  return {
    format: FORMAT,
    model_version: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    records: [],
    priors: {}
  };
}

function publicRecord(record) {
  return {
    id: record.id,
    model_version: record.model_version,
    project_id: record.project_id,
    created_at: record.created_at,
    truth_state: record.truth_state,
    correction_count: record.corrections.length,
    registration_before: record.registration_before,
    registration_after: record.registration_after,
    outcome: record.outcome ? { ...record.outcome } : null,
    reuse_allowed: record.reuse_allowed !== false,
    active: record.active !== false,
    model_weight_training: false
  };
}

class ImageForgeLearningStore {
  constructor(dataDir) {
    this.root = path.join(path.resolve(dataDir), "learning");
    this.file = path.join(this.root, "image-forge-learning-v1.json");
    this.document = this.load();
  }

  load() {
    if (!fs.existsSync(this.file)) return freshDocument();
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (parsed?.format !== FORMAT || !Array.isArray(parsed.records)) throw new Error("format mismatch");
      parsed.model_version = Math.max(0, Number(parsed.model_version) || 0);
      parsed.priors = parsed.priors && typeof parsed.priors === "object" ? parsed.priors : {};
      return parsed;
    } catch (error) {
      const wrapped = new Error(`Image Forge learning store is unreadable: ${error.message}`);
      wrapped.code = "CONTINUUM_IMAGE_FORGE_LEARNING_INVALID";
      throw wrapped;
    }
  }

  save() {
    fs.mkdirSync(this.root, { recursive: true });
    this.document.updated_at = new Date().toISOString();
    const temporary = `${this.file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(this.document, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }

  cleanCorrection(value) {
    const view = cleanText(value?.view, 12).toLowerCase();
    if (!VIEW_KEYS.has(view)) return null;
    const signature = cleanText(value?.source_signature, 500).toLowerCase();
    if (!signature || signature.startsWith("data:")) return null;
    return {
      view,
      source_signature: signature,
      context_key: cleanContext(value?.context_key, view),
      source_pixels: [Math.max(0,Math.round(Number(value?.source_pixels?.[0])||0)),Math.max(0,Math.round(Number(value?.source_pixels?.[1])||0))],
      reference_transform: cleanTransform(value?.reference_transform),
      manual_landmarks: cleanLandmarks(value?.manual_landmarks),
      manual_evidence_points: cleanEvidencePoints(value?.manual_evidence_points, view),
      auto_landmarks: cleanLandmarks(value?.auto_landmarks),
      notes: cleanText(value?.notes, 500)
    };
  }

  record(projectId, payload = {}) {
    const corrections = (Array.isArray(payload.corrections) ? payload.corrections : []).map(value => this.cleanCorrection(value)).filter(Boolean);
    if (!corrections.length) {
      const error = new Error("At least one valid Image Forge correction is required.");
      error.code = "CONTINUUM_IMAGE_FORGE_LEARNING_REQUIRED";
      throw error;
    }
    const createdAt = new Date().toISOString();
    const canonical = JSON.stringify({ projectId, corrections, createdAt });
    const nextVersion = Math.max(this.document.model_version,...this.document.records.map(item=>Number(item.model_version)||0)) + 1;
    const record = {
      id: crypto.createHash("sha256").update(canonical).digest("hex"),
      model_version: nextVersion,
      project_id: cleanText(projectId, 180),
      created_at: createdAt,
      active: true,
      reuse_allowed: true,
      truth_state: "user-confirmed-correction-evidence",
      corrections,
      registration_before: clamp(payload.registration_before, 0, 100),
      registration_after: null,
      outcome: null,
      remote_sentra_model_weights_changed: false,
      local_continuum_learning_applied: true
    };
    this.document.model_version = record.model_version;
    this.document.records.push(record);
    this.rebuildPriors();
    this.save();
    return publicRecord(record);
  }

  recordOutcome(projectId, recordId, payload = {}) {
    const record = this.document.records.find(item => item.id === String(recordId || ""));
    if (!record || record.project_id !== cleanText(projectId, 180)) {
      const error = new Error("Image Forge learning record not found.");
      error.code = "CONTINUUM_IMAGE_FORGE_LEARNING_NOT_FOUND";
      throw error;
    }
    if (payload.registration_after != null) record.registration_after = clamp(payload.registration_after, 0, 100);
    const verdict = cleanText(payload.owner_verdict, 24).toLowerCase();
    const acceptedVerdict = ["good", "needs-work", "unreviewed"].includes(verdict) ? verdict : (record.outcome?.owner_verdict || "unreviewed");
    record.outcome = {
      analysis_ready: payload.analysis_ready == null ? Boolean(record.outcome?.analysis_ready) : payload.analysis_ready === true,
      component_count: payload.component_count == null ? Math.max(0, Number(record.outcome?.component_count)||0) : Math.max(0, Math.round(Number(payload.component_count) || 0)),
      failure_count: payload.failure_count == null ? Math.max(0, Number(record.outcome?.failure_count)||0) : Math.max(0, Math.round(Number(payload.failure_count) || 0)),
      owner_verdict: acceptedVerdict,
      recorded_at: new Date().toISOString()
    };
    if (acceptedVerdict === "needs-work") record.reuse_allowed = false;
    if (acceptedVerdict === "good") record.reuse_allowed = true;
    this.rebuildPriors();
    this.save();
    return publicRecord(record);
  }

  rebuildPriors() {
    const aggregates = new Map();
    const distinctEvidence = new Set();
    for (const record of [...this.document.records].reverse()) {
      if (record.active === false || record.reuse_allowed === false) continue;
      const outcome = record.outcome;
      const improved = outcome && (outcome.owner_verdict === "good" || (outcome.owner_verdict !== "needs-work" && (Number(record.registration_after) > Number(record.registration_before) || outcome.analysis_ready === true)));
      if (!improved) continue;
      for (const correction of record.corrections || []) {
        for (const [landmark, manual] of Object.entries(correction.manual_landmarks || {})) {
          const automatic = correction.auto_landmarks?.[landmark];
          if (!automatic) continue;
          const evidenceKey = `${correction.source_signature}|${correction.view}|${landmark}`;
          if (distinctEvidence.has(evidenceKey)) continue;
          distinctEvidence.add(evidenceKey);
          const contextKey = cleanContext(correction.context_key, correction.view);
          const key = `${contextKey}:${landmark}`;
          if (!aggregates.has(key)) aggregates.set(key, { context_key:contextKey, view:correction.view, landmark, count:0, mean:[0,0], m2:[0,0] });
          const aggregate = aggregates.get(key);
          const delta = [clamp(manual[0]-automatic[0],-1,1),clamp(manual[1]-automatic[1],-1,1)];
          aggregate.count += 1;
          for (let axis = 0; axis < 2; axis += 1) {
            const difference = delta[axis] - aggregate.mean[axis];
            aggregate.mean[axis] += difference / aggregate.count;
            aggregate.m2[axis] += difference * (delta[axis] - aggregate.mean[axis]);
          }
        }
      }
    }
    const priors = {};
    for (const [key, aggregate] of aggregates) {
      const variance = aggregate.m2.map(value => aggregate.count > 1 ? value / (aggregate.count - 1) : 1);
      const consistency = Math.exp(-40 * (variance[0] + variance[1]));
      const confidence = clamp((aggregate.count / (aggregate.count + 1)) * consistency, 0, 0.98);
      priors[key] = {
        view: aggregate.view,
        context_key: aggregate.context_key,
        landmark: aggregate.landmark,
        sample_count: aggregate.count,
        mean_delta: aggregate.mean.map(value => Number(value.toFixed(6))),
        variance: variance.map(value => Number(value.toFixed(8))),
        confidence: Number(confidence.toFixed(6)),
        apply_automatically: aggregate.count >= 2 && confidence >= 0.55,
        truth_state: "learned-correction-prior"
      };
    }
    this.document.priors = priors;
  }

  retrieve(projectId, signatures = []) {
    const wanted = new Set((Array.isArray(signatures) ? signatures : []).map(value => cleanText(value,500).toLowerCase()).filter(Boolean));
    const exact = {};
    for (let index = this.document.records.length - 1; index >= 0; index -= 1) {
      const record = this.document.records[index];
      if (record.active === false || record.reuse_allowed === false || record.project_id !== projectId) continue;
      for (const correction of record.corrections || []) {
        if (wanted.size && !wanted.has(correction.source_signature)) continue;
        if (!exact[correction.source_signature]) exact[correction.source_signature] = { ...correction, learned_at:record.created_at, record_id:record.id, model_version:record.model_version };
      }
    }
    const latestProjectRecord = [...this.document.records].reverse().find(item => item.active !== false && item.project_id === projectId);
    return {
      ok: true,
      format: FORMAT,
      model_version: this.document.model_version,
      permanent_storage: true,
      data_file: path.relative(path.dirname(path.dirname(this.file)), this.file).replace(/\\/g,"/"),
      project_id: projectId,
      exact,
      priors: this.document.priors,
      active_record_count: this.document.records.filter(item => item.active !== false).length,
      latest_project_record: latestProjectRecord ? publicRecord(latestProjectRecord) : null,
      remote_sentra_model_weights_changed: false,
      local_continuum_learning_available: true
    };
  }

  rollback(targetVersion) {
    const version = Math.max(0, Math.floor(Number(targetVersion) || 0));
    if (version > this.document.model_version) {
      const error = new Error("Cannot roll Image Forge learning forward to a version that does not exist.");
      error.code = "CONTINUUM_IMAGE_FORGE_LEARNING_VERSION_INVALID";
      throw error;
    }
    for (const record of this.document.records) record.active = record.model_version <= version;
    this.document.model_version = version;
    this.rebuildPriors();
    this.save();
    return { ok:true, model_version:version, active_record_count:this.document.records.filter(item=>item.active!==false).length };
  }

  summary() {
    return {
      format: FORMAT,
      model_version: this.document.model_version,
      active_records: this.document.records.filter(item => item.active !== false).length,
      learned_priors: Object.keys(this.document.priors || {}).length,
      permanent_storage: true,
      local_continuum_learning: true,
      remote_sentra_model_weight_training: false
    };
  }
}

module.exports = {
  FORMAT,
  ImageForgeLearningStore,
  cleanLandmarks,
  cleanEvidencePoints,
  cleanTransform,
  cleanContext
};
