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
  }
]);

module.exports = { GUIDES };
