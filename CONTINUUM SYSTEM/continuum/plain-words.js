"use strict";
/*
 * Plain words: replaces internal or technical wording in the interface with
 * everyday language.
 *
 * Only display text changes. It works on text nodes, placeholders and option
 * labels, by exact match (EXACT) or by phrase (PHRASES), and follows text that
 * other modules write later. Ids, values and handlers are untouched.
 * New UI text should be written plainly at the source; this table catches
 * what already exists.
 */
(function (global) {
  const doc = global.document;

  // Whole-string replacements (trimmed text must match exactly).
  const EXACT = {
    // Home and project
    "BEGIN WITH PURPOSE": "Start a project",
    "Start with intent": "What are you making?",
    "PURPOSE AND CONSTRAINTS · OPTIONAL": "Goals and limits (optional)",
    "No intent statements are loaded.": "No goals added yet.",
    "INTENT": "GOAL",
    "PROJECT TRUTH": "PROJECT DETAILS",
    "TRUTH STANDARD": "WHAT CONTINUUM PROMISES",
    "Truth boundary.": "Limits.",
    "INTERIOR TRUTH BOUNDARY": "WHAT PHOTOS CAN'T SHOW",
    "TRUTH:": "Note:",
    "2D SOURCE OF TRUTH:": "2D source:",
    "RIPPLE": "EFFECTS",
    "PROOF": "CHECKS",
    "SENTRA · CONTINUUM INTELLIGENCE LINK": "Sentra assistant",
    "ONLINE DISCOVERY ACTIVE.": "Online search is on.",
    "Searching Sentra Online · Sentra protected endpoint": "Connecting to Sentra…",
    "LOCAL · PROJECT-ATTACHED · NON-DESTRUCTIVE": "Saved with this project · originals kept",
    "This creates a real persistent project.": "This creates a new project on this computer.",
    "Sentra counsel is advisory. Continuum remains the authority for geometry, revisions, validation, and execution.": "Sentra suggests; you decide. Nothing changes until you apply it.",

    "Continuum begins a clean revision, extracts the starting intent, and records protected local history. No sample project data is loaded.": "Starts an empty project and saves its history on this computer.",
    "Continuum uses human anatomy to reason about fit, clearance, joints, and articulation. It never turns the inferred occupant into mesh or lets that estimate reshape visible armor. Exterior pixels and owner corrections remain geometry authority.": "For things people wear, Continuum checks fit and joints against a human body. The outer shape always comes from your images and your fixes.",
    "Every accepted identity must appear in two independent visibility scans. The ledger reviews evidence, anatomy, components, cross-view placement, visibility-gated side/top sections, connections, contradictions, and build readiness. Occluded evidence remains UNKNOWN.": "Each part is checked twice across your views. Anything hidden in every view stays marked as unknown.",
    "Pixels can suggest form, but they cannot prove hidden geometry, scale, wall thickness, material, tolerances, or strength. Add measured dimensions and more viewpoints before treating this as a manufacturing candidate.": "Photos show the outside shape only. Add real measurements and more views before using this for manufacturing.",
    "Returned to the parametric mechanical design. The image-derived draft remains only in this local session.": "Back to your model. The image draft is kept until you close Continuum.",
    "This image-derived draft exists only in the local Image Forge session and has not replaced the approved parametric project.": "This draft is not in your project yet. Use Add to Project to keep it.",
    "Use even lighting and keep the object at the same scale and center in every view. A plain contrasting background improves silhouette extraction.": "Use even lighting and keep the object the same size and centered in every photo. A plain background works best.",

    // Model
    "ORIGINAL SAFE": "NO CHANGES",
    "Changes shown in the model become project history only after you stage them.": "Changes are previews until you keep them.",

    // Draw
    "CONTINUUM · PROFESSIONAL 2D": "Draw",
    "RASTER QUICK LAB": "QUICK ADJUSTMENTS",
    "LAYERS + COMPOSITING": "LAYERS",
    "ADJUSTMENTS · ARTWORK": "ADJUSTMENTS",
    "NON-DESTRUCTIVE ADJUSTMENTS": "ADJUSTMENTS (EDITABLE LATER)",
    "ERASER FAMILY": "ERASERS",
    "sRGB IEC61966-2.1 · 8-bit": "sRGB · 8-bit",
    "Magic Eraser anti-alias": "Smooth edges",
    "Magic Eraser contiguous": "Connected areas only",
    "MOVE · SELECT · CROP · PAINT · ERASER / BACKGROUND ERASER / MAGIC ERASER · CLONE/HEAL · LAYERS · MASKS · RASTER LAB": "Hover any tool to see what it does.",

    // Scan
    "INFERRED 3D DRAFT": "ESTIMATED 3D DRAFT",
    "Derived width": "Estimated width",
    "Derived height": "Estimated height",
    "Derived depth": "Estimated depth",
    "Depth authority": "Depth comes from",
    "Hidden-form assumption": "Shape of the hidden back",
    "Subject interpretation": "What the object is",
    "Single-view roundness": "Roundness (from one photo)",
    "Local draft method": "Draft method",
    "Scale policy": "Size",
    "Aspect policy": "Proportions",
    "Exterior form remains mostly inferred.": "The outer shape is mostly estimated.",
    "Your image is now a manipulable 3D draft.": "Your image is now an editable 3D draft.",
    "continuous single-view rounded-volume extrapolation": "rounded shape estimated from one photo",

    // Image Forge: header and views
    "2D–3D IMAGE FORGE · STRUCTURAL RECONSTRUCTION": "IMAGE FORGE · PHOTOS TO 3D",
    "FRONT · REQUIRED": "FRONT · NEEDED",
    "BACK · REQUIRED": "BACK · RECOMMENDED",
    "SIDE · REQUIRED DEPTH": "SIDE · ADDS DEPTH",
    "TOP · REQUIRED X/Z": "TOP · ADDS WIDTH AND DEPTH",
    "Front image required": "No front image yet",
    "Back image required": "No back image yet",
    "Side image required": "No side image yet",
    "Top image required": "No top image yet",
    "Use the sharpest, least-perspective-distorted view available.": "Use a sharp photo taken straight on.",
    "Confirms posterior contours, rear connections, calves, heels, and front/back correspondence.": "Shows the back, so the 3D shape is right from behind.",
    "Constrains depth, posture, taper, and front-to-back relationships.": "Shows how deep the object is from front to back.",
    "Constrains shoulder/chest depth, taper, limb spacing, and hidden width-to-depth behavior.": "Shows width and depth from above.",
    "REVERSIBLE FOUR-VIEW EVIDENCE": "YOUR FOUR VIEWS (ALL EDITS CAN BE UNDONE)",
    "FULL-OBJECT VIEWS · NO MAXIMUM": "WHOLE-OBJECT VIEWS",
    "Start with a front image.": "Start with a front image.",

    // Image Forge: steps 2–5
    "ACTIVE VIEW MASK": "MASK",
    "ACTIVE VIEW MASK / DETAIL": "MASK AND DETAIL",
    "Brush · px · no fixed maximum": "Brush size",
    "ACTIVE REFERENCE TOOL": "TOOL",
    "ADD + LABEL POINTS": "LABEL POINTS",
    "REGISTER + CHECK VIEWS": "LINE UP + CHECK VIEWS",
    "NON-DESTRUCTIVE REFERENCE EDITOR": "ADJUST IMAGE (UNDOABLE)",
    "ORIGINAL SOURCE RETAINED · EVERY TRANSFORM AND MANUAL ANCHOR REMAINS REVERSIBLE": "Your original image is kept. Every change can be undone.",
    "SCALE TRUTH / EVIDENCE REGISTRATION": "REAL-WORLD SIZE",
    "SCALE UNRESOLVED": "SIZE NOT SET",
    "UNRESOLVED": "NOT SET",
    "Scale evidence / note": "Where the size comes from",
    "NO INVENTED DIMENSIONS": "ONLY SIZES YOU ENTER",
    "I measured at least one of these dimensions on the physical object.": "I measured at least one of these on the real object.",
    "Image pixels do not become millimeters until you provide a trusted real-world measurement. Partial views are registered only to the regions they actually cover.": "Enter one real measurement so Continuum knows the true size.",
    "TEACH + REANALYZE": "LEARN FROM MY FIXES",
    "ROLLBACK LAST LEARN": "UNDO LAST LEARNING",
    "NO USER CORRECTIONS": "NO FIXES YET",
    "TWO-SCAN / EIGHT-STAGE STRUCTURAL ANALYSIS": "PART ANALYSIS",
    "STRUCTURAL COMPONENT + CONNECTION REVIEW": "PARTS AND CONNECTIONS",
    "PARTS AND LIKELY ROLES": "PARTS FOUND",
    "Eight structural review stages will appear here after two-pass Analyze Structure.": "Results appear here after Analyze Structure.",
    "HUMAN-FIT AWARE · EXTERIOR-EVIDENCE LOCK": "BUILD SETTINGS",
    "RECONSTRUCTION METHOD": "HOW TO BUILD",
    "ROUGH HULL": "ROUGH SHAPE",
    "ROUGH VISUAL HULL": "ROUGH SHAPE",
    "Image-Derived Concept": "Rough draft from your image",
    "Image-Derived 3D Draft": "3D draft from your images",
    "3D draft resolution · no fixed maximum": "3D detail level",
    "MANIPULABLE PROJECTION": "ADJUSTABLE VIEW",
    "PROJECTION QUALITY": "VIEW QUALITY",
    "RELATIVE X/Y/Z SHAPE:": "PROPORTIONS:",
    "CONCEPT LIMIT": "LIMITS OF THIS DRAFT",
    "SAVE EVIDENCE": "SAVE WORK",
    "Generate or reconstruct registered Front, Back, Side, and Top component evidence.": "Create front, back, side and top views to rebuild in 3D.",
    "Threshold and cleanup apply only to the selected Front, Back, Side, or Top reference.": "These settings apply to the view you have selected.",
    "Rounded volume uses distance from the outline plus optional side/top silhouettes to infer hidden depth.": "Rounded shape: puffs the outline out evenly. Side and top images make the depth more accurate.",
    "The back and side depth are extrapolated from one view. Add side or top references to constrain them.": "Back and side depth are guesses from one photo. Add side or top images to improve them.",
    "100% means every required digital placement and connection check is within the declared tolerance.": "100% means every view lines up within tolerance.",
    "It does not claim 100% physical accuracy, hidden internal knowledge, or engineering certification.": "It can't see inside the object or guarantee exact real-world accuracy.",
    "Stable part IDs must agree in placement and in their parent/child connection across the references before a component can join the manipulable 3D assembly.": "A part joins the 3D model once it is in the same place and connected the same way in every view.",
    "Four orthographic envelopes constrain—but cannot prove—hidden undercuts, wall thickness, material, or manufacturing tolerances.": "Four views give the outside shape, not hidden details like wall thickness or material.",
    "after all four references are loaded and aligned.": "after all four views are loaded and lined up.",
    "Then drag here to rotate the multi-view projection.": "Then drag here to rotate the result.",

    // Blueprint and Sketch
    "A real measurement, declared scale, or dimensioned model grounds this drawing.": "Sizes on this sheet come from the model or a real measurement.",
    "Front, Back, Side, and Top component envelopes preserve stable IDs, dimensions, and depth stations for the inverse Image Forge reconstruction.": "Saves the views so Image Forge can rebuild the model in 3D.",
    "SVG and DXF preserve four-view linework. The Continuum Blueprint package preserves registered component evidence for Blueprint → 3D.": "SVG and DXF save the line drawings. A blueprint package can be rebuilt in 3D.",
    "CONTINUUM SKETCH STUDIO": "SKETCH",
    "A closed sketch becomes actual solid geometry. Under-constrained sketches are allowed but remain visibly labeled; conflicting constraints block feature creation": "A closed shape becomes a 3D solid. Missing sizes are allowed and marked; conflicting ones block it."
  };

  // Replacements that only apply inside one area, where a word means something specific.
  const SCOPED = {
    "#imageForgePanel": {
      "SCOPE": "SHOWS",
      "REGION": "PART",
      "PROJECTION": "CAMERA",
      "FULL OBJECT": "WHOLE OBJECT",
      "WHOLE OBJECT ENVELOPE": "WHOLE OBJECT (OUTER SHAPE)",
      "COPLANAR REGION": "FLAT AREA",
      "NEAR ORTHO": "STRAIGHT ON",
      "ORTHOGRAPHIC": "PERFECTLY STRAIGHT",
      "PERSPECTIVE": "NORMAL PHOTO"
    }
  };

  // Phrase replacements inside longer text (status messages, notices).
  const PHRASES = [
    ["Image Forge Structural Reconstruction is open. Load Front, Back, Side, and Top; BUILD 3D stays blocked until placement and connection registration reaches 100%.", "Image Forge is open. Add a front image to start. Build 3D unlocks once all views are lined up."],
    ["Native aspect is preserved; use FREE TRANSFORM, MOVE YELLOW ANCHORS, or ADD + LABEL POINTS for reversible correction.", "Use the Line up step to adjust it."],
    ["ROUGH VISUAL HULL · local silhouette/depth preview only.", "Rough shape from the outline only."],
    ["For complex subjects, use INTELLIGENT RECONSTRUCTION.", "For detailed objects, use Analyze Structure."],
    ["Interpretation: rounded volume", "Shape: rounded"],
    ["active mask:", "mask:"],
    ["brush will paint object", "brush adds to the object"],
    ["No structural segmentation yet.", "No parts found yet."],
    ["REFERENCE READINESS", "READY"],
    [" REG · ", " LINED UP · "],
    ["NATIVE ASPECT", "ORIGINAL PROPORTIONS"],
    ["SINGLE VIEW · DEPTH INFERRED", "1 VIEW · DEPTH ESTIMATED"],
    ["DEPTH INFERRED", "DEPTH ESTIMATED"],
    ["Front reference loaded locally", "Front image loaded"],
    ["Back reference loaded locally", "Back image loaded"],
    ["Side reference loaded locally", "Side image loaded"],
    ["Top reference loaded locally", "Top image loaded"],
    ["truth-labeled", "clearly labeled"],
    ["original-source smart objects", "linked originals"],
    ["reversible metadata", "undoable settings"],
    ["Sentra protected endpoint", "Sentra"],
    ["load full Front, Side, and Top views or label the Whole Object envelope.", "add front, side and top images to measure proportions."],
    ["SCALE UNRESOLVED", "SIZE NOT SET"],
    ["user evidence", "your corrections"],
    ["User evidence", "Your corrections"]
  ];

  const PLACEHOLDERS = {
    "unresolved": "not set",
    "What are you creating? Include what it must do, what it must never do, and any measurements or evidence you already have.": "What are you making? Include what it must do and any measurements you have."
  };

  // ALL-CAPS labels read as shouting. Turn them into sentence case, keeping real
  // abbreviations. Only interface labels: never text the owner typed.
  const KEEP = new Set("2D 3D AI AO API CAD CMYK CPU CSG DOF DPI DXF EDL EXR FBX FIT FPS FX GLB GPU HDR HTML ID IK JPG JSON MB NURBS OBJ PBR PDF PLY PNG PSD RAW RGB RGBA SDF SHA STEP STL SVG UDIM UI URL USD UV WEBP XYZ ZIP 3MF 4K FM&M".split(" ").filter(word => word !== "FIT" && word !== "STEP" && word !== "ID"));
  const NAMES = { sentra: "Sentra", continuum: "Continuum", bezier: "Bezier", gaussian: "Gaussian", mm: "mm" };
  const LABELS = "button,h1,h2,h3,h4,h5,label,legend,summary,option,optgroup,th,.floatingToolHeader strong,.viewportChip,.inspectorKicker,.hubSectionLabel,.drawingToolGroupLabel,.drawingToolSection,.constraintState strong,.sketchStatus strong,.studioStats strong,.sketchFaceBadge,.homeEyebrow,.csm-profileLabel,.drawingChip,.drawingFooter span,.drawingStatus,.mechanicalTruth strong,.studioTarget b,.imageViewHead strong,.imageForgeState,.imageForgeHeaderText strong,.sketchStudioHeader strong,.studioSelection b,.guidanceLabel,.inspector span,.inspector b,.inspector strong,.selectionState,.scanStudio b,.scanStudio strong,.scanStudio span,.scanStudio div,.blueprintStudio b,.blueprintStudio strong,.blueprintStudio span,.drawingPanelHandle strong,.drawingCanvasHelp,.drawingStudio .layerItem span,.drawingCanvasLabel,.drawingStage>div,.oneStage,.forgeSegmentList span";
  const OWNED = "#projectName,.shellProject,.projectMenuList,.drawingLayerName,.objectRow,.inspectorHeader h2,.layerItem strong,.blueprintSheet,svg,[data-owner-text]";
  function sentenceCase(text) {
    if (/[a-z]/.test(text) || !/[A-Z]{2}/.test(text)) return text;
    let first = true;
    return text.replace(/[A-Z0-9&][A-Z0-9&'’+]*/g, (word, at) => {
      const starts = first || /[.!?·:]\s*$/.test(text.slice(0, at));
      first = false;
      if (KEEP.has(word) || /\d/.test(word) || (word.length === 1 && word !== "A") || /^[XYZUV]{2,3}$/.test(word)) return word;
      const low = word.toLowerCase();
      return NAMES[low] || (starts ? low[0].toUpperCase() + low.slice(1) : low);
    }).replace(/\bimage forge\b/gi, "Image Forge");
  }
  function labelCase(text, element) {
    if (!element || !element.closest(LABELS) || element.closest(OWNED)) return text;
    // An option without a value attribute uses its text as the value.
    const option = element.closest("option");
    return option && !option.hasAttribute("value") ? text : sentenceCase(text);
  }

  const SKIP = "script,style,textarea,.ctTip,[contenteditable=true],[data-plain-skip]";

  function rewrite(text, element) {
    const trimmed = text.trim();
    if (!trimmed) return null;
    let table = EXACT;
    if (element) for (const scope of Object.keys(SCOPED)) {
      if (element.closest(scope) && Object.prototype.hasOwnProperty.call(SCOPED[scope], trimmed)) { table = SCOPED[scope]; break; }
    }
    if (Object.prototype.hasOwnProperty.call(table, trimmed)) {
      const next = table[trimmed];
      return next === trimmed ? null : text.replace(trimmed, next);
    }
    let out = text;
    for (const [from, to] of PHRASES) if (out.includes(from)) out = out.split(from).join(to);
    return out === text ? null : out;
  }

  function fixTextNode(node) {
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP)) return;
    const next = labelCase(rewrite(node.nodeValue, parent) ?? node.nodeValue, parent);
    if (next !== node.nodeValue) node.nodeValue = next;
  }

  function fixElement(element) {
    if (element.nodeType !== 1) return;
    if (element.placeholder && PLACEHOLDERS[element.placeholder]) element.placeholder = PLACEHOLDERS[element.placeholder];
    if (element.closest(SKIP)) return;
    const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) fixTextNode(node);
    for (const field of element.querySelectorAll("input[placeholder], textarea[placeholder]")) {
      if (PLACEHOLDERS[field.placeholder]) field.placeholder = PLACEHOLDERS[field.placeholder];
    }
  }

  function install() {
    const style = doc.createElement("style");
    style.id = "continuumPlainWordsStyle";
    // The menu bar repeated the studio name and a "REAL + PLANNED" badge; the tabs already name the studio.
    style.textContent = ".csm-capability{display:none!important}.continuumStudioMenuBar:not(.main) .csm-profileLabel{display:none!important}";
    doc.head.appendChild(style);
    fixElement(doc.body);
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === "characterData") fixTextNode(record.target);
        else for (const node of record.addedNodes) {
          if (node.nodeType === 3) fixTextNode(node);
          else fixElement(node);
        }
      }
    }).observe(doc.body, { subtree: true, childList: true, characterData: true });
  }

  global.ContinuumPlainWords = { rewrite, sentenceCase, exact: EXACT, phrases: PHRASES };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", install);
  else install();
})(window);
