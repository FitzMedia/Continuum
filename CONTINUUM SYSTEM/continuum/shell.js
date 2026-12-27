"use strict";
/*
 * Continuum shell: one header with studio tabs, a Sentra button and a "More" menu.
 *
 * Loaded last. It only rearranges existing controls; every original button keeps
 * its id and handler, so menus, shortcuts, Sentra and tests that call them still work.
 * Controls moved off screen remain reachable from the menus.
 */
(function () {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const STUDIOS = [
    { id: "home", label: "Home", open: () => click("#toolHome") },
    { id: "model", label: "Model", open: () => {} },
    { id: "draw", label: "Draw", open: () => click("#toolDrawing") },
    { id: "sketch", label: "Sketch", open: () => click("#toolSketch") },
    { id: "blueprint", label: "Blueprint", open: () => click("#toolBlueprint") },
    { id: "scan", label: "Scan", open: () => click("#toolScan") },
    { id: "forge", label: "Image Forge", open: () => click("#toolImage3D") }
  ];

  // Full-screen surfaces, checked in order: the first one open is the active tab.
  const SURFACES = [
    { tab: "forge", root: "#imageForgePanel", close: "#imageForgeClose" },
    { tab: "draw", root: "#drawingStudio", close: "#drawingClose" },
    { tab: "blueprint", root: "#blueprintStudio", close: "#blueprintClose" },
    { tab: "scan", root: "#scanStudio", close: "#scanClose" },
    { tab: "sketch", root: "#sketchStudio", close: "#studioClose" }
  ];

  // Left-rail buttons that the tabs or the menus already cover. Hidden, not removed.
  const RAIL_MOVED = [
    "toolHome", "toolDrawing", "toolScan", "toolBlueprint", "toolImage3D",
    "toolExplode", "toolObjects", "toolFiles", "toolDuplicate", "toolDelete",
    "toolConstraints", "toolXray", "toolSnapshot"
  ];

  const CSS = `
:root{--shell-h:48px}
.topbar{z-index:200!important;position:relative}
.topbar>.creationFlow{display:none!important}
.topbar>.brand span{display:none!important}
.shellProject{display:flex;align-items:center;gap:6px;max-width:220px;height:30px;padding:0 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--text);font:600 13px/1 var(--font);cursor:pointer}
.shellProject:hover{border-color:var(--line2,rgb(var(--line2-rgb)));background:rgba(255,255,255,.03)}
.shellProject b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.shellProject i{font-style:normal;color:var(--muted);font-size:11.5px}
.shellTabs{flex:1 1 auto;display:flex;align-items:stretch;justify-content:center;gap:2px;height:48px;min-width:0;overflow-x:auto;scrollbar-width:none}
.shellTabs::-webkit-scrollbar{display:none}
.shellTab{position:relative;flex:0 0 auto;padding:0 14px;border:0;background:transparent;color:var(--muted);font:600 13px/48px var(--font);letter-spacing:.01em;cursor:pointer;white-space:nowrap}
.shellTab:hover{color:var(--text)}
.shellTab[aria-selected="true"]{color:var(--text)}
.shellTab[aria-selected="true"]:after{content:"";position:absolute;left:12px;right:12px;bottom:0;height:2px;border-radius:2px;background:var(--signal,rgb(var(--accent-rgb)))}
.shellTab:focus-visible,.shellIconButton:focus-visible,.shellProject:focus-visible{outline:2px solid var(--signal,rgb(var(--accent-rgb)));outline-offset:-2px}
.topbar>.topStatus{gap:6px!important}
.topbar>.topStatus>*:not(#coreBadge):not(.shellMore):not(.shellFind){display:none!important}
#coreBadge.shellSentra{height:30px;display:flex;align-items:center;gap:7px;padding:0 12px;border-radius:8px;border:1px solid rgb(var(--accent-rgb) / 0.35);background:rgb(var(--accent-rgb) / 0.07);color:var(--text);font:600 13px/1 var(--font);letter-spacing:0;text-transform:none}
#coreBadge.shellSentra:before{content:"";width:7px;height:7px;border-radius:50%;background:var(--signal,rgb(var(--accent-rgb)));box-shadow:0 0 8px rgb(var(--accent-rgb) / 0.6)}
.shellMore{position:relative}
.shellIconButton{width:32px;height:30px;border:1px solid var(--line2,rgb(var(--line2-rgb)));border-radius:8px;background:transparent;color:var(--soft);font:700 16px/1 var(--font);cursor:pointer}
.shellIconButton:hover,.shellIconButton[aria-expanded="true"]{background:rgba(255,255,255,.05);color:var(--text)}
.shellMenu{position:absolute;right:0;top:36px;z-index:300;min-width:230px;padding:6px;border:1px solid var(--line2,rgb(var(--line2-rgb)));border-radius:10px;background:rgb(var(--bg1-rgb));box-shadow:0 18px 50px rgba(0,0,0,.55);display:none}
.shellMenu.open{display:block}
.shellMenu button{display:block;width:100%;padding:8px 10px;border:0;border-radius:6px;background:transparent;color:var(--text);font:500 13px/1.2 var(--font);text-align:left;cursor:pointer;letter-spacing:0;text-transform:none}
.shellMenu button:hover{background:rgb(var(--accent-rgb) / 0.09)}
.shellMenu hr{border:0;border-top:1px solid var(--line,rgb(var(--line-rgb)));margin:5px 2px}
.shellMenu .shellStatus{padding:6px 10px 4px;color:var(--muted);font:500 11.5px/1.45 var(--font)}
.shellMenu .shellStatus b{color:var(--soft);font-weight:600}

/* One studio at a time, always under the header. */
body.shell-surface .topbar.continuumMenusReady{height:var(--shell-h)!important;padding-bottom:0!important}
body.shell-surface .topbar>.continuumStudioMenuBar{display:none!important}
body.shell-surface .app.continuumMenusReady{grid-template-rows:var(--shell-h) minmax(0,1fr)!important}
.drawingStudio,.scanStudio,.blueprintStudio{top:var(--shell-h)!important}
body.shell-surface .sketchStudio{inset:var(--shell-h) 0 0 0!important;border-radius:0!important}
.imageForgePanel.open{top:var(--shell-h)!important;left:0!important;right:0!important;bottom:0!important;width:auto!important;height:auto!important;border-radius:0!important}
body.shell-home .creatorHome{inset:var(--shell-h) 0 0!important}
#imageForgeClose,#drawingClose,#scanClose,#blueprintClose{display:none!important}
/* The header already names the app and the studio; drop each studio's own logo block and window buttons. */
.drawingBrand,.scanIdentity,.blueprintIdentity,.imageForgeHeaderMark,.imageForgeHeaderText span{display:none!important}
#imageForgeModeToggle,#imageForgeMinimize,#imageForgeMaximize{display:none!important}
#imageForgeWindowHandle{cursor:default!important}

/* Left rail: only this studio's tools. */
${RAIL_MOVED.map(id => `#${id}`).join(",")}{display:none!important}
.toolRail>.toolDivider:first-of-type{display:none!important}

/* Canvas: one hint, one selection card, plain view buttons. */
.viewportTopLeft .viewportChip.signal,#viewLabel{display:none!important}
.viewControls button.shellActive{color:var(--signal,rgb(var(--accent-rgb)))!important;border-color:rgb(var(--accent-rgb) / 0.45)!important}
.viewportHelp{display:none!important}
.viewportWrap.shell-help .viewportHelp{display:block!important}
.shellHelpToggle{position:absolute;left:12px;bottom:12px;z-index:6;width:28px;height:28px;border:1px solid var(--line2,rgb(var(--line2-rgb)));border-radius:50%;background:rgb(var(--bg0-rgb) / 0.85);color:var(--soft);font:700 13px/1 var(--font);cursor:pointer}
.viewportWrap.shell-help .shellHelpToggle{left:auto;right:12px}
@media(min-width:901px){#selectionCallout{display:none!important}}
.inspectorFooter{display:none!important}
.stageHeader>.projectIdentity{display:none!important}

/* Home: new project, recent projects, open a studio, drop a file. */
.productHubIdentity,.productHubProject,.hubNav,.currentCreationStrip,.hubContextTitle,.hubContextLead,.truthLensList,.hubBoundary,.homeChoice .workspaceState{display:none!important}
.productHubHeader{justify-content:flex-end!important}
.productHubGrid{grid-template-columns:minmax(0,1fr) 300px!important}
.intakeReport:has(.intakeEmpty){display:none!important}
.universalIntake:has(.intakeEmpty){grid-template-columns:1fr!important}
.hubContext{padding-top:22px!important}
/* Draw: icon tool palette (names and shortcuts are in the tooltips). */
.drawingBody{grid-template-columns:84px minmax(200px,230px) minmax(320px,1fr) minmax(230px,270px)!important}
.drawingToolRail{display:grid!important;grid-template-columns:34px 34px;grid-auto-rows:34px;gap:4px!important;align-content:start;justify-content:center;padding:8px 4px!important}
.drawingToolRail>:not(.drawingTool){display:none!important}
.drawingToolRail .drawingTool{width:34px!important;min-height:34px!important;height:34px;padding:0!important;grid-template-columns:1fr!important;justify-items:center!important;align-items:center!important}
.drawingToolRail .drawingTool i{font-size:15px;font-style:normal}
.drawingToolRail .drawingTool span{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip:rect(0 0 0 0)!important}
/* Draw: one Export menu instead of five buttons. */
#drawingExportProject,#drawingExportSvg,#drawingExportPng,#drawingExportJpg,#drawingExportWebp{display:none!important}
.shellExportWrap{position:relative;display:inline-flex}
.shellExportMenu{position:absolute;top:calc(100% + 4px);right:0;z-index:400;min-width:200px;padding:5px;border:1px solid rgb(var(--line2-rgb));border-radius:9px;background:rgb(var(--bg1-rgb));box-shadow:0 16px 40px rgba(0,0,0,.55);display:none}
.shellExportMenu.open{display:block}
.shellExportMenu button{display:block!important;width:100%;height:auto!important;padding:7px 10px!important;border:0!important;border-radius:6px!important;background:transparent!important;color:var(--text)!important;font:500 12.5px/1.2 var(--font)!important;letter-spacing:0!important;text-align:left!important;text-transform:none!important}
.shellExportMenu button:hover{background:rgb(var(--accent-rgb) / 0.1)!important}
.shellExportMenu small{color:var(--muted);margin-left:6px}
#drawingPopOut.shellIcon{font-size:14px!important;padding:0 10px!important}
/* Draw: navigator off by default (Window › Navigator), and out of the canvas corner. */
.drawingStudio .drawingNavigator{left:auto!important;top:auto!important;right:24px!important;bottom:52px!important}
.drawingCanvasScrollLabel{display:none!important}
/* Draw: collapsible panel sections. */
.shellSectionHead{cursor:pointer;user-select:none;display:flex!important;align-items:center;gap:6px}
.shellSectionHead:before{content:"▾";font-size:11.5px;color:var(--muted);transition:transform .12s}
.shellSectionHead.collapsed:before{transform:rotate(-90deg)}
.shellCollapsed{display:none!important}
`;

  function click(selector) {
    const element = $(selector);
    if (element) element.click();
  }

  function isOpen(selector) {
    const element = $(selector);
    return Boolean(element && element.classList.contains("open"));
  }

  function homeOpen() {
    const home = $("#creatorHome");
    return Boolean(home && !home.classList.contains("closed") && home.getAttribute("aria-hidden") !== "true");
  }

  function activeTab() {
    if (homeOpen()) return "home";
    for (const surface of SURFACES) if (isOpen(surface.root)) return surface.tab;
    const sketchTool = $("#toolSketch");
    if (sketchTool && sketchTool.classList.contains("active")) return "sketch";
    return "model";
  }

  function closeEverything() {
    for (const surface of SURFACES) if (isOpen(surface.root)) click(surface.close);
    if (homeOpen()) click("#homeClose");
    if ($("#toolSketch")?.classList.contains("active")) click("#toolSelect");
  }

  function selectTab(id) {
    if (activeTab() === id) return;
    const studio = STUDIOS.find(entry => entry.id === id);
    if (!studio) return;
    closeEverything();
    studio.open();
    sync();
  }

  let lastTab = null;
  function sync() {
    const tab = activeTab();
    document.body.classList.toggle("shell-surface", tab !== "model");
    document.body.classList.toggle("shell-home", tab === "home");
    document.body.dataset.activeStudio = tab;
    if (tab === lastTab) return;
    lastTab = tab;
    $$(".shellTab").forEach(button => {
      const selected = button.dataset.studioTab === tab;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    // Let canvases resize to the new header height.
    window.dispatchEvent(new Event("resize"));
  }

  function buildTabs(topbar) {
    const nav = document.createElement("nav");
    nav.className = "shellTabs";
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-label", "Studios");
    for (const studio of STUDIOS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "shellTab";
      button.setAttribute("role", "tab");
      button.dataset.studioTab = studio.id;
      button.textContent = studio.label;
      button.addEventListener("click", () => selectTab(studio.id));
      nav.appendChild(button);
    }
    nav.addEventListener("keydown", event => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      const tabs = $$(".shellTab", nav);
      const index = tabs.indexOf(document.activeElement);
      if (index < 0) return;
      const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      next.focus();
      next.click();
      event.preventDefault();
    });
    const flow = $(".creationFlow", topbar);
    if (flow) flow.replaceWith(nav);
    else topbar.insertBefore(nav, $(".topStatus", topbar));
  }

  function buildProjectButton(topbar) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "shellProject";
    button.title = "Projects";
    button.innerHTML = "<b></b><i>▾</i>";
    button.addEventListener("click", () => click("#projectMenuOpen"));
    $(".brand", topbar)?.insertAdjacentElement("afterend", button);
    const label = $("b", button);
    const update = () => { label.textContent = $("#projectName")?.textContent?.trim() || "Untitled project"; };
    update();
    const source = $("#projectName");
    if (source) new MutationObserver(update).observe(source, { childList: true, characterData: true, subtree: true });
  }

  function buildMoreMenu(status) {
    const wrap = document.createElement("div");
    wrap.className = "shellMore";
    wrap.innerHTML = `<button class="shellIconButton" type="button" aria-haspopup="menu" aria-expanded="false" title="More" aria-label="More">⋯</button><div class="shellMenu" role="menu"></div>`;
    const toggle = $("button", wrap);
    const menu = $(".shellMenu", wrap);
    const items = [
      ["Projects…", "#projectMenuOpen"],
      ["Workspace layout…", "#continuumWorkspaceButton"],
      ["Continuum One…", "#continuumOneOpen"],
      ["Project details…", "#advancedOpen"],
      null,
      ["Keyboard shortcuts…", '[data-scene-command="shortcut-editor"]'],
      ["Preferences…", '[data-scene-command="preferences"]']
    ];
    const render = () => {
      menu.innerHTML = "";
      for (const item of items) {
        if (!item) { menu.appendChild(document.createElement("hr")); continue; }
        const [label, selector] = item;
        if (!$(selector)) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("role", "menuitem");
        button.textContent = label;
        button.addEventListener("click", () => { close(); click(selector); });
        menu.appendChild(button);
      }
      const runtime = $("#runtimeBadge")?.textContent?.trim();
      const info = document.createElement("div");
      info.className = "shellStatus";
      info.innerHTML = `<hr><div>Continuum <b>v${(window.CONTINUUM_BOOT && window.CONTINUUM_BOOT.continuumVersion) || ""}</b></div><div>${runtime ? `Mode: <b>${runtime.toLowerCase()}</b>` : ""}</div><div>Projects and history are saved on this computer.</div>`;
      menu.appendChild(info);
    };
    const close = () => { menu.classList.remove("open"); toggle.setAttribute("aria-expanded", "false"); };
    toggle.addEventListener("click", event => {
      event.stopPropagation();
      const opening = !menu.classList.contains("open");
      if (opening) render();
      menu.classList.toggle("open", opening);
      toggle.setAttribute("aria-expanded", String(opening));
    });
    document.addEventListener("click", event => { if (!wrap.contains(event.target)) close(); });
    document.addEventListener("keydown", event => { if (event.key === "Escape") close(); });
    status.appendChild(wrap);
  }

  function tidyCanvas() {
    const sentra = $("#coreBadge");
    if (sentra) {
      sentra.classList.add("shellSentra");
      sentra.textContent = "Sentra";
      // creator-app rewrites this label with connection status; keep the status as a tooltip.
      new MutationObserver(() => {
        const text = sentra.textContent.trim();
        if (text !== "Sentra") { sentra.title = `Sentra · ${text}`; sentra.textContent = "Sentra"; }
      }).observe(sentra, { childList: true, characterData: true, subtree: true });
    }

    const apply = $("#applyCommand");
    if (apply) apply.textContent = "Preview";
    const reset = $("#resetWorking");
    if (reset) reset.textContent = "Discard all changes";

    const lead = $(".creatorHomeLead");
    if (lead) lead.textContent = "Describe what you want to make, open a studio, or drop in a file to start from.";
    const surfaces = $(".hubSectionHead");
    if (surfaces) surfaces.innerHTML = "<h2>Open a studio</h2>";

    const wrap = $("#viewportWrap");
    if (wrap && !$(".shellHelpToggle", wrap)) {
      const help = document.createElement("button");
      help.type = "button";
      help.className = "shellHelpToggle";
      help.textContent = "?";
      help.title = "Mouse and keyboard controls";
      help.setAttribute("aria-label", "Show mouse and keyboard controls");
      help.addEventListener("click", () => wrap.classList.toggle("shell-help"));
      wrap.appendChild(help);
    }

    const viewLabel = $("#viewLabel");
    const markView = () => {
      const text = (viewLabel?.textContent || "").toLowerCase();
      $$(".viewControls [data-view]").forEach(button => {
        const view = button.dataset.view;
        const match = view === "iso" ? text.includes("iso") : text.includes(view);
        button.classList.toggle("shellActive", match);
      });
    };
    if (viewLabel) new MutationObserver(markView).observe(viewLabel, { childList: true, characterData: true, subtree: true });
    markView();
  }


  // ---------- Draw studio ----------
  const SECTION_KEY = "continuum.shell.drawSections";
  const DEFAULT_COLLAPSED = ["ADJUSTMENTS", "LAYER EFFECT", "TYPE", "CREATE 3D SOLID"];

  function readSections() {
    try { return JSON.parse(localStorage.getItem(SECTION_KEY) || "null"); } catch (_) { return null; }
  }

  function tidyDrawing() {
    const studio = $("#drawingStudio");
    if (!studio || studio.dataset.shellTidy) return Boolean(studio);
    studio.dataset.shellTidy = "1";

    // Export: one button with a short menu; the original buttons keep working behind it.
    const workspace = $("#drawingWorkspace", studio);
    if (workspace && !$("#shellDrawExport", studio)) {
      const wrap = document.createElement("span");
      wrap.className = "shellExportWrap";
      wrap.innerHTML = '<button id="shellDrawExport" type="button" aria-haspopup="menu" aria-expanded="false">EXPORT ▾</button><div class="shellExportMenu" role="menu"></div>';
      const toggle = $("#shellDrawExport", wrap);
      const menu = $(".shellExportMenu", wrap);
      const rows = [["PNG image", "#drawingExportPng"], ["JPG image", "#drawingExportJpg"], ["WebP image", "#drawingExportWebp"], ["SVG vector", "#drawingExportSvg"], ["Continuum project file", "#drawingExportProject"]];
      for (const [label, selector] of rows) {
        const item = document.createElement("button");
        item.type = "button";
        item.setAttribute("role", "menuitem");
        item.textContent = label;
        item.addEventListener("click", () => { menu.classList.remove("open"); toggle.setAttribute("aria-expanded", "false"); click(selector); });
        menu.appendChild(item);
      }
      toggle.addEventListener("click", event => {
        event.stopPropagation();
        const open = !menu.classList.contains("open");
        menu.classList.toggle("open", open);
        toggle.setAttribute("aria-expanded", String(open));
      });
      document.addEventListener("click", event => { if (!wrap.contains(event.target)) { menu.classList.remove("open"); toggle.setAttribute("aria-expanded", "false"); } });
      workspace.insertAdjacentElement("beforebegin", wrap);
    }
    const popOut = $("#drawingPopOut", studio);
    if (popOut) { popOut.textContent = "⧉"; popOut.classList.add("shellIcon"); popOut.setAttribute("aria-label", "Open in new window"); }

    // Navigator starts hidden; Window › Navigator brings it back.
    const nav = $("#drawingNavigator", studio);
    if (nav && !nav.dataset.shellInit) { nav.dataset.shellInit = "1"; nav.style.display = "none"; }

    // Right panel: each heading folds its section.
    const panel = $("#drawingRightPanel", studio);
    if (panel) {
      const saved = readSections();
      const state = saved || Object.fromEntries(DEFAULT_COLLAPSED.map(name => [name, true]));
      const keyOf = head => head.textContent.replace(/[▾·].*$/u, "").replace(/\s+/g, " ").trim().toUpperCase();
      const apply = () => {
        let collapsed = false;
        for (const child of Array.from(panel.children)) {
          if (child.matches("h3,h4")) {
            if (!child.classList.contains("shellSectionHead")) {
              child.classList.add("shellSectionHead");
              child.tabIndex = 0;
              child.setAttribute("role", "button");
              const toggle = () => { state[keyOf(child)] = !state[keyOf(child)]; try { localStorage.setItem(SECTION_KEY, JSON.stringify(state)); } catch (_) {} apply(); };
              child.addEventListener("click", toggle);
              child.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); } });
            }
            collapsed = Boolean(state[keyOf(child)]);
            child.classList.toggle("collapsed", collapsed);
            child.setAttribute("aria-expanded", String(!collapsed));
            continue;
          }
          if (child.classList.contains("drawingPanelHandle")) continue;
          child.classList.toggle("shellCollapsed", collapsed);
        }
      };
      apply();
      new MutationObserver(records => { if (records.some(record => record.addedNodes.length)) apply(); }).observe(panel, { childList: true });
    }
    return true;
  }

  function init() {
    const topbar = $(".topbar");
    const status = $(".topStatus");
    if (!topbar || !status || $(".shellTabs")) return;
    const style = document.createElement("style");
    style.id = "continuumShellStyle";
    style.textContent = CSS;
    document.head.appendChild(style);
    buildTabs(topbar);
    buildProjectButton(topbar);
    buildMoreMenu(status);
    tidyCanvas();
    tidyDrawing();
    sync();
    // Studios open from many places (menus, Sentra, shortcuts), so follow their state.
    const observer = new MutationObserver(sync);
    const watch = () => {
      for (const selector of ["#creatorHome", ...SURFACES.map(surface => surface.root), "#toolSketch"]) {
        const element = $(selector);
        if (element && !element.dataset.shellWatched) {
          element.dataset.shellWatched = "1";
          observer.observe(element, { attributes: true, attributeFilter: ["class", "aria-hidden"] });
        }
      }
    };
    watch();
    // Some studios build their panel lazily; pick them up when they appear.
    new MutationObserver(() => { watch(); tidyDrawing(); sync(); }).observe(document.body, { childList: true });
  }

  window.ContinuumShell = { selectTab, activeTab };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
