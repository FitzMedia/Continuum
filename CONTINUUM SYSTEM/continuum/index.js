"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { URL } = require("url");
const { ContinuumKernel } = require("./kernel");
const { AdaptiveMountService, PROJECT_ID: CONTINUUM_ONE_PROJECT_ID } = require("./adaptive-mount-service");
const { SentraCoreBridge } = require("./sentra-core-bridge");
const { SentraOperatorLink, OPERATOR_PATH, MAX_BODY_BYTES: OPERATOR_MAX_BODY_BYTES } = require("./sentra-operator"); // CONTINUUM_SENTRA_OPERATOR_R1
const { MACHINE_PROFILES } = require("./adaptive-mount-engine");
const { ImageForgeLearningStore } = require("./image-forge-learning-store");
const {
  bootstrapProductionProject,
  ensureProductionProject,
  decorateProjects
} = require("./workspace");
const { continuumCanvasHtml } = require("./ui");
const { timingSafeEqualText, assert, deepClone } = require("./utils");

function sendJson(res, code, payload) {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'"
  });
  res.end(JSON.stringify(payload, null, 2));
}

function sendHtml(res, html) {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
  });
  res.end(html);
}

function sendJavaScript(res, file) {
  const bytes = fs.readFileSync(file);
  res.writeHead(200, {
    "Content-Type": "text/javascript; charset=utf-8",
    "Content-Length": bytes.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'"
  });
  res.end(bytes);
}

function readBytes(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > limit) {
        const error = new Error(`Continuum request exceeds the protected ${Math.round(limit / 1024 / 1024)} MiB local limit.`);
        error.code = "CONTINUUM_REQUEST_TOO_LARGE";
        reject(error);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readBody(req, limit = 8 * 1024 * 1024) {
  return (await readBytes(req, limit)).toString("utf8");
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  try { return JSON.parse(raw); }
  catch (_) {
    const error = new Error("Continuum request body must be valid JSON.");
    error.code = "CONTINUUM_JSON_INVALID";
    throw error;
  }
}

function sentraVisionAnswer(value, seen = new Set()) {
  if (value == null) return "";
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return "";
    // Some Sentra lanes return a JSON-encoded string inside answer/content.
    // Preserve ordinary model text, but unwrap a quoted JSON string when safe.
    if (text.startsWith('"') && text.endsWith('"')) {
      try {
        const decoded = JSON.parse(text);
        if (decoded !== text) return sentraVisionAnswer(decoded, seen);
      } catch (_) {}
    }
    return text;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    if (seen.has(value)) return "";
    seen.add(value);
    const textBlocks = value.map(item => sentraVisionAnswer(item, seen)).filter(Boolean);
    if (textBlocks.length === 1) return textBlocks[0];
    if (textBlocks.length > 1 && value.every(item => typeof item === "string" || item?.text != null || item?.content != null)) return textBlocks.join("\n");
    try { return JSON.stringify(value); } catch (_) { return ""; }
  }
  if (typeof value !== "object") return "";
  if (seen.has(value)) return "";
  seen.add(value);

  // A direct structured reconstruction is already a valid answer. Do not
  // stringify it as "[object Object]" or discard it because answer is absent.
  if (["components","parts","visible_components","armor_components","landmarks","joints","keypoints"].some(key => value[key] != null)) {
    try { return JSON.stringify(value); } catch (_) {}
  }
  for (const key of ["answer","output_text","text","content","analysis","result","response","message","choices","candidates","data","output"]) {
    if (value[key] == null) continue;
    const found = sentraVisionAnswer(value[key], seen);
    if (found) return found;
  }
  try { return JSON.stringify(value); } catch (_) { return ""; }
}

function requestSentraVision(coreBridge, input = {}) {
  const bridge = coreBridge.status();
  assert(bridge.mode === "live_readonly" && bridge.configured, "Sentra must be paired in live read-only mode before visual reconstruction.", "CONTINUUM_SENTRA_VISION_NOT_PAIRED");
  const dataUrl = String(input.image_data_url || input.image || "");
  assert(/^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i.test(dataUrl), "Visual reconstruction requires a PNG, JPG, or WebP reference image.", "CONTINUUM_SENTRA_VISION_IMAGE_INVALID");
  assert(Buffer.byteLength(dataUrl, "utf8") <= 5 * 1024 * 1024, "Reference thumbnail exceeds the protected Sentra vision limit.", "CONTINUUM_SENTRA_VISION_IMAGE_TOO_LARGE");
  const payload = {
    consent: true,
    image: dataUrl,
    prompt: String(input.prompt || "Analyze this owner-authorized Continuum reference image for reconstruction.")
  };
  const body = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: coreBridge.host,
      port: coreBridge.port,
      path: "/api/sentra/camera/analyze",
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "Accept": "application/json",
        "Connection": "close"
      },
      timeout: 60000
    }, response => {
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) {
          response.destroy(new Error("Sentra visual response exceeded the protected limit."));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let parsed = null;
        try { parsed = raw ? JSON.parse(raw) : {}; } catch (_) {
          const error = new Error("Sentra returned an unreadable visual-analysis response.");
          error.code = "CONTINUUM_SENTRA_VISION_BAD_RESPONSE";
          return reject(error);
        }
        if (response.statusCode < 200 || response.statusCode >= 300 || parsed?.ok === false) {
          const error = new Error(parsed?.error || `Sentra vision returned HTTP ${response.statusCode}.`);
          error.code = parsed?.code || "CONTINUUM_SENTRA_VISION_REJECTED";
          error.details = { status_code: response.statusCode };
          return reject(error);
        }
        const answer = sentraVisionAnswer(parsed);
        if (!answer) {
          const error = new Error("Sentra returned a successful visual response without usable answer content.");
          error.code = "CONTINUUM_SENTRA_VISION_EMPTY_ANSWER";
          return reject(error);
        }
        resolve({
          ok: true,
          service: "sentra-continuum-reference-vision",
          sentra_version: parsed.version || "",
          model: parsed.model || "",
          answer,
          answer_adapter: "continuum-structured-vision-v2",
          image_stored: false,
          source_bytes_released_to_sentra_for_this_request: true,
          persistent_raw_image_storage: false
        });
      });
    });
    req.on("timeout", () => req.destroy(new Error("Sentra visual reconstruction request timed out.")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function isLoopback(req) {
  const address = String(req.socket?.remoteAddress || "");
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function statusForError(error) {
  const code = String(error?.code || "");
  if (code.includes("NOT_FOUND")) return 404;
  if (code.includes("OPERATOR_AUTHORITY")) return 401;
  if (code.includes("APPROVAL") || code.includes("PROTECTED") || code.includes("AUTHORITY") || code.includes("OPERATION_NOT_AVAILABLE")) return 403;
  if (code.includes("REQUEST_TOO_LARGE")) return 413;
  if (code.includes("GEOMETRY_TIMEOUT")) return 422;
  if (code.includes("BUSY")) return 409;
  if (code.includes("INVALID") || code.includes("REQUIRED") || code.includes("EMPTY") || code.includes("STATE")) return 400;
  return 500;
}

function projectEnvelope(kernel, projectId) {
  const state = kernel.loadProject(projectId);
  return {
    ok: true,
    service: "sentra-continuum",
    owner_only: true,
    local_source_of_truth: true,
    state,
    derived: {
      unverified_claims: kernel.query(projectId, "unverified_claims"),
      requirements_without_evidence: kernel.query(projectId, "requirements_without_evidence"),
      hardware_commands_available: false,
      capability_profile: {
        id: "local-authoring-package-v1",
        name: "Continuum Local Authoring Package",
        compatibility_level: "local-production",
        operations: ["continuum.export.package"],
        controls: [],
        telemetry: [],
        verified: true
      }
    }
  };
}

function createContinuumSubsystem(options = {}) {
  const kernel = options.kernel || new ContinuumKernel({
    dataDir: options.dataDir || process.env.SENTRA_CONTINUUM_DATA_DIR || process.env.SENTRA_CONTINUUM_LAB_DATA_DIR || path.join(__dirname, "..", ".continuum-data"),
    ownerActor: options.ownerActor || process.env.SENTRA_CONTINUUM_OWNER_ACTOR || "elliott",
    authoritySecret: options.authoritySecret
  });
  const csrfToken = options.csrfToken || crypto.randomBytes(32).toString("hex");
  const configuredOwnerToken = String(options.ownerToken || process.env.SENTRA_CONTINUUM_OWNER_TOKEN || "");
  const coreBridge = options.coreBridge || new SentraCoreBridge({
    dataDir: kernel.dataDir,
    mode: options.coreBridgeMode || process.env.SENTRA_CONTINUUM_CORE_BRIDGE_MODE || "sealed",
    secret: options.coreBridgeSecret || process.env.SENTRA_CONTINUUM_BRIDGE_SECRET || "",
    pinnedIdentityFingerprint: options.coreBridgePinnedIdentityFingerprint || process.env.SENTRA_CONTINUUM_PINNED_IDENTITY_FINGERPRINT || "",
    host: options.coreBridgeHost || process.env.SENTRA_CONTINUUM_CORE_BRIDGE_HOST || "127.0.0.1",
    port: options.coreBridgePort || process.env.SENTRA_CONTINUUM_CORE_BRIDGE_PORT || 4190,
    transportLabel: options.coreBridgeTransportLabel || process.env.SENTRA_CONTINUUM_CORE_TRANSPORT_LABEL || "local-protected-endpoint",
    remoteLabel: options.coreBridgeRemoteLabel || process.env.SENTRA_CONTINUUM_CORE_REMOTE_LABEL || "Sentra protected endpoint"
  });
  const primaryProject = ensureProductionProject(kernel);
  const primaryProjectId = primaryProject.project.id;
  const continuumOne = options.continuumOne || new AdaptiveMountService(kernel);
  const imageForgeLearning = options.imageForgeLearning || new ImageForgeLearningStore(kernel.dataDir);
  const operatorLink = options.operatorLink || new SentraOperatorLink({
    dataDir: kernel.dataDir,
    mode: options.operatorMode || process.env.SENTRA_CONTINUUM_OPERATOR_MODE || "off",
    defaultPrinter: options.operatorPrinter || process.env.SENTRA_CONTINUUM_OPERATOR_PRINTER || "printer-one",
    machineProfiles: MACHINE_PROFILES
  });

  function ownerAllowed(req) {
    if (typeof options.ownerGuard === "function") return Boolean(options.ownerGuard(req));
    if (configuredOwnerToken) return timingSafeEqualText(req.headers["x-sentra-owner-token"] || "", configuredOwnerToken);
    return isLoopback(req);
  }

  function assertMutationAllowed(req, options = {}) {
    const supplied = String(req.headers["x-sentra-continuum-csrf"] || "");
    assert(timingSafeEqualText(supplied, csrfToken), "Continuum mutation token is missing or invalid.", "CONTINUUM_AUTHORITY_CSRF_INVALID");
    const origin = String(req.headers.origin || "");
    if (origin && req.headers.host) {
      const parsed = new URL(origin);
      assert(parsed.host === req.headers.host, "Cross-origin Continuum mutation blocked.", "CONTINUUM_AUTHORITY_ORIGIN_INVALID");
    }
    const contentType = String(req.headers["content-type"] || "");
    if (options.allowBinary) assert(contentType, "Continuum source uploads require a content type.", "CONTINUUM_CONTENT_TYPE_INVALID");
    else assert(contentType.includes("application/json"), "Continuum mutations require application/json.", "CONTINUUM_CONTENT_TYPE_INVALID");
  }

  async function handle(req, res, routePath) {
    routePath = routePath || String(req.url || "/").split("?")[0];
    const isContinuum = routePath === "/continuum" || routePath === "/continuum/" || routePath.startsWith("/api/sentra/continuum/") || routePath === "/api/sentra/continuum";
    if (!isContinuum) return false;

    try {
      // Sentra's operator door: its own signature, loopback only, never the owner's CSRF or token.
      if (routePath === OPERATOR_PATH) {
        assert(isLoopback(req), "The Sentra operator link only accepts local connections.", "CONTINUUM_OPERATOR_AUTHORITY_REMOTE");
        assert(req.method === "POST", "The Sentra operator link only accepts POST.", "CONTINUUM_OPERATOR_METHOD_INVALID");
        assert(String(req.headers["content-type"] || "").includes("application/json"), "Operator requests require application/json.", "CONTINUUM_CONTENT_TYPE_INVALID");
        const raw = await readBody(req, OPERATOR_MAX_BODY_BYTES);
        operatorLink.verify(req, OPERATOR_PATH, raw);
        let body;
        try { body = raw.trim() ? JSON.parse(raw) : {}; }
        catch (_) { const e = new Error("Operator request body must be valid JSON."); e.code = "CONTINUUM_JSON_INVALID"; throw e; }
        sendJson(res, 200, await operatorLink.handle(kernel, body));
        return true;
      }

      if (!ownerAllowed(req)) {
        sendJson(res, 403, { ok: false, error: "Continuum is restricted to the existing Sentra owner boundary." });
        return true;
      }

      const requestUrl = new URL(req.url || routePath, `http://${req.headers.host || "127.0.0.1"}`);
      const pathname = requestUrl.pathname;

      if (req.method === "GET" && (pathname === "/continuum" || pathname === "/continuum/")) {
        const requestedProjectId = String(requestUrl.searchParams.get("project") || "");
        const projectId = requestedProjectId && kernel.store.projectExists(requestedProjectId)
          ? requestedProjectId
          : primaryProjectId;
        sendHtml(res, continuumCanvasHtml({
          csrfToken,
          projectId,
          runtimeMode: "local-production"
        }));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/viewport3d.js") {
        sendJavaScript(res, path.join(__dirname, "viewport3d.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/universal-intake.js") {
        sendJavaScript(res, path.join(__dirname, "universal-intake.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/image-forge.js") {
        sendJavaScript(res, path.join(__dirname, "image-forge.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/intelligent-reconstruction.js") {
        sendJavaScript(res, path.join(__dirname, "intelligent-reconstruction.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/image-forge-structural-engine.js") {
        sendJavaScript(res, path.join(__dirname, "image-forge-structural-engine.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/surface-reconstruction.js") {
        sendJavaScript(res, path.join(__dirname, "surface-reconstruction.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/sketch-kernel.js") {
        sendJavaScript(res, path.join(__dirname, "sketch-kernel.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/csg-engine.js") {
        sendJavaScript(res, path.join(__dirname, "csg-engine.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/adaptive-mount-engine.js") {
        sendJavaScript(res, path.join(__dirname, "adaptive-mount-engine.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/continuum-one.js") {
        sendJavaScript(res, path.join(__dirname, "continuum-one.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/studio3d-tools.js") {
        sendJavaScript(res, path.join(__dirname, "studio3d-tools.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/geometry-core.js") {
        sendJavaScript(res, path.join(__dirname, "geometry-core.js"));
        return true;
      }
      if (req.method === "GET" && pathname === "/api/sentra/continuum/professional-capabilities") {
        const capabilityFile = path.join(__dirname, "professional-capabilities.json");
        sendJson(res, 200, JSON.parse(fs.readFileSync(capabilityFile, "utf8")));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/one/capabilities") {
        const capabilityFile = path.join(__dirname, "continuum-one-capabilities.json");
        sendJson(res, 200, JSON.parse(fs.readFileSync(capabilityFile, "utf8")));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/part-intelligence.js") {
        sendJavaScript(res, path.join(__dirname, "part-intelligence.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/sketch-studio.js") {
        sendJavaScript(res, path.join(__dirname, "sketch-studio.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/studio2d-tools.js") {
        sendJavaScript(res, path.join(__dirname, "studio2d-tools.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/professional-drawing-capabilities") {
        const capabilityFile = path.join(__dirname, "professional-drawing-capabilities.json");
        sendJson(res, 200, JSON.parse(fs.readFileSync(capabilityFile, "utf8")));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/drawing-studio.js") {
        sendJavaScript(res, path.join(__dirname, "drawing-studio.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/scan-studio.js") {
        sendJavaScript(res, path.join(__dirname, "scan-studio.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/blueprint-studio.js") {
        sendJavaScript(res, path.join(__dirname, "blueprint-studio.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/workspace-manager.js") {
        sendJavaScript(res, path.join(__dirname, "workspace-manager.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/studio-menu-system.js") {
        sendJavaScript(res, path.join(__dirname, "studio-menu-system.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/image-forge-capabilities") {
        const capabilityFile = path.join(__dirname, "image-forge-capabilities.json");
        sendJson(res, 200, JSON.parse(fs.readFileSync(capabilityFile, "utf8")));
        return;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/professional-studio-menus") {
        const menuFile = path.join(__dirname, "professional-studio-menus.json");
        sendJson(res, 200, JSON.parse(fs.readFileSync(menuFile, "utf8")));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/creator-app.js") {
        sendJavaScript(res, path.join(__dirname, "creator-app.js"));
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/assets/geometry-studio-extension.js") {
        sendJavaScript(res, path.join(__dirname, "geometry-studio-extension.js"));
        return true;
      }

      if (req.method === "GET" && ["/api/sentra/continuum", "/api/sentra/continuum/health"].includes(pathname)) {
        sendJson(res, 200, { ...kernel.health(), sentra_core_bridge: coreBridge.status(), image_forge_learning: imageForgeLearning.summary() });
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/operator/status") {
        sendJson(res, 200, { ok: true, ...operatorLink.status() });
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/core/status") {
        sendJson(res, 200, coreBridge.status());
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/core/presence") {
        sendJson(res, 200, await coreBridge.probePresence());
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/core/audit") {
        sendJson(res, 200, { ok: true, entries: coreBridge.audit(100) });
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/core/learning-quarantine") {
        sendJson(res, 200, {
          ok: true,
          promotion_available: false,
          sentra_memory_write_applied: false,
          candidates: coreBridge.learningCandidates(100)
        });
        return true;
      }

      if (req.method === "POST" && pathname === "/api/sentra/continuum/core/pin") {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 200, { ok: true, pin: coreBridge.pinIdentity(body.identity_fingerprint) });
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/projects") {
        sendJson(res, 200, {
          ok: true,
          active_project_id: primaryProjectId,
          projects: decorateProjects(kernel.listProjects())
        });
        return true;
      }

      if (req.method === "GET" && pathname === "/api/sentra/continuum/one") {
        sendJson(res, 200, {
          ok: true,
          service: "continuum-one-adaptive-mount",
          version: "3.7.0",
          project_id: CONTINUUM_ONE_PROJECT_ID,
          project_exists: kernel.store.projectExists(CONTINUUM_ONE_PROJECT_ID),
          hardware_commands_available: false,
          external_upload_available: false,
          purchasing_available: false
        });
        return true;
      }

      if (req.method === "POST" && pathname === "/api/sentra/continuum/one/bootstrap") {
        assertMutationAllowed(req);
        await readJson(req);
        sendJson(res, 201, continuumOne.bootstrap(kernel.ownerActor));
        return true;
      }

      let oneMatch = pathname.match(/^\/api\/sentra\/continuum\/one\/projects\/([a-zA-Z0-9._:-]+)\/status$/);
      if (req.method === "GET" && oneMatch) {
        sendJson(res, 200, continuumOne.status(oneMatch[1]));
        return true;
      }

      oneMatch = pathname.match(/^\/api\/sentra\/continuum\/one\/projects\/([a-zA-Z0-9._:-]+)\/branches\/select$/);
      if (req.method === "POST" && oneMatch) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 200, continuumOne.selectBranch(oneMatch[1], String(body.branch_id || ""), kernel.ownerActor));
        return true;
      }

      oneMatch = pathname.match(/^\/api\/sentra\/continuum\/one\/projects\/([a-zA-Z0-9._:-]+)\/prepare$/);
      if (req.method === "POST" && oneMatch) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 201, continuumOne.prepare(oneMatch[1], body, kernel.ownerActor));
        return true;
      }

      oneMatch = pathname.match(/^\/api\/sentra\/continuum\/one\/projects\/([a-zA-Z0-9._:-]+)\/proposals\/([a-zA-Z0-9._:-]+)\/prove$/);
      if (req.method === "POST" && oneMatch) {
        assertMutationAllowed(req);
        await readJson(req);
        sendJson(res, 200, continuumOne.prove(oneMatch[1], oneMatch[2]));
        return true;
      }

      oneMatch = pathname.match(/^\/api\/sentra\/continuum\/one\/projects\/([a-zA-Z0-9._:-]+)\/proposals\/([a-zA-Z0-9._:-]+)\/approve$/);
      if (req.method === "POST" && oneMatch) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 200, continuumOne.approve(oneMatch[1], oneMatch[2], body, kernel.ownerActor));
        return true;
      }

      oneMatch = pathname.match(/^\/api\/sentra\/continuum\/one\/projects\/([a-zA-Z0-9._:-]+)\/proposals\/([a-zA-Z0-9._:-]+)\/export$/);
      if (req.method === "POST" && oneMatch) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 200, continuumOne.exportApproved(oneMatch[1], oneMatch[2], body, kernel.ownerActor));
        return true;
      }

      oneMatch = pathname.match(/^\/api\/sentra\/continuum\/one\/projects\/([a-zA-Z0-9._:-]+)\/reality$/);
      if (req.method === "POST" && oneMatch) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 201, continuumOne.recordReality(oneMatch[1], body, kernel.ownerActor));
        return true;
      }

      oneMatch = pathname.match(/^\/api\/sentra\/continuum\/one\/projects\/([a-zA-Z0-9._:-]+)\/reconcile\/([a-zA-Z0-9._:-]+)$/);
      if (req.method === "POST" && oneMatch) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 201, continuumOne.reconcile(oneMatch[1], oneMatch[2], body));
        return true;
      }

      oneMatch = pathname.match(/^\/api\/sentra\/continuum\/one\/projects\/([a-zA-Z0-9._:-]+)\/artifacts\/([a-f0-9]{64})\/download$/);
      if (req.method === "GET" && oneMatch) {
        const download = continuumOne.download(oneMatch[1], oneMatch[2]);
        const safeName = String(download.name || "continuum-one-adaptive-mount.continuum-build.zip").replace(/["\r\n]/g, "_");
        res.writeHead(200, {
          "Content-Type": "application/vnd.sentra.continuum-build+zip",
          "Content-Length": download.bytes.length,
          "Content-Disposition": `attachment; filename="${safeName}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-Continuum-Artifact-SHA256": download.artifact.hash,
          "X-Continuum-Hardware-Command": "false"
        });
        res.end(download.bytes);
        return true;
      }

      if (req.method === "POST" && pathname === "/api/sentra/continuum/projects") {
        assertMutationAllowed(req);
        const body = await readJson(req);
        const state = bootstrapProductionProject(kernel, body, kernel.ownerActor);
        if (body.expression) {
          const expression = kernel.recordExpression(state.project.id, body.expression, kernel.ownerActor);
          kernel.interpretExpression(state.project.id, expression, "sentra");
        }
        sendJson(res, 201, projectEnvelope(kernel, state.project.id));
        return true;
      }

      let match = pathname.match(/^\/api\/sentra\/continuum\/artifacts\/([a-f0-9]{64})$/);
      if (req.method === "GET" && match) {
        const hash = match[1];
        assert(kernel.artifacts.exists(hash), "Continuum artifact not found.", "CONTINUUM_ARTIFACT_NOT_FOUND");
        const bytes = kernel.artifacts.read(hash);
        let contentType = "application/octet-stream";
        for (const project of kernel.listProjects()) {
          const artifact = kernel.loadProject(project.id).artifacts[hash];
          if (artifact) { contentType = artifact.content_type || contentType; break; }
        }
        res.writeHead(200, {
          "Content-Type": contentType,
          "Content-Length": bytes.length,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        });
        res.end(bytes);
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/sources$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        const inputs = Array.isArray(body.sources) ? body.sources : [];
        assert(inputs.length > 0, "At least one source material is required.", "CONTINUUM_SOURCE_REQUIRED");
        const sources = inputs.map(input => kernel.addSourceMaterial(match[1], input, kernel.ownerActor));
        sendJson(res, 201, { ok: true, sources, source_count: Object.keys(kernel.loadProject(match[1]).source_materials || {}).length });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/sources\/upload$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req, { allowBinary:true });
        const bytes = await readBytes(req, 64 * 1024 * 1024);
        assert(bytes.length > 0, "Source material bytes are required.", "CONTINUUM_SOURCE_BYTES_REQUIRED");
        const value = key => String(requestUrl.searchParams.get(key) || "");
        const source = kernel.addSourceMaterial(match[1], {
          name: value("name") || "Unnamed source",
          kind: value("kind") || "unrecognized format",
          route: value("route") || "Universal Project Center",
          extension: value("extension") || "none",
          mime: String(req.headers["content-type"] || value("mime") || "application/octet-stream").split(";", 1)[0],
          confidence: value("confidence"),
          mismatch: value("mismatch") === "true",
          view_role: value("view_role") || "reference",
          fingerprint: value("fingerprint"),
          bytes
        }, kernel.ownerActor);
        sendJson(res, 201, { ok: true, source, source_count: Object.keys(kernel.loadProject(match[1]).source_materials || {}).length });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/image-forge\/learning$/);
      if (req.method === "GET" && match) {
        assert(kernel.store.projectExists(match[1]), "Continuum project not found.", "CONTINUUM_PROJECT_NOT_FOUND");
        sendJson(res, 200, imageForgeLearning.retrieve(match[1], requestUrl.searchParams.getAll("signature")));
        return true;
      }

      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        assert(kernel.store.projectExists(match[1]), "Continuum project not found.", "CONTINUUM_PROJECT_NOT_FOUND");
        sendJson(res, 201, { ok:true, record:imageForgeLearning.record(match[1], body), learning:imageForgeLearning.summary() });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/image-forge\/learning\/([a-f0-9]{32}|[a-f0-9]{64})\/outcome$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        assert(kernel.store.projectExists(match[1]), "Continuum project not found.", "CONTINUUM_PROJECT_NOT_FOUND");
        sendJson(res, 200, { ok:true, record:imageForgeLearning.recordOutcome(match[1], match[2], body), learning:imageForgeLearning.summary() });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/image-forge\/learning\/rollback$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        assert(kernel.store.projectExists(match[1]), "Continuum project not found.", "CONTINUUM_PROJECT_NOT_FOUND");
        sendJson(res, 200, imageForgeLearning.rollback(body.model_version));
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/vision\/analyze$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        assert(kernel.store.projectExists(match[1]), "Continuum project not found.", "CONTINUUM_PROJECT_NOT_FOUND");
        assert(body.consent === true, "Sentra reference-image analysis requires explicit per-request consent.", "CONTINUUM_SENTRA_VISION_CONSENT_REQUIRED");
        const vision = await requestSentraVision(coreBridge, body);
        let decomposition = null;
        if (body.decomposition && typeof body.decomposition === "object") decomposition = body.decomposition;
        sendJson(res, 200, { ...vision, project_id: match[1], view_role: String(body.view_role || "reference") });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)$/);
      if (req.method === "GET" && match) {
        sendJson(res, 200, projectEnvelope(kernel, match[1]));
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/trace$/);
      if (req.method === "GET" && match) {
        sendJson(res, 200, kernel.fullTrace(match[1]));
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/core\/counsel$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 200, await coreBridge.counsel(kernel, match[1], body));
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/core\/learning-quarantine$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 201, {
          ok: true,
          candidate: coreBridge.stageLearningCandidate({ ...body, project_id: match[1] }),
          sentra_memory_write_applied: false,
          promotion_available: false
        });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/why$/);
      if (req.method === "GET" && match) {
        sendJson(res, 200, kernel.why(match[1], requestUrl.searchParams.get("entity") || ""));
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/ripple$/);
      if (req.method === "GET" && match) {
        const parameter = requestUrl.searchParams.get("parameter") || "";
        sendJson(res, 200, kernel.ripple(match[1], parameter, {
          current_value: requestUrl.searchParams.get("current_value"),
          value: requestUrl.searchParams.get("value")
        }));
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/contract\/reclassify$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        const statement = kernel.reclassifyStatement(match[1], body.statement_id, body.new_type, kernel.ownerActor, body);
        sendJson(res, 200, { ok: true, statement });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/contract\/edit$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        const statement = kernel.editStatement(match[1], body.statement_id, body.text, kernel.ownerActor, body);
        sendJson(res, 200, { ok: true, statement });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/branches\/select$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        const branch = kernel.selectBranch(match[1], body.branch_id, kernel.ownerActor);
        sendJson(res, 200, { ok: true, branch });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/proposals$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        const proposal = kernel.createProposal(match[1], body, kernel.ownerActor);
        sendJson(res, 201, { ok: true, proposal });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/proposals\/([a-zA-Z0-9._:-]+)\/preview$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        await readJson(req);
        sendJson(res, 200, { ok: true, ...kernel.previewProposal(match[1], match[2], "sentra") });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/proposals\/([a-zA-Z0-9._:-]+)\/validate$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        await readJson(req);
        const validation = kernel.validateProposal(match[1], match[2], "sentra");
        sendJson(res, 200, { ok: true, validation });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/proposals\/([a-zA-Z0-9._:-]+)\/reject$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 200, { ok: true, ...kernel.rejectProposal(match[1], match[2], kernel.ownerActor, body.reason) });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/approve$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 200, { ok: true, ...kernel.issueApproval(match[1], body, kernel.ownerActor) });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/execute$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 200, { ok: true, ...kernel.executeApproved(match[1], body, kernel.ownerActor) });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/observe$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        sendJson(res, 201, { ok: true, ...kernel.addObservation(match[1], body, kernel.ownerActor) });
        return true;
      }

      match = pathname.match(/^\/api\/sentra\/continuum\/projects\/([a-zA-Z0-9._:-]+)\/reconcile$/);
      if (req.method === "POST" && match) {
        assertMutationAllowed(req);
        const body = await readJson(req);
        const patch = kernel.proposeReconciliation(match[1], body.issue_id, body, "sentra");
        sendJson(res, 201, { ok: true, patch });
        return true;
      }

      sendJson(res, 404, { ok: false, error: "Continuum route not found.", route: pathname });
      return true;
    } catch (error) {
      sendJson(res, statusForError(error), {
        ok: false,
        error: String(error?.message || error),
        code: error?.code || "CONTINUUM_INTERNAL_ERROR",
        details: deepClone(error?.details || null)
      });
      return true;
    }
  }

  return { handle, kernel, coreBridge, operatorLink, continuumOne, imageForgeLearning, csrfToken, projectId: primaryProjectId };
}

module.exports = { createContinuumSubsystem, sentraVisionAnswer };
