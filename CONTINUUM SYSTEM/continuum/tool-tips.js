"use strict";
/*
 * Continuum tool tips: hover any tool for its name, shortcut and a one-line description.
 *
 * - Names and descriptions come from TIPS below, then from the button's own title.
 * - Shortcuts come from TIPS, then from the live menu profiles (so keys a user
 *   reassigns in the shortcut editor show up here too), then from "(K)" in a title.
 * - Works in every studio. Replaces the older rail-only tooltip in design-system.js.
 */
(function (global) {
  const doc = global.document;

  // selector -> [name, description, shortcut?]
  const TIPS = {
    // Draw: tools
    '[data-drawing-tool="select"]': ["Move", "Select and move objects on the active layer.", "V"],
    '[data-drawing-tool="marquee"]': ["Rectangular Marquee", "Select a rectangular area.", "M"],
    '[data-drawing-tool="ellipse-marquee"]': ["Elliptical Marquee", "Select an oval or circular area."],
    '[data-drawing-tool="lasso"]': ["Lasso", "Draw a freehand selection.", "L"],
    '[data-drawing-tool="crop"]': ["Crop", "Trim the canvas to a new size.", "C"],
    '[data-drawing-tool="eyedropper"]': ["Eyedropper", "Pick a color from the image.", "I"],
    '[data-drawing-tool="brush"]': ["Brush", "Paint soft strokes with the foreground color.", "B"],
    '[data-drawing-tool="pencil"]': ["Pencil", "Draw hard-edged strokes."],
    '[data-drawing-tool="eraser"]': ["Eraser", "Erase pixels to transparency.", "E"],
    '[data-drawing-tool="background-eraser"]': ["Background Eraser", "Erase a background color while keeping the subject's edges.", "Shift+E"],
    '[data-drawing-tool="magic-eraser"]': ["Magic Eraser", "Erase an area of similar color in one click.", "Shift+E"],
    '[data-drawing-tool="gradient"]': ["Gradient", "Fill with a smooth blend between two colors.", "G"],
    '[data-drawing-tool="fill"]': ["Paint Bucket", "Fill an area of similar color."],
    '[data-drawing-tool="clone"]': ["Clone Stamp", "Alt-click a source, then paint to copy it."],
    '[data-drawing-tool="heal"]': ["Healing Brush", "Alt-click a source, then paint to blend it in."],
    '[data-drawing-tool="blur-brush"]': ["Blur", "Soften detail where you paint."],
    '[data-drawing-tool="sharpen-brush"]': ["Sharpen", "Bring out detail where you paint."],
    '[data-drawing-tool="dodge"]': ["Dodge", "Lighten areas where you paint."],
    '[data-drawing-tool="burn"]': ["Burn", "Darken areas where you paint."],
    '[data-drawing-tool="sponge"]': ["Sponge", "Reduce color saturation where you paint."],
    '[data-drawing-tool="pen"]': ["Pen", "Draw precise vector paths with points and curves.", "P"],
    '[data-drawing-tool="text"]': ["Type", "Add and edit text.", "T"],
    '[data-drawing-tool="hand"]': ["Hand", "Drag to pan around the canvas.", "H"],
    '[data-drawing-tool="zoom"]': ["Zoom", "Zoom in and out on the canvas.", "Z"],
    '[data-drawing-tool="rect"]': ["Rectangle", "Draw rectangles and squares."],
    '[data-drawing-tool="ellipse"]': ["Ellipse", "Draw ovals and circles."],
    '[data-drawing-tool="line"]': ["Line", "Draw straight lines."],
    // Draw: header and canvas controls
    "#drawingNew": ["New Document", "Start a blank canvas."],
    "#drawingImportImage": ["Import Image", "Place a picture from your computer on a new layer."],
    "#shellDrawExport": ["Export", "Save as PNG, JPG, WebP, SVG or a Continuum project file."],
    "#drawingWorkspace": ["Workspace", "Choose which panels are shown."],
    "#drawingPopOut": ["Open in New Window", "Move Draw into its own window, for a second monitor."],
    "#drawingCreate3DTop": ["Create 3D", "Turn the selected shape into a 3D solid in Model."],
    "#drawingZoomOut": ["Zoom Out", "Make the canvas smaller on screen."],
    "#drawingZoomIn": ["Zoom In", "Make the canvas larger on screen."],
    "#drawing100": ["Actual Size", "Show the canvas at 100%."],
    "#drawingCenter": ["Center", "Put the canvas back in the middle of the view."],
    "#drawingFit": ["Fit", "Fit the whole canvas in the view."],
    "#dsDrawingPanels": ["Panels", "Show or hide the side panels."],

    // Sketch
    '[data-studio-tool="select"]': ["Select", "Pick sketch geometry to edit, dimension or constrain."],
    '[data-studio-tool="line"]': ["Line", "Click two points to draw a line.", "L"],
    '[data-studio-tool="rectangle"]': ["Rectangle", "Click two opposite corners.", "R"],
    '[data-studio-tool="circle"]': ["Circle", "Click the center, then a point on the edge.", "C"],
    '[data-studio-tool="arc"]': ["3-Point Arc", "Click the start, the end, then a point on the arc."],
    '[data-studio-tool="spline"]': ["Spline", "Click points for a smooth curve. Press Enter to finish."],
    '[data-studio-tool="pen"]': ["Pen", "Draw any shape. Click for corners, drag for curves, click the first point to close.", "N"],
    '[data-studio-tool="polygon"]': ["Polygon", "Draw a regular polygon from its center.", "P"],
    '[data-studio-tool="slot"]': ["Slot", "Click two centers, then set the width of a rounded slot."],
    '[data-studio-tool="ellipse"]': ["Ellipse", "Click the center, then the two axis lengths."],
    '[data-studio-tool="point"]': ["Point", "Place a reference point."],
    '[data-studio-tool="trim"]': ["Trim", "Click a segment to cut it back to the nearest crossing.", "T"],
    '[data-studio-tool="extend"]': ["Extend", "Click a line to lengthen it to the next edge.", "E"],
    '[data-constraint="horizontal"]': ["Horizontal", "Make the selected line horizontal."],
    '[data-constraint="vertical"]': ["Vertical", "Make the selected line vertical."],
    '[data-constraint="coincident"]': ["Coincident", "Join two points together."],
    '[data-constraint="parallel"]': ["Parallel", "Make two lines parallel."],
    '[data-constraint="perpendicular"]': ["Perpendicular", "Make two lines meet at 90°."],
    '[data-constraint="tangent"]': ["Tangent", "Make a line or arc meet a curve smoothly."],
    '[data-constraint="equal"]': ["Equal", "Give two lines the same length, or two circles the same size."],
    '[data-constraint="fix"]': ["Fix", "Lock the selected geometry in place."],
    '[data-constraint="symmetry_u"]': ["Symmetric (U)", "Mirror two points across the sketch's U axis."],
    '[data-constraint="symmetry_v"]': ["Symmetric (V)", "Mirror two points across the sketch's V axis."],
    '[data-constraint-extra="concentric"]': ["Concentric", "Give two circles or arcs the same center."],
    '[data-constraint-extra="midpoint"]': ["Midpoint", "Put a point at the middle of a line."],
    '[data-constraint-extra="collinear"]': ["Collinear", "Put two lines on the same straight line."],
    "#studioConstruction": ["Construction", "Turn selected geometry into reference lines that are not part of the shape.", "X"],
    "#studioOffset": ["Offset", "Copy the selected curves at a set distance.", "O"],
    "#studioMirror": ["Mirror", "Select the geometry, then the mirror line last."],
    "#studioTransform": ["Move / Rotate / Scale", "Apply the values entered to the selection."],
    "#studioApplyDimension": ["Dimension", "Set an exact size on the selected geometry."],
    "#studioCreateFeature": ["Create Feature", "Turn the closed profile into a 3D solid."],
    "#studioExportDxf": ["Export DXF", "Save the sketch for CAD software and laser cutters."],
    "#studioDelete": ["Delete", "Remove the selected geometry.", "Del"],
    "#studioFinishSpline": ["Finish Spline", "End the spline you are drawing.", "Enter"],
    "#studioUndo": ["Undo", "Undo the last sketch change.", "Ctrl+Z"],
    "#studioRedo": ["Redo", "Redo the last undone change.", "Ctrl+Shift+Z"],
    "#studioRemoveConstraints": ["Remove Relationships", "Clear the constraints on the selected geometry."],

    // Blueprint
    '[data-blueprint-tool="select"]': ["Select", "Pick a dimension or note to move or delete.", "Esc"],
    '[data-blueprint-tool="linear"]': ["Linear Dimension", "Horizontal or vertical distance between two points."],
    '[data-blueprint-tool="aligned"]': ["Aligned Dimension", "Straight-line distance between two points."],
    '[data-blueprint-tool="angular"]': ["Angular Dimension", "Angle between two lines."],
    '[data-blueprint-tool="radius"]': ["Radius", "Radius of an arc or circle."],
    '[data-blueprint-tool="diameter"]': ["Diameter", "Diameter of a circle."],
    '[data-blueprint-tool="text"]': ["Text", "Place a note on the sheet."],
    '[data-blueprint-tool="leader"]': ["Leader", "An arrow that points to a feature, with a note."],
    '[data-blueprint-tool="measure"]': ["Measure", "Check a distance without adding a dimension."],
    "#blueprintGenerate": ["Generate Views", "Draw front, back, side and top views of the 3D model."],
    "#blueprintRefresh": ["Refresh", "Redraw the views from the current model."],
    "#blueprintZoomExtents": ["Zoom Extents", "Fit the whole sheet in the view."],
    "#blueprintExportPdf": ["Export PDF", "Save the sheet as a vector PDF."],
    "#blueprintPlot": ["Plot / Print", "Print the sheet.", "Ctrl+P"],
    "#blueprintExportDxf": ["Export DXF", "Save the linework for CAD software."],
    "#blueprintExportSvg": ["Export SVG", "Save the sheet as a vector image."],
    "#blueprintExportPackage": ["Export 3D-Ready Package", "Save a package that Image Forge can rebuild in 3D."],
    "#blueprintOpenPackage": ["Open Blueprint Package", "Load a saved blueprint package."],
    "#blueprintBuild3D": ["Build 3D in Image Forge", "Send these views to Image Forge to rebuild the model."],
    "#blueprintUndo": ["Undo", "Undo the last dimension or note change.", "Ctrl+Z"],
    "#blueprintRedo": ["Redo", "Redo the last undone change.", "Ctrl+Shift+Z"],
    "#blueprintDeleteAnnotation": ["Delete", "Remove the selected dimension or note.", "Del"],

    // Scan
    '[data-scan-view="front"]': ["Front View", "Add or retake the front photo."],
    '[data-scan-view="back"]': ["Back View", "Add or retake the back photo."],
    '[data-scan-view="left"]': ["Left View", "Add or retake the left-side photo."],
    '[data-scan-view="right"]': ["Right View", "Add or retake the right-side photo."],
    '[data-scan-view="top"]': ["Top View", "Add or retake the top photo."],
    '[data-scan-view="bottom"]': ["Bottom View", "Add or retake the bottom photo."],
    "#scanOpenFiles": ["Add Image", "Use a photo from your computer for the current view."],
    "#scanStartCamera": ["Camera", "Use a connected camera."],
    "#scanCameraToggle": ["Camera On / Off", "Start or stop the live camera."],
    "#scanCapture": ["Capture", "Take a photo for the current view."],
    "#scanCreate": ["Create Editable Draft", "Build a 3D draft from the views you have added."],
    "#scanReset": ["Reset Scan", "Clear every view and start over."],

    // Image Forge
    '[data-forge-display="mask"]': ["Mask", "Show which pixels count as the object."],
    '[data-forge-display="edges"]': ["Edges", "Show the detected outlines."],
    '[data-forge-display="segments"]': ["Segments", "Show the detected parts."],
    '[data-forge-display="labels"]': ["Labels", "Show part names."],
    "#imageForgeToggleGuides": ["Alignment", "Show guides that line the views up."],
    '[data-forge-interaction="mask"]': ["Mask Brush", "Paint to correct what counts as the object."],
    '[data-forge-interaction="transform"]': ["Free Transform", "Move, scale or rotate the active reference image."],
    '[data-forge-interaction="anchors"]': ["Move Anchors", "Drag the yellow points to line the views up."],
    '[data-forge-interaction="identify"]': ["Label Points", "Click to mark and name points on parts."],
    '[data-image-brush="add"]': ["Paint Object", "Paint areas that belong to the object."],
    '[data-image-brush="remove"]': ["Remove Background", "Paint areas that are background."],
    '[data-image-brush="auto"]': ["Automatic Mask", "Go back to the automatic mask."],
    "[data-image-focus]": ["Focus", "Enlarge this view."],
    '[data-image-zoom="in"]': ["Zoom In", "Enlarge this reference."],
    '[data-image-zoom="out"]': ["Zoom Out", "Shrink this reference."],
    '[data-image-zoom="fit"]': ["Fit", "Fit this reference in its frame."],
    "#imageForgeEditActive": ["Edit Active Reference", "Adjust the image you are working on."],
    "#imageForgeAlignViews": ["Line Up + Check Views", "Line up the four views and check that they agree."],
    "#imageForgeConnectionTool": ["Confirm Connections", "Mark where the parts join in each view."],
    "#imageForgeGenerate": ["Rough Shape", "Make a quick block-out shape from the outlines."],
    "#imageForgeIntelligent": ["Analyze Structure", "Find the parts and how they connect."],
    "#imageForgeBuild3D": ["Build 3D", "Build the model once the views are lined up."],
    "#imageForgeInspect3D": ["Inspect 3D", "Look at the result in 3D."],
    "#imageForgeInspect3DFooter": ["Inspect 3D", "Look at the result in 3D."],
    "#imageForgeCommit": ["Add to Project", "Put the result into your project."],
    "#imageForgeExportStl": ["Export STL", "Save the result for 3D printing."],
    "#imageForgeExportProject": ["Save Work", "Save images, masks and marks so you can continue later."],
    "#imageForgeReturn": ["Return", "Go back to the 3D model."],
    "#imageForgeTeach": ["Learn From My Fixes", "Use your corrections and analyze again."],
    "#imageForgeUndo": ["Undo", "Undo the last change.", "Ctrl+Z"],
    "#imageForgeRedo": ["Redo", "Redo the last undone change.", "Ctrl+Shift+Z"],
    "#imageForgeReferenceFlip": ["Flip Horizontal", "Mirror the active reference image."],
    "#imageForgeResetMask": ["Reset Mask", "Undo every mask correction on this view."],
    "#imageForgeReferenceReset": ["Reset Reference", "Undo every edit to this image."],

    // Render window
    "#renderStart": ["Render", "Make a realistic image of the chosen camera. It sharpens as samples add up."],
    "#renderStop": ["Stop", "Stop rendering and keep the image so far.", "Esc"],
    "#renderSave": ["Save", "PNG saves the pass as shown. OpenEXR keeps full linear light and every pass."],
    '[data-rs="device"]': ["Render On", "Graphics card (fast, WebGL2) or processor (all cores). Automatic picks the graphics card when it can; both make the same image."],
    '[data-fx-act="add-particles"]': ["Particles", "Add a particle system: a stream of small particles with gravity, collisions and fields."],
    '[data-fx-act="add-field"]': ["Field", "Add a force: gravity, wind, turbulence, vortex, radial push or pull, or drag."],
    '[data-fx-act="add-rigid"]': ["Rigid Body", "Selected objects fall, tumble and stack when you press Play."],
    '[data-fx-act="add-collider"]': ["Collider", "Selected objects stay put but other effects bounce off them."],
    '[data-fx-act="add-cloth"]': ["Cloth", "Turn the selected plate into fabric that drapes, hangs from pins and moves in wind."],
    '[data-fx-act="add-rope"]': ["Rope", "A rope between two selected objects, hanging from one, or on its own."],
    '[data-fx-act="add-hair"]': ["Hair", "Grow hair or fur on the selected object; it sways as the object moves."],
    '[data-fx-act="bake"]': ["Bake Rigid Bodies", "Turn the rigid-body simulation into keyframes you can edit and export."],
    '[data-fx-act="reset"]': ["Re-simulate", "Run the simulation again from the first frame."],
    "#csqAdd": ["Add Shot", "Add a shot for the selected camera (or the next unused one), starting after the last shot."],
    "#csqPlay": ["Play Sequence", "Play the shots back to back, cutting between their cameras.", "Space"],
    "#csqPlayblast": ["Sequence Playblast", "Record the viewport through each shot's camera and save it as a WebM video."],
    "#csqRender": ["Render Sequence", "Render every frame of the sequence with the Render window's layers and format, saved as one ZIP."],
    "#csqEdl": ["Save EDL", "Save an edit decision list (CMX 3600) so an editing app can rebuild the cut."],
    "#renderBatch": ["Batch Render", "Render each enabled layer from each chosen camera (and frame range) into one ZIP."],
    "#renderClose": ["Close", "Close the render window. Your settings are kept."],
    "#renderFocusTarget": ["Focus on Target", "Set the focus distance to the point the camera looks at."],
    "#renderAddLayer": ["Layer From Selection", "New render layer containing only the selected objects."],
    "#renderAddAll": ["Layer: Everything", "New render layer with every object, in clay material."],
    '[data-rs-pass="beauty"]': ["Beauty", "The final lit image."],
    '[data-rs-pass="albedo"]': ["Albedo", "Surface colour without any lighting."],
    '[data-rs-pass="normal"]': ["Normal", "Which way each surface faces. Useful for relighting in compositing."],
    '[data-rs-pass="depth"]': ["Depth", "Distance from the camera: near is white, far is black."],
    '[data-rs-pass="objectId"]': ["Object ID", "A flat colour per object, for making masks."],

    // Shader graph
    "#mgUseSelection": ["Edit Selected Objects", "Load the material of the objects selected in the 3D view."],
    "#mgRemove": ["Remove Graph", "Go back to the object's plain material settings."],
    "#mgClose": ["Close", "Close the shader graph. Changes are already saved."],
    "#mgChooseImage": ["Choose Image", "Add a picture to the project and use it as this texture."],
    "#mgChooseUdim": ["UDIM Tiles", "Pick several images named like wall.1001.png, wall.1002.png: one per UV tile."],
    '[data-add-node="texcoord"]': ["Texture Coordinates", "Where on the object a point is: object, world or UV."],
    '[data-add-node="mapping"]': ["Texture Placement", "Scale, turn and move a texture."],
    '[data-add-node="checker"]': ["Checker", "Alternating squares of two colours."],
    '[data-add-node="noise"]': ["Noise", "Soft random clouds: dirt, stone, variation."],
    '[data-add-node="voronoi"]': ["Voronoi", "Cells, like scales, stones or cracked ground."],
    '[data-add-node="wave"]': ["Waves / Rings", "Bands or rings: wood grain, marble veins."],
    '[data-add-node="gradient"]': ["Gradient", "A smooth fade along one axis."],
    '[data-add-node="image"]': ["Image Texture", "A picture mapped by UVs, by box projection or by UDIM tiles."],
    '[data-add-node="colorRamp"]': ["Colour Ramp", "Turn a 0–1 value into colours."],
    '[data-add-node="mix"]': ["Mix Colours", "Blend two colours: mix, multiply, overlay and more."],
    '[data-add-node="math"]': ["Maths", "Add, multiply or compare values."],
    '[data-add-node="invert"]': ["Invert", "Flip a colour to its opposite."],
    '[data-add-node="bump"]': ["Bump", "Fake fine surface relief from a height value."],
    '[data-add-node="rgb"]': ["Colour", "A fixed colour."],
    '[data-add-node="value"]': ["Value", "A fixed number."],

    // Model
    "#toolSelect": ["Select", "Click a part. Shift-click to select several."],
    "#toolAdd": ["Add Shape", "Add a box, cylinder, sphere or other building block."],
    "#toolMove": ["Move", "Drag the selection, or its colored arrows."],
    "#toolRotate": ["Rotate", "Turn the selection."],
    "#toolScale": ["Scale", "Resize the selection."],
    "#toolMeasure": ["Measure", "Measure between two objects."],
    "#toolStudio3D": ["Mesh Tools", "Subdivide, smooth, deform, shell and material tools."],
    "#toolGeometryCore": ["Geometry Tools", "Edit vertices, edges and faces; curves and surfaces."],
    "#toolSketch": ["Sketch on Face", "Click a flat face to draw a 2D profile on it."],
    "#toolSolid": ["Combine / Cut", "Join, subtract or intersect selected solids."],
    "#toolHole": ["Hole", "Cut an exact round hole through a solid."],
    "#toolPattern": ["Repeat", "Copy the selection in a row or a circle."],
    "#toolSnap": ["Snap", "Turn grid snapping on or off."],
    "#toolFit": ["Frame All", "Fit the whole design in view."]
  };

  const CONTAINERS = ".toolRail, #drawingStudio, #sketchStudio, #blueprintStudio, #scanStudio, #imageForgePanel, #renderStudio, #materialGraph, #cameraSequencer, #fxPanel";
  const PROFILE_FOR = { home: null, model: "main-3d", draw: "drawing", sketch: "sketch", blueprint: "blueprint", scan: "scan", forge: "image-forge" };
  const SELECTORS = Object.keys(TIPS);

  function titleCase(text) {
    return text.toLowerCase().replace(/(^|[\s/(+-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(Svg|Png|Jpg|Dxf|Pdf|Stl|Obj|3d|2d)\b/g, word => word.toUpperCase());
  }

  function visibleLabel(button) {
    const text = button.querySelector(".toolText, span:not(.toolIcon)")?.textContent || button.textContent || "";
    return text.replace(/[^\p{L}\p{N}%+\-/&:() ]/gu, " ").replace(/\s+/g, " ").trim();
  }

  function fromTable(button) {
    for (const selector of SELECTORS) {
      try { if (button.matches(selector)) return TIPS[selector]; } catch (_) { /* invalid selector */ }
    }
    return null;
  }

  // Shortcut as the menus currently define it (includes user overrides).
  function menuShortcut(button) {
    const api = global.ContinuumProfessionalStudioMenus;
    if (!api?.profiles) return "";
    try { api.shortcuts?.list?.(); } catch (_) { /* refreshes overrides */ }
    const preferred = PROFILE_FOR[global.ContinuumShell?.activeTab?.() || "model"];
    let fallback = "";
    for (const [profileId, profile] of Object.entries(api.profiles)) {
      const menus = [...(profile.persistent_menus || []), ...(profile.menus || []), ...Object.values(profile.menu_sets || {}).flat()];
      for (const menu of menus) {
        for (const item of menu.items || []) {
          if (!item.shortcut || item.action?.type !== "click") continue;
          let hit = false;
          try { hit = button.matches(item.action.selector); } catch (_) { hit = false; }
          if (!hit) continue;
          if (profileId === preferred) return item.shortcut;
          fallback = fallback || item.shortcut;
        }
      }
    }
    return fallback;
  }

  function describe(button) {
    const row = fromTable(button);
    const title = button.dataset.tipTitle || "";
    const titleKey = (title.match(/\(([^()]{1,12})\)\s*$/) || [])[1] || "";
    const name = (row && row[0]) || button.getAttribute("aria-label") || (title && title.length < 40 ? title.replace(/\s*\([^)]*\)\s*$/, "") : "") || titleCase(visibleLabel(button));
    let detail = (row && row[1]) || "";
    if (!detail && title && title.replace(/\s*\([^)]*\)\s*$/, "") !== name) detail = title.replace(/\s*\([^)]*\)\s*$/, "");
    const key = menuShortcut(button) || (row && row[2]) || titleKey;
    if (!detail && !key) return null;
    return { name, detail, key };
  }

  // Native title tooltips would double up with ours, so keep the text in data-tip-title.
  function absorbTitle(button) {
    const title = button.getAttribute("title");
    if (title) { button.dataset.tipTitle = title; button.removeAttribute("title"); }
    else if (!button.dataset.tipTitle && button.dataset.dsTitle) button.dataset.tipTitle = button.dataset.dsTitle;
  }

  let tip = null;
  let timer = 0;
  let current = null;

  function ensureTip() {
    if (tip) return tip;
    tip = doc.createElement("div");
    tip.className = "ctTip";
    tip.setAttribute("role", "tooltip");
    tip.id = "continuumToolTip";
    doc.body.appendChild(tip);
    const style = doc.createElement("style");
    style.textContent = `
.ctTip{position:fixed;z-index:6000;pointer-events:none;max-width:260px;padding:7px 9px;border-radius:7px;border:1px solid rgb(var(--accent-rgb) / 0.4);background:rgb(var(--bg1-rgb));color:var(--text);box-shadow:0 10px 28px rgba(0,0,0,.55);font:500 12px/1.35 var(--font);opacity:0;transform:translateY(2px);transition:opacity .12s,transform .12s}
.ctTip.show{opacity:1;transform:none}
.ctTip .ctHead{display:flex;align-items:center;justify-content:space-between;gap:12px}
.ctTip strong{font-weight:650;color:var(--text)}
.ctTip kbd{flex:0 0 auto;padding:1px 6px;border:1px solid rgb(var(--line2-rgb));border-bottom-width:2px;border-radius:4px;background:rgb(var(--bg2-rgb));color:var(--text);font:600 11.5px/1.5 ui-monospace,Consolas,monospace}
.ctTip small{display:block;margin-top:3px;color:var(--soft);font-size:11.5px}
.dsTooltip{display:none!important}`;
    doc.head.appendChild(style);
    return tip;
  }

  function place(button) {
    const r = button.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const vw = global.innerWidth;
    const vh = global.innerHeight;
    let left;
    let top;
    if (r.left < 140 && r.width < 140) { // left rails: open to the right
      left = r.right + 8;
      top = r.top + r.height / 2 - t.height / 2;
    } else if (r.bottom + t.height + 10 < vh) { // otherwise below
      left = r.left + r.width / 2 - t.width / 2;
      top = r.bottom + 7;
    } else { // or above near the bottom edge
      left = r.left + r.width / 2 - t.width / 2;
      top = r.top - t.height - 7;
    }
    tip.style.left = Math.round(Math.max(6, Math.min(vw - t.width - 6, left))) + "px";
    tip.style.top = Math.round(Math.max(6, Math.min(vh - t.height - 6, top))) + "px";
  }

  function show(button) {
    const info = describe(button);
    if (!info) return;
    ensureTip();
    tip.textContent = "";
    const head = doc.createElement("div");
    head.className = "ctHead";
    const strong = doc.createElement("strong");
    strong.textContent = info.name;
    head.appendChild(strong);
    if (info.key) { const kbd = doc.createElement("kbd"); kbd.textContent = info.key; head.appendChild(kbd); }
    tip.appendChild(head);
    if (info.detail) { const small = doc.createElement("small"); small.textContent = info.detail; tip.appendChild(small); }
    tip.style.left = "-9999px";
    tip.classList.add("show");
    place(button);
    button.setAttribute("aria-describedby", tip.id);
    if (!button.getAttribute("aria-label") && !visibleLabel(button)) button.setAttribute("aria-label", info.name);
  }

  function hide() {
    global.clearTimeout(timer);
    if (current) current.removeAttribute("aria-describedby");
    current = null;
    tip?.classList.remove("show");
  }

  function target(node) {
    const button = node?.closest?.("button");
    if (!button || !button.closest(CONTAINERS) || button.closest(".continuumStudioMenuBar")) return null;
    return button;
  }

  doc.addEventListener("pointerover", event => {
    const button = target(event.target);
    if (button === current) return;
    hide();
    if (!button) return;
    absorbTitle(button);
    current = button;
    timer = global.setTimeout(() => { if (current === button && button.isConnected) show(button); }, 350);
  }, true);
  doc.addEventListener("pointerout", event => { if (current && !current.contains(event.relatedTarget)) hide(); }, true);
  doc.addEventListener("pointerdown", hide, true);
  doc.addEventListener("keydown", event => { if (event.key === "Escape") hide(); }, true);
  doc.addEventListener("focusin", event => {
    const button = target(event.target);
    if (!button || !button.matches(":focus-visible")) return;
    hide();
    absorbTitle(button);
    current = button;
    show(button);
  });
  doc.addEventListener("focusout", hide);
  global.addEventListener("scroll", hide, true);

  global.ContinuumToolTips = { describe, tips: TIPS };
})(window);
