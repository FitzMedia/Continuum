"use strict";
/*
 * The look: the last styling layer. Shapes, spacing, type and motion for the
 * whole app. Colours come from the theme variables at the top of continuum.css.
 *
 * Principles
 *   - Chrome is quiet graphite and sits flush, edge to edge. No boxes in boxes.
 *   - The studio you are in is the only strong colour.
 *   - Sentence case, two weights, real icons.
 *   - Motion only answers something the person did.
 */
(function (global) {
  const doc = global.document;
  const CSS = `
/* ---------- Base ---------- */
html body,html body button,html body input,html body select,html body textarea{font-family:var(--font)}
body{background:var(--void)!important;font-size:13px;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums;word-spacing:.05em}
.ico{width:1.35em;height:1.35em;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;display:block;flex:none}
body button,body label,body h2,body h3,body h4,body select,body summary,body strong,body b,body .toolHint,body .viewportChip,body .inspectorKicker{letter-spacing:0!important;text-transform:none!important}
body button{font-weight:550!important;transition:background-color .12s,border-color .12s,color .12s,transform .08s}
body button:active:not(:disabled){transform:translateY(1px)}
body h2,body h3,body h4,body strong,body b{font-weight:650!important}
body :is(button,input,select,textarea,summary,a,[tabindex]):focus-visible{outline:2px solid rgb(var(--accent-rgb))!important;outline-offset:1px!important}
::selection{background:rgb(var(--accent-rgb) / .35)}
*{scrollbar-color:rgb(var(--line2-rgb)) transparent}
*::-webkit-scrollbar-track,*::-webkit-scrollbar-corner{background:transparent}
*::-webkit-scrollbar-thumb{border:3px solid transparent;background-clip:padding-box;background-color:rgb(var(--line2-rgb))}
*::-webkit-scrollbar-thumb:hover{background-color:var(--muted)}
input[type=range],input[type=checkbox],input[type=radio]{accent-color:rgb(var(--accent-rgb))!important}

body .homeTour{margin-top:12px;padding:4px 0;border:0;background:none;color:rgb(var(--accent-rgb));text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.floatingToolIntro b{display:block;color:var(--text);font-size:13px;margin-bottom:3px}
.mechanicalField.hidden{display:none!important}

/* ---------- Header ---------- */
.topbar{background:rgb(var(--bg1-rgb))!important;border-bottom:1px solid rgb(var(--bg0-rgb))!important;backdrop-filter:none!important;padding:0 12px!important}
.brand{gap:9px!important}
.brandMark{width:26px!important;height:26px!important;border:0!important;border-radius:0!important;background:none!important;box-shadow:none!important;color:var(--text)!important}
.brandMark svg{width:26px;height:26px}
.brandMark:before{display:none!important}
.brand strong{font-size:15px!important;font-weight:650!important;color:var(--text)}
.shellProject{color:var(--soft)!important;border-left:1px solid var(--line);padding-left:14px!important;margin-left:6px;border-radius:0!important}
.shellTabs{gap:2px!important;align-items:center!important}
.shellTab{height:32px!important;padding:0 11px!important;margin:0!important;display:inline-flex!important;align-items:center;gap:7px;border-radius:8px!important;color:var(--muted)!important;font-size:13px!important}
.shellTab .ico{width:17px;height:17px}
.shellTab:hover{background:rgb(var(--bg3-rgb) / .7)!important;color:var(--text)!important}
.shellTab[aria-selected="true"]{background:rgb(var(--accent-rgb))!important;color:var(--on-accent)!important}
.shellTab[aria-selected="true"]:after{display:none!important}
body[data-active-studio="home"] .shellTab[aria-selected="true"]{background:var(--text)!important}
#coreBadge.shellSentra,.shellIconButton{border:0!important;background:rgb(var(--bg2-rgb))!important;color:var(--text)!important;height:32px!important;border-radius:8px!important}
#coreBadge.shellSentra:hover,.shellIconButton:hover{background:rgb(var(--bg3-rgb))!important}
#coreBadge.shellSentra:before{background:rgb(var(--studio-scan))!important;box-shadow:none!important}
.shellMenu,.shellExportMenu,.csm-menuPanel,.projectMenu{background:rgb(var(--bg2-rgb))!important;border:1px solid var(--line)!important;border-radius:10px!important;box-shadow:var(--shadow)!important}
.continuumStudioMenuBar{background:rgb(var(--bg1-rgb))!important;border:0!important;border-bottom:1px solid rgb(var(--bg0-rgb))!important;box-shadow:none!important}
.continuumStudioMenuBar .csm-menuLabel{font-weight:500!important;font-size:12.5px!important;color:var(--soft)!important;border-radius:6px}
.continuumStudioMenuBar .csm-menuLabel:hover,.continuumStudioMenuBar .csm-menu.open>.csm-menuLabel{background:rgb(var(--bg3-rgb))!important;color:var(--text)!important}
.topbar .continuumStudioMenuBar{margin:0 -12px!important;width:calc(100% + 24px)!important;flex-basis:calc(100% + 24px)!important;padding:0 12px 0 5px!important;box-sizing:border-box}
body .continuumStudioMenuBar button.csm-menuLabel:not(:hover){background:none!important}
body .continuumStudioMenuBar .csm-menu.open>button.csm-menuLabel{background:rgb(var(--bg3-rgb))!important}
.topbar .csm-menus{padding-left:8px!important}.topbar .csm-profile{padding-right:18px!important}
.csm-profile{border:0!important}.csm-profileLabel{display:none!important}

/* ---------- Buttons and fields ---------- */
body :is(.headerTool,.button,.drawingHeaderBtn,.studioToolGrid button,.mechanicalActions button,.sketchTool,.constraintBtn,.sketchActions button,.sketchStudioHeader button,.drawingHeader button,.drawingPanel button,.scanStudio button,.blueprintStudio button,.imageForgePanel button,.productHubActions button,.modelFileChoice,.stageHeader select){border:1px solid transparent;background-color:rgb(var(--bg2-rgb));background-image:none;color:var(--text);border-radius:7px;box-shadow:none;font-size:12.5px;text-shadow:none}
body :is(.headerTool,.button,.studioToolGrid button,.mechanicalActions button,.sketchTool,.constraintBtn,.sketchActions button,.drawingHeader button,.drawingPanel button,.scanStudio button,.blueprintStudio button,.imageForgePanel button,.productHubActions button,.modelFileChoice):hover:not(:disabled){background-color:rgb(var(--bg3-rgb));color:var(--text)}
body :is(button.primary,.button.primary,.guidedNext,#scanCreateDraft,#blueprintGenerate,.actionDock .primary,.ideaCommand button,.commandBox button,.emptyInspector button):not(:disabled){background:rgb(var(--accent-rgb))!important;color:var(--on-accent)!important;border-color:transparent!important}
body :is(button.primary,.button.primary,.guidedNext,#scanCreateDraft,#blueprintGenerate,.actionDock .primary,.ideaCommand button,.commandBox button,.emptyInspector button):hover:not(:disabled){filter:brightness(1.08)}
body button:disabled{opacity:.38!important}
body :is(input,select,textarea):disabled{opacity:.45}
body .danger:not(:disabled){color:var(--danger)}
body :is(.sketchTool,.drawingTool,.toolButton,.constraintBtn,.csm-menuLabel,.viewControls button,.blueprintStudio button,.imageForgePanel button).active{background:rgb(var(--accent-rgb) / .2)!important;color:rgb(var(--accent-rgb))!important;border-color:transparent!important;box-shadow:none!important}
body :is(input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=color]),select,textarea){background-color:rgb(var(--bg0-rgb));border:1px solid var(--line);border-radius:7px;color:var(--text)}
body :is(input:not([type=range]):not([type=checkbox]):not([type=radio]),select,textarea):hover:not(:disabled){border-color:rgb(var(--line2-rgb))}
body input[type=color]{background:none;border:1px solid var(--line);border-radius:7px;padding:2px}
input::placeholder,textarea::placeholder{color:var(--dim)!important}

/* ---------- 3D workspace: flush panels ---------- */
.workspace{grid-template-columns:52px minmax(0,1fr) var(--ds-inspector)!important;gap:1px!important;padding:0!important;background:rgb(var(--bg0-rgb))}
.toolRail,.creatorStage,.inspector{border:0!important;border-radius:0!important;box-shadow:none!important;background:rgb(var(--bg1-rgb))!important}
.toolRail{width:52px!important;padding:8px 0!important;gap:3px!important;scrollbar-gutter:auto!important;scrollbar-width:none!important}
.toolRail::-webkit-scrollbar{display:none}
.toolRail .toolButton{width:38px!important;height:36px!important;min-height:36px!important;border:0!important;border-radius:8px!important;color:var(--soft)!important;background:transparent!important}
.toolRail .toolButton:hover{background:rgb(var(--bg3-rgb))!important;color:var(--text)!important}
.toolRail .toolButton.active{background:rgb(var(--accent-rgb) / .2)!important;color:rgb(var(--accent-rgb))!important}
.toolRail .toolIcon .ico{width:20px;height:20px}
.toolRail .toolDivider{width:24px!important;background:var(--line)!important;margin:5px 0!important}
.stageHeader{background:rgb(var(--bg1-rgb))!important;border-bottom:1px solid rgb(var(--bg0-rgb))!important;padding:0 10px!important}
.commandBox{background:rgb(var(--bg0-rgb))!important;border:1px solid var(--line)!important;border-radius:9px!important}
.commandBox:focus-within,.ideaCommand:focus-within{border-color:rgb(var(--accent-rgb))!important}
.commandBox input,.ideaCommand input{background:none!important;border:0!important;outline:0!important}
.viewportWrap{background:rgb(var(--bg0-rgb))!important}
.toolHint,.viewportChip,.viewControls,.sketchPlanePicker{background:rgb(var(--bg1-rgb) / .92)!important;border:0!important;box-shadow:0 2px 10px rgba(0,0,0,.25);backdrop-filter:none!important;color:var(--soft)!important}
.toolHint,.viewportChip{border-radius:8px!important;padding:7px 11px!important}
.viewControls{padding:3px!important;border-radius:9px!important;gap:2px!important}
.viewControls button{border:0!important;border-radius:6px!important;padding:6px 10px!important;font-size:12.5px!important;color:var(--muted)!important}
.viewControls button.shellActive{background:rgb(var(--bg3-rgb))!important;color:var(--text)!important}
.sketchPlanePicker{position:absolute;z-index:8;top:58px;left:50%;transform:translateX(-50%);display:flex;gap:3px;padding:4px;border-radius:10px}
.sketchPlanePicker[hidden]{display:none}
.sketchPlanePicker button{border:0;border-radius:7px;background:rgb(var(--accent-rgb));color:var(--on-accent);padding:8px 16px;font-size:13px}
.sketchPlanePicker button:hover{filter:brightness(1.08)}
.shellHelpToggle{border:0!important;background:rgb(var(--bg2-rgb))!important}
.actionDock{background:rgb(var(--bg1-rgb))!important;border-top:1px solid rgb(var(--bg0-rgb))!important}
.inspector *{background-image:none}
.inspector select{background-image:none}
.inspectorHeader{border-bottom:1px solid var(--line)!important;padding:16px!important}
.inspectorKicker{color:var(--muted)!important;font-weight:500!important;font-size:12px!important}
.inspectorHeader h2{font-family:var(--font)!important;font-size:18px!important;margin-top:2px!important}
.selectionState,.parameterCard,.componentFact{border:0!important;background:rgb(var(--bg2-rgb) / .6)!important;border-radius:8px!important}
.creatorInspectorSection h3{color:var(--text)!important;font-size:13px!important}
.emptyInspector>span{display:none!important}
.floatingToolPanel{background:rgb(var(--bg1-rgb))!important;border:1px solid var(--line)!important;border-radius:12px!important;box-shadow:var(--shadow)!important;backdrop-filter:none!important}
.floatingToolHeader{background:rgb(var(--bg1-rgb))!important;border-bottom:1px solid var(--line)!important}
.floatingToolHeader strong{font-size:14px!important}
.shapeButton{border:0!important;background:rgb(var(--bg2-rgb))!important;border-radius:10px!important}
.shapeButton:hover{background:rgb(var(--bg3-rgb))!important}
.shapeGlyph{color:rgb(var(--accent-rgb))!important;font-size:22px!important}
.mechanicalTruth,.studioTarget,.sketchTruth{border:0!important;background:none!important;padding:8px 0!important;color:var(--muted)!important}
.notice{bottom:84px!important;background:rgb(var(--bg3-rgb))!important;border:0!important;border-radius:10px!important;box-shadow:var(--shadow)!important;font-size:13px!important;padding:12px 16px!important}
.notice.error{box-shadow:inset 3px 0 0 var(--danger),var(--shadow)!important}

/* ---------- Home ---------- */
.creatorHome{scrollbar-gutter:auto!important;background:rgb(var(--bg0-rgb))!important;padding:0!important;backdrop-filter:none!important}
.creatorHomeCard.productHub{width:100%!important;max-width:none!important;height:100%!important;min-height:100%;border:0!important;border-radius:0!important;background:none!important;box-shadow:none!important;overflow:visible!important}
.productHubHeader{display:none!important}
.productHubGrid{height:100%!important;grid-template-columns:minmax(0,1fr) 320px!important}
.hubMain{padding:clamp(28px,5vh,64px) clamp(28px,4.5vw,80px) 40px!important}
.hubMain>*{max-width:1080px!important}
.homeEyebrow{display:none!important}
.creatorHome h1{font:650 clamp(32px,3.4vw,48px)/1.08 var(--font)!important;letter-spacing:-.02em!important;margin:0 0 20px!important;color:var(--text)}
.creatorHomeLead{display:none!important}
.hubMainIntro{max-width:1080px!important}
.ideaCommand{height:54px!important;margin:0!important;padding:6px 6px 6px 18px!important;border:1px solid var(--line)!important;border-radius:13px!important;background:rgb(var(--bg1-rgb))!important}
.ideaCommand>span{display:none}
.ideaCommand input{font-size:16px!important}
.ideaCommand button{height:40px!important;padding:0 18px!important;border-radius:9px!important;font-size:14px!important;background:var(--text)!important}
.hubSectionHead{margin-top:34px!important}
.hubSectionHead h2{font-size:15px!important;color:var(--text)}
.homeChoices{grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:12px!important;margin-top:12px!important}
.homeChoice{--tile:var(--studio-model);display:grid!important;grid-template-rows:1fr auto auto;min-height:188px!important;padding:16px 18px 17px!important;border:0!important;border-radius:14px!important;background:rgb(var(--tile))!important;color:var(--on-accent)!important;text-align:left;overflow:hidden;transition:transform .16s ease,filter .16s ease!important}
.homeChoice:hover{transform:translateY(-3px);filter:brightness(1.05)}
.homeChoice[data-tile="draw"]{--tile:var(--studio-draw)}.homeChoice[data-tile="sketch"]{--tile:var(--studio-sketch)}.homeChoice[data-tile="blueprint"]{--tile:var(--studio-blueprint)}.homeChoice[data-tile="scan"]{--tile:var(--studio-scan)}.homeChoice[data-tile="forge"]{--tile:var(--studio-forge)}
.homeChoice .homeChoiceIcon{width:auto!important;height:auto!important;border:0!important;background:none!important;color:inherit!important;place-items:start end!important;margin:0!important}
.studioPicture{width:132px;height:92px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.studioPicture .fillin{fill:rgb(var(--tile))}
.studioPicture .move{transition:transform .25s ease}
.homeChoice:hover .studioPicture .move{transform:translateY(-4px)}
.homeChoice strong{font-size:19px!important;margin:8px 0 0!important;color:inherit!important}
.homeChoice>span:not(.homeChoiceIcon){font-size:13px!important;line-height:1.4!important;margin-top:2px!important;color:inherit!important;opacity:.78}
.homeChoice>b,.homeChoice>i{display:none!important}
.universalIntake{margin-top:12px!important}
.intakeDrop{border:1.5px dashed var(--line)!important;background:none!important;border-radius:14px!important;padding:16px 18px!important;min-height:0!important}
.intakeDrop:hover,.intakeDrop.dragging{border-color:var(--muted)!important}
.intakeDrop strong{font-size:14px!important}.intakeDrop span{font-size:13px!important;color:var(--muted)!important}.intakeDrop b{display:none!important}
.hubContext{background:rgb(var(--bg1-rgb))!important;border:0!important;padding:clamp(28px,5vh,64px) 20px 20px!important}
.hubRecentHead{margin:0 0 10px!important}
.hubRecentHead strong{font-size:15px!important}
.hubRecentHead button{border:0!important;background:rgb(var(--bg2-rgb))!important;color:var(--text)!important;border-radius:7px!important;padding:6px 11px!important;height:auto!important}
@media(max-width:1180px){.homeChoices{grid-template-columns:repeat(2,minmax(0,1fr))!important}}
@media(max-width:900px){.productHubGrid{grid-template-columns:1fr!important}.hubContext{display:none!important}}

/* ---------- Full-screen studios ---------- */
.drawingStudio,.scanStudio,.blueprintStudio,.sketchStudio,.imageForgePanel{background:rgb(var(--bg0-rgb))!important;border:0!important}
.sketchStudio{grid-template-columns:232px minmax(360px,1fr) 308px!important}
:is(.drawingHeader,.scanHeader,.blueprintHeader,.sketchStudioHeader,.imageForgeHeader,.scanFooter,.blueprintFooter,.imageForgeFooter,.drawingFooter,.drawingStatus){background:rgb(var(--bg1-rgb))!important;border-color:rgb(var(--bg0-rgb))!important}
:is(.drawingToolRail,.drawingPanel,.sketchToolColumn,.sketchRight,.scanPanel,.blueprintPanel){background:rgb(var(--bg1-rgb))!important;border-color:rgb(var(--bg0-rgb))!important;scrollbar-width:thin}
.sketchToolColumn,.sketchRight{padding:14px 8px 14px 14px!important;overflow-x:hidden!important}
.sketchToolGrid,.constraintGrid{grid-template-columns:repeat(2,minmax(0,1fr))!important}
.sketchToolGrid .sketchTool.newTool{border-color:transparent!important}
.sketchRight .sketchInline input{min-height:32px;padding:0 8px}
.sketchTruth,.sketchModify label,.sketchFields label{font-size:12px!important}
:is(.drawingPanel,.sketchToolColumn,.sketchRight,.scanPanel,.blueprintPanel) :is(h3,h4){font-size:13px!important;color:var(--text)!important}
.sketchTool,.constraintBtn{min-height:32px!important}
.sketchTool:has(>.ico){display:flex!important;align-items:center;gap:7px;padding:6px 8px!important;text-align:left}
.sketchTool>.ico{width:17px;height:17px}
.sketchToolGrid,.constraintGrid{gap:5px!important}
.sketchFaceBadge,.sketchHint{background:rgb(var(--bg1-rgb) / .92)!important;border:0!important;border-radius:8px!important;color:var(--soft)!important;font-size:12.5px!important;padding:7px 11px!important}
.sketchStatus,.studioSelection{border:0!important;background:rgb(var(--bg2-rgb) / .6)!important;border-radius:8px!important}
.studioPreview{--preview-rgb:148,170,255;display:block;width:100%;height:210px;border-radius:10px;background:rgb(var(--bg0-rgb));touch-action:none;cursor:grab}
.studioPreview:active{cursor:grabbing}
.studioPreviewNote{font-size:12.5px;line-height:1.4;color:var(--muted);margin:7px 0 10px;min-height:4px}
.drawingToolRail{padding:10px 4px!important;scrollbar-gutter:auto!important;scrollbar-width:none!important}
.drawingCanvasHelp{top:28px!important}.drawingCoordinate,.drawingStage .drawingCoords{top:28px!important}.drawingStage .drawingCursor,.drawingStage .drawingZoom{bottom:26px!important}
.drawingToolRail .drawingTool{border:0!important;background:transparent!important;border-radius:8px!important;color:var(--soft)!important;box-shadow:none!important}
.drawingToolRail .drawingTool:hover{background:rgb(var(--bg3-rgb))!important;color:var(--text)!important}
.drawingToolRail .drawingTool.active{background:rgb(var(--accent-rgb) / .2)!important;color:rgb(var(--accent-rgb))!important}
.drawingToolRail .drawingTool i .ico{width:19px;height:19px}
.drawingStudio input.drawingTitle,.scanStudio header input,.blueprintStudio header input,.drawingHeader input[type=text]{font-family:var(--font)!important;background:transparent!important;border-color:transparent!important;font-size:14px!important}
.continuumWorkspaceHandle button,.drawingPanelHandle button{background:transparent!important;color:var(--muted)!important}
.forgeStepBar button.forgeStep{border:0!important;background:rgb(var(--bg2-rgb))!important;border-radius:8px!important}
.forgeStepBar button.forgeStep[aria-current="step"]{background:rgb(var(--accent-rgb) / .2)!important;color:var(--text)!important}
.imageViewCard{border:0!important;border-radius:12px!important;background:rgb(var(--bg1-rgb))!important}
.imageViewHead{background:rgb(var(--bg1-rgb))!important;border:0!important}
.imageViewCard:has(.imageViewEmpty:not([hidden]):not([style*="none"])) .imageViewReferenceMeta{display:none!important}
.imageViewEmpty{background:none!important;background-color:rgb(var(--bg1-rgb))!important}
.imageViewEmpty button{background:rgb(var(--accent-rgb))!important;color:var(--on-accent)!important}
.imageForgeStatus{border:0!important;background:none!important;padding:8px 2px!important}
.imageForgeState{border:0!important;background:rgb(var(--warn-rgb) / .14)!important}
.blueprintPreview{grid-template-rows:auto minmax(0,1fr);align-items:start!important}
.blueprintPreview>:last-child{align-self:center}
.blueprintAnnotateBar{width:100%;border:0!important;background:rgb(var(--bg1-rgb))!important;border-radius:10px!important;padding:8px!important}
.blueprintAnnotateBar button{border-color:transparent!important;background:transparent}
.blueprintAnnotateBar label,.blueprintAnnotateHint{color:var(--muted)!important}
.blueprintPreview{background:rgb(var(--bg0-rgb))!important}
:is(.scanTruth,.blueprintTruth,.scanNotice,.blueprintNotice){border:0!important;border-radius:9px!important}
:is(.scanPanel,.blueprintPanel){padding:14px!important}
.drawingChip,.drawingCanvasHelp,.drawingCoordinate,.drawingZoom{border:0!important;background:rgb(var(--bg1-rgb) / .94)!important;border-radius:8px!important}
.featureFacts span,.objectState span,.creatorInspectorSection .pill{border:0!important;background:rgb(var(--bg3-rgb))!important;border-radius:6px!important}
.layerItem{border:0!important;border-radius:8px!important;background:rgb(var(--bg2-rgb))!important}
.layerItem.active{background:rgb(var(--accent-rgb) / .2)!important;box-shadow:none!important}
.imageForgeHeader{background:rgb(var(--bg1-rgb))!important}

/* ---------- Tooltips and small screens ---------- */
.ctTip,.dsTooltip{background:rgb(var(--bg3-rgb))!important;border:0!important;border-radius:8px!important;box-shadow:var(--shadow)!important;color:var(--text)!important}
@media(max-width:1330px){.shellTab .ico{display:none}.shellTab{padding:0 9px!important}}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition:none!important;animation:none!important}.homeChoice:hover,.homeChoice:hover .move{transform:none!important}}
`;

  // The Continuum mark: one unbroken line that crosses itself, corners like a tool path.
  const MARK = '<svg viewBox="0 0 26 26" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round" aria-hidden="true"><path d="M13 13L7.5 7.5 2 13l5.500 5.500L18.500 7.500 24 13l-5.500 5.500z"/></svg>';

  function install() {
    if (doc.getElementById("continuumLook")) return;
    const style = doc.createElement("style");
    style.id = "continuumLook";
    style.textContent = CSS;
    doc.body.appendChild(style);
    const mark = doc.querySelector(".brandMark");
    if (mark) mark.innerHTML = MARK;
    const icons = global.ContinuumIcons;
    doc.querySelectorAll(".homeChoice[data-tile] .homeChoiceIcon").forEach(holder => { holder.innerHTML = icons.picture(holder.parentElement.dataset.tile); });
    icons.apply();
    // Studios build their panels when first opened.
    let queued = false;
    new MutationObserver(records => {
      if (queued || !records.some(record => record.addedNodes.length)) return;
      queued = true;
      global.requestAnimationFrame(() => { queued = false; icons.apply(); });
    }).observe(doc.body, { childList: true });
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", install); else install();
})(window);
