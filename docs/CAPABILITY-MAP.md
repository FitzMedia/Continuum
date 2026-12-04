# Continuum capability map

How each Continuum studio compares with the professional tools it is modeled
on, and what to build next. Menu counts come from the runtime menus
(`npm run capabilities` prints the live numbers). The status markers are:

- ✅ **Implemented:** working in Continuum and reachable from a menu
- 🟡 **Partial:** the core works, but an important professional piece is missing
- ⬜ **Missing:** a planned capability target

Baseline before this work (v3.9.5): **678 menu commands, 343 implemented, 335
planned (51%).** After v4.0.0: **693 commands, 410 implemented (59%).**
Batches 7–10 (drawing layers, 3D scene tools, animation, rigging): **730
commands, 534 implemented (73%).**

| Studio | Before | After |
| --- | --- | --- |
| 3D Model | 53% | 85% |
| Drawing | 60% | 83% |
| Sketch | 49% | 78% |
| Blueprint | 23% | 43% |
| Object Scan | 37% | 39% |
| Image Forge | 74% | 75% |

## Drawing (2D Studio) vs Photoshop and Illustrator

| Capability family | Adobe reference | Continuum |
| --- | --- | --- |
| Layers, opacity, 16 blend modes, masks | Photoshop Layers | ✅ |
| Brush, pencil, eraser family, clone, heal, dodge/burn | Photoshop tools | ✅ |
| Basic filters: brightness, contrast, saturation, hue, blur | Image › Adjustments | ✅ |
| Levels, Curves, Auto Tone/Color, Color Balance, B&W, Invert, Posterize, Threshold | Image › Adjustments | ✅ v4.0 (Vibrance, HDR Toning still ⬜) |
| Adjustment and fill layers, clipping masks, layer groups | Layer menu | ⬜ |
| Merge Down, Merge Visible, Flatten Image | Layer menu | ✅ v4.0 |
| Selections: inverse, color range, select subject, select and mask | Select menu | 🟡 marquee/ellipse/lasso |
| Liquify, Vanishing Point, Camera Raw, Content-Aware | Filter / Edit | ⬜ (large) |
| Pen tool, Pathfinder, Shape Builder | Illustrator | 🟡 paths only |
| Rulers, guides, history panel | View / Window | 🟡 guides render; no rulers or history UI |
| PSD/PSB open and save | File | ⬜ (large) |

## 3D Model vs Maya and Fusion

| Capability family | Autodesk reference | Continuum |
| --- | --- | --- |
| Primitives, transforms, snapping, measure | Maya Create/Modify | ✅ |
| Solid booleans, holes, patterns, face sketches | Fusion Solid | ✅ |
| Booleans from the Mesh menu, grow/shrink selection, lattice, auto UV | Maya Mesh / Select / Deform / UV | ✅ v4.0 |
| Editable mesh: extrude, inset, bevel, bridge, multi-cut, weld | Maya Edit Mesh | ✅ |
| Subdivision, smooth, deformers (bend/twist/taper), NURBS, loft/revolve/sweep | Maya Modeling | ✅ |
| Mirror across world axes, group, center, drop to floor, reset rotation | Modify | ✅ v4.0 |
| Shaded / wireframe / shaded-wireframe display (5 / 4 / 6) | Display | ✅ v4.0 |
| Planar / cylindrical / spherical UV projection | UV | ✅ v4.0 (UV editor, unfold ⬜) |
| Center pivot, freeze transforms, combine meshes, select similar, selection sets | Modify / Select / Mesh | ✅ Batch 8 |
| Cameras (look through, from view) and point/spot/directional lights; Default, Studio, Scene-Lights, Flat viewport lighting; face-normal display | Create / Display / Rendering | ✅ Batch 8 (glTF cameras + KHR_lights_punctual) |
| 3D text from any installed font (holes kept), Save Project As, Print, Preferences, keyboard shortcut editor, generated studio docs | Create / File / Edit / Help | ✅ Batch 8 |
| glTF 2.0 (GLB) export | File | ✅ v4.0 |
| Fillet, chamfer, shell on solids | Fusion Modify | 🟡 shell deformer only |
| Outliner, attribute editor, node editor | Windows | ✅ Outliner + Attribute Editor (Batch 8); node editor ⬜ |
| Keyframes (Set Key S, breakdowns, Key Selected, Shift+W/E/R), Time Slider, playback range, Auto Key, Graph Editor (auto/spline/linear/flat/stepped tangents), Dope Sheet, Euler filter, Bake Simulation, animation layers (override/additive, weight, mute), geometry cache, Playblast (WebM) | Maya Animation | ✅ Batch 9 |
| Animated glTF (TRS samplers) and USD (.usda time samples) | Animation › Cache | ✅ Batch 9 (Alembic ⬜) |
| Joints (Joint Tool, humanoid skeleton, Orient Joint), IK handles with pole vectors, Bind Skin with automatic weights, Paint / Mirror / Copy / Prune weights, blend shapes, clusters, parent/point/orient/aim/scale constraints, control curves, Set Driven Key, rig hierarchy, character sets | Maya Rigging | ✅ Batch 10 |
| Particles, fluids, cloth, hair | FX / Bifrost | ⬜ (large) |
| Path-traced production renderer (progressive, multi-core), interactive render, render layers with material overrides, AOVs (albedo, normal, depth, object ID), colour management (Standard, ACES, AgX, exposure), depth of field, output sizes, PNG and multi-channel OpenEXR, batch render to ZIP | Rendering | ✅ Batch 11 |
| Shader graph (procedural and image textures, texture placement, bump), UDIM tiles, box projection, edge-aware denoiser | Rendering | ✅ Batch 11 part 2 |
| Camera Sequencer (shots, cut playback, sequence playblast, EDL, sequence render), graphics-card path tracing (WebGL2, shader graphs compiled to GPU code, automatic device choice) | Rendering | ✅ Batch 11 part 3 |
| Particles (emitters, instancer), fields (gravity, wind, turbulence, vortex, radial, drag), rigid bodies with bake to keys, colliders, cloth, ropes, hair | FX | ✅ Batch 12 part 1. Liquids, smoke/fire, aero and procedural graphs still ⬜ |

## Sketch vs Fusion and Inventor sketching

| Capability family | Autodesk reference | Continuum |
| --- | --- | --- |
| Line, rectangle, circle, arc, spline on a face | Create | ✅ |
| Coincident, horizontal, vertical, parallel, perpendicular, tangent, equal | Constrain | ✅ |
| Polygon, slot, ellipse, point | Create | ✅ v4.0 |
| Trim, extend, offset, mirror, move/copy/rotate/scale, construction | Modify | ✅ v4.0 |
| Concentric, midpoint, collinear constraints | Constrain | ✅ v4.0 |
| DXF export, undo/redo | File / Edit | ✅ v4.0 |

## Blueprint vs AutoCAD and Inventor drawings

| Capability family | Autodesk reference | Continuum |
| --- | --- | --- |
| Four-view orthographic generation from 3D | Inventor base/projected views | ✅ |
| SVG and DXF linework, reversible Blueprint package | Output | ✅ |
| Overall dimensions, parts summary, title block | Annotate | 🟡 automatic only |
| Interactive drafting: line, circle, arc, offset, trim, fillet | Draw / Modify | ⬜ (large) |
| Interactive dimensions: linear, aligned, angular, radius, diameter; text, leader | Dimension / Annotate | ✅ v4.0 (ordinate, baseline, tolerance ⬜) |
| Vector PDF plot (monochrome option), zoom extents, pan | Output / View | ✅ v4.0 |
| DWG | Output | ⬜ (proprietary format) |

## Object Scan vs ReCap and Meshmixer

| Capability family | Autodesk reference | Continuum |
| --- | --- | --- |
| Six-view capture, orbitable projection, visual-hull draft | ReCap Photo (simplified) | ✅ |
| Decimate, smooth, fill holes on the scan mesh | Meshmixer / ReCap Mesh | ⬜ |
| Distance, angle, area measurement | Measure | ⬜ |
| Point clouds (E57, LAS, PTS), registration | ReCap Pro | ⬜ (large) |
| Photogrammetry / dense multi-view stereo | ReCap Photo | ⬜ (large) |

## Image Forge

| Capability family | Reference | Continuum |
| --- | --- | --- |
| Four-view evidence, masks, anchors, owner corrections, learning | — | ✅ |
| Structural segmentation and contour-safe surface build | — | ✅ |
| Mask feather, expand/contract | Photoshop Select and Mask | ⬜ |
| OBJ / glTF export of the reconstruction | Export | ⬜ |

## Build order

Ranked by value to everyday creation work against implementation risk. Each
batch ships with tests and flips its menu items from PLANNED to working.
Batches 1, 2, 3, and 5 shipped in v4.0.0. Batch 4 was deferred: the Object
Scan studio works from photos and holds no mesh until a draft is created, and
decimate, smooth, and fill holes already exist in the 3D studio's Mesh menu.
Next candidates: Drawing selections (inverse, color range), adjustment and
clipping layers; 3D center pivot, freeze transforms, outliner; Blueprint
ordinate/baseline dimensions; Image Forge mask feather/expand and glTF export.

1. **Drawing adjustments (Photoshop parity core):** Levels, Curves, Auto Tone,
   Auto Color, Color Balance, Vibrance, Black & White, Invert, Posterize,
   Threshold as non-destructive per-layer SVG filters that survive SVG and
   raster export. Merge Layers and Flatten Image.
2. **3D professional wiring (Maya parity):** route the existing booleans,
   selection growth, lattice, and auto-UV to their menus; add mirror, group,
   center, wireframe and shaded-wireframe display, planar/cylindrical/
   spherical UV projection, and glTF 2.0 export.
3. **Sketch editing (Fusion parity):** polygon, slot, ellipse, point; trim,
   extend, offset, mirror; concentric, midpoint, collinear; DXF export.
4. **Scan mesh cleanup (Meshmixer parity):** decimate, smooth, fill holes,
   distance/angle/area measurement, OBJ export.
5. **Blueprint annotation (AutoCAD parity):** interactive dimensions and
   PDF output.

Out of scope for this pass, because each is a product-sized subsystem:
rigging and skinning, FX simulation, a production renderer, PSD/DWG/E57
interchange, photogrammetry, and point-cloud registration. They stay visible
as PLANNED, so nothing claims a capability that does not exist.
