"use strict";
// Continuum design system: the last styling layer, loaded after every studio.
// It fixes the shell so the whole app works on laptop screens (from about
// 1100×680) up to large monitors at a readable type scale (UI text ≥ 11 px):
//   - top bar that never overflows (lower-priority items collapse first)
//   - a scrollable menu bar
//   - an icon tool rail with real tooltips (labels stay for screen readers)
//   - a workspace grid whose inspector narrows, then hides, on small screens
//   - compact viewport overlays on short screens
(function continuumDesignSystem(global) {
  const doc = global.document;
  if (!doc) return;
  const css = `
:root{--ds-text:12px;--ds-small:11px;--ds-rail:46px;--ds-inspector:clamp(270px,23vw,330px)}
/* ---------- Top bar ---------- */
.app{grid-template-rows:48px minmax(0,1fr)!important}
.app.continuumMenusReady{grid-template-rows:auto minmax(0,1fr)!important}
.topbar{display:flex!important;flex-wrap:wrap!important;align-items:center;gap:8px!important;padding:0 10px!important;min-width:0;overflow:visible}
.topbar>.brand{flex:0 0 auto;min-width:0!important;height:48px}
.topbar>.brand span{font-size:11.5px!important;white-space:nowrap}
.topbar>.creationFlow{flex:1 1 auto;min-width:0;overflow:hidden;display:flex;flex-wrap:nowrap;gap:10px;height:48px;align-items:center}
.topbar>.creationFlow .flowStep{white-space:nowrap}
.topbar>.topStatus,.topbar>[class*="Top"],.topbar>.topActions{flex:0 0 auto;display:flex;align-items:center;gap:6px;min-width:0;height:48px}
.topbar>.continuumStudioMenuBar{flex:1 0 100%;order:10;margin:0 -10px;width:calc(100% + 20px)}
.topbar button,.topbar .runtimeBadge{white-space:nowrap}
@media(max-width:1500px){.topbar>.creationFlow .flowStep{font-size:0!important;gap:0}.topbar>.creationFlow .flowStep .flowDot{width:7px;height:7px}.topbar>.creationFlow{gap:6px;justify-content:center}}
@media(max-width:1400px){#runtimeBadge{display:none!important}}
@media(max-width:1250px){.topbar>.creationFlow{display:none!important}.topbar>.brand span{display:none!important}}
@media(max-width:1100px){#advancedOpen,.topProjectButton strong{display:none!important}}
/* ---------- Menu bar ---------- */
.continuumStudioMenuBar{min-width:0}
.continuumStudioMenuBar .csm-menus{min-width:0;overflow-x:auto;overflow-y:visible;scrollbar-width:none;flex:1 1 auto}
.continuumStudioMenuBar .csm-menus::-webkit-scrollbar{display:none}
.continuumStudioMenuBar .csm-profile{flex:0 0 auto}
@media(max-width:1500px){.continuumStudioMenuBar .csm-capability{display:none!important}}
@media(max-width:1250px){.continuumStudioMenuBar .csm-profileLabel{display:none!important}}
/* Open dropdowns escape the scrolling strip (positioned by script). */
.continuumStudioMenuBar .csm-menu.open>.csm-menuPanel.dsFixed{position:fixed!important}
/* ---------- Workspace grid ---------- */
.workspace{grid-template-columns:var(--ds-rail) minmax(0,1fr) var(--ds-inspector)!important;gap:6px!important;padding:6px!important;min-height:0}
@media(max-width:1000px){.workspace{grid-template-columns:var(--ds-rail) minmax(0,1fr)!important}.workspace>.inspector{display:none!important}}
/* ---------- Tool rail: icons with tooltips ---------- */
.toolRail{width:var(--ds-rail)!important;padding:4px 3px!important;gap:2px!important;overflow-y:auto!important;overflow-x:hidden!important;scrollbar-width:thin;scrollbar-color:rgb(var(--line-rgb)) transparent;align-items:center}
.toolRail .toolButton{width:38px!important;min-height:34px!important;height:34px!important;padding:0!important;display:grid!important;place-items:center;position:relative;flex:0 0 auto}
.toolRail .toolButton .toolIcon{font-size:16px!important;line-height:1}
.toolRail .toolButton .toolText{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip:rect(0 0 0 0)!important;white-space:nowrap!important}
.toolRail .toolDivider{flex:0 0 auto;width:26px;margin:3px 0}
.dsTooltip{position:fixed;z-index:5000;pointer-events:none;padding:5px 8px;border-radius:5px;background:rgb(var(--bg1-rgb));border:1px solid rgb(var(--accent-rgb) / 0.45);color:var(--text);font:600 12px/1.3 var(--font);box-shadow:0 8px 24px rgba(0,0,0,.5);max-width:280px;opacity:0;transition:opacity .08s}
.dsTooltip.show{opacity:1}
.dsTooltip small{display:block;font-weight:400;color:var(--soft);font-size:11.5px;margin-top:2px}
/* ---------- Stage header ---------- */
.stageHeader{display:flex!important;flex-wrap:nowrap!important;gap:6px!important;min-width:0;align-items:center}
.stageHeader .commandBox{flex:1 1 260px;min-width:0}
.stageHeader .commandBox input{min-width:0}
.stageHeader .headerTools{flex:0 0 auto}
.stageHeader .projectIdentity{flex:0 1 220px;min-width:0;overflow:hidden}
.stageHeader .projectIdentity strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media(max-width:1250px){.stageHeader .projectIdentity span{display:none}}
@media(max-width:1100px){.stageHeader .projectIdentity{display:none!important}}
/* ---------- Viewport overlays and action dock ---------- */
.viewportHelp{max-width:calc(100% - 300px)}
/* Mode hint sits under the chips row when the viewport is narrow. */
@media(max-width:1450px){#toolHint{top:44px!important;max-width:calc(100% - 24px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
@media(max-height:820px){.viewportHelp{display:none!important}}
@media(max-height:760px){#selectionCallout{display:none!important}}
.actionDock{display:flex!important;flex-wrap:wrap;gap:6px 10px!important;align-items:center;min-width:0}
.actionDock .changeSummary{flex:1 1 240px;min-width:0}
.actionDock .changeSummary span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.actionDock .guidedActions{flex:0 1 auto;display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}
/* ---------- Inspector ---------- */
.workspace>.inspector{min-width:0}
.inspector input[type=number],.inspector input[type=text]{min-width:0}
/* ---------- Floating panels stay on screen ---------- */
.floatingToolPanel{max-width:calc(100vw - 80px);max-height:calc(100vh - 110px)}
/* ---------- Drawing studio: tool labels fit their buttons ---------- */
.drawingTool span{font-size:11.5px!important}
.drawingBody{grid-template-columns:96px minmax(200px,230px) minmax(320px,1fr) minmax(230px,270px)!important}
@media(max-width:1200px){.drawingBody{grid-template-columns:52px minmax(190px,210px) minmax(300px,1fr) minmax(220px,250px)!important}.drawingTool{width:40px!important;grid-template-columns:1fr!important;justify-items:center!important}.drawingTool span{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip:rect(0 0 0 0)!important}.drawingToolRail .drawingToolSection,.drawingToolRail .drawingToolGroupLabel{display:none!important}}
.drawingCursor{max-width:calc(100% - 360px);overflow:hidden;flex-wrap:nowrap}
.drawingCursor .drawingChip{white-space:nowrap}
@media(max-width:1300px){.drawingCursor{display:none!important}}
/* One zoom bar: the quick-nav pill duplicated FIT / 100% / CENTER. */
.drawingQuickNav{display:none!important}
.drawingZoom{max-width:calc(100% - 24px);flex-wrap:nowrap}
.drawingZoom button{min-width:28px;width:auto!important;padding:0 7px!important;font-size:11.5px!important}
.drawingZoom span{font-size:11.5px!important}
@media(max-width:1300px){.drawingZoom input[type=range]{width:70px!important}}
.drawingCanvasHelp{white-space:nowrap}
@media(max-width:1400px){.drawingCanvasHelp{display:none!important}}
`;
  function inject() {
    if (doc.getElementById("continuumDesignSystem")) return;
    const style = doc.createElement("style");
    style.id = "continuumDesignSystem";
    style.textContent = css;
    // Last in <head> so it wins over earlier layers of equal specificity.
    doc.head.appendChild(style);
  }

  // Tooltips for icon-only controls (tool rail, drawing rail): label from the
  // button's text, detail from its title.
  let tip = null, timer = 0;
  function showTip(button) {
    const label = (button.querySelector(".toolText")?.textContent || button.querySelector("span:not(.toolIcon)")?.textContent || "").trim();
    const detail = button.dataset.dsTitle || button.getAttribute("title") || "";
    if (!label && !detail) return;
    if (button.hasAttribute("title")) { button.dataset.dsTitle = button.getAttribute("title"); button.removeAttribute("title"); }
    if (!button.getAttribute("aria-label") && label) button.setAttribute("aria-label", label);
    if (!tip) { tip = doc.createElement("div"); tip.className = "dsTooltip"; doc.body.appendChild(tip); }
    tip.innerHTML = "";
    const strong = doc.createElement("strong"); strong.textContent = label || detail; tip.appendChild(strong);
    if (label && button.dataset.dsTitle) { const small = doc.createElement("small"); small.textContent = button.dataset.dsTitle; tip.appendChild(small); }
    const r = button.getBoundingClientRect();
    tip.style.left = Math.round(r.right + 8) + "px";
    tip.style.top = Math.round(Math.max(4, Math.min(global.innerHeight - 60, r.top + r.height / 2 - 14))) + "px";
    tip.classList.add("show");
  }
  function hideTip() { global.clearTimeout(timer); tip?.classList.remove("show"); }
  function railButton(target) {
    if (global.ContinuumToolTips) return null; // tool-tips.js covers every studio
    const b = target?.closest?.(".toolRail .toolButton, .drawingToolRail .drawingTool");
    if (!b) return null;
    if (b.matches(".drawingTool") && global.innerWidth > 1200) return null; // labels visible
    return b;
  }
  // Menu dropdowns live inside a horizontally scrolling strip; pin the open
  // one to its label in viewport coordinates so it is never clipped.
  function placeMenus() {
    doc.querySelectorAll(".continuumStudioMenuBar .csm-menu.open>.csm-menuPanel").forEach(panel => {
      const label = panel.parentElement.querySelector(".csm-menuLabel"); if (!label) return;
      const r = label.getBoundingClientRect();
      panel.classList.add("dsFixed");
      const width = Math.max(224, panel.offsetWidth || 224);
      panel.style.left = Math.round(Math.max(4, Math.min(global.innerWidth - width - 4, r.left))) + "px";
      panel.style.top = Math.round(r.bottom + 2) + "px";
      panel.style.maxHeight = Math.max(160, global.innerHeight - r.bottom - 12) + "px";
    });
  }
  function boot() {
    inject();
    new MutationObserver(records => { if (records.some(r => r.target.classList?.contains("csm-menu"))) placeMenus(); }).observe(doc.documentElement, { subtree: true, attributes: true, attributeFilter: ["class"] });
    global.addEventListener("resize", placeMenus);
    doc.addEventListener("pointerover", e => { const b = railButton(e.target); if (!b) return; global.clearTimeout(timer); timer = global.setTimeout(() => showTip(b), 250); });
    doc.addEventListener("pointerout", e => { if (railButton(e.target) && !railButton(e.relatedTarget)) hideTip(); });
    doc.addEventListener("focusin", e => { const b = railButton(e.target); if (b) showTip(b); });
    doc.addEventListener("focusout", hideTip);
    doc.addEventListener("pointerdown", hideTip, true);
    // Label every rail button for assistive technology up front.
    const label = () => doc.querySelectorAll(".toolRail .toolButton").forEach(b => { const t = b.querySelector(".toolText")?.textContent?.trim(); if (t && !b.getAttribute("aria-label")) b.setAttribute("aria-label", t); });
    label(); global.setTimeout(label, 1500);
    // Move PANELS from the removed quick-nav pill into the zoom bar.
    const mergeZoom = () => { const zoom = doc.querySelector(".drawingZoom"), panels = doc.getElementById("drawingQuickPanels"); if (!zoom || !panels || doc.getElementById("dsDrawingPanels")) return; const b = doc.createElement("button"); b.type = "button"; b.id = "dsDrawingPanels"; b.textContent = "PANELS"; b.title = "Show or hide the side panels"; b.addEventListener("click", () => panels.click()); zoom.appendChild(b); };
    mergeZoom(); global.setTimeout(mergeZoom, 1500);
  }
  global.ContinuumDesignSystem = { version: "1.0.0", css };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot, { once: true }); else boot();
})(typeof window !== "undefined" ? window : globalThis);
