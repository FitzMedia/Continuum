"use strict";
// How-to guides Sentra uses to teach the owner Continuum's studio tools.
// Returned with the operator link's `capabilities` as `owner_guides`.
// Every `menu` path must name a working menu command (tests enforce it), so
// Sentra never sends the owner to a tool that does not exist.
const GUIDES = Object.freeze([
  {
    id: "custom-shape",
    title: "Draw a custom shape and turn it into a solid (the pen-tool workflow)",
    when: "The owner wants a shape no primitive gives: a bracket outline, a logo plate, a cam, a gusset.",
    menu: ["Add › Sketch on a part…", "Modeling › Mesh › Join meshes without cutting"],
    steps: [
      "In the 3D Model studio choose Add › Sketch on a part… (SKETCH on the left rail) and click the face or ground plane to draw on.",
      "In the Sketch studio draw the outline with Line, Spline (click points, then Finish spline), 3-Point Arc, Rectangle, Circle, Ellipse, Polygon or Slot. A closed shape inside another becomes a hole.",
      "Set exact sizes: select an edge, type a number in Size to set, then Set size of selection. Constrain › Horizontal, Parallel, Tangent, Equal… lock the shape; Modify › Trim, Extend, Offset, Mirror tidy it.",
      "Sketch › Finish and make 3D, choose a depth, and add it as a new body, join it, or cut it from the part.",
      "Resize or place it exactly afterwards with Move/Rotate/Scale (W/E/R) or Window › Properties."
    ],
    sentra_can: "Sentra can build the same thing herself with an extrude op whose profile kind is \"sketch\" (a list of points), or rect/circle/ellipse/polygon/slot.",
    menu_paths_in_studio: { sketch: ["Create › Spline", "Create › Finish spline", "Dimension › Set size of selection", "Sketch › Finish and make 3D"] }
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
    menu: ["File › Export STL", "File › Export OBJ", "File › Export glTF (GLB)", "File › Save project as…", "File › Print picture and parts list…"],
    steps: [
      "Printing: File › Export STL. Other 3D apps: File › Export glTF (GLB) (keeps parts, materials, cameras, lights and animation) or OBJ.",
      "File › Save project as… makes a copy of the whole project; File › Print picture and parts list… prints the current view with a parts list.",
      "Exports and final saves are the owner's: Sentra prepares drafts, the owner approves."
    ]
  },
  {
    id: "render",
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
  }
]);

module.exports = { GUIDES };
