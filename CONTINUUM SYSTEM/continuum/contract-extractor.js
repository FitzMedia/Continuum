"use strict";

const { CONTRACT_TYPES } = require("./constants");
const { createId, nowIso, unique } = require("./utils");

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim().replace(/[.]+$/, "");
}

function statement(expressionId, type, text, options = {}) {
  text = normalizeText(text);
  const timestamp = options.timestamp || nowIso();
  return {
    id: createId("intent", `${expressionId}|${type}|${text.toLowerCase()}`),
    type,
    text,
    author: options.author || "sentra",
    source: {
      kind: "expression",
      expression_id: expressionId,
      excerpt: normalizeText(options.excerpt || text)
    },
    created_at: timestamp,
    updated_at: timestamp,
    confidence: Number.isFinite(options.confidence) ? options.confidence : 0.78,
    status: options.status || "proposed",
    affected_entities: unique(options.affectedEntities || []),
    protected: Boolean(options.protected || type === "NEVER"),
    truth_layer: "intended",
    evidence_state: "inferred",
    revision_history: []
  };
}

function extractPurpose(text) {
  const match = text.match(/\b(?:i\s+need|i\s+want|create|design|build|make)\s+(?:me\s+)?(.+?)(?:[.;]|\b(?:that|which|but)\b|$)/i);
  if (match) return normalizeText(match[1]);
  return normalizeText(text).slice(0, 240);
}

function extractCreationContract(text, options = {}) {
  text = normalizeText(text);
  const expressionId = options.expressionId || createId("expr", text);
  const items = [];
  const add = (type, value, extra = {}) => {
    if (!CONTRACT_TYPES.includes(type)) return;
    value = normalizeText(value);
    if (!value) return;
    const key = `${type}|${value.toLowerCase()}`;
    if (items.some(item => `${item.type}|${item.text.toLowerCase()}` === key)) return;
    items.push(statement(expressionId, type, value, { ...extra, excerpt: extra.excerpt || text }));
  };

  add("PURPOSE", `Create ${extractPurpose(text)}`, { confidence: 0.9, protected: true });

  if (/\b(?:one[ -]?inch|1[ -]?inch|25\.4\s*mm)\b.*\brail\b/i.test(text)) {
    add("MUST", "Fit a 25.4 mm boat rail within the declared fit tolerance.", { confidence: 0.94, protected: true });
    add("ASSUME", "The described one-inch rail is nominally 25.4 mm until a physical measurement is attached.", { confidence: 0.9 });
    add("VERIFY", "Verify the physical rail diameter before fabrication.", { confidence: 0.9 });
  }
  if (/\blow[- ]?profile\b|\bkeep\s+it\s+low\b|\bbelow\s+the\s+gunnel\b|\bnot\s+look\s+clumsy\b/i.test(text)) {
    add("PREFER", "Keep the mount visually low-profile and deliberate.", { confidence: 0.88 });
  }
  if (/\bbelow\s+the\s+gunnel\b/i.test(text)) {
    add("MUST", "Remain below the defined gunnel height envelope.", { confidence: 0.94, protected: true });
  }
  if (/\b(?:cannot|can't|must\s+not|do\s+not|don't)\b[^.]{0,80}\b(?:block|interfere|hit)\b[^.]{0,80}\b(?:lid|locker|path)\b/i.test(text) || /\bleave\s+(?:the\s+)?(?:lid|locker)\s+clear\b/i.test(text)) {
    add("NEVER", "Do not enter or obstruct the locker-lid clearance zone.", { confidence: 0.96, protected: true });
    add("VERIFY", "Verify lid-path clearance against the selected design branch.", { confidence: 0.9 });
  }
  if (/\brough\s+water\b|\bsurvive\b|\bstrong\s+enough\b|\bwithstand\b/i.test(text)) {
    add("MUST", "Withstand the defined rough-water lateral test load.", { confidence: 0.86, protected: true });
    add("ASSUME", "Until measured field data exists, rough-water loading is represented by an 89 N lateral demonstration load.", { confidence: 0.72 });
    add("VERIFY", "Validate the preliminary modeled load capacity and record a physical test result before any safety claim.", { confidence: 0.92 });
  }
  if (/\bPETG\b/i.test(text)) {
    add("MUST", "Use PETG for the first target build unless an approved branch changes the material.", { confidence: 0.94 });
    add("ASSUME", "The available PETG matches the active material profile until its batch properties are observed.", { confidence: 0.76 });
  }
  if (/\bprinter\s*(?:one|1)\b/i.test(text)) {
    add("MUST", "Target the declared Printer One capability profile for packaging and validation.", { confidence: 0.94 });
  }
  if (/\b(?:tonight|before\s+morning|by\s+morning)\b/i.test(text)) {
    add("MUST", "Keep the estimated first-build duration within the declared overnight time window.", { confidence: 0.84 });
  }
  if (/\bcost\s+as\s+little\s+as\s+possible\b|\bminimi[sz]e\s+cost\b|\bcheap(?:er|est)?\b/i.test(text)) {
    add("PREFER", "Minimize estimated material cost without violating protected strength and clearance intent.", { confidence: 0.9 });
  }
  if (/\b(?:without\s+becoming\s+flimsy|not\s+flimsy|must\s+not\s+be\s+flimsy)\b/i.test(text)) {
    add("NEVER", "Do not reduce material or geometry in a way that violates the declared load requirement.", { confidence: 0.9, protected: true });
  }

  const genericNever = [...text.matchAll(/\b(?:must\s+not|do\s+not|don't|never|cannot|can't)\s+([^.;]+)/gi)];
  for (const match of genericNever) add("NEVER", `Do not ${normalizeText(match[1])}.`, { confidence: 0.7, protected: true, excerpt: match[0] });

  const genericMust = [...text.matchAll(/\b(?:must|needs?\s+to|has\s+to|required\s+to)\s+([^.;]+)/gi)];
  for (const match of genericMust) add("MUST", normalizeText(match[1]).replace(/^to\s+/i, ""), { confidence: 0.68, excerpt: match[0] });

  if (!items.some(item => item.type === "MUST")) add("MUST", "Preserve the stated purpose through every generated branch.", { confidence: 0.7, protected: true });
  if (!items.some(item => item.type === "PREFER")) add("PREFER", "Prefer the simplest manufacturable interpretation that preserves the purpose.", { confidence: 0.6 });
  if (!items.some(item => item.type === "ASSUME")) add("ASSUME", "Unmeasured dimensions remain explicitly unknown until evidence is attached.", { confidence: 0.95 });
  if (!items.some(item => item.type === "NEVER")) add("NEVER", "Do not silently replace protected creator intent with a generated assumption.", { confidence: 0.98, protected: true });

  return { expression_id: expressionId, statements: items };
}

module.exports = { extractCreationContract, statement };
