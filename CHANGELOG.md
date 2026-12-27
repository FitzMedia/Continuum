# Continuum changelog

Release notes, newest first. The first part is the release history; the second part keeps the detailed notes that used to ship as `CONTINUUM SYSTEM/RUNTIME.txt`.

## Unreleased: pictures and PSD

- New: PSD and PSB files open in Draw with their layers, groups, masks and blend modes, and load as pictures in Image Forge, Scan and Home. Text and layer effects come in as pictures, and a note says what did not carry over.
- New: Reference pictures (Add › Reference pictures…). Front, back, left, right and top pictures stand behind the model, line up by the object in them, and can be moved, resized, faded, mirrored and locked. They save with the project and are never exported or printed.
- New: Back and Left view buttons. Front, Back, Left, Right and Top are now flat, with no perspective, and the grid shows in the side views too.
- New: Pen (Add › Custom shape (pen)…). Click for corners, drag for curves, close it, and make it solid.
- Image Forge combines two or more pictures into one solid, loads several files at once by name, and treats a line drawing as separate parts: each closed area is its own solid, and the parts touch along the lines. One picture is enough; with a back drawing as well, the parts sit on a core. Lines can also be grooves in one piece.
- Large drawings are saved without hitting the browser's storage limit.

## Easier to use

**Find, save, undo mistakes**
- New: Find a tool (Ctrl+K, or the button in the header). Type what you want in everyday words, such as "screw hole" or "fillet". It opens the right studio and runs the tool.
- Saving is one press (Ctrl+S or the Save button). The checks, approval and project package are still there, in File › Check and package design.
- New: a recovery copy of unsaved work every two seconds, offered again after a crash or an accidental close.
- New: cut, copy and paste (also between projects), arrow-key nudge, hide, show, lock, zoom to selection, and a right-click menu on parts.
- New: Quick tour, from Home and the Help menu.

**Menus**
- Rebuilt and renamed in plain words, in the same order in every studio. Tools that are not built yet are hidden; Preferences can show them.
- Built from the hidden list: sketch New, Open and Save, and Print in Draw. New: Space out heights and front to back.
- Keyboard shortcuts you changed yourself for a renamed tool go back to the default. Set them again in Help › Keyboard shortcuts.

**Panels**
- Hole: screw sizes (M2 to M10, #4 to 1/4 in), countersunk heads and cap head pockets.
- New: Check for printing. Size, volume, PLA weight, gaps, bed contact, overhangs, and whether it fits your printer.
- Parts list: rename, hide, lock and delete on each row. Import and export, Repeat, Combine and the inspector are in plain words.
- New shapes stand on the ground beside what is there, instead of floating.

**Sentra**
- 20 new guides, so every menu in every studio has one, including what moved in this update.
- She can make screw holes with countersunk or cap heads, and her check reports bed contact, overhangs and PLA weight.

**Fixed**
- Parts and grid lines showing through each other when zoomed in.
- Fit left the model off-center.
- Drop to ground put turned parts at the wrong height.
- Blueprints and DXF drew the triangles inside flat faces. They now show corners and outlines only.
- New file: `everyday-tools.js`.

## Unreleased: printing, extrude and a new look

**Printing**
- STL and OBJ now stand upright for slicers (Z up). Choose "Animation and game apps" in Model Files for Y up.
- New: export any model as 3MF, with real units and colour.
- New: open PLY files from 3D scanners.
- Cuts now rebuild whole flat faces (`face-merge.js`), so models have far fewer triangles and crossing holes no longer leave gaps.

**Extrude**
- Start a sketch on the Ground, Front or Side plane, with nothing in the scene.
- Live 3D preview with an arrow you drag to set the depth. Arrow keys work too.
- One side, both sides or through all, plus a draft angle.

**Look**
- New theme: graphite panels, one colour per studio, bundled Instrument Sans typeface, drawn icons, sentence case.
- New Home screen. The Grid button is back on the left toolbar.
- Fixed: left toolbar cut off, Blueprint toolbar floating mid-page, Image Forge menus hidden behind empty views.
- New files: `look.js` (shapes, spacing), `icons.js`, theme colours at the top of `continuum.css`, `THIRD_PARTY_NOTICES.md`.

## Unreleased — Pictures for Sentra

- **scene-render.js:** renders any Continuum scene to a PNG outside the browser with the same path tracer and denoiser as Rendering › Render, using the scene's first shot or camera, or an automatic three-quarter view that frames everything. Hard edges keep crisp shading. Sentra's workbench uses it to show a picture of every part and scene she builds.

## Unreleased — Effects (batch 12, part 2): liquids, smoke and fire

- **Liquids** (FX › Fluids › Liquid Simulation, Pour Liquid, Fill Object with Liquid): a block or ball of liquid, a pour from a nozzle (width, speed, direction, frames), or any object turned into liquid. Position-based fluid solver: the liquid keeps its volume (within a few percent), splashes off the ground, colliders and rigid bodies, stays inside an optional tank, and is pushed by wind and turbulence. Thickness (water to honey) and surface tension (droplets pull round). A smooth, sealed surface is rebuilt every frame and shows in the viewport, renders and playblasts.
- **Smoke and fire** (FX › Fluids › Smoke, Fire): a grid solver in a box you size, emitting from a selected object or a ball at the bottom. Heat rises, thick smoke sinks, swirls keep their detail (vorticity), smoke fades and heat cools. Fire is smoke with fuel: fuel burns into heat and soot and the flames glow in renders. Colliders and rigid bodies block the flow; wind and turbulence fields push it.
- **Effects panel:** all liquid, smoke and fire settings, including particle spacing and grid detail.
- **Sentra:** the `effect` operation takes kind `liquid` (source box, sphere, object or nozzle; or `target` to fill an object), `smoke` and `fire` (`target` = what it comes from). New owner guide: "Make liquid, smoke or fire".
- **Limits:** smoke and flames are shown and rendered as soft surfaces, not yet as true volumes; aero (air simulation) and procedural FX graphs are still planned. Liquids are the slowest effect: the first play of a few thousand particles runs at a few frames per second, later playback is instant.
- **Tests:** volume kept in a tank, sealed surface, colliders, pouring, determinism, surface tension, smoke rising and blocked by colliders, flames, Sentra's ops, and a browser test through the FX menus and the renderer.

## Unreleased — Round and chamfer edges

- **Round Edges… and Chamfer Edges…** (3D › Modeling › Edit Mesh). Pick round or chamfer, a size in millimetres, which edges (outside edges, inside corners, or both) and a quality.
- **Exact on basic shapes:** boxes, plates, cylinders, tubes and cones are rounded or chamfered exactly, at real size (a 3 mm round stays 3 mm however big the part), and stay editable: open the panel again to change the size, or set 0 to remove it. The rounding goes into booleans, STL/OBJ/glTF export, print checks and renders.
- **Any solid:** boolean results, combined meshes and imported models are rebuilt by rolling a ball of the chosen radius over the part. Outside edges are rounded, inside corners get real fillets (adds material), or both. Accurate to about a tenth of a millimetre at Standard, always sealed (watertight) and printable; faces and edges that are not rounded keep their sharp shape. This bakes the part into a mesh; one Undo restores it.
- **Sentra:** `add` takes `round: <mm>` or `chamfer: <mm>`, and the new `round` operation rounds any solid (`{ op: "round", target, radius, edges: "outer" | "inner" | "both" }`). New owner guide: "Round or chamfer the edges of a part".
- **Tests:** volumes against the exact formulas, accuracy of the rebuilt shape against an exactly rounded box and a true fillet circle, sealed results on boolean parts, the scene command, Sentra's ops, and a browser test through the menus with Undo.

## Unreleased — Sentra knows Continuum

- **Guides for Sentra:** eight new how-to guides (rendering, batch rendering, materials and the shader graph, the camera sequencer, particles and fields, rigid bodies, cloth/ropes/hair, opening Sentra's scenes). Every menu path in them is checked against the live menus by the tests. Sentra answers "how do I…" questions from them.
- **Open Sentra's scenes:** File › Import Model… now also opens `scene.continuum.json` scene files: objects, cameras, lights, materials, animation, effects, timeline and shots are added to the open project in one undoable step. Names already in use get a number, and every reference follows.
- **Fix:** glTF export no longer fails on scenes containing cloth, ropes or hair; they export as plain meshes.

## Unreleased — Effects (batch 12, part 1)

### FX menus (3D › FX menu set)
- **Particles:** particle systems emitting from a point, inside a sphere or box, or from any object's surface; rate, lifetime, speed, spread, size and their variation, seed, and a particle limit. Particles fall, feel fields, bounce off the ground and colliders, and can carry copies of any object (Particle Instancer), pointing along their motion.
- **Fields:** gravity, wind, turbulence (swirling, divergence-free noise), vortex, radial push or pull, and drag, each with an optional reach.
- **Rigid bodies:** active bodies fall, tumble, collide, stack and come to rest; passive bodies collide and follow their animation. Spheres stay spheres; other shapes use their oriented box. Bounce, friction and mass per body. **Bake Rigid Bodies to Keys** turns the simulation into ordinary keyframes (editable, exportable to glTF and USD).
- **Colliders:** any object can make particles, cloth, ropes, hair and rigid bodies bounce off it.
- **Cloth:** turns a plate into fabric (a grid sized to it) that drapes, hangs from pinned edges or corners (pins can follow another object), stretches and bends as set, and is pushed by wind. Weight in kg/m².
- **Ropes:** between two objects (both ends attached), hanging from one, or on their own.
- **Hair:** grown on any object's surface; roots follow the object, strands sway, curl and keep out of round heads.
- **Effects panel:** every effect's settings, the solver's gravity, steps per frame and ground plane, Re-simulate and Bake.
- Effects play with the Time Slider and appear in renders, playblasts and the camera sequencer. They are worked out again from the scene each time (the same scene always gives the same result), so only their settings are saved. Cloth, ropes, hair and particles are not solid geometry: they never join booleans, STL or print checks.

### Sentra
- New `effect` operation: rigid, passive, collider, cloth, particles, field, rope and hair, with validated settings.

### Fixes
- Saving a project now keeps rigging data (constraints, driven keys, skin weights, blend shapes) and effects; before, those were dropped on save.

### Testing
- 13 new kernel tests with physical checks (free fall against ½gt², resting heights, landing flat, stacking, bounce decay, cloth stretch under 3%, no penetration of colliders, wind drift, rope and hair length within 4%, divergence-free turbulence, pins and attachments that follow animation), a Sentra test, and a browser test that drives the FX menus, plays, renders and bakes.

## Unreleased — Rendering (batch 11, part 3)

### Camera Sequencer (Rendering › Cameras › Camera Sequencer)
- Shots on a track: each shot is one camera over a range of scene frames. Shots play back to back, cutting between cameras; camera animation plays inside each shot.
- Add, rename, retime, switch camera, include/exclude, duplicate and delete shots; drag to reorder; double-click to look through. Every edit is undoable and saved with the project.
- Play the cut in the viewport, scrub the sequence ruler, record a sequence playblast (WebM), save an EDL (CMX 3600) for editing apps, and render every sequence frame through the Render window's batch (numbered `seq_f0001…`, shot list in the manifest). The Render window's batch can also pick "Camera sequence" directly.

### Graphics-card rendering
- The path tracer now also runs on the graphics card (WebGL2): same light transport, materials, glass, lights, environment, depth of field and passes as the processor renderer, so denoising, EXR and batch output are unchanged.
- Shader graphs are compiled to graphics-card code, so procedural textures, image textures (UV, box, UDIM) and bump render there too. Measured against the processor renderer on the same scene: overall image within 0.02%, texture colours within 0.0001%.
- Render window › Quality & lighting › Render on: Automatic, Graphics card, or Processor. Automatic uses the graphics card unless the browser only has software-emulated WebGL.
- Large images are traced in strips so a single draw never runs long enough to trip a graphics driver's timeout.

### Sentra
- New `shot` operation: add a Camera Sequencer shot for a camera and frame range (optionally before another shot).

### Testing
- New unit tests for the sequence timing, EDL timecode, Sentra shots and the GPU graph compiler; browser tests for the sequencer (shots, cut, reorder, undo, EDL, sequence render) and for graphics-card renders matching the processor.

## Unreleased — Rendering (batch 11, part 2)

### Shader graph (Rendering › Lighting / Shading › Shader Graph)
- Node editor for materials: drag nodes, connect sockets, edit settings in the side panel; changes save to the selected objects and a small path-traced preview sphere updates live.
- Nodes: Texture Coordinates, Texture Placement (move, rotate, scale), Checker, Noise, Voronoi, Wave, Gradient, Image, Colour Ramp, Mix, Math, Invert, Bump, colour and number values. Outputs drive base colour, roughness, metalness, emission, transparency and bump.
- Presets to start from: checker, marble, wood, rusty metal, bumpy paint, image texture.
- Graphs are checked before saving (one output, real sockets, no loops) and the problems are listed in plain words.

### Textures
- Image textures uploaded into the project (stored by content hash), with smooth or pixel-sharp sampling, sRGB or data (linear) colour, and repeat.
- UV projection, or box projection from three sides for objects with no UV map. Built-in shapes switch to box automatically.
- UDIM: load a set of tiles at once; tile numbers come from the file names (e.g. `paint.1002.png`).
- Procedural textures are measured in millimetres, so they keep their size on objects of any size.

### Denoiser
- Finished renders are denoised (edge-aware, guided by albedo, normal, depth and per-pixel variance). On the test scene, noise on flat areas drops by more than half while edges and textures stay sharp. Can be turned off or made stronger; EXR files keep the raw image as `noisy.R/G/B`.

### Sentra
- Material operations accept `texture` (checker, marble, wood, rustyMetal, bumpyPaint, or none).

### Testing
- New kernel tests for graph validation, millimetre-scaled checkers, image sampling, UDIM, box projection, UV textures through the renderer, bump mapping and the denoiser; a browser test covering presets, image upload, UDIM and a denoised textured render.

## Unreleased — Rendering (batch 11, part 1)

### Render window (Rendering › Render)
- Path-traced production renderer: progressive (the image sharpens as you watch), runs on every CPU core in background workers, and gives the same pixels however the work is split.
- Materials from the existing editor: colour, metalness, roughness, emission; colours with transparency render as glass (refraction, Fresnel reflection). Soft shadows from light size; spot cones; sun-disc directional lights.
- Scenes with no lights get an automatic three-light studio setup. Background light: Studio, Sky, solid colour or none.
- Interactive render: re-renders whenever the scene or camera changes.
- Passes (AOVs): albedo, normal, depth, object ID, shown in the window and saved as EXR channels.
- Colour management: Standard (sRGB), Filmic (ACES), AgX, raw; exposure and a contrast look. Rendering happens in linear light; EXR keeps it.
- Depth of field: f-stop and focus distance, saved on each camera; "focus on target" button.
- Output: size presets up to 4K and custom sizes, transparent background, PNG or 32-bit float OpenEXR.
- Render layers: object subsets and clay/glossy overrides.
- Batch render: every enabled layer × chosen cameras × optional frame range, saved as one ZIP with a manifest.

### Sentra
- Camera operations accept `f_stop` and `focus_distance`; light operations accept `radius` for soft shadows.

### Testing
- 20 new tests, including physics checks (energy conservation, Lambert's cosine law, inverse-square falloff, unbiased light picking), BVH against brute force, EXR checked against FFmpeg's decoder, and an in-browser render, EXR and batch ZIP test.

## v4.0.0 — PROFESSIONAL TOOLSET

Built on the v3.9.6 desktop baseline, the watertight-export fix, and the Sentra operator link. Every studio gained Adobe- and Autodesk-class tools, and a full automated test suite now guards the whole application. Menu capability coverage rose from 51% to 59% (410 of 693 commands); every remaining PLANNED item stays honestly labeled.

### Drawing

- Non-destructive per-layer adjustments: Levels (RGB + per channel), Curves with a live histogram editor, Color Balance (midtones), Black & White, Invert, Posterize, Threshold, Auto Tone, Auto Color.
- Adjustments render live and are kept in SVG, PNG, JPEG, and WebP export; source pixels are never rewritten.
- Merge Visible and Flatten Image bake every effect with full undo.

### 3D Model

- File › Export glTF (GLB): one named node per part, PBR materials, meters. Opens in Blender, Maya, Unity, Unreal, and web viewers.
- Display › Shaded, Wireframe, Shaded Wireframe (keys 5 / 4 / 6).
- UV › Planar, Cylindrical, Spherical projection. Booleans, Grow/Shrink, Lattice, Auto UV, world mirror, Drop to Floor, Center, Reset Rotation all reachable from the menus.
- Boolean results are watertight in the scene (T-junctions resolved), complementing the watertight STL/OBJ export repair.

### Sketch

- Polygon, Slot, Ellipse, Point; Trim, Extend, Offset (keeps corners joined), Mirror, Move/Copy/Rotate/Scale; construction geometry.
- Concentric, Midpoint, Collinear constraints. Undo/Redo. DXF export (R12, mm). Keys: L R C T E P O X.

### Blueprint

- Linear, Aligned, Angular, Radius, Diameter dimensions; Text and Leader; Measure Distance. Points snap to model edges; values are true model units.
- Vector PDF and Plot / Print (Ctrl+P) on the 420 × 270 mm sheet, with a monochrome plot style. Zoom Extents, pan, Undo/Redo.

### Across The App

- Menu keyboard shortcuts now work (Ctrl+L, Ctrl+M, Ctrl+B, Ctrl+I, Ctrl+E, Ctrl+S, Ctrl+P, …) for whichever studio is in front.
- Fixed: Delete and Ctrl+Z inside Drawing or Sketch also deleted or undid the hidden 3D scene.
- Fixed: Image Forge could reopen almost entirely off-screen; its footer actions were clipped.
- Fixed: home surface icons, Drawing zoom-bar overlap, a dead Drawing menu command.
- One product version (continuum/release.js) feeds the runtime, launcher, kernel, and interface.

### Testing

- npm test runs 70 automated tests: server, menus, geometry engines, adjustments, sketch, PDF, the desktop regression and Sentra operator suites, and browser tests that open every studio and run every implemented menu command.

### Truth Boundary

Unchanged: digital checks are not physical certification, scale stays unresolved until a trusted measurement is supplied, and no printer, machine, upload, or purchasing control is exposed.

## v3.4.0 — PROFESSIONAL GEOMETRY INTEGRATION

This release is built additively on the verified working v3.3.5 production baseline. The existing ADD primitive implementation, seven primitive buttons, Image Forge, Drawing, Sketch, Scan, Blueprint, project data, and Sentra bridge are preserved while a new Professional Geometry Core is added around them.

WHAT IS ACTIVE IN v3.4.0
- Protected v3.3.5 ADD → Box/Cylinder/Sphere/Cone/Plate/Tube/Wedge path remains unchanged.
- Face / edge / vertex component picking and component transforms.
- Extrude, inset, coplanar bevel-region, multi-cut, target weld, duplicate/detach faces.
- Subdivision surfaces, retopology, bridge/fill, normals, UV foundation, lattice and mesh analysis.
- NURBS curves, planar/NURBS surfaces, Loft, Revolve, Sweep, four-boundary/Coons surfaces, Trim, Project Curve, and G0/G1/G2 boundary matching.
- Professional Geometry Core self-test creates a primitive through the protected ADD engine plus a lofted surface through the new geometry kernel.
- Existing v3.3.5 Image Forge remains byte-for-byte unchanged in this release. Automatic Image Forge → Geometry Core handoff is deliberately NOT enabled until the new geometry layer is proven in the live application.

### Truth Boundary

This is not full Maya parity. Rigging, skinning, animation, FX, production rendering, full UV editing/unfolding, interactive Quad Draw, and complete external DCC interchange remain future capability families.

## v1.7.0 — CREATION INTELLIGENCE

Start with:  Start SENTRA Continuum.cmd
Open:        http://127.0.0.1:4319/continuum

WHAT CHANGED IN v1.7.0
- Draw a closed profile, choose its depth and scale, and turn it into editable 3D geometry.
- Import local STL and OBJ models. Disconnected mesh components are separated when the source geometry permits it.
- Export the current project as STL for mesh workflows or OBJ for broadly compatible geometry exchange.
- Repeat selected geometry with editable linear or circular patterns.
- Capture or load six exterior object views and inspect them as an orbitable, zoomable projection.
- Convert scan views into an editable visual-hull draft, then add the result to the persistent Continuum project.
- Create a nondestructive exploded view of modeled components and receive local, confidence-labeled explanations of likely part functions.
- Generate an orthographic blueprint sheet from the current 3D scene and export editable SVG or DXF linework.
- Record measurement and scale evidence so proportional concepts cannot be mistaken for dimensionally grounded plans.
- The release identity, runtime, installer, interface, and integrity manifest agree on v1.7.0.
- The default Windows installation target remains E:\CONTINUUM.

### Core Workflow

Concept Drawing → Editable 3D Draft → Scan / Compare → Exploded View → Blueprint → Export

### Product Surfaces

- Project Hub: local projects, recent history, protected revisions, and project switching
- Drawing: editable vector geometry, layers, grid, snapping, SVG/PNG export, and profile-to-3D creation
- 3D Model: interactive parametric workspace, feature history, measurement, solid operations, patterns, and STL/OBJ exchange
- Object Scan: six-view local photo capture with an orbitable projection and measured-size evidence
- Visual Capture: image and silhouette interpretation into explicitly truth-labeled 3D drafts
- Exploded Intelligence: component separation, nondestructive spatial explosion, and confidence-labeled likely roles
- Blueprints: front/top/right orthographic views, overall dimensions, a parts summary, SVG export, and DXF linework
- Project Truth: purpose, constraints, ripple, proof, history, and inference limits kept with the work

### Accuracy And Truth Boundaries

- A blueprint is accurate to the geometry currently in the project. It is dimensionally grounded only when the model or scan has verified measurements.
- A concept drawing without a known dimension produces a proportional draft, not a fabrication-ready drawing.
- Exterior photographs reveal visible surfaces. They do not reveal sealed interiors, hidden fasteners, internal wiring, wall thickness, material grade, or tolerances.
- Continuum never invents a hidden interior. Internal parts must be supplied by disassembly photos, internal scans such as CT/X-ray where appropriate, an existing CAD model, or direct modeling.
- Part roles are local, rule-based inferences from names, feature history, position, and geometry. LIKELY and POSSIBLE are not proof; UNKNOWN is used when evidence is insufficient.
- Scan projection is a manipulable visual-hull draft, not calibrated metrology or full photogrammetry.
- STL normally carries no unit metadata. Continuum therefore asks the user to choose the assumed import unit.
- SVG and DXF exports are editable 2D linework. Production drawings still require verified tolerances, materials, fits, standards, and manufacturing review.

### Supported Modeling Foundation

- Parametric 2D sketches and drawing-profile extrusion
- Planar-face selection
- Extrude, join, cut, intersect, and dimensioned holes
- Linear and circular repeat patterns
- Reversible feature sources and working branches
- Exact dimensions, constraint state, validation results, and recorded local events
- STL/OBJ import and STL/OBJ export
- Orthographic SVG and DXF blueprint export

### Not Yet Full Cad / Metrology / Engineering

- Calibrated multi-camera photogrammetry, laser/LiDAR reconstruction, CT/X-ray reconstruction, or automatic internal imaging
- General assembly mates and joints
- Fillet, chamfer, shell, sweep, loft, revolve, and a general spline/constraint solver
- Certified GD&T, tolerance-stack, material, structural, thermal, electrical, fluid, medical, or vehicle analysis
- Dedicated electronics schematic and PCB editing
- Universal proprietary-format conversion
- Printer discovery, slicing, connection, monitoring, CNC control, firmware control, purchasing, or external deployment

### Local And Protected

- Runtime: 127.0.0.1:4319
- Project data: local and persistent
- Sentra Core bridge: SEALED
- Existing Sentra build, Neural Core, identity, memory, Teach, PM2, NGINX, databases, secrets, Hook'D Live, and port 4190: NOT MODIFIED
- Printer and machine authority: UNAVAILABLE
- External upload and purchasing: UNAVAILABLE

### Engineering Truth

Continuum contains deterministic local sketch, geometry, history, validation, projection, and drawing operations. Digital analysis is not physical certification. Safety-critical and production decisions require verified measurements, testing, and appropriate independent professional review.

## v1.8.1 ONLINE INTELLIGENCE LINK

Continuum now actively searches for the protected local Sentra endpoint whenever it is running. If authenticated read-only counsel is configured, the user can ask Sentra about the current project and selected geometry from inside Continuum. The bridge does not grant Sentra project mutation, memory write, identity change, hardware, or external action authority. Raw source images remain local in this release.

## v1.8.1 ONLINE LINK

- Fixes v1.8.0 local-only Sentra discovery.
- Continuum launches a secure SSH tunnel to the configured online Sentra VPS and checks the local tunnel endpoint at 127.0.0.1:14190.
- 127.0.0.1:14190 is only the Windows end of the tunnel; the target is Sentra Online.
- No public exposure of remote port 4190 is required.
- Optional VPS link: copy CONTINUUM SYSTEM\sentra-online-link.example.json to sentra-online-link.json and enter your own SSH host and account. No host, username, or password is included in source control.
- No password is stored. Windows SSH may prompt in a separate SENTRA ONLINE LINK window.

PROFESSIONAL 2D STUDIO v3.1.0
The Drawing workspace now follows a professional image-editor architecture rather than a simple vector sketcher. Imported images are preserved as smart sources; layer opacity, blend modes, masks, adjustments, drop shadows, transforms, gradients, typography, brush/pencil/path strokes, and multi-format export are reversible. A capability map tracks the broader Photoshop-class target without claiming unfinished features are already implemented.

PROFESSIONAL STUDIO MENU SYSTEM v3.2.0
--------------------------------------
Each studio now has its own professional application menu bar instead of relying only on tool buttons.

3D Model: File, Edit, Create, Select, Modify, Display, Windows plus Modeling/Rigging/Animation/FX/Rendering menu sets.
Drawing: File, Edit, Image, Layer, Type, Select, Filter, View, Window, Sentra, Help.
Sketch: File, Edit, Sketch, Create, Modify, Constrain, Dimension, Inspect, View, Window, Sentra, Help.
Blueprint: File, Edit, View, Insert, Draw, Modify, Annotate, Dimension, Parametric, Inspect, Output, Window, Sentra, Help.
Object Scan: File, Edit, Capture, Register, Reconstruct, Mesh, Measure, Inspect, View, Export, Window, Sentra, Help.
2D→3D: File, Edit, Image, Mask, Size, Reconstruct, Analyze, View, Export, Sentra, Help.

Implemented menu commands route to real current Continuum controls. Commands for professional capability families that are still under development are clearly marked PLANNED; they do not execute fake operations.

## v3.3.0 IMAGE FORGE

Image Forge is now an evidence-first multi-view reconstruction workspace. Load front, side, and top references together, refine each mask independently, calibrate the views, then run Analyze + Segment. Review the colored component boundaries on the source references before choosing Build 3D. This separation is intentional: a bad segmentation must be visible before it becomes geometry.

## v3.4.0 IMAGE FORGE LOCAL STRUCTURAL SEGMENTATION

Before registration, classify each reference by scope, covered region, and projection. A cropped torso/top image is evidence for that region only; Continuum no longer compares it against missing legs or full-body height. Scale begins UNRESOLVED. Enable Trusted Measurement and enter one known real-world axis only when you have real evidence.

v3.3.5 Image Forge Local Structural Segmentation: structural core/limb placement and anatomical coordinates are local/deterministic. Sentra component JSON is no longer a build-readiness dependency.

## v3.3.5 IMAGE FORGE LOCAL STRUCTURAL SEGMENTATION

- Analyze + Segment first creates a 22-part anatomical structural base locally.
- Core, left/right arm, and left/right leg geometry no longer depends on Sentra returning parseable bounding-box JSON.
- Sentra remains available for later semantic/detail interpretation but cannot block the structural segmentation stage with malformed or anatomically impossible limb responses.
- Side depth remains derived from the side reference mask.

---

# Detailed runtime notes

PROFESSIONAL CREATION STUDIO v3.9.6
- Maya-class capability breadth is now the explicit 3D Studio target: modeling, rigging, animation, look development, procedural FX, and production pipeline.
- This release implements the professional mesh/deformer foundation without falsely claiming unfinished capability families as complete.
- Editable mesh conversion for primitives and CSG-derived solids.
- Topology inspection: welded vertices, triangle/edge counts, boundary edges, non-manifold detection, closed-manifold status.
- Mesh operations: weld, recalculate normals, subdivision, smoothing, conservative auto-remesh, topology-safe reduction fallback, connected-shell separation, symmetry.
- Surface shaping: inflate/deflate, taper, twist, bend, shell, geometry mirror.
- Reversible applied-operation history stored with creator objects.
- Material preview fields: metalness and roughness, rendered through the upgraded local WebGL look-development shader.
- Deterministic natural-language commands can invoke the professional mesh operations on selected objects.
- Existing CSG/sketch/scan/blueprint/Sentra features are preserved.

SENTRA Continuum Professional Creation Runtime v3.9.6

Local creator runtime: 127.0.0.1:4319
Sentra Core bridge: active presence discovery; authenticated counsel remains SEALED by default
Current Sentra production build: NOT MODIFIED
Hardware authority: UNAVAILABLE
External upload/purchasing: UNAVAILABLE

IMAGE FORGE COMPONENT-LOCAL FOUR-VIEW FUSION v3.9.6
- Replaces the centerline-only Top sampling path that turned an entire component into one constant depth slab.
- Each of 56 registered height stations now samples 10 lateral positions. Front/Back define local width; Side constrains depth by height; Top constrains depth by lateral position.
- Side and Top evidence meet as a conservative component-local visual-hull intersection. A whole-object envelope may constrain missing evidence but can never inflate an independently identified component.
- Isolated scanline spikes are rejected and only locally consistent neighboring sections are smoothed, reducing terraces without erasing deliberate armor edges.
- Every separately selectable component records Front, Back, Side, and Top reprojection error in registered reference space. Missing local secondary-view evidence is reported as NOT OBSERVED, never silently replaced with a fabricated match.
- Reprojection warnings remain review guidance for an editable draft; they do not restore the former permanent BUILD 3D deadlock. Unsafe open, non-manifold, inverted, or zero-volume geometry still stops construction.
- The selected-component inspector now uses readable structured fields and can reopen Image Forge with that component highlighted across the views that actually identify it.
- Panel detail rails follow the reconstructed two-dimensional surface profile instead of borrowing one depth value for an entire height row.
- Component meshes use watertight 56 × 20 station rings (10 anterior plus 10 posterior lateral samples) with outward winding and closed-volume validation.
- Blueprint export/import remains bidirectional with stable component IDs and 56 measured Side and Top sections per component. It does not embed or claim recovery of the exact original mesh.
- Scene size, camera distance, reference scale, reconstructed dimensions, and depth ratio have no fixed product maximum. Finite browser, GPU, memory, and numeric capacity still apply.
- Continuum permanently stores owner correction evidence locally. This does not claim remote Sentra model-weight training or silently modify Sentra Online.

IMAGE FORGE CONTOUR-SAFE + BIDIRECTIONAL BLUEPRINTS v3.9.5 (PRESERVED BASELINE)
- Corrects the v3.9.4 failure that paired independently ordered Front and Back perimeter samples and could produce crossed, folded, or blade-like surfaces that still passed a basic watertight-volume check.
- Front and Back now meet through 56 height-registered eight-point cross-section rings. No Front-to-Back perimeter edge is ever created.
- Every component must pass open-edge, non-manifold, collapsed-face, winding, enclosed-volume, crossed-connector, and geometric-fold validation before preview.
- Continuity checks are diagnostic only. They never silently translate a reference-placed child mesh toward an adjacent component.
- Image Forge preview keeps every reconstructed component separately pickable; project commit and Sentra context no longer truncate structural assemblies at 20, 32, or 40 components.
- Reference transforms, component depth ratios, image-derived dimensions, input reference-contour points, camera fit, clip planes, and grid extent have no fixed product-size ceiling. Full input contours are preserved as evidence and registered onto 56 auditable surface stations; 56 is the safe reconstruction contract, not an input cutoff.
- 3D → Blueprint now exports Front, Back, Side, and Top scanline component envelopes with stable IDs plus 56 measured Side and 56 measured Top depth sections per component.
- Blueprint → 3D opens the reversible package in Image Forge and rebuilds separately selectable components without embedding or recovering the exact original mesh.
- Relative model units remain explicitly unresolved; only a declared dimensionally grounded package is reported in millimeters.
- Blueprint packages do not invent parent/child connections from scene order, and hidden geometry remains CALCULATED rather than OBSERVED.
- Direct Blueprint import rejects embedded mesh, vertex, triangle, and preview-mesh fields; four-view correspondence, IDs, contours, dimensions, and optional connections are validated before reconstruction.
- Reference-editor undo, Creator working undo, modifier history, permanent local learning records, owner corrections, pattern instances, imported file bytes, imported triangles, disconnected imported parts, mesh vertices, surface resolution, curve/tube/revolve samples, subdivision levels, brush/smoothing values, sculpt iterations, exploded-view distance, Reality measurements, analysis notes, project/source batches, and Sentra response nesting are not silently truncated by fixed application ceilings. Failure lists and bounded rescan plans are complete instead of being shortened. Mesh identity hashes cover the complete mesh rather than sampled positions. Finite device and process resources still apply.
- Protected request/thumbnail transport limits and a selected printer's real declared machine envelope remain security and physical truth boundaries. They do not cap the Continuum scene or model.
- v3.9.4 unbounded scene support, owner corrections, permanent local learning, movable Image Forge, menus, Drawing, Workspace, Continuum One, and protected project data are preserved.

IMAGE FORGE STRUCTURAL RECOVERY v3.8.5
- Front, Back, Side, and Top are first-class required evidence views.
- Every canvas preserves the original native aspect ratio; Top maps width X against depth Z and is never stretched onto body height.
- The Reference Editor applies reversible translation, uniform or axis-specific scale, and horizontal orientation correction without resampling original pixels; accepted transforms feed the reconstructed surfaces.
- Analyze Structure requires two independent Sentra visibility scans before accepting a component identity or placement.
- Front and Back supply semantic anatomy and connection evidence. Side and Top contribute only independently visible, component-local depth sections; occluded identities remain UNKNOWN.
- Top has width X and depth Z but no body-height axis. The full Top silhouette is never reused as the depth of every Front component.
- Analyze Structure records eight explicit review stages: evidence, anatomy, structural components, cross-view correspondence, visibility-gated side/top sections, connection graph, bounded contradiction rescan, and build readiness.
- Conflicting regions are rescanned at most twice; unresolved evidence remains UNKNOWN and blocks Build 3D.
- Stable component IDs and parent/child connections must agree in Front and Back. Independently visible Side/Top matches are checked on their physically shared axes and constrain depth without forcing hidden matches.
- Build 3D requires 100% of declared digital anchor checks within tolerance. This is not a claim of physical accuracy or engineering certification.
- Front and Back contours both shape the lofted exterior; Side and Top contribute repeated component-clipped depth/width sections only where visibility is confirmed twice.
- Output components remain separate and selectable when added to the project.
- Hidden components, transitions, and internal structure remain inferred or unknown; missing evidence is never replaced with a fabricated secondary-view label.
- If Sentra component JSON remains unusable after bounded retries, the last rescan may recover Front/Back component regions from two independent mask thresholds plus the pose scaffold. These regions are labeled CALCULATED, never OBSERVED.
- If Side/Top component identities remain unresolved, two independent mask thresholds may contribute global shape envelopes only. They do not synthesize component identities, bilateral anatomy, or hidden parts.

IMAGE FORGE TWO-PASS STRUCTURAL VISION v3.8.5
- Sentra supplies bounded visual component detections only after the owner explicitly chooses Analyze Structure.
- Two independent pose/component scans must agree; a deterministic local mask scaffold is used only for crop guidance when a pose landmark is not confirmed.
- Sentra is restricted to semantic naming inside anatomy-bounded regional crops and cannot directly generate geometry.
- Front core / left arm / right arm / left leg / right leg crops are generated from the local scaffold instead of fixed broad rectangles.
- Hybrid or broad labels such as arm+leg or generic left/right leg are rejected for high-detail reconstruction.
- Semantic placement is validated against the local scaffold before any 3D build can be enabled.
- Side/Top component identity comes from two-pass visibility consensus. Depth remains a deterministic local mask measurement clipped to the accepted component box; Sentra never supplies geometry.

INTELLIGENT RECONSTRUCTION v2

### Regional Response Repair

- Full-body front analysis is split into core, arms, and legs passes to avoid provider-response truncation.
- Malformed/truncated JSON is recovered when complete component objects are available, otherwise the affected region is retried once.
- Incomplete front analysis is blocked rather than presented as a finished reconstruction.
- Explicit owner-triggered Sentra reference-image decomposition through the paired secure tunnel
- Complex-source component segmentation instead of one monolithic silhouette
- Front-view normalized component outlines converted into separate beveled solid meshes
- Side/top visual analyses contribute conservative component depth estimates when present
- Intelligent assemblies commit as separately selectable creator objects for exploded-view inspection
- Rough Visual Hull remains available as a local-only fallback and is labeled as such
- Raw source files are not persisted by Sentra; only the selected downscaled reference thumbnail is sent per explicit analysis request
- No internal frame, mechanics, electronics, or hidden geometry is claimed unless separately engineered

### Active Local Abilities

- Drawing profiles converted into editable extruded 3D geometry
- STL and OBJ mesh import with disconnected-component separation where detectable
- STL and OBJ geometry export
- Linear and circular repeat patterns
- Six-view exterior photo capture and manipulable projection
- Scan-view conversion into a truth-labeled visual-hull draft
- Nondestructive exploded component views
- Confidence-labeled local inference of likely modeled-part roles
- Front, Back, Side, and Top orthographic blueprint generation plus reversible Blueprint packages
- Editable SVG and DXF linework export
- Measurement-evidence tracking for dimensionally grounded versus proportional output
- Persistent protected Continuum revisions
- Sentra semantic component localization for complex reference images
- Local per-component pixel-mask contour tracing from the actual front reference
- Semantic shape fallback only when the source pixels cannot isolate a reliable component contour
- Semantic component names recovered from stable IDs instead of generic Component labels

### Mechanical Modeling Foundation

- Direct 3D object movement
- Solid Union / Cut / Intersect and dimensioned Hole features
- Direct planar-face selection by ray/triangle surface picking
- Rectangle, circle/ellipse, and slot profiles anchored to selected planar faces
- New Body, Add/Join, and Cut operations generated normal to selected faces
- Exact width, height, U/V offsets, centering, equality, symmetry, and direction state
- Fully constrained / under-constrained status before feature creation
- Stored feature sources that can be reopened and regenerated

### Truth Boundaries

- Exterior imaging cannot reveal or validate sealed internal parts.
- Scan reconstruction is an editable visual-hull draft, not calibrated photogrammetry or metrology.
- Part-role analysis is an inference from available model evidence, not verified identification.
- Blueprints are accurate to current project geometry; real-world dimensional accuracy requires verified scale evidence.
- SVG/DXF output is editable linework and does not supply manufacturing tolerances, materials, or certification.

### Not Implemented As Complete Professional Cad / Dcc / Engineering Operations

- automatic hidden-interior reconstruction
- calibrated photogrammetry, laser/LiDAR, CT, or X-ray reconstruction
- complete parametric multi-entity spline/constraint solving across all geometry domains
- production-grade arbitrary edge-chain fillet/chamfer and interactive Quad Draw
- full UV editor / seam-aware unfold
- rigging, skinning, animation, FX, production rendering, and full DCC interchange
- threaded/countersunk/counterbored hole standards
- assembly mates, joints, GD&T, FEA, or manufacturing control

All modeling runs locally. Continuum may detect the protected local Sentra endpoint and, when explicitly authenticated, send bounded structured project context for read-only counsel. No printer, machine, remote Sentra memory/model-weight write, Sentra identity change, PM2, NGINX, database, or Hook'D Live control is exposed by this release. Owner-approved Image Forge corrections are persisted only in protected local Continuum data and are supplied as bounded learning context during later analyses.

### V1.8 Intelligence Link

- Continuum actively checks for the protected Sentra endpoint while running.
- Sentra status is visible in the top bar and a dedicated counsel panel.
- Authenticated live_readonly mode is honored when configured; default remains sealed.
- Sentra receives bounded structured project/selection context only; raw source images and files remain local.
- Continuum retains all geometry, validation, revision, and execution authority.

### Online Sentra Link

- Continuum remains local on 127.0.0.1:4319.
- Online Sentra discovery terminates on 127.0.0.1:14190 only as the local end of an SSH tunnel to the Sentra VPS.
- Remote Sentra port 4190 is not exposed publicly by this build.
- The tunnel transports the existing read-only HMAC counsel protocol; it does not grant Sentra mutation authority.

### V1.8.2 Windows Online-Link Fix

- Removed nested cmd.exe / start process spawning from the SSH tunnel launcher.
- OpenSSH now authenticates directly in the Continuum console, avoiding the Windows CreateProcess resource failure.
- Continuum does not start its browser until the forwarded Sentra endpoint is reachable or SSH exits.

### V1.9 Source Intake

- The visible Drop source material here surface is now a real click/drag/drop target.
- Inspected source metadata is attached to the active event-sourced Continuum project.
- Image sources are automatically routed into Image Forge as front/side/top references where possible.
- Sentra counsel receives only bounded source metadata and view roles; raw source bytes remain local.
- Project packages and trace summaries include attached source-material records.

HUMANOID SCAFFOLD v2.2.1
- Sentra reconstruction prompts require anatomical pose landmarks.
- Armor components are anchored to humanoid kinematic chains before mesh creation.
- Left/right separation and head/torso/pelvis/limb ordering are sanity-checked.
- Uncertain component coordinates no longer default to a shared stack.

Continuum v3.1.0 adds the Professional 2D Studio foundation: smart image imports, reversible layer compositing, masks, blend modes, non-destructive filter stacks, brush/pencil/path tools, gradients, typography controls, layer effects, color-profile metadata, and PNG/JPEG/WebP/SVG/project export. The full Photoshop-class capability map is tracked explicitly; advanced pixel selections, healing/clone, native PSD/PSB, Camera Raw parity, native OCIO/HDR processing, animation/video, actions/batch, and generative fill remain staged capabilities rather than falsely reported as complete.

PROFESSIONAL STUDIO MENUS v3.2.0
-------------------------------
Continuum now uses a traditional professional command bar in each creation surface. The main 3D world uses persistent File/Edit/Create/Select/Modify/Display/Windows menus plus Modeling, Rigging, Animation, FX, and Rendering menu sets. Drawing uses File/Edit/Image/Layer/Type/Select/Filter/View/Window/Sentra/Help. Sketch, Blueprint, Object Scan, and 2D→3D each receive domain-specific menus based on their professional workflows.

Every menu item reports one of two truths: implemented commands route to an existing Continuum control; PLANNED commands are visible capability targets and do not pretend an unfinished subsystem exists. The menu architecture uses Continuum styling and code and does not copy another product's interface assets.

IMAGE FORGE v3.3.0
- three simultaneous front / side / top evidence canvases
- full local source retained; working evidence up to 1600 px longest edge
- independent per-view masks instead of one shared threshold assumption
- alignment and dimension calibration report
- object-normalized coordinates across front / side / top
- regional high-resolution Sentra evidence crops for core / arms / legs
- edge, mask, guide, landmark, and semantic-part overlays
- Analyze + Segment is separate from Build 3D
- no semantic assembly is built until the segmentation review stage is complete
- hidden geometry remains inferred unless supported by evidence or measurement

IMAGE FORGE v3.3.3 — EVIDENCE REGISTRATION & SCOPE
- every reference declares Full Object / Region / Detail / Supporting Angle
- every reference declares covered region and projection class
- partial side/top references no longer fail whole-body registration
- registration readiness replaces misleading full-object aspect scoring
- front/side/top landmark passes are compared only along physically shared image axes
- semantic agreement is reported by head / torso / arms / pelvis / legs
- real scale is unresolved by default; pixels are never silently converted to millimeters
- one trusted measurement can anchor scale; only full-object references may derive whole-object axes
- manufacturing STL export remains blocked until width / height / depth are scale-resolved

IMAGE FORGE v3.3.3 — REFERENCE VIEWPORT CORRECTION
- FIT now displays the complete source image at its native aspect ratio; portrait and landscape references are never stretched to the viewport.
- Front / Side / Top canvas cards are substantially taller for professional reference work.
- FOCUS enlarges any one reference while temporarily hiding the other two; ALL VIEWS restores the comparison layout.
- Dedicated Front / Side / Top slots now default to FULL OBJECT / WHOLE OBJECT / NEAR ORTHO. Reclassify only when the source itself is partial or perspective-based.
- Viewport clipping is not evidence cropping. Orthographic occlusion is not treated as missing source data.
- Scale remains unresolved until a trusted real-world measurement is provided.

IMAGE FORGE GUIDED INSPECTION + PERMANENT CORRECTION LEARNING v3.8.5
- Image Forge opens as a non-modal movable, resizable window and can be minimized or maximized without destroying its active evidence session.
- INSPECT 3D minimizes Image Forge so the generated assembly can be examined in the Studio; reopening Forge restores the same session.
- Each reference supports reversible move, resize, nonuniform scale, horizontal flip, and rotation while preserving the original source pixels.
- Yellow structural anchors can be moved directly. Manual positions remain distinct from automatic detections and can be reset or rolled back.
- TEACH + REANALYZE saves the owner correction, reruns structural analysis, and records whether registration and Build 3D improved.
- Learning records, outcome history, model versions, and rollback state persist atomically under Continuum's protected data directory and survive restarts and upgrades.
- Consistent repeated corrections form confidence-scored spatial priors; automatic reuse requires at least two agreeing examples and never overrides an explicit project correction.
- Learning records contain normalized corrections and evidence fingerprints, not raw reference images.
- The live_readonly bridge may receive these bounded learned priors as prompt context, but it cannot mutate remote Sentra weights. Geometry and build authority remain local to Continuum.

IMAGE FORGE STRUCTURAL RECOVERY OVERRIDE v3.8.5
- The earlier deterministic full-body identity projection is superseded.
- Front and Back component bounding boxes require two agreeing Sentra visibility scans.
- Side and Top cannot inherit a full-body ID list; only identities visible twice are accepted.
- Invalid, incomplete, one-pass, occluded, or contradictory evidence remains UNKNOWN and cannot silently become geometry.
- The former 4% registration dead-end is replaced by one final bounded dual-threshold recovery attempt; recovery evidence remains explicitly calculated/inferred and must still pass the full 100% digital placement/connection gate.

IMAGE FORGE WRIST-CONNECTION EVIDENCE REPAIR v3.8.5
- Front and Back are the semantic authority for parent/child component connectivity.
- Side and Top continue to constrain depth and shape, but their semantic component-box gaps are diagnostic only and cannot veto a valid Front/Back anatomical connection.
- A Front/Back component gap above the normal tolerance remains blocked unless a named joint anchor lies near both components and the local source mask supports that anchor at two independent thresholds.
- Connection names such as right-wrist and left-wrist are normalized to the pose system's right_wrist and left_wrist landmark IDs, so moved yellow anchors now participate in the audit.
- Front/Back joint locations must still agree on their shared physical axes. Missing, unsupported, or contradictory anchors remain UNKNOWN and BUILD 3D stays blocked.
- The 100% digital registration requirement is unchanged. This repair removes a false veto; it does not guess geometry or claim physical certification.

IMAGE FORGE DISTAL-LIMB RECOVERY REPAIR v3.8.5
- The final bounded recovery never duplicates landmarks from a failed or unusable Sentra response as though two independent pose scans agreed.
- Recovery landmarks are rebuilt from the current local reference mask. Explicit owner-moved anchors and confidence-gated permanent local priors are then applied without being erased.
- Front/Back arm crops extend beyond the distal wrist/hand anchors so a valid hand cannot be clipped out of a Sentra component request.
- Two threshold-independent local mask passes remain required before a recovered forearm or hand is accepted as a CALCULATED structural hypothesis.
- Recovery records disclose how many prior Sentra landmarks were discarded, the local source used, and that failed Sentra landmark reuse is disabled.
- Connection failures now identify the exact missing parent or child component in each Front/Back view.
- BUILD 3D remains blocked below 100% digital registration. No recovered component is mislabeled OBSERVED, and no Side/Top component identity is fabricated.

IMAGE FORGE CROSS-VIEW MULTI-SECTION SURFACE RECONSTRUCTION v3.4.2
- Intelligent BUILD 3D uses 13 section curves per accepted component.
- Side reference masks provide multiple depth samples inside each confirmed visible component box.
- Top reference masks provide multiple depth samples inside each confirmed visible component box; the global silhouette is never reused per part.
- Cross-view depth is interpolated per contour point before ContinuumGeometryCore LOFT.
- Selected major armor surfaces may receive subdivision refinement; large index buffers use 32-bit indices where required and remain bounded only by finite browser/GPU resources.
- Semantic adjacency fitting reduces floating gaps between chest/abdomen/pelvis, shoulders/arms, and pelvis/legs without unioning articulation gaps.
- Internal front-reference linework can be extracted locally and projected onto generated surfaces as raised seam preview geometry.
- Intelligent BUILD 3D still has no silent legacy prism fallback.
- Observed linework, cross-view evidence, and inferred hidden geometry remain explicitly distinguished.

PROFESSIONAL WORKSPACE MANAGER v3.6.1
- Global WORKSPACE control in the production shell.
- Persistent movable/resizable professional tool panels.
- Focus Canvas mode hides rails/inspector without changing project state.
- Drawing Studio workspace presets: Draw, Focus, Review, Reset.
- Drawing panel positions, panel visibility, zoom, and pan persist locally.
- F = Fit, Home = Center, Tab = Focus Canvas, Shift+Tab = side panels.
- Professional neutral pasteboard replaces the coarse full-stage checkerboard.
- Live canvas coordinate readout and quick navigation controls.
- Existing 3D Geometry Core, Image Forge reconstruction, project data, and Sentra bridge are preserved.

PROFESSIONAL DRAWING UX v3.6.1
- Real layer deletion with undoable Delete Layer and per-layer trash controls.
- Duplicate Layer and Merge Down operate on layers rather than selected objects.
- Persistent vertical and horizontal canvas scroll controls are synchronized with pan/zoom.
- Wider grouped tool rail with visible SELECT / PAINT / ERASE / RETOUCH / CREATE / HISTORY sections.
- Drawing controls use clearer raised, hover, pressed, and active states instead of flat text-button styling.
- Existing 3D Geometry Core, Image Forge reconstruction, project data, and Sentra bridge remain outside this change.

CONTINUUM ONE · ADAPTIVE MOUNT v3.7.0
- One continuous Seed → Ripple → Proof → Make → Reality → Time interaction model.
- Protected purpose, camera pose, lid-clearance intent, and authority boundary survive branch and target changes.
- Low Profile, Balanced, and Reinforced parametric branches remain reversible.
- Deterministic local CSG geometry receives T-junction repair and an exact welded-edge watertight audit before it can qualify for export.
- A CSG singularity stops synthesis visibly and produces no approvable artifact.
- Qualified geometry produces a content-addressed Continuum Build Package.
- Build package includes a valid 3MF mesh package, binary STL, faceted STEP derivative, editable DESIGN.json, Build Contract, deterministic Proof, README, and manifest.
- Fit, wall, preliminary load, build envelope, mesh, support proxy, time, cost, machine boundary, and physical unknowns are visibly separated.
- Exact-artifact approval is one-use, target-scoped, time-limited, and restricted to local package export.
- No printer start, machine command, external upload, purchasing, or silent Sentra learning is available.
- Physical measurements create artifact-bound Reality observations alongside modeled truth.
- Modeled/observed conflicts propose project-only reversible reconciliation patches; modeled truth is never silently overwritten.
- Professional studio menus, workspace manager, Drawing, Geometry Core, Image Forge, Sentra counsel bridge, and existing project history are preserved.

IMAGE FORGE OWNER-LABELED EVIDENCE EDITOR v3.8.6
- ADD + LABEL POINTS is available on Front, Back, Side, and Top references.
- Every point carries a component label, axis role, view, and user-confirmed truth state.
- Points can be added, selected, moved, relabeled, or deleted without altering original reference pixels.
- Side horizontal extents measure depth Z; Side vertical extents measure height Y.
- Top horizontal extents measure width X; Top vertical extents measure depth Z.
- Whole-object envelopes can correct relative width/height/depth proportions before millimeter scale is known.
- Component-labeled extents participate in deterministic structural analysis and component-local Side/Top sections.
- Owner-confirmed evidence is accepted as owner authority, never falsely reported as two independent Sentra detections.
- TEACH + REANALYZE stores the labeled points in the permanent local Continuum learning record and includes them in later Sentra analysis prompts.
- The live_readonly Sentra bridge can receive correction context but cannot mutate remote Sentra model weights.
- Millimeter scale remains unresolved until the owner supplies one trusted measurement; relative X/Y/Z shape is reported separately.
- Pending corrections invalidate Build 3D readiness until they are taught and reanalyzed.

IMAGE FORGE OWNER CONNECTION-PROOF + EXTERIOR ASSEMBLY v3.8.7
- CONFIRM CONNECTIONS lists every failed parent/child link by exact exterior component names and shows the validator's complete failure reason.
- Missing Front/Back component IDs are identified by view, with direct routing into ADD + LABEL POINTS.
- The owner can place or move the true visible connection point in Front and Back; both views remain required and their shared-axis residual must agree.
- Owner connection points can bridge an intentional visible gap between separate armor shells without pretending that mask pixels fill the gap.
- Owner connection proof is permanently labeled USER-CONFIRMED CONNECTION POINT. It is never reported as a Sentra observation.
- Connection anchors persist through Continuum's permanent local learning record and are included as owner context in later Sentra analysis requests.
- Wearable Armor · Human-Fit Aware is the default Image Forge interpretation.
- Continuum and Sentra recognize that a human occupant must fit and articulate inside wearable armor.
- Anatomical terms such as chest, forearm, wrist, thigh, and knee inform component identity, connection order, occupant clearance, joint placement, symmetry, and articulation plausibility.
- Owner-corrected points become design-specific human-fit and articulation evidence in Continuum's permanent local learning record.
- Skin, muscle, bone, skeleton, mannequin, inner torso, inner limbs, and a hidden human body are not authorized geometry.
- Weak exterior contours are no longer shifted toward the legacy humanoid scaffold in Exterior Assembly mode.
- The inferred occupant is a non-geometric reasoning envelope: it is not exported as mesh and cannot stretch, inflate, or reposition visible armor.
- The surface builder rejects internal-body component labels and records HUMAN OCCUPANT FIT REASONING: TRUE, OCCUPANT FIT ENVELOPE MESH GENERATED: FALSE, and INTERNAL HUMAN FORM GENERATED: FALSE.
- Front/Back/Side/Top reference contours and explicit owner evidence remain the geometry authority.
- Existing v3.8.6 owner-labeled extent points, relative X/Y/Z interpretation, movable Forge window, permanent learning, menus, Drawing, Workspace, Continuum One, and project data are preserved.

IMAGE FORGE ANCHOR-BOUNDED RESPONSE RECOVERY v3.8.8
- Sentra answer objects, nested results, fenced JSON, JSON-encoded strings, and complete objects salvaged from a truncated component array are normalized before a response is rejected.
- A structured Sentra answer is never converted to the unusable text "[object Object]".
- Final Front/Back limb recovery no longer tests a fixed generic forearm box against owner-corrected joints.
- Upper arms, elbows, forearms, hands, thighs, knees, shins, and boots are searched between their current fit/articulation anchors.
- Owner-corrected elbow, wrist, hip, knee, ankle, hand, and foot points constrain that search and remain labeled owner-confirmed.
- Only exterior reference pixels found inside the anchor corridor at two independent mask thresholds become CALCULATED component evidence.
- Anchors cannot generate pixels, replace missing mask evidence, create an occupant mesh, or reshape the armor exterior.
- Front and Back must still independently contain the component, and their parent/child connection and shared-axis placement must still agree.
- Exact v3.8.7 connection proof, occupant-aware reasoning, permanent local learning, Side/Top shape authority, menus, Drawing, Workspace, Continuum One, and project data are preserved.

IMAGE FORGE SOLID CROSS-VIEW COMPONENT VOLUMES v3.8.9
- Replaces repeated Front-contour depth stacks with 17 component-local height stations.
- Front and matched Back contours determine each station's width and lateral center.
- Side and independently identified Top components determine local depth; bounded global evidence remains explicitly fallback evidence.
- The global Top silhouette is never reused as hidden lower-body component depth.
- Global-envelope depth on narrow limbs is capped by that component's own visible width so torso depth cannot inflate an arm or leg.
- Every component receives explicit end caps and consistent outward triangle winding.
- BUILD 3D rejects open edges, non-manifold edges, unsafe collapsed faces, inward winding, and non-positive enclosed volume before preview.
- Registered linework remains refinement evidence but is not emitted as unvalidated raised-seam tubes that obscure the base solid.
- The 100% structural gate, scale-unresolved truth state, exterior-only geometry authority, non-geometric human-fit reasoning, permanent local learning, and all v3.8.8 recovery protections are preserved.

IMAGE FORGE REFERENCE-FAITHFUL HARD-SURFACE RECONSTRUCTION v3.9.0
- Corrects the v3.8.9 result that was closed and solid but visually reduced armor components to rounded mannequin-like envelopes.
- High-fill component mask boxes remain observed mask contours instead of being discarded and replaced with generic semantic templates.
- Component silhouettes retain their full ordered row-envelope evidence; convex-hull-only reduction is disabled. v3.9.5 registers that evidence onto 56 safe height stations without truncating the source contour.
- Exterior Assembly mode requires the v3.9.0 contour pipeline and blocks stale v3.8.9 rounded-envelope analysis until the owner runs RE-ANALYZE STRUCTURE.
- A reference-fidelity gate blocks BUILD 3D when too many major Front components still rely on generic envelopes.
- Every exterior component receives a broad registered Front face and matched Back face, preserving the visible armor profile instead of wrapping it around a rounded cross-section tube.
- Front and Back face rims are shallow-beveled; Side and Top evidence calculate the distance and offset between those faces.
- Registered reference linework may produce independently closed shallow panel-detail rails on the visible Front surface.
- Exterior hard-surface faces are not subdivision-smoothed into organic anatomy or mannequin forms.
- Every base component and emitted detail rail remains closed, outward-facing, positive-volume, and independently validated before preview.
- The v3.8.9 manifold safeguards, v3.8.8 response recovery, v3.8.7 owner connection proof, v3.8.6 permanent correction evidence, non-geometric human-fit reasoning, menus, Drawing, Workspace, Continuum One, and project data are preserved.

IMAGE FORGE PANEL-RAIL VOLUME REPAIR v3.9.1
- Corrects the owner-reported BUILD 3D stop on upper-arm, thigh, and shin panel-detail rails whose steep Front-surface slope made a closed thin rail fail the base component's axis-aligned bounding-volume heuristic.
- Panel rails now use an oriented expected-volume check based on segment length, rail width, and actual relief thickness while retaining closed-edge, non-manifold, winding, positive-volume, and collapsed-face checks.
- A genuinely collapsed, open, non-manifold, or unsafe optional detail segment is recorded and omitted; it can no longer discard the independently validated base armor component.
- A failed merged-detail validation restores the already validated base component and records every omitted rail instead of stopping the entire reference-faithful assembly.
- Base armor validation is unchanged and remains strict: open, non-manifold, collapsed, inward, or non-positive-volume component geometry is still blocked.
- v3.9.0 contour fidelity, broad Front/Back faces, bevels, generic-mannequin block, four-view depth, learning data, menus, movable Forge window, Drawing, Workspace, Continuum One, and project data are preserved.

OBJ / STL SOURCE-AXIS NORMALIZATION v3.9.1
- Corrects the owner-confirmed Halo Spartan OBJ import that placed the model's source Z height onto Continuum's Z depth axis and left the complete assembly lying on its back.
- Model Files now exposes Source Up Axis: AUTO, Y UP, Z UP, and X UP. The owner may override orientation before import; Continuum never reports an inferred axis as file-proven.
- AUTO honors a recognizable file-declared up axis, converts a clearly dominant Z height to Continuum Y-up, and otherwise preserves Y-up so long horizontal models are not automatically stood on end.
- Z-up conversion is the orientation-preserving rotation [X,Y,Z] to [X,Z,-Y]. X-up conversion is [-Y,X,Z]. Mesh winding and disconnected-part placement remain intact.
- Stand on Work Plane grounds the entire imported assembly once after axis conversion. Disconnected parts retain their positions relative to one another and are not individually collapsed onto the floor.
- Every imported object records source-axis choice, resolved source axis, workspace Y-up, transform status, grounding status, detection reason, and confidence in its reversible feature metadata.
- Units, materials, tolerances, object identity, and part function remain unproven unless separately supplied; OBJ and STL have no universal up-axis standard.

IMAGE FORGE LOCAL-DEPTH + STABLE HARD-SURFACE FACES v3.9.2
- Corrects the owner-confirmed v3.9.1 result whose chest, head, arms, and leg plates displayed diagonal folded sheets even after all 22 components passed the structural gate.
- Registered Side and Top masks are now the relative-depth authority. Two-threshold local silhouette envelopes are measured on every analysis pass, not only after the final recovery pass.
- Sentra Side/Top component names remain optional semantic refinement. Missing or unusable Sentra depth-map JSON cannot erase locally measured depth, falsely report that depth failed, or block a safe relative-shape build.
- Side measures depth Z across height Y. Top measures depth Z across width X. Owner-labeled Side/Top extents override the corresponding local sections without being mislabeled as Sentra observations.
- When millimeter scale is unresolved, Front width/height, Side depth/height, and Top width/depth proportions now determine the actual relative build dimensions. The interface no longer says RELATIVE X/Y/Z ACTIVE while silently building with unrelated default proportions.
- Every exterior armor component now has one stable planar Front cap and one stable planar Back cap. Local depth is carried through the component's spacing, controlled bevel, and sidewalls instead of warping the cap vertices before triangulation.
- Panel-detail rails are projected onto the stable Front face plane. A varying per-point depth field can no longer fold a broad plate or float its rail segments across diagonal cap triangles.
- Base components remain closed, manifold, outward-wound, positive-volume solids. The v3.9.1 optional-detail repair, OBJ/STL axis normalization, v3.9.0 contour fidelity, learning data, menus, movable Forge window, Drawing, Workspace, Continuum One, and project data are preserved.

IMAGE FORGE DEPTH-CALIBRATED FACETED HARD-SURFACE v3.9.3
- Corrects the owner-confirmed v3.9.2 preview whose inspector reported 0.469 width × 1.000 height × 0.273 depth while the generated mesh measured only about 0.410 width × 1.000 height × 0.105 depth.
- The one-plane-per-component construction is replaced with 17 registered height stations. Each station carries the observed Front width, matched Back width, Side/Top depth, center offset, and a controlled eight-edge armor cross-section.
- Front and Back armor surfaces are piecewise planar between adjacent stations. They can follow depth changes without a single arbitrary triangulated cap and without collapsing the whole component into a flat slab.
- After continuity fitting, the complete preview is calibrated on X, Y, and Z to the registered whole-object dimensions. The builder validates the actual mesh bounds, not merely the numbers displayed by the inspector.
- Scale-unresolved builds preserve relative proportions only; this calibration does not invent millimeters. Resolved-scale builds preserve the owner-supplied physical dimensions.
- Depth calibration rescales the component meshes and panel rails together, then reruns closed-volume, manifold, outward-winding, and positive-volume validation on every component and on the final preview.
- Existing v3.9.2 analyses remain compatible. Rebuild 3D is sufficient after installation; a structural rescan is not required solely for this repair.

IMAGE FORGE REFERENCE-CONTOUR + UNBOUNDED SCENE v3.9.4
- World size, image-derived Width/Height/Depth/Base fields, camera distance, far clipping, and grid extent have no fixed product maximum.
- Camera fit, clip planes, grid spacing, grid extent, and manipulation sensitivity derive from actual scene bounds.
- Large custom meshes use 32-bit indices when the browser/GPU exposes WebGL's required index extension.
- 3,657.6 mm (12 ft) and larger finite-scale reconstruction regressions are validated without the former arbitrary calibration-ratio rejection.
- "No fixed product maximum" does not claim infinite computer resources: finite JavaScript numbers, browser/GPU capabilities, and available memory remain the honest physical boundary.
- Each exterior component uses its sampled 56-point Front and matching Back contours as actual mesh perimeter geometry.
- Side/Top center offsets are measured on the registered depth axis, never multiplied by Front width.
- The correction removes width-amplified posture bends and preserves source contour changes through the beveled closed surface.
