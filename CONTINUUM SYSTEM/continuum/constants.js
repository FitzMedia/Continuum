"use strict";

const { PRODUCT_VERSION } = require("./release");

const CONTINUUM_VERSION = PRODUCT_VERSION;
const CIR_VERSION = "0.1.0";
const EVENT_SCHEMA_VERSION = "continuum.event.v1";

const CONTRACT_TYPES = Object.freeze([
  "PURPOSE", "MUST", "PREFER", "MAY", "NEVER", "ASSUME", "VERIFY", "OBSERVE", "DECIDE"
]);

const TRUTH_LAYERS = Object.freeze(["intended", "modeled", "observed"]);
const EVIDENCE_STATES = Object.freeze([
  "observed", "verified", "modeled", "inferred", "unknown", "contradicted"
]);

const LIFECYCLE_STAGES = Object.freeze([
  "understand", "propose", "preview", "validate", "approve", "execute", "observe", "learn"
]);

const SEMANTIC_ROLES = Object.freeze([
  "mounting_interface",
  "camera_alignment_axis",
  "rail_contact_surface",
  "load_bearing_feature",
  "clearance_zone"
]);

const RIPPLE_CATEGORIES = Object.freeze([
  "directly_changed", "automatically_adapted", "newly_invalid", "at_risk", "unaffected", "unknown"
]);

const ALLOWED_LOCAL_OPERATIONS = Object.freeze([
  "continuum.export.package",
  "continuum.preview.accept"
]);

const FORBIDDEN_OPERATION_PATTERNS = Object.freeze([
  /print/i,
  /purchase/i,
  /order/i,
  /upload(?:\.|_|-)?external/i,
  /machine/i,
  /cnc/i,
  /laser/i,
  /pcb/i,
  /firmware/i,
  /flash/i,
  /deploy/i,
  /restart/i,
  /shell/i,
  /exec(?:ute)?(?:\.|_|-)?command/i
]);

module.exports = {
  CONTINUUM_VERSION,
  CIR_VERSION,
  EVENT_SCHEMA_VERSION,
  CONTRACT_TYPES,
  TRUTH_LAYERS,
  EVIDENCE_STATES,
  LIFECYCLE_STAGES,
  SEMANTIC_ROLES,
  RIPPLE_CATEGORIES,
  ALLOWED_LOCAL_OPERATIONS,
  FORBIDDEN_OPERATION_PATTERNS
};
