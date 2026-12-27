"use strict";
// Continuum UI polish layer.
//
// Loaded after every studio module, so these rules win over the stacked
// per-release overrides that live inside the individual studio files. Each
// rule documents the defect it fixes; keep fixes here small and targeted
// rather than restyling a studio wholesale.
(function continuumPolish(global) {
  const STYLE_ID = "continuumPolishStyle";
  const CSS = `
/* Home: .homeChoice span (specificity 0,1,1) also matched the icon span and
   shrank the glyph to 9px in the top-left corner of its frame. */
.homeChoice .homeChoiceIcon{display:grid;place-items:center;margin-top:0;font-size:16px;line-height:1;color:var(--signal)}

/* Image Forge: the menu system pinned the footer row at 54px, so the second
   row of actions (Inspect 3D, Add to Project) was clipped. Let the footer size
   to its content and lay its actions out in as few rows as fit. */
.imageForgePanel.forgeWindowReady.continuumMenusReady{grid-template-rows:46px 24px minmax(0,1fr) auto!important}
.imageForgePanel .imageForgeFooter{grid-template-columns:repeat(auto-fit,minmax(112px,1fr))!important;align-content:center}

/* Drawing: zoom-bar buttons were fixed at 28px wide, so "100%", "CENTER" and
   "FIT" spilled over each other at the default font size. */
.drawingZoom button{width:auto!important;min-width:24px;padding:0 7px!important;font-size:11.5px;font-weight:800;letter-spacing:.05em;white-space:nowrap}
.drawingZoom #drawingZoomOut,.drawingZoom #drawingZoomIn{font-size:13px;font-weight:400}

/* 3D tool rail: MEASURE and GEOMETRY labels were wider than the 36px rail cell. */
.toolButton .toolText{display:block;max-width:100%;letter-spacing:0;white-space:nowrap}
#toolMeasure .toolText,#toolGeometryCore .toolText{font-size:11.5px}
#toolMeasure{font-size:11.5px;letter-spacing:0}
#toolMeasure .toolIcon{font-size:13px}

/* Continuum One: stage titles overflowed their 125px tabs by a few pixels. */
.oneStage{min-width:0;overflow:hidden;text-overflow:ellipsis}
`;

  function install() {
    if (!global.document || global.document.getElementById(STYLE_ID)) return;
    const style = global.document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    // Append to <body> so this sheet follows styles that studio modules inject
    // into <head> at runtime.
    (global.document.body || global.document.head).appendChild(style);
  }

  if (global.document?.readyState === "loading") global.document.addEventListener("DOMContentLoaded", install, { once: true });
  else install();
  global.ContinuumPolish = { install, css: CSS };
})(typeof window !== "undefined" ? window : globalThis);
