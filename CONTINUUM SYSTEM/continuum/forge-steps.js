"use strict";
/*
 * Image Forge as five steps: Load → Clean up → Line up → Parts → Build.
 *
 * Each step shows only the controls it needs. Nothing is removed: every
 * control keeps its id and handler, menus still reach all of them, and
 * using a control from another step (from a menu, Sentra or a shortcut)
 * jumps to that step so its result is visible.
 */
(function (global) {
  const doc = global.document;
  const $ = (selector, root = doc) => root.querySelector(selector);
  const $$ = (selector, root = doc) => Array.from(root.querySelectorAll(selector));
  const STEP_KEY = "continuum.forge.step";

  const STEPS = [
    { id: 1, label: "Load views", hint: "Add a front image. Back, side and top images make the 3D result more accurate." },
    { id: 2, label: "Clean up", hint: "Paint over mistakes so only the object is selected in each view." },
    { id: 3, label: "Line up", hint: "Move, scale or drag the yellow anchors until the views agree, then check them." },
    { id: 4, label: "Parts", hint: "Find the parts and how they connect. Mark any joints Continuum got wrong." },
    { id: 5, label: "Build", hint: "Choose how to build, check the result in 3D, then add it to your project." }
  ];

  // Which step owns each area of the panel. First match wins.
  const OWNERS = [
    [".imageForgeBrush", 2],
    [".forgeControlGrid > section:nth-of-type(1)", 2],
    [".forgeEvidenceToolbar > div:first-child", 2],
    ["#imageForgeAlignmentReport, #imageForgeEditActive, #imageForgeAlignViews", 3],
    [".forgeGuidanceToolbar > .forgeGuidanceTools:has(#imageForgeTeach)", 4],
    [".forgeGuidanceToolbar > :not(:has(#imageForgeTeach))", 3],
    ["#imageForgeReferenceEditor", 3],
    [".forgeControlGrid > section:nth-of-type(3)", 3],
    ["#imageForgeIdentifyEditor, #imageForgeConnectionEditor", 4],
    [".forgePassPanel, .forgeSegmentationPanel", 4],
    ["#imageForgeIntelligent", 4],
    [".forgeControlGrid > section:nth-of-type(4)", 5],
    ["#imageForgeGenerate, #imageForgeBuild3D, #imageForgeInspect3D, #imageForgeInspect3DFooter, #imageForgeCommit, #imageForgeExportStl, #imageForgeUncertainty", 5]
  ];

  const CSS = `
.forgeStepBar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:6px;padding:10px 12px;margin:0 0 10px;border-bottom:1px solid rgb(var(--line-rgb));background:rgb(var(--bg1-rgb))}
.forgeStepBar ol{display:flex;gap:4px;margin:0;padding:0;list-style:none}
.forgeStepBar button.forgeStep{display:flex;align-items:center;gap:8px;height:34px;padding:0 14px 0 8px;border:1px solid rgb(var(--line-rgb));border-radius:999px;background:rgb(var(--bg1-rgb));color:var(--soft);font:600 13px/1 var(--font);letter-spacing:0;text-transform:none;cursor:pointer}
.forgeStepBar button.forgeStep b{display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:rgb(var(--bg3-rgb));color:var(--text);font-size:12px}
.forgeStepBar button.forgeStep:hover{color:var(--text);border-color:rgb(var(--line2-rgb))}
.forgeStepBar button.forgeStep[aria-current="step"]{color:var(--text);border-color:rgb(var(--accent-rgb) / 0.6);background:rgb(var(--accent-rgb) / 0.09)}
.forgeStepBar button.forgeStep[aria-current="step"] b{background:var(--signal,rgb(var(--accent-rgb)));color:var(--on-accent)}
.forgeStepBar button.forgeStep.done b{background:rgb(var(--line-rgb));color:var(--text)}
.forgeStepBar button.forgeStep.done b:after{content:"✓"}
.forgeStepBar button.forgeStep.done b span{display:none}
.forgeStepHint{flex:1;min-width:0;margin-left:10px;color:var(--soft);font:500 13px/1.35 var(--font)}
.forgeStepNav{display:flex;gap:6px}
.forgeStepNav button{height:34px;padding:0 14px;border-radius:8px;border:1px solid rgb(var(--line2-rgb));background:transparent;color:var(--text);font:600 13px/1 var(--font);letter-spacing:0;text-transform:none;cursor:pointer}
.forgeStepNav button.primary{border-color:transparent;background:var(--signal,rgb(var(--accent-rgb)));color:var(--on-accent)}
.forgeStepNav button:disabled{opacity:.35;cursor:default}
.forgeStepHidden{display:none!important}
/* Step controls sit above the images; detail panels below them. */
#imageForgePanel[data-forge-step] .imageForgeScroll{display:flex!important;flex-direction:column}
#imageForgePanel[data-forge-step] .imageForgeScroll>*{order:0;flex:0 0 auto}
#imageForgePanel[data-forge-step] .imageViewGrid{order:1}
#imageForgePanel[data-forge-step] .forgeControlGrid{order:2}
#imageForgePanel .imageForgeBrush{display:flex!important;flex-wrap:wrap;align-items:center;gap:6px!important;padding:8px 10px!important}
#imageForgePanel .imageForgeBrush .brushSpacer{flex:1 1 12px}
#imageForgePanel .imageForgeBrush label{margin-left:4px;white-space:nowrap}
#imageForgePanel .imageForgeBrush input{width:70px!important;flex:0 0 70px;height:28px}
#imageForgePanel .imageForgeBrush output{min-width:44px}
#imageForgePanel .forgeStepHidden,#imageForgePanel .imageForgeBrush.forgeStepHidden{display:none!important}
#imageForgePanel .imageForgeSteps,#imageForgePanel .footerTruth,#imageForgeReturn{display:none!important}
#imageForgePanel[data-forge-step] .forgeControlGrid{grid-template-columns:repeat(auto-fit,minmax(320px,1fr))!important}
`;

  function stepOf(element, panel) {
    for (const [selector, step] of OWNERS) {
      for (const owner of $$(selector, panel)) if (owner === element || owner.contains(element)) return step;
    }
    return 0; // shared: visible in every step
  }

  function loadedViews() {
    return ["Front", "Back", "Side", "Top"].filter(view => {
      const empty = $(`#image${view}Empty`);
      return empty && getComputedStyle(empty).display === "none";
    }).length;
  }

  function doneSteps() {
    const done = new Set();
    if (loadedViews() > 0) done.add(1);
    const report = ($("#imageForgeAlignmentReport strong")?.textContent || "").toUpperCase();
    if (report && !report.includes("NOT") && !report.includes("UNREGISTERED") && /REGISTERED|ALIGNED|100%/.test(report)) done.add(3);
    const segments = $("#imageForgeSegmentList");
    if (segments && segments.children.length > 0 && !$(".forgeEmptyList", segments) && segments.textContent.trim()) done.add(4);
    return done;
  }

  function install() {
    const panel = $("#imageForgePanel");
    const scroll = panel && $(".imageForgeScroll", panel);
    if (!panel || !scroll || $(".forgeStepBar", panel)) return Boolean(panel && $(".forgeStepBar", panel));

    const style = doc.createElement("style");
    style.id = "continuumForgeStepsStyle";
    style.textContent = CSS;
    doc.head.appendChild(style);

    const bar = doc.createElement("nav");
    bar.className = "forgeStepBar";
    bar.setAttribute("aria-label", "Image Forge steps");
    bar.innerHTML = `<ol>${STEPS.map(step => `<li><button type="button" class="forgeStep" data-forge-step="${step.id}"><b><span>${step.id}</span></b>${step.label}</button></li>`).join("")}</ol><div class="forgeStepHint" aria-live="polite"></div><div class="forgeStepNav"><button type="button" data-forge-nav="back">Back</button><button type="button" class="primary" data-forge-nav="next">Next</button></div>`;
    scroll.insertBefore(bar, scroll.firstChild);

    // Areas and footer buttons that belong to one step.
    const areas = [];
    for (const [selector, step] of OWNERS) for (const element of $$(selector, panel)) areas.push([element, step]);

    let current = 1;
    try { current = Math.min(5, Math.max(1, Number(global.localStorage.getItem(STEP_KEY)) || 1)); } catch (_) { current = 1; }

    function render() {
      panel.dataset.forgeStep = String(current);
      for (const [element, step] of areas) element.classList.toggle("forgeStepHidden", step !== current);
      // Toolbars whose every part belongs to other steps collapse completely.
      for (const box of $$(".forgeEvidenceToolbar, .forgeGuidanceToolbar", panel)) {
        const parts = Array.from(box.children);
        box.classList.toggle("forgeStepHidden", parts.length > 0 && parts.every(part => part.classList.contains("forgeStepHidden")));
      }
      const done = doneSteps();
      for (const button of $$(".forgeStep", bar)) {
        const id = Number(button.dataset.forgeStep);
        if (id === current) button.setAttribute("aria-current", "step"); else button.removeAttribute("aria-current");
        button.classList.toggle("done", done.has(id) && id !== current);
      }
      $(".forgeStepHint", bar).textContent = STEPS[current - 1].hint;
      $('[data-forge-nav="back"]', bar).disabled = current === 1;
      const next = $('[data-forge-nav="next"]', bar);
      next.hidden = current === 5;
      if (current < 5) next.textContent = `Next: ${STEPS[current].label}`;
    }

    function go(step) {
      const target = Math.min(5, Math.max(1, step));
      if (target === current) return;
      current = target;
      try { global.localStorage.setItem(STEP_KEY, String(current)); } catch (_) { /* private mode */ }
      render();
      scroll.scrollTop = 0;
    }

    bar.addEventListener("click", event => {
      const stepButton = event.target.closest(".forgeStep[data-forge-step]");
      if (stepButton) return go(Number(stepButton.dataset.forgeStep));
      const nav = event.target.closest("[data-forge-nav]");
      if (nav) go(current + (nav.dataset.forgeNav === "next" ? 1 : -1));
    });

    // A control used from elsewhere (menus, Sentra, shortcuts) brings its step forward.
    panel.addEventListener("click", event => {
      if (bar.contains(event.target)) return;
      const step = stepOf(event.target, panel);
      if (step && step !== current) go(step);
    }, true);

    // Keep the checkmarks current as views load and analysis runs.
    let pending = 0;
    new MutationObserver(() => {
      if (pending) return;
      pending = global.setTimeout(() => { pending = 0; render(); }, 150);
    }).observe(panel, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style"] });

    render();
    global.ContinuumForgeSteps = { go, current: () => current, steps: STEPS, stepOf: element => stepOf(element, panel) };
    return true;
  }

  if (!install()) {
    const observer = new MutationObserver(() => { if (install()) observer.disconnect(); });
    observer.observe(doc.body || doc.documentElement, { childList: true, subtree: true });
  }
})(window);
