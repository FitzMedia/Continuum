"use strict";
// How-to guides Sentra uses to teach the owner Continuum's studio tools.
// Returned with the operator link's `capabilities` as `owner_guides`.
// Every `menu` path must name a working menu command (tests enforce it), so
// Sentra never sends the owner to a tool that does not exist. `covers` lists the
// menus a guide teaches ("studio/Menu"); tests fail when any menu has no guide.
const GUIDES = Object.freeze([
  {
    id: "reference-pictures",
    title: "Put pictures behind the model and build to match them",
    when: "The owner has front, back, side or top drawings or photos and wants to line them up in the 3D view and model against them.",
    menu: ["Add › Reference pictures…", "View › Front view", "View › Back view", "View › Left view", "View › Right view", "View › Top view"],
    steps: [
      "In the 3D Model studio choose Add › Reference pictures…, then Choose pictures. PNG, JPG and PSD work, several at once. Put front, back, left, right or top in the file names and each one goes to its own side.",
      "They line up on their own by the object in each picture: same height, centered, feet on the ground. Object height sets how tall the object is in millimetres for all of them.",
      "To adjust one, press the target button on its row and drag the picture, or type Size, Left / right and Up / down. Line them up starts again.",
      "In Right view the front should be on the left. If a side picture faces the wrong way, press Swap left and right, or use Mirror.",
      "Lock the pictures when they agree. Strength makes them fainter; In front of parts shows the lines over the model.",
      "The Front, Back, Left, Right and Top views are flat, with no perspective, so sizes can be compared. Pictures show only from their own side and are never exported or printed."
    ],
    sentra_can: "Sentra can explain this and build parts to the owner's measurements, but the owner chooses the pictures."
  },
  {
    id: "psd-and-picture-models",
    title: "Open a PSD, and build a 3D model from front, back, side and top pictures",
    when: "The owner has a PSD file, or several pictures of one object and wants a 3D model from them.",
    menu: ["Add › 3D from pictures…"],
    menu_paths_in_studio: { drawing: ["File › Open image or PSD…"] },
    steps: [
      "In Draw, File › Open image or PSD… opens a PSD with its layers, groups, masks and blend modes. Text and effects come in as pictures. A note says what did not carry over; the hidden Original look layer shows how it was saved.",
      "For a model, open Image Forge with Add › 3D from pictures… and choose the pictures together. File names with front, back, side and top put them in the right places.",
      "Two or more pictures are combined into one solid. Side picture faces says which way the front points in the side picture. In a line drawing every closed area becomes its own solid part. One front drawing is enough for that; with lines on the back too, the parts sit on a core. The lines only show where one part ends and the next begins: the parts touch, with no space between them. Lines drawn on the object can be set to one piece with grooves instead.",
      "Be honest about the limit: pictures cannot show what they hide, such as the space between an arm and the body. Expect a good starting shape, then refine it against reference pictures."
    ],
    sentra_can: "Sentra can explain this; the owner chooses the files."
  },
  {
    id: "custom-shape",
    title: "Draw a custom shape and turn it into a solid (the pen-tool workflow)",
    when: "The owner wants a shape no primitive gives: a bracket outline, a logo plate, a cam, a gusset.",
    menu: ["Add › Custom shape (pen)…", "Add › Sketch on a part…", "Modeling › Mesh › Join meshes without cutting"],
    steps: [
      "Quickest way: Add › Custom shape (pen)…. Click for corners, click and drag for curves, click the first point to close it, then Sketch › Finish and make 3D. Backspace takes back a point.",
      "In the 3D Model studio choose Add › Sketch on a part… (SKETCH on the left rail) and click the face or ground plane to draw on.",
      "In the Sketch studio draw the outline with Line, Spline (click points, then Finish spline), 3-Point Arc, Rectangle, Circle, Ellipse, Polygon or Slot. A closed shape inside another becomes a hole.",
      "Set exact sizes: select an edge, type a number in Size to set, then Set size of selection. Constrain › Horizontal, Parallel, Tangent, Equal… lock the shape; Modify › Trim, Extend, Offset, Mirror tidy it.",
      "Sketch › Finish and make 3D, choose a depth, and add it as a new body, join it, or cut it from the part.",
      "Resize or place it exactly afterwards with Move/Rotate/Scale (W/E/R) or Window › Properties."
    ],
    sentra_can: "Sentra can build the same thing herself with an extrude op whose profile kind is \"sketch\" (a list of points), or rect/circle/ellipse/polygon/slot.",
    menu_paths_in_studio: { sketch: ["Create › Pen", "Create › Spline", "Create › Finish spline", "Dimension › Set size of selection", "Sketch › Finish and make 3D"] }
  },
  {
    id: "round-edges",
    title: "Round or chamfer the edges of a part (fillets)",
    when: "Sharp edges should be softened: a rounded case, a filleted bracket corner, a chamfered lead-in, a part that is nicer to hold or prints without sharp corners.",
    menu: ["Modeling › Solid › Round edges…", "Modeling › Solid › Chamfer edges…"],
    steps: [
      "Select the part and choose Modeling › Solid › Round edges… (or Chamfer edges… for a 45° cut).",
      "Type the size in millimetres. For boxes, plates, cylinders, tubes and cones the rounding is exact and stays editable: open the panel again to change it, or set 0 to remove it.",
      "For anything else (a boolean result, a combined mesh, an imported STL) choose which edges: Outside edges rounds every convex edge, Inside corners fills every concave corner with a fillet, Both does both. The part is rebuilt to about a tenth of a millimetre at Standard quality; use Fine for small radii.",
      "Round after the booleans are done, because the rounding bakes the part into a mesh. Undo (Ctrl+Z) restores the original.",
      "A radius larger than half the thinnest wall removes that wall, so keep it below that."
    ],
    sentra_can: "Sentra can do this herself: give an add op round: <mm> or chamfer: <mm> for an exact rounded primitive, or use the round op ({ op: \"round\", target, radius, edges: \"outer\" | \"inner\" | \"both\" }) on any solid, such as a boolean result."
  },
  {
    id: "freeform-surface",
    title: "Make a freeform or organic surface",
    when: "The shape is curved in 3D rather than a flat profile with depth.",
    menu: ["Modeling › Surface › Smooth curve", "Modeling › Surface › Loft between curves", "Modeling › Surface › Spin a curve", "Modeling › Surface › Sweep along a path"],
    steps: [
      "Draw two or more cross-section curves with Surface › Smooth curve.",
      "Select them and use Surface › Loft between curves (between sections), Spin a curve (around an axis), or Sweep along a path.",
      "Use Mesh › Subdivide or Smooth, and Bend › Bend/Twist/Taper to refine."
    ]
  },
  {
    id: "text",
    title: "Add raised or engraved 3D text",
    when: "Labels, logos, nameplates.",
    menu: ["Add › 3D text…", "Modeling › Solid › Cut one part with another", "Modeling › Solid › Combine parts"],
    steps: [
      "Add › 3D text…: type the text, pick a font, height and depth. Letters keep their holes.",
      "Move it onto the part. For raised text use Solid › Combine parts; for engraved text sink it in and use Solid › Cut one part with another."
    ],
    sentra_can: "Sentra cannot rasterize fonts on the server; she asks the owner to place text, or approximates block letters with extrude sketch profiles."
  },
  {
    id: "scene",
    title: "Organize and inspect the scene",
    when: "Many parts, renaming, exact values, reusing selections.",
    menu: ["Window › Outliner", "Window › Properties", "Select › Select similar shapes", "Select › Saved selections…", "Arrange › Freeze transforms", "Arrange › Center pivot", "Modeling › Mesh › Join meshes without cutting"],
    steps: [
      "Window › Outliner lists everything; double-click to rename, eye/lock icons hide or lock.",
      "Window › Properties edits exact position, rotation, size, color, material, and camera/light settings.",
      "Select › Select similar shapes picks every object of the same type (also Size and Color variants); Select › Saved selections… saves a selection by name.",
      "Arrange › Freeze transforms bakes rotation into the mesh; Arrange › Center pivot moves the pivot to the middle; Mesh › Join meshes without cutting merges objects into one mesh without a boolean (Split into separate pieces undoes it)."
    ]
  },
  {
    id: "cameras-lights",
    title: "Set up cameras and lighting for a presentation view",
    when: "The owner wants a repeatable hero angle or to judge the shape under real lighting.",
    menu: ["Add › Camera", "Add › Point light", "Add › Spot light", "Add › Sun light", "View › Use scene lights", "View › Studio lighting", "View › Look through selected camera", "File › Save picture of this view"],
    steps: [
      "Orbit to the angle you like and choose Add › Camera: it is placed at the current view.",
      "Add lights from the Add menu, then View › Use scene lights (Alt+7) to see them; View › Studio lighting gives a neutral three-point setup.",
      "Select a camera and View › Look through selected camera to return to its view; File › Save picture of this view captures it.",
      "Cameras and lights export with glTF."
    ],
    sentra_can: "Sentra places them with the camera and light ops."
  },
  {
    id: "animate",
    covers: ["main-3d/Animation"],
    title: "Animate parts (keyframes)",
    when: "Show how a mechanism moves, make a turntable, explain an assembly.",
    menu: ["Animation › Playback › Time slider", "Animation › Key › Set key", "Animation › Key › Auto key", "Animation › Curves › Graph editor", "Animation › Curves › Dope sheet", "Animation › Playback › Playblast", "Animation › Cache › Export animated glTF", "Animation › Cache › Export USD animation (.usda)"],
    steps: [
      "Switch the menu set (top right) to Animation and open Animation › Playback › Time slider; set the start, end and fps.",
      "Go to a frame, move or rotate the object, press S (Animation › Key › Set key). Repeat at other frames. Auto Key keys every change for you.",
      "Shape the motion in Animation › Curves › Graph editor (tangent types: auto, spline, linear, flat, stepped) or retime in the Dope Sheet.",
      "Alt+V plays. Animation › Playback › Playblast saves a WebM video; Animation › Cache › Export animated glTF or USD takes the animation to Blender, Maya, Unreal."
    ],
    sentra_can: "Sentra keys objects with the key op and sets the range with the timeline op."
  },
  {
    id: "rig",
    covers: ["main-3d/Rigging"],
    title: "Rig a character or mechanism",
    when: "A figure that should bend at joints, or linked parts that follow each other.",
    menu: ["Rigging › Skeleton › Humanoid skeleton (with IK)", "Rigging › Skeleton › Create joints", "Rigging › Skeleton › IK handle", "Rigging › Skin › Bind skin", "Rigging › Skin › Paint skin weights", "Rigging › Constrain › Parent constraint", "Rigging › Control › Control curves", "Rigging › Control › Set driven key"],
    steps: [
      "Switch the menu set to Rigging. For a figure, select the body and choose Rigging › Skeleton › Humanoid skeleton (with IK); for anything else use Rigging › Skeleton › Create joints and click joint positions in the view (Enter to finish).",
      "Select the mesh and a joint, then Rigging › Skin › Bind skin. Move the IK handles (red crosses) to pose arms and legs.",
      "Fix any pinching with Rigging › Skin › Paint skin weights (pick an influence, brush add/subtract/replace/smooth); Mirror Skin Weights copies one side to the other.",
      "For mechanisms skip skinning: Rigging › Constrain › Parent constraint makes one part follow another (select the leader first, the follower last).",
      "Rigging › Control › Control curves adds handles that drive joints; Rigging › Control › Set driven key links one value to another (a lever angle opening a door)."
    ],
    sentra_can: "Sentra builds humanoid skeletons (skeleton op), binds meshes (bind op), and adds constraints (constrain op); posing is rotate on joints or move on IK handles."
  },
  {
    id: "export",
    title: "Get the model out",
    when: "Printing, sharing, or moving to another program.",
    menu: ["File › For 3D printing (3MF)", "File › Export STL", "File › Export OBJ", "File › Export glTF (GLB)", "File › Save project as…", "File › Print picture and parts list…"],
    steps: [
      "Printing: File › Check for printing…, then File › For 3D printing (3MF). STL also works. Other 3D apps: File › Export glTF (GLB) (keeps parts, materials, cameras, lights and animation) or OBJ.",
      "File › Save project as… makes a copy of the whole project; File › Print picture and parts list… prints the current view with a parts list.",
      "Exports and final saves are the owner's: Sentra prepares drafts, the owner approves."
    ]
  },
  {
    id: "render",
    covers: ["main-3d/Rendering"],
    title: "Render a finished image (the production renderer)",
    when: "The owner wants a photoreal still: product shots, portfolio images, client previews.",
    menu: ["Rendering › Render › Render current frame", "Rendering › Render › Interactive render", "Rendering › Render Setup › Output settings", "Rendering › Render Setup › Color management", "Rendering › Render Setup › AOVs / passes", "Rendering › Cameras › Depth of field"],
    steps: [
      "Switch the menu set to Rendering and choose Rendering › Render › Render current frame. The Render window opens and the image sharpens as samples add up; Stop ends it early.",
      "Pick the camera at the top (Current view or a scene camera). Output sets the size (HD, Full HD, 4K, custom) and PNG or 32-bit OpenEXR; Transparent background drops the backdrop.",
      "Quality & lighting: Samples per pixel (64 is a good start, 256 for finals), light bounces, Denoise finished renders (on by default), and Render on: Automatic uses the graphics card when it can, otherwise every processor core. Both give the same image.",
      "No lights in the scene? It uses a studio three-light setup. Background light: Studio, Sky, a solid colour, or none.",
      "Color Management: Filmic (ACES) or AgX look like a camera; Standard is plain sRGB. Exposure brightens or darkens without re-rendering.",
      "Depth of field lives on the camera: a lower f-stop blurs more; focus distance 0 focuses where the camera looks.",
      "Interactive Render re-renders as you move things. Save writes PNG or EXR (EXR keeps the passes: albedo, normal, depth, object ID)."
    ],
    sentra_can: "Sentra places cameras (camera op with f_stop and focus_distance) and lights (light op with radius for soft shadows); the owner presses Render."
  },
  {
    id: "batch-render",
    title: "Render many images or an animation at once",
    when: "Turntables, every camera angle, frame sequences, layered passes for compositing.",
    menu: ["Rendering › Render › Batch render", "Rendering › Render Setup › Render layers"],
    steps: [
      "Rendering › Render Setup › Render layers: add layers that show only some objects, or override materials (clay, glossy) for a quick look-dev pass.",
      "Rendering › Render › Batch render: choose which cameras (current, all scene cameras, or the camera sequence) and, for animation, a frame range and step.",
      "Everything is saved into one ZIP with a manifest; EXR keeps every pass for compositing."
    ]
  },
  {
    id: "materials",
    title: "Make materials and textures (the shader graph)",
    when: "Wood, marble, painted metal, labels and decals, worn or bumpy surfaces, the owner's own photos as textures.",
    menu: ["Rendering › Lighting / Shading › Shader graph", "Rendering › Lighting / Shading › Apply material", "Rendering › Texturing › Procedural textures", "Rendering › Texturing › Image textures", "Rendering › Texturing › Texture placement", "Rendering › Texturing › UDIM workflows"],
    steps: [
      "Select the object and choose Rendering › Lighting / Shading › Shader graph. Start from a preset (checker, marble, wood, rusty metal, bumpy paint, image) and watch the preview ball update.",
      "Add nodes from the left (Noise, Voronoi, Waves, Gradient, Image, Colour Ramp, Mix, Maths, Bump…). Drag from a dot on the right of one node to a dot on the left of another to connect them; select a wire or node and press Delete to remove it.",
      "Plug results into the Material Output: base colour, roughness, metalness, emission, alpha (see-through) and normal (bump).",
      "Rendering › Texturing › Image textures uploads a picture. Objects without a UV map (built-in shapes) get it projected from three sides automatically; Texture Placement moves, turns and scales it.",
      "UDIM Workflows loads a set of tiles named like paint.1001.png, paint.1002.png.",
      "Simple looks without a graph: Apply Material, or the Metal, Paint and Rubber presets."
    ],
    sentra_can: "Sentra sets colour, metalness, roughness and a procedural texture (material op with texture: checker, marble, wood, rustyMetal or bumpyPaint)."
  },
  {
    id: "camera-sequence",
    title: "Cut between cameras (the camera sequencer)",
    when: "An animation that switches angles: an intro wide shot, a close-up, an overhead view.",
    menu: ["Rendering › Cameras › Create camera", "Rendering › Cameras › Camera sequencer", "Rendering › Render › Batch render"],
    steps: [
      "Make a camera for each angle (Rendering › Cameras › Create camera places one at the current view).",
      "Rendering › Cameras › Camera sequencer opens the shot track. Add shot uses the selected camera; give each shot a name and a start and end frame. Drag shots to reorder; double-click one to look through it.",
      "Play sequence previews the cut; Playblast records it as video; Save EDL hands the cut to an editing app.",
      "Render sequence renders every frame of every shot into one ZIP, numbered in order."
    ],
    sentra_can: "Sentra adds shots with the shot op (camera, start, end)."
  },
  {
    id: "particles",
    title: "Particles and forces (sparks, dust, snow, streams)",
    when: "Lots of small things moving: sparks, spray, falling snow, smoke-like puffs, confetti.",
    menu: ["FX › Particles › Particle system", "FX › Particles › Emitters", "FX › Particles › Particle instancer", "FX › Fields / Solvers › Gravity / turbulence fields", "FX › Fields / Solvers › Effects panel…"],
    steps: [
      "Switch the menu set to FX. FX › Particles › Particle system adds a stream from a point; select an object first and use FX › Particles › Emitters to emit from its surface.",
      "In the Effects panel set particles per second, first and last frame, lifetime, speed, spread and size. Press Play (Alt+V) to watch.",
      "FX › Fields / Solvers › Gravity / turbulence fields adds a force; in the Effects panel change it to wind, vortex, radial push/pull or drag, and give it a reach if it should only act nearby.",
      "Particle Instancer: select a small object and the particle system to put a copy of that object on every particle (pointing along its motion).",
      "Particles bounce off the ground and any collider (FX › Fields / Solvers › Collision solver)."
    ],
    sentra_can: "Sentra adds particle systems and fields with the effect op (kind particles or field)."
  },
  {
    id: "rigid-bodies",
    title: "Drop, stack and knock things over (rigid bodies)",
    when: "Objects falling onto a table, a stack collapsing, dice rolling, packaging drop tests.",
    menu: ["FX › Fields / Solvers › Rigid body solver", "FX › Fields / Solvers › Collision solver", "FX › Fields / Solvers › Bake rigid bodies to keys", "FX › Fields / Solvers › Effects panel…"],
    steps: [
      "Select the objects that should fall and choose FX › Fields / Solvers › Rigid body solver. Select the table, floor or obstacles and choose Collision Solver.",
      "Press Play. The ground plane is on by default; gravity, steps per frame and the ground height are in the Effects panel under Solver.",
      "Per object: mass, bounce and friction. Spheres collide as spheres; other shapes as their box.",
      "FX › Fields / Solvers › Bake rigid bodies to keys turns the motion into keyframes you can edit and export to glTF or USD."
    ],
    sentra_can: "Sentra marks objects with the effect op (kind rigid, passive or collider)."
  },
  {
    id: "liquids-smoke-fire",
    covers: ["main-3d/FX"],
    title: "Make liquid, smoke or fire",
    when: "Water filling or pouring, a splash, a dam break, a candle flame, a campfire, a smoking chimney.",
    menu: ["FX › Fluids › Liquid simulation", "FX › Fluids › Pour liquid", "FX › Fluids › Fill object with liquid", "FX › Fluids › Smoke", "FX › Fluids › Fire"],
    steps: [
      "Switch the menu set to FX. For a block of liquid choose FX › Fluids › Liquid simulation; to pour from a spout choose Pour Liquid; to turn a shape into liquid select it and choose Fill Object with Liquid.",
      "In the Effects panel set the size, the particle spacing (smaller = more detail but slower; start at 4–5 mm), thickness (0 water … 1 honey) and surface tension. Give it a Tank (width, height, depth) to keep it in a box, or make objects Colliders so it splashes off them.",
      "For smoke or fire select the object it should come from (or nothing for a ball at the bottom) and choose FX › Fluids › Smoke or FX › Fluids › Fire. The box it lives in is set by Box size; Detail sets how fine it is. Fire is smoke with fuel: raise Fuel for bigger flames.",
      "Wind and turbulence fields push smoke, fire and liquid; colliders and rigid bodies block them.",
      "Press Play. The first run takes a while (liquids are the slowest); later playback is instant. The liquid surface, smoke and flames show in the viewport and in renders."
    ],
    sentra_can: "Sentra can add these herself with the effect op: kind \"liquid\" (settings.source box | sphere | object | nozzle, or target to fill an object), kind \"smoke\" or kind \"fire\" (target = what it comes from)."
  },
  {
    id: "cloth-hair",
    title: "Cloth, ropes and hair",
    when: "A tablecloth or flag, a cover draped over a product, a hanging cable or rope, fur or hair on a character.",
    menu: ["FX › Cloth / Hair › Cloth", "FX › Cloth / Hair › Ropes / strands", "FX › Cloth / Hair › Hair / groom", "FX › Fields / Solvers › Collision solver", "FX › Fields / Solvers › Effects panel…"],
    steps: [
      "Cloth: select a plate and choose FX › Cloth / Hair › Cloth. Mark what it should rest on with Collision Solver, then press Play. In the Effects panel pin the top edge or corners (a flag or curtain), and set weight, stretch and bend.",
      "Wind from a field blows cloth; pins can follow another object (a pole that moves).",
      "Ropes: select two objects and choose Ropes / Strands to hang a rope between them (one object: it hangs from it).",
      "Hair: select an object and choose Hair / Groom; set count, length, thickness, stiffness and curl. It sways as the object moves and stays outside round heads.",
      "These render normally but are not solid parts: they never go into booleans, STL or print checks."
    ],
    sentra_can: "Sentra sets up cloth, ropes and hair with the effect op (kind cloth, rope or hair)."
  },
  {
    id: "sentra-scenes",
    title: "Open a scene Sentra set up",
    when: "Sentra built a scene (props, cameras, lights, materials, animation, effects) on her workbench and the owner approved it.",
    menu: ["File › Import model or 3D scan…"],
    steps: [
      "Approve the scene in chat (\"approve design <id>\"). Sentra saves scene.continuum.json and scene.glb in her exports folder and tells you where.",
      "In Continuum choose File › Import model or 3D scan…, press Import STL, OBJ or scene, and pick scene.continuum.json. Everything is added to the open project in one step; Undo removes it.",
      "Names that are already used get a number added, and every link (targets, attachments, shot cameras) follows the new name.",
      "scene.glb opens in Blender, Maya, Unreal or any glTF viewer."
    ],
    sentra_can: "Sentra builds scene designs on her workbench when asked to set up a shot, a render, an animation or a simulation."
  },
  {
    "id": "whats-new",
    "title": "What changed in the easier-to-use update",
    "when": "The owner cannot find a tool that used to be somewhere else, or asks what is new.",
    "menu": [
      "Help › Find a tool…",
      "Help › Quick tour",
      "Help › Keyboard shortcuts…",
      "Help › List of every tool…"
    ],
    "steps": [
      "Any tool: press Ctrl+K and type it in everyday words. It opens the right studio and runs the tool.",
      "Menus moved: Create is now Add, Modify is Arrange, Display is View. Boolean Union is Solid › Combine parts, Boolean Difference is Solid › Cut one part with another, Attribute Editor is Window › Properties, Model Files is Window › Import and export.",
      "Tools that are not built yet are hidden. Edit › Preferences… can show them. Never send the owner to one of those.",
      "Shortcuts the owner had changed for a renamed tool went back to the default; set them again in Help › Keyboard shortcuts…."
    ],
    "covers": [
      "main-3d/Help",
      "main-3d/Window"
    ]
  },
  {
    "id": "start-save",
    "title": "Start, save and get work back",
    "when": "New project, saving, undo, or Continuum closed before saving.",
    "menu": [
      "File › New project…",
      "File › Open project…",
      "File › Save",
      "File › Save project as…",
      "Edit › Undo",
      "Edit › Redo",
      "Edit › Discard all unsaved changes",
      "Edit › Preferences…"
    ],
    "steps": [
      "Ctrl+S or the Save button saves in one press. The bar at the bottom says Saved when there is nothing left to save.",
      "Continuum also keeps a recovery copy every couple of seconds. After a crash or an accidental close it offers the work back when the project opens: Bring it back, or Discard it. The copy lives in that browser on that computer.",
      "Ctrl+Z undoes and Ctrl+Shift+Z redoes. Edit › Discard all unsaved changes returns to the last save.",
      "File › Check and package design… runs the design checks and asks the owner to approve before writing a project package. It is separate from saving."
    ],
    "covers": [
      "main-3d/File"
    ],
    "sentra_can": "Sentra can create drafts and read projects. Saving as final and approving stay with the owner."
  },
  {
    "id": "shapes-edit",
    "title": "Add shapes and edit them",
    "when": "Basic building: add, move, turn, resize, copy, hide, lock, rename.",
    "menu": [
      "Add › Shape…",
      "Edit › Cut",
      "Edit › Copy",
      "Edit › Paste",
      "Edit › Duplicate",
      "Edit › Delete",
      "Arrange › Move",
      "Arrange › Rotate",
      "Arrange › Resize",
      "Arrange › Hide selected",
      "Arrange › Show everything",
      "Arrange › Lock or unlock",
      "Window › Parts list"
    ],
    "steps": [
      "Add › Shape… puts a box, cylinder, sphere, cone, plate, tube or wedge on the ground beside what is there.",
      "Click a part, then W moves, E turns, R resizes. Exact numbers are in the panel on the right.",
      "Arrow keys nudge 1 mm, with Shift 10 mm. Page Up and Page Down raise and lower.",
      "Right-click a part for everything you can do with it. Shift-click selects more than one.",
      "Ctrl+X, Ctrl+C and Ctrl+V cut, copy and paste, also between projects. H hides, Shift+H shows everything.",
      "Window › Parts list has every part with rename, hide, lock and delete on each row."
    ],
    "covers": [
      "main-3d/Edit",
      "main-3d/Add",
      "main-3d/Select"
    ],
    "sentra_can": "Sentra does this with add, move, rotate, resize, remove and group."
  },
  {
    "id": "arrange",
    "title": "Line up, space out and place parts",
    "when": "Parts should be even, centered, mirrored or sitting on the ground.",
    "menu": [
      "Arrange › Line up left to right",
      "Arrange › Line up heights",
      "Arrange › Line up front to back",
      "Arrange › Space out left to right",
      "Arrange › Space out heights",
      "Arrange › Space out front to back",
      "Arrange › Drop to ground",
      "Arrange › Center on the grid",
      "Arrange › Straighten",
      "Arrange › Flip left to right",
      "Arrange › Group",
      "Modeling › Solid › Repeat…"
    ],
    "steps": [
      "Select two or more parts, then Arrange › Line up…. Space out needs at least three.",
      "Arrange › Drop to ground sets each selected part on the grid, also when it is turned. Arrange › Straighten removes the turn.",
      "Arrange › Flip… mirrors a part. Ctrl+G groups, Ctrl+Shift+G ungroups.",
      "Modeling › Solid › Repeat… makes evenly spaced copies in a line or a circle."
    ],
    "covers": [
      "main-3d/Arrange"
    ],
    "sentra_can": "Sentra uses move, rotate, mirror, pattern and group."
  },
  {
    "id": "look-around",
    "title": "Move around the 3D view",
    "when": "The owner is lost in the view, or wants to see inside.",
    "menu": [
      "View › Fit everything",
      "View › Zoom to selection",
      "View › 3D view",
      "View › Front view",
      "View › Right view",
      "View › Top view",
      "View › Grid",
      "View › See through parts",
      "View › Solid",
      "View › Wireframe",
      "View › Lighting options…"
    ],
    "steps": [
      "Drag turns the view, right-drag slides it, scroll zooms. F zooms to the selection and Home fits everything.",
      "G shows or hides the grid; there is also a Grid button on the left toolbar.",
      "View › See through parts and View › Wireframe show what is inside."
    ],
    "covers": [
      "main-3d/View"
    ]
  },
  {
    "id": "combine-cut",
    "title": "Join parts or cut one with another",
    "when": "Two shapes should become one, or one should leave a hollow in the other.",
    "menu": [
      "Modeling › Solid › Combine parts",
      "Modeling › Solid › Cut one part with another",
      "Modeling › Solid › Keep only the overlap",
      "Modeling › Solid › Hollow out"
    ],
    "steps": [
      "Overlap the parts, click the first, Shift-click the others, then Solid › Combine parts.",
      "To cut, select the part to keep first. The others are cut out of it.",
      "The originals are kept, hidden. Bring originals back in the panel undoes the join.",
      "Solid › Hollow out leaves walls of the thickness you type."
    ],
    "covers": [
      "main-3d/Modeling › Solid"
    ],
    "sentra_can": "Sentra uses boolean (union, subtract, intersect), cut, and deform with kind shell."
  },
  {
    "id": "screw-holes",
    "title": "Holes that fit a screw",
    "when": "A mounting hole, a countersunk flat-head screw, or a cap head sunk below the surface.",
    "menu": [
      "Modeling › Solid › Hole…"
    ],
    "steps": [
      "Select one part, choose Solid › Hole…, and pick the screw: M2 to M10, #4 to #10 or 1/4 in. The width includes normal clearance.",
      "Screw head: Plain hole, Countersunk (flat head) or Cap head pocket. Head goes on picks which side.",
      "The hole starts centered and all the way through. Change left/right, front/back, height or depth, then Cut hole."
    ],
    "sentra_can": "Sentra can do this herself: hole with screw (m2, m2_5, m3, m4, m5, m6, m8, m10, n4, n6, n8, n10, q20), head \"countersink\" or \"counterbore\", target (the part), and from \"high\" or \"low\". Use surface: <mm> when the head sits on a step. The head is a separate cutter named <id>-head, so move or pattern both."
  },
  {
    "id": "extrude",
    "title": "Pull a flat sketch into 3D (extrude)",
    "when": "Any part with a constant outline: brackets, plates, brackets with cutouts, logos.",
    "menu": [
      "Add › Sketch on the ground",
      "Add › Sketch on the front",
      "Add › Sketch on the side",
      "Add › Sketch on a part…"
    ],
    "steps": [
      "Start on the ground, front or side with nothing in the scene, or on a flat face with Add › Sketch on a part….",
      "Draw a closed outline, then Sketch › Finish and make 3D. A live preview shows the result.",
      "Drag the arrow or type the depth. Go one side, both sides or through all, and add a draft angle if it must come out of a mold.",
      "Make it a new part, add it to a part, or cut it out.",
      "Not available yet: extrude up to a chosen face, and thin-wall extrude."
    ],
    "menu_paths_in_studio": {
      "sketch": [
        "Sketch › Finish and make 3D"
      ]
    },
    "sentra_can": "Sentra uses extrude with a profile (rect, circle, ellipse, polygon, slot or sketch points), plane, depth and operation."
  },
  {
    "id": "sketch-tools",
    "title": "Draw and lock down a sketch",
    "when": "The outline needs exact sizes, tidy corners, or to be reused.",
    "menu": [
      "Add › Sketch on the ground"
    ],
    "steps": [
      "Create has line, rectangle, circle, arc, polygon, slot, ellipse, spline and point.",
      "Modify trims, extends, offsets, mirrors, moves and scales. Constrain keeps lines level, parallel, equal, tangent and so on.",
      "To set a size, select a line or circle, type it in Size to set, then Dimension › Set size of selection.",
      "File › Save sketch to file… keeps a sketch to use again; File › Open sketch… brings it back. File › Export DXF… is for laser cutters and CAD."
    ],
    "menu_paths_in_studio": {
      "sketch": [
        "Create › Line",
        "Modify › Trim",
        "Constrain › Tangent",
        "Dimension › Set size of selection",
        "File › New sketch",
        "File › Open sketch…",
        "File › Save sketch to file…",
        "File › Export DXF…"
      ]
    },
    "covers": [
      "sketch/File",
      "sketch/Edit",
      "sketch/Sketch",
      "sketch/Create",
      "sketch/Modify",
      "sketch/Constrain",
      "sketch/Dimension",
      "sketch/Inspect",
      "sketch/View",
      "sketch/Window",
      "sketch/Help"
    ]
  },
  {
    "id": "print-ready",
    "title": "Get a part ready for 3D printing",
    "when": "The owner wants to print something, or a print failed.",
    "menu": [
      "File › Check for printing…",
      "File › For 3D printing (3MF)",
      "File › Export STL",
      "Modeling › Inspect › Wall thickness",
      "Modeling › Mesh › Fill holes"
    ],
    "steps": [
      "File › Check for printing… shows size, volume, PLA weight if solid, gaps, how much sits flat on the bed, steep overhangs, and whether it fits. Type the printer's size once and it is remembered.",
      "Gaps: use Mesh › Fill holes, or combine overlapping parts. Overhangs: turn the part or use supports in the slicer. Little contact: turn a flat side down or use a brim.",
      "Export with File › For 3D printing (3MF). It carries real units and stands upright. Then open it in the slicer.",
      "Continuum does not slice or talk to a printer yet."
    ],
    "sentra_can": "Sentra's check op reports size, whether it is sealed, bed contact, steep overhang, PLA weight and whether supports are needed. Sentra never starts a print; only the owner does."
  },
  {
    "id": "import-files",
    "title": "Bring in models and 3D scans",
    "when": "The owner has an STL, OBJ, a 3D scan (PLY), or a Continuum scene.",
    "menu": [
      "File › Import model or 3D scan…",
      "Window › Import and export"
    ],
    "steps": [
      "Choose File › Import model or 3D scan…, set the unit the file uses, then choose the file.",
      "If it comes in the wrong size or on its side, undo and pick the unit or Which way is up.",
      "A big scan: Mesh › Simplify (fewer triangles). Holes in it: Mesh › Fill holes. Loose bits: Mesh › Split into separate pieces, then delete them.",
      "Continuum opens scan files; it does not control a scanner directly yet. STEP files cannot be opened."
    ]
  },
  {
    "id": "mesh-tools",
    "title": "Edit and repair a mesh",
    "when": "An imported or freeform part needs repair, smoothing, fewer triangles or face-by-face editing.",
    "menu": [
      "Modeling › Mesh › Make editable mesh",
      "Modeling › Mesh › Subdivide",
      "Modeling › Mesh › Smooth",
      "Modeling › Mesh › Simplify (fewer triangles)",
      "Modeling › Mesh › Fill holes",
      "Modeling › Mesh › Extrude faces",
      "Modeling › Mesh › Weld close corners",
      "Modeling › Mesh › Fix shading",
      "Modeling › Mesh › Flip inside out"
    ],
    "steps": [
      "Mesh › Make editable mesh first. Whole-part tools then work on the selection.",
      "For faces, open Window › Mesh tools, pick faces, then use Extrude faces, Bevel faces, Bridge or Detach faces.",
      "Looks dark or inside out: Mesh › Fix shading, then Mesh › Flip inside out if needed."
    ],
    "covers": [
      "main-3d/Modeling › Mesh"
    ],
    "sentra_can": "Sentra can freeze, combine, round and deform meshes; picking single faces is the owner's."
  },
  {
    "id": "bend-shape",
    "title": "Bend, twist and reshape",
    "when": "A straight part should curve, taper, twist or puff up.",
    "menu": [
      "Modeling › Bend › Bend",
      "Modeling › Bend › Twist",
      "Modeling › Bend › Taper",
      "Modeling › Bend › Inflate",
      "Modeling › Bend › Lattice cage"
    ],
    "steps": [
      "Subdivide first so there is enough detail to bend, then choose Bend, Twist or Taper and set the amount.",
      "Bend › Lattice cage reshapes a part by moving points around it."
    ],
    "covers": [
      "main-3d/Modeling › Bend"
    ],
    "sentra_can": "Sentra uses the deform op."
  },
  {
    "id": "surfaces-more",
    "title": "Patch and trim surfaces",
    "when": "Curves need filling, joining, projecting or matching.",
    "menu": [
      "Modeling › Surface › Flat fill",
      "Modeling › Surface › Fill between edges",
      "Modeling › Surface › Trim surface",
      "Modeling › Surface › Project curve onto part",
      "Modeling › Surface › Shrink-wrap onto part",
      "Modeling › Surface › Join curves"
    ],
    "steps": [
      "Select a closed curve for Surface › Flat fill, or the curves around a gap for Surface › Fill between edges.",
      "Surface › Shrink-wrap onto part pulls one mesh onto another."
    ],
    "covers": [
      "main-3d/Modeling › Surface"
    ]
  },
  {
    "id": "texture-coordinates",
    "title": "Give a part texture coordinates (UVs)",
    "when": "An image texture is stretched or sits wrong on a part.",
    "menu": [
      "Modeling › Texture › Automatic UV",
      "Modeling › Texture › Planar UV",
      "Modeling › Texture › Cylindrical UV",
      "Modeling › Texture › Spherical UV"
    ],
    "steps": [
      "Pick the one closest to the shape: Planar for flat, Cylindrical for tubes, Spherical for balls, Automatic for the rest.",
      "Then add the picture in Rendering › Texturing › Image textures."
    ],
    "covers": [
      "main-3d/Modeling › Texture"
    ]
  },
  {
    "id": "measure-inspect",
    "title": "Measure and inspect",
    "when": "How big, how thick, how does it come apart.",
    "menu": [
      "Modeling › Inspect › Measure",
      "Modeling › Inspect › Wall thickness",
      "Modeling › Inspect › Exploded view",
      "Modeling › Inspect › Check for printing…"
    ],
    "steps": [
      "Inspect › Measure: click two points. Inspect › Wall thickness shows thin areas.",
      "Inspect › Exploded view spreads the parts to show how they fit; the design does not change."
    ],
    "covers": [
      "main-3d/Modeling › Inspect"
    ],
    "sentra_can": "Sentra's check op gives overall size and volume."
  },
  {
    "id": "draw-studio",
    "title": "Draw, paint and edit photos (Draw studio)",
    "when": "Logos, graphics, photo edits, cut-outs, page layouts.",
    "menu": [
      "Help › Find a tool…"
    ],
    "steps": [
      "Open Draw at the top. File › New drawing… starts one and File › Open image or PSD… brings in a photo.",
      "Brushes, shapes, text and selections are on the left; layers are on the right. Layer masks hide parts without erasing.",
      "Fix a photo in Image: Levels…, Curves…, Color balance…, Black & white. Image › Remove white background makes a cut-out. Select › Select the subject picks out the main object.",
      "Create 3D at the top right turns a drawing into a solid.",
      "File › Export PNG, JPEG, WebP or SVG saves it; File › Print… prints it. File › Save drawing keeps it editable."
    ],
    "menu_paths_in_studio": {
      "drawing": [
        "File › New drawing…",
        "File › Open image or PSD…",
        "File › Save drawing",
        "File › Print…",
        "Image › Levels…",
        "Image › Remove white background",
        "Select › Select the subject",
        "File › Export PNG"
      ]
    },
    "covers": [
      "drawing/File",
      "drawing/Edit",
      "drawing/Image",
      "drawing/Layer",
      "drawing/Type",
      "drawing/Select",
      "drawing/Filter",
      "drawing/View",
      "drawing/Window",
      "drawing/Help"
    ],
    "sentra_can": "Drawing is the owner's; Sentra can guide it and can build simple outlines as extrude sketches."
  },
  {
    "id": "blueprint-studio",
    "title": "Make measured drawings (Blueprint studio)",
    "when": "A shop drawing, a dimensioned sheet, a PDF or DXF of a model.",
    "menu": [
      "Add › Blueprint drawing"
    ],
    "steps": [
      "Open Blueprint with a model in the project. It draws front, back, top and right views; File › Make drawing from model refreshes them.",
      "Tick that the sizes come from the model if they are real, so the sheet prints a true scale instead of Relative.",
      "Dimension adds linear, aligned, angular, radius and diameter sizes. Annotate adds text and a note with an arrow.",
      "Output › Export PDF, DXF or SVG. DXF is for laser cutters and CAD."
    ],
    "menu_paths_in_studio": {
      "blueprint": [
        "File › Make drawing from model",
        "Dimension › Linear",
        "Annotate › Note with arrow",
        "Output › Export PDF",
        "Output › Export DXF"
      ]
    },
    "covers": [
      "blueprint/File",
      "blueprint/Edit",
      "blueprint/View",
      "blueprint/Annotate",
      "blueprint/Dimension",
      "blueprint/Inspect",
      "blueprint/Output",
      "blueprint/Window",
      "blueprint/Reconstruct",
      "blueprint/Help"
    ],
    "sentra_can": "Sentra can prepare the model; the sheet and its export are the owner's."
  },
  {
    "id": "scan-studio",
    "title": "Turn photos of a real object into 3D (Scan studio)",
    "when": "The owner has an object and a camera but no 3D scanner.",
    "menu": [
      "Add › Scan an object…"
    ],
    "steps": [
      "Add a front photo first, then as many of the other five sides as you can. Use even light, a plain background, and keep the object the same size and centered.",
      "Type the real width, height and depth, and tick I measured this if you did.",
      "Reconstruct › Make 3D draft, then Export › Send 3D draft to Model.",
      "It rebuilds the outside outline only. Hollows and inner parts do not show in photos. For a file from a real 3D scanner use File › Import model or 3D scan… in Model."
    ],
    "menu_paths_in_studio": {
      "scan": [
        "File › Add images…",
        "Capture › Start / stop camera",
        "Reconstruct › Make 3D draft",
        "Export › Send 3D draft to Model"
      ]
    },
    "covers": [
      "scan/File",
      "scan/Edit",
      "scan/Capture",
      "scan/Reconstruct",
      "scan/Measure",
      "scan/Inspect",
      "scan/View",
      "scan/Export",
      "scan/Window",
      "scan/Help"
    ]
  },
  {
    "id": "image-forge-studio",
    "title": "Build a 3D model from pictures (Image Forge)",
    "when": "Reference art or product pictures should become separate 3D parts.",
    "menu": [
      "Add › 3D from pictures…"
    ],
    "steps": [
      "Follow the five steps at the top: Load views, Clean up, Line up, Parts, Build. A front picture is required; back, side and top make it more accurate.",
      "Clean up so only the object is masked. Line up so all pictures share the same scale.",
      "If Build is blocked, Analyze › What still blocks building says why. Reconstruct › Quick rough shape gives a fast draft without that check.",
      "Reconstruct › Add to my design puts the result in the project."
    ],
    "menu_paths_in_studio": {
      "image-forge": [
        "File › Choose front picture…",
        "Reconstruct › Build 3D",
        "Analyze › What still blocks building",
        "Reconstruct › Add to my design"
      ]
    },
    "covers": [
      "image-forge/File",
      "image-forge/Edit",
      "image-forge/Image",
      "image-forge/Mask",
      "image-forge/Size",
      "image-forge/Reconstruct",
      "image-forge/Analyze",
      "image-forge/View",
      "image-forge/Export",
      "image-forge/Help"
    ]
  }
]);

module.exports = { GUIDES };
