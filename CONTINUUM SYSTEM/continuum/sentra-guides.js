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
    menu: ["Create › Sketch on Face", "Modeling › Mesh › Combine"],
    steps: [
      "In the 3D Model studio choose Create › Sketch on Face (SKETCH on the left rail) and click the face or ground plane to draw on.",
      "In the Sketch studio draw the outline with Line, Spline (click points, then Finish Spline), 3-Point Arc, Rectangle, Circle, Ellipse, Polygon or Slot. A closed shape inside another becomes a hole.",
      "Set exact sizes: select an edge, type a number in Dimension Value, then Apply Dimension. Constrain › Horizontal, Parallel, Tangent, Equal… lock the shape; Modify › Trim, Extend, Offset, Mirror tidy it.",
      "Sketch › Finish Sketch / Create Feature, choose a depth, and add it as a new body, join it, or cut it from the part.",
      "Resize or place it exactly afterwards with Move/Rotate/Scale (W/E/R) or Windows › Attribute Editor."
    ],
    sentra_can: "Sentra can build the same thing herself with an extrude op whose profile kind is \"sketch\" (a list of points), or rect/circle/ellipse/polygon/slot.",
    menu_paths_in_studio: { sketch: ["Create › Spline", "Create › Finish Spline", "Dimension › Apply Dimension", "Sketch › Finish Sketch / Create Feature"] }
  },
  {
    id: "round-edges",
    title: "Round or chamfer the edges of a part (fillets)",
    when: "Sharp edges should be softened: a rounded case, a filleted bracket corner, a chamfered lead-in, a part that is nicer to hold or prints without sharp corners.",
    menu: ["Modeling › Edit Mesh › Round Edges…", "Modeling › Edit Mesh › Chamfer Edges…"],
    steps: [
      "Select the part and choose Modeling › Edit Mesh › Round Edges… (or Chamfer Edges… for a 45° cut).",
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
    menu: ["Modeling › Curves › Bezier / NURBS Curves", "Modeling › Surfaces › Loft Surface", "Modeling › Surfaces › Revolve Surface", "Modeling › Surfaces › Sweep Surface"],
    steps: [
      "Draw two or more cross-section curves with Curves › Bezier / NURBS Curves.",
      "Select them and use Surfaces › Loft Surface (between sections), Revolve Surface (around an axis), or Sweep Surface (along a path).",
      "Use Mesh › Subdivide or Smooth, and Deform › Bend/Twist/Taper to refine."
    ]
  },
  {
    id: "text",
    title: "Add raised or engraved 3D text",
    when: "Labels, logos, nameplates.",
    menu: ["Create › Text Object", "Modeling › Mesh › Boolean Difference", "Modeling › Mesh › Boolean Union"],
    steps: [
      "Create › Text Object: type the text, pick a font, height and depth. Letters keep their holes.",
      "Move it onto the part. For raised text use Mesh › Boolean Union; for engraved text sink it in and use Mesh › Boolean Difference."
    ],
    sentra_can: "Sentra cannot rasterize fonts on the server; she asks the owner to place text, or approximates block letters with extrude sketch profiles."
  },
  {
    id: "scene",
    title: "Organize and inspect the scene",
    when: "Many parts, renaming, exact values, reusing selections.",
    menu: ["Windows › Outliner", "Windows › Attribute Editor", "Select › Select Similar", "Select › Selection Sets", "Modify › Freeze Transforms", "Modify › Center Pivot", "Modeling › Mesh › Combine"],
    steps: [
      "Windows › Outliner lists everything; double-click to rename, eye/lock icons hide or lock.",
      "Windows › Attribute Editor edits exact position, rotation, size, color, material, and camera/light settings.",
      "Select › Select Similar picks every object of the same type (also Size and Color variants); Select › Selection Sets saves a selection by name.",
      "Modify › Freeze Transforms bakes rotation into the mesh; Modify › Center Pivot moves the pivot to the middle; Mesh › Combine merges objects into one mesh without a boolean (Separate Shells undoes it)."
    ]
  },
  {
    id: "cameras-lights",
    title: "Set up cameras and lighting for a presentation view",
    when: "The owner wants a repeatable hero angle or to judge the shape under real lighting.",
    menu: ["Create › Camera", "Create › Point Light", "Create › Spot Light", "Create › Directional Light", "Display › Use Scene Lights", "Display › Studio Lighting", "Display › Look Through Selected Camera", "File › Save View Image"],
    steps: [
      "Orbit to the angle you like and choose Create › Camera: it is placed at the current view.",
      "Add lights from Create, then Display › Use Scene Lights (Alt+7) to see them; Display › Studio Lighting gives a neutral three-point setup.",
      "Select a camera and Display › Look Through Selected Camera to return to its view; File › Save View Image captures it.",
      "Cameras and lights export with glTF."
    ],
    sentra_can: "Sentra places them with the camera and light ops."
  },
  {
    id: "animate",
    title: "Animate parts (keyframes)",
    when: "Show how a mechanism moves, make a turntable, explain an assembly.",
    menu: ["Animation › Playback › Time Slider", "Animation › Key › Set Key", "Animation › Key › Auto Key", "Animation › Curves › Graph Editor", "Animation › Curves › Dope Sheet", "Animation › Playback › Playblast", "Animation › Cache › Export Animated glTF", "Animation › Cache › Export USD Animation (.usda)"],
    steps: [
      "Switch the menu set (top right) to Animation and open Playback › Time Slider; set the start, end and fps.",
      "Go to a frame, move or rotate the object, press S (Key › Set Key). Repeat at other frames. Auto Key keys every change for you.",
      "Shape the motion in Curves › Graph Editor (tangent types: auto, spline, linear, flat, stepped) or retime in the Dope Sheet.",
      "Alt+V plays. Playback › Playblast saves a WebM video; Cache › Export Animated glTF or USD takes the animation to Blender, Maya, Unreal."
    ],
    sentra_can: "Sentra keys objects with the key op and sets the range with the timeline op."
  },
  {
    id: "rig",
    title: "Rig a character or mechanism",
    when: "A figure that should bend at joints, or linked parts that follow each other.",
    menu: ["Rigging › Skeleton › Humanoid Skeleton (with IK)", "Rigging › Skeleton › Joint Tool", "Rigging › Skeleton › IK Handle", "Rigging › Skin › Bind Skin", "Rigging › Skin › Paint Skin Weights", "Rigging › Constrain › Parent Constraint", "Rigging › Control › Control Curves", "Rigging › Control › Set Driven Key"],
    steps: [
      "Switch the menu set to Rigging. For a figure, select the body and choose Skeleton › Humanoid Skeleton (with IK); for anything else use Skeleton › Joint Tool and click joint positions in the view (Enter to finish).",
      "Select the mesh and a joint, then Skin › Bind Skin. Move the IK handles (red crosses) to pose arms and legs.",
      "Fix any pinching with Skin › Paint Skin Weights (pick an influence, brush add/subtract/replace/smooth); Mirror Skin Weights copies one side to the other.",
      "For mechanisms skip skinning: Constrain › Parent Constraint makes one part follow another (select the leader first, the follower last).",
      "Control › Control Curves adds handles that drive joints; Control › Set Driven Key links one value to another (a lever angle opening a door)."
    ],
    sentra_can: "Sentra builds humanoid skeletons (skeleton op), binds meshes (bind op), and adds constraints (constrain op); posing is rotate on joints or move on IK handles."
  },
  {
    id: "export",
    title: "Get the model out",
    when: "Printing, sharing, or moving to another program.",
    menu: ["File › Export STL", "File › Export OBJ", "File › Export glTF (GLB)", "File › Save Project As…", "File › Print…"],
    steps: [
      "Printing: File › Export STL. Other 3D apps: File › Export glTF (GLB) (keeps parts, materials, cameras, lights and animation) or OBJ.",
      "File › Save Project As… makes a copy of the whole project; File › Print… prints the current view with a parts list.",
      "Exports and final saves are the owner's: Sentra prepares drafts, the owner approves."
    ]
  },
  {
    id: "render",
    title: "Render a finished image (the production renderer)",
    when: "The owner wants a photoreal still: product shots, portfolio images, client previews.",
    menu: ["Rendering › Render › Render Current Frame", "Rendering › Render › Interactive Render", "Rendering › Render Setup › Output Settings", "Rendering › Render Setup › Color Management", "Rendering › Render Setup › AOVs / Passes", "Rendering › Cameras › Depth of Field"],
    steps: [
      "Switch the menu set to Rendering and choose Render › Render Current Frame. The Render window opens and the image sharpens as samples add up; Stop ends it early.",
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
    menu: ["Rendering › Render › Batch Render", "Rendering › Render Setup › Render Layers"],
    steps: [
      "Render Setup › Render Layers: add layers that show only some objects, or override materials (clay, glossy) for a quick look-dev pass.",
      "Render › Batch Render: choose which cameras (current, all scene cameras, or the camera sequence) and, for animation, a frame range and step.",
      "Everything is saved into one ZIP with a manifest; EXR keeps every pass for compositing."
    ]
  },
  {
    id: "materials",
    title: "Make materials and textures (the shader graph)",
    when: "Wood, marble, painted metal, labels and decals, worn or bumpy surfaces, the owner's own photos as textures.",
    menu: ["Rendering › Lighting / Shading › Shader Graph", "Rendering › Lighting / Shading › Apply Material", "Rendering › Texturing › Procedural Textures", "Rendering › Texturing › Image Textures", "Rendering › Texturing › Texture Placement", "Rendering › Texturing › UDIM Workflows"],
    steps: [
      "Select the object and choose Lighting / Shading › Shader Graph. Start from a preset (checker, marble, wood, rusty metal, bumpy paint, image) and watch the preview ball update.",
      "Add nodes from the left (Noise, Voronoi, Waves, Gradient, Image, Colour Ramp, Mix, Maths, Bump…). Drag from a dot on the right of one node to a dot on the left of another to connect them; select a wire or node and press Delete to remove it.",
      "Plug results into the Material Output: base colour, roughness, metalness, emission, alpha (see-through) and normal (bump).",
      "Texturing › Image Textures uploads a picture. Objects without a UV map (built-in shapes) get it projected from three sides automatically; Texture Placement moves, turns and scales it.",
      "UDIM Workflows loads a set of tiles named like paint.1001.png, paint.1002.png.",
      "Simple looks without a graph: Apply Material, or the Metal, Paint and Rubber presets."
    ],
    sentra_can: "Sentra sets colour, metalness, roughness and a procedural texture (material op with texture: checker, marble, wood, rustyMetal or bumpyPaint)."
  },
  {
    id: "camera-sequence",
    title: "Cut between cameras (the camera sequencer)",
    when: "An animation that switches angles: an intro wide shot, a close-up, an overhead view.",
    menu: ["Rendering › Cameras › Create Camera", "Rendering › Cameras › Camera Sequencer", "Rendering › Render › Batch Render"],
    steps: [
      "Make a camera for each angle (Cameras › Create Camera places one at the current view).",
      "Cameras › Camera Sequencer opens the shot track. Add shot uses the selected camera; give each shot a name and a start and end frame. Drag shots to reorder; double-click one to look through it.",
      "Play sequence previews the cut; Playblast records it as video; Save EDL hands the cut to an editing app.",
      "Render sequence renders every frame of every shot into one ZIP, numbered in order."
    ],
    sentra_can: "Sentra adds shots with the shot op (camera, start, end)."
  },
  {
    id: "particles",
    title: "Particles and forces (sparks, dust, snow, streams)",
    when: "Lots of small things moving: sparks, spray, falling snow, smoke-like puffs, confetti.",
    menu: ["FX › Particles › Particle System", "FX › Particles › Emitters", "FX › Particles › Particle Instancer", "FX › Fields / Solvers › Gravity / Turbulence Fields", "FX › Fields / Solvers › Effects Panel…"],
    steps: [
      "Switch the menu set to FX. Particles › Particle System adds a stream from a point; select an object first and use Particles › Emitters to emit from its surface.",
      "In the Effects panel set particles per second, first and last frame, lifetime, speed, spread and size. Press Play (Alt+V) to watch.",
      "Fields / Solvers › Gravity / Turbulence Fields adds a force; in the Effects panel change it to wind, vortex, radial push/pull or drag, and give it a reach if it should only act nearby.",
      "Particle Instancer: select a small object and the particle system to put a copy of that object on every particle (pointing along its motion).",
      "Particles bounce off the ground and any collider (Fields / Solvers › Collision Solver)."
    ],
    sentra_can: "Sentra adds particle systems and fields with the effect op (kind particles or field)."
  },
  {
    id: "rigid-bodies",
    title: "Drop, stack and knock things over (rigid bodies)",
    when: "Objects falling onto a table, a stack collapsing, dice rolling, packaging drop tests.",
    menu: ["FX › Fields / Solvers › Rigid Body Solver", "FX › Fields / Solvers › Collision Solver", "FX › Fields / Solvers › Bake Rigid Bodies to Keys", "FX › Fields / Solvers › Effects Panel…"],
    steps: [
      "Select the objects that should fall and choose Fields / Solvers › Rigid Body Solver. Select the table, floor or obstacles and choose Collision Solver.",
      "Press Play. The ground plane is on by default; gravity, steps per frame and the ground height are in the Effects panel under Solver.",
      "Per object: mass, bounce and friction. Spheres collide as spheres; other shapes as their box.",
      "Fields / Solvers › Bake Rigid Bodies to Keys turns the motion into keyframes you can edit and export to glTF or USD."
    ],
    sentra_can: "Sentra marks objects with the effect op (kind rigid, passive or collider)."
  },
  {
    id: "liquids-smoke-fire",
    title: "Make liquid, smoke or fire",
    when: "Water filling or pouring, a splash, a dam break, a candle flame, a campfire, a smoking chimney.",
    menu: ["FX › Fluids › Liquid Simulation", "FX › Fluids › Pour Liquid", "FX › Fluids › Fill Object with Liquid", "FX › Fluids › Smoke", "FX › Fluids › Fire"],
    steps: [
      "Switch the menu set to FX. For a block of liquid choose Fluids › Liquid Simulation; to pour from a spout choose Pour Liquid; to turn a shape into liquid select it and choose Fill Object with Liquid.",
      "In the Effects panel set the size, the particle spacing (smaller = more detail but slower; start at 4–5 mm), thickness (0 water … 1 honey) and surface tension. Give it a Tank (width, height, depth) to keep it in a box, or make objects Colliders so it splashes off them.",
      "For smoke or fire select the object it should come from (or nothing for a ball at the bottom) and choose Fluids › Smoke or Fluids › Fire. The box it lives in is set by Box size; Detail sets how fine it is. Fire is smoke with fuel: raise Fuel for bigger flames.",
      "Wind and turbulence fields push smoke, fire and liquid; colliders and rigid bodies block them.",
      "Press Play. The first run takes a while (liquids are the slowest); later playback is instant. The liquid surface, smoke and flames show in the viewport and in renders."
    ],
    sentra_can: "Sentra can add these herself with the effect op: kind \"liquid\" (settings.source box | sphere | object | nozzle, or target to fill an object), kind \"smoke\" or kind \"fire\" (target = what it comes from)."
  },
  {
    id: "cloth-hair",
    title: "Cloth, ropes and hair",
    when: "A tablecloth or flag, a cover draped over a product, a hanging cable or rope, fur or hair on a character.",
    menu: ["FX › Cloth / Hair › Cloth", "FX › Cloth / Hair › Ropes / Strands", "FX › Cloth / Hair › Hair / Groom", "FX › Fields / Solvers › Collision Solver", "FX › Fields / Solvers › Effects Panel…"],
    steps: [
      "Cloth: select a plate and choose Cloth / Hair › Cloth. Mark what it should rest on with Collision Solver, then press Play. In the Effects panel pin the top edge or corners (a flag or curtain), and set weight, stretch and bend.",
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
    menu: ["File › Import Model…"],
    steps: [
      "Approve the scene in chat (\"approve design <id>\"). Sentra saves scene.continuum.json and scene.glb in her exports folder and tells you where.",
      "In Continuum choose File › Import Model…, press Import STL, OBJ or scene, and pick scene.continuum.json. Everything is added to the open project in one step; Undo removes it.",
      "Names that are already used get a number added, and every link (targets, attachments, shot cameras) follows the new name.",
      "scene.glb opens in Blender, Maya, Unreal or any glTF viewer."
    ],
    sentra_can: "Sentra builds scene designs on her workbench when asked to set up a shot, a render, an animation or a simulation."
  }
]);

module.exports = { GUIDES };
