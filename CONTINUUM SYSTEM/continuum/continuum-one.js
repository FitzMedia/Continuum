"use strict";
(function continuumOneAdaptiveMount(global) {
  const BOOT = global.CONTINUUM_BOOT || {};
  const ENGINE = global.ContinuumAdaptiveMount;
  const PROJECT_ID = "continuum-one-v370";
  const STAGES = ["seed", "ripple", "proof", "make", "reality", "time"];
  const STAGE_LABELS = { seed: "Seed", ripple: "Ripple", proof: "Proof", make: "Make", reality: "Reality", time: "Time" };
  let status = null;
  let stage = "seed";
  let approvalToken = null;
  let preparedPackage = null;
  let previewProof = null;
  let busy = false;
  let shell = null;
  let menuInstallAttempts = 0;

  function byId(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function number(value, fallback) {
    const next = Number(value);
    return Number.isFinite(next) ? next : fallback;
  }
  function shortHash(value) {
    value = String(value || "");
    return value.length > 20 ? value.slice(0, 10) + "…" + value.slice(-10) : value || "—";
  }
  function pretty(value) { return String(value || "").replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase()); }
  function truthClass(value) {
    value = String(value || "unknown").toLowerCase();
    if (/observed|verified|pass|calculated/.test(value)) return "known";
    if (/estimated|inferred|modeled|warn/.test(value)) return "estimated";
    if (/fail|contradicted|invalid/.test(value)) return "failed";
    return "unknown";
  }

  async function request(path, options) {
    options = options || {};
    const method = String(options.method || "GET").toUpperCase();
    const headers = Object.assign({ Accept: "application/json" }, options.headers || {});
    const init = { method: method, headers: headers, credentials: "same-origin" };
    if (method !== "GET" && method !== "HEAD") {
      headers["Content-Type"] = "application/json";
      headers["X-Sentra-Continuum-CSRF"] = BOOT.csrfToken || "";
      init.body = JSON.stringify(options.body || {});
    }
    const response = await fetch(path, init);
    let data = null;
    try { data = await response.json(); } catch (_) { data = { ok: false, error: "Continuum returned an unreadable response." }; }
    if (!response.ok || data.ok === false) {
      const error = new Error(data.error || "Continuum One request failed.");
      error.code = data.code || "CONTINUUM_ONE_REQUEST_FAILED";
      throw error;
    }
    return data;
  }

  function notify(message, isError) {
    if (global.ContinuumCreatorAPI && typeof global.ContinuumCreatorAPI.notify === "function") {
      global.ContinuumCreatorAPI.notify(String(message), Boolean(isError));
      return;
    }
    const notice = byId("notice");
    if (!notice) return;
    notice.textContent = String(message);
    notice.classList.toggle("error", Boolean(isError));
    notice.classList.add("show");
    setTimeout(() => notice.classList.remove("show"), 4000);
  }

  function injectStyles() {
    if (byId("continuumOneStyle")) return;
    const style = document.createElement("style");
    style.id = "continuumOneStyle";
    style.textContent = `
body.continuum-one-open .creatorHome,body.continuum-one-open .projectMenu,body.continuum-one-open .advancedDrawer{display:none!important}
body.continuum-one-open .workspace{grid-template-columns:minmax(0,1fr)!important;padding:0!important;gap:0!important}
body.continuum-one-open .toolRail,body.continuum-one-open .inspector,body.continuum-one-open .stageHeader,body.continuum-one-open .actionDock{display:none!important}
body.continuum-one-open .creatorStage{grid-template-rows:minmax(0,1fr)!important;border:0!important;border-radius:0!important;box-shadow:none!important}
body.continuum-one-open .viewportHelp,body.continuum-one-open #selectionCallout,body.continuum-one-open .viewportTopLeft{display:none!important}
.oneTopButton{height:28px;border:1px solid rgb(var(--accent-rgb) / 0.42);background:linear-gradient(135deg,rgb(var(--accent-rgb) / 0.16),rgb(var(--warn-rgb) / 0.1));color:var(--text);border-radius:7px;padding:0 9px;font-size:11.5px;font-weight:900;letter-spacing:.08em;white-space:nowrap}
.oneTopButton:hover{border-color:rgb(var(--accent-rgb));background:rgb(var(--accent-rgb) / 0.2)}
.oneMenuGlyph{color:rgb(var(--accent-rgb));margin-right:7px;font-weight:900}
.oneShell{position:fixed;left:0;right:0;top:72px;bottom:0;z-index:20;pointer-events:none;color:var(--text);font-family:var(--font)}
.oneShell[hidden]{display:none}.oneShell *{box-sizing:border-box}
.oneStageBar{pointer-events:auto;position:absolute;left:50%;top:10px;transform:translateX(-50%);width:min(760px,calc(100vw - 590px));min-width:440px;height:46px;border:1px solid rgb(var(--line2-rgb) / 0.65);border-radius:13px;background:rgb(var(--bg0-rgb) / 0.93);box-shadow:0 16px 48px rgba(0,0,0,.42);display:grid;grid-template-columns:repeat(6,1fr);padding:4px;backdrop-filter:blur(16px)}
.oneStage{position:relative;border:0;background:transparent;color:var(--muted);border-radius:9px;font-size:11.5px;font-weight:900;letter-spacing:.07em;padding:0 4px}.oneStage:after{content:"";position:absolute;right:-3px;top:50%;width:7px;height:1px;background:rgb(var(--line-rgb))}.oneStage:last-child:after{display:none}.oneStage.active{color:var(--on-accent);background:rgb(var(--accent-rgb))}.oneStage.complete:not(.active){color:var(--text)}.oneStage.ready:not(.active){color:rgb(var(--warn-rgb))}.oneStage small{display:block;font-size:11.5px;letter-spacing:.12em;margin-bottom:2px;opacity:.76}
.oneLeft,.oneRight{pointer-events:auto;position:absolute;top:66px;bottom:12px;border:1px solid rgb(var(--line2-rgb));border-radius:14px;background:linear-gradient(180deg,rgb(var(--bg1-rgb) / 0.96),rgb(var(--bg0-rgb) / 0.96));box-shadow:0 24px 70px rgba(0,0,0,.46);backdrop-filter:blur(18px);overflow:hidden}
.oneLeft{left:12px;width:260px;display:grid;grid-template-rows:auto minmax(0,1fr) auto}.oneRight{right:12px;width:348px;display:grid;grid-template-rows:auto minmax(0,1fr) auto}
.onePanelHead{min-height:62px;border-bottom:1px solid rgb(var(--line2-rgb));padding:11px 12px;display:flex;align-items:flex-start;gap:10px}.oneIdentity{width:34px;height:34px;display:grid;place-items:center;border:1px solid rgb(var(--accent-rgb) / 0.46);border-radius:10px;color:rgb(var(--accent-rgb));font-size:15px;flex:0 0 auto}.onePanelHeadText{min-width:0;flex:1}.oneKicker{font-size:11.5px;font-weight:900;letter-spacing:.16em;color:rgb(var(--accent-rgb))}.onePanelHead h2{font-size:12px;margin:4px 0 0}.onePanelHead p{font-size:11.5px;line-height:1.4;color:var(--muted);margin:4px 0 0}.oneClose{width:25px;height:25px;border:1px solid rgb(var(--line2-rgb));border-radius:7px;background:rgb(var(--bg2-rgb));color:var(--soft);font-size:14px}
.oneScroll{overflow:auto;padding:10px;scrollbar-width:thin;scrollbar-color:rgb(var(--line-rgb)) rgb(var(--bg1-rgb))}.oneScroll::-webkit-scrollbar{width:8px}.oneScroll::-webkit-scrollbar-thumb{background:rgb(var(--line-rgb));border-radius:99px}
.oneSection{margin-bottom:12px}.oneSectionTitle{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}.oneSectionTitle strong{font-size:11.5px;letter-spacing:.13em;color:var(--soft)}.oneSectionTitle span{font-size:11.5px;color:var(--muted)}.oneIntent{border:1px solid rgb(var(--warn-rgb) / 0.28);border-left:3px solid rgb(var(--warn-rgb));border-radius:9px;background:rgb(var(--warn-rgb) / 0.055);padding:9px;color:var(--soft);font-size:11.5px;line-height:1.48}
.oneSeedItem{display:grid;grid-template-columns:auto minmax(0,1fr);gap:7px;padding:7px 0;border-bottom:1px solid rgb(var(--line2-rgb) / 0.35)}.oneSeedItem:last-child{border-bottom:0}.oneSeedType{height:17px;display:flex;align-items:center;border:1px solid rgb(var(--line2-rgb));border-radius:999px;padding:0 5px;color:var(--muted);font-size:11.5px;font-weight:900}.oneSeedType.protected{color:rgb(var(--warn-rgb));border-color:rgb(var(--warn-rgb) / 0.42)}.oneSeedText{font-size:11.5px;line-height:1.4;color:var(--soft)}.oneSeedText b{display:block;color:var(--text);font-size:11.5px;margin-bottom:2px}
.oneBranch{width:100%;border:1px solid rgb(var(--line2-rgb));background:rgba(255,255,255,.015);color:var(--text);text-align:left;border-radius:9px;padding:8px;margin-bottom:6px}.oneBranch:hover{border-color:rgb(var(--line2-rgb))}.oneBranch.selected{border-color:rgb(var(--accent-rgb) / 0.56);background:rgb(var(--accent-rgb) / 0.07)}.oneBranchTop{display:flex;align-items:center;justify-content:space-between;gap:7px}.oneBranchTop strong{font-size:11.5px}.oneBranchTop span{font-size:11.5px;color:rgb(var(--accent-rgb));font-weight:900}.oneBranch p{font-size:11.5px;color:var(--muted);line-height:1.35;margin:4px 0 0}.oneBranchMetrics{display:flex;gap:8px;margin-top:6px;color:var(--soft);font-size:11.5px}
.oneBoundary{border:1px solid rgb(var(--accent-rgb) / 0.22);border-radius:9px;padding:8px;background:rgb(var(--accent-rgb) / 0.035);font-size:11.5px;line-height:1.45;color:var(--muted)}.oneBoundary strong{display:block;color:rgb(var(--accent-rgb));font-size:11.5px;letter-spacing:.09em;margin-bottom:3px}
.oneRightTitle{font-size:13px!important}.oneStageIndex{width:31px;height:31px;border:1px solid rgb(var(--accent-rgb) / 0.5);border-radius:50%;display:grid;place-items:center;color:rgb(var(--accent-rgb));font-size:11.5px;font-weight:900;flex:0 0 auto}
.oneCard{border:1px solid rgb(var(--line2-rgb));border-radius:10px;background:rgba(255,255,255,.018);padding:9px;margin-bottom:8px}.oneCard.emphasis{border-color:rgb(var(--accent-rgb) / 0.4);background:rgb(var(--accent-rgb) / 0.045)}.oneCard.warn{border-color:rgb(var(--warn-rgb) / 0.4);background:rgb(var(--warn-rgb) / 0.05)}.oneCard.danger{border-color:rgba(240,120,120,.45);background:rgba(240,120,120,.05)}.oneCard h3{font-size:11.5px;margin:0;color:var(--text)}.oneCard p{font-size:11.5px;line-height:1.45;color:var(--muted);margin:5px 0 0}.oneCard code{display:block;margin-top:6px;padding:7px;border-radius:7px;background:rgb(var(--bg0-rgb));color:rgb(var(--accent-rgb));font:11.5px/1.45 Consolas,monospace;word-break:break-all}
.oneFields{display:grid;grid-template-columns:1fr 1fr;gap:7px}.oneField{display:grid;gap:3px}.oneField.full{grid-column:1/-1}.oneField label{font-size:11.5px;font-weight:800;color:var(--muted);letter-spacing:.04em}.oneField input,.oneField select,.oneField textarea{width:100%;min-width:0;border:1px solid rgb(var(--line2-rgb));border-radius:7px;background:rgb(var(--bg0-rgb));color:var(--text);padding:7px;font-size:11.5px;outline:none}.oneField textarea{min-height:58px;resize:vertical}.oneField input:focus,.oneField select:focus,.oneField textarea:focus{border-color:rgb(var(--accent-rgb))}.oneFieldHint{font-size:11.5px;line-height:1.35;color:var(--muted)}
.oneTruth{display:inline-flex;align-items:center;height:17px;border:1px solid rgb(var(--line2-rgb));border-radius:999px;padding:0 6px;font-size:11.5px;font-weight:900;letter-spacing:.06em}.oneTruth.known{color:rgb(var(--accent-rgb));border-color:rgb(var(--accent-rgb) / 0.4)}.oneTruth.estimated{color:rgb(var(--warn-rgb));border-color:rgb(var(--warn-rgb) / 0.4)}.oneTruth.failed{color:#f07878;border-color:rgba(240,120,120,.45)}.oneTruth.unknown{color:var(--muted)}
.oneRippleGroup{margin-bottom:9px}.oneRippleHead{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid rgb(var(--line2-rgb));padding-bottom:5px}.oneRippleHead strong{font-size:11.5px;color:var(--text)}.oneRippleHead span{font-size:11.5px;color:var(--muted)}.oneRippleItem{padding:6px 0 0 9px;border-left:1px solid rgb(var(--line2-rgb));font-size:11.5px;line-height:1.4;color:var(--muted)}.oneEmpty{padding:18px 9px;text-align:center;color:var(--muted);font-size:11.5px;line-height:1.5}
.oneProofResult{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:7px;align-items:start;padding:7px 0;border-bottom:1px solid rgb(var(--line2-rgb) / 0.42)}.oneProofResult:last-child{border-bottom:0}.oneProofIcon{width:17px;height:17px;border-radius:50%;display:grid;place-items:center;border:1px solid rgb(var(--line2-rgb));color:var(--muted);font-size:11.5px}.oneProofIcon.pass{border-color:rgb(var(--accent-rgb) / 0.45);color:rgb(var(--accent-rgb))}.oneProofIcon.fail{border-color:rgba(240,120,120,.5);color:#f07878}.oneProofIcon.unknown,.oneProofIcon.warn{border-color:rgb(var(--warn-rgb) / 0.42);color:rgb(var(--warn-rgb))}.oneProofText strong{display:block;font-size:11.5px}.oneProofText span{display:block;color:var(--muted);font-size:11.5px;line-height:1.4;margin-top:2px}
.oneMetricGrid{display:grid;grid-template-columns:repeat(2,1fr);gap:6px}.oneMetric{border:1px solid rgb(var(--line2-rgb));border-radius:8px;padding:7px;background:rgb(var(--bg1-rgb))}.oneMetric b{display:block;color:rgb(var(--accent-rgb));font-size:12px}.oneMetric span{display:block;color:var(--muted);font-size:11.5px;margin-top:3px;text-transform:uppercase;letter-spacing:.06em}
.oneCheck{display:flex;align-items:flex-start;gap:7px;margin-top:8px;padding:7px;border:1px solid rgb(var(--line2-rgb));border-radius:8px;background:rgb(var(--bg1-rgb));color:var(--soft);font-size:11.5px;line-height:1.42}.oneCheck input{margin:1px 0 0;accent-color:rgb(var(--accent-rgb))}.oneApprovalState{margin-top:8px;border-left:3px solid rgb(var(--accent-rgb));padding:7px 8px;background:rgb(var(--accent-rgb) / 0.055);color:var(--soft);font-size:11.5px;line-height:1.45}.oneApprovalState b{color:rgb(var(--accent-rgb))}
.oneTimeline{position:relative;padding-left:14px}.oneTimeline:before{content:"";position:absolute;left:4px;top:4px;bottom:4px;width:1px;background:rgb(var(--line-rgb))}.oneTimeItem{position:relative;padding:0 0 10px 7px}.oneTimeItem:before{content:"";position:absolute;width:7px;height:7px;border:2px solid rgb(var(--line-rgb));border-radius:50%;background:rgb(var(--accent-rgb));left:-13px;top:1px}.oneTimeItem strong{display:block;font-size:11.5px}.oneTimeItem span{display:block;color:var(--muted);font-size:11.5px;line-height:1.4;margin-top:2px}.oneIssue{border-left:3px solid rgb(var(--warn-rgb))}.onePatch{border-left:3px solid rgb(var(--accent-rgb))}
.oneFooter{border-top:1px solid rgb(var(--line2-rgb));padding:9px 10px;background:rgb(var(--bg0-rgb) / 0.82)}.oneActions{display:flex;gap:6px;align-items:center;justify-content:flex-end}.oneButton{min-height:30px;border:1px solid rgb(var(--line2-rgb));border-radius:8px;background:rgb(var(--bg2-rgb));color:var(--text);padding:0 10px;font-size:11.5px;font-weight:900;letter-spacing:.04em}.oneButton:hover:not(:disabled){border-color:rgb(var(--accent-rgb))}.oneButton.primary{border-color:rgb(var(--accent-rgb));background:rgb(var(--accent-rgb));color:var(--on-accent)}.oneButton.warn{border-color:rgb(var(--warn-rgb) / 0.45);color:rgb(var(--warn-rgb))}.oneButton:disabled{opacity:.35;cursor:not-allowed}.oneButton.busy{color:transparent;position:relative}.oneButton.busy:after{content:"";position:absolute;width:12px;height:12px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;left:50%;top:50%;margin:-7px;animation:oneSpin .7s linear infinite}@keyframes oneSpin{to{transform:rotate(360deg)}}
.oneViewportBadge{pointer-events:none;position:absolute;left:284px;top:68px;border:1px solid rgb(var(--accent-rgb) / 0.36);border-radius:999px;background:rgb(var(--bg0-rgb) / 0.8);color:rgb(var(--accent-rgb));padding:7px 9px;font-size:11.5px;font-weight:900;letter-spacing:.08em;backdrop-filter:blur(10px)}
.oneViewportTruth{pointer-events:none;position:absolute;left:284px;bottom:18px;max-width:310px;border:1px solid rgb(var(--line2-rgb));border-radius:9px;background:rgb(var(--bg0-rgb) / 0.86);padding:8px;color:var(--muted);font-size:11.5px;line-height:1.42;backdrop-filter:blur(10px)}.oneViewportTruth strong{display:block;color:var(--text);font-size:11.5px;margin-bottom:3px}
@media(max-width:1050px){.oneLeft{width:220px}.oneRight{width:310px}.oneStageBar{width:calc(100vw - 570px);min-width:390px}.oneViewportBadge,.oneViewportTruth{left:234px}}
@media(max-width:820px){.oneShell{top:70px}.oneLeft{display:none}.oneRight{left:8px;right:8px;width:auto;top:auto;height:min(55vh,520px)}.oneStageBar{left:8px;right:8px;transform:none;width:auto;min-width:0}.oneViewportBadge{left:10px;top:64px}.oneViewportTruth{display:none}}
@media(max-width:520px){.oneStageBar{grid-template-columns:repeat(3,1fr);height:78px}.oneStage:after{display:none}.oneRight{height:min(60vh,560px)}.oneFields{grid-template-columns:1fr}.oneField.full{grid-column:auto}.oneTopButton{padding:0 6px}.oneTopButton span{display:none}}
`;
    document.head.appendChild(style);
  }

  function injectLauncher() {
    if (!byId("continuumOneOpen")) {
      const button = document.createElement("button");
      button.id = "continuumOneOpen";
      button.className = "oneTopButton";
      button.type = "button";
      button.innerHTML = "∞ <span>CONTINUUM ONE</span>";
      button.title = "Open the Seed → Ripple → Proof → Make → Reality → Time workspace";
      button.addEventListener("click", launch);
      const top = document.querySelector(".topStatus");
      if (top) top.insertBefore(button, top.firstChild);
    }
    if (!byId("continuumOneHomeOpen")) {
      const nav = document.querySelector(".hubNav");
      if (nav) {
        const button = document.createElement("button");
        button.id = "continuumOneHomeOpen";
        button.className = "hubNavAction";
        button.type = "button";
        button.innerHTML = '<i>∞</i><span><strong>Continuum One</strong>Adaptive Mount flagship loop</span>';
        button.addEventListener("click", launch);
        const firstAction = nav.querySelector(".hubNavAction");
        nav.insertBefore(button, firstAction || null);
      }
    }
  }

  function installMenuEntry() {
    if (document.querySelector("[data-continuum-one-menu]")) return true;
    const menus = Array.from(document.querySelectorAll(".continuumStudioMenuBar.main .csm-menu"));
    const windows = menus.find(item => String(item.querySelector(".csm-menuLabel")?.textContent || "").trim() === "Windows");
    const panel = windows && windows.querySelector(".csm-menuPanel");
    if (!panel) return false;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "csm-item";
    button.dataset.continuumOneMenu = "true";
    button.innerHTML = '<span><b class="oneMenuGlyph">∞</b>Continuum One · Adaptive Mount</span><span></span><span></span>';
    button.addEventListener("click", launch);
    panel.insertBefore(button, panel.firstChild);
    const separator = document.createElement("div");
    separator.className = "csm-separator";
    panel.insertBefore(separator, button.nextSibling);
    return true;
  }

  function createShell() {
    if (byId("continuumOneShell")) return byId("continuumOneShell");
    const node = document.createElement("div");
    node.id = "continuumOneShell";
    node.className = "oneShell";
    node.hidden = true;
    node.innerHTML = `
      <nav class="oneStageBar" id="oneStageBar" aria-label="Continuum One creation loop"></nav>
      <aside class="oneLeft"><header class="onePanelHead"><div class="oneIdentity">∞</div><div class="onePanelHeadText"><div class="oneKicker">CONTINUUM ONE</div><h2>Adaptive Mount</h2><p>One protected intent across every branch, artifact, observation, and return.</p></div></header><div class="oneScroll" id="oneLeftBody"></div><footer class="oneFooter"><div class="oneBoundary"><strong>AUTHORITY BOUNDARY</strong>Local package export only. No printer start, upload, purchasing, or silent learning.</div></footer></aside>
      <aside class="oneRight"><header class="onePanelHead"><div class="oneStageIndex" id="oneStageIndex">01</div><div class="onePanelHeadText"><div class="oneKicker" id="oneStageKicker">PROTECTED INTENT</div><h2 class="oneRightTitle" id="oneStageTitle">Seed</h2><p id="oneStageLead">State the purpose, evidence, and non-negotiable boundary.</p></div><button class="oneClose" id="oneClose" type="button" title="Return to the standard workspace">×</button></header><div class="oneScroll" id="oneRightBody"></div><footer class="oneFooter" id="oneRightFooter"></footer></aside>
      <div class="oneViewportBadge" id="oneViewportBadge">CALCULATED GEOMETRY · PHYSICAL FIT UNVERIFIED</div>
      <div class="oneViewportTruth" id="oneViewportTruth"><strong>Exact model, honest boundary</strong>The visible solid is regenerated by the same deterministic CSG engine that creates the approved package. It is not physical certification.</div>`;
    document.body.appendChild(node);
    byId("oneClose").addEventListener("click", close);
    shell = node;
    return node;
  }

  function stageState(name) {
    if (name === "seed") return "complete";
    if (name === "ripple") return status?.latest_proposal ? "complete" : "";
    if (name === "proof") return status?.latest_validation ? "complete" : status?.latest_proposal ? "ready" : "";
    if (name === "make") return status?.latest_execution ? "complete" : status?.latest_validation?.ready_for_local_export ? "ready" : "";
    if (name === "reality") return status?.observations?.length ? "complete" : executionMatchesProposal() ? "ready" : "";
    return status?.audit?.event_count ? "ready" : "";
  }

  function renderStages() {
    const bar = byId("oneStageBar");
    if (!bar) return;
    bar.innerHTML = STAGES.map((name, index) => `<button class="oneStage ${stage === name ? "active" : ""} ${stageState(name)}" data-one-stage="${name}" type="button"><small>${String(index + 1).padStart(2, "0")}</small>${STAGE_LABELS[name]}</button>`).join("");
    bar.querySelectorAll("[data-one-stage]").forEach(button => button.addEventListener("click", () => {
      stage = button.dataset.oneStage;
      render();
    }));
  }

  function seedStatements() {
    const rows = (status?.seed || []).filter(item => /^seed-/.test(String(item.id || "")));
    return rows.length ? rows : (status?.seed || []);
  }

  function renderLeft() {
    const body = byId("oneLeftBody");
    if (!body || !status) return;
    const protectedRows = seedStatements().filter(item => item.protected || ["PURPOSE", "MUST", "NEVER"].includes(item.type));
    body.innerHTML = `
      <section class="oneSection"><div class="oneSectionTitle"><strong>SEED · DURABLE INTENT</strong><span>${protectedRows.length} protected</span></div><div class="oneIntent">Create a low-profile action-camera mount for a one-inch boat rail while preserving camera pose, lid clearance, and the creator's authority over the exact artifact.</div></section>
      <section class="oneSection"><div class="oneSectionTitle"><strong>NON-NEGOTIABLES</strong><span>versioned</span></div>${protectedRows.map(item => `<div class="oneSeedItem"><span class="oneSeedType ${item.protected ? "protected" : ""}">${esc(item.type)}</span><div class="oneSeedText"><b>${item.protected ? "PROTECTED" : esc(item.evidence_state || "DECLARED")}</b>${esc(item.text)}</div></div>`).join("")}</section>
      <section class="oneSection"><div class="oneSectionTitle"><strong>REVERSIBLE BRANCHES</strong><span>${status.branches.length}</span></div>${status.branches.map(branch => {
        const p = branch.parameters || {};
        return `<button class="oneBranch ${branch.selected ? "selected" : ""}" data-one-branch="${esc(branch.id)}" type="button"><div class="oneBranchTop"><strong>${esc(branch.name)}</strong><span>${branch.selected ? "IN VIEW" : "SELECT"}</span></div><p>${esc(branch.interpretation)}</p><div class="oneBranchMetrics"><span>${esc(p.wall_thickness_mm || "—")} mm wall</span><span>${esc(p.arm_height_mm || "—")} mm arm</span><span>${branch.revision_count} rev</span></div></button>`;
      }).join("")}</section>
      <section class="oneSection"><div class="oneSectionTitle"><strong>EVIDENCE STATE</strong><span>visible</span></div>
        <div class="oneSeedItem"><span class="oneTruth estimated">INFERRED</span><div class="oneSeedText">Rail diameter remains an assumption until a trusted measurement is entered.</div></div>
        <div class="oneSeedItem"><span class="oneTruth estimated">ESTIMATED</span><div class="oneSeedText">The 89 N load case and material allowance are preliminary models.</div></div>
        <div class="oneSeedItem"><span class="oneTruth unknown">UNKNOWN</span><div class="oneSeedText">Physical fit, rough-water behavior, and printer compensation await Reality evidence.</div></div>
      </section>`;
    body.querySelectorAll("[data-one-branch]").forEach(button => button.addEventListener("click", () => selectBranch(button.dataset.oneBranch)));
  }

  function currentParameters() { return status?.selected_parameters || {}; }
  function evidenceFromParameters() {
    try { return JSON.parse(currentParameters().evidence_state_json || "{}"); } catch (_) { return {}; }
  }
  function basePayload(overrides) {
    const p = currentParameters();
    const evidence = evidenceFromParameters();
    return Object.assign({
      branch_id: status.selected_branch_id,
      rail_diameter_mm: number(p.rail_diameter_mm, 25.4),
      diametral_clearance_mm: number(p.diametral_clearance_mm, 0.35),
      lid_clearance_mm: number(p.lid_clearance_mm, 5),
      lateral_load_n: number(p.lateral_load_n, 89),
      minimum_safety_factor: number(p.minimum_safety_factor, 2),
      max_build_hours: number(p.max_build_hours, 4),
      max_material_cost_usd: number(p.max_material_cost_usd, 12),
      material: String(p.material || "PETG"),
      machine_profile_id: String(p.machine_profile_id || "printer-one"),
      rail_evidence_state: String(evidence.rail_diameter || "assumed"),
      lid_evidence_state: String(evidence.lid_clearance || "assumed")
    }, overrides || {});
  }

  function fieldValue(id, fallback) {
    const input = byId(id);
    return input ? input.value : fallback;
  }
  function collectSeedPayload() {
    return basePayload({
      rail_diameter_mm: number(fieldValue("oneRailDiameter", 25.4), 25.4),
      rail_evidence_state: String(fieldValue("oneRailEvidence", "assumed")),
      diametral_clearance_mm: number(fieldValue("oneClearance", 0.35), 0.35),
      lid_clearance_mm: number(fieldValue("oneLidClearance", 5), 5),
      lid_evidence_state: String(fieldValue("oneLidEvidence", "assumed")),
      lateral_load_n: number(fieldValue("oneLoad", 89), 89),
      minimum_safety_factor: number(fieldValue("oneSafety", 2), 2),
      material: String(fieldValue("oneMaterial", "PETG")),
      machine_profile_id: String(fieldValue("oneMachine", "printer-one")),
      max_build_hours: number(fieldValue("oneHours", 4), 4),
      max_material_cost_usd: number(fieldValue("oneCost", 12), 12)
    });
  }

  function renderSeed() {
    const p = currentParameters();
    const evidence = evidenceFromParameters();
    return {
      kicker: "PROTECTED INTENT + EVIDENCE",
      lead: "Change declared inputs without disconnecting them from purpose or proof.",
      body: `<div class="oneCard emphasis"><h3>BUILD CONTRACT</h3><p>Hold an action camera on the rail, preserve pose and lid clearance, model the declared load, target support-free PETG, and stop at an approved local package.</p></div>
        <div class="oneFields">
          <div class="oneField"><label>RAIL DIAMETER · mm</label><input id="oneRailDiameter" type="number" min="10" step="0.01" value="${esc(p.rail_diameter_mm || 25.4)}"><span class="oneFieldHint">A photograph alone does not establish scale. Exact measured inputs may expose a CSG singularity; Continuum stops instead of exporting an unqualified mesh.</span></div>
          <div class="oneField"><label>RAIL EVIDENCE</label><select id="oneRailEvidence"><option value="assumed" ${String(evidence.rail_diameter || "assumed") === "assumed" ? "selected" : ""}>ASSUMED</option><option value="inferred" ${evidence.rail_diameter === "inferred" ? "selected" : ""}>INFERRED</option><option value="observed" ${evidence.rail_diameter === "observed" ? "selected" : ""}>OBSERVED · TRUSTED MEASURE</option></select><span class="oneFieldHint">Observed means you measured it.</span></div>
          <div class="oneField"><label>DIAMETRAL CLEARANCE · mm</label><input id="oneClearance" type="number" min="0.1" step="0.01" value="${esc(p.diametral_clearance_mm || 0.35)}"></div>
          <div class="oneField"><label>LID CLEARANCE · mm</label><input id="oneLidClearance" type="number" min="0" step="0.1" value="${esc(p.lid_clearance_mm || 5)}"></div>
          <div class="oneField"><label>LID EVIDENCE</label><select id="oneLidEvidence"><option value="assumed" ${String(evidence.lid_clearance || "assumed") === "assumed" ? "selected" : ""}>ASSUMED</option><option value="inferred" ${evidence.lid_clearance === "inferred" ? "selected" : ""}>INFERRED</option><option value="observed" ${evidence.lid_clearance === "observed" ? "selected" : ""}>OBSERVED · TRUSTED MEASURE</option></select></div>
          <div class="oneField"><label>LATERAL LOAD · N</label><input id="oneLoad" type="number" min="1" step="1" value="${esc(p.lateral_load_n || 89)}"><span class="oneFieldHint">Estimated static proxy; not rough-water certification.</span></div>
          <div class="oneField"><label>MIN. MODELED SAFETY FACTOR</label><input id="oneSafety" type="number" min="1" step="0.1" value="${esc(p.minimum_safety_factor || 2)}"></div>
          <div class="oneField"><label>MATERIAL</label><select id="oneMaterial"><option value="PETG" ${String(p.material || "PETG") === "PETG" ? "selected" : ""}>PETG</option><option value="PLA" ${p.material === "PLA" ? "selected" : ""}>PLA</option></select></div>
          <div class="oneField"><label>TARGET PROFILE</label><select id="oneMachine"><option value="printer-one" ${String(p.machine_profile_id || "printer-one") === "printer-one" ? "selected" : ""}>PRINTER ONE · PROVISIONAL</option><option value="compact-printer" ${p.machine_profile_id === "compact-printer" ? "selected" : ""}>COMPACT · PROVISIONAL</option></select></div>
          <div class="oneField"><label>MAX BUILD HOURS</label><input id="oneHours" type="number" min="0.25" step="0.25" value="${esc(p.max_build_hours || 4)}"></div>
          <div class="oneField"><label>MAX MATERIAL COST · USD</label><input id="oneCost" type="number" min="0.5" step="0.5" value="${esc(p.max_material_cost_usd || 12)}"></div>
        </div>
        <div class="oneCard warn"><h3>WHAT THIS RELEASE WILL NOT CLAIM</h3><p>It cannot infer an exact rail dimension from pixels, certify rough-water performance, validate a real printer, upload a job, or start hardware.</p></div>`,
      footer: `<div class="oneActions"><button class="oneButton" data-one-stage-next="time" type="button">VIEW LINEAGE</button><button class="oneButton primary" id="onePrepare" type="button">PREPARE + SHOW RIPPLE</button></div>`
    };
  }

  function rippleGroups() {
    return status?.latest_proposal?.ripple?.by_category || {};
  }
  function renderRipple() {
    const groups = rippleGroups();
    const order = ["directly_changed", "automatically_adapted", "newly_invalid", "at_risk", "unaffected", "unknown"];
    const body = status?.latest_proposal ? order.map(name => {
      const rows = groups[name] || [];
      return `<section class="oneRippleGroup"><div class="oneRippleHead"><strong>${esc(pretty(name))}</strong><span>${rows.length}</span></div>${rows.length ? rows.map(item => `<div class="oneRippleItem"><b>${esc(item.id || "impact")}</b><br>${esc(item.description || "")}</div>`).join("") : '<div class="oneEmpty">No impact recorded in this category.</div>'}</section>`;
    }).join("") : '<div class="oneEmpty">Prepare a Seed revision to generate a real dependency ripple.</div>';
    return {
      kicker: "DEPENDENCY-AWARE CHANGE",
      lead: "See what changed, adapted, became risky, stayed protected, or remains unknown.",
      body: `<div class="oneCard emphasis"><h3>${esc(status?.latest_proposal?.summary || "No prepared proposal")}</h3><p>${status?.latest_proposal ? `Preview revision ${esc(status.latest_proposal.preview_revision_id)} is bound to artifact ${esc(shortHash(status.latest_proposal.preview_artifact_hash))}.` : "Return to Seed and prepare a revision."}</p></div>${body}`,
      footer: `<div class="oneActions"><button class="oneButton" data-one-stage-next="seed" type="button">BACK TO SEED</button><button class="oneButton primary" id="oneProve" type="button" ${status?.latest_proposal ? "" : "disabled"}>RUN DETERMINISTIC PROOF</button></div>`
    };
  }

  function proofMetrics(proof) {
    const m = proof?.metrics || previewProof?.metrics || {};
    return `<div class="oneMetricGrid">
      <div class="oneMetric"><b>${esc(m.modeled_safety_factor || "—")}</b><span>modeled safety factor</span></div>
      <div class="oneMetric"><b>${esc(m.estimated_print_hours || "—")} h</b><span>estimated build time</span></div>
      <div class="oneMetric"><b>${esc(m.estimated_mass_g || "—")} g</b><span>estimated material</span></div>
      <div class="oneMetric"><b>${esc(m.triangle_count || "—")}</b><span>deterministic triangles</span></div>
    </div>`;
  }
  function renderProof() {
    const proof = status?.latest_validation || null;
    const results = proof?.results || previewProof?.results || [];
    return {
      kicker: "DETERMINISTIC EVIDENCE",
      lead: "The same input must regenerate the same bytes before the artifact can qualify.",
      body: `<div class="oneCard ${proof?.ready_for_local_export ? "emphasis" : "warn"}"><h3>${proof ? esc(pretty(proof.status)) : "PREVIEW ONLY"}</h3><p>${proof ? `Exact artifact rebuild ${proof.exact_artifact_verified ? "matched" : "did not match"}. Digital proof qualifies a local package; physical evidence is still unverified.` : "Run Proof to bind these checks to the exact content-addressed package."}</p>${proof?.artifact_hash ? `<code>SHA-256 ${esc(proof.artifact_hash)}</code>` : ""}</div>${proofMetrics(proof)}<div class="oneSection" style="margin-top:10px"><div class="oneSectionTitle"><strong>BUILD CONTRACT RESULTS</strong><span>${results.length}</span></div>${results.map(item => `<div class="oneProofResult"><span class="oneProofIcon ${esc(item.status)}">${item.status === "pass" ? "✓" : item.status === "fail" ? "×" : "?"}</span><div class="oneProofText"><strong>${esc(item.label)}</strong><span>${esc(item.claim)}</span></div><span class="oneTruth ${truthClass(item.evidence_state)}">${esc(item.evidence_state)}</span></div>`).join("") || '<div class="oneEmpty">No proof has run for an exact package yet.</div>'}</div>
        <div class="oneCard warn"><h3>PHYSICAL BOUNDARY</h3><p>No digital check here certifies fit, rough-water behavior, fatigue, material batch, layer adhesion, or the real machine. Those remain Reality work.</p></div>`,
      footer: `<div class="oneActions"><button class="oneButton" data-one-stage-next="ripple" type="button">VIEW RIPPLE</button>${proof ? '<button class="oneButton primary" data-one-stage-next="make" type="button">CONTINUE TO MAKE</button>' : `<button class="oneButton primary" id="oneProve" type="button" ${status?.latest_proposal ? "" : "disabled"}>RUN PROOF</button>`}</div>`
    };
  }

  function executionMatchesProposal() {
    return Boolean(status?.latest_execution && status?.latest_proposal && status.latest_execution.source_artifact_hash === status.latest_proposal.preview_artifact_hash);
  }
  function renderMake() {
    const proposal = status?.latest_proposal;
    const proof = status?.latest_validation;
    const executed = executionMatchesProposal();
    const hash = proposal?.preview_artifact_hash || "";
    const tokenReady = Boolean(approvalToken && approvalToken.proposalId === proposal?.id && approvalToken.artifactHash === hash);
    return {
      kicker: "EXACT ARTIFACT AUTHORITY",
      lead: "Approval binds one operation, one local target, one revision, and one artifact hash.",
      body: `<div class="oneCard emphasis"><h3>CONTINUUM BUILD PACKAGE</h3><p>3MF + binary STL + faceted STEP + editable design truth + Build Contract + Proof + manifest.</p><code>SHA-256 ${esc(hash || "Prepare and prove a package first")}</code></div>
        <div class="oneCard"><h3>DERIVATIVE TRUTH</h3><p><b>3MF</b> preferred additive mesh · <b>STL</b> compatibility mesh · <b>STEP</b> faceted CAD interchange, explicitly not exact B-Rep.</p></div>
        <div class="oneCard warn"><h3>DECLARED TARGET</h3><p>${esc(currentParameters().machine_profile_id || "printer-one")} is package-compatible only. Controls: none. Telemetry: none. A later supervised tool may import the package; this release cannot contact it.</p></div>
        ${executed ? `<div class="oneApprovalState"><b>LOCAL EXPORT COMPLETED</b><br>Execution ${esc(status.latest_execution.id)} consumed scoped approval. No hardware or external upload command was issued.</div>` : proof?.ready_for_local_export ? `<label class="oneCheck"><input id="oneApproveCheck" type="checkbox"><span>I reviewed the exact hash above and approve one local package-export action only.</span></label>${tokenReady ? '<div class="oneApprovalState"><b>ONE-USE APPROVAL ISSUED</b><br>The token is held only in this page memory and expires after ten minutes.</div>' : ""}` : '<div class="oneCard danger"><h3>EXPORT LOCKED</h3><p>The exact package must pass deterministic Proof before approval is available.</p></div>'}`,
      footer: `<div class="oneActions"><button class="oneButton" data-one-stage-next="proof" type="button">PROOF</button>${executed ? '<button class="oneButton primary" data-one-stage-next="reality" type="button">ENTER REALITY</button>' : tokenReady ? '<button class="oneButton primary" id="oneExport" type="button">EXPORT APPROVED PACKAGE</button>' : `<button class="oneButton primary" id="oneApprove" type="button" ${proof?.ready_for_local_export ? "" : "disabled"}>APPROVE EXACT PACKAGE</button>`}</div>`
    };
  }

  function renderReality() {
    const executed = executionMatchesProposal();
    const issues = status?.reconciliation_issues || [];
    return {
      kicker: "PHYSICAL EVIDENCE",
      lead: "Observed truth is appended beside modeled truth; it never silently overwrites it.",
      body: executed ? `<div class="oneCard emphasis"><h3>REALITY INSTANCE</h3><p>Bind measured fit and clearance to artifact ${esc(shortHash(status.latest_proposal.preview_artifact_hash))}. Use actual measurements and supervised observations only.</p></div>
        <div class="oneFields">
          <div class="oneField"><label>MEASURED RAIL · mm</label><input id="oneRealityRail" type="number" min="0.1" step="0.01" placeholder="optional · no fixed maximum"></div>
          <div class="oneField"><label>MEASURED LID CLEARANCE · mm</label><input id="oneRealityLid" type="number" min="0" step="0.01" placeholder="optional · no fixed maximum"></div>
          <div class="oneField full"><label>PHYSICAL FIT REPORT</label><select id="oneRealityFit"><option value="">NO FIT REPORT</option><option value="tight">TIGHT</option><option value="secure">SECURE</option><option value="loose">LOOSE</option><option value="interference">INTERFERENCE</option><option value="failed">FAILED</option></select></div>
          <div class="oneField full"><label>SUPERVISED NOTES</label><textarea id="oneRealityNotes" placeholder="What was observed? Include the method and conditions; do not infer measurements from appearance."></textarea></div>
        </div>
        <div class="oneSection" style="margin-top:11px"><div class="oneSectionTitle"><strong>RECONCILIATION</strong><span>${issues.length} conflict${issues.length === 1 ? "" : "s"}</span></div>${issues.length ? issues.map(issue => `<div class="oneCard oneIssue"><h3>${esc(issue.summary)}</h3><p>Modeled truth remains intact. A project-only reversible compensation patch can be proposed.</p>${(status.reconciliation_patches || []).some(patch => patch.issue_id === issue.id) ? '<span class="oneTruth known">PATCH PROPOSED</span>' : `<button class="oneButton warn" data-one-reconcile="${esc(issue.id)}" type="button" style="margin-top:7px">PROPOSE REVERSIBLE PATCH</button>`}</div>`).join("") : '<div class="oneEmpty">No observed/model conflict has been recorded.</div>'}</div>` : '<div class="oneCard warn"><h3>REALITY LOCKED</h3><p>Complete an approved local export before attaching a physical Reality Instance to this exact revision.</p></div>',
      footer: `<div class="oneActions"><button class="oneButton" data-one-stage-next="make" type="button">MAKE</button>${executed ? '<button class="oneButton primary" id="oneRecordReality" type="button">RECORD OBSERVATION</button>' : ''}<button class="oneButton" data-one-stage-next="time" type="button">TIME</button></div>`
    };
  }

  function renderTime() {
    const proposal = status?.latest_proposal;
    const validation = status?.latest_validation;
    const execution = status?.latest_execution;
    const observations = status?.observations || [];
    const patches = status?.reconciliation_patches || [];
    return {
      kicker: "LINEAGE + RETURN",
      lead: "Every branch, artifact, approval, observation, and reconciliation remains traversable.",
      body: `<div class="oneMetricGrid">
          <div class="oneMetric"><b>${esc(status?.audit?.event_count || 0)}</b><span>verified local events</span></div>
          <div class="oneMetric"><b>${esc(status?.branches?.reduce((sum, branch) => sum + branch.revision_count, 0) || 0)}</b><span>branch revisions</span></div>
          <div class="oneMetric"><b>${esc(observations.length)}</b><span>reality observations</span></div>
          <div class="oneMetric"><b>${esc(patches.length)}</b><span>reversible patches</span></div>
        </div>
        <div class="oneSection" style="margin-top:11px"><div class="oneSectionTitle"><strong>ACTIVE LINEAGE</strong><span>append-only</span></div><div class="oneTimeline">
          <div class="oneTimeItem"><strong>Seed protected</strong><span>Purpose, camera pose, lid clearance, and authority boundary were versioned before geometry.</span></div>
          <div class="oneTimeItem"><strong>${esc(status.selected_branch_id)} branch · ${esc(status.selected_revision_id)}</strong><span>The visible mount regenerates from this revision.</span></div>
          ${proposal ? `<div class="oneTimeItem"><strong>Package preview · ${esc(shortHash(proposal.preview_artifact_hash))}</strong><span>${esc(proposal.summary)}</span></div>` : ""}
          ${validation ? `<div class="oneTimeItem"><strong>Proof · ${esc(pretty(validation.status))}</strong><span>Exact regeneration ${validation.exact_artifact_verified ? "matched" : "unverified"}.</span></div>` : ""}
          ${execution ? `<div class="oneTimeItem"><strong>Local export completed</strong><span>${esc(execution.completed_at)} · hardware command false.</span></div>` : ""}
          ${observations.length ? `<div class="oneTimeItem"><strong>${observations.length} Reality observation${observations.length === 1 ? "" : "s"}</strong><span>Observed truth is bound to the exact revision and artifact.</span></div>` : ""}
          ${patches.length ? `<div class="oneTimeItem"><strong>${patches.length} reconciliation patch${patches.length === 1 ? "" : "es"}</strong><span>Project-only proposals; creator approval remains required.</span></div>` : ""}
        </div></div>
        <div class="oneCard emphasis"><h3>RETARGET FROM SEED</h3><p>Choose a declared machine capability profile. Continuum regenerates geometry and proof while carrying the protected Seed forward; it does not learn hidden compensation or contact the machine.</p><div class="oneFields" style="margin-top:7px"><div class="oneField full"><label>NEW DECLARED TARGET</label><select id="oneRetargetMachine"><option value="printer-one">PRINTER ONE · PROVISIONAL</option><option value="compact-printer">COMPACT PRINTER · PROVISIONAL</option></select></div></div></div>
        <div class="oneCard warn"><h3>RETURN IS A FIRST-CLASS ACTION</h3><p>Reality can propose a reversible compensation branch. Protected Seed intent remains visible and modeled truth is not rewritten by observation.</p></div>`,
      footer: `<div class="oneActions"><button class="oneButton" data-one-stage-next="seed" type="button">RETURN TO SEED</button><button class="oneButton primary" id="oneRetarget" type="button">RETARGET + SHOW RIPPLE</button></div>`
    };
  }

  function stageView() {
    if (stage === "ripple") return renderRipple();
    if (stage === "proof") return renderProof();
    if (stage === "make") return renderMake();
    if (stage === "reality") return renderReality();
    if (stage === "time") return renderTime();
    return renderSeed();
  }

  function renderRight() {
    if (!status) return;
    const view = stageView();
    const index = STAGES.indexOf(stage);
    byId("oneStageIndex").textContent = String(index + 1).padStart(2, "0");
    byId("oneStageKicker").textContent = view.kicker;
    byId("oneStageTitle").textContent = STAGE_LABELS[stage];
    byId("oneStageLead").textContent = view.lead;
    byId("oneRightBody").innerHTML = view.body;
    byId("oneRightFooter").innerHTML = view.footer;
    bindRight();
  }

  function bindRight() {
    document.querySelectorAll("[data-one-stage-next]").forEach(button => button.addEventListener("click", () => { stage = button.dataset.oneStageNext; render(); }));
    byId("onePrepare")?.addEventListener("click", () => prepare(collectSeedPayload()));
    byId("oneProve")?.addEventListener("click", prove);
    byId("oneApprove")?.addEventListener("click", approve);
    byId("oneExport")?.addEventListener("click", exportPackage);
    byId("oneRecordReality")?.addEventListener("click", recordReality);
    byId("oneRetarget")?.addEventListener("click", () => {
      const target = String(fieldValue("oneRetargetMachine", "printer-one"));
      prepare(basePayload({ from_seed: true, machine_profile_id: target }));
    });
    document.querySelectorAll("[data-one-reconcile]").forEach(button => button.addEventListener("click", () => reconcile(button.dataset.oneReconcile)));
  }

  function render() {
    if (!status) return;
    renderStages();
    renderLeft();
    renderRight();
    renderViewportLabels();
  }

  function meshFromTriangles(triangles) {
    const positions = [], normals = [], indices = [];
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    triangles.forEach(triangle => {
      const a = triangle[0], b = triangle[1], c = triangle[2];
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const cross = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
      const length = Math.hypot(cross[0], cross[1], cross[2]) || 1;
      const normal = cross.map(value => value / length);
      triangle.forEach(point => {
        const index = positions.length / 3;
        positions.push(point[0], point[1], point[2]);
        normals.push(normal[0], normal[1], normal[2]);
        indices.push(index);
        for (let axis = 0; axis < 3; axis += 1) { min[axis] = Math.min(min[axis], point[axis]); max[axis] = Math.max(max[axis], point[axis]); }
      });
    });
    return { positions, normals, indices, bounds: { min, max } };
  }

  function renderModel() {
    if (!ENGINE || !global.ContinuumCreatorAPI || !status) return;
    try {
      const config = ENGINE.normalizeConfig(Object.assign({}, currentParameters(), {
        project_id: PROJECT_ID,
        branch_id: status.selected_branch_id,
        revision_id: status.selected_revision_id || "working-preview",
        artifact_timestamp: currentParameters().artifact_timestamp || new Date().toISOString(),
        machine_profile_id: currentParameters().machine_profile_id || "printer-one"
      }));
      const generated = ENGINE.generateGeometry(config);
      previewProof = ENGINE.calculateProof(config, generated);
      const color = status.selected_branch_id === "reinforced" ? [0.52, 0.63, 0.37, 1] : status.selected_branch_id === "low-profile" ? [0.28, 0.56, 0.62, 1] : [0.24, 0.66, 0.54, 1];
      global.ContinuumCreatorAPI.viewport()?.setCustomMesh(meshFromTriangles(generated.triangles), {
        semanticId: "continuum-one.adaptive-mount",
        label: "Adaptive Mount · " + pretty(status.selected_branch_id),
        color: color,
        metadata: { engine_version: ENGINE.ENGINE_VERSION, truth: "calculated geometry", physical_fit: "unverified" }
      });
      global.ContinuumCreatorAPI.viewport()?.fit?.();
    } catch (error) {
      notify("Adaptive Mount model preview failed: " + error.message, true);
    }
  }

  function renderViewportLabels() {
    if (!status) return;
    const proof = status.latest_validation || previewProof;
    const badge = byId("oneViewportBadge");
    if (badge) badge.textContent = `${pretty(status.selected_branch_id)} · ${proof?.metrics?.triangle_count || "—"} TRIANGLES · PHYSICAL FIT UNVERIFIED`;
  }

  async function refresh(options) {
    options = options || {};
    status = await request(`/api/sentra/continuum/one/projects/${encodeURIComponent(PROJECT_ID)}/status`);
    if (approvalToken && (approvalToken.proposalId !== status.latest_proposal?.id || approvalToken.artifactHash !== status.latest_proposal?.preview_artifact_hash)) approvalToken = null;
    render();
    if (options.model !== false) renderModel();
    return status;
  }

  async function withBusy(action, message) {
    if (busy) return;
    busy = true;
    document.querySelectorAll(".oneButton").forEach(button => button.disabled = true);
    try { await action(); if (message) notify(message); }
    catch (error) { notify(error.message, true); }
    finally { busy = false; render(); }
  }

  async function selectBranch(branchId) {
    await withBusy(async () => {
      await request(`/api/sentra/continuum/one/projects/${encodeURIComponent(PROJECT_ID)}/branches/select`, { method: "POST", body: { branch_id: branchId } });
      approvalToken = null;
      await refresh();
    }, `Selected the ${pretty(branchId)} branch. The prior branch remains intact.`);
  }

  async function prepare(payload) {
    await withBusy(async () => {
      const result = await request(`/api/sentra/continuum/one/projects/${encodeURIComponent(PROJECT_ID)}/prepare`, { method: "POST", body: payload });
      preparedPackage = result.package;
      previewProof = result.proof_preview;
      approvalToken = null;
      stage = "ripple";
      await refresh();
    }, "A new exact build package was prepared. No saved revision or hardware was silently replaced.");
  }

  async function prove() {
    if (!status?.latest_proposal) return;
    await withBusy(async () => {
      await request(`/api/sentra/continuum/one/projects/${encodeURIComponent(PROJECT_ID)}/proposals/${encodeURIComponent(status.latest_proposal.id)}/prove`, { method: "POST", body: {} });
      stage = "proof";
      await refresh({ model: false });
    }, "Deterministic Proof reproduced and verified the exact artifact bytes.");
  }

  async function approve() {
    const proposal = status?.latest_proposal;
    if (!proposal) return;
    if (!byId("oneApproveCheck")?.checked) { notify("Review the exact artifact hash and check the scoped-approval confirmation first.", true); return; }
    await withBusy(async () => {
      const result = await request(`/api/sentra/continuum/one/projects/${encodeURIComponent(PROJECT_ID)}/proposals/${encodeURIComponent(proposal.id)}/approve`, {
        method: "POST",
        body: { confirm_exact_artifact: true, artifact_hash: proposal.preview_artifact_hash }
      });
      approvalToken = { token: result.token, proposalId: proposal.id, artifactHash: proposal.preview_artifact_hash, expiresAt: result.approval.expires_at };
      await refresh({ model: false });
    }, "One-use approval issued for the exact local build package. It has no hardware authority.");
  }

  async function exportPackage() {
    const proposal = status?.latest_proposal;
    if (!proposal || !approvalToken) return;
    await withBusy(async () => {
      const result = await request(`/api/sentra/continuum/one/projects/${encodeURIComponent(PROJECT_ID)}/proposals/${encodeURIComponent(proposal.id)}/export`, {
        method: "POST",
        body: { token: approvalToken.token, confirm_local_export: true }
      });
      approvalToken = null;
      await refresh({ model: false });
      const anchor = document.createElement("a");
      anchor.href = result.download_path;
      anchor.download = result.build_artifact?.name || "continuum-one-adaptive-mount.continuum-build.zip";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      stage = "reality";
    }, "Approved local package exported. No upload or printer command was sent.");
  }

  async function recordReality() {
    const proposal = status?.latest_proposal;
    if (!proposal) return;
    const railRaw = String(fieldValue("oneRealityRail", "")).trim();
    const lidRaw = String(fieldValue("oneRealityLid", "")).trim();
    const fit = String(fieldValue("oneRealityFit", "")).trim();
    const notes = String(fieldValue("oneRealityNotes", "")).trim();
    if (!railRaw && !lidRaw && !fit && !notes) { notify("Enter at least one measured value or supervised fit observation.", true); return; }
    await withBusy(async () => {
      await request(`/api/sentra/continuum/one/projects/${encodeURIComponent(PROJECT_ID)}/reality`, {
        method: "POST",
        body: {
          proposal_id: proposal.id,
          rail_diameter_mm: railRaw ? Number(railRaw) : null,
          lid_clearance_mm: lidRaw ? Number(lidRaw) : null,
          fit_state: fit,
          notes: notes
        }
      });
      await refresh({ model: false });
    }, "Reality evidence was appended beside modeled truth and bound to the exact artifact.");
  }

  async function reconcile(issueId) {
    await withBusy(async () => {
      await request(`/api/sentra/continuum/one/projects/${encodeURIComponent(PROJECT_ID)}/reconcile/${encodeURIComponent(issueId)}`, {
        method: "POST",
        body: { proposal_id: status?.latest_proposal?.id || null }
      });
      await refresh({ model: false });
    }, "A project-only reversible reconciliation patch was proposed. Nothing was silently learned or overwritten.");
  }

  function waitForCreator(timeout) {
    const started = Date.now();
    return new Promise((resolve, reject) => {
      const check = () => {
        if (global.ContinuumCreatorAPI?.viewport?.()) return resolve(global.ContinuumCreatorAPI);
        if (Date.now() - started > timeout) return reject(new Error("Continuum's 3D workspace did not become ready."));
        setTimeout(check, 80);
      };
      check();
    });
  }

  async function launch() {
    if (busy) return;
    try {
      const bootstrapped = await request("/api/sentra/continuum/one/bootstrap", { method: "POST", body: {} });
      if (String(BOOT.projectId || "") !== bootstrapped.project_id) {
        global.location.assign(`/continuum?project=${encodeURIComponent(bootstrapped.project_id)}&one=1`);
        return;
      }
      await waitForCreator(15000);
      createShell();
      byId("creatorHome")?.classList.add("closed");
      byId("creatorHome")?.setAttribute("aria-hidden", "true");
      document.body.classList.add("continuum-one-open");
      shell.hidden = false;
      await refresh();
      notify("Continuum One is open. The professional menus remain available above the continuous workspace.");
    } catch (error) { notify(error.message, true); }
  }

  function close() {
    if (!shell) return;
    shell.hidden = true;
    document.body.classList.remove("continuum-one-open");
    try { global.ContinuumCreatorAPI?.viewport?.()?.restoreParametricScene?.(currentParameters()); } catch (_) {}
    notify("Returned to the standard professional workspace. Continuum One history remains intact.");
  }

  function start() {
    injectStyles();
    injectLauncher();
    createShell();
    const menuTimer = setInterval(() => {
      menuInstallAttempts += 1;
      if (installMenuEntry() || menuInstallAttempts > 80) clearInterval(menuTimer);
    }, 100);
    const query = new URLSearchParams(global.location.search);
    if (query.get("one") === "1" && String(BOOT.projectId || "") === PROJECT_ID) setTimeout(launch, 100);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})(window);
