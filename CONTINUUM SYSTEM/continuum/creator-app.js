(function () {
  "use strict";

  const BOOT = window.CONTINUUM_BOOT || {};
  const PROJECT_ID = String(BOOT.projectId || "continuum-main");
  const RUNTIME_MODE = String(BOOT.runtimeMode || "local-production");
  const CSRF = String(BOOT.csrfToken || "");
  const byId = id => document.getElementById(id);
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[ch]));
  const entries = object => Object.values(object || {});
  const clone = value => JSON.parse(JSON.stringify(value));
  const PARAMETER_CONFIGS = {};
  Object.values(window.ContinuumViewport3D.PART_EDITORS || {}).flat().forEach(config => { PARAMETER_CONFIGS[config.parameter] = config; });

  let state = null;
  let derived = null;
  let coreStatus = null;
  let sentraPresence = null;
  let sentraPresenceTimer = null;
  let viewport = null;
  let imageForge = null;
  let sketchStudio = null;
  let drawingStudio = null;
  let scanStudio = null;
  let blueprintStudio = null;
  let baseParameters = {};
  let workingParameters = {};
  let dirty = new Map();
  let selectedSemanticId = "entity.camera-alignment-axis";
  let selectedPart = null;
  let currentProposalId = null;
  let currentApproval = null;
  let packageFlow = false;
  let rippleData = null;
  let advancedTab = "intent";
  let noticeTimer = null;
  let uiFrame = null;
  let baseCreatorScene = [];
  let workingCreatorScene = [];
  let sceneDirty = false;
  let creatorUndo = [];
  let creatorRedo = [];
  let toolMode = "select";
  let activeCreatorGesture = null;
  let latestMeasurement = null;
  let selectedSketchFace = null;
  let editingFaceFeatureId = null;
  let projectIndex = [];
  let explodedViewActive = false;
  let explosionDistance = 35;

  async function request(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (options.method && options.method !== "GET") {
      headers["Content-Type"] = "application/json";
      headers["X-Sentra-Continuum-CSRF"] = CSRF;
    }
    const response = await fetch(path, Object.assign({}, options, { headers }));
    const text = await response.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : {}; }
    catch (_) { throw new Error("Continuum returned an unreadable response."); }
    if (!response.ok || payload?.ok === false) {
      const error = new Error(payload?.error || `Continuum request failed with HTTP ${response.status}.`);
      error.code = payload?.code || "CONTINUUM_REQUEST_FAILED";
      error.details = payload?.details;
      throw error;
    }
    return payload;
  }

  async function uploadSourceMaterial(result, file) {
    const query = new URLSearchParams({
      name:String(result.name || file?.name || "Unnamed source"),
      kind:String(result.kind || "unrecognized format"),
      route:String(result.route || "Universal Project Center"),
      extension:String(result.extension || "none"),
      mime:String(result.mime || file?.type || "application/octet-stream"),
      confidence:String(result.confidence || ""),
      mismatch:String(Boolean(result.mismatch)),
      view_role:String(result.view_role || "reference"),
      fingerprint:String(result.fingerprint || "")
    });
    const response = await fetch(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/sources/upload?${query}`, {
      method:"POST",
      headers:{
        "Content-Type":file?.type || result.mime || "application/octet-stream",
        "X-Sentra-Continuum-CSRF":CSRF
      },
      body:file
    });
    const text = await response.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : {}; }
    catch (_) { throw new Error("Continuum returned an unreadable source-upload response."); }
    if (response.status === 404) {
      const fallback = await request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/sources`, {
        method:"POST",
        body:JSON.stringify({ sources:[{
          name:result.name || file?.name, kind:result.kind, route:result.route, extension:result.extension,
          mime:result.mime || file?.type, size_bytes:file?.size || result.size_bytes || 0,
          confidence:result.confidence, mismatch:Boolean(result.mismatch), view_role:result.view_role || "reference",
          fingerprint:result.fingerprint || ""
        }] })
      });
      return fallback.sources?.[0];
    }
    if (!response.ok || payload?.ok === false) {
      const error = new Error(payload?.error || `Source upload failed with HTTP ${response.status}.`);
      error.code = payload?.code || "CONTINUUM_SOURCE_UPLOAD_FAILED";
      throw error;
    }
    return payload.source;
  }

  function notify(message, isError = false) {
    const notice = byId("notice");
    notice.textContent = String(message || "");
    notice.className = "notice show" + (isError ? " error" : "");
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.className = "notice"; }, isError ? 5400 : 3300);
  }

  function parseCreatorScene(value) {
    try {
      const parsed = typeof value === "string" ? JSON.parse(value || "[]") : value;
      return Array.isArray(parsed) ? parsed.filter(item => item && typeof item === "object") : [];
    } catch (_) { return []; }
  }

  function stableCreatorScene(scene) {
    return JSON.stringify((scene || []).map(item => ({
      id:item.id,name:item.name,primitive:item.primitive,
      position:(item.position||[]).map(Number),rotation:(item.rotation||[]).map(Number),dimensions:(item.dimensions||[]).map(Number),
      color:item.color,visible:item.visible !== false,locked:item.locked === true,operation:item.operation || "add",group_id:item.group_id || null,created_from:item.created_from || "creator-tool",
      mesh_hash:item.mesh_hash || "",mesh:item.primitive === "mesh" && item.mesh ? item.mesh : null,feature:item.feature || null,
      modifiers:Array.isArray(item.modifiers)?item.modifiers:[],material:item.material&&typeof item.material==="object"?item.material:null,
      source_ids:Array.isArray(item.source_ids)?item.source_ids:[],
      ...(item.primitive==="rig"&&item.rig?{rig:item.rig}:{}),...(item.curve?{curve:item.curve}:{}),...(item.anim?{anim:item.anim}:{}),
      // Rigging (constraints, driven keys, skin, blend shapes) and effects (rigid bodies, colliders, cloth, ropes, hair).
      ...(Array.isArray(item.constraints)&&item.constraints.length?{constraints:item.constraints}:{}),...(Array.isArray(item.drivenKeys)&&item.drivenKeys.length?{drivenKeys:item.drivenKeys}:{}),
      ...(item.skin?{skin:item.skin}:{}),...(item.blendShape?{blendShape:item.blendShape}:{}),...(item.fx&&typeof item.fx==="object"?{fx:item.fx}:{}),...(item.edge&&typeof item.edge==="object"?{edge:item.edge}:{})
    })));
  }

  function syncSceneDirty() {
    sceneDirty = stableCreatorScene(workingCreatorScene) !== stableCreatorScene(baseCreatorScene);
    if (byId("undoCreator")) byId("undoCreator").disabled = creatorUndo.length === 0;
    if (byId("redoCreator")) byId("redoCreator").disabled = creatorRedo.length === 0;
  }

  function selectedCreatorIds() { return viewport?.getSelectedCreatorIds?.() || []; }
  function selectedCreatorObjects() {
    const ids = new Set(selectedCreatorIds());
    return workingCreatorScene.filter(item => ids.has(item.id));
  }
  function selectedCreatorObject() {
    const id = selectedPart?.creatorObject?.id || selectedCreatorIds()[0];
    return workingCreatorScene.find(item => item.id === id) || null;
  }

  function displayedCreatorScene() {
    // Animation shows each animated object at the current frame without
    // touching the working (rest) scene.
    const animated = window.ContinuumAnimation?.displayScene ? window.ContinuumAnimation.displayScene(workingCreatorScene) : workingCreatorScene;
    if (!explodedViewActive || !window.ContinuumPartIntelligence) return animated;
    return window.ContinuumPartIntelligence.explodeScene(animated, explosionDistance);
  }

  function syncViewportCreatorScene() {
    viewport?.setCreatorScene?.(displayedCreatorScene());
  }

  function applyCreatorScene(scene, options = {}) {
    workingCreatorScene = clone(scene || []);
    syncViewportCreatorScene();
    if (options.selection) viewport?.selectCreatorIds?.(options.selection);
    syncSceneDirty();
    renderAll();
  }

  function mutateCreatorScene(mutator, options = {}) {
    const before = clone(workingCreatorScene);
    if (options.recordHistory !== false) {
      creatorUndo.push(before);
      creatorRedo = [];
    }
    const next = clone(workingCreatorScene);
    const result = mutator(next);
    workingCreatorScene = Array.isArray(result) ? result : next;
    const selection = options.selection || selectedCreatorIds();
    syncViewportCreatorScene();
    if (selection?.length) viewport?.selectCreatorIds?.(selection);
    else if (options.selection) viewport?.selectCreatorIds?.([]);
    syncSceneDirty();
    renderAll();
    if (options.message) notify(options.message);
  }

  function undoCreatorScene() {
    if (!creatorUndo.length) return;
    creatorRedo.push(clone(workingCreatorScene));
    const previous = creatorUndo.pop();
    applyCreatorScene(previous);
    notify("Undone.");
  }

  function redoCreatorScene() {
    if (!creatorRedo.length) return;
    creatorUndo.push(clone(workingCreatorScene));
    const next = creatorRedo.pop();
    applyCreatorScene(next);
    notify("Redone.");
  }

  function creatorId() {
    return "object-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2,7);
  }

  function primitiveDefaults(primitive) {
    const map = {
      box:{name:"Box",dimensions:[20,20,20]}, cylinder:{name:"Cylinder",dimensions:[20,24,20]},
      sphere:{name:"Sphere",dimensions:[22,22,22]}, cone:{name:"Cone",dimensions:[22,28,22]},
      plate:{name:"Plate",dimensions:[42,3,32]}, tube:{name:"Tube",dimensions:[32,24,24]},
      wedge:{name:"Wedge",dimensions:[28,22,20]}
    };
    return map[primitive] || map.box;
  }

  // New shapes stand on the ground: the first in the middle, the next beside
  // what is already there.
  function nextOpenSpot(size) {
    let right=-Infinity;
    for(const item of workingCreatorScene){
      if(item.visible===false||item.primitive==="rig"||!item.position||!item.dimensions)continue;
      const reach=(item.rotation||[]).some(Number)?Math.hypot(...item.dimensions.map(Number)):Number(item.dimensions[0]);
      right=Math.max(right,item.position[0]+reach/2);
    }
    return [Number.isFinite(right)?Math.round((right+5+size[0]/2)*10)/10:0,size[1]/2,0];
  }
  // How far a part's lowest point is above the ground, turned or not.
  function lowestPoint(item) {
    let low=Infinity;
    try { for(const triangle of mechanicalEngine().trianglesFromObjects([Object.assign({},item,{visible:true,operation:"add"})]))for(const point of triangle)low=Math.min(low,point[1]); } catch(_) {}
    return Number.isFinite(low)?low:item.position[1]-item.dimensions[1]/2;
  }
  const dropToGround=item=>{const position=item.position.slice();position[1]=Math.round((position[1]-lowestPoint(item))*1e4)/1e4;return {position};};

  function addCreatorPrimitive(primitive, options = {}) {
    const defaults = primitiveDefaults(primitive);
    const id = creatorId();
    const existing = workingCreatorScene.length;
    const object = {
      id,
      name: String(options.name || `${defaults.name} ${existing + 1}`),
      primitive,
      position: options.position || nextOpenSpot(options.dimensions || defaults.dimensions),
      rotation: options.rotation || [0,0,0],
      dimensions: options.dimensions || defaults.dimensions,
      color: options.color || [0.42,0.63,0.92,1],
      material:options.material || {model:"continuum-standard",metalness:0,roughness:0.45,emission:0},modifiers:[],
      visible:true,locked:false,operation:"add",group_id:null,created_from:options.created_from || "creator-tool"
    };
    mutateCreatorScene(scene => { scene.push(object); }, { selection:[id], message:`Added ${object.name}. Drag it to move it.` });
    setToolMode("move");
    closeFloatingPanels();
    return object;
  }

  function mechanicalEngine() {
    if (!window.ContinuumCSG) throw new Error("The mechanical geometry engine did not load. Restart Continuum and try again.");
    return window.ContinuumCSG;
  }

  function selectedSolidObjects() {
    return selectedCreatorObjects().filter(item => item && item.visible !== false);
  }

  function meshFeatureObject(geometry, options = {}) {
    return {
      id: creatorId(),
      name: String(options.name || "Mechanical Feature"),
      primitive: "mesh",
      position: clone(geometry.position || [0,0,0]),
      rotation: clone(geometry.rotation || [0,0,0]),
      dimensions: clone(geometry.dimensions || [1,1,1]),
      color: clone(options.color || [0.66,0.72,0.88,1]),
      visible: true,
      locked: false,
      operation: "add",
      group_id: null,
      created_from: String(options.created_from || "mechanical-feature"),
      mesh: clone(geometry.mesh),
      mesh_hash: String(geometry.mesh_hash || mechanicalEngine().hashMesh(geometry.mesh)),
      feature: clone(options.feature || {}),
      modifiers: Array.isArray(options.modifiers) ? clone(options.modifiers) : [],
      material: options.material || {model:"continuum-standard",metalness:0.18,roughness:0.38,emission:0},
      source_ids: Array.isArray(options.source_ids) ? options.source_ids.map(String) : []
    };
  }

  function hideSourceObjects(scene, sourceIds) {
    const ids = new Set(sourceIds || []);
    scene.forEach(item => { if (ids.has(item.id)) item.visible = false; });
  }

  function beginFaceSketch() {
    if (viewport?.getSceneMode?.() === "image-interpretation") return notify("Return from 2D→3D interpretation before creating a mechanical face sketch.", true);
    closeFloatingPanels();
    selectedSketchFace = null;
    editingFaceFeatureId = null;
    viewport?.clearSelectedFace?.();
    setToolMode("face-sketch");
  }

  // Flat planes through the origin, so a design can start from nothing.
  // Each frame puts "up" on the sketch where the matching view shows it.
  const SKETCH_PLANES={
    ground:{label:"Ground",normal:[0,1,0],uAxis:[1,0,0]},
    front:{label:"Front",normal:[0,0,1],uAxis:[1,0,0]},
    side:{label:"Side",normal:[1,0,0],uAxis:[0,0,-1]}
  };
  function sketchOnPlane(name) {
    const plane=SKETCH_PLANES[name];if(!plane)return;
    if(viewport?.getSceneMode?.()==="image-interpretation")return notify("Leave the 2D to 3D view before starting a sketch.",true);
    closeFloatingPanels();
    // A part that is already selected can be added to or cut from this plane.
    const target=selectedSolidObjects().find(item=>item.primitive!=="rig")||null;
    selectedSketchFace={open_plane:name,label:plane.label,point:[0,0,0],normal:plane.normal.slice(),uAxis:plane.uAxis.slice(),objectId:target?.id||null,objectName:target?.name||""};
    setToolMode("select");
    sketchStudio?.open(selectedSketchFace);
  }

  function faceSketchConstraintsFromUi() {
    return {
      equal_sides:Boolean(byId("sketchEqual")?.checked),
      center_u:Boolean(byId("sketchCenterU")?.checked),
      center_v:Boolean(byId("sketchCenterV")?.checked),
      symmetric:Boolean(byId("sketchSymmetric")?.checked)
    };
  }

  function faceSketchValuesFromUi() {
    const read = id => {
      const input=byId(id);if(!input)return NaN;
      const raw=String(input.value||"").trim();return raw===""?NaN:Number(raw);
    };
    return {
      profile:String(byId("sketchProfile")?.value||"rectangle"),
      operation:String(byId("sketchOperation")?.value||"new_body"),
      width:read("sketchWidth"),
      height:read("sketchHeight"),
      depth:read("sketchDepth"),
      offsetU:read("sketchOffsetU"),
      offsetV:read("sketchOffsetV"),
      flip_direction:Boolean(byId("sketchFlip")?.checked),
      constraints:faceSketchConstraintsFromUi()
    };
  }

  function updateFaceSketchConstraintUi() {
    if(!byId("sketchConstraintState"))return null;
    const values=faceSketchValuesFromUi();
    if(values.constraints.symmetric){
      byId("sketchCenterU").checked=true;byId("sketchCenterV").checked=true;
      values.constraints.center_u=true;values.constraints.center_v=true;
    }
    if(values.constraints.equal_sides && Number.isFinite(values.width)){
      byId("sketchHeight").value=String(values.width);
      byId("sketchHeight").disabled=true;
      values.height=values.width;
    } else byId("sketchHeight").disabled=false;
    if(values.constraints.center_u){byId("sketchOffsetU").value="0";byId("sketchOffsetU").disabled=true;values.offsetU=0;} else byId("sketchOffsetU").disabled=false;
    if(values.constraints.center_v){byId("sketchOffsetV").value="0";byId("sketchOffsetV").disabled=true;values.offsetV=0;} else byId("sketchOffsetV").disabled=false;
    const solved=mechanicalEngine().solveSketchConstraints(values);
    const status=byId("sketchConstraintState");
    status.className="constraintState "+(solved.status==="fully_constrained"?"complete":"open");
    status.innerHTML=solved.status==="fully_constrained"
      ? `<strong>FULLY CONSTRAINED</strong><span>${esc(solved.constraints.join(" · ") || "Exact dimensions and offsets lock this profile.")}</span>`
      : `<strong>${solved.degrees_of_freedom} DOF REMAIN</strong><span>Enter ${esc(solved.unresolved.join(", "))} or apply centering/equality constraints before creating the feature.</span>`;
    byId("sketchApply").disabled=solved.status!=="fully_constrained" || !Number.isFinite(values.depth) || values.depth<=0;
    return solved;
  }

  function openSketchPanel(face, featureObject = null) {
    selectedSketchFace=clone(face || selectedSketchFace || featureObject?.feature?.face || null);
    if(!selectedSketchFace)return beginFaceSketch();
    editingFaceFeatureId=featureObject?.id || null;
    viewport?.setSelectedFace?.(selectedSketchFace,{transient:false});
    closeFloatingPanels("sketchPanel");
    const panel=byId("sketchPanel");panel?.classList.add("open");panel?.setAttribute("aria-hidden","false");
    const feature=featureObject?.feature || {};
    const faceLabel=`${selectedSketchFace.objectName || "Solid"} · ${selectedSketchFace.label || "PLANAR"} FACE`;
    byId("sketchSelection").innerHTML=`Sketch face: <strong>${esc(faceLabel)}</strong><span>${selectedSketchFace.point.map(value=>Number(value).toFixed(2)).join(", ")} mm</span>`;
    byId("sketchPanelTitle").textContent=featureObject?"EDIT FACE SKETCH":"SKETCH ON FACE";
    byId("sketchProfile").value=feature.profile || "rectangle";
    byId("sketchOperation").value=feature.operation || "new_body";
    byId("sketchWidth").value=String(feature.width_mm ?? 30);
    byId("sketchHeight").value=String(feature.height_mm ?? 20);
    byId("sketchDepth").value=String(feature.depth_mm ?? 8);
    byId("sketchOffsetU").value=String(feature.offset_u_mm ?? 0);
    byId("sketchOffsetV").value=String(feature.offset_v_mm ?? 0);
    byId("sketchFlip").checked=Boolean(feature.flip_direction);
    const savedConstraints=feature.constraint_flags || {};
    byId("sketchEqual").checked=Boolean(savedConstraints.equal_sides);
    byId("sketchCenterU").checked=savedConstraints.center_u !== false;
    byId("sketchCenterV").checked=savedConstraints.center_v !== false;
    byId("sketchSymmetric").checked=Boolean(savedConstraints.symmetric);
    byId("sketchApply").textContent=featureObject?"UPDATE FEATURE":"CREATE FEATURE";
    updateFaceSketchConstraintUi();
  }

  function faceSketchReferenceObject(feature, face) {
    const id=String(feature?.target_id || feature?.reference_object_id || face?.objectId || "");
    const object=workingCreatorScene.find(item=>item.id===id) || null;
    if(!object)return null;
    const copy=clone(object);copy.visible=true;return copy;
  }

  function applyFaceSketchFeature() {
    try {
      if(!selectedSketchFace)throw new Error("Choose a planar solid face first.");
      const values=faceSketchValuesFromUi();
      const solved=updateFaceSketchConstraintUi();
      if(!solved || solved.status!=="fully_constrained")throw new Error("Finish constraining the sketch before creating the mechanical feature.");
      if(!Number.isFinite(values.depth)||values.depth<=0)throw new Error("Enter an extrusion depth greater than zero.");
      const editing=editingFaceFeatureId?workingCreatorScene.find(item=>item.id===editingFaceFeatureId):null;
      const priorFeature=editing?.feature || {};
      const target=faceSketchReferenceObject(priorFeature,selectedSketchFace);
      if(values.operation!=="new_body" && !target)throw new Error("The source solid for this feature is no longer available. Restore or select a valid source solid.");
      const geometry=mechanicalEngine().faceSketchGeometry(values.operation==="new_body"?null:target,{
        operation:values.operation,profile:values.profile,width:solved.width,height:solved.height,depth:values.depth,
        offsetU:solved.offsetU,offsetV:solved.offsetV,flip_direction:values.flip_direction,constraints:values.constraints,
        center:selectedSketchFace.point,normal:selectedSketchFace.normal,uAxis:selectedSketchFace.uAxis
      });
      const targetId=target?.id || selectedSketchFace.objectId;
      const sourceIds=values.operation==="new_body"?[]:[targetId];
      const feature={
        type:"face_sketch",operation:values.operation,profile:values.profile,
        width_mm:solved.width,height_mm:solved.height,depth_mm:values.depth,offset_u_mm:solved.offsetU,offset_v_mm:solved.offsetV,
        constraint_status:solved.status,degrees_of_freedom:solved.degrees_of_freedom,constraints:clone(solved.constraints),constraint_flags:clone(values.constraints),
        flip_direction:values.flip_direction,reference_object_id:selectedSketchFace.objectId,target_id:values.operation==="new_body"?null:targetId,
        face:clone(selectedSketchFace),source_ids:clone(sourceIds),created_at:priorFeature.created_at || new Date().toISOString(),updated_at:new Date().toISOString()
      };
      const label=values.operation==="cut"?"Face Cut":values.operation==="join"?"Face Add":"Face Extrude";
      if(editing){
        mutateCreatorScene(scene=>{
          const item=scene.find(row=>row.id===editing.id);if(!item)return;
          const priorSources=new Set([...(item.source_ids||[]),...(item.feature?.source_ids||[])]);
          if(values.operation==="new_body")scene.forEach(row=>{if(priorSources.has(row.id))row.visible=true;});
          item.name=`${label} · ${values.profile}`;item.primitive="mesh";item.position=clone(geometry.position);item.rotation=clone(geometry.rotation);item.dimensions=clone(geometry.dimensions);
          item.mesh=clone(geometry.mesh);item.mesh_hash=String(geometry.mesh_hash);item.feature=clone(feature);item.source_ids=clone(sourceIds);item.created_from="face-sketch";item.visible=true;
          if(values.operation!=="new_body")hideSourceObjects(scene,sourceIds);
        },{selection:[editing.id],message:`Updated the ${label} from its stored face sketch. The previous working state can still be undone.`});
      } else {
        const object=meshFeatureObject(geometry,{name:`${label} · ${values.profile}`,created_from:"face-sketch",source_ids:sourceIds,feature});
        mutateCreatorScene(scene=>{if(values.operation!=="new_body")hideSourceObjects(scene,sourceIds);scene.push(object);},{selection:[object.id],message:`Created ${label} from the selected face with a fully constrained ${values.profile} sketch.`});
      }
      editingFaceFeatureId=null;selectedSketchFace=null;viewport?.clearSelectedFace?.();closeFloatingPanels();setToolMode("select");
    } catch(error){notify(error.message||String(error),true);}
  }

  function editSelectedFaceFeature() {
    const object=selectedCreatorObject();
    if(!object || object.feature?.type!=="face_sketch" || !object.feature?.face)return notify("Select a face-sketch feature first.",true);
    openSketchPanel(object.feature.face,object);
  }


  function applyEntitySketchFeature(payload) {
    try {
      const face=clone(payload?.face||selectedSketchFace);
      if(!face)throw new Error("Choose a planar solid face first.");
      const operation=["new_body","join","cut"].includes(payload?.operation)?payload.operation:"new_body";
      const depth=Math.max(.1,Number(payload?.depth)||8);
      const editingId=String(payload?.editingObject?.id||"");
      const editing=editingId?workingCreatorScene.find(item=>item.id===editingId):null;
      const priorFeature=editing?.feature||{};
      const target=faceSketchReferenceObject(priorFeature,face);
      if(operation!=="new_body"&&!target)throw new Error("The source solid for this sketch feature is no longer available. Restore the source or start a new sketch on a valid solid.");
      const geometry=mechanicalEngine().entitySketchGeometry(operation==="new_body"?null:target,{
        operation,depth,extent:payload?.extent,draft:payload?.draft,openPlane:Boolean(face.open_plane),flip_direction:Boolean(payload?.flip_direction),sketch:clone(payload?.sketch||{}),
        center:face.point,normal:face.normal,uAxis:face.uAxis
      });
      const targetId=target?.id||face.objectId;
      const sourceIds=operation==="new_body"?[]:[targetId];
      const solved=geometry.sketch||{};
      const feature={
        type:"entity_sketch",operation,depth_mm:depth,extent:solved.extent||"one",draft_deg:Number(solved.draft_deg)||0,flip_direction:Boolean(payload?.flip_direction),
        constraint_status:solved.constraint_status||payload?.solver?.status||"under_constrained",
        degrees_of_freedom:Number(solved.degrees_of_freedom??payload?.solver?.degrees_of_freedom??0),
        closed_profiles:Number(solved.closed_profiles??payload?.solver?.closed_profiles??0),
        entity_count:Number(solved.entity_count??payload?.sketch?.entities?.length??0),constraint_count:Number(solved.constraint_count??payload?.sketch?.constraints?.length??0),
        sketch_data:clone({entities:solved.entities||payload?.sketch?.entities||[],constraints:solved.constraints||payload?.sketch?.constraints||[],grid_mm:payload?.sketch?.grid_mm||1,snap:payload?.sketch?.snap!==false}),
        entities:clone(solved.entities||payload?.sketch?.entities||[]),entity_constraints:clone(solved.constraints||payload?.sketch?.constraints||[]),
        reference_object_id:face.objectId,target_id:operation==="new_body"?null:targetId,face:clone(face),source_ids:clone(sourceIds),
        created_at:priorFeature.created_at||new Date().toISOString(),updated_at:new Date().toISOString()
      };
      const label=operation==="cut"?"Sketch Cut":operation==="join"?"Sketch Add":"Sketch Extrude";
      if(editing){
        mutateCreatorScene(scene=>{
          const item=scene.find(row=>row.id===editing.id);if(!item)return;
          const priorSources=new Set([...(item.source_ids||[]),...(item.feature?.source_ids||[])]);
          if(operation==="new_body")scene.forEach(row=>{if(priorSources.has(row.id))row.visible=true;});
          item.name=`${label} · ${feature.closed_profiles} profile${feature.closed_profiles===1?"":"s"}`;item.primitive="mesh";item.position=clone(geometry.position);item.rotation=clone(geometry.rotation);item.dimensions=clone(geometry.dimensions);
          item.mesh=clone(geometry.mesh);item.mesh_hash=String(geometry.mesh_hash);item.feature=clone(feature);item.source_ids=clone(sourceIds);item.created_from="sketch-studio";item.visible=true;
          if(operation!=="new_body")hideSourceObjects(scene,sourceIds);
        },{selection:[editing.id],message:`Updated ${label} from its stored Sketch Studio entities and constraints.`});
      } else {
        const object=meshFeatureObject(geometry,{name:`${label} · ${feature.closed_profiles} profile${feature.closed_profiles===1?"":"s"}`,created_from:"sketch-studio",source_ids:sourceIds,feature});
        mutateCreatorScene(scene=>{if(operation!=="new_body")hideSourceObjects(scene,sourceIds);scene.push(object);},{selection:[object.id],message:`Created ${label} from ${feature.entity_count} sketch entities. ${feature.constraint_status==="fully_constrained"?"The sketch is fully constrained.":"The sketch remains under-constrained and editable."}`});
      }
      selectedSketchFace=null;viewport?.clearSelectedFace?.();setToolMode("select");return true;
    } catch(error){notify(error.message||String(error),true);return false;}
  }

  function editSelectedEntitySketchFeature() {
    const object=selectedCreatorObject();
    if(!object || object.feature?.type!=="entity_sketch" || !object.feature?.face)return notify("Select a Sketch Studio feature first.",true);
    selectedSketchFace=clone(object.feature.face);sketchStudio?.open(object.feature.face,object);
  }

  function openSolidPanel() {
    closeFloatingPanels("solidPanel");
    const panel=byId("solidPanel"); panel?.classList.add("open"); panel?.setAttribute("aria-hidden","false");
    const selected=selectedSolidObjects();
    byId("solidSelection").innerHTML=`Selected solids: <strong>${selected.length}</strong>${selected.length?` · ${selected.map(item=>esc(item.name)).join(" → ")}`:""}`;
  }

  function runSolidOperation(mode) {
    try {
      const inputs=selectedSolidObjects();
      if(inputs.length<2)throw new Error("Shift-select at least two visible parts first.");
      const sourceIds=inputs.map(item=>item.id);
      const geometry=mechanicalEngine().combineObjects(inputs,mode);
      const label=mode==="union"?"Union":mode==="subtract"?"Cut":"Intersection";
      const object=meshFeatureObject(geometry,{name:`${label} Feature`,created_from:`solid-${mode}`,source_ids:sourceIds,feature:{type:mode,source_ids:clone(sourceIds),source_names:inputs.map(item=>item.name),target_id:sourceIds[0],created_at:new Date().toISOString()}});
      mutateCreatorScene(scene=>{hideSourceObjects(scene,sourceIds);scene.push(object);},{selection:[object.id],message:`${label} created as a new reversible mechanical feature. Source solids were preserved and hidden.`});
      closeFloatingPanels();
    } catch(error){notify(error.message||String(error),true);}
  }

  function restoreFeatureInputs() {
    const object=selectedCreatorObject();
    const sources=object?.source_ids || object?.feature?.source_ids || [];
    if(!object || object.primitive!=="mesh" || !sources.length)return notify("Select a Union, Cut, Intersection, or Hole feature with preserved source objects.",true);
    mutateCreatorScene(scene=>{
      const feature=scene.find(item=>item.id===object.id); if(feature)feature.visible=false;
      const ids=new Set(sources); scene.forEach(item=>{if(ids.has(item.id))item.visible=true;});
    },{selection:sources,message:"Restored the preserved source geometry. The feature result remains hidden for history."});
    closeFloatingPanels();
  }

  function useHoleTargetCenter() {
    const target=selectedCreatorObject();
    if(!target)return notify("Select one part first.",true);
    ["holeX","holeY","holeZ"].forEach((id,index)=>{byId(id).value=String(Number(target.position?.[index]||0));});
    const suggested=Math.max(...(target.dimensions||[40,40,40]))*1.35;
    byId("holeDepth").value=String(Math.round(suggested*10)/10);
  }

  function updateHolePanel(preset=false) {
    const head=byId("holeHead")?.value||"none",size=mechanicalEngine().SCREW_SIZES[byId("holeScrew")?.value];
    if(preset&&size){byId("holeDiameter").value=size[0];byId("holeHeadDiameter").value=size[head==="counterbore"?2:1];byId("holeHeadDepth").value=size[3];}
    byId("holeHeadDiameterField")?.classList.toggle("hidden",head==="none");byId("holeHeadDepthField")?.classList.toggle("hidden",head!=="counterbore");byId("holeFromField")?.classList.toggle("hidden",head==="none");
  }

  function openHolePanel() {
    closeFloatingPanels("holePanel");
    const panel=byId("holePanel"); panel?.classList.add("open"); panel?.setAttribute("aria-hidden","false");
    const target=selectedCreatorObject();
    byId("holeSelection").innerHTML=`In: <strong>${target?esc(target.name):"nothing selected"}</strong>`;
    if(target)useHoleTargetCenter();
    updateHolePanel();
  }

  function cutDimensionedHole() {
    try {
      const inputs=selectedSolidObjects();
      if(inputs.length!==1)throw new Error("Select one part to put the hole in.");
      const target=inputs[0];
      const diameter=Math.max(.1,Number(byId("holeDiameter").value)||6.5);
      const axis=String(byId("holeAxis").value||"y");
      const depth=Math.max(.1,Number(byId("holeDepth").value)||40);
      const position=[Number(byId("holeX").value)||0,Number(byId("holeY").value)||0,Number(byId("holeZ").value)||0];
      const headType=String(byId("holeHead")?.value||"none"),head=headType==="none"?null:{type:headType,diameter:Number(byId("holeHeadDiameter").value)||diameter*2,depth:Number(byId("holeHeadDepth").value)||3},from=byId("holeFrom")?.value==="low"?"low":"high";
      if(head&&head.diameter<=diameter)throw new Error("Make the head wider than the hole.");
      const geometry=mechanicalEngine().holeGeometry(target,{diameter,axis,depth,position,head,from});
      const object=meshFeatureObject(geometry,{name:`Ø${diameter} mm Hole`,created_from:"hole-feature",source_ids:[target.id],feature:{type:"hole",source_ids:[target.id],target_id:target.id,diameter_mm:diameter,axis,depth_mm:depth,center_mm:clone(position),head:head?{...head,from}:null,created_at:new Date().toISOString()}});
      mutateCreatorScene(scene=>{hideSourceObjects(scene,[target.id]);scene.push(object);},{selection:[object.id],message:`Cut a ${diameter} mm hole in ${target.name}.`});
      closeFloatingPanels();
    } catch(error){notify(error.message||String(error),true);}
  }

  function colorFromHex(value) {
    const match=String(value||"").match(/^#([a-f0-9]{6})$/i);
    if(!match)return [0.38,0.72,0.88,1];
    const number=parseInt(match[1],16);
    return [((number>>16)&255)/255,((number>>8)&255)/255,(number&255)/255,1];
  }

  async function applyDrawingProfiles(payload = {}) {
    try {
      const profiles=Array.isArray(payload.profiles)?payload.profiles:[];
      if(!profiles.length)throw new Error("The Drawing surface did not provide a closed profile.");
      const objects=[];
      for(const profile of profiles){
        const geometry=mechanicalEngine().drawingProfileGeometry(profile.points,{depth:payload.depth_mm,center:[0,0,0],normal:[0,1,0],uAxis:[1,0,0]});
        const feature={
          type:"drawing_extrude",
          drawing_name:String(payload.name||"Drawing"),
          source_element_id:String(profile.id||""),
          source_type:String(profile.type||"profile"),
          source_points:clone(profile.points||[]),
          depth_mm:Number(payload.depth_mm),
          pixels_per_mm:Number(payload.pixels_per_mm),
          scale_evidence:String(payload.scale_evidence||"declared_scale"),
          closure_assumption:Boolean(profile.closure_assumption),
          source_document:clone(payload.source_document||{}),
          created_at:new Date().toISOString()
        };
        objects.push(meshFeatureObject(geometry,{name:profile.name||"Drawing Extrude",color:colorFromHex(profile.color),created_from:"drawing-to-3d",feature}));
      }
      const ids=objects.map(object=>object.id);
      explodedViewActive=false;
      mutateCreatorScene(scene=>{scene.push(...objects);},{selection:ids,message:`Created ${objects.length} editable 3D solid${objects.length===1?"":"s"} from Drawing profiles at ${Number(payload.depth_mm)} mm depth.`});
      setToolMode("select");
      requestAnimationFrame(()=>viewport?.fit?.());
      return true;
    } catch(error){notify(error.message||String(error),true);return false;}
  }

  // Picture models are smooth and dense: keep the shape, drop the triangles that add nothing.
  function slimPart(mesh) { const slim=window.ContinuumMeshSlim,size=Math.max(...mesh.bounds.max.map((value,axis)=>value-mesh.bounds.min[axis])); return slim.toPart(slim.slimMesh(mesh,Math.max(.03,Math.min(.1,size*.0008))),mechanicalEngine().hashMesh); }
  async function commitImageProjection(payload = {}) {
    try {
      const scan=payload.settings?.scanMetadata||null;
      const intelligent=payload.reconstruction_mode==="intelligent"&&Array.isArray(payload.components)&&payload.components.length>0;
      if(intelligent){
        const assemblyId="assembly-intelligent-reconstruction-"+Date.now().toString(36);
        const palette=[[0.31,0.74,0.68,1],[0.38,0.67,0.82,1],[0.53,0.65,0.78,1],[0.43,0.77,0.62,1],[0.61,0.67,0.76,1]];
        const objects=payload.components.map((component,index)=>{
          const geometry=mechanicalEngine().creatorGeometryFromMesh(component.mesh);
          const feature={
            type:"intelligent_image_component",
            truth_state:String(component.truth_state||"observed_outline_inferred_depth"),
            component_id:String(component.id||`component-${index+1}`),
            component_label:String(component.label||`Component ${index+1}`),
            category:String(component.category||"component"),
            confidence:Number(component.confidence||0),
            depth_mm:Number(component.depth_mm||0),
            contour_source:String(component.contour_source||"unknown"),
            contour_quality:Number(component.contour_quality||0),
            source_view:String(component.source_view||"front+back+side+top"),
            evidence_mode:String(component.evidence_mode||"registered-reference-evidence"),
            geometry_method:String(component.geometry_method||"component-local-four-view-fusion"),
            geometry_operator:String(component.geometry_operator||"registered-four-view-surface"),
            reprojection_validation:clone(component.reprojection_validation||null),
            surface_stats:clone(component.surface_stats||{}),
            reconstruction_assembly_id:assemblyId,
            manipulable_component:true,
            layer_index:Number(component.layer_index||0),
            observed:clone(component.observed||[]),
            inferred:clone(component.inferred||[]),
            sources:clone(payload.sources||{}),
            reconstruction_mode:"intelligent",
            hidden_interior_state:"not_observed",
            internal_structure_generated:false,
            created_at:new Date().toISOString()
          };
          const object=meshFeatureObject(geometry,{name:String(component.label||`Component ${index+1}`),color:palette[index%palette.length],created_from:"sentra-intelligent-reconstruction",feature});
          object.group_id=null;
          return object;
        });
        const ids=objects.map(object=>object.id);
        explodedViewActive=false;
        mutateCreatorScene(scene=>{scene.push(...objects);},{selection:ids,message:`Added ${objects.length} separately interpreted components to the project. Visible outlines are source-grounded; depth and hidden surfaces remain inferred.`});
        requestAnimationFrame(()=>viewport?.fit?.());
        return true;
      }
      if(payload.parts?.length){
        // The parts touch, so neighbors get slightly different tones to tell them apart.
        const tones=[[0.80,0.83,0.88,1],[0.62,0.69,0.80,1],[0.72,0.80,0.80,1],[0.74,0.71,0.82,1],[0.86,0.82,0.76,1]],colors={core:[0.30,0.34,0.42,1]},build=Date.now().toString(36);
        const objects=payload.parts.map((part,index)=>meshFeatureObject(slimPart(part.mesh),{name:part.name,color:colors[part.side]||tones[index%tones.length],created_from:"image-projection",feature:{type:"image_projection_part",truth_state:"rough_visual_hull",side:part.side,build,...(index?{}:{settings:clone(payload.settings||{}),sources:clone(payload.sources||{})}),created_at:new Date().toISOString()}}));
        explodedViewActive=false;
        mutateCreatorScene(scene=>{scene.push(...objects);},{selection:objects.map(object=>object.id),message:`Added ${objects.length} separate parts. Each one can be moved, colored, hidden or printed on its own.`});
        requestAnimationFrame(()=>viewport?.fit?.());
        return true;
      }
      const geometry=!scan&&payload.settings?.mode==="form"&&/pictures/.test(payload.stats?.method||"")?slimPart(payload.mesh):mechanicalEngine().creatorGeometryFromMesh(payload.mesh);
      const feature={
        type:scan?"scan_projection":"image_projection",
        truth_state:String(payload.truth_state||"rough_visual_hull"),
        settings:clone(payload.settings||{}),
        sources:clone(payload.sources||{}),
        interpretation_stats:clone(payload.stats||{}),
        scale_evidence:String(scan?.scale_evidence||"declared_dimensions"),
        captured_views:clone(scan?.captured_views||Object.keys(payload.sources||{})),
        hidden_interior_state:"unknown",
        reconstruction_mode:String(payload.reconstruction_mode||"visual_hull"),
        created_at:new Date().toISOString()
      };
      const object=meshFeatureObject(geometry,{name:String(payload.name||"Scan-Derived Exterior"),color:scan?[0.30,0.78,0.65,1]:[0.36,0.60,0.86,1],created_from:scan?"scan-projection":"image-projection",feature});
      explodedViewActive=false;
      mutateCreatorScene(scene=>{scene.push(object);},{selection:[object.id],message:scan?"Added the editable scan-derived exterior to this project. Hidden internal geometry remains unknown.":"Added the rough image-derived visual hull to this project with its inference record."});
      requestAnimationFrame(()=>viewport?.fit?.());
      return true;
    } catch(error){notify(error.message||String(error),true);return false;}
  }

  function projectFileStem(extension) {
    const name=String(state?.project?.name||"Continuum-Model").trim().replace(/[^a-z0-9._-]+/gi,"-").replace(/^-|-$/g,"")||"Continuum-Model";
    return `${name}.${extension}`;
  }

  function downloadLocal(blob,name) {
    const url=URL.createObjectURL(blob),link=document.createElement("a");
    link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  function openModelIoPanel() {
    closeFloatingPanels("modelIoPanel");
    const panel=byId("modelIoPanel");panel?.classList.add("open");panel?.setAttribute("aria-hidden","false");
    const selected=selectedSolidObjects();
    byId("modelIoSelection").innerHTML=`Selected: <strong>${selected.length}</strong> · Visible: <strong>${workingCreatorScene.filter(item=>item.visible!==false).length}</strong>`;
  }

  // A Continuum scene file (Sentra's scene designs): objects, cameras, lights, materials,
  // animation and effects added to this project as one undoable step.
  async function importSceneFile(file){
    try{
      const doc=JSON.parse(await file.text());
      const T=window.ContinuumSceneTools,AK=window.ContinuumAnimationKernel;
      const merged=T.mergeSceneDocument(workingCreatorScene,doc,{createId:creatorId});
      if(!merged.objects.length&&!merged.settings)throw new Error("The scene file is empty.");
      mutateCreatorScene(scene=>{
        scene.push(...merged.objects);
        if(merged.settings&&AK){
          const s=AK.settingsOf(scene),inc=merged.settings;
          for(const k of ["start","end","fps"])if(Number.isFinite(Number(inc[k])))s[k]=Number(inc[k]);
          s.min=Math.min(s.min,s.start);s.max=Math.max(s.max,s.end);
          if(inc.fx)s.fx=Object.assign({},s.fx||{},inc.fx);
          if(Array.isArray(inc.shots))s.shots=(s.shots||[]).concat(inc.shots);
          const i=scene.findIndex(AK.isSettings),node=AK.settingsObject(s);if(i>=0)scene[i]=node;else scene.push(node);
        }
      },{selection:merged.objects.filter(o=>o.primitive!=="rig").map(o=>o.id),message:`Opened ${merged.title||file.name}: ${merged.objects.length} object${merged.objects.length===1?"":"s"} added.`});
      const renamed=Object.keys(merged.renamed).length;
      notify(`Added ${merged.objects.length} object${merged.objects.length===1?"":"s"} from ${merged.title||file.name}${renamed?` (${renamed} renamed because the names were taken)`:""}. Undo removes them.`);
    }catch(error){notify(error.message||"The scene file could not be opened.",true);}
  }
  async function importModelFile(file) {
    if(file&&/\.json$/i.test(file.name))return importSceneFile(file);
    try {
      if(!file)throw new Error("Choose an STL, OBJ or PLY model.");
      const sourceUpAxis=String(byId("modelImportUpAxis")?.value||"auto"),ground=String(byId("modelImportGround")?.value||"yes")!=="no";
      const geometry=mechanicalEngine().importModel(file.name,await file.arrayBuffer(),{sourceUpAxis,ground});
      const unit=String(byId("modelImportUnits")?.value||"mm"),factor=unit==="in"?25.4:unit==="cm"?10:1;
      const sources=geometry.components?.length?geometry.components:[geometry];
      const base=String(file.name).replace(/\.(stl|obj|ply)$/i,"")||"Imported Model";
      const group=sources.length>1?"group-import-"+Date.now().toString(36):null;
      const objects=sources.map((component,index)=>{
        const scaled=clone(component);scaled.position=scaled.position.map(value=>value*factor);scaled.dimensions=scaled.dimensions.map(value=>value*factor);
        return meshFeatureObject(scaled,{
          name:sources.length>1?`${base} · Part ${index+1}`:base,
          color:[0.34+(index%4)*.06,0.63,0.82-(index%3)*.08,1],
          created_from:"model-import",
          feature:{type:"imported_mesh",source_name:file.name,format:geometry.import?.format||"",source_units:unit,unit_scale_to_mm:factor,source_up_axis:geometry.import?.source_up_axis||"y",workspace_up_axis:"y",source_up_axis_choice:sourceUpAxis,axis_transform_applied:Boolean(geometry.import?.axis_transform_applied),axis_detection_reason:geometry.import?.axis_detection_reason||"unknown",axis_detection_confidence:Number(geometry.import?.axis_detection_confidence||0),ground_applied:Boolean(geometry.import?.ground_applied),triangle_count:Number(component.triangle_count||0),disconnected_component_count:sources.length,created_at:new Date().toISOString()}
        });
      });
      objects.forEach(object=>{object.group_id=group;});
      const ids=objects.map(object=>object.id);
      const detected=String(geometry.import?.source_up_axis||"y").toUpperCase(),axisMessage=geometry.import?.axis_transform_applied?` Converted ${detected}-up source coordinates to Continuum Y-up.`:` Source coordinates are Y-up.`,groundMessage=geometry.import?.ground_applied?" The complete assembly was stood on the work plane.":" Source height was preserved.";
      mutateCreatorScene(scene=>{scene.push(...objects);},{selection:ids,message:(sources.length>1?`Imported ${file.name} and separated ${sources.length} disconnected modeled components for exploded-view inspection.`:`Imported ${file.name} as editable local mesh geometry.`)+axisMessage+groundMessage});
      closeFloatingPanels();requestAnimationFrame(()=>viewport?.fit?.());
    } catch(error){notify(error.message||String(error),true);}
  }

  function exportModel(format) {
    try {
      const scope=String(byId("modelExportScope")?.value||"visible");
      const objects=scope==="selected"?selectedSolidObjects():workingCreatorScene.filter(item=>item&&item.visible!==false);
      if(!objects.length)throw new Error(scope==="selected"?"Select at least one visible part first.":"There is nothing visible to export yet.");
      const geometry=mechanicalEngine().sceneGeometry(objects);
      const name=state?.project?.name||"Continuum Model",upAxis=byId("modelExportUp")?.value==="y"?"y":"z";
      if(format==="3mf"){
        const first=objects.find(item=>item.operation!=="subtract"&&item.primitive!=="rig"),rgb=Array.isArray(first?.color)?first.color:null;
        const color=rgb?"#"+rgb.slice(0,3).map(value=>Math.max(0,Math.min(255,Math.round(value*255))).toString(16).padStart(2,"0")).join(""):null;
        const bytes=window.ContinuumPrintExport.threeMfBytes(mechanicalEngine().watertightTriangles(geometry).triangles,{name,color});
        downloadLocal(new Blob([bytes],{type:"model/3mf"}),projectFileStem("3mf"));
      } else if(format==="stl"){
        const bytes=mechanicalEngine().binaryStlFromGeometry(geometry,name,{upAxis});
        downloadLocal(new Blob([bytes],{type:"model/stl"}),projectFileStem("stl"));
      } else {
        const source=mechanicalEngine().objFromGeometry(geometry,name,{upAxis});
        downloadLocal(new Blob([source],{type:"model/obj"}),projectFileStem("obj"));
      }
      const integrity=typeof mechanicalEngine().exportIntegrity==="function"?mechanicalEngine().exportIntegrity(geometry):null;
      const integrityNote=!integrity?"":integrity.watertight?" The model is sealed and ready to slice.":` Not fully watertight: ${integrity.open_edges} micro-gap edge${integrity.open_edges===1?"":"s"} (largest ${integrity.largest_open_edge_mm} mm)${integrity.non_manifold_edges?` and ${integrity.non_manifold_edges} non-manifold edge${integrity.non_manifold_edges===1?"":"s"}`:""}; slicers usually repair gaps this small automatically.`;
      notify(`Saved ${format.toUpperCase()} with ${objects.length} ${scope==="selected"?"selected":"visible"} part${objects.length===1?"":"s"}.${integrityNote}`);
    } catch(error){notify(error.message||String(error),true);}
  }

  function openPatternPanel() {
    if(!selectedCreatorIds().length)return notify("Select what you want to repeat first.",true);
    closeFloatingPanels("patternPanel");
    const panel=byId("patternPanel");panel?.classList.add("open");panel?.setAttribute("aria-hidden","false");
    byId("patternSelection").innerHTML=`Source objects: <strong>${selectedCreatorIds().length}</strong>`;
    updatePatternPanel();
  }

  function updatePatternPanel() {
    const radial=String(byId("patternType")?.value||"linear")==="radial";
    byId("patternSpacingField")?.classList.toggle("hidden",radial);
    byId("patternRadiusField")?.classList.toggle("hidden",!radial);
    byId("patternAngleField")?.classList.toggle("hidden",!radial);
  }

  function rotateAroundAxis(vector,axis,angle) {
    const c=Math.cos(angle),s=Math.sin(angle),[x,y,z]=vector;
    if(axis==="x")return[x,y*c-z*s,y*s+z*c];
    if(axis==="z")return[x*c-y*s,x*s+y,z];
    return[x*c+z*s,y,-x*s+z*c];
  }

  function applyPattern() {
    try {
      const selected=selectedCreatorObjects();
      if(!selected.length)throw new Error("Select at least one part.");
      const type=String(byId("patternType").value||"linear"),axis=String(byId("patternAxis").value||"x");
      const count=Math.max(2,Math.round(Number(byId("patternCount").value)||2));
      const spacing=Math.max(.01,Math.abs(Number(byId("patternSpacing").value)||10));
      const radius=Math.max(.01,Math.abs(Number(byId("patternRadius").value)||25));
      const sweep=Math.max(.1,Math.min(360,Math.abs(Number(byId("patternAngle").value)||360)));
      const groupResult=Boolean(byId("patternGroup").checked),group=groupResult?"group-pattern-"+Date.now().toString(36):null;
      const center=[0,1,2].map(index=>selected.reduce((sum,item)=>sum+Number(item.position[index]||0),0)/selected.length);
      const axisIndex={x:0,y:1,z:2}[axis],radialBase=axis==="x"?[0,0,radius]:axis==="z"?[radius,0,0]:[radius,0,0];
      const radialCenter=center.map((value,index)=>value-radialBase[index]);
      const copies=[],allIds=selected.map(item=>item.id);
      for(let instance=1;instance<count;instance+=1){
        const angleDeg=sweep>=359.999?360*instance/count:sweep*instance/(count-1),angle=angleDeg*Math.PI/180;
        for(const source of selected){
          const copy=clone(source);copy.id=creatorId();copy.name=`${source.name} · ${type==="linear"?"Linear":"Circular"} ${instance+1}`;copy.locked=false;copy.group_id=group;
          if(type==="linear"){copy.position=source.position.slice();copy.position[axisIndex]+=spacing*instance;}
          else {const relative=source.position.map((value,index)=>Number(value)-radialCenter[index]);const rotated=rotateAroundAxis(relative,axis,angle);copy.position=rotated.map((value,index)=>value+radialCenter[index]);copy.rotation=source.rotation.slice();copy.rotation[axisIndex]=Number(copy.rotation[axisIndex]||0)+angleDeg;}
          copy.created_from=`${type}-pattern`;
          copy.feature={type:"pattern_instance",pattern_type:type,source_id:source.id,instance_index:instance,instance_count:count,axis,spacing_mm:type==="linear"?spacing:null,radius_mm:type==="radial"?radius:null,sweep_degrees:type==="radial"?sweep:null,created_at:new Date().toISOString()};
          copies.push(copy);allIds.push(copy.id);
        }
      }
      mutateCreatorScene(scene=>{if(groupResult)scene.forEach(item=>{if(selected.some(source=>source.id===item.id))item.group_id=group;});scene.push(...copies);},{selection:allIds,message:`Created a ${count}-instance ${type} repeat from ${selected.length} source object${selected.length===1?"":"s"}.`});
      closeFloatingPanels();
    } catch(error){notify(error.message||String(error),true);}
  }

  function partAnalysis() {
    return window.ContinuumPartIntelligence?.analyzeScene(workingCreatorScene,{project_id:PROJECT_ID})||{parts:[],component_count:0,interior:{status:"UNKNOWN",message:"Part intelligence did not load."}};
  }

  function renderPartIntelligence() {
    const analysis=partAnalysis(),wrap=byId("partIntelResults");if(!wrap)return;
    byId("partIntelCount").textContent=String(analysis.component_count||0);
    byId("partInteriorState").innerHTML=`<strong>${esc(analysis.interior?.status||"UNKNOWN")}</strong><span>${esc(analysis.interior?.message||"Interior evidence is unavailable.")}</span>`;
    wrap.innerHTML=(analysis.parts||[]).map((part,index)=>`<article class="partIntelRow"><i>${String(index+1).padStart(2,"0")}</i><div><strong>${esc(part.name)}</strong><b>${esc(part.role)} · ${esc(part.confidence_label)}</b><span>${esc(part.purpose)} Evidence: ${esc(part.evidence)}.</span></div></article>`).join("")||'<div class="floatingToolIntro">Add or import separate components before requesting an exploded-view analysis.</div>';
    byId("partExplodeToggle").textContent=explodedViewActive?"RETURN ASSEMBLED":"PREVIEW EXPLODED";
    byId("toolExplode")?.classList.toggle("active",explodedViewActive);
  }

  function openPartIntelligence() {
    closeFloatingPanels("partIntelPanel");
    const panel=byId("partIntelPanel");panel?.classList.add("open");panel?.setAttribute("aria-hidden","false");
    byId("partExplosionDistance").value=String(explosionDistance);
    renderPartIntelligence();
  }

  function toggleExplodedView(force) {
    const next=typeof force==="boolean"?force:!explodedViewActive;
    if(next&&workingCreatorScene.filter(item=>item.visible!==false).length<2)return notify("Exploded view needs at least two separate modeled components. A single exterior scan cannot reveal hidden internal parts.",true);
    explodedViewActive=next;
    explosionDistance=Math.max(1,Number(byId("partExplosionDistance")?.value)||35);
    setToolMode("select");syncViewportCreatorScene();renderAll();renderPartIntelligence();
    notify(next?"Exploded inspection is active. Component positions in the saved model were not changed.":"Returned to the assembled model. No component positions were changed.");
  }

  function exportPartReport() {
    const analysis=partAnalysis();
    downloadLocal(new Blob([JSON.stringify(analysis,null,2)],{type:"application/json"}),projectFileStem("parts.json"));
    notify("Truth-labeled component and likely-function report exported locally.");
  }

  function studioEngine() {
    if (!window.ContinuumStudio3D) throw new Error("Professional Studio tools did not load. Restart Continuum and try again.");
    return window.ContinuumStudio3D;
  }

  function studioSelectedObject() {
    const selected=selectedCreatorObjects();
    if(selected.length!==1)throw new Error(selected.length?"Professional Studio operates on one primary mesh at a time. Select exactly one object.":"Select one part first.");
    if(selected[0].locked)throw new Error("The selected object is locked. Unlock it before editing geometry.");
    return selected[0];
  }

  function studioParameters(operation) {
    const axis=String(byId("studioAxis")?.value||"y"),amount=Number(byId("studioAmount")?.value),degrees=Number(byId("studioDegrees")?.value),iterations=Number(byId("studioIterations")?.value);
    const common={axis,amount:Number.isFinite(amount)?amount:0.25,degrees:Number.isFinite(degrees)?degrees:35,iterations:Number.isFinite(iterations)?iterations:2};
    if(operation==="subdivide")return {levels:1};
    if(operation==="smooth")return {strength:Math.max(0,Math.min(1,Math.abs(common.amount))),iterations:common.iterations};
    if(operation==="inflate"||operation==="deflate")return {amount:Math.max(.002,Math.min(.24,Math.abs(common.amount)*.12))};
    if(operation==="taper")return {axis,amount:Math.max(-.9,Math.min(1.5,common.amount))};
    if(operation==="twist"||operation==="bend")return {axis,degrees:common.degrees};
    if(operation==="mirror_geometry"||operation==="symmetry")return {axis};
    if(operation==="shell")return {thickness:Math.max(.002,Math.min(.18,Math.abs(common.amount)*.08))};
    if(operation==="reduce")return {ratio:Math.max(.15,Math.min(.95,1-Math.abs(common.amount)*.6))};
    if(operation==="auto_remesh")return {quality:"detail"};
    return common;
  }

  function renderStudioStats() {
    const target=byId("studio3dStats");if(!target)return;
    try{
      const object=studioSelectedObject();
      const editable=studioEngine().editableObject(object,mechanicalEngine());
      const stats=studioEngine().topologyStats(editable.mesh);
      const modifierCount=Array.isArray(object.modifiers)?object.modifiers.length:0;
      target.innerHTML=`<strong>${esc(object.name)}</strong><br>${stats.vertices.toLocaleString()} vertices · ${stats.triangles.toLocaleString()} triangles · ${stats.edges.toLocaleString()} edges<br>${stats.closed?"CLOSED MANIFOLD":"OPEN / REVIEW TOPOLOGY"} · ${stats.boundary_edges} boundary · ${stats.nonmanifold_edges} non-manifold · ${modifierCount} applied Studio operation${modifierCount===1?"":"s"}`;
    }catch(error){target.innerHTML=`<strong>SELECT ONE OBJECT</strong><br>${esc(error.message)}`;}
  }

  function openStudio3D() {
    if(explodedViewActive)return notify("Return to the assembled model before editing topology.",true);
    closeFloatingPanels("studio3dPanel");
    const panel=byId("studio3dPanel");panel?.classList.add("open");panel?.setAttribute("aria-hidden","false");
    renderStudioStats();
  }

  function applyStudioOperation(operation,override) {
    try{
      const source=studioSelectedObject(),engine=studioEngine(),params=Object.assign({},studioParameters(operation),override||{});
      const updated=engine.modifyObject(source,operation,params,mechanicalEngine());
      updated.id=source.id;updated.name=source.name;updated.color=source.color;updated.visible=source.visible;updated.locked=false;updated.group_id=source.group_id||null;updated.source_ids=Array.isArray(source.source_ids)?source.source_ids:[];
      mutateCreatorScene(scene=>{const index=scene.findIndex(item=>item.id===source.id);if(index>=0)scene[index]=updated;},{selection:[source.id],message:`Professional Studio · ${String(operation).replace(/_/g," ").toUpperCase()} applied to ${source.name}.`});
      renderStudioStats();
      return true;
    }catch(error){notify(error.message,true);renderStudioStats();return false;}
  }

  function separateStudioShells() {
    try{
      const source=studioSelectedObject(),parts=studioEngine().separateObjectShells(source,mechanicalEngine());
      if(parts.length<2)return notify("The selected mesh contains one connected shell. Nothing was separated.",true);
      const ids=[];parts.forEach((part,index)=>{part.id=creatorId();part.name=`${source.name} · Part ${index+1}`;ids.push(part.id);});
      mutateCreatorScene(scene=>{const index=scene.findIndex(item=>item.id===source.id);if(index>=0)scene.splice(index,1,...parts);},{selection:ids,message:`Separated ${source.name} into ${parts.length} independently selectable connected shells.`});
      renderStudioStats();
    }catch(error){notify(error.message,true);}
  }

  function applyStudioMaterial(preset) {
    const selected=selectedCreatorObjects();if(!selected.length)return notify("Select one or more parts before assigning a material preview.",true);
    let metalness=Number(byId("studioMetalness")?.value),roughness=Number(byId("studioRoughness")?.value);
    if(preset==="metal"){metalness=.92;roughness=.22;}if(preset==="paint"){metalness=.28;roughness=.30;}if(preset==="rubber"){metalness=.02;roughness=.82;}
    patchSelectedCreator(item=>studioEngine().materialPreview(item,{metalness,roughness}),{ids:selected.map(item=>item.id),message:`Applied ${preset||"custom"} look-development material preview to ${selected.length} object${selected.length===1?"":"s"}.`});
    if(byId("studioMetalness"))byId("studioMetalness").value=String(metalness);if(byId("studioRoughness"))byId("studioRoughness").value=String(roughness);renderStudioStats();
  }

  function duplicateSelected() {
    const selected = selectedCreatorObjects();
    if (!selected.length) return notify("Select a part to duplicate.",true);
    const newIds=[];
    mutateCreatorScene(scene => {
      for (const source of selected) {
        const copy=clone(source);copy.id=creatorId();copy.name=`${source.name} Copy`;copy.position=[source.position[0]+8,source.position[1]+8,source.position[2]+8];copy.locked=false;copy.group_id=null;scene.push(copy);newIds.push(copy.id);
      }
    },{selection:newIds,message:`Duplicated ${selected.length} object${selected.length===1?"":"s"}.`});
  }

  function deleteSelected() {
    const ids=selectedCreatorIds();
    if(!ids.length)return notify("Select a part to delete.",true);
    const locked = workingCreatorScene.filter(item => ids.includes(item.id) && item.locked).map(item => item.id);
    const removable = ids.filter(id => !locked.includes(id));
    if (!removable.length) return notify("The selected object is locked. Unlock it before deleting it.", true);
    mutateCreatorScene(
      scene=>scene.filter(item=>!removable.includes(item.id)),
      {selection:locked,message:`Deleted ${removable.length} part${removable.length===1?"":"s"}.${locked.length?` ${locked.length} locked object${locked.length===1?" was":"s were"} preserved.`:""}`}
    );
    if (!locked.length) selectedPart=null;
  }

  function patchSelectedCreator(patch, options = {}) {
    const ids=options.ids || selectedCreatorIds();
    if(!ids.length)return false;
    mutateCreatorScene(scene=>{
      scene.forEach(item=>{
        if(!ids.includes(item.id)||item.locked)return;
        const next=typeof patch==="function"?patch(clone(item)):patch;
        if(!next)return;
        Object.keys(next).forEach(key=>{item[key]=clone(next[key]);});
      });
    },{selection:ids,recordHistory:options.recordHistory!==false,message:options.message});
    return true;
  }

  function mirrorSelected(axis) {
    const index={x:0,y:1,z:2}[axis];
    if(index==null)return;
    patchSelectedCreator(item=>{
      const position=item.position.slice();position[index]=-position[index];
      const rotation=item.rotation.slice();
      if(axis==="x"){rotation[1]=-rotation[1];rotation[2]=-rotation[2];}
      if(axis==="y"){rotation[0]=-rotation[0];rotation[2]=-rotation[2];}
      if(axis==="z"){rotation[0]=-rotation[0];rotation[1]=-rotation[1];}
      return {position,rotation};
    },{message:`Mirrored the selected object${selectedCreatorIds().length===1?"":"s"} across ${axis.toUpperCase()}.`});
  }

  function alignSelected(axis) {
    const ids=selectedCreatorIds();if(ids.length<2)return notify("Select at least two parts to align.",true);
    const index={x:0,y:1,z:2}[axis];const selected=selectedCreatorObjects();const target=selected[0].position[index];
    patchSelectedCreator(item=>{const position=item.position.slice();position[index]=target;return {position};},{ids,message:`Aligned ${ids.length} objects on ${axis.toUpperCase()} using the first selected object.`});
  }

  function distributeSelected(axis = "x") {
    const index=["x","y","z"].indexOf(axis),word=["left to right","up and down","front to back"][index];
    const selected=selectedCreatorObjects().slice().sort((a,b)=>a.position[index]-b.position[index]);
    if(selected.length<3)return notify("Select at least three parts to space out.",true);
    const min=selected[0].position[index],max=selected[selected.length-1].position[index],step=(max-min)/(selected.length-1);const targets={};selected.forEach((item,order)=>targets[item.id]=min+step*order);
    patchSelectedCreator(item=>{const position=item.position.slice();position[index]=targets[item.id];return {position};},{ids:selected.map(item=>item.id),message:`Spaced ${selected.length} parts evenly ${word}.`});
  }
  const distributeSelectedX=()=>distributeSelected("x");

  function groupSelected() {
    const ids=selectedCreatorIds();if(ids.length<2)return notify("Select at least two parts to group.",true);
    const group="group-"+Date.now().toString(36);
    patchSelectedCreator(()=>({group_id:group}),{ids,message:`Grouped ${ids.length} objects. They remain individually editable.`});
  }
  function ungroupSelected() {
    const ids=selectedCreatorIds();if(!ids.length)return notify("Select grouped parts first.",true);
    patchSelectedCreator(()=>({group_id:null}),{ids,message:"Removed the selected objects from their group."});
  }

  function setToolMode(mode) {
    if (explodedViewActive && !["select","measure"].includes(mode)) {
      notify("Exploded view is a nondestructive inspection mode. Return to Assembled before moving, rotating, scaling, sketching, or cutting parts.", true);
      mode = "select";
    }
    toolMode=["select","move","rotate","scale","measure","face-sketch"].includes(mode)?mode:"select";
    viewport?.setToolMode?.(toolMode);
    document.querySelectorAll("[data-tool-mode]").forEach(button=>button.classList.toggle("active",button.dataset.toolMode===toolMode));
    byId("toolSketch")?.classList.toggle("active",toolMode==="face-sketch" || byId("sketchPanel")?.classList.contains("open"));
    const hints={select:"Click a part to select it. Shift-click to select several.",move:"Drag a part to slide it across the ground. Drag the green handle to change its height.",rotate:"Select a part, then drag a ring or type exact angles.",scale:"Select a part, then drag a handle or type exact sizes.",measure:"Click two parts to measure between their centers.","face-sketch":"Pick a plane to sketch on, or click a flat face on a part."};
    if(byId("toolHint"))byId("toolHint").textContent=hints[toolMode];
    if(byId("sketchPlanePicker"))byId("sketchPlanePicker").hidden=toolMode!=="face-sketch";
    renderInspector();
  }

  function closeFloatingPanels(except) {
    ["addShapePanel","studio3dPanel","geometryCorePanel","objectPanel","sketchPanel","solidPanel","holePanel","patternPanel","modelIoPanel","partIntelPanel","referencePanel"].forEach(id=>{if(id===except)return;const panel=byId(id);panel?.classList.remove("open");panel?.setAttribute("aria-hidden","true");});
    if(except!=="sketchPanel" && byId("toolSketch") && toolMode!=="face-sketch")byId("toolSketch").classList.remove("active");
  }
  function toggleFloatingPanel(id) {
    const panel=byId(id);if(!panel)return;const opening=!panel.classList.contains("open");closeFloatingPanels(opening?id:null);panel.classList.toggle("open",opening);panel.setAttribute("aria-hidden",opening?"false":"true");
  }

  function openCreatorHome() {
    if (byId("imageForgePanel")?.classList.contains("open")) imageForge?.returnToDesign?.();
    const home = byId("creatorHome");
    if (!home) return;
    home.classList.remove("closed");
    home.setAttribute("aria-hidden", "false");
  }

  function closeCreatorHome() {
    const home = byId("creatorHome");
    if (!home) return;
    home.classList.add("closed");
    home.setAttribute("aria-hidden", "true");
    setTimeout(() => viewport?.requestRender?.(), 80);
  }

  function formatProjectDate(value) {
    const parsed = Date.parse(value || "");
    if (!Number.isFinite(parsed)) return "Not saved yet";
    return new Intl.DateTimeFormat(undefined, { month:"short", day:"numeric", hour:"numeric", minute:"2-digit" }).format(new Date(parsed));
  }

  // File › Check and package design…: saves if needed, runs the checks, then
  // leaves each approval to the owner in the bar at the bottom.
  async function startPackage() {
    if (!workingCreatorScene.length && !currentProposal()) return notify("Add something to the design first.", true);
    packageFlow = true;
    if (hasUnsavedWork()) await stageWorkingChanges();
    const proposal = currentProposal();
    if (hasUnsavedWork() || !proposal) { packageFlow = false; renderAll(); return; }
    if (proposal.preview_revision_id && !proposal.validation_id) await validateCurrentProposal();
    else renderAll();
  }

  function hasUnsavedWork() {
    return dirty.size > 0 || sceneDirty;
  }

  function navigateToProject(projectId) {
    projectId = String(projectId || "");
    if (!projectId || projectId === PROJECT_ID) return;
    if (hasUnsavedWork() && !window.confirm("This project has working changes that have not been saved. Leave this workspace anyway?")) return;
    window.location.assign(`/continuum?project=${encodeURIComponent(projectId)}`);
  }

  function renderProjectIndex() {
    const productionProjects = projectIndex.filter(project => !project.legacy_sample);
    const current = projectIndex.find(project => project.id === PROJECT_ID) || null;
    const renderRows = target => {
      if (!target) return;
      target.innerHTML = productionProjects.length ? productionProjects.map(project => `
        <button class="projectRow ${project.id === PROJECT_ID ? "active" : ""}" data-project-open="${esc(project.id)}" type="button">
          <span class="projectRowMark">${project.id === PROJECT_ID ? "◆" : "◇"}</span>
          <span class="projectRowText"><strong>${esc(project.name || "Untitled Creation")}</strong><small>${esc(formatProjectDate(project.updated_at))} · ${esc(project.event_count || 0)} recorded events</small></span>
          <span class="projectRowArrow">${project.id === PROJECT_ID ? "OPEN" : "→"}</span>
        </button>`).join("") : '<div class="projectEmpty">No production projects yet.</div>';
      target.querySelectorAll("[data-project-open]").forEach(button => button.addEventListener("click", () => navigateToProject(button.dataset.projectOpen)));
    };
    renderRows(byId("recentProjects"));
    renderRows(byId("projectMenuList"));
    if (byId("homeCurrentProject")) byId("homeCurrentProject").textContent = current?.name || state?.project?.name || "Untitled Creation";
    if (byId("hubCurrentProject")) byId("hubCurrentProject").textContent = current?.name || state?.project?.name || "Untitled Creation";
    if (byId("homeProjectMeta")) byId("homeProjectMeta").textContent = `${formatProjectDate(current?.updated_at || state?.project?.updated_at)} · ${state?.audit?.event_count || 0} recorded events`;
    if (byId("runtimeBadge")) byId("runtimeBadge").textContent = RUNTIME_MODE === "local-production" ? "LOCAL PRODUCTION" : "LEGACY PRACTICE FILE";
  }

  async function loadProjectIndex() {
    const response = await request("/api/sentra/continuum/projects");
    projectIndex = Array.isArray(response.projects) ? response.projects : [];
    renderProjectIndex();
  }

  function openProjectMenu() {
    renderProjectIndex();
    const panel = byId("projectMenu");
    panel?.classList.add("open");
    panel?.setAttribute("aria-hidden", "false");
  }

  function closeProjectMenu() {
    const panel = byId("projectMenu");
    panel?.classList.remove("open");
    panel?.setAttribute("aria-hidden", "true");
  }

  function openNewProjectDialog() {
    closeProjectMenu();
    const dialog = byId("newProjectDialog");
    dialog?.classList.add("open");
    dialog?.setAttribute("aria-hidden", "false");
    setTimeout(() => byId("newProjectName")?.focus(), 30);
  }

  function closeNewProjectDialog() {
    const dialog = byId("newProjectDialog");
    dialog?.classList.remove("open");
    dialog?.setAttribute("aria-hidden", "true");
  }

  async function createNewProject() {
    const name = String(byId("newProjectName")?.value || "").trim();
    const expression = String(byId("newProjectBrief")?.value || "").trim();
    const category = String(byId("newProjectStudio")?.value || "intent-native-creation");
    if (!name) return notify("Give the new creation a project name.", true);
    const button = byId("newProjectCreate");
    if (button) button.disabled = true;
    try {
      const response = await request("/api/sentra/continuum/projects", {
        method:"POST",
        body:JSON.stringify({ name, description:expression, expression, category })
      });
      const projectId = response?.state?.project?.id;
      if (!projectId) throw new Error("Continuum created the project but did not return its identity.");
      window.location.assign(`/continuum?project=${encodeURIComponent(projectId)}`);
    } catch (error) {
      notify(error.message, true);
      if (button) button.disabled = false;
    }
  }

  function setImageForgeSimpleMode(simple) {
    const panel = byId("imageForgePanel");
    const toggle = byId("imageForgeModeToggle");
    if (!panel || !toggle) return;
    panel.classList.toggle("simple", Boolean(simple));
    toggle.textContent = simple ? "FULL WORKSPACE" : "COMPACT VIEW";
    toggle.setAttribute("aria-pressed", simple ? "false" : "true");
  }

  function setFlowStage(index) {
    const steps = Array.from(document.querySelectorAll(".flowStep"));
    steps.forEach((step, stepIndex) => {
      step.classList.toggle("active", stepIndex === index);
      step.classList.toggle("done", stepIndex < index);
    });
  }

  function selectedBranch() {
    return state?.branches?.[state.selected_branch_id] || null;
  }

  function selectedRevision() {
    const branch = selectedBranch();
    if (!branch) return null;
    return state?.revisions?.[branch.head_revision_id || branch.base_revision_id] || null;
  }

  function selectedArtifact() {
    const revision = selectedRevision();
    const hash = revision?.artifact_hashes?.slice(-1)[0];
    return hash ? state?.artifacts?.[hash] || null : null;
  }

  function currentProposal() {
    return currentProposalId ? state?.proposals?.[currentProposalId] || null : null;
  }

  function completedExecutionForProposal(proposal) {
    if (!proposal) return null;
    const matchingApproval = entries(state?.approvals).find(approval =>
      approval.artifact_hash === proposal.preview_artifact_hash &&
      approval.revision_id === proposal.preview_revision_id &&
      approval.branch_id === proposal.branch_id &&
      Number(approval.uses_consumed || 0) > 0
    );
    if (!matchingApproval) return null;
    return entries(state?.executions).find(execution => execution.approval_id === matchingApproval.id) || null;
  }

  function semanticEntity(id) {
    return state?.semantic_entities?.[id] || null;
  }

  function latestActiveProposal() {
    const branchId = state?.selected_branch_id;
    const active = entries(state?.proposals)
      .filter(item => item.branch_id === branchId && ["previewed", "validated", "approved"].includes(item.status))
      .sort((a,b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
    return active.slice(-1)[0] || null;
  }

  function parameterDiffText() {
    const descriptions = Array.from(dirty.entries()).map(([key, value]) => {
      const config = PARAMETER_CONFIGS[key] || { label:key, units:"" };
      const from = Number(baseParameters[key]);
      return `${config.label}: ${Number.isFinite(from) ? from : "—"} → ${value}${config.units ? " " + config.units : ""}`;
    });
    if (sceneDirty) descriptions.push(`Creator objects: ${baseCreatorScene.length} → ${workingCreatorScene.length} with transform or property changes`);
    return descriptions.length ? descriptions.join(" · ") : "No unstaged changes.";
  }

  function setWorkingParameter(parameter, value, meta = {}) {
    const config = PARAMETER_CONFIGS[parameter] || { min:null, max:null, step:0.1 };
    let numeric = Number(value);
    if (!Number.isFinite(numeric)) return;
    if(config.min!=null&&Number.isFinite(Number(config.min)))numeric=Math.max(Number(config.min),numeric);
    if(config.max!=null&&Number.isFinite(Number(config.max)))numeric=Math.min(Number(config.max),numeric);
    const precision = String(config.step || 0.1).includes(".") ? String(config.step).split(".")[1].length : 0;
    numeric = Number(numeric.toFixed(Math.max(precision, 2)));
    workingParameters[parameter] = numeric;
    const original = Number(baseParameters[parameter]);
    if (Number.isFinite(original) && Math.abs(original - numeric) < 0.00001) dirty.delete(parameter);
    else dirty.set(parameter, numeric);
    rippleData = null;
    if (viewport) viewport.update(workingParameters, displayedCreatorScene());
    scheduleUi();
    if (meta.source === "3d-handle") byId("selectionState").innerHTML = `<strong>Manipulating in 3D.</strong> ${esc(config.label)} is ${esc(numeric)} ${esc(config.units || "")}. The project has not been changed.`;
  }

  function resetWorking() {
    workingParameters = clone(baseParameters);
    workingCreatorScene = clone(baseCreatorScene);
    creatorUndo = [];
    creatorRedo = [];
    dirty.clear();
    syncSceneDirty();
    rippleData = currentProposal()?.ripple || null;
    if (viewport && !imageForge?.isShowingMesh?.()) viewport.update(workingParameters, displayedCreatorScene());
    renderAll();
    notify("Local manipulation reset. The saved revision was never changed.");
  }

  function scheduleUi() {
    if (uiFrame) return;
    uiFrame = requestAnimationFrame(() => { uiFrame = null; renderInspector(); renderActionDock(); renderAdvanced(); });
  }

  async function loadProject(options = {}) {
    const preserveWorking = Boolean(options.preserveWorking);
    const envelope = await request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}`);
    state = envelope.state;
    derived = envelope.derived;
    coreStatus = await request("/api/sentra/continuum/core/status");
    imageForge?.setProjectSources?.(state.source_materials || {});
    const revision = selectedRevision();
    const serverParameters = clone(revision?.parameters || {});
    if (!preserveWorking) {
      explodedViewActive = false;
      baseParameters = serverParameters;
      workingParameters = clone(serverParameters);
      baseCreatorScene = parseCreatorScene(serverParameters.creator_scene_json);
      workingCreatorScene = clone(baseCreatorScene);
      creatorUndo = [];
      creatorRedo = [];
      dirty.clear();
      syncSceneDirty();
      if (serverParameters.workspace_profile === "universal_creator") {
        selectedSemanticId = workingCreatorScene[0] ? `creator.${workingCreatorScene[0].id}` : null;
        selectedPart = null;
      }
    }
    if (!currentProposalId || !state.proposals?.[currentProposalId]) {
      const active = latestActiveProposal();
      currentProposalId = active?.id || null;
    }
    if (!rippleData) rippleData = currentProposal()?.ripple || null;
    if (viewport && !imageForge?.isShowingMesh?.()) viewport.update(workingParameters, displayedCreatorScene());
    renderAll();
  }

  function renderAll() {
    renderProjectIndex();
    renderBranchSelect();
    renderSelection();
    renderInspector();
    renderActionDock();
    renderCoreState();
    renderAdvanced();
    renderObjectList();
    if (byId("partIntelPanel")?.classList.contains("open")) renderPartIntelligence();
  }

  const rowIcon=name=>window.ContinuumIcons?.svg?.(name)||"";
  function partKind(item) {
    const made={hole:"Hole cut",boolean:"Combined",round_edges:"Rounded edges",text:"3D text",pattern:"Repeated copy"}[item.feature?.type];
    if(made)return made;
    if(item.primitive==="rig")return {camera:"Camera",light:"Light",joint:"Joint",reference:"Reference picture"}[item.rig?.kind]||"Helper";
    if(item.primitive==="mesh")return /import/.test(item.created_from||"")?"Imported model":item.feature?.type?"Sketched part":"Mesh";
    return item.primitive.charAt(0).toUpperCase()+item.primitive.slice(1);
  }
  function renderObjectList() {
    const list=byId("objectList");if(!list)return;
    byId("objectCount").textContent=String(workingCreatorScene.length);
    const selected=new Set(selectedCreatorIds());
    if(!workingCreatorScene.length){list.innerHTML='<div class="objectEmpty">Nothing here yet.<br>Press the plus button to add a shape.</div>';return;}
    list.innerHTML=workingCreatorScene.filter(item=>item.rig?.kind!=="scene-settings").map(item=>`<div class="objectRow ${selected.has(item.id)?"selected":""} ${item.visible===false?"isHidden":""}" data-object-row="${esc(item.id)}"><input type="checkbox" data-object-select="${esc(item.id)}" ${selected.has(item.id)?"checked":""}><button class="objectName" data-object-focus="${esc(item.id)}" type="button"><strong>${esc(item.name)}</strong><span>${esc(partKind(item))}${item.group_id?", grouped":""}</span></button><div class="objectTools"><button data-object-visible="${esc(item.id)}" type="button" title="${item.visible===false?"Show":"Hide"}" aria-label="${item.visible===false?"Show":"Hide"} ${esc(item.name)}">${rowIcon(item.visible===false?"eye-off":"eye")}</button><button class="${item.locked?"on":""}" data-object-lock="${esc(item.id)}" type="button" title="${item.locked?"Unlock":"Lock"}" aria-label="${item.locked?"Unlock":"Lock"} ${esc(item.name)}">${rowIcon(item.locked?"lock":"lock-open")}</button><button data-object-rename="${esc(item.id)}" type="button" title="Rename" aria-label="Rename ${esc(item.name)}">${rowIcon("pencil")}</button><button data-object-delete="${esc(item.id)}" type="button" title="Delete" aria-label="Delete ${esc(item.name)}">${rowIcon("trash")}</button></div></div>`).join("");
    list.querySelectorAll("[data-object-select]").forEach(input=>input.addEventListener("change",()=>{const ids=new Set(selectedCreatorIds());if(input.checked)ids.add(input.dataset.objectSelect);else ids.delete(input.dataset.objectSelect);viewport.selectCreatorIds(Array.from(ids));renderAll();}));
    list.querySelectorAll("[data-object-focus]").forEach(button=>button.addEventListener("click",()=>{viewport.selectCreatorIds([button.dataset.objectFocus]);renderAll();}));
    list.querySelectorAll("[data-object-visible]").forEach(button=>button.addEventListener("click",()=>{const id=button.dataset.objectVisible;mutateCreatorScene(scene=>{const item=scene.find(row=>row.id===id);if(item)item.visible=item.visible===false;},{selection:[id]});}));
    list.querySelectorAll("[data-object-lock]").forEach(button=>button.addEventListener("click",()=>{const id=button.dataset.objectLock;mutateCreatorScene(scene=>{const item=scene.find(row=>row.id===id);if(item)item.locked=!item.locked;},{selection:[id]});}));
  }

  function appendSentraMessage(role, text) {
    const box = byId("sentraConversation");
    if (!box) return;
    const item = document.createElement("div");
    item.className = `sentraMessage ${role}`;
    item.textContent = String(text || "");
    box.appendChild(item);
    while (box.children.length > 30) box.removeChild(box.firstElementChild);
    box.scrollTop = box.scrollHeight;
  }

  function sentraSessionContext() {
    const selected = selectedCreatorObjects().map(item => ({
      id:item.id, name:item.name, primitive:item.primitive,
      position:(item.position||[]).map(Number), rotation:(item.rotation||[]).map(Number), dimensions:(item.dimensions||[]).map(Number),
      feature:item.feature?.type || null, created_from:item.created_from || null
    }));
    const scene = workingCreatorScene.map(item => ({
      id:item.id, name:item.name, primitive:item.primitive, dimensions:(item.dimensions||[]).map(Number), visible:item.visible !== false, feature:item.feature?.type || null
    }));
    return {
      continuum_runtime:"2.0.0",
      workspace_mode:viewport?.getSceneMode?.() || "parametric",
      selected_semantic_id:selectedSemanticId || null,
      selected_creator_objects:selected,
      scene_summary:{ object_count:workingCreatorScene.length, objects:scene },
      image_interpretation:imageForge?.isShowingMesh?.() ? {
        active:true,
        reconstruction_mode:imageForge.reconstructionMode || "visual_hull",
        stats:clone(imageForge.currentStats || {}), settings:{
          name:imageForge.settings?.name || "Image-Derived Concept", width_mm:Number(imageForge.settings?.widthMm || 0), height_mm:Number(imageForge.settings?.heightMm || 0), depth_mm:Number(imageForge.settings?.depthMm || 0), mode:imageForge.settings?.mode || "form", assumption:imageForge.settings?.assumption || "unknown"
        },
        interpreted_components:imageForge.intelligentAssembly ? imageForge.intelligentAssembly.components.map(item=>({id:item.id,label:item.label,category:item.category,confidence:Number(item.confidence||0),truth_state:item.truth_state,depth_mm:Number(item.depth_mm||0),contour_source:String(item.contour_source||"unknown"),contour_quality:Number(item.contour_quality||0),observed:clone(item.observed||[]),inferred:clone(item.inferred||[])})) : [],
        reference_views:Object.entries(imageForge.sources||{}).filter(([,source])=>Boolean(source)).map(([view,source])=>({view,name:source.name,mime:source.mime,original_pixels:[source.originalWidth,source.originalHeight]}))
      } : { active:false },
      truth_boundary:"Structured Continuum state only. Raw source images and files are not included."
    };
  }

  function renderSentraPanel() {
    const reachable = Boolean(sentraPresence?.endpoint_reachable);
    const live = coreStatus?.mode === "live_readonly" && coreStatus?.configured;
    const connected = Boolean(coreStatus?.connected);
    const status = byId("sentraPanelStatus");
    const card = byId("sentraPresenceCard");
    const target = sentraPresence?.remote_target || coreStatus?.remote_target || "Sentra Online";
    const transport = sentraPresence?.transport || coreStatus?.transport || "secure link";
    if (status) status.textContent = connected ? `Sentra Online connected · ${target}` : reachable ? (live ? `Sentra Online found · counsel ready` : `Sentra Online found · counsel bridge locked`) : `Searching Sentra Online · ${target}`;
    if (card) card.innerHTML = connected
      ? `<strong><b>SENTRA CONNECTED.</b></strong> Identity-confirmed read-only counsel is active. Continuum sends bounded structured project context; Sentra cannot directly change geometry, memory, identity, hardware, or external systems.`
      : reachable
        ? `<strong><b>SENTRA ONLINE FOUND.</b></strong> Secure transport: ${esc(transport)}. ${live ? "Authenticated counsel is configured and will identity-verify on the first request." : "Continuum reached the online Sentra side, but authenticated counsel remains sealed until the shared bridge configuration is present."}`
        : `<strong>ONLINE DISCOVERY ACTIVE.</strong> Continuum is looking for ${esc(target)} through ${esc(transport)}. The local loopback endpoint is only the protected end of that secure link; Continuum is not looking for a second local Sentra installation.`;
  }

  async function refreshSentraPresence(options = {}) {
    try {
      const presence = await request("/api/sentra/continuum/core/presence");
      sentraPresence = presence;
      if (presence.bridge) coreStatus = presence.bridge;
      renderCoreState();
      renderSentraPanel();
      return presence;
    } catch (error) {
      sentraPresence = { endpoint_reachable:false, state:"error", error_code:error.code || "CONTINUUM_SENTRA_DISCOVERY_FAILED" };
      renderCoreState();
      renderSentraPanel();
      if (!options.quiet) notify(`Sentra discovery: ${error.message}`, true);
      return sentraPresence;
    }
  }

  function openSentraPanel() {
    const panel = byId("sentraPanel");
    panel?.classList.add("open");
    panel?.setAttribute("aria-hidden", "false");
    refreshSentraPresence({quiet:true});
    setTimeout(() => byId("sentraAskInput")?.focus(), 80);
  }

  function closeSentraPanel() {
    const panel = byId("sentraPanel");
    panel?.classList.remove("open");
    panel?.setAttribute("aria-hidden", "true");
  }

  async function askSentra(messageOverride = "") {
    const input = byId("sentraAskInput");
    const message = String(messageOverride || input?.value || "").trim();
    if (!message) return notify("Ask Sentra a question about the current Continuum design.", true);
    openSentraPanel();
    if (input && !messageOverride) input.value = "";
    appendSentraMessage("user", message);
    await refreshSentraPresence({quiet:true});
    const live = coreStatus?.mode === "live_readonly" && coreStatus?.configured;
    if (!sentraPresence?.endpoint_reachable) {
      appendSentraMessage("system", "Sentra is not reachable at the protected local endpoint yet. Continuum will keep searching automatically.");
      return;
    }
    if (!live) {
      appendSentraMessage("system", "Sentra was detected, but authenticated read-only counsel is still sealed. Continuum will not bypass the bridge or imitate Sentra.");
      return;
    }
    appendSentraMessage("system", "Sending bounded Continuum project context to Sentra…");
    try {
      const result = await request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/core/counsel`, {
        method:"POST",
        body:JSON.stringify({
          mode:"design_counsel",
          message,
          entity_id:selectedSemanticId || "",
          session_context:sentraSessionContext()
        })
      });
      coreStatus = result.bridge || coreStatus;
      const answer = String(result?.counsel?.answer || "Sentra returned no readable counsel.");
      appendSentraMessage("sentra", answer);
      renderCoreState();
      renderSentraPanel();
    } catch (error) {
      appendSentraMessage("system", `Sentra counsel was rejected safely: ${error.message}`);
      await refreshSentraPresence({quiet:true});
    }
  }

  function renderCoreState() {
    const reachable = Boolean(sentraPresence?.endpoint_reachable);
    const live = coreStatus?.mode === "live_readonly" && coreStatus?.configured;
    const connected = Boolean(coreStatus?.connected);
    const badge = byId("coreBadge");
    if (!badge) return;
    badge.textContent = connected ? "SENTRA · ONLINE" : reachable ? (live ? "SENTRA · ONLINE READY" : "SENTRA · ONLINE FOUND") : "SENTRA · ONLINE SEARCH";
    badge.style.color = connected || (reachable && live) ? "var(--signal)" : reachable ? "var(--warn)" : "var(--muted)";
    badge.style.borderColor = connected || (reachable && live) ? "rgba(117,231,202,.55)" : reachable ? "rgba(242,198,109,.45)" : "var(--line2)";
    badge.title = connected ? "Online Sentra identity-confirmed read-only counsel is connected." : reachable ? (live ? "Online Sentra endpoint found through the secure link. Click to ask Sentra." : "Online Sentra endpoint found through the secure link, but authenticated counsel is sealed. Click for details.") : "Continuum is actively searching for online Sentra through the secure link.";
  }

  function renderBranchSelect() {
    const select = byId("branchSelect");
    const branches = entries(state?.branches);
    select.innerHTML = branches.map(branch => `<option value="${esc(branch.id)}" ${branch.id === state.selected_branch_id ? "selected" : ""}>${esc(branch.name)}${branch.approved ? " · APPROVED" : ""}</option>`).join("");
    select.disabled = viewport?.getSceneMode?.() === "image-interpretation";
    if (byId("projectName")) byId("projectName").textContent = state?.project?.name || "Untitled Creation";
  }

  function renderSelection() {
    const entity = semanticEntity(selectedSemanticId);
    const imageDraft = selectedPart?.imageInterpretation || viewport?.getSceneMode?.() === "image-interpretation";
    const label = entity?.name || selectedPart?.label || (imageDraft ? "2D Reference Interpretation" : "Design");
    const why = selectedPart?.imageComponent
      ? "This is one separately selectable component reconstructed from registered Front, Back, Side, and Top evidence. Its hidden surfaces remain calculated and can be revised through Image Forge before committing the assembly."
      : imageDraft
      ? "The visible outline came from the reference image. Depth and hidden surfaces are declared assumptions that you can revise in the 2D→3D workspace."
      : entity?.why || "Click a part in the 3D view to see and change its size.";
    byId("calloutName").textContent = label;
    byId("calloutWhy").textContent = why;
    byId("inspectorTitle").textContent = label;
    byId("inspectorWhy").textContent = why;
  }

  function renderCreatorInspector(list, object) {
    const ids=selectedCreatorIds();
    byId("truthSource").textContent="CREATOR-ADDED GEOMETRY";
    byId("inspectorTitle").textContent=object.name;
    byId("inspectorWhy").textContent=ids.length>1?`${ids.length} parts are selected. The boxes below change the first one. The buttons change all of them.`:partKind(object);
    const fieldGroup=(title,key,labels,values,step)=>`<section class="creatorInspectorSection"><h3>${title}</h3><div class="creatorFieldGrid">${labels.map((label,index)=>`<div class="creatorField"><label>${label}</label><input data-creator-vector="${key}" data-axis="${index}" type="number" step="${step}" value="${Number(values[index]||0)}"></div>`).join("")}</div></section>`;
    list.innerHTML=`<section class="creatorInspectorSection"><h3>Name</h3><div class="creatorNameField"><input id="creatorObjectName" type="text" value="${esc(object.name)}"><button class="button" id="creatorRename" type="button">RENAME</button></div><div class="creatorFlags" style="margin-top:8px"><button id="creatorVisible" class="${object.visible!==false?"active":""}" type="button">${object.visible!==false?"VISIBLE":"HIDDEN"}</button><button id="creatorLocked" class="${object.locked?"active":""}" type="button">${object.locked?"LOCKED":"UNLOCKED"}</button>${object.group_id?`<button class="active" type="button" disabled>GROUPED</button>`:""}</div></section>`+
      fieldGroup("Position (mm)","position",["Left / right","Height","Front / back"],object.position,0.5)+fieldGroup("Rotation (degrees)","rotation",["Tilt","Turn","Roll"],object.rotation,1)+fieldGroup("Size (mm)","dimensions",["Width","Height","Depth"],object.dimensions,0.5)+
      (object.feature?.type==="face_sketch"?`<section class="creatorInspectorSection featureEditSection"><h3>Made from a sketch</h3><div class="featureFacts"><span>${esc(String(object.feature.operation||"new_body").replace(/_/g," ").toUpperCase())}</span><span>${esc(String(object.feature.profile||"profile").toUpperCase())}</span><span>${object.feature.extent==="through"?"THROUGH ALL":esc(Number(object.feature.depth_mm||0))+" MM"}</span>${object.feature.draft_deg?`<span>${esc(object.feature.draft_deg)}° DRAFT</span>`:""}<span>${esc(String(object.feature.constraint_status||"unknown").replace(/_/g," ").toUpperCase())}</span></div><button class="button primary" id="creatorEditFaceFeature" type="button">Edit the sketch</button></section>`:"")+
      (object.feature?.type==="entity_sketch"?`<section class="creatorInspectorSection featureEditSection"><h3>Made from a sketch</h3><div class="featureFacts"><span>${esc(String(object.feature.operation||"new_body").replace(/_/g," ").toUpperCase())}</span><span>${esc(Number(object.feature.entity_count||0))} ENTITIES</span><span>${esc(Number(object.feature.closed_profiles||0))} CLOSED</span><span>${object.feature.extent==="through"?"THROUGH ALL":esc(Number(object.feature.depth_mm||0))+" MM"}</span>${object.feature.draft_deg?`<span>${esc(object.feature.draft_deg)}° DRAFT</span>`:""}<span>${esc(String(object.feature.constraint_status||"unknown").replace(/_/g," ").toUpperCase())}</span></div><button class="button primary" id="creatorEditEntitySketchFeature" type="button">Edit the sketch</button></section>`:"")+
      `<section class="creatorInspectorSection"><h3>Quick actions</h3><div class="creatorActionGrid"><button id="creatorDuplicate" type="button">DUPLICATE</button><button id="creatorFloor" type="button">Drop to ground</button><button id="creatorCenter" type="button">Center on the grid</button><button id="creatorResetRotation" type="button">Straighten</button><button id="creatorMirrorX" type="button">Flip left to right</button><button id="creatorMirrorY" type="button">Flip upside down</button><button id="creatorMirrorZ" type="button">Flip front to back</button><button id="creatorGroup" type="button">Group</button><button class="danger" id="creatorDelete" type="button">DELETE</button></div></section>`;
    list.querySelectorAll("[data-creator-vector]").forEach(input=>input.addEventListener("change",()=>{const key=input.dataset.creatorVector,index=Number(input.dataset.axis),value=Number(input.value);if(!Number.isFinite(value))return;patchSelectedCreator(item=>{if(item.id!==object.id)return null;const vector=item[key].slice();vector[index]=key==="dimensions"?Math.max(.1,value):value;return {[key]:vector};},{ids:[object.id]});}));
    byId("creatorRename")?.addEventListener("click",()=>patchSelectedCreator(item=>item.id===object.id?{name:byId("creatorObjectName").value.trim()||item.name}:null,{ids:[object.id]}));
    byId("creatorVisible")?.addEventListener("click",()=>patchSelectedCreator(item=>item.id===object.id?{visible:item.visible===false}:null,{ids:[object.id]}));
    byId("creatorLocked")?.addEventListener("click",()=>mutateCreatorScene(scene=>{const item=scene.find(row=>row.id===object.id);if(item)item.locked=!item.locked;},{selection:[object.id]}));
    byId("creatorDuplicate")?.addEventListener("click",duplicateSelected);byId("creatorDelete")?.addEventListener("click",deleteSelected);
    byId("creatorFloor")?.addEventListener("click",()=>patchSelectedCreator(dropToGround,{message:"Now sitting on the ground."}));
    byId("creatorCenter")?.addEventListener("click",()=>patchSelectedCreator(item=>{const position=item.position.slice();position[0]=0;position[2]=0;return {position};},{ids:[object.id],message:"Centered on the grid."}));
    byId("creatorResetRotation")?.addEventListener("click",()=>patchSelectedCreator(()=>({rotation:[0,0,0]}),{ids:[object.id],message:"Straightened."}));
    byId("creatorMirrorX")?.addEventListener("click",()=>mirrorSelected("x"));byId("creatorMirrorY")?.addEventListener("click",()=>mirrorSelected("y"));byId("creatorMirrorZ")?.addEventListener("click",()=>mirrorSelected("z"));byId("creatorGroup")?.addEventListener("click",groupSelected);
    byId("creatorEditFaceFeature")?.addEventListener("click",editSelectedFaceFeature);
    byId("creatorEditEntitySketchFeature")?.addEventListener("click",editSelectedEntitySketchFeature);
    byId("selectionState").innerHTML=`<strong class="selectionCount">${ids.length} selected.</strong> ${object.locked?"This part is locked. Unlock it to change it.":toolMode==="move"?"Drag it to slide it along the ground, or drag a handle to move one way only.":toolMode==="rotate"?"Drag a handle to turn it, or type degrees below.":toolMode==="scale"?"Drag a handle to resize it, or type a size below.":"Right-click it for everything you can do."}`;
  }

  function renderInspector() {
    const list = byId("parameterList");
    const creatorObject = selectedCreatorObject();
    if (creatorObject) {
      renderCreatorInspector(list, creatorObject);
      return;
    }
    const imageDraft = selectedPart?.imageInterpretation || viewport?.getSceneMode?.() === "image-interpretation";
    if (imageDraft) {
      const meta=selectedPart?.metadata||{},reprojection=meta.reprojection_validation||meta.surface_stats?.reprojection_validation||null,percent=value=>Number.isFinite(Number(value))?`${(Number(value)*100).toFixed(1)}%`:"NOT OBSERVED",viewFact=view=>{const result=reprojection?.views?.[view];return `<div class="componentFact"><span>${view.toUpperCase()} REPROJECTION</span><strong class="reprojection-${esc(String(result?.status||"not-observed"))}">${esc(String(result?.status||"not-observed").replace(/-/g," ").toUpperCase())}</strong><small>${esc(percent(result?.mean_relative_error))} MEAN ERROR · ${esc(String(result?.sample_count||0))} SAMPLES</small></div>`;};
      const component=selectedPart?.imageComponent?`<section class="creatorInspectorSection componentInspector"><h3>SELECTED RECONSTRUCTION COMPONENT</h3><div class="componentFactGrid"><div class="componentFact"><span>COMPONENT</span><strong>${esc(selectedPart.label||"Component")}</strong><small>${esc(String(meta.category||"component").replace(/_/g," ").toUpperCase())}</small></div><div class="componentFact"><span>GEOMETRY</span><strong>${esc(String(meta.geometry_method||"calculated surface").replace(/_/g," ").toUpperCase())}</strong><small>${meta.manipulable_component===true?"SEPARATELY MANIPULABLE":"INSPECTION ONLY"}</small></div><div class="componentFact"><span>EVIDENCE</span><strong>${esc(String(meta.evidence_mode||meta.source_view||"registered views").replace(/_/g," ").toUpperCase())}</strong><small>${esc(String(meta.contour_source||"source contour").replace(/_/g," ").toUpperCase())}</small></div><div class="componentFact"><span>TRUTH STATE</span><strong>${esc(String(meta.truth_state||"calculated hidden surface").replace(/_/g," ").toUpperCase())}</strong><small>HIDDEN SURFACES REMAIN CALCULATED</small></div></div>${reprojection?`<h3 class="componentSubheading">FOUR-VIEW REPROJECTION CHECK</h3><div class="componentFactGrid reprojectionGrid">${["front","back","side","top"].map(viewFact).join("")}</div><div class="reprojectionSummary ${esc(String(reprojection.status||"review"))}"><strong>${esc(String(reprojection.status||"review").replace(/-/g," ").toUpperCase())}</strong><span>${esc(percent(reprojection.mean_relative_error))} combined mean error${reprojection.missing_views?.length?` · ${esc(reprojection.missing_views.join(" + ").toUpperCase())} COMPONENT-LOCAL EVIDENCE NOT OBSERVED`:" · ALL FOUR LOCAL PROJECTIONS AVAILABLE"}</span></div>`:""}<button class="button primary componentReviewButton" id="reviewSelectedForgeComponent" type="button">REVIEW THIS COMPONENT IN IMAGE FORGE</button><div class="lockedCard"><strong>Component identity preserved.</strong><br>This is not one merged object. Reprojection is an editable-draft diagnostic, not proof of hidden geometry or manufacturing accuracy.</div></section>`:"";
      list.innerHTML = component+(imageForge?.inspectorHtml?.() || `<div class="lockedCard"><strong>Image-derived 3D draft.</strong><br>The visible outline came from a local reference image. Hidden geometry and depth remain inferred.</div>`);
      list.insertAdjacentHTML("beforeend", `<button class="button primary" id="openImageForgeFromInspector" type="button" style="margin:0 14px 12px;width:calc(100% - 28px)">Open 2D→3D Controls</button>`);
      byId("selectionState").innerHTML = `<strong>Original design is still safe.</strong> This image-derived draft exists only in the local Image Forge session and has not replaced the approved parametric project.`;
      byId("truthSource").textContent = "INFERRED FROM 2D";
      const open = byId("openImageForgeFromInspector");
      if (open) open.addEventListener("click", () => imageForge?.open());
      byId("reviewSelectedForgeComponent")?.addEventListener("click",()=>imageForge?.reviewComponent?.(meta.component_id));
      return;
    }
    byId("truthSource").textContent = "MODELED REVISION";
    const editors = window.ContinuumViewport3D.PART_EDITORS[selectedSemanticId] || [];
    if (!editors.length) {
      list.innerHTML = workingParameters.workspace_profile === "universal_creator"
        ? `<div class="emptyInspector"><span>＋</span><strong>${workingCreatorScene.length?"Add something else":"Start here"}</strong><p>${workingCreatorScene.length?"Click a part in the view to change it, or add another shape.":"Add a shape, start a sketch, or bring in a model from the File menu."}</p><button class="button primary" id="emptyAddShape" type="button">Add a shape</button></div>`
        : `<div class="lockedCard"><strong>Protected spatial evidence.</strong><br>This object is visible for inspection but cannot be moved casually. Its dimensions must come from measured evidence or an explicit change to protected intent.</div>`;
      byId("emptyAddShape")?.addEventListener("click",()=>toggleFloatingPanel("addShapePanel"));
      byId("selectionState").innerHTML="<strong>Nothing selected.</strong>";
      return;
    }
    list.innerHTML = editors.map(config => {
      const value = Number(workingParameters[config.parameter] ?? 0);
      const changed = dirty.has(config.parameter);
      const boundedMax=config.max!=null&&Number.isFinite(Number(config.max));
      const minAttribute=config.min!=null&&Number.isFinite(Number(config.min))?` min="${config.min}"`:"";
      const maxAttribute=boundedMax?` max="${config.max}"`:"";
      return `<div class="parameterCard" data-card="${esc(config.parameter)}">
        <div class="parameterTop"><label for="number-${esc(config.parameter)}">${esc(config.label)}</label><div class="parameterValue"><input id="number-${esc(config.parameter)}" data-number-param="${esc(config.parameter)}" type="number"${minAttribute}${maxAttribute} step="${config.step}" value="${value}"><span>${esc(config.units || "")}</span></div></div>
        ${boundedMax?`<input data-range-param="${esc(config.parameter)}" type="range" min="${config.min}" max="${config.max}" step="${config.step}" value="${value}">`:""}
        <div class="parameterHint"><span>${config.min} ${esc(config.units || "")}</span>${changed ? `<span class="dirtyFlag">WORKING PREVIEW</span>` : `<span>${boundedMax?"Drag the 3D handle or slider":"Enter any size or drag the 3D handle"}</span>`}<span>${boundedMax?`${config.max} ${esc(config.units || "")}`:"NO MAXIMUM"}</span></div>
      </div>`;
    }).join("") + `<div class="lockedCard"><strong>Your original stays safe.</strong><br>These controls change only the working preview. Press Save when it looks right.</div>`;
    list.querySelectorAll("[data-range-param]").forEach(input => {
      input.addEventListener("input", () => setWorkingParameter(input.dataset.rangeParam, input.value, { source:"slider" }));
    });
    list.querySelectorAll("[data-number-param]").forEach(input => {
      input.addEventListener("change", () => setWorkingParameter(input.dataset.numberParam, input.value, { source:"number" }));
    });
    const count = dirty.size + (sceneDirty ? 1 : 0);
    byId("selectionState").innerHTML = count
      ? `<strong>Not saved yet.</strong> Press Save, or Ctrl+S.`
      : `<strong>Nothing selected.</strong> Click a part to change it.`;
  }

  function renderActionDock() {
    const proposal = currentProposal();
    const count = dirty.size + (sceneDirty ? 1 : 0);
    document.body.classList.toggle("continuumPackaging", packageFlow);
    const imageDraft = viewport?.getSceneMode?.() === "image-interpretation";
    const next = byId("guidedNext");
    if (imageDraft) {
      byId("dirtyChip").textContent = "INFERRED 3D DRAFT";
      byId("dirtyChip").style.color = "var(--warn)";
      byId("changeTitle").textContent = "Your image is now a manipulable 3D draft.";
      byId("changeDetail").textContent = "Rotate it in the main view. Reopen Image Forge to change the outline, real size, assumed depth, or reconstruction method.";
      ["stageWorking","resetWorking","analyzeWorking","validateProposal","approveExport","executeExport"].forEach(id => { byId(id).disabled = true; });
      next.disabled = false;
      next.textContent = "Edit 2D→3D Draft";
      next.dataset.action = "image";
      setFlowStage(1);
      return;
    }

    byId("dirtyChip").textContent = count ? "Not saved yet" : "Saved";
    byId("dirtyChip").style.color = count ? "var(--warn)" : "var(--soft)";
    byId("resetWorking").disabled = count === 0;
    byId("analyzeWorking").disabled = count === 0 && !proposal?.ripple;
    byId("stageWorking").disabled = count === 0;
    byId("validateProposal").disabled = !proposal || !proposal.preview_revision_id || Boolean(proposal.validation_id);
    byId("approveExport").disabled = !proposal?.validation_id || proposal.status === "approved";
    byId("executeExport").disabled = !currentApproval?.token;

    if (count) {
      byId("changeTitle").textContent = "You have changes that are not saved yet.";
      byId("changeDetail").textContent = "Continuum keeps a recovery copy as you work. Save to add this version to the project.";
      next.textContent = "Save";
      next.dataset.action = "stage";
      next.disabled = false;
      setFlowStage(1);
      return;
    }

    // Checking and packaging a design is something you ask for (File › Check and
    // package design…), not a set of extra steps after every save.
    if (!packageFlow) {
      byId("changeTitle").textContent = workingCreatorScene.length ? "Everything is saved." : "Ready when you are.";
      byId("changeDetail").textContent = workingCreatorScene.length ? "Keep shaping, or use the File menu to export for printing." : "Add a shape or start a sketch to begin.";
      next.textContent = workingCreatorScene.length ? "Saved" : "Add a shape";
      next.dataset.action = workingCreatorScene.length ? "none" : "add";
      next.disabled = workingCreatorScene.length > 0;
      setFlowStage(1);
      return;
    }

    const completedExecution = completedExecutionForProposal(proposal);
    if (completedExecution) {
      byId("changeTitle").textContent = "The protected project package was saved locally.";
      byId("changeDetail").textContent = "You can keep shaping the model or start from an image. No hardware was contacted.";
      next.textContent = "Done";
      next.dataset.action = "package-done";
      next.disabled = false;
      setFlowStage(3);
      return;
    }

    if (currentApproval?.token) {
      byId("changeTitle").textContent = "The exact checked design is approved for a local save.";
      byId("changeDetail").textContent = "This approval cannot start a printer or machine. It can only save the protected Continuum project package.";
      next.textContent = "Save Project Package";
      next.dataset.action = "execute";
      next.disabled = false;
      setFlowStage(3);
      return;
    }

    if (proposal?.validation_id && proposal.status !== "approved" && proposal.status !== "executed") {
      byId("changeTitle").textContent = "Continuum finished the digital checks.";
      byId("changeDetail").textContent = "Review the proof details when needed, then approve only this exact design for a local save.";
      next.textContent = "Approve Local Save";
      next.dataset.action = "approve";
      next.disabled = false;
      setFlowStage(3);
      return;
    }

    if (proposal?.preview_revision_id && !proposal.validation_id) {
      byId("changeTitle").textContent = "The change is saved as a reversible design version.";
      byId("changeDetail").textContent = "Now check the exact version against the current design requirements.";
      next.textContent = "Check this design";
      next.dataset.action = "validate";
      next.disabled = false;
      setFlowStage(2);
      return;
    }

    byId("changeTitle").textContent = "Choose a part and shape it.";
    byId("changeDetail").textContent = "Click the model, drag a colored handle, use the controls on the right, or describe a change above.";
    next.textContent = "Show me how";
    next.dataset.action = "focus";
    next.disabled = false;
    setFlowStage(1);
  }

  function runGuidedNext() {
    const action = byId("guidedNext")?.dataset.action || "focus";
    if (action === "none") return;
    if (action === "add") return byId("toolAdd")?.click();
    if (action === "package-done") { packageFlow = false; return renderAll(); }
    if (action === "image") return imageForge?.open();
    if (action === "stage") return stageWorkingChanges();
    if (action === "validate") return validateCurrentProposal();
    if (action === "approve") return approveCurrentExport();
    if (action === "execute") return executeCurrentExport();
    if (selectedSemanticId) viewport?.select?.(selectedSemanticId);
    byId("designCommand")?.focus();
    notify("Click a part of the 3D model, drag one of its colored handles, or type a change in the box above.");
  }

  function renderAdvanced() {
    if (!state) return;
    const body = byId("drawerBody");
    if (advancedTab === "intent") {
      const statements = entries(state.creation_contract?.statements);
      body.innerHTML = statements.map(statement => `<div class="detailCard"><h3>${esc(statement.type)}${statement.protected ? " · PROTECTED" : ""}</h3><p>${esc(statement.text)}</p>${statement.protected ? '<span class="detailBadge warn">OWNER CHANGE REQUIRED</span>' : ""}</div>`).join("") || `<div class="detailCard"><p>No intent statements are loaded.</p></div>`;
    } else if (advancedTab === "ripple") {
      const labels = {directly_changed:"DIRECTLY CHANGED",automatically_adapted:"AUTOMATICALLY ADAPTED",newly_invalid:"NEWLY INVALID",at_risk:"AT RISK",unaffected:"UNAFFECTED",unknown:"UNKNOWN"};
      if (!rippleData) body.innerHTML = `<div class="detailCard"><h3>NO ACTIVE RIPPLE</h3><p>Manipulate a dimension and choose Show Ripple to see consequences before staging the change.</p></div>`;
      else body.innerHTML = Object.entries(rippleData.by_category || {}).map(([key,items]) => `<div class="detailCard"><h3>${labels[key] || esc(key)}</h3>${items?.length ? items.map(item => `<p>${esc(item.description || item.label || item.id)}</p>`).join("") : '<p>No current effect.</p>'}</div>`).join("");
    } else if (advancedTab === "proof") {
      const validations = entries(state.validations).slice().reverse();
      body.innerHTML = validations.length ? validations.map(validation => `<div class="detailCard"><h3>${esc(validation.name || "Validation")} · ${esc(validation.status)}</h3><p>Revision ${esc(validation.revision_id || "")}</p>${(validation.results || []).map(result => `<span class="detailBadge ${result.status === "pass" ? "pass" : result.status === "fail" ? "fail" : "warn"}">${esc(result.name)}: ${esc(result.status)}</span>`).join("")}</div>`).join("") : `<div class="detailCard"><h3>NOT VALIDATED YET</h3><p>Stage the reversible 3D change, then run Validate. Digital validation never pretends to be physical proof.</p></div>`;
    } else if (advancedTab === "history") {
      const revisions = entries(state.revisions).slice().reverse();
      body.innerHTML = `<div class="detailCard"><h3>IMMUTABLE HISTORY</h3><p>${esc(state.audit?.event_count || 0)} recorded events · chain ${esc(String(state.audit?.head_hash || "").slice(0,16))}</p></div>` + revisions.map(revision => `<div class="detailCard"><h3>${esc(revision.label || revision.id)}</h3><p>${esc(revision.status)} · branch ${esc(revision.branch_id)}</p></div>`).join("");
    } else {
      const live = coreStatus?.mode === "live_readonly" && coreStatus?.configured;
      body.innerHTML = `<div class="detailCard"><h3>SENTRA CORE</h3><p>${live ? "Counsel-only read connection is configured. Learning, identity mutation, project mutation, and execution remain locked." : "Bridge is sealed. Continuum is not contacting, copying, teaching, or changing Sentra."}</p><span class="detailBadge ${live ? "pass" : "warn"}">${live ? "READ-ONLY" : "SEALED"}</span></div><div class="detailCard"><h3>HARDWARE</h3><p>No printer, CNC, PCB, firmware, purchase, upload, or machine-control operation is present in this build.</p><span class="detailBadge warn">NO HARDWARE AUTHORITY</span></div><div class="detailCard"><h3>3D MANIPULATION</h3><p>Viewport changes are local previews until they are staged. Staging creates a new reversible branch and revision instead of overwriting the approved design.</p><span class="detailBadge pass">ORIGINAL PRESERVED</span></div>`;
    }
  }

  function aggregateRipples(list) {
    const categories = ["directly_changed","automatically_adapted","newly_invalid","at_risk","unaffected","unknown"];
    const aggregate = { ok:true, by_category:{} };
    categories.forEach(category => { aggregate.by_category[category] = []; });
    for (const ripple of list) {
      for (const category of categories) {
        for (const item of ripple?.by_category?.[category] || []) {
          const key = `${item.id || ""}|${item.description || ""}`;
          if (!aggregate.by_category[category].some(existing => `${existing.id || ""}|${existing.description || ""}` === key)) aggregate.by_category[category].push(item);
        }
      }
    }
    return aggregate;
  }

  async function analyzeWorkingChanges() {
    try {
      const results = [];
      for (const [parameter,value] of dirty.entries()) {
        results.push(await request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/ripple?parameter=${encodeURIComponent(parameter)}&current_value=${encodeURIComponent(baseParameters[parameter])}&value=${encodeURIComponent(value)}`));
      }
      if (sceneDirty) {
        results.push({by_category:{
          directly_changed:[{id:"creator.scene",description:`Creator geometry changes directly: ${baseCreatorScene.length} saved object(s) to ${workingCreatorScene.length} working object(s).`}],
          automatically_adapted:[],newly_invalid:[],
          at_risk:[{id:"creator.geometry.validation",description:"Added or transformed freeform geometry requires interference, fit, strength, and manufacturability checks before physical use."}],
          unaffected:[{id:"sentra.core",description:"Sentra Core identity, memory, Teach, and operators are unaffected by local creator-object edits."}],
          unknown:[{id:"creator.physical.result",description:"Physical fit, tolerance, load behavior, and print outcome remain unknown until measured or tested."}]
        }});
      }
      rippleData = results.length ? aggregateRipples(results) : (currentProposal()?.ripple || null);
      advancedTab = "ripple";
      openAdvanced();
      renderAdvanced();
      notify("Ripple analysis shows what the 3D manipulation could change, invalidate, or put at risk.");
    } catch (error) { notify(error.message,true); }
  }

  function changeSummaryForServer() {
    const parts = Array.from(dirty.entries()).map(([parameter,value]) => {
      const config = PARAMETER_CONFIGS[parameter] || { label:parameter, units:"" };
      return `${config.label} ${baseParameters[parameter]} to ${value}${config.units ? " " + config.units : ""}`;
    });
    if (sceneDirty) parts.push(`creator scene updated with ${workingCreatorScene.length} object${workingCreatorScene.length===1?"":"s"}`);
    return parts.join("; ");
  }

  async function stageWorkingChanges() {
    try {
      if (!dirty.size && !sceneDirty) return true;
      const changes = Array.from(dirty.entries()).map(([parameter,value]) => ({ parameter, value }));
      if (sceneDirty) changes.push({ parameter:"creator_scene_json", value:stableCreatorScene(workingCreatorScene) });
      const proposalResponse = await request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/proposals`, {
        method:"POST",
        body:JSON.stringify({
          branch_id:state.selected_branch_id,
          changes,
          summary:`3D creator manipulation: ${changeSummaryForServer()}`,
          interpreted_intent:"Creator directly manipulated the visible three-dimensional model and requested a reversible project preview."
        })
      });
      currentProposalId = proposalResponse.proposal.id;
      const preview = await request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/proposals/${encodeURIComponent(currentProposalId)}/preview`, { method:"POST", body:"{}" });
      rippleData = preview.ripple;
      currentApproval = null;
      await loadProject({ preserveWorking:false });
      notify("Saved.");
      return true;
    } catch (error) { notify(error.message,true); return false; }
  }

  async function validateCurrentProposal() {
    try {
      const proposal = currentProposal();
      if (!proposal) throw new Error("Stage a reversible 3D change first.");
      const out = await request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/proposals/${encodeURIComponent(proposal.id)}/validate`, { method:"POST", body:"{}" });
      await loadProject({ preserveWorking:false });
      advancedTab = "proof";
      renderAdvanced();
      notify(`Design check completed: ${out.validation.status}. Digital checks do not replace physical evidence.`);
    } catch (error) { notify(error.message,true); }
  }

  async function approveCurrentExport() {
    try {
      const proposal = currentProposal();
      if (!proposal?.validation_id) throw new Error("Validate the exact staged revision first.");
      const artifact = state.artifacts?.[proposal.preview_artifact_hash];
      if (!artifact) throw new Error("The staged artifact could not be found.");
      const out = await request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/approve`, {
        method:"POST",
        body:JSON.stringify({
          proposal_id:proposal.id,
          artifact_hash:artifact.hash,
          revision_id:proposal.preview_revision_id,
          branch_id:proposal.branch_id,
          operation:"continuum.export.package",
          target:"local.continuum-package",
          capability_profile_id:"local-authoring-package-v1",
          cost_ceiling:0
        })
      });
      currentApproval = out;
      await loadProject({ preserveWorking:false });
      notify(`Local save approved for exact design ${artifact.hash.slice(0,12)} only.`);
    } catch (error) { notify(error.message,true); }
  }

  async function executeCurrentExport() {
    try {
      const proposal = currentProposal();
      if (!proposal || !currentApproval?.token) throw new Error("Approve the exact local export first.");
      await request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/execute`, {
        method:"POST",
        body:JSON.stringify({
          proposal_id:proposal.id,
          token:currentApproval.token,
          artifact_hash:proposal.preview_artifact_hash,
          revision_id:proposal.preview_revision_id,
          branch_id:proposal.branch_id,
          operation:"continuum.export.package",
          target:"local.continuum-package",
          capability_profile_id:"local-authoring-package-v1",
          cost:0
        })
      });
      currentApproval = null;
      await loadProject({ preserveWorking:false });
      notify("Continuum project package saved locally. No printer or machine was contacted.");
    } catch (error) { notify(error.message,true); }
  }

  function parseNumber(text) {
    const match = text.match(/(-?\d+(?:\.\d+)?)/);
    return match ? Number(match[1]) : null;
  }

  function resolveUniversalImageRoles(files, results) {
    const used = new Set();
    const preferred = ["front", "side", "top"];
    return results.map((result, index) => {
      if (result.kind !== "image") return { ...result, view_role: result.view_role || "reference" };
      if (result.view_role === "rear_reference") return { ...result, view_role:"rear_reference", file_index:index };
      let role = ["front", "side", "top"].includes(result.view_role) ? result.view_role : "";
      if (role && used.has(role)) role = "";
      if (!role) role = preferred.find(item => !used.has(item)) || "image_reference";
      if (["front", "side", "top"].includes(role)) used.add(role);
      return { ...result, view_role: role, file_index:index };
    });
  }

  async function attachUniversalSources(event) {
    const files = Array.isArray(event?.detail?.files) ? event.detail.files : [];
    const inspected = Array.isArray(event?.detail?.results) ? event.detail.results : [];
    if (!files.length || !inspected.length) return;
    const results = resolveUniversalImageRoles(files, inspected);
    try {
      const attachedSources = [];
      for (let index=0; index<results.length; index+=1) {
        if (!files[index]) continue;
        attachedSources.push(await uploadSourceMaterial(results[index], files[index]));
      }
      const attached = { sources:attachedSources, source_count:0 };
      state.source_materials = state.source_materials || {};
      for (const source of attached.sources || []) state.source_materials[source.id] = source;
      attached.source_count = Object.keys(state.source_materials).length;
      imageForge?.setProjectSources?.(state.source_materials);

      const imageItems = results.map((result,index)=>({result,file:files[index],source:attached.sources[index]})).filter(item => item.result.kind === "image" && item.file);
      let loaded = 0;
      if (imageItems.length && imageForge) {
        imageForge.open();
        for (const item of imageItems) {
          const role = item.result.view_role === "rear_reference" ? "back" : item.result.view_role;
          if (!["front","back","side","top"].includes(role)) continue;
          await imageForge.loadSource(role, item.file, { sourceId:item.source?.id, artifactHash:item.source?.artifact_hash });
          loaded += 1;
        }
      }
      const layered = files.find((file, index) => results[index]?.kind === "layered image");
      if (layered) { closeCreatorHome(); drawingStudio?.open(); await drawingStudio?.importImage(layered); }
      window.dispatchEvent(new CustomEvent("continuum:sources-attached", { detail:{ results, sources:attached.sources || [] } }));
      renderAll();
      const sourceCount = Number(attached.source_count || Object.keys(state.source_materials || {}).length);
      if (layered) return;
      if (loaded) notify(`${results.length} source${results.length===1?"":"s"} attached to ${state?.project?.name || "the active project"}; ${loaded} image reference${loaded===1?"":"s"} loaded into 2D→3D. Sentra can now see the bounded source list.`);
      else notify(`${results.length} source${results.length===1?"":"s"} attached to ${state?.project?.name || "the active project"}. Project now has ${sourceCount} attached source${sourceCount===1?"":"s"}.`);
    } catch (error) {
      notify(`Source attachment failed: ${error.message}`, true);
    }
  }

  async function applyDesignCommand() {
    if (viewport?.getSceneMode?.() === "image-interpretation") {
      const rawImageCommand = String(byId("designCommand")?.value || "").trim();
      if (rawImageCommand) {
        await askSentra(rawImageCommand);
        byId("designCommand").value = "";
        return;
      }
      imageForge?.open();
      return notify("Use the 2D→3D controls or ask Sentra about the current image-derived draft.", true);
    }
    const input = byId("designCommand");
    const raw = input.value.trim();
    const text = raw.toLowerCase();
    if (!text) return notify("Describe the change you want to preview.",true);
    let addMatch = text.match(/\badd\s+(?:a\s+|an\s+)?(?:(\d+(?:\.\d+)?)\s*(?:mm)?\s+)?(box|cube|cylinder|sphere|ball|cone|plate|tube|wedge)\b/);
    if (addMatch) {
      const aliases={cube:"box",ball:"sphere"};const primitive=aliases[addMatch[2]]||addMatch[2];const size=Number(addMatch[1]);const options={created_from:"local-command"};if(Number.isFinite(size)&&size>0)options.dimensions=primitive==="plate"?[size,Math.max(2,size*.08),size]:[size,size,size];addCreatorPrimitive(primitive,options);input.value="";return;
    }
    if (/\bduplicate|make a copy|copy selected\b/.test(text)) { duplicateSelected(); input.value=""; return; }
    if (/\bdelete|remove selected\b/.test(text) && selectedCreatorIds().length) { deleteSelected(); input.value=""; return; }
    if (selectedCreatorIds().length) {
      let studioOp=null,studioOverride=null;
      if(/\b(make|convert).{0,20}(editable|mesh)\b/.test(text))studioOp="convert";
      else if(/\bweld\b/.test(text))studioOp="weld";
      else if(/\b(recalculate|fix|rebuild).{0,20}normals\b/.test(text))studioOp="normals";
      else if(/\bsubdivide\b/.test(text))studioOp="subdivide";
      else if(/\bsmooth\b/.test(text))studioOp="smooth";
      else if(/\bauto.?remesh|retopolog/.test(text))studioOp="auto_remesh";
      else if(/\breduce\b/.test(text))studioOp="reduce";
      else if(/\binflate\b/.test(text))studioOp="inflate";
      else if(/\bdeflate\b/.test(text))studioOp="deflate";
      else if(/\btaper\b/.test(text))studioOp="taper";
      else if(/\btwist\b/.test(text)){studioOp="twist";const n=parseNumber(text);if(Number.isFinite(n))studioOverride={degrees:n};}
      else if(/\bbend\b/.test(text)){studioOp="bend";const n=parseNumber(text);if(Number.isFinite(n))studioOverride={degrees:n};}
      else if(/\bshell\b/.test(text))studioOp="shell";
      else if(/\bsymmetr/.test(text))studioOp="symmetry";
      if(studioOp){applyStudioOperation(studioOp,studioOverride);input.value="";return;}
    }
    let transformMatch=text.match(/\bmove(?:\s+(?:it|selected|object))?\s+([xyz])\s+(?:to\s+)?(-?\d+(?:\.\d+)?)/);
    if(transformMatch&&selectedCreatorIds().length){const axis={x:0,y:1,z:2}[transformMatch[1]],value=Number(transformMatch[2]);patchSelectedCreator(item=>{const position=item.position.slice();position[axis]=value;return {position};},{message:`Moved selected part on ${transformMatch[1].toUpperCase()}.`});input.value="";return;}
    transformMatch=text.match(/\brotate(?:\s+(?:it|selected|object))?\s+([xyz])\s+(?:to\s+)?(-?\d+(?:\.\d+)?)/);
    if(transformMatch&&selectedCreatorIds().length){const axis={x:0,y:1,z:2}[transformMatch[1]],value=Number(transformMatch[2]);patchSelectedCreator(item=>{const rotation=item.rotation.slice();rotation[axis]=value;return {rotation};},{message:`Rotated selected part around ${transformMatch[1].toUpperCase()}.`});input.value="";return;}
    let changed = false;
    const apply = (parameter,value,semanticId) => {
      const config = PARAMETER_CONFIGS[parameter];
      if (!config || !Number.isFinite(Number(value))) return;
      selectedSemanticId = semanticId;
      viewport.setSelected(semanticId);
      setWorkingParameter(parameter,Number(value),{source:"command"});
      changed = true;
    };
    if (workingParameters.workspace_profile !== "universal_creator") {
      let match;
      if ((match=text.match(/(?:rail|tube)(?:\s+diameter)?(?:\s+(?:to|at|is|=))?\s*(\d+(?:\.\d+)?)/))) apply("rail_diameter_mm",Number(match[1]),"entity.rail-contact-surface");
      if ((match=text.match(/(?:camera|platform)(?:\s+(?:reach|offset|out))?(?:\s+(?:to|at|is|=))?\s*(\d+(?:\.\d+)?)/))) apply("camera_offset_mm",Number(match[1]),"entity.camera-alignment-axis");
      if ((match=text.match(/(?:arm|camera|mount)(?:\s+height)?(?:\s+(?:to|at|is|=))\s*(\d+(?:\.\d+)?)/))) apply("arm_height_mm",Number(match[1]),"entity.load-bearing-feature");
      if ((match=text.match(/lower(?:\s+(?:the\s+)?(?:camera|mount|arm|it))?(?:\s+by)?\s*(\d+(?:\.\d+)?)/))) apply("arm_height_mm",Number(workingParameters.arm_height_mm||24)-Number(match[1]),"entity.camera-alignment-axis");
      if ((match=text.match(/raise(?:\s+(?:the\s+)?(?:camera|mount|arm|it))?(?:\s+by)?\s*(\d+(?:\.\d+)?)/))) apply("arm_height_mm",Number(workingParameters.arm_height_mm||24)+Number(match[1]),"entity.camera-alignment-axis");
      if ((match=text.match(/(?:wall|clamp)(?:\s+thickness)?(?:\s+(?:to|at|is|=))?\s*(\d+(?:\.\d+)?)/))) apply("wall_thickness_mm",Number(match[1]),"entity.mounting-interface");
      if ((match=text.match(/rib(?:\s+thickness)?(?:\s+(?:to|at|is|=))?\s*(\d+(?:\.\d+)?)/))) apply("rib_thickness_mm",Number(match[1]),"entity.load-bearing-feature");
      if ((match=text.match(/(?:hole|fastener)(?:\s+diameter)?(?:\s+(?:to|at|is|=))?\s*(\d+(?:\.\d+)?)/))) apply("mounting_hole_diameter_mm",Number(match[1]),"entity.mounting-interface");
      if (!changed && /thicker/.test(text)) {
        const editor=(window.ContinuumViewport3D.PART_EDITORS[selectedSemanticId]||[])[0];
        if(editor) apply(editor.parameter,Number(workingParameters[editor.parameter]||0)+editor.step*5,selectedSemanticId);
      }
      if (!changed && /thinner/.test(text)) {
        const editor=(window.ContinuumViewport3D.PART_EDITORS[selectedSemanticId]||[])[0];
        if(editor) apply(editor.parameter,Number(workingParameters[editor.parameter]||0)-editor.step*5,selectedSemanticId);
      }
    }
    if (!changed) {
      await refreshSentraPresence({quiet:true});
      if (sentraPresence?.endpoint_reachable) {
        await askSentra(raw);
        input.value="";
        return;
      }
      notify("Continuum could not map that request to a deterministic local edit, and Sentra is not reachable yet. Discovery will keep retrying automatically.",true);
      return;
    }
    renderSelection();
    input.value="";
    notify("Continuum changed the working 3D preview. Review the shape before saving the change.");
  }

  async function switchBranch(branchId) {
    try {
      await request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/branches/select`, {method:"POST",body:JSON.stringify({branch_id:branchId})});
      currentProposalId=null;currentApproval=null;rippleData=null;
      await loadProject({preserveWorking:false});
      notify("Design branch changed. The 3D workspace now shows that branch's latest revision.");
    } catch(error){notify(error.message,true);}
  }

  function openAdvanced() {
    const drawer=byId("advancedDrawer");drawer.classList.add("open");drawer.setAttribute("aria-hidden","false");
  }
  function closeAdvanced() {
    const drawer=byId("advancedDrawer");drawer.classList.remove("open");drawer.setAttribute("aria-hidden","true");
  }

  function saveSnapshot() {
    try {
      const url=viewport.snapshot();
      const link=document.createElement("a");
      link.href=url;link.download=`SENTRA-Continuum-3D-${new Date().toISOString().replace(/[:.]/g,"-")}.png`;
      document.body.appendChild(link);link.click();link.remove();
      notify("A picture of the current 3D view was saved. It does not alter the project.");
    } catch(error){notify(`Snapshot failed: ${error.message}`,true);}
  }

  function bindUi() {
    window.addEventListener("continuum:sources-inspected", attachUniversalSources);
    byId("coreBadge")?.addEventListener("click", openSentraPanel);
    byId("sentraPanelClose")?.addEventListener("click", closeSentraPanel);
    byId("sentraAskSend")?.addEventListener("click", () => askSentra());
    byId("sentraAskInput")?.addEventListener("keydown", event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); askSentra(); } });
    byId("creatorHomeOpen")?.addEventListener("click", openCreatorHome);
    byId("toolHome")?.addEventListener("click", openCreatorHome);
    byId("projectMenuOpen")?.addEventListener("click", openProjectMenu);
    byId("projectMenuClose")?.addEventListener("click", closeProjectMenu);
    byId("projectMenuNew")?.addEventListener("click", openNewProjectDialog);
    document.querySelectorAll("[data-new-project]").forEach(button=>button.addEventListener("click",openNewProjectDialog));
    byId("newProjectClose")?.addEventListener("click",closeNewProjectDialog);
    byId("newProjectCancel")?.addEventListener("click",closeNewProjectDialog);
    byId("newProjectCreate")?.addEventListener("click",createNewProject);
    byId("newProjectName")?.addEventListener("keydown",event=>{if(event.key==="Enter")createNewProject();});
    byId("homeClose")?.addEventListener("click", closeCreatorHome);
    document.querySelectorAll("[data-open-canvas]").forEach(button => button.addEventListener("click", () => {
      closeCreatorHome();
      viewport?.fit?.();
    }));
    byId("homeDesignStart")?.addEventListener("click", () => { closeCreatorHome(); viewport?.fit?.(); notify("3D workspace ready. Add or select an object. In Move mode, drag the object itself or use the colored axis handles."); });
    const openDrawingStudio = () => { closeCreatorHome(); drawingStudio?.open(); };
    byId("toolDrawing")?.addEventListener("click", openDrawingStudio);
    document.querySelectorAll("[data-studio='drawing']").forEach(button => button.addEventListener("click", openDrawingStudio));
    const beginIdea = () => {
      const idea = String(byId("homeIdeaInput")?.value || "").trim();
      if (!idea) { byId("homeIdeaInput")?.focus(); notify("Describe what you want to create, or choose a starting path below."); return; }
      const command = byId("designCommand");
      if (command) command.value = idea;
      closeCreatorHome();
      notify("Creation brief captured. Continuum has placed it in the working command so you can review assumptions before applying changes.");
      command?.focus();
    };
    byId("homeIdeaStart")?.addEventListener("click", beginIdea);
    byId("homeIdeaInput")?.addEventListener("keydown", event => { if (event.key === "Enter") beginIdea(); });
    document.querySelectorAll("[data-tool-mode]").forEach(button=>button.addEventListener("click",()=>setToolMode(button.dataset.toolMode)));
    byId("toolAdd")?.addEventListener("click",()=>toggleFloatingPanel("addShapePanel"));
    byId("toolStudio3D")?.addEventListener("click",openStudio3D);
    byId("studio3dClose")?.addEventListener("click",()=>closeFloatingPanels());
    document.querySelectorAll("[data-studio-op]").forEach(button=>button.addEventListener("click",()=>applyStudioOperation(button.dataset.studioOp)));
    byId("studioSeparateShells")?.addEventListener("click",separateStudioShells);
    byId("studioApplyMaterial")?.addEventListener("click",()=>applyStudioMaterial(""));
    document.querySelectorAll("[data-material-preset]").forEach(button=>button.addEventListener("click",()=>applyStudioMaterial(button.dataset.materialPreset)));
    byId("toolObjects")?.addEventListener("click",()=>{renderObjectList();toggleFloatingPanel("objectPanel");});
    byId("toolSketch")?.addEventListener("click",beginFaceSketch);
    document.querySelectorAll("[data-sketch-start]").forEach(button=>button.addEventListener("click",()=>{closeCreatorHome();byId("toolSketch")?.click();}));
    document.querySelectorAll("[data-sketch-plane]").forEach(button=>button.addEventListener("click",()=>sketchOnPlane(button.dataset.sketchPlane)));
    byId("toolSolid")?.addEventListener("click",openSolidPanel);
    byId("toolHole")?.addEventListener("click",openHolePanel);
    byId("toolPattern")?.addEventListener("click",openPatternPanel);
    byId("toolFiles")?.addEventListener("click",openModelIoPanel);
    byId("toolExplode")?.addEventListener("click",openPartIntelligence);
    byId("toolScan")?.addEventListener("click",()=>scanStudio?.open());
    byId("toolBlueprint")?.addEventListener("click",()=>blueprintStudio?.open());
    byId("homeScanStart")?.addEventListener("click",()=>{closeCreatorHome();scanStudio?.open();});
    byId("homeBlueprintStart")?.addEventListener("click",()=>{closeCreatorHome();blueprintStudio?.open();});
    document.querySelectorAll("[data-scan-open]").forEach(button=>button.addEventListener("click",()=>{closeCreatorHome();scanStudio?.open();}));
    document.querySelectorAll("[data-blueprint-open]").forEach(button=>button.addEventListener("click",()=>{closeCreatorHome();blueprintStudio?.open();}));
    byId("sketchPanelClose")?.addEventListener("click",()=>{selectedSketchFace=null;editingFaceFeatureId=null;viewport?.clearSelectedFace?.();closeFloatingPanels();setToolMode("select");});
    byId("sketchClose")?.addEventListener("click",()=>{selectedSketchFace=null;editingFaceFeatureId=null;viewport?.clearSelectedFace?.();closeFloatingPanels();setToolMode("select");});
    byId("sketchPickAnother")?.addEventListener("click",beginFaceSketch);byId("sketchApply")?.addEventListener("click",applyFaceSketchFeature);
    ["sketchProfile","sketchOperation","sketchWidth","sketchHeight","sketchDepth","sketchOffsetU","sketchOffsetV","sketchEqual","sketchCenterU","sketchCenterV","sketchSymmetric","sketchFlip"].forEach(id=>byId(id)?.addEventListener("input",updateFaceSketchConstraintUi));
    byId("solidPanelClose")?.addEventListener("click",()=>closeFloatingPanels());byId("solidUnion")?.addEventListener("click",()=>runSolidOperation("union"));byId("solidSubtract")?.addEventListener("click",()=>runSolidOperation("subtract"));byId("solidIntersect")?.addEventListener("click",()=>runSolidOperation("intersect"));byId("solidRestore")?.addEventListener("click",restoreFeatureInputs);
    byId("holePanelClose")?.addEventListener("click",()=>closeFloatingPanels());byId("holeUseCenter")?.addEventListener("click",useHoleTargetCenter);byId("holeScrew")?.addEventListener("change",()=>updateHolePanel(true));byId("holeHead")?.addEventListener("change",()=>updateHolePanel(true));byId("holeDiameter")?.addEventListener("input",()=>{byId("holeScrew").value="";});byId("holeCut")?.addEventListener("click",cutDimensionedHole);
    byId("patternPanelClose")?.addEventListener("click",()=>closeFloatingPanels());byId("patternType")?.addEventListener("change",updatePatternPanel);byId("patternApply")?.addEventListener("click",applyPattern);
    byId("modelIoPanelClose")?.addEventListener("click",()=>closeFloatingPanels());byId("modelImportChoose")?.addEventListener("click",()=>byId("modelImportInput")?.click());
    byId("modelImportInput")?.addEventListener("change",event=>{const file=event.target.files?.[0];if(file)importModelFile(file);event.target.value="";});
    byId("modelExport3mf")?.addEventListener("click",()=>exportModel("3mf"));byId("modelExportStl")?.addEventListener("click",()=>exportModel("stl"));byId("modelExportObj")?.addEventListener("click",()=>exportModel("obj"));
    byId("partIntelPanelClose")?.addEventListener("click",()=>closeFloatingPanels());byId("partExplodeToggle")?.addEventListener("click",()=>toggleExplodedView());
    byId("partExplosionDistance")?.addEventListener("input",event=>{explosionDistance=Math.max(1,Number(event.target.value)||35);byId("partExplosionValue").textContent=`${Math.round(explosionDistance)} mm`;if(explodedViewActive)syncViewportCreatorScene();});
    byId("partReportExport")?.addEventListener("click",exportPartReport);byId("partSnapshot")?.addEventListener("click",saveSnapshot);
    byId("addShapeClose")?.addEventListener("click",()=>closeFloatingPanels());
    byId("objectPanelClose")?.addEventListener("click",()=>closeFloatingPanels());
    document.querySelectorAll("[data-add-primitive]").forEach(button=>button.addEventListener("click",()=>addCreatorPrimitive(button.dataset.addPrimitive)));
    byId("toolDuplicate")?.addEventListener("click",duplicateSelected);byId("toolDelete")?.addEventListener("click",deleteSelected);
    byId("toolSnap")?.addEventListener("click",event=>{event.currentTarget.classList.toggle("active");viewport.setSnap(event.currentTarget.classList.contains("active"),Number(byId("snapSize").value));notify(event.currentTarget.classList.contains("active")?"Transform snapping is on.":"Transform snapping is off.");});
    byId("snapSize")?.addEventListener("change",()=>viewport.setSnap(byId("toolSnap").classList.contains("active"),Number(byId("snapSize").value)));
    byId("undoCreator")?.addEventListener("click",undoCreatorScene);byId("redoCreator")?.addEventListener("click",redoCreatorScene);
    byId("objectSelectAll")?.addEventListener("click",()=>{viewport.selectCreatorIds(workingCreatorScene.map(item=>item.id));renderAll();});
    byId("objectClearSelection")?.addEventListener("click",()=>{viewport.selectCreatorIds([]);renderAll();});
    byId("objectGroup")?.addEventListener("click",groupSelected);byId("objectUngroup")?.addEventListener("click",ungroupSelected);
    byId("objectAlignX")?.addEventListener("click",()=>alignSelected("x"));byId("objectAlignY")?.addEventListener("click",()=>alignSelected("y"));byId("objectAlignZ")?.addEventListener("click",()=>alignSelected("z"));byId("objectDistributeX")?.addEventListener("click",distributeSelectedX);
    document.addEventListener("keydown",event=>{
      const typing=["INPUT","TEXTAREA","SELECT"].includes(document.activeElement?.tagName);
      // 3D shortcuts belong to the 3D canvas only. Without this guard, Delete in
      // Drawing or Sketch also deleted the hidden 3D selection, and Ctrl+Z there
      // undid the 3D scene. Studios mark themselves aria-hidden="false" when open.
      const studioInFront=document.querySelector("#drawingStudio[aria-hidden='false'],#sketchStudio[aria-hidden='false'],#scanStudio[aria-hidden='false'],#blueprintStudio[aria-hidden='false'],#imageForgePanel[aria-hidden='false']:not(.forgeWindowMinimized)");
      if(studioInFront)return;
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="z"){event.preventDefault();event.shiftKey?redoCreatorScene():undoCreatorScene();}
      else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="y"){event.preventDefault();redoCreatorScene();}
      else if(!typing&&event.key==="Delete"){event.preventDefault();deleteSelected();}
      else if(!typing&&event.key.toLowerCase()==="w")setToolMode("move");
      else if(!typing&&event.key.toLowerCase()==="e")setToolMode("rotate");
      else if(!typing&&event.key.toLowerCase()==="r")setToolMode("scale");
    });
    byId("homeImageStart")?.addEventListener("click", () => {
      closeCreatorHome();
      setImageForgeSimpleMode(false);
      imageForge?.open();
      byId("imageFrontInput")?.click();
    });
    byId("homeImageConnected")?.addEventListener("click", () => {
      closeCreatorHome();
      setImageForgeSimpleMode(false);
      imageForge?.open();
    });
    byId("imageForgeModeToggle")?.addEventListener("click", () => setImageForgeSimpleMode(!byId("imageForgePanel")?.classList.contains("simple")));
    byId("guidedNext")?.addEventListener("click", runGuidedNext);
    document.querySelectorAll("[data-view]").forEach(button=>button.addEventListener("click",()=>{
      const view=button.dataset.view;viewport.setView(view);byId("viewLabel").textContent=view.toUpperCase();
    }));
    byId("toolImage3D").addEventListener("click",()=>imageForge?.open());
    byId("toolFit").addEventListener("click",()=>viewport.fit());
    byId("toolGrid").addEventListener("click",event=>{event.currentTarget.classList.toggle("active");viewport.setGrid(event.currentTarget.classList.contains("active"));});
    byId("toolConstraints").addEventListener("click",event=>{event.currentTarget.classList.toggle("active");viewport.setConstraints(event.currentTarget.classList.contains("active"));});
    byId("toolXray").addEventListener("click",event=>{event.currentTarget.classList.toggle("active");viewport.setXray(event.currentTarget.classList.contains("active"));});
    byId("toolSnapshot").addEventListener("click",saveSnapshot);
    byId("applyCommand").addEventListener("click",applyDesignCommand);
    byId("designCommand").addEventListener("keydown",event=>{if(event.key==="Enter")applyDesignCommand();});
    byId("branchSelect").addEventListener("change",event=>switchBranch(event.target.value));
    byId("resetWorking").addEventListener("click",resetWorking);
    byId("analyzeWorking").addEventListener("click",analyzeWorkingChanges);
    byId("stageWorking").addEventListener("click",stageWorkingChanges);
    byId("validateProposal").addEventListener("click",validateCurrentProposal);
    byId("approveExport").addEventListener("click",approveCurrentExport);
    byId("executeExport").addEventListener("click",executeCurrentExport);
    byId("advancedOpen").addEventListener("click",openAdvanced);
    byId("advancedClose").addEventListener("click",closeAdvanced);
    document.querySelectorAll("[data-tab]").forEach(button=>button.addEventListener("click",()=>{
      advancedTab=button.dataset.tab;document.querySelectorAll("[data-tab]").forEach(item=>item.classList.toggle("active",item===button));renderAdvanced();
    }));
  }

  async function start() {
    try {
      viewport = new window.ContinuumViewport3D({
        canvas:byId("designCanvas"),wrapper:byId("viewportWrap"),gizmoLayer:byId("gizmoLayer"),
        onSelect:part=>{
          selectedPart=part;
          if(part?.semanticId)selectedSemanticId=part.semanticId;
          renderSelection();renderInspector();renderObjectList();
        },
        onParameterChange:(parameter,value,meta)=>{
          if (meta?.creatorAction && meta?.objectId) {
            const gesture=meta.gestureId||`${meta.objectId}:${meta.creatorAction}`;
            const record=activeCreatorGesture!==gesture;
            activeCreatorGesture=gesture;
            const selected = new Set(viewport?.getSelectedCreatorIds?.() || [meta.objectId]);
            mutateCreatorScene(scene=>{
              const source=scene.find(row=>row.id===meta.objectId);
              if(!source||source.locked)return;
              const independentlyManipulable = source.feature?.manipulable_component === true || source.feature?.type === "intelligent_image_component";
              const members = source.group_id && !independentlyManipulable
                ? scene.filter(row=>row.group_id===source.group_id).map(row=>row.id)
                : Array.from(selected);
              const targets=new Set(members.length?members:[meta.objectId]);
              const positionDelta=value.position?value.position.map((next,index)=>Number(next)-Number(source.position[index])):null;
              const rotationDelta=value.rotation?value.rotation.map((next,index)=>Number(next)-Number(source.rotation[index])):null;
              const dimensionRatio=value.dimensions?value.dimensions.map((next,index)=>Number(source.dimensions[index])?Number(next)/Number(source.dimensions[index]):1):null;
              scene.forEach(item=>{
                if(!targets.has(item.id)||item.locked)return;
                if(positionDelta)item.position=item.position.map((current,index)=>Number(current)+positionDelta[index]);
                if(rotationDelta)item.rotation=item.rotation.map((current,index)=>Number(current)+rotationDelta[index]);
                if(dimensionRatio&&item.rig?.kind==="reference"){const r=dimensionRatio.reduce((best,n)=>Math.abs(n-1)>Math.abs(best-1)?n:best,1);item.dimensions=[item.dimensions[0]*r,item.dimensions[1]*r,item.dimensions[2]];}
                else if(dimensionRatio)item.dimensions=item.dimensions.map((current,index)=>Math.max(.1,Number(current)*dimensionRatio[index]));
              });
            },{selection:Array.from(selected),recordHistory:record});
            return;
          }
          if (viewport?.getSceneMode?.() === "image-interpretation" && imageForge?.setDimensionFromViewport?.(parameter,value,meta)) return;
          setWorkingParameter(parameter,value,meta);
        },
        onInteraction:event=>{
          if(event?.type==="measurement") { latestMeasurement=event.measurement; notify(`Measured ${Number(event.measurement.distance).toFixed(2)} mm center-to-center.`); }
          else if(event?.type==="measurement-start") notify("First measurement object selected. Click the second object.");
          else if(event?.type==="creator-object-locked") notify("That object is locked. Unlock it in the right-hand inspector before moving it.", true);
          else if(event?.type==="creator-direct-move-end") {
            activeCreatorGesture=null;
            if(event.moved) notify("Object moved. The change is still reversible and has not replaced the saved design.");
          }
          else if(event?.type==="creator-gizmo-end") activeCreatorGesture=null;
          else if(event?.type==="face-selected") { selectedSketchFace=clone(event.face); setToolMode("select"); sketchStudio?.open(event.face); notify(`Sketch face selected: ${event.face.objectName} · ${event.face.label}. Sketch Studio is ready.`); }
          else if(event?.type==="geometry-component-selected") { window.ContinuumGeometryStudio?.handlePick?.(clone(event.face),Boolean(event.shift)); }
          else if(event?.type==="geometry-component-missed") { window.ContinuumGeometryStudio?.handleMiss?.(); }
          else if(event?.type==="face-sketch-rejected") notify(event.reason || "Choose a planar face for sketching.",true);
          else if(event?.type==="face-sketch-missed") notify("Nothing was there. Click a flat face on a part, or pick Ground, Front or Side.",true);
        }
      });
    } catch(error) {
      const wrap=byId("viewportWrap");
      const panel=document.createElement("div");panel.className="webglError";panel.textContent=`The 3D viewport could not start: ${error.message}`;wrap.appendChild(panel);
      throw error;
    }
    sketchStudio = new window.ContinuumSketchStudio({
      notify,
      onCreate:applyEntitySketchFeature,
      targetFor:face=>{const id=sketchStudio?.editingObject?.feature?.target_id||face?.objectId;const item=id?workingCreatorScene.find(row=>row.id===id):null;return item?Object.assign(clone(item),{visible:true}):null;},
      onClose:()=>{selectedSketchFace=null;viewport?.clearSelectedFace?.();setToolMode("select");}
    });

    drawingStudio = new window.ContinuumDrawingStudio({ notify, onCreate3D:applyDrawingProfiles });

    scanStudio = new window.ContinuumScanStudio({
      notify,
      onCreateProjection:payload=>imageForge?.loadScanProjection?.(payload)
    });

    window.CONTINUUM_SELECTED_CREATOR_IDS = () => selectedCreatorIds();
    blueprintStudio = new window.ContinuumBlueprintStudio({
      notify,
      getScene:()=>workingCreatorScene,
      getProjectName:()=>String(state?.project?.name||"Continuum Project"),
      onCreate3D:payload=>imageForge?.loadBlueprintPackage?.(payload)
    });

    imageForge = new window.ContinuumImageForge({
      viewport,
      notify,
      onCommit:commitImageProjection,
      analyzeReference:payload=>request(`/api/sentra/continuum/projects/${encodeURIComponent(PROJECT_ID)}/vision/analyze`,{method:"POST",body:JSON.stringify(payload)}),
      onModeChange:({active,generated,stats})=>{
        byId("toolImage3D").classList.toggle("active",Boolean(active));
        if (active && generated) {
          if (!selectedPart?.imageComponent) {
            selectedSemanticId = "image.interpretation";
            selectedPart = { semanticId:selectedSemanticId, label:"Image-Derived 3D Draft", imageInterpretation:true, metadata:stats || {} };
          }
          byId("toolConstraints").classList.remove("active");
          viewport.setConstraints(false);
        }
        renderAll();
      },
      onReturn:()=>{
        viewport.restoreParametricScene(workingParameters);
        syncViewportCreatorScene();
        viewport.setConstraints(byId("toolConstraints").classList.contains("active"));
        selectedSemanticId = workingParameters.workspace_profile === "universal_creator"
          ? (workingCreatorScene[0] ? `creator.${workingCreatorScene[0].id}` : null)
          : "entity.camera-alignment-axis";
        selectedPart = null;
        if (selectedSemanticId) viewport.select(selectedSemanticId);
        else viewport.selectCreatorIds([]);
        renderAll();
      }
    });
    bindUi();
    setToolMode("select");
    viewport.setSnap(true,1);
    setImageForgeSimpleMode(true);
    await loadProjectIndex();
    await loadProject({preserveWorking:false});
    await refreshSentraPresence({quiet:true});
    if (sentraPresenceTimer) clearInterval(sentraPresenceTimer);
    sentraPresenceTimer = setInterval(() => refreshSentraPresence({quiet:true}), 3500);
    if (selectedSemanticId) viewport.select(selectedSemanticId);
    else viewport.selectCreatorIds([]);
    openCreatorHome();
  }

  window.CONTINUUM_HAS_UNSAVED = () => dirty.size > 0 || sceneDirty;
  window.ContinuumCreatorAPI = Object.freeze({
    addPrimitive:(primitive,options={})=>clone(addCreatorPrimitive(primitive,options)),
    addObject:(object,message)=>{const next=clone(object);if(!next.id)next.id=creatorId();mutateCreatorScene(scene=>scene.push(next),{selection:[next.id],message:message||`Added ${next.name||"geometry"}.`});return clone(next);},
    replaceObject:(id,object,message)=>{const next=clone(object);mutateCreatorScene(scene=>{const index=scene.findIndex(item=>item.id===id);if(index<0)throw new Error("The selected geometry no longer exists.");scene[index]=next;},{selection:[id],message:message||`Updated ${next.name||"geometry"}.`});return clone(next);},
    objectById:id=>clone(workingCreatorScene.find(item=>item.id===id)||null),
    scene:()=>clone(workingCreatorScene),
    selectedObjects:()=>clone(selectedCreatorObjects()),
    selectedIds:()=>selectedCreatorIds(),
    selectIds:ids=>{viewport?.selectCreatorIds?.(ids||[]);renderAll();},
    createId:creatorId,
    notify,
    renderAll,
    setToolMode,
    toolMode:()=>toolMode,
    mechanical:mechanicalEngine,
    studio:studioEngine,
    viewport:()=>viewport,
    // Everyday tools (everyday-tools.js)
    save:()=>stageWorkingChanges(),
    startPackage,
    undo:()=>undoCreatorScene(),
    redo:()=>redoCreatorScene(),
    deleteSelected:()=>deleteSelected(),
    ungroupSelected:()=>ungroupSelected(),
    distributeSelected:axis=>distributeSelected(axis),
    hasUnsaved:hasUnsavedWork,
    draft:()=>({scene:clone(workingCreatorScene),parameters:Object.fromEntries(dirty.entries()),revision:selectedRevision()?.id||null}),
    restoreDraft:draft=>{
      for(const [key,value] of Object.entries(draft?.parameters||{})){if(key==="creator_scene_json"||!(key in baseParameters))continue;workingParameters[key]=value;if(String(baseParameters[key])!==String(value))dirty.set(key,value);}
      mutateCreatorScene(()=>parseCreatorScene(draft?.scene||[]),{selection:[]});
      viewport?.update?.(workingParameters,displayedCreatorScene());renderAll();
    },
    clearFaceMarker:()=>viewport?.clearSelectedFace?.(),
    closePanels:closeFloatingPanels,
    // Selection operations used by the studio menus (studio3d-commands.js).
    duplicateSelected:()=>duplicateSelected(),
    mirrorSelected:axis=>mirrorSelected(axis),
    groupSelected:()=>groupSelected(),
    dropSelectedToFloor:()=>patchSelectedCreator(dropToGround,{message:"Now sitting on the ground."}),
    centerSelected:()=>patchSelectedCreator(item=>{const position=item.position.slice();position[0]=0;position[2]=0;return {position};},{message:"Centered on the grid."}),
    resetSelectedRotation:()=>patchSelectedCreator(()=>({rotation:[0,0,0]}),{message:"Straightened."}),
    projectName:()=>String(state?.project?.name||"Continuum Model"),
    projectId:()=>PROJECT_ID,
    // One undoable scene edit: mutator(scene) changes the array in place.
    mutateScene:(mutator,options={})=>{mutateCreatorScene(mutator,{selection:options.selection,message:options.message,recordHistory:options.recordHistory});return clone(workingCreatorScene);},
    refreshViewport:()=>syncViewportCreatorScene(),
    // File › Save Project As: a new project carrying the current working
    // design (parameters and creator scene) as its first reversible version.
    saveProjectAs:async(name,options={})=>{
      name=String(name||"").trim();if(!name)throw new Error("Give the new project a name.");
      const created=await request("/api/sentra/continuum/projects",{method:"POST",body:JSON.stringify({name,description:String(state?.project?.description||""),expression:String(state?.project?.expression||state?.project?.description||""),category:String(state?.project?.category||"intent-native-creation")})});
      const next=created?.state;const projectId=next?.project?.id;if(!projectId)throw new Error("Continuum created the project but did not return its identity.");
      const branchId=next.selected_branch_id;const branch=next.branches?.[branchId];const fresh=next.revisions?.[branch?.head_revision_id||branch?.base_revision_id]?.parameters||{};
      const effective=Object.assign({},baseParameters,Object.fromEntries(dirty.entries()));
      const changes=Object.keys(effective).filter(key=>key!=="creator_scene_json"&&key in fresh&&String(fresh[key])!==String(effective[key])).map(parameter=>({parameter,value:effective[parameter]}));
      const sceneJson=stableCreatorScene(workingCreatorScene);if(sceneJson!==String(fresh.creator_scene_json||"[]"))changes.push({parameter:"creator_scene_json",value:sceneJson});
      if(changes.length){const base=`/api/sentra/continuum/projects/${encodeURIComponent(projectId)}`;const proposal=await request(`${base}/proposals`,{method:"POST",body:JSON.stringify({branch_id:branchId,changes,summary:`Saved as "${name}" from "${state?.project?.name||"Continuum project"}"`,interpreted_intent:"Creator saved the working design as a new project."})});await request(`${base}/proposals/${encodeURIComponent(proposal.proposal.id)}/preview`,{method:"POST",body:"{}"});}
      if(options.open!==false)window.location.assign(`/continuum?project=${encodeURIComponent(projectId)}`);
      return {projectId,changes:changes.length};
    },
    exportScope:()=>String(byId("modelExportScope")?.value||"visible")
  });

  start().catch(error=>{
    notify(error.message,true);
    console.error(error);
  });
})();
