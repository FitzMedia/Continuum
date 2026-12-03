# Continuum capability map

How each Continuum studio compares with the professional tools it is modeled
on, and what to build next. Menu counts come from the runtime menus
(`npm run capabilities` prints the live numbers). The status markers are:

- ✅ **Implemented:** working in Continuum and reachable from a menu
- 🟡 **Partial:** the core works, but an important professional piece is missing
- ⬜ **Missing:** a planned capability target

Baseline before this work (v3.9.5): **678 menu commands, 343 implemented, 335
planned.**

## Drawing (2D Studio) vs Photoshop and Illustrator

| Capability family | Adobe reference | Continuum |
| --- | --- | --- |
| Layers, opacity, 16 blend modes, masks | Photoshop Layers | ✅ |
| Brush, pencil, eraser family, clone, heal, dodge/burn | Photoshop tools | ✅ |
| Basic filters: brightness, contrast, saturation, hue, blur | Image › Adjustments | ✅ |
| **Levels, Curves, Auto Tone/Color, Color Balance, Vibrance, B&W, Invert, Posterize, Threshold** | Image › Adjustments | ⬜ → **Batch 1** |
| Adjustment and fill layers, clipping masks, layer groups | Layer menu | ⬜ |
| Merge Layers, Flatten Image | Layer menu | 🟡 Merge Down only → **Batch 1** |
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
| Booleans from the Mesh menu, grow/shrink selection, lattice, auto UV | Maya Mesh / Select / Deform / UV | 🟡 built but unwired → **Batch 2** |
| Editable mesh: extrude, inset, bevel, bridge, multi-cut, weld | Maya Edit Mesh | ✅ |
| Subdivision, smooth, deformers (bend/twist/taper), NURBS, loft/revolve/sweep | Maya Modeling | ✅ |
| Mirror, group, center to grid, floor | Modify | 🟡 inspector only → **Batch 2** |
| Wireframe / shaded-wireframe display | Display | ⬜ → **Batch 2** |
| Planar / cylindrical / spherical UV projection | UV | ⬜ → **Batch 2** |
| Center pivot, freeze transforms | Modify | ⬜ |
| glTF export | File | ⬜ → **Batch 2** |
| Fillet, chamfer, shell on solids | Fusion Modify | 🟡 shell deformer only |
| Outliner, attribute editor, node editor | Windows | 🟡 object list only |
| Keyframe animation, timeline, graph editor | Animation | ⬜ |
| Rigging, skinning, constraints | Rigging | ⬜ (large) |
| Particles, fluids, cloth, hair | FX / Bifrost | ⬜ (large) |
| Production renderer, render layers, AOVs | Arnold / Rendering | ⬜ (large) |

## Sketch vs Fusion and Inventor sketching

| Capability family | Autodesk reference | Continuum |
| --- | --- | --- |
| Line, rectangle, circle, arc, spline on a face | Create | ✅ |
| Coincident, horizontal, vertical, parallel, perpendicular, tangent, equal | Constrain | ✅ |
| Polygon, slot, ellipse, point | Create | ⬜ |
| Trim, extend, offset, mirror | Modify | ⬜ |
| Concentric, midpoint, collinear constraints | Constrain | ⬜ |
| DXF export | File | ⬜ |

## Blueprint vs AutoCAD and Inventor drawings

| Capability family | Autodesk reference | Continuum |
| --- | --- | --- |
| Four-view orthographic generation from 3D | Inventor base/projected views | ✅ |
| SVG and DXF linework, reversible Blueprint package | Output | ✅ |
| Overall dimensions, parts summary, title block | Annotate | 🟡 automatic only |
| Interactive drafting: line, circle, arc, offset, trim, fillet | Draw / Modify | ⬜ (large) |
| Interactive dimensions: linear, aligned, angular, radius, diameter | Dimension | ⬜ |
| PDF plot | Output | ⬜ |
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
