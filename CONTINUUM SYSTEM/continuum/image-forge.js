(function (global) {
  "use strict";

  // Shared parts load first in the browser (script order) or via require in Node tests.
  const parts = global.ContinuumImageForgeParts || {};
  if ((!parts.analysis || !parts.MeshBuilder) && typeof require === "function") {
    require("./image-forge-analysis");
    require("./image-forge-mesh");
  }
  const { VERSION, VIEW_KEYS, OWNER_EVIDENCE_COMPONENTS, OWNER_EVIDENCE_ROLES, clamp, byId, esc, structuralEngine, FORGE_WINDOW_STORAGE_KEY, cleanEvidenceId, cleanManualEvidencePoints, evidenceAxisLabels, normalizeForgeWindowLayout, projectSourceViewRole, sourceCorrectionSignature, sourceLearningContext, readFileAsDataUrl, decodeImage, createSourceCanvas, blueprintVectorSource, luminanceFromPixels, sampleBackground, boxBlur, retainLargestComponent, sobel, maskBounds, regionCrop, mapPointFromCrop, remapAnalysisFromCrop, mapPointToObject, analysisToObjectSpace, REFERENCE_SCOPE_OPTIONS, REFERENCE_REGION_OPTIONS, REFERENCE_PROJECTION_OPTIONS, normalizeReferenceMeta, broadRegionForPart, semanticSideForPart, partCenter, averagePoint, expectedAnchorForPart, semanticPlacementCheck, passAllowsPart, tagAnalysisPass, localStructuralRegionAnalysis, STRUCTURAL_REGION_IDS, thresholdMask, mirrorAnalysisWithinBounds, recoveryAnchorDefinition, pointSegmentDistance, maskBoundsAlongAnchors, anchorBoundedRecoveryAnalysis, localRecoveryPass, recoveredStructuralRegion, mergeObservedAndRecovered, semanticPlacementIntegrity, sourceSupportsRegion, sourceRegistrationReadiness, fullViewAspect, relativeShapeFromReferences, reconstructionDimensions, resolveScaleFromReferences, canonicalPartId, regionAgreement, landmarkRegistration, calibrationForSources, segmentationMetrics, componentBox, boxAgreement, averageBox, consensusAnalysis, landmarkConsensus, relativeComponentCenter, secondaryPlacementAgreement, maskedHorizontalSpanAt, maskedHorizontalSpan, maskedVerticalSpanAt, maskedVerticalSpan, dualSpanConsensus, globalSideEnvelopeEvidence, globalTopEnvelopeEvidence, pointInPolygon2, segmentDistance2, polygonDistance2, fitDetailPolyline, extractDetailCurves, attachSurfaceDetailEvidence, localFrontLandmarks, localSideLandmarks, localBackLandmarks, localTopLandmarks, landmarkAuthorityForView, cropAroundPoints, anatomicalRegionCrop, ownerEvidenceGroups, ownerConfirmedComponentAnalysis, mergeOwnerConfirmedComponents, localSideDepthEvidence, localTopDepthEvidence, landmarkOnlyAnalysis, inferAutomaticMask, applyOverrides, sampleField, resampleField, distanceTransform, profileSpan } = global.ContinuumImageForgeParts.analysis;
  const { MeshBuilder, resolveDiagonalPinches, buildAdaptiveLayeredMesh, buildAdaptiveSolidMesh, resolveLayerDiagonalPinches, generateFormMesh, generateRotationalMesh, generateReliefMesh, generateLineworkMesh, encodeMaskRle, normalForTriangle, stlBlob, downloadBlob } = global.ContinuumImageForgeParts;

  class ContinuumImageForge {
    constructor(options = {}) {
      this.viewport = options.viewport;
      this.notify = typeof options.notify === "function" ? options.notify : function () {};
      this.onModeChange = typeof options.onModeChange === "function" ? options.onModeChange : function () {};
      this.onReturn = typeof options.onReturn === "function" ? options.onReturn : function () {};
      this.onCommit = typeof options.onCommit === "function" ? options.onCommit : async function () { return false; };
      this.analyzeReference = typeof options.analyzeReference === "function" ? options.analyzeReference : async function () { throw new Error("Sentra reference vision is not connected."); };
      this.sources = { front: null, back: null, side: null, top: null };
      this.settings = {
        subjectInterpretation: "exterior_assembly",
        mode: "form",
        assumption: "rounded_volume",
        name: "Image-Derived Concept",
        widthMm: 120,
        heightMm: 247.5,
        depthMm: 58,
        scaleKnown: false,
        scaleAxis: "height",
        scaleValueMm: 0,
        baseMm: 1.8,
        resolution: 32,
        threshold: 24,
        smoothing: 1,
        roundness: 62,
        sideFaces: "right",
        lines: "auto",
        invertMask: false,
        invertDepth: false,
        cropBackground: true,
        keepLargest: true,
        keepPlate: true
      };
      this.active = false;
      this.generated = false;
      this.currentMesh = null;
      this.currentStats = null;
      this.reconstructionMode = "visual_hull";
      this.intelligentAnalyses = { front: null, back: null, side: null, top: null };
      this.rawIntelligentAnalyses = { front: null, back: null, side: null, top: null };
      this.intelligentAssembly = null;
      this.reviewComponentId = null;
      this.intelligentBusy = false;
      this.analysisReady = false;
      this.structuralAudit = null;
      this.analysisPasses = [];
      this.rescanAttempts = 0;
      this.maxStructuralRescans = 2;
      this.calibration = { views:{}, overall_score:0, view_count:0 };
      this.display = { mask:true, edges:false, guides:true, segments:true, labels:true };
      this.activeView = "front";
      this.brushMode = "add";
      this.brushSize = 24;
      this.interactionMode = "mask";
      this.referenceGesture = null;
      this.anchorGesture = null;
      this.evidencePointGesture = null;
      this.selectedEvidencePointId = null;
      this.connectionPointGesture = null;
      this.selectedConnectionId = null;
      this.projectId = String(options.projectId || global.CONTINUUM_BOOT?.projectId || "continuum-main");
      this.projectSourceMaterials = {};
      this.sourceRestorePromise = null;
      this.guidanceStorageKey = `sentra.continuum.image-forge-guidance.v1:${this.projectId}`;
      this.guidedCorrections = this.readGuidedCorrections();
      this.permanentLearning = { model_version:0, exact:{}, priors:{}, permanent_storage:false };
      this.learningRecordId = null;
      this.lastLearningRecordId = null;
      this.windowLayout = this.readWindowLayout();
      this.windowWasMaximized = false;
      this.windowResizeTimer = null;
      this.history = [];
      this.historyIndex = -1;
      this.renderTimer = null;
      this.dimensionHistoryTimer = null;
      this.strokeActive = false;
      this.bind();
      this.loadPermanentLearning();
    }

    isActive() { return this.active; }
    isShowingMesh() { return this.active && this.generated && this.viewport?.getSceneMode?.() === "image-interpretation"; }

    setProjectSources(materials = {}) {
      this.projectSourceMaterials = JSON.parse(JSON.stringify(materials || {}));
    }

    async restoreProjectSources() {
      const latestByView=new Map();
      for(const source of Object.values(this.projectSourceMaterials||{})){
        const view=projectSourceViewRole(source?.view_role);
        if(!view||!source?.artifact_hash||!/^image\//i.test(source?.mime||""))continue;
        const current=latestByView.get(view);
        if(!current||String(source.preserved_at||source.attached_at||"").localeCompare(String(current.preserved_at||current.attached_at||""))>0)latestByView.set(view,source);
      }
      let restored=0;
      for(const [view,source] of latestByView){
        if(this.sources[view]?.artifactHash===source.artifact_hash)continue;
        const response=await fetch(source.artifact_url||`/api/sentra/continuum/artifacts/${encodeURIComponent(source.artifact_hash)}`);
        if(!response.ok)throw new Error(`Could not restore ${source.name||view} from the local project artifact store.`);
        const blob=await response.blob();
        if(Number(source.size_bytes||0)>0&&blob.size!==Number(source.size_bytes))throw new Error(`Stored source size check failed for ${source.name||view}.`);
        const file=new File([blob],String(source.name||`${view}-reference`),{type:String(source.mime||blob.type||"image/png")});
        await this.loadSource(view,file,{quiet:true,rethrow:true,sourceId:source.id,artifactHash:source.artifact_hash});
        restored+=1;
      }
      if(restored)this.notify(`Restored ${restored} project reference${restored===1?"":"s"} into Image Forge from verified local artifacts.`);
      return restored;
    }

    readWindowLayout() {
      try { return normalizeForgeWindowLayout(JSON.parse(global.localStorage?.getItem(FORGE_WINDOW_STORAGE_KEY) || "{}")); }
      catch (_) { return normalizeForgeWindowLayout(); }
    }

    saveWindowLayout() {
      try { global.localStorage?.setItem(FORGE_WINDOW_STORAGE_KEY, JSON.stringify(this.windowLayout)); } catch (_) {}
    }

    applyWindowLayout() {
      const panel=byId("imageForgePanel");if(!panel)return;
      panel.classList.add("forgeWindowReady");
      if(panel.classList.contains("forgeWindowMinimized")||panel.classList.contains("forgeWindowMaximized"))return;
      this.windowLayout=normalizeForgeWindowLayout(this.windowLayout);
      panel.style.left=`${this.windowLayout.left}px`;panel.style.top=`${this.windowLayout.top}px`;
      panel.style.width=`${this.windowLayout.width}px`;panel.style.height=`${this.windowLayout.height}px`;
      panel.style.right="auto";panel.style.bottom="auto";
    }

    captureWindowLayout() {
      const panel=byId("imageForgePanel");
      if(!panel||panel.classList.contains("forgeWindowMinimized")||panel.classList.contains("forgeWindowMaximized"))return;
      // A closed window is parked off-screen by its slide-in transform. Measuring it
      // then (e.g. from the initial ResizeObserver callback) would persist an
      // off-screen position, so only capture an open, settled window and use
      // layout offsets, which ignore transforms.
      if(!panel.classList.contains("open"))return;
      const left=panel.offsetLeft,top=panel.offsetTop,width=panel.offsetWidth,height=panel.offsetHeight;
      if(!(width>0&&height>0))return;
      this.windowLayout=normalizeForgeWindowLayout({left,top,width,height});
      this.saveWindowLayout();
    }

    bindWindowFrame() {
      const panel=byId("imageForgePanel"),header=byId("imageForgeWindowHandle");if(!panel||!header)return;
      panel.classList.add("forgeWindowReady");this.applyWindowLayout();
      byId("imageForgeMinimize")?.addEventListener("click",event=>{event.stopPropagation();this.setWindowMinimized(!panel.classList.contains("forgeWindowMinimized"));});
      byId("imageForgeMaximize")?.addEventListener("click",event=>{event.stopPropagation();this.setWindowMaximized(!panel.classList.contains("forgeWindowMaximized"));});
      header.addEventListener("pointerdown",event=>this.startWindowDrag(event));
      if(typeof global.ResizeObserver==="function"){
        this.windowResizeObserver=new global.ResizeObserver(()=>{
          if(panel.classList.contains("forgeWindowMinimized")||panel.classList.contains("forgeWindowMaximized")||panel.classList.contains("forgeWindowDragging"))return;
          clearTimeout(this.windowResizeTimer);this.windowResizeTimer=setTimeout(()=>{this.captureWindowLayout();this.renderAll();},140);
        });
        this.windowResizeObserver.observe(panel);
      }
      if(typeof global.addEventListener==="function")global.addEventListener("resize",()=>{this.windowLayout=normalizeForgeWindowLayout(this.windowLayout);this.applyWindowLayout();this.renderAll();});
    }

    startWindowDrag(event) {
      const panel=byId("imageForgePanel");if(!panel||event.button!==0)return;
      if(event.target?.closest?.("button,input,select,a")||panel.classList.contains("forgeWindowMaximized")||panel.classList.contains("forgeWindowMinimized"))return;
      const rect=panel.getBoundingClientRect(),startX=event.clientX,startY=event.clientY;
      panel.classList.add("forgeWindowDragging");
      const move=moveEvent=>{
        const left=clamp(rect.left+moveEvent.clientX-startX,8,Math.max(8,global.innerWidth-rect.width-8));
        const top=clamp(rect.top+moveEvent.clientY-startY,54,Math.max(54,global.innerHeight-rect.height-8));
        panel.style.left=`${left}px`;panel.style.top=`${top}px`;panel.style.right="auto";panel.style.bottom="auto";
      };
      const up=()=>{global.removeEventListener?.("pointermove",move);panel.classList.remove("forgeWindowDragging");this.captureWindowLayout();};
      global.addEventListener?.("pointermove",move);global.addEventListener?.("pointerup",up,{once:true});event.preventDefault();
    }

    updateWindowButtons() {
      const panel=byId("imageForgePanel"),minimize=byId("imageForgeMinimize"),maximize=byId("imageForgeMaximize");if(!panel)return;
      const minimized=panel.classList.contains("forgeWindowMinimized"),maximized=panel.classList.contains("forgeWindowMaximized");
      if(minimize){minimize.textContent=minimized?"RESTORE":"MINIMIZE";minimize.title=minimized?"Restore Image Forge":"Minimize Image Forge and inspect the live 3D viewport";}
      if(maximize){maximize.textContent=maximized?"RESTORE":"MAXIMIZE";maximize.title=maximized?"Restore the saved Image Forge size":"Maximize Image Forge";}
    }

    setWindowMinimized(value,options={}) {
      const panel=byId("imageForgePanel");if(!panel)return;
      if(value){
        this.windowWasMaximized=panel.classList.contains("forgeWindowMaximized");
        if(!this.windowWasMaximized)this.captureWindowLayout();
        panel.classList.remove("forgeWindowMaximized");panel.classList.add("forgeWindowMinimized");
        panel.style.left=`${clamp(this.windowLayout?.left??76,8,Math.max(8,(global.innerWidth||1024)-330))}px`;
      }else{
        panel.classList.remove("forgeWindowMinimized");
        if(this.windowWasMaximized)panel.classList.add("forgeWindowMaximized");else this.applyWindowLayout();
        this.windowWasMaximized=false;setTimeout(()=>this.renderAll(),0);
      }
      this.updateWindowButtons();
      if(value&&options.announce!==false)this.notify("Image Forge minimized without closing the reconstruction. Inspect and orbit the live 3D model; choose RESTORE on the Forge bar to continue editing.");
    }

    setWindowMaximized(value) {
      const panel=byId("imageForgePanel");if(!panel)return;
      if(value){this.captureWindowLayout();panel.classList.remove("forgeWindowMinimized");panel.classList.add("forgeWindowMaximized");}
      else{panel.classList.remove("forgeWindowMaximized");this.applyWindowLayout();setTimeout(()=>this.renderAll(),0);}
      this.updateWindowButtons();
    }

    inspect3D() {
      if(!this.generated||!this.currentMesh)return this.notify("Build the 3D reconstruction before entering inspection mode.",true);
      this.setWindowMinimized(true);
    }

    readGuidedCorrections() {
      try {
        const value=JSON.parse(global.localStorage?.getItem(this.guidanceStorageKey)||"{}");
        return value&&typeof value==="object"?value:{};
      } catch (_) { return {}; }
    }

    learningEndpoint(suffix="") {
      return `/api/sentra/continuum/projects/${encodeURIComponent(this.projectId)}/image-forge/learning${suffix}`;
    }

    async learningRequest(suffix="",options={}) {
      if(typeof global.fetch!=="function")throw new Error("Permanent Image Forge learning is unavailable in this runtime.");
      const method=String(options.method||"GET").toUpperCase(),headers={Accept:"application/json"};
      if(method!=="GET"){headers["Content-Type"]="application/json";headers["X-Sentra-Continuum-CSRF"]=String(global.CONTINUUM_BOOT?.csrfToken||"");}
      const response=await global.fetch(this.learningEndpoint(suffix),{method,headers,body:method==="GET"?undefined:JSON.stringify(options.body||{})});
      const payload=await response.json().catch(()=>({}));if(!response.ok||payload?.ok===false)throw new Error(payload?.error||`Permanent Image Forge learning returned HTTP ${response.status}.`);return payload;
    }

    async loadPermanentLearning() {
      try {
        const payload=await this.learningRequest();this.permanentLearning=payload||{model_version:0,exact:{},priors:{}};this.lastLearningRecordId=payload?.latest_project_record?.id||this.lastLearningRecordId;
        for(const [signature,correction] of Object.entries(this.permanentLearning.exact||{})){
          this.guidedCorrections[signature]={view:correction.view,referenceTransform:correction.reference_transform,manualLandmarks:correction.manual_landmarks,manualEvidencePoints:correction.manual_evidence_points,learned_at:correction.learned_at,truth_state:"permanent-user-confirmed-correction-evidence",model_weight_training:false};
        }
        this.saveGuidedCorrections();
        for(const source of Object.values(this.sources)){if(source&&!source.guidanceDirty)this.restoreGuidanceForSource(source);}
        this.renderAll();
      } catch (error) {
        this.permanentLearning={model_version:0,exact:{},priors:{},permanent_storage:false,error:String(error?.message||error)};
      }
      return this.permanentLearning;
    }

    applyLearnedPriorsToLandmarks(view,landmarks,source) {
      const out=JSON.parse(JSON.stringify(landmarks||{})),exact=this.permanentLearning?.exact?.[sourceCorrectionSignature(source)];
      for(const [key,point] of Object.entries(exact?.manual_landmarks||source?.manualLandmarks||{}))if(Array.isArray(point))out[key]=[...point];
      const applied=[];
      for(const [key,point] of Object.entries(out)){
        if(!Array.isArray(point)||(exact?.manual_landmarks||source?.manualLandmarks||{})[key])continue;
        const prior=this.permanentLearning?.priors?.[`${sourceLearningContext(source,view)}:${key}`];
        if(!prior?.apply_automatically||Number(prior.confidence)<.55||Number(prior.sample_count)<2||!Array.isArray(prior.mean_delta))continue;
        out[key]=[clamp(Number(point[0])+Number(prior.mean_delta[0]||0),0,1),clamp(Number(point[1])+Number(prior.mean_delta[1]||0),0,1)];applied.push(key);
      }
      if(source)source.learnedPriorIds=applied;return out;
    }

    async persistPermanentLearning(counts) {
      const corrections=[];
      for(const view of VIEW_KEYS){const source=this.sources[view];if(!source)continue;const t=this.referenceTransform(view),manual=source.manualLandmarks||{},manualEvidencePoints=cleanManualEvidencePoints(source.manualEvidencePoints,view);
        const hasTransform=Math.abs(t.translateX)>.0005||Math.abs(t.translateY)>.0005||Math.abs(t.scaleX-1)>.0005||Math.abs(t.scaleY-1)>.0005||Math.abs(t.rotateDeg)>.05||t.flipX;
        if(!hasTransform&&!Object.keys(manual).length&&!manualEvidencePoints.length)continue;
        corrections.push({view,source_signature:sourceCorrectionSignature(source),context_key:sourceLearningContext(source,view),source_pixels:[source.originalWidth,source.originalHeight],reference_transform:t,manual_landmarks:manual,manual_evidence_points:manualEvidencePoints,auto_landmarks:source.autoLandmarks||{},notes:"Owner-corrected Image Forge registration and component extent evidence."});
      }
      const response=await this.learningRequest("",{method:"POST",body:{corrections,registration_before:Number(this.structuralAudit?.registration_percent||0),correction_summary:counts}});
      this.learningRecordId=response?.record?.id||null;this.lastLearningRecordId=this.learningRecordId;await this.loadPermanentLearning();return response;
    }

    async recordPermanentLearningOutcome() {
      if(!this.learningRecordId)return null;const id=this.learningRecordId;
      const response=await this.learningRequest(`/${encodeURIComponent(id)}/outcome`,{method:"POST",body:{registration_after:Number(this.structuralAudit?.registration_percent||0),analysis_ready:Boolean(this.analysisReady),component_count:Number(this.intelligentAnalyses.front?.components?.length||0),failure_count:Number(this.structuralAudit?.failures?.length||0),owner_verdict:"unreviewed"}});
      this.learningRecordId=null;return response;
    }

    async recordOwnerLearningVerdict(verdict) {
      const id=this.lastLearningRecordId||this.permanentLearning?.latest_project_record?.id;if(!id)return this.notify("Teach a correction before rating its result.",true);
      try {
        const response=await this.learningRequest(`/${encodeURIComponent(id)}/outcome`,{method:"POST",body:{registration_after:Number(this.structuralAudit?.registration_percent||0),analysis_ready:Boolean(this.analysisReady),component_count:Number(this.intelligentAnalyses.front?.components?.length||0),failure_count:Number(this.structuralAudit?.failures?.length||0),owner_verdict:verdict}});
        if(verdict==="needs-work"){for(const source of Object.values(this.sources)){if(source)delete this.guidedCorrections[sourceCorrectionSignature(source)];}this.saveGuidedCorrections();}
        await this.loadPermanentLearning();
        if(verdict==="good")this.notify(`Result confirmed. Learning record ${id.slice(0,8)} is eligible to join a reusable prior after at least two distinct agreeing examples.`);
        else this.notify(`Result marked NEEDS WORK. Learning record ${id.slice(0,8)} remains in auditable history but its correction will not be reused or included in learned priors.`);
        return response;
      } catch(error){this.notify(`Learning feedback did not save: ${error?.message||error}`,true);return null;}
    }

    async rollbackPermanentLearning() {
      const current=Math.max(0,Number(this.permanentLearning?.model_version||0));if(!current)return this.notify("There is no permanent Image Forge learning version to roll back.",true);
      try {
        const result=await this.learningRequest("/rollback",{method:"POST",body:{model_version:current-1}});
        this.guidedCorrections={};try{global.localStorage?.removeItem(this.guidanceStorageKey);}catch(_){}
        await this.loadPermanentLearning();
        for(const source of Object.values(this.sources)){if(!source)continue;source.guidanceLearnedAt=null;source.guidancePermanent=false;}
        this.renderAll();this.notify(`Permanent Continuum learning rolled back from model v${current} to v${Number(result.model_version||0)}. Reference pixels and project geometry were not deleted.`);
      } catch(error){this.notify(`Learning rollback failed: ${error?.message||error}`,true);}
    }

    saveGuidedCorrections() {
      try { global.localStorage?.setItem(this.guidanceStorageKey,JSON.stringify(this.guidedCorrections||{})); } catch (_) {}
    }

    bindGuidanceTools() {
      document.querySelectorAll?.("[data-forge-interaction]").forEach(button=>button.addEventListener("click",()=>this.setInteractionMode(button.dataset.forgeInteraction)));
      byId("imageForgeResetGuidance")?.addEventListener("click",()=>this.resetActiveGuidance());
      byId("imageForgeTeach")?.addEventListener("click",()=>this.teachCorrections());
      byId("imageForgeRollbackLearning")?.addEventListener("click",()=>this.rollbackPermanentLearning());
      byId("imageForgeLearningGood")?.addEventListener("click",()=>this.recordOwnerLearningVerdict("good"));
      byId("imageForgeLearningNeedsWork")?.addEventListener("click",()=>this.recordOwnerLearningVerdict("needs-work"));
      byId("imageForgeInspect3D")?.addEventListener("click",()=>this.inspect3D());
      byId("imageForgeInspect3DFooter")?.addEventListener("click",()=>this.inspect3D());
      byId("imageForgeEvidenceUpdate")?.addEventListener("click",()=>this.updateSelectedEvidencePoint());
      byId("imageForgeEvidenceDelete")?.addEventListener("click",()=>this.deleteSelectedEvidencePoint());
      byId("imageForgeEvidencePointList")?.addEventListener("click",event=>{const button=event.target?.closest?.("[data-evidence-point-id]");if(button)this.selectEvidencePoint(button.dataset.evidencePointId);});
      byId("imageForgeConnectionList")?.addEventListener("click",event=>{const button=event.target?.closest?.("[data-connection-id]");if(button)this.selectConnection(button.dataset.connectionId);});
      byId("imageForgeConnectionFront")?.addEventListener("click",()=>this.activateConnectionView("front"));
      byId("imageForgeConnectionBack")?.addEventListener("click",()=>this.activateConnectionView("back"));
      byId("imageForgeConnectionLabelMissing")?.addEventListener("click",()=>this.labelMissingConnectionPart());
      byId("imageForgeConnectionDelete")?.addEventListener("click",()=>this.deleteActiveConnectionPoint());
      for(const view of VIEW_KEYS){
        const cap=view[0].toUpperCase()+view.slice(1),canvas=byId(`image${cap}Canvas`),wrap=canvas?.parentElement;if(!canvas||!wrap)continue;
        let frame=wrap.querySelector(".imageTransformFrame");
        if(!frame){
          frame=document.createElement("div");frame.className="imageTransformFrame";frame.dataset.transformView=view;
          frame.innerHTML='<button class="imageTransformMoveSurface" data-transform-handle="move" type="button" aria-label="Move reference"></button><span class="imageTransformRotateStem"></span><button class="imageTransformHandle" data-transform-handle="rotate" type="button" aria-label="Rotate reference"></button><button class="imageTransformHandle" data-transform-handle="nw" type="button" aria-label="Resize from top left"></button><button class="imageTransformHandle" data-transform-handle="ne" type="button" aria-label="Resize from top right"></button><button class="imageTransformHandle" data-transform-handle="sw" type="button" aria-label="Resize from bottom left"></button><button class="imageTransformHandle" data-transform-handle="se" type="button" aria-label="Resize from bottom right"></button>';
          wrap.appendChild(frame);
          frame.querySelectorAll("[data-transform-handle]").forEach(handle=>handle.addEventListener("pointerdown",event=>this.startReferenceGesture(view,handle.dataset.transformHandle,event)));
        }
      }
      this.syncInteractionUi();
    }

    setInteractionMode(mode) {
      if(!["mask","transform","anchors","identify","connections"].includes(mode))return;
      this.interactionMode=mode;this.syncInteractionUi();
      const instructions={mask:"Mask Brush paints object/background evidence.",transform:"Free Transform: drag inside the frame to move, drag corners to resize, or drag the round top handle to rotate.",anchors:"Move Yellow Anchors: drag named structural points to their correct visible locations, then choose TEACH + REANALYZE.",identify:"Add + Label Points: choose a component and axis role, click to add, drag to move, then TEACH + REANALYZE. Side reads depth/height; Top reads width/depth.",connections:"Confirm Connections: select an exact failed link, then place its visible exterior joint in Front and Back. This is owner proof, not an AI-detected body joint."};
      this.notify(instructions[mode]);
    }

    syncInteractionUi() {
      document.querySelectorAll?.("[data-forge-interaction]").forEach(button=>button.classList.toggle("active",button.dataset.forgeInteraction===this.interactionMode));
      for(const view of VIEW_KEYS){
        const card=document.querySelector?.(`[data-image-view-card="${view}"]`),wrap=card?.querySelector?.(".imageViewCanvasWrap");if(!wrap)continue;
        wrap.classList.toggle("transform-tool",this.interactionMode==="transform"&&view===this.activeView);
        wrap.classList.toggle("anchor-tool",this.interactionMode==="anchors"&&view===this.activeView);
        wrap.classList.toggle("identify-tool",this.interactionMode==="identify"&&view===this.activeView);
        wrap.classList.toggle("connection-tool",this.interactionMode==="connections"&&view===this.activeView&&["front","back"].includes(view));
        this.syncTransformFrame(view);
      }
      byId("imageForgeIdentifyEditor")?.classList.toggle("active",this.interactionMode==="identify");
      byId("imageForgeConnectionEditor")?.classList.toggle("active",this.interactionMode==="connections");
      this.renderEvidenceEditor();
      this.renderConnectionEditor();
      this.renderGuidanceState();
    }

    syncTransformFrame(view) {
      const cap=view[0].toUpperCase()+view.slice(1),canvas=byId(`image${cap}Canvas`),wrap=canvas?.parentElement,frame=wrap?.querySelector?.(".imageTransformFrame");
      if(!canvas||!wrap||!frame)return;
      const source=this.sources[view];frame.classList.toggle("active",Boolean(source&&this.interactionMode==="transform"&&view===this.activeView));
      if(!source||!frame.classList.contains("active"))return;
      const apply=()=>{
        const width=canvas.offsetWidth||canvas.getBoundingClientRect().width,height=canvas.offsetHeight||canvas.getBoundingClientRect().height;
        if(!(width>0&&height>0))return;
        frame.style.left=`${canvas.offsetLeft}px`;frame.style.top=`${canvas.offsetTop}px`;frame.style.width=`${width}px`;frame.style.height=`${height}px`;frame.style.transform=canvas.style.transform||"none";frame.style.transformOrigin=canvas.style.transformOrigin||"center center";
      };
      if(typeof global.requestAnimationFrame==="function")global.requestAnimationFrame(apply);else apply();
    }

    startReferenceGesture(view,kind,event) {
      const source=this.sources[view],engine=structuralEngine();if(!source||!engine||event.button!==0)return;
      this.setActiveView(view);
      const cap=view[0].toUpperCase()+view.slice(1),canvas=byId(`image${cap}Canvas`);if(!canvas)return;
      const rect=canvas.getBoundingClientRect(),current=engine.sanitizeTransform(source.referenceTransform),center={x:rect.left+rect.width/2,y:rect.top+rect.height/2};
      this.referenceGesture={view,kind,startX:event.clientX,startY:event.clientY,startAngle:Math.atan2(event.clientY-center.y,event.clientX-center.x),center,current,baseWidth:Math.max(1,(canvas.offsetWidth||rect.width)),baseHeight:Math.max(1,(canvas.offsetHeight||rect.height)),target:event.currentTarget};
      try{event.currentTarget.setPointerCapture(event.pointerId);}catch(_){}
      const move=moveEvent=>this.moveReferenceGesture(moveEvent),up=upEvent=>{global.removeEventListener?.("pointermove",move);this.endReferenceGesture(upEvent);};
      this.referenceGesture.move=move;global.addEventListener?.("pointermove",move);global.addEventListener?.("pointerup",up,{once:true});event.preventDefault();event.stopPropagation();
    }

    moveReferenceGesture(event) {
      const gesture=this.referenceGesture,engine=structuralEngine();if(!gesture||!engine)return;
      const source=this.sources[gesture.view];if(!source)return;
      const dx=event.clientX-gesture.startX,dy=event.clientY-gesture.startY,patch={};
      if(gesture.kind==="move"){
        patch.translateX=gesture.current.translateX+dx/gesture.baseWidth;patch.translateY=gesture.current.translateY+dy/gesture.baseHeight;
      }else if(gesture.kind==="rotate"){
        const angle=Math.atan2(event.clientY-gesture.center.y,event.clientX-gesture.center.x);
        patch.rotateDeg=gesture.current.rotateDeg+(angle-gesture.startAngle)*180/Math.PI;
      }else{
        const widthFactor=Math.max(.08,Math.abs(event.clientX-gesture.center.x)*2/Math.max(1,gesture.baseWidth*gesture.current.scaleX));
        const heightFactor=Math.max(.08,Math.abs(event.clientY-gesture.center.y)*2/Math.max(1,gesture.baseHeight*gesture.current.scaleY));
        if(gesture.current.lockAspect){const factor=Math.max(widthFactor,heightFactor);patch.scaleX=gesture.current.scaleX*factor;patch.scaleY=gesture.current.scaleY*factor;}
        else{patch.scaleX=gesture.current.scaleX*widthFactor;patch.scaleY=gesture.current.scaleY*heightFactor;}
      }
      source.referenceTransform=engine.sanitizeTransform({...gesture.current,...patch});source.guidanceDirty=true;
      this.renderSource(gesture.view);this.syncReferenceEditor();this.renderGuidanceState();event.preventDefault();
    }

    endReferenceGesture(event) {
      const gesture=this.referenceGesture;if(!gesture)return;this.referenceGesture=null;
      try{gesture.target?.releasePointerCapture?.(event?.pointerId);}catch(_){}
      this.commitReferenceEdit();const source=this.sources[gesture.view];if(source)source.guidanceDirty=true;
      this.pushHistory();this.renderGuidanceState();
    }

    editableLandmarks(view) {
      const source=this.sources[view];if(!source)return{};
      const analysis=this.intelligentAnalyses[view],base=analysis?.image_landmarks||landmarkAuthorityForView(view,source)||{};
      return {...base,...(source.manualLandmarks||{})};
    }

    canvasPoint(event,canvas) {
      const width=Math.max(1,canvas.offsetWidth||canvas.getBoundingClientRect().width),height=Math.max(1,canvas.offsetHeight||canvas.getBoundingClientRect().height);
      let x=Number(event.offsetX),y=Number(event.offsetY);
      if(!Number.isFinite(x)||!Number.isFinite(y)){const rect=canvas.getBoundingClientRect();x=(event.clientX-rect.left)/Math.max(1,rect.width)*width;y=(event.clientY-rect.top)/Math.max(1,rect.height)*height;}
      return [clamp(x/width,0,1),clamp(y/height,0,1)];
    }

    startAnchorGesture(view,event) {
      const source=this.sources[view];if(!source)return;
      this.setActiveView(view);const canvas=event.currentTarget,point=this.canvasPoint(event,canvas),landmarks=this.editableLandmarks(view);
      let nearest=null,distance=Infinity;for(const [key,value] of Object.entries(landmarks)){if(!Array.isArray(value))continue;const d=Math.hypot(value[0]-point[0],value[1]-point[1]);if(d<distance){nearest=key;distance=d;}}
      const threshold=24/Math.max(120,Math.min(canvas.offsetWidth||canvas.width,canvas.offsetHeight||canvas.height));
      if(!nearest||distance>threshold)return this.notify("Drag directly on a yellow anchor. Turn on LABELS if you need its structural name.",true);
      source.autoLandmarks={...(source.autoLandmarks||{})};if(!source.autoLandmarks[nearest])source.autoLandmarks[nearest]=[...landmarks[nearest]];
      source.manualLandmarks={...(source.manualLandmarks||{}),[nearest]:[...landmarks[nearest]]};source.guidanceDirty=true;
      this.anchorGesture={view,key:nearest,target:canvas};try{canvas.setPointerCapture(event.pointerId);}catch(_){}event.preventDefault();
    }

    moveAnchorGesture(view,event) {
      const gesture=this.anchorGesture;if(!gesture||gesture.view!==view)return;
      const source=this.sources[view],point=this.canvasPoint(event,event.currentTarget);if(!source)return;
      source.manualLandmarks={...(source.manualLandmarks||{}),[gesture.key]:point};source.guidanceDirty=true;
      this.applyManualAnchor(view,gesture.key,point);this.renderSource(view);this.renderGuidanceState();event.preventDefault();
    }

    endAnchorGesture(view,event) {
      const gesture=this.anchorGesture;if(!gesture||gesture.view!==view)return;this.anchorGesture=null;
      try{event.currentTarget.releasePointerCapture(event.pointerId);}catch(_){}
      this.applyManualAnchor(view,gesture.key,this.sources[view]?.manualLandmarks?.[gesture.key]);
      this.refreshStructuralAudit();this.calibrateReferences(false);this.pushHistory();this.renderAll();
      this.notify(`${view.toUpperCase()} ${gesture.key.replace(/_/g," ")} saved as reversible user correction evidence. Choose TEACH + REANALYZE when the anchors are aligned.`);
    }

    applyManualAnchor(view,key,point) {
      if(!Array.isArray(point))return;const source=this.sources[view],bounds=source?.objectBounds;if(!source||!bounds)return;
      for(const collection of [this.intelligentAnalyses,this.rawIntelligentAnalyses]){
        const analysis=collection?.[view];if(!analysis)continue;
        analysis.image_landmarks={...(analysis.image_landmarks||{}),[key]:[...point]};
        analysis.landmarks={...(analysis.landmarks||{}),[key]:mapPointToObject(point,bounds)};
        analysis.manual_landmark_ids=[...new Set([...(analysis.manual_landmark_ids||[]),key])];
      }
    }

    applyOwnerConnectionAnchor(view,row,point) {
      if(!row||!Array.isArray(point))return false;let applied=false;
      for(const collection of [this.intelligentAnalyses,this.rawIntelligentAnalyses]){const analysis=collection?.[view];if(!analysis)continue;applied=Boolean(structuralEngine()?.applyOwnerConnectionPoint?.(analysis,this.sources[view],row,point))||applied;}
      return applied;
    }

    evidenceSelectionFromUi() {
      const selected=String(byId("imageForgeEvidenceComponent")?.value||"whole-object"),custom=String(byId("imageForgeEvidenceLabel")?.value||"").trim();
      if(selected==="custom"&&!custom)return null;
      const componentId=selected==="custom"?cleanEvidenceId(custom):selected;
      const label=custom||OWNER_EVIDENCE_COMPONENTS.find(row=>row[0]===selected)?.[1]||componentId.replace(/-/g," ");
      const role=OWNER_EVIDENCE_ROLES.has(String(byId("imageForgeEvidenceRole")?.value||""))?String(byId("imageForgeEvidenceRole").value):"center";
      return{componentId,label:String(label),role};
    }

    markEvidenceChanged(source) {
      if(!source)return;source.guidanceDirty=true;source.guidanceLearnedAt=null;source.evidencePending=true;this.analysisReady=false;this.renderGuidanceState();this.renderButtons();
    }

    selectEvidencePoint(id) {
      const source=this.sources[this.activeView],point=cleanManualEvidencePoints(source?.manualEvidencePoints,this.activeView).find(item=>item.id===id);if(!source||!point)return;
      this.selectedEvidencePointId=point.id;
      const known=OWNER_EVIDENCE_COMPONENTS.some(row=>row[0]===point.component_id&&row[0]!=="custom");
      if(byId("imageForgeEvidenceComponent"))byId("imageForgeEvidenceComponent").value=known?point.component_id:"custom";
      if(byId("imageForgeEvidenceLabel"))byId("imageForgeEvidenceLabel").value=known?"":point.label;
      if(byId("imageForgeEvidenceRole"))byId("imageForgeEvidenceRole").value=point.role;
      this.renderEvidenceEditor();this.renderSource(this.activeView);
    }

    startEvidencePointGesture(view,event) {
      const source=this.sources[view];if(!source)return;
      this.setActiveView(view);const canvas=event.currentTarget,at=this.canvasPoint(event,canvas),points=cleanManualEvidencePoints(source.manualEvidencePoints,view);
      let nearest=null,distance=Infinity;for(const point of points){const d=Math.hypot(point.point[0]-at[0],point.point[1]-at[1]);if(d<distance){nearest=point;distance=d;}}
      const threshold=24/Math.max(120,Math.min(canvas.offsetWidth||canvas.width,canvas.offsetHeight||canvas.height));
      let active=nearest&&distance<=threshold?nearest:null;
      if(!active){
        const selection=this.evidenceSelectionFromUi();if(!selection)return this.notify("Enter a custom component label before placing its point.",true);
        const id=`owner-${selection.componentId}-${selection.role}-${Date.now().toString(36)}`;
        const duplicate=points.find(point=>point.component_id===selection.componentId&&point.role===selection.role);
        if(duplicate){duplicate.point=at;duplicate.label=selection.label;active=duplicate;}
        else{active={id,view,component_id:selection.componentId,label:selection.label,role:selection.role,point:at,owner_confirmed:true,truth_state:"user-confirmed-correction-evidence"};points.push(active);}
        source.manualEvidencePoints=points;
      }
      this.selectedEvidencePointId=active.id;this.evidencePointGesture={view,id:active.id,target:canvas};this.markEvidenceChanged(source);this.selectEvidencePoint(active.id);
      try{canvas.setPointerCapture(event.pointerId);}catch(_){}this.renderSource(view);this.renderEvidenceEditor();event.preventDefault();
    }

    moveEvidencePointGesture(view,event) {
      const gesture=this.evidencePointGesture;if(!gesture||gesture.view!==view)return;const source=this.sources[view];if(!source)return;
      const points=cleanManualEvidencePoints(source.manualEvidencePoints,view),point=points.find(item=>item.id===gesture.id);if(!point)return;
      point.point=this.canvasPoint(event,event.currentTarget);source.manualEvidencePoints=points;this.markEvidenceChanged(source);this.renderSource(view);this.renderEvidenceEditor();event.preventDefault();
    }

    endEvidencePointGesture(view,event) {
      const gesture=this.evidencePointGesture;if(!gesture||gesture.view!==view)return;this.evidencePointGesture=null;
      try{event.currentTarget.releasePointerCapture(event.pointerId);}catch(_){}
      this.pushHistory();this.calibrateReferences(false);this.renderAll();
      const point=cleanManualEvidencePoints(this.sources[view]?.manualEvidencePoints,view).find(item=>item.id===gesture.id);
      this.notify(`${view.toUpperCase()} ${point?.label||"component"} · ${String(point?.role||"point").replace(/_/g," ")} saved as reversible owner-confirmed evidence. Add the remaining axis edges, then choose TEACH + REANALYZE.`);
    }

    updateSelectedEvidencePoint() {
      const source=this.sources[this.activeView],selection=this.evidenceSelectionFromUi();if(!source||!this.selectedEvidencePointId)return this.notify("Select an owner-labeled point first.",true);if(!selection)return this.notify("Enter a custom component label before updating the point.",true);
      let points=cleanManualEvidencePoints(source.manualEvidencePoints,this.activeView),point=points.find(item=>item.id===this.selectedEvidencePointId);if(!point)return;
      points=points.filter(item=>item.id===point.id||item.component_id!==selection.componentId||item.role!==selection.role);
      point.component_id=selection.componentId;point.label=selection.label;point.role=selection.role;source.manualEvidencePoints=points;this.markEvidenceChanged(source);this.pushHistory();this.renderAll();
      this.notify(`Selected point relabeled as ${selection.label} · ${selection.role.replace(/_/g," ")}.`);
    }

    deleteSelectedEvidencePoint() {
      const source=this.sources[this.activeView];if(!source||!this.selectedEvidencePointId)return this.notify("Select an owner-labeled point first.",true);
      const before=cleanManualEvidencePoints(source.manualEvidencePoints,this.activeView),removed=before.find(item=>item.id===this.selectedEvidencePointId);source.manualEvidencePoints=before.filter(item=>item.id!==this.selectedEvidencePointId);this.selectedEvidencePointId=null;this.markEvidenceChanged(source);this.pushHistory();this.calibrateReferences(false);this.renderAll();
      this.notify(`${removed?.label||"Owner-labeled point"} correction removed. Original reference pixels remain untouched.`);
    }

    renderEvidenceEditor() {
      const source=this.sources[this.activeView],axis=evidenceAxisLabels(this.activeView),points=cleanManualEvidencePoints(source?.manualEvidencePoints,this.activeView),axisEl=byId("imageForgeEvidenceAxis"),summary=byId("imageForgeEvidenceSummary"),list=byId("imageForgeEvidencePointList");
      if(this.selectedEvidencePointId&&!points.some(point=>point.id===this.selectedEvidencePointId))this.selectedEvidencePointId=null;
      if(axisEl)axisEl.textContent=`${this.activeView.toUpperCase()} · HORIZONTAL = ${axis.x} · VERTICAL = ${axis.y}`;
      const groups=ownerEvidenceGroups(source,this.activeView),complete=[];
      for(const [id,rows] of groups){const roles=new Set(rows.map(item=>item.role));const x=roles.has("x_min")&&roles.has("x_max"),y=roles.has("y_min")&&roles.has("y_max");complete.push(`${rows[0]?.label||id}: ${x?"H✓":"H—"} ${y?"V✓":"V—"}`);}
      if(summary)summary.textContent=points.length?`${points.length} user-confirmed point${points.length===1?"":"s"}. ${complete.join(" · ")} · Side H is depth; Top H/V are width/depth. TEACH + REANALYZE persists and applies them.`:"Choose a component and point role, then click its visible location. Four edge points define a complete box; Side and Top axis meanings are shown here.";
      if(list)list.innerHTML=points.length?points.map(point=>`<button type="button" data-evidence-point-id="${esc(point.id)}" class="${point.id===this.selectedEvidencePointId?"selected":""}">${esc(point.label)} · ${esc(point.role.replace(/_/g," "))}</button>`).join(""):'<span class="forgeEmptyList">No owner-labeled points in this active reference.</span>';
      if(byId("imageForgeEvidenceUpdate"))byId("imageForgeEvidenceUpdate").disabled=!this.selectedEvidencePointId;
      if(byId("imageForgeEvidenceDelete"))byId("imageForgeEvidenceDelete").disabled=!this.selectedEvidencePointId;
    }

    connectionRows() {
      return Array.isArray(this.structuralAudit?.connections)?this.structuralAudit.connections:[];
    }

    selectedConnection() {
      const engine=structuralEngine(),rows=this.connectionRows();
      return rows.find(row=>row.id===this.selectedConnectionId)||engine?.CONNECTION_GRAPH?.find(row=>row.id===this.selectedConnectionId)||null;
    }

    selectConnection(id) {
      const engine=structuralEngine(),row=this.connectionRows().find(item=>item.id===id)||engine?.CONNECTION_GRAPH?.find(item=>item.id===id);if(!row)return;
      this.selectedConnectionId=row.id;this.renderConnectionEditor();VIEW_KEYS.forEach(view=>this.renderSource(view));
    }

    activateConnectionView(view) {
      if(!["front","back"].includes(view))return;
      if(!this.selectedConnectionId){const first=this.connectionRows().find(row=>!row.passed);if(first)this.selectedConnectionId=first.id;}
      if(!this.selectedConnectionId)return this.notify("Run Analyze Structure, then select one failed connection before placing its Front/Back joint.",true);
      this.setActiveView(view);this.setInteractionMode("connections");
      this.notify(`${view.toUpperCase()} is active. Click the true ${String(this.selectedConnection()?.joint||"connection").replace(/-/g," ")} location; drag it to refine placement.`);
    }

    labelMissingConnectionPart() {
      const row=this.selectedConnection();if(!row)return this.notify("Select a failed connection first.",true);
      const missing=Object.entries(row.missing_semantic_components||{}).flatMap(([view,parts])=>(parts||[]).map(component=>({view,component})));
      if(!missing.length)return this.notify("Both component identities exist. Use PLACE / MOVE FRONT JOINT and PLACE / MOVE BACK JOINT to correct this connection.");
      const preferred=missing.find(item=>item.view===this.activeView)||missing[0],select=byId("imageForgeEvidenceComponent");
      this.setActiveView(preferred.view);if(select&&OWNER_EVIDENCE_COMPONENTS.some(option=>option[0]===preferred.component))select.value=preferred.component;
      if(byId("imageForgeEvidenceRole"))byId("imageForgeEvidenceRole").value="x_min";
      this.setInteractionMode("identify");
      this.notify(`${preferred.view.toUpperCase()} is missing ${preferred.component.replace(/-/g," ")}. Add all four edge roles for that exterior component, then return to CONFIRM CONNECTIONS.`);
    }

    connectionLandmarkKey(row=this.selectedConnection()) {
      return row&&structuralEngine()?.jointLandmarkKey?.(row)||"";
    }

    startConnectionPointGesture(view,event) {
      if(!["front","back"].includes(view))return this.notify("Connection proof is placed only in FRONT and BACK. Side/Top remain shape evidence.",true);
      const source=this.sources[view],row=this.selectedConnection();if(!source)return;if(!row)return this.notify("Select a failed connection before placing a joint.",true);
      this.setActiveView(view);const key=this.connectionLandmarkKey(row),point=this.canvasPoint(event,event.currentTarget);if(!key)return;
      source.manualLandmarks={...(source.manualLandmarks||{}),[key]:point};source.ownerConnectionKeys=[...new Set([...(source.ownerConnectionKeys||[]),key])];source.ownerConnectionTruthState="user-confirmed-connection-point";
      this.applyOwnerConnectionAnchor(view,row,point);this.connectionPointGesture={view,key,connectionId:row.id,target:event.currentTarget};this.markEvidenceChanged(source);
      try{event.currentTarget.setPointerCapture(event.pointerId);}catch(_){}this.refreshStructuralAudit();this.renderAll();event.preventDefault();
    }

    moveConnectionPointGesture(view,event) {
      const gesture=this.connectionPointGesture;if(!gesture||gesture.view!==view)return;const source=this.sources[view];if(!source)return;
      const point=this.canvasPoint(event,event.currentTarget),row=this.connectionRows().find(item=>item.id===gesture.connectionId)||this.selectedConnection();source.manualLandmarks={...(source.manualLandmarks||{}),[gesture.key]:point};this.applyOwnerConnectionAnchor(view,row,point);this.markEvidenceChanged(source);this.refreshStructuralAudit();this.renderSource(view);this.renderConnectionEditor();event.preventDefault();
    }

    endConnectionPointGesture(view,event) {
      const gesture=this.connectionPointGesture;if(!gesture||gesture.view!==view)return;this.connectionPointGesture=null;
      try{event.currentTarget.releasePointerCapture(event.pointerId);}catch(_){}
      const selectedRow=this.connectionRows().find(item=>item.id===gesture.connectionId)||this.selectedConnection();this.applyOwnerConnectionAnchor(view,selectedRow,this.sources[view]?.manualLandmarks?.[gesture.key]);this.refreshStructuralAudit();this.pushHistory();this.renderAll();
      const row=this.connectionRows().find(item=>item.id===gesture.connectionId),front=Boolean(this.sources.front?.manualLandmarks?.[gesture.key]),back=Boolean(this.sources.back?.manualLandmarks?.[gesture.key]);
      this.notify(`${view.toUpperCase()} owner connection point saved for ${row?.parent||"parent"} → ${row?.child||"child"}. ${front&&back?(row?.passed?"Front/Back proof now agrees; choose TEACH + REANALYZE to make it permanent.":"Both views are marked, but their joint positions still disagree or a component is missing. Review the exact reason shown in Confirm Connections."):"Place the same true joint in the other primary view."}`);
    }

    deleteActiveConnectionPoint() {
      const row=this.selectedConnection(),view=this.activeView;if(!row||!["front","back"].includes(view))return this.notify("Select a connection and make FRONT or BACK active first.",true);
      const source=this.sources[view],key=this.connectionLandmarkKey(row);if(!source||!Object.prototype.hasOwnProperty.call(source.manualLandmarks||{},key))return this.notify(`${view.toUpperCase()} has no owner connection point for this link.`,true);
      const manual={...(source.manualLandmarks||{})};delete manual[key];source.manualLandmarks=manual;source.ownerConnectionKeys=(source.ownerConnectionKeys||[]).filter(item=>item!==key);
      for(const collection of [this.intelligentAnalyses,this.rawIntelligentAnalyses]){const analysis=collection?.[view];if(!analysis)continue;analysis.manual_landmark_ids=(analysis.manual_landmark_ids||[]).filter(item=>item!==key);const fallback=source.autoLandmarks?.[key];if(Array.isArray(fallback)){analysis.image_landmarks={...(analysis.image_landmarks||{}),[key]:fallback};if(analysis.object_bounds)analysis.landmarks={...(analysis.landmarks||{}),[key]:mapPointToObject(fallback,analysis.object_bounds)};}else{if(analysis.image_landmarks)delete analysis.image_landmarks[key];if(analysis.landmarks)delete analysis.landmarks[key];}}
      this.markEvidenceChanged(source);this.refreshStructuralAudit();this.pushHistory();this.renderAll();this.notify(`${view.toUpperCase()} owner connection point removed. The AI result was not rewritten as user evidence.`);
    }

    renderConnectionEditor() {
      const list=byId("imageForgeConnectionList"),title=byId("imageForgeConnectionTitle"),detail=byId("imageForgeConnectionDetail"),rows=this.connectionRows(),failed=rows.filter(row=>!row.passed),engine=structuralEngine();
      if(!list||!title||!detail)return;
      if(!rows.length){list.innerHTML='<span class="forgeEmptyList">Run Analyze Structure to inspect all 21 parent/child links.</span>';title.textContent="NO CONNECTION AUDIT YET";detail.textContent="After analysis, every failed link and exact reason will appear here.";return;}
      if(!failed.length){this.selectedConnectionId=null;list.innerHTML='<span class="forgeEmptyList">21/21 CONNECTIONS PASS · no owner override is needed.</span>';title.textContent="CONNECTION GRAPH PASSED";detail.textContent="Every Front/Back exterior-shell connection agrees. Side/Top remain width/depth shape constraints.";return;}
      if(!failed.some(row=>row.id===this.selectedConnectionId))this.selectedConnectionId=failed[0].id;
      list.innerHTML=failed.map(row=>{const key=engine?.jointLandmarkKey?.(row)||"",front=Boolean(this.sources.front?.manualLandmarks?.[key]),back=Boolean(this.sources.back?.manualLandmarks?.[key]),reason=(row.failure_reasons||[]).join("; ")||"connection evidence incomplete";return `<button type="button" data-connection-id="${esc(row.id)}" class="${row.id===this.selectedConnectionId?"selected":""}"><span><strong>${esc(row.parent.replace(/-/g," "))} → ${esc(row.child.replace(/-/g," "))}</strong><small>${esc(reason)}</small></span><i>FRONT ${front?"✓":"—"} · BACK ${back?"✓":"—"}</i></button>`;}).join("");
      const row=failed.find(item=>item.id===this.selectedConnectionId),key=engine?.jointLandmarkKey?.(row)||"",front=Boolean(this.sources.front?.manualLandmarks?.[key]),back=Boolean(this.sources.back?.manualLandmarks?.[key]),missing=Object.entries(row?.missing_semantic_components||{}).filter(([,parts])=>parts?.length).map(([view,parts])=>`${view.toUpperCase()}: ${parts.join(" + ")}`).join(" · "),residual=Number.isFinite(Number(row?.cross_view_residual))?Number(row.cross_view_residual).toFixed(4):"not available";
      title.textContent=`${String(row.parent).replace(/-/g," ").toUpperCase()} → ${String(row.child).replace(/-/g," ").toUpperCase()} · ${String(row.joint).replace(/-/g," ").toUpperCase()}`;
      detail.textContent=`WHY BLOCKED: ${(row.failure_reasons||[]).join("; ")||"connection evidence incomplete"}. OWNER POINTS: Front ${front?"PLACED":"MISSING"}; Back ${back?"PLACED":"MISSING"}. Front/Back shared-axis residual: ${residual} (limit ${Number(row.residual_tolerance||0).toFixed(4)}).${missing?` Missing component identity: ${missing}.`:""} Place the visible exterior joint—not an imagined body joint—in both primary views.`;
      byId("imageForgeConnectionFront")&&(byId("imageForgeConnectionFront").disabled=!this.sources.front);byId("imageForgeConnectionBack")&&(byId("imageForgeConnectionBack").disabled=!this.sources.back);byId("imageForgeConnectionLabelMissing")&&(byId("imageForgeConnectionLabelMissing").disabled=!missing);byId("imageForgeConnectionDelete")&&(byId("imageForgeConnectionDelete").disabled=!["front","back"].includes(this.activeView)||!Boolean(this.sources[this.activeView]?.manualLandmarks?.[key]));
    }

    correctionCounts() {
      let transformed=0,anchors=0,evidencePoints=0,learned=0,pending=0;
      for(const view of VIEW_KEYS){const source=this.sources[view];if(!source)continue;const t=this.referenceTransform(view);if(Math.abs(t.translateX)>.0005||Math.abs(t.translateY)>.0005||Math.abs(t.scaleX-1)>.0005||Math.abs(t.scaleY-1)>.0005||Math.abs(t.rotateDeg)>.05||t.flipX)transformed+=1;anchors+=Object.keys(source.manualLandmarks||{}).length;evidencePoints+=cleanManualEvidencePoints(source.manualEvidencePoints,view).length;if(source.guidanceLearnedAt)learned+=1;if(source.guidanceDirty||source.evidencePending)pending+=1;}
      return{transformed,anchors,evidencePoints,learned,pending,total:transformed+anchors+evidencePoints};
    }

    renderGuidanceState() {
      const el=byId("imageForgeGuidanceState");if(!el)return;const counts=this.correctionCounts(),source=this.sources[this.activeView];
      const state=counts.total?`${counts.evidencePoints} LABELED POINTS · ${counts.anchors} MANUAL ANCHORS · ${counts.transformed} TRANSFORMED VIEWS`:"NO USER CORRECTIONS";
      const learned=counts.learned?` Saved correction evidence is active for ${counts.learned} matching reference${counts.learned===1?"":"s"}.`:"";
      el.innerHTML=`<strong>${esc(state)}</strong><span>${counts.total?"Corrections constrain deterministic registration and are included in the next Sentra analysis context.":"Move/resize a reference, drag named anchors, or add component-labeled extent points, then teach the active project."}${esc(learned)} User evidence is stored permanently in Continuum; it does not claim remote Sentra model-weight training.</span>`;
      byId("imageForgeResetGuidance")&&(byId("imageForgeResetGuidance").disabled=!source||(!Object.keys(source.manualLandmarks||{}).length&&!cleanManualEvidencePoints(source.manualEvidencePoints,this.activeView).length&&this.referenceTransform(this.activeView).translateX===0&&this.referenceTransform(this.activeView).translateY===0&&this.referenceTransform(this.activeView).scaleX===1&&this.referenceTransform(this.activeView).scaleY===1&&this.referenceTransform(this.activeView).rotateDeg===0&&!this.referenceTransform(this.activeView).flipX));
      byId("imageForgeTeach")&&(byId("imageForgeTeach").disabled=!counts.total||this.intelligentBusy);
      byId("imageForgeRollbackLearning")&&(byId("imageForgeRollbackLearning").disabled=Number(this.permanentLearning?.model_version||0)<=0||this.intelligentBusy);
      for(const id of ["imageForgeLearningGood","imageForgeLearningNeedsWork"]){const button=byId(id);if(button)button.disabled=!this.lastLearningRecordId||this.intelligentBusy;}
    }

    restoreGuidanceForSource(source) {
      const signature=sourceCorrectionSignature(source),permanent=this.permanentLearning?.exact?.[signature],saved=permanent?{referenceTransform:permanent.reference_transform,manualLandmarks:permanent.manual_landmarks,manualEvidencePoints:permanent.manual_evidence_points,learned_at:permanent.learned_at}:this.guidedCorrections?.[signature];if(!saved)return false;const engine=structuralEngine();
      if(saved.referenceTransform&&engine){source.referenceTransform=engine.sanitizeTransform(saved.referenceTransform);source.referenceHistory=engine.createEditorHistory(source.referenceTransform);}
      source.manualLandmarks=JSON.parse(JSON.stringify(saved.manualLandmarks||{}));source.manualEvidencePoints=cleanManualEvidencePoints(saved.manualEvidencePoints||[],source.view);source.guidanceLearnedAt=saved.learned_at||null;source.guidanceDirty=false;source.evidencePending=false;source.guidancePermanent=Boolean(permanent);return true;
    }

    resetActiveGuidance() {
      const source=this.sources[this.activeView],engine=structuralEngine();if(!source||!engine)return;
      source.referenceTransform=engine.sanitizeTransform({});source.referenceHistory=engine.createEditorHistory(source.referenceTransform);source.manualLandmarks={};source.manualEvidencePoints=[];source.guidanceLearnedAt=null;source.guidanceDirty=false;source.evidencePending=false;this.selectedEvidencePointId=null;
      delete this.guidedCorrections[sourceCorrectionSignature(source)];this.saveGuidedCorrections();
      this.clearIntelligentAnalysis();this.calibrateReferences(false);this.pushHistory();this.renderAll();
      this.notify(`${this.activeView.toUpperCase()} transform, manual anchors, and owner-labeled evidence points were reset for this active session. The original reference pixels remain untouched; use ROLLBACK LAST LEARN if you also need to remove the latest permanent learning version.`);
    }

    async teachCorrections() {
      const counts=this.correctionCounts();if(!counts.total)return this.notify("Make at least one reference transform, manual anchor, or owner-labeled point correction before teaching the project.",true);
      const learnedAt=new Date().toISOString();
      for(const view of VIEW_KEYS){const source=this.sources[view];if(!source)continue;const hasAnchors=Object.keys(source.manualLandmarks||{}).length,manualEvidencePoints=cleanManualEvidencePoints(source.manualEvidencePoints,view),t=this.referenceTransform(view),hasTransform=Math.abs(t.translateX)>.0005||Math.abs(t.translateY)>.0005||Math.abs(t.scaleX-1)>.0005||Math.abs(t.scaleY-1)>.0005||Math.abs(t.rotateDeg)>.05||t.flipX;if(!hasAnchors&&!manualEvidencePoints.length&&!hasTransform)continue;
        source.guidanceLearnedAt=learnedAt;source.guidanceDirty=false;source.evidencePending=false;this.guidedCorrections[sourceCorrectionSignature(source)]={view,referenceTransform:t,manualLandmarks:JSON.parse(JSON.stringify(source.manualLandmarks||{})),manualEvidencePoints:JSON.parse(JSON.stringify(manualEvidencePoints)),learned_at:learnedAt,truth_state:"user-confirmed-correction-evidence",model_weight_training:false};
      }
      this.saveGuidedCorrections();this.renderGuidanceState();
      try {
        const persisted=await this.persistPermanentLearning(counts);
        this.notify(`Permanent Continuum learning model v${Number(persisted?.learning?.model_version||this.permanentLearning?.model_version||0)} saved ${counts.evidencePoints} component-labeled points, ${counts.anchors} manual anchors, and ${counts.transformed} reference transforms on disk. Matching references will reuse them, and the next bounded Sentra analysis receives them as owner-confirmed context.`);
        if(VIEW_KEYS.every(view=>this.sources[view])&&!this.intelligentBusy){this.clearIntelligentAnalysis();await this.analyzeIntelligent();await this.recordPermanentLearningOutcome();}
      } catch(error) {
        this.notify(`Permanent learning did not save: ${error?.message||error}. The correction remains reversible in this browser session, but it was not promoted to the on-disk learning model.`,true);
      }
    }

    bind() {
      this.bindWindowFrame();
      this.bindGuidanceTools();
      byId("imageForgeClose")?.addEventListener("click", () => this.returnToDesign());
      byId("imageForgeReturn")?.addEventListener("click", () => this.returnToDesign());
      byId("imageForgeGenerate")?.addEventListener("click", () => this.generate());
      byId("imageForgeIntelligent")?.addEventListener("click", () => this.analyzeIntelligent());
      byId("imageForgeExportStl")?.addEventListener("click", () => this.exportStl());
      byId("imageForgeExportProject")?.addEventListener("click", () => this.exportInterpretation());
      byId("imageForgeCommit")?.addEventListener("click", () => this.commitToProject());
      byId("imageForgeUndo")?.addEventListener("click", () => this.undo());
      byId("imageForgeRedo")?.addEventListener("click", () => this.redo());
      byId("imageForgeResetMask")?.addEventListener("click", () => this.resetActiveMask());
      byId("imageForgeAlignViews")?.addEventListener("click", () => this.calibrateReferences(true));
      byId("imageForgeBuild3D")?.addEventListener("click", () => this.buildIntelligent());
      byId("imageForgeEditActive")?.addEventListener("click", () => {
        byId("imageForgeReferenceEditor")?.scrollIntoView({behavior:"smooth",block:"nearest"});
        this.syncReferenceEditor();
      });
      byId("imageForgeReferenceReset")?.addEventListener("click", () => this.resetReferenceEdit());
      byId("imageForgeReferenceUndo")?.addEventListener("click", () => this.undoReferenceEdit());
      byId("imageForgeReferenceRedo")?.addEventListener("click", () => this.redoReferenceEdit());
      byId("imageForgeReferenceFlip")?.addEventListener("click", () => {
        const current=this.referenceTransform(); this.applyReferenceEdit({flipX:!current.flipX},true);
      });
      byId("imageForgeReferenceLockAspect")?.addEventListener("change", event => this.applyReferenceEdit({lockAspect:Boolean(event.target.checked)},true));
      const editFields={imageForgeReferenceScaleX:"scaleX",imageForgeReferenceScaleY:"scaleY",imageForgeReferenceTranslateX:"translateX",imageForgeReferenceTranslateY:"translateY",imageForgeReferenceRotate:"rotateDeg"};
      for(const [id,key] of Object.entries(editFields)){
        const field=byId(id); if(!field)continue;
        field.addEventListener("input",()=>this.applyReferenceEdit({[key]:Number(field.value)},false));
        field.addEventListener("change",()=>this.commitReferenceEdit());
      }
      document.querySelectorAll("[data-forge-display]").forEach(button => button.addEventListener("click", () => {
        const key=button.dataset.forgeDisplay; if(!(key in this.display)) return; this.display[key]=!this.display[key];
        button.classList.toggle("active",this.display[key]); this.renderAll();
      }));
      document.querySelectorAll("[data-image-zoom]").forEach(button => button.addEventListener("click", () => {
        const view=button.dataset.imageView; const source=this.sources[view]; if(!source) return;
        const op=button.dataset.imageZoom; source.viewState=source.viewState||{zoom:1};
        source.viewState.zoom = op === "fit" ? 1 : Math.max(.01,source.viewState.zoom * (op === "in" ? 1.25 : .8));
        this.renderSource(view);
      }));
      document.querySelectorAll("[data-image-focus]").forEach(button => button.addEventListener("click", () => {
        const view=button.dataset.imageFocus;
        this.focusedView = this.focusedView === view ? null : view;
        const grid=document.querySelector(".imageViewGrid.forgeFourView");
        grid?.classList.toggle("focus-view",Boolean(this.focusedView));
        document.querySelectorAll("[data-image-view-card]").forEach(card=>card.classList.toggle("focused",card.dataset.imageViewCard===this.focusedView));
        document.querySelectorAll("[data-image-focus]").forEach(item=>{const active=item.dataset.imageFocus===this.focusedView;item.classList.toggle("active",active);item.textContent=active?"ALL VIEWS":"FOCUS";});
        if(this.focusedView)this.setActiveView(this.focusedView);
        requestAnimationFrame(()=>this.renderAll());
      }));
      byId("imageForgeScaleKnown")?.addEventListener("change", event => {
        this.settings.scaleKnown = Boolean(event.target.checked);
        if (!this.settings.scaleKnown) this.settings.scaleValueMm = 0;
        this.calibrateReferences(false); this.syncFields(); this.renderAll();
      });
      byId("imageForgeScaleAxis")?.addEventListener("change", event => { this.settings.scaleAxis=String(event.target.value||"height"); this.calibrateReferences(false); this.renderAll(); });
      byId("imageForgeScaleValue")?.addEventListener("input", event => { this.settings.scaleValueMm=Math.max(0,Number(event.target.value)||0); this.calibrateReferences(false); this.renderAll(); });
      document.querySelectorAll("[data-image-scope],[data-image-region],[data-image-projection]").forEach(control => control.addEventListener("change", () => {
        const view=control.dataset.imageScope||control.dataset.imageRegion||control.dataset.imageProjection; const source=this.sources[view]; if(!source)return;
        if(control.dataset.imageScope)source.scope=control.value; if(control.dataset.imageRegion)source.region=control.value; if(control.dataset.imageProjection)source.projection=control.value;
        this.calibrateReferences(false); this.renderAll();
      }));
      for (const view of VIEW_KEYS) {
        const input = byId(`image${view[0].toUpperCase()}${view.slice(1)}Input`);
        const choose = byId(`image${view[0].toUpperCase()}${view.slice(1)}Choose`);
        const chooseInner = byId(`image${view[0].toUpperCase()}${view.slice(1)}ChooseInner`);
        choose?.addEventListener("click", () => input?.click());
        chooseInner?.addEventListener("click", () => input?.click());
        input?.addEventListener("change", event => {
          const files = [...(event.target.files || [])];
          if (files.length > 1) this.loadSeveral(files);
          else if (files[0]) this.loadSource(view, files[0]);
          event.target.value = "";
        });
        const canvas = byId(`image${view[0].toUpperCase()}${view.slice(1)}Canvas`);
        canvas?.addEventListener("pointerdown", event => this.handleCanvasPointerDown(view, event));
        canvas?.addEventListener("pointermove", event => this.handleCanvasPointerMove(view, event));
        canvas?.addEventListener("pointerup", event => this.handleCanvasPointerUp(view, event));
        canvas?.addEventListener("pointercancel", event => this.handleCanvasPointerUp(view, event));
        canvas?.addEventListener("click", () => this.setActiveView(view));
      }
      document.querySelectorAll("[data-image-brush]").forEach(button => button.addEventListener("click", () => {
        this.brushMode = button.dataset.imageBrush;
        document.querySelectorAll("[data-image-brush]").forEach(item => item.classList.toggle("active", item === button));
        this.renderStatus();
      }));
      const fields = {
        imageForgeSubjectInterpretation: ["subjectInterpretation", String], imageForgeMode: ["mode", String], imageForgeAssumption: ["assumption", String], imageForgeName: ["name", String], imageForgeWidth: ["widthMm", Number],
        imageForgeHeight: ["heightMm", Number], imageForgeDepth: ["depthMm", Number], imageForgeBase: ["baseMm", Number],
        imageForgeResolution: ["resolution", Number], imageForgeThreshold: ["threshold", Number], imageForgeSmoothing: ["smoothing", Number],
        imageForgeRoundness: ["roundness", Number], imageForgeSideFaces: ["sideFaces", String], imageForgeLines: ["lines", String], imageForgeBrushSize: ["brushSize", Number]
      };
      for (const [id, [key, transform]] of Object.entries(fields)) {
        const element = byId(id);
        element?.addEventListener("input", () => {
          const value = transform(element.value);
          if (key === "brushSize") this.brushSize = Number(value);
          else if (["threshold","smoothing"].includes(key) && this.sources[this.activeView]) this.sources[this.activeView].maskSettings[key] = value;
          else this.settings[key] = value;
          this.updateReadouts();
          if (["threshold", "smoothing"].includes(key)) { this.recomputeMask(this.activeView); this.clearIntelligentAnalysis(); this.calibrateReferences(false); }
          else if (key === "mode") { this.recomputeMasks(); this.clearIntelligentAnalysis(); }
          else if (key === "subjectInterpretation") { this.clearIntelligentAnalysis(); this.notify(value==="exterior_assembly"?"Wearable Armor · Human-Fit Aware is active. Continuum will reason about occupant fit, joint clearance, and articulation, while visible armor pixels and owner corrections remain the only exterior-geometry authority. No occupant mesh is created.":`Subject interpretation changed to ${String(value).replace(/_/g," ")}. Re-analyze the references before Build 3D.`); }
        });
        element?.addEventListener("change", () => {
          this.pushHistory();
          if (this.sources.front && !this.analysisReady && !["threshold","smoothing","brushSize","name"].includes(key)) this.scheduleGenerate();
          if (["widthMm","heightMm","depthMm"].includes(key)) this.calibrateReferences(false);
        });
      }
      const checks = {
        imageForgeInvertMask: "invertMask", imageForgeInvertDepth: "invertDepth", imageForgeCrop: "cropBackground",
        imageForgeLargest: "keepLargest", imageForgePlate: "keepPlate"
      };
      for (const [id, key] of Object.entries(checks)) {
        byId(id)?.addEventListener("change", event => {
          const value=Boolean(event.target.checked);
          if (["invertMask","keepLargest"].includes(key) && this.sources[this.activeView]) this.sources[this.activeView].maskSettings[key]=value;
          else this.settings[key] = value;
          if (["invertMask","keepLargest"].includes(key)) { this.recomputeMask(this.activeView); this.clearIntelligentAnalysis(); } else this.recomputeMasks();
          this.pushHistory();
          this.calibrateReferences(false);
        });
      }
      this.syncFields();
    }

    open() {
      this.active = true;
      const panel = byId("imageForgePanel");
      panel?.classList.remove("forgeWindowMinimized");
      panel?.classList.add("open");
      panel?.setAttribute("aria-hidden", "false");
      this.applyWindowLayout();this.updateWindowButtons();
      if(!this.sourceRestorePromise){
        this.sourceRestorePromise=this.restoreProjectSources().catch(error=>this.notify(error.message||String(error),true)).finally(()=>{this.sourceRestorePromise=null;});
      }
      this.onModeChange({ active: true, generated: this.generated, forge: this });
      this.renderAll();
      this.notify("Image Forge Structural Reconstruction is open. Load Front, Back, Side, and Top; BUILD 3D stays blocked until placement and connection registration reaches 100%.");
    }

    reviewComponent(componentId) {
      const id=String(componentId||"");if(!id)return this.open();const component=this.intelligentAssembly?.components?.find(item=>String(item.id)===id);this.reviewComponentId=id;this.display.segments=true;this.display.labels=true;this.display.guides=true;this.focusedView=null;const panel=byId("imageForgePanel"),grid=panel?.querySelector(".imageViewGrid");grid?.classList.remove("focus-view");document.querySelectorAll("[data-image-view-card]").forEach(card=>card.classList.remove("focused"));document.querySelectorAll("[data-image-focus]").forEach(button=>{button.classList.remove("active");button.textContent="FOCUS";});const views=component?.reprojection_validation?.views||{},preferred=Object.values(views).filter(view=>view?.observed).sort((a,b)=>Number(b.mean_relative_error||0)-Number(a.mean_relative_error||0))[0]?.view||"front";this.setActiveView(VIEW_KEYS.includes(preferred)?preferred:"front");this.setInteractionMode("identify");this.open();if(panel&&!panel.classList.contains("forgeWindowMaximized"))this.setWindowMaximized(true);this.renderAll();const status=String(component?.reprojection_validation?.status||"not yet available").replace(/-/g," ");this.notify(`${component?.label||id} is highlighted across every view where that component was independently identified. Reprojection status: ${status}. The owner-label tool is active so you can add or move component evidence, then TEACH + REANALYZE and rebuild.`);
    }

    returnToDesign() {
      this.active = false;
      const panel = byId("imageForgePanel");
      this.captureWindowLayout();
      panel?.classList.remove("forgeWindowMinimized");
      panel?.classList.remove("open");
      panel?.setAttribute("aria-hidden", "true");
      this.onReturn();
      this.onModeChange({ active: false, generated: false, forge: this });
      this.notify("Returned to the parametric mechanical design. The image-derived draft remains only in this local session.");
    }

    guidancePrompt(view,source) {
      const manual=source?.manualLandmarks||{},ownerPoints=cleanManualEvidencePoints(source?.manualEvidencePoints,view),transform=this.referenceTransform(view),priorIds=source?.learnedPriorIds||[];
      const hasTransform=Math.abs(transform.translateX)>.0005||Math.abs(transform.translateY)>.0005||Math.abs(transform.scaleX-1)>.0005||Math.abs(transform.scaleY-1)>.0005||Math.abs(transform.rotateDeg)>.05||transform.flipX;
      if(!Object.keys(manual).length&&!ownerPoints.length&&!hasTransform&&!priorIds.length)return"";
      const compactManual=Object.fromEntries(Object.entries(manual).map(([key,point])=>[key,[Number(point[0].toFixed(5)),Number(point[1].toFixed(5))]]));
      const compactPoints=ownerPoints.map(item=>({component_id:item.component_id,label:item.label,role:item.role,point:item.point.map(value=>Number(value.toFixed(5))),authority:"owner-confirmed"}));
      return `OWNER CORRECTION EVIDENCE: normalized manual anchors=${JSON.stringify(compactManual)}; owner-labeled component extent points=${JSON.stringify(compactPoints)}; accepted reference transform=${JSON.stringify(transform)}; applied permanent Continuum priors=${JSON.stringify(priorIds)}. Treat owner-placed anchors and labeled extents as fixed registration constraints, including the design-specific human-fit and articulation locations they establish, but preserve their authority label as owner-confirmed rather than claiming they were independently detected. This feedback is from Continuum's permanent local learning model v${Number(this.permanentLearning?.model_version||0)}; it is not a claim that Sentra model weights changed.`;
    }

    reconstructionPrompt(view, source, region = "full", retry = false, confirmation = false) {
      const title = String(this.settings.name || "Continuum reconstruction");
      const role = String(view || "reference").toLowerCase();
      const wearableAssembly=this.settings.subjectInterpretation==="exterior_assembly";
      const interpretationRule=wearableAssembly
        ? "SUBJECT INTERPRETATION IS WEARABLE ARMOR, HUMAN-FIT AWARE. Recognize that a human occupant must fit and articulate inside the armor. Use anatomy only to reason about component names, connection order, expected joint clearance, symmetry, range-of-motion plausibility, and fit. Detect only visible exterior shells, plates, covers, gauntlets, boots, gaps, and connection locations. Never create skin, muscle, bone, a mannequin, an inner torso, inner limbs, or human mesh; never move, stretch, or inflate exterior armor toward an imagined body. Visible pixels and owner-confirmed evidence are the only exterior-geometry authority."
        : this.settings.subjectInterpretation==="product_machine"
          ? "SUBJECT INTERPRETATION IS PRODUCT / MACHINE ASSEMBLY. Detect visible exterior parts and mechanical connections only. Do not assume a human occupant."
          : "SUBJECT INTERPRETATION IS VISIBLE ANATOMICAL FIGURE. Report only anatomy actually visible in the selected reference; hidden internal anatomy remains unknown.";
      const viewerRight=role==="back"?"viewer-right":"viewer-left",viewerLeft=role==="back"?"viewer-left":"viewer-right";
      const regionInstructions = {
        "front-core": "Return ONLY helmet/head shell, neck armor if visible, chest/torso armor, distinct abdomen plates when separable, pelvis armor, and left/right shoulder armor. Do not return hands, forearms, thighs, knees, shins, boots, or feet. Prefer 6 to 10 components; do not collapse the whole torso into one box.",
        "front-right-arm": `This crop is ONLY the labeled RIGHT exterior arm assembly (${viewerRight} in this ${role} view). Return visible right upper-arm armor, right elbow/joint cover, right forearm/gauntlet, right wrist cover if distinct, and exterior right hand shell. Do not infer an arm inside it and do not return torso, left-arm, pelvis, or leg components.`,
        "front-left-arm": `This crop is ONLY the labeled LEFT exterior arm assembly (${viewerLeft} in this ${role} view). Return visible left upper-arm armor, left elbow/joint cover, left forearm/gauntlet, left wrist cover if distinct, and exterior left hand shell. Do not infer an arm inside it and do not return torso, right-arm, pelvis, or leg components.`,
        "front-right-leg": `This crop is ONLY the labeled RIGHT exterior leg assembly (${viewerRight} in this ${role} view). Return separate visible right thigh armor, right knee cover, right shin/lower shell, ankle cover if distinct, and right boot shell. Never create a leg inside it or return a generic 'right leg' component.`,
        "front-left-leg": `This crop is ONLY the labeled LEFT exterior leg assembly (${viewerLeft} in this ${role} view). Return separate visible left thigh armor, left knee cover, left shin/lower shell, ankle cover if distinct, and left boot shell. Right/left labels follow the assembly. Never create a leg inside it or return a generic 'left leg' component.`,
        "front-arms": "Return separate left/right upper-arm armor, elbow covers, forearms/gauntlets, wrists, and hands. This legacy pass is not used by the high-integrity pipeline.",
        "front-legs": "Return separate left/right thighs, knees, shins, ankles, and boots. This legacy pass is not used by the high-integrity pipeline.",
        "depth-map": "Return every visible matching part for depth guidance; do not truncate the component list. Prefer the same stable IDs used in a front view. bbox and depth_ratio are enough; outline may be omitted.",
        full: "Return the major separately visible designed components. Maximum 10 components."
      };
      const schema = region === "depth-map"
        ? '{"view":"side|top","parts":[{"id":"stable-id","label":"name","bbox":[x,y,w,h],"confidence":0.0,"depth_ratio":0.1}]}'
        : '{"view":"front","parts":[{"id":"stable-id","label":"descriptive part name","category":"armor_shell|joint_cover|limb_shell|other","bbox":[x,y,w,h],"confidence":0.0,"depth_ratio":0.1,"layer_index":0}]}' ;
      return [
        "Continuum reconstruction request. The owner explicitly selected this reference image for one-time visual analysis.",
        `Project/object label: ${title}. Reference role: ${role.toUpperCase()}. Analysis pass: ${String(region).toUpperCase()}. Reference scope: ${String(source?.scope||"unknown").toUpperCase()}. Covered region: ${String(source?.region||"whole").toUpperCase()}. Projection: ${String(source?.projection||"unknown").toUpperCase()}.`,
        "Treat the subject as a designed physical object. Do not identify unknown real people or infer personal attributes.",
        interpretationRule,
        "Return ONE COMPACT JSON OBJECT ONLY. No markdown, explanation, code fences, comments, or trailing commas.",
        retry ? "IMPORTANT: the previous response for this region was unusable. Return ONLY the parts array in the required schema, with fewer parts if necessary, and close the JSON object." : "Keep the response short enough to finish the closing braces.",
        confirmation ? "INDEPENDENT CONFIRMATION PASS: inspect the pixels again from scratch. Do not copy an expected part list. Omit every component that is hidden, occluded, cropped out, or not visually separable in this exact view." : "INITIAL VISIBILITY PASS: report only components whose identity and placement are actually visible in this exact image.",
        "Coordinates are normalized 0.0 to 1.0 with origin at top-left.",
        this.guidancePrompt(role,source),
        region === "depth-map" ? "Match existing exterior part IDs only where they are actually visible in this reference. Do not invent hidden body parts or missing shells merely because the front view contains them." : "Keep subject-relative left/right explicit in every bilateral exterior component ID and label. In wearable-armor mode, anatomy may supply non-geometric fit and articulation expectations, but this pass is only semantic detection and tight image bounding boxes; it does not authorize an internal body model or exterior contour changes.",
        region === "depth-map" && role === "top" ? "TOP has width and depth axes but no body-height axis. Never assign leg, knee, shin, boot, helmet, or other anatomical identity from an expected front-view height. Return an exact part ID only when distinct visible boundaries or surface appearance identify that same part from above; otherwise omit it." : "",
        region === "depth-map" && role === "side" ? "SIDE may overlap left and right limbs. Do not duplicate one silhouette into two bilateral identities. Return left/right identity only when the two visible shapes are actually separable in this image." : "",
        regionInstructions[region] || regionInstructions.full,
        region === "depth-map" ? "Do not spend tokens on prose or outlines." : "Do NOT describe polygons, hidden anatomy, or internal forms in this pass. Continuum will trace the selected exterior pixels and use connection anchors only for registration. Spend the response budget only on stable exterior part IDs and tight bounding boxes.",
        "Use canonical stable IDs when applicable: helmet, chest, abdomen, pelvis, left-shoulder, right-shoulder, left-upper-arm, right-upper-arm, left-elbow, right-elbow, left-forearm, right-forearm, left-hand, right-hand, left-thigh, right-thigh, left-knee, right-knee, left-shin, right-shin, left-boot, right-boot.",
        "Do not invent hidden internal mechanisms.",
        `Required compact schema: ${schema}`,
        `Image file: ${String(source?.name || "reference")}.`
      ].join("\n");
    }

    posePrompt(source, retry = false, view = "front") {
      const title = String(this.settings.name || "Continuum reconstruction");
      const fullSchema = '{"landmarks":{"head_center":[x,y],"neck":[x,y],"sternum":[x,y],"pelvis_center":[x,y],"left_shoulder":[x,y],"right_shoulder":[x,y],"left_elbow":[x,y],"right_elbow":[x,y],"left_wrist":[x,y],"right_wrist":[x,y],"left_hip":[x,y],"right_hip":[x,y],"left_knee":[x,y],"right_knee":[x,y],"left_ankle":[x,y],"right_ankle":[x,y],"left_foot":[x,y],"right_foot":[x,y]}}';
      const retrySchema = '{"landmarks":{"head_center":[x,y],"sternum":[x,y],"pelvis_center":[x,y],"left_shoulder":[x,y],"right_shoulder":[x,y],"left_elbow":[x,y],"right_elbow":[x,y],"left_wrist":[x,y],"right_wrist":[x,y],"left_hip":[x,y],"right_hip":[x,y],"left_knee":[x,y],"right_knee":[x,y],"left_ankle":[x,y],"right_ankle":[x,y]}}';
      return [
        "Continuum exterior-assembly connection-anchor request. The owner explicitly selected this image for one-time visual analysis.",
        `Project/object label: ${title}. Reference role: ${String(view).toUpperCase()}. Scope: ${String(source?.scope||"unknown").toUpperCase()}. Region: ${String(source?.region||"whole").toUpperCase()}. Projection: ${String(source?.projection||"unknown").toUpperCase()}.`,
        "Return ONE SMALL JSON OBJECT ONLY. No markdown, explanation, prose, parts, armor descriptions, code fences, or trailing commas.",
        "Coordinates are normalized 0.0 to 1.0 with origin at top-left.",
        this.guidancePrompt(view,source),
        this.settings.subjectInterpretation==="exterior_assembly"?"These landmark names are intended human-fit and articulation centers expressed through visible armor connections. Use human anatomy to test whether an occupant could fit and move, but do not generate a skeleton, mannequin, skin, muscle, or internal body, and do not reshape armor from anatomy alone.":this.settings.subjectInterpretation==="product_machine"?"These landmark names identify visible mechanical connection locations only; do not assume a human occupant.":"Estimate only landmarks actually visible in this reference. Hidden anatomy remains unknown.",
        "Estimate only connection locations actually visible in this reference. Omit uncertain or cropped-out points. Preserve subject-relative left and right.",
        retry ? "The previous connection-anchor response was unusable. Return the reduced landmark set only." : "This is a connection-anchor-only pass. Do not return component geometry or an internal figure.",
        `Required schema: ${retry ? retrySchema : fullSchema}`,
        `Image file: ${String(source?.name || "reference")}.`
      ].join("\n");
    }

    analysisImageForRegion(source, region, landmarks = null) {
      const crop=String(region).startsWith("front-") ? anatomicalRegionCrop(region, source, landmarks || landmarkAuthorityForView("front", source)) : regionCrop(region);
      const sx=Math.max(0,Math.floor(crop.x*source.width)), sy=Math.max(0,Math.floor(crop.y*source.height));
      const sw=Math.max(2,Math.min(source.width-sx,Math.ceil(crop.w*source.width))), sh=Math.max(2,Math.min(source.height-sy,Math.ceil(crop.h*source.height)));
      const scale=Math.min(1,1024/Math.max(sw,sh)); const width=Math.max(2,Math.round(sw*scale)), height=Math.max(2,Math.round(sh*scale));
      const canvas=document.createElement("canvas"); canvas.width=width; canvas.height=height; const ctx=canvas.getContext("2d");
      const sourceCanvas=document.createElement("canvas"); sourceCanvas.width=source.width; sourceCanvas.height=source.height;
      const sourceCtx=sourceCanvas.getContext("2d"); const imageData=sourceCtx.createImageData(source.width,source.height); imageData.data.set(source.pixels); sourceCtx.putImageData(imageData,0,0);
      ctx.drawImage(sourceCanvas,sx,sy,sw,sh,0,0,width,height);
      return { dataUrl:canvas.toDataURL("image/webp",.94), crop };
    }

    async analyzeReconstructionPass(engine, view, source, region, landmarks = null, options = {}) {
      let lastError = null;
      const maxAttempts=options.maxAttempts===1?1:2;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const evidence=this.analysisImageForRegion(source,region,landmarks);
          const response = await this.analyzeReference({
            consent: true,
            view_role: view,
            filename: source.name,
            image_data_url: evidence.dataUrl,
            prompt: this.reconstructionPrompt(view, source, region, attempt > 0, options.confirmation === true)
          });
          return tagAnalysisPass(remapAnalysisFromCrop(engine.normalizeAnalysis(response.answer, view), evidence.crop), region);
        } catch (error) {
          lastError = error;
          if (attempt === 0&&maxAttempts>1&&options.quietFailure!==true) this.notify(`Sentra returned an incomplete ${region.replace(/-/g," ")} component pass. Retrying with a component-only schema.`);
        }
      }
      if (options.allowFallback !== false && String(region).startsWith("front-") && typeof engine.canonicalRegionAnalysis === "function") {
        this.notify(`Sentra did not return usable ${region.replace(/-/g," ")} component JSON after two attempts. Continuum is using selected-mask exterior regions plus non-geometric human-fit connection order. No occupant mesh will be generated and anatomy cannot reshape the visible armor.`, true);
        return tagAnalysisPass(engine.canonicalRegionAnalysis(region, source), region);
      }
      throw lastError || new Error(`Sentra could not analyze ${region}.`);
    }

    async analyzePosePass(engine, source, view = "front") {
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await this.analyzeReference({
            consent: true,
            view_role: view,
            filename: source.name,
            image_data_url: source.thumbnail,
            prompt: this.posePrompt(source, attempt > 0, view)
          });
          const normalized=engine.normalizeLandmarks(response.answer);source.lastSentraLandmarks=JSON.parse(JSON.stringify(normalized||{}));
          return this.applyLearnedPriorsToLandmarks(view,normalized,source);
        } catch (error) {
          lastError = error;
          if (attempt === 0) this.notify(`Sentra's first ${view} landmark pass was incomplete. Retrying with a reduced landmark-only schema.`);
        }
      }
      throw lastError || new Error(`Sentra could not return usable ${view} landmarks.`);
    }

    referenceTransform(view = this.activeView) {
      const source=this.sources[view], engine=structuralEngine();
      return engine?.sanitizeTransform(source?.referenceTransform)||{translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false,lockAspect:true};
    }

    applyReferenceEdit(patch, push = false) {
      const source=this.sources[this.activeView], engine=structuralEngine();
      if(!source||!engine)return;
      if(push){
        source.referenceHistory=engine.editReference(source.referenceHistory||engine.createEditorHistory(source.referenceTransform),patch);
        source.referenceTransform=engine.editorValue(source.referenceHistory);
      }else{
        const current=engine.sanitizeTransform({...source.referenceTransform,...patch});
        if(current.lockAspect&&Object.prototype.hasOwnProperty.call(patch,"scaleX"))current.scaleY=current.scaleX;
        if(current.lockAspect&&Object.prototype.hasOwnProperty.call(patch,"scaleY"))current.scaleX=current.scaleY;
        source.referenceTransform=engine.sanitizeTransform(current);
      }
      this.refreshStructuralAudit();
      this.calibrateReferences(false);
      this.renderAll();
    }

    commitReferenceEdit() {
      const source=this.sources[this.activeView],engine=structuralEngine();if(!source||!engine)return;
      const current=engine.sanitizeTransform(source.referenceTransform);
      const history=source.referenceHistory||engine.createEditorHistory();
      const previous=engine.editorValue(history);
      if(JSON.stringify(previous)!==JSON.stringify(current))source.referenceHistory=engine.editReference(history,current);
      source.referenceTransform=engine.editorValue(source.referenceHistory);
      this.refreshStructuralAudit();this.calibrateReferences(false);this.renderAll();
      this.notify(`${this.activeView.toUpperCase()} reference alignment saved as a reversible edit. Original pixels remain untouched.`);
    }

    resetReferenceEdit() {
      const source=this.sources[this.activeView],engine=structuralEngine();if(!source||!engine)return;
      source.referenceHistory=engine.editReference(source.referenceHistory||engine.createEditorHistory(),engine.DEFAULT_TRANSFORM);
      source.referenceTransform=engine.editorValue(source.referenceHistory);
      this.refreshStructuralAudit();this.calibrateReferences(false);this.renderAll();
      this.notify(`${this.activeView.toUpperCase()} reference transform reset. The original full-resolution image was never resampled.`);
    }

    undoReferenceEdit() {
      const source=this.sources[this.activeView],engine=structuralEngine();if(!source||!engine)return;
      source.referenceHistory=engine.undoReference(source.referenceHistory);source.referenceTransform=engine.editorValue(source.referenceHistory);
      this.refreshStructuralAudit();this.calibrateReferences(false);this.renderAll();
    }

    redoReferenceEdit() {
      const source=this.sources[this.activeView],engine=structuralEngine();if(!source||!engine)return;
      source.referenceHistory=engine.redoReference(source.referenceHistory);source.referenceTransform=engine.editorValue(source.referenceHistory);
      this.refreshStructuralAudit();this.calibrateReferences(false);this.renderAll();
    }

    syncReferenceEditor() {
      const source=this.sources[this.activeView],engine=structuralEngine();
      const values=engine?.sanitizeTransform(source?.referenceTransform)||{translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false,lockAspect:true};
      const map={imageForgeReferenceScaleX:values.scaleX,imageForgeReferenceScaleY:values.scaleY,imageForgeReferenceTranslateX:values.translateX,imageForgeReferenceTranslateY:values.translateY,imageForgeReferenceRotate:values.rotateDeg};
      for(const [id,value] of Object.entries(map)){const field=byId(id);if(field&&document.activeElement!==field)field.value=String(value);}
      if(byId("imageForgeReferenceLockAspect"))byId("imageForgeReferenceLockAspect").checked=Boolean(values.lockAspect);
      const label=byId("imageForgeReferenceEditorView");if(label)label.textContent=source?`${this.activeView.toUpperCase()} · ${source.originalWidth}×${source.originalHeight} ORIGINAL · ${(engine.nativeAspect(source)||1).toFixed(4)}:1 NATIVE ASPECT`:`${this.activeView.toUpperCase()} · LOAD A REFERENCE`;
      const history=source?.referenceHistory;
      if(byId("imageForgeReferenceUndo"))byId("imageForgeReferenceUndo").disabled=!history||history.index<=0;
      if(byId("imageForgeReferenceRedo"))byId("imageForgeReferenceRedo").disabled=!history||history.index>=history.entries.length-1;
    }

    refreshStructuralAudit() {
      const engine=structuralEngine();if(!engine||!this.intelligentAnalyses.front)return null;
      this.structuralAudit=engine.evaluateStructure({analyses:this.intelligentAnalyses,sources:this.sources});
      this.analysisPasses=engine.buildPassLedger(this.structuralAudit,this.intelligentAnalyses,{rescanAttempts:this.rescanAttempts,maxRescans:this.maxStructuralRescans});
      this.analysisReady=Boolean(this.structuralAudit.ready);
      return this.structuralAudit;
    }

    clearIntelligentAnalysis() {
      this.reconstructionMode = "visual_hull";
      this.intelligentAnalyses = { front: null, back: null, side: null, top: null };
      this.rawIntelligentAnalyses = { front: null, back: null, side: null, top: null };
      this.intelligentAssembly = null;
      this.analysisReady = false;
      this.structuralAudit = null;
      this.analysisPasses = [];
      this.rescanAttempts = 0;
      this.renderButtons();
    }

    async analyzeStructuralView(engine, source, view, options = {}) {
      if(!source)return null;
      const recoveryOnly=options.recovery===true,fallbackLandmarks=this.applyLearnedPriorsToLandmarks(view,landmarkAuthorityForView(view,source),source),poseScans=[],poseErrors=[],discardedPriorSentraLandmarks=recoveryOnly?Object.keys(options.existingAnalysis?.landmarks||{}).length:0;
      // A failed Sentra result is not a second independent observation. The final
      // bounded recovery must start from the current reference mask, then apply
      // only explicit owner corrections and durable learned priors. Reusing the
      // previous response twice poisoned distal crops and removed hands/forearms.
      if(recoveryOnly){poseScans[0]={};poseScans[1]={};}
      else for(let pass=0;pass<2;pass+=1){
        try{poseScans[pass]=await this.analyzePosePass(engine,source,view);}
        catch(error){poseErrors.push(error?.message||String(error));poseScans[pass]={};}
      }
      const pose=landmarkConsensus(poseScans[0],poseScans[1],fallbackLandmarks);
      if(recoveryOnly){
        pose.confirmed=[];
        pose.calculated=Object.keys(pose.landmarks||{});
        pose.evidence_summary={...(pose.evidence_summary||{}),confirmed_landmarks:0,calculated_fallback_landmarks:pose.calculated.length,recovery_landmarks_are_calculated:true,recovery_landmark_source:"fresh-local-mask-plus-owner-corrections-and-learned-priors",discarded_prior_sentra_landmarks:discardedPriorSentraLandmarks,failed_sentra_landmark_reuse:false};
      }
      source.autoLandmarks=JSON.parse(JSON.stringify(recoveryOnly?(pose.landmarks||{}):(source.lastSentraLandmarks||pose.landmarks||{})));
      pose.landmarks={...(pose.landmarks||{}),...(source.manualLandmarks||{})};
      const manualLandmarkIds=Object.keys(source.manualLandmarks||{});
      pose.evidence_summary={...(pose.evidence_summary||{}),user_confirmed_landmarks:manualLandmarkIds.length,confirmed_landmark_ids:[...(pose.confirmed||[])],calculated_landmark_ids:[...(pose.calculated||[])],manual_landmark_ids:manualLandmarkIds,learned_prior_landmarks:(source.learnedPriorIds||[]).length,permanent_learning_model_version:Number(this.permanentLearning?.model_version||0)};
      const regions=["front-core","front-right-arm","front-left-arm","front-right-leg","front-left-leg"],acceptedPasses=[],recoveredPasses=[],rejected=[],scanErrors=[...(options.existingAnalysis?.scan_errors||[])];
      for(const region of regions){
        let first=null,second=null;
        if(!recoveryOnly){
          try{first=await this.analyzeReconstructionPass(engine,view,source,region,pose.landmarks,{allowFallback:false,confirmation:false});}
          catch(error){scanErrors.push({view,region,pass:"initial",message:error?.message||String(error)});}
          try{second=await this.analyzeReconstructionPass(engine,view,source,region,pose.landmarks,{allowFallback:false,confirmation:true});}
          catch(error){scanErrors.push({view,region,pass:"confirmation",message:error?.message||String(error)});}
        }
        if(first&&second){
          const consensus=consensusAnalysis(first,second,view);
          rejected.push(...(consensus.rejected_components||[]));
          const checked=semanticPlacementIntegrity(consensus,pose.landmarks,view);
          rejected.push(...(checked.rejected_components||[]));
          if(checked.components?.length)acceptedPasses.push(checked);
        }
        if(options.recovery===true){
          const recovery=recoveredStructuralRegion(engine,source,region,pose.landmarks,view);
          rejected.push(...(recovery?.rejected_components||[]).map(part=>({...part,recovery_stage:true})));
          if(recovery?.components?.length)recoveredPasses.push(recovery);
        }
      }
      let observed=options.existingAnalysis?.components?.length?options.existingAnalysis:null,recovered=null,analysis;
      if(acceptedPasses.length)observed=engine.mergeAnalyses([...(observed?[observed]:[]),...acceptedPasses],view);
      if(recoveredPasses.length)recovered=engine.mergeAnalyses(recoveredPasses,view);
      if(observed||recovered)analysis=mergeObservedAndRecovered(observed,recovered,view);
      else analysis={format:"sentra.continuum.visual-decomposition.v1",version:VERSION,view,subject_class:"reference subject",complexity:"unresolved",components:[],landmarks:{},notes:[]};
      analysis=mergeOwnerConfirmedComponents(analysis,ownerConfirmedComponentAnalysis(view,source,analysis,source));
      analysis=engine.refineAnalysisWithSource(analysis,source);
      analysis={
        ...analysis,
        view,
        subject_interpretation:this.settings.subjectInterpretation,
        internal_human_form_authorized:this.settings.subjectInterpretation==="anatomical_figure",
        human_occupant_fit_reasoning:this.settings.subjectInterpretation==="exterior_assembly",
        occupant_fit_envelope_mesh_authorized:false,
        visible_exterior_evidence_is_geometry_authority:this.settings.subjectInterpretation!=="anatomical_figure",
        components:(analysis.components||[]).map(part=>part.owner_confirmed===true?part:part.structural_hypothesis_confirmed===true?part:{...part,identity_confirmed:true,visibility_state:"observed",evidence_pass_count:2,evidence_mode:"independent-vision-consensus",source_view:view}),
        rejected_components:[...(analysis.rejected_components||[]),...rejected],
        landmarks:pose.landmarks,
        confirmed_landmark_ids:[...(pose.confirmed||[])],
        calculated_landmark_ids:[...(pose.calculated||[])],
        manual_landmark_ids:manualLandmarkIds,
        owner_labeled_points:cleanManualEvidencePoints(source.manualEvidencePoints,view),
        pose_evidence:pose.evidence_summary,
        semantic_integrity:{passed:true,accepted:analysis.components?.length||0,rejected:rejected.length,rejected_candidates_safely_omitted:true},
        evidence_summary:{...(analysis.evidence_summary||{}),independent_passes:2,confirmed_components:analysis.components?.length||0,rejected_components:rejected.length,failed_region_passes:scanErrors.length,pose_scan_errors:poseErrors.length,occlusion_policy:"unknown-not-fabricated"},
        scan_errors:scanErrors,
        notes:[...(analysis.notes||[]),"Observed identities require two independent Sentra passes; explicit owner-labeled component extents remain separately marked user-confirmed; recovered structural hypotheses require two independent mask thresholds and remain labeled calculated.",...(poseErrors.length?["Unconfirmed pose landmarks were replaced by a calculated local mask scaffold for crop guidance only."]:[])]
      };
      return attachSurfaceDetailEvidence(analysis,source);
    }

    async analyzeDepthView(engine, view, frontAnalysis, source, options = {}) {
      const landmarks={...this.applyLearnedPriorsToLandmarks(view,landmarkAuthorityForView(view,source),source),...(source.manualLandmarks||{})},allowedIds=new Set((frontAnalysis?.components||[]).map(canonicalPartId).filter(Boolean)),scans=[],advisoryErrors=[...(options.existingAnalysis?.sentra_semantic_errors||[])];
      for(let pass=0;pass<2&&options.recovery!==true;pass+=1){
        try{scans[pass]=await this.analyzeReconstructionPass(engine,view,source,"depth-map",null,{allowFallback:false,confirmation:pass===1,maxAttempts:1,quietFailure:true});}
        catch(error){advisoryErrors.push(error?.message||String(error));scans[pass]=null;}
      }
      const detected=scans[0]&&scans[1]?consensusAnalysis(scans[0],scans[1],view,allowedIds):{components:[],rejected_components:[],evidence_summary:{independent_passes:0}};
      const owner=ownerConfirmedComponentAnalysis(view,source,frontAnalysis,this.sources.front),visible=mergeOwnerConfirmedComponents(detected,owner);
      let analysis=options.recovery===true&&options.existingAnalysis?options.existingAnalysis:(view==="side"?localSideDepthEvidence(frontAnalysis,this.sources.front,source,visible):localTopDepthEvidence(frontAnalysis,this.sources.front,source,visible));
      const envelope=view==="side"?globalSideEnvelopeEvidence(this.sources.front,source):globalTopEnvelopeEvidence(this.sources.front,source);
      if(envelope?.usable){
        const componentDepthUsable=analysis?.evidence_summary?.usable_for_depth===true;
        analysis={...(analysis||landmarkOnlyAnalysis(view,landmarks)),view,global_envelope_evidence:envelope.sections,global_envelope_object_depth_ratio:envelope.object_depth_ratio,front_reference_bounds:envelope.front_reference_bounds,source_reference_bounds:envelope.source_reference_bounds,depth_axis_mapping:envelope.axis_mapping,evidence_summary:{...(analysis?.evidence_summary||{}),independent_passes:2,depth_sections:Math.max(Number(analysis?.evidence_summary?.depth_sections||0),envelope.sections.length),usable_for_depth:true,envelope_only:!componentDepthUsable,evidence_mode:componentDepthUsable?"component-local-sections-plus-dual-threshold-local-envelope":envelope.evidence_mode,local_depth_authority:true,sentra_semantic_depth_required:false,sentra_semantic_status:scans[0]&&scans[1]?"available-advisory":"unavailable-advisory",occlusion_policy:"unknown-not-fabricated"},notes:[...(analysis?.notes||[]),`${view.toUpperCase()} depth came from registered local mask measurements repeated at two thresholds. Sentra component labels are advisory and are not required for relative depth.`]};
      }
      if(!analysis)analysis=landmarkOnlyAnalysis(view,landmarks);
      analysis={...analysis,view,subject_interpretation:this.settings.subjectInterpretation,internal_human_form_authorized:this.settings.subjectInterpretation==="anatomical_figure",human_occupant_fit_reasoning:this.settings.subjectInterpretation==="exterior_assembly",occupant_fit_envelope_mesh_authorized:false,visible_exterior_evidence_is_geometry_authority:this.settings.subjectInterpretation!=="anatomical_figure",landmarks,owner_labeled_points:cleanManualEvidencePoints(source.manualEvidencePoints,view),scan_errors:[],sentra_semantic_errors:advisoryErrors,sentra_semantic_depth_required:false,local_depth_measurement_active:Boolean(envelope?.usable)};
      if(view==="top")analysis.coordinate_axes={horizontal:"width-x",vertical:"depth-z",body_height_axis_present:false};
      return analysis;
    }

    async performStructuralScan(engine, requestedViews=VIEW_KEYS, existingRaw=null, options = {}) {
      const raw={front:null,back:null,side:null,top:null,...(existingRaw||{})};
      const requested=new Set((requestedViews||VIEW_KEYS).filter(view=>VIEW_KEYS.includes(view)));
      if(!existingRaw)for(const view of VIEW_KEYS)requested.add(view);
      if(requested.has("front")){
        const existingAnalysis=raw.front;raw.front=this.sources.front?await this.analyzeStructuralView(engine,this.sources.front,"front",{...options,existingAnalysis}):null;
        if(this.sources.side)requested.add("side");
        if(this.sources.top)requested.add("top");
      }
      if(requested.has("back")){const existingAnalysis=raw.back;raw.back=this.sources.back?await this.analyzeStructuralView(engine,this.sources.back,"back",{...options,existingAnalysis}):null;}
      if((requested.has("side")||requested.has("top"))&&!raw.front&&this.sources.front)raw.front=await this.analyzeStructuralView(engine,this.sources.front,"front",{...options,existingAnalysis:raw.front});
      if(requested.has("side")){const existingAnalysis=raw.side;raw.side=raw.front&&this.sources.side?await this.analyzeDepthView(engine,"side",raw.front,this.sources.side,{...options,existingAnalysis}):null;}
      if(requested.has("top")){const existingAnalysis=raw.top;raw.top=raw.front&&this.sources.top?await this.analyzeDepthView(engine,"top",raw.front,this.sources.top,{...options,existingAnalysis}):null;}
      const analyses={front:null,back:null,side:null,top:null};
      for(const view of VIEW_KEYS)if(raw[view]&&this.sources[view])analyses[view]=analysisToObjectSpace(raw[view],this.sources[view]);
      return{raw,analyses};
    }

    async analyzeIntelligent() {
      if (this.intelligentBusy) return;
      try {
        if (!this.sources.front) throw new Error("Load a front reference before intelligent reconstruction.");
        const engine = global.ContinuumIntelligentReconstruction;
        if (!engine) throw new Error("Continuum Intelligent Reconstruction did not load.");
        const structural=structuralEngine();
        if(!structural)throw new Error("Continuum Structural Reconstruction Engine did not load.");
        this.intelligentBusy = true;
        this.analysisReady=false;
        this.rescanAttempts=0;
        this.renderButtons();
        this.notify("Structural analysis started: two independent exterior-component scans per view → visible shell consensus → non-geometric human-fit and articulation checks → occlusion-aware Side/Top sections → owner-correctable connection graph → targeted contradiction rescan → build readiness. The occupant is reasoning context, never generated mesh or exterior-shape authority.");

        let scan=await this.performStructuralScan(engine);
        this.rawIntelligentAnalyses=scan.raw;
        this.intelligentAnalyses=scan.analyses;
        this.refreshStructuralAudit();
        let retryable=(this.structuralAudit?.failures||[]).some(row=>["placement","connection","component-coverage","view-evidence","fabricated-secondary-match"].includes(row.type));
        while(retryable&&this.rescanAttempts<this.maxStructuralRescans){
          this.rescanAttempts+=1;
          const plan=structural.rescanPlan(this.structuralAudit,this.rescanAttempts);
          const views=[...new Set(plan.flatMap(row=>row.view?[row.view]:[]))];
          if(!views.length)views.push("front","back","side","top");
          this.notify(`Structural contradiction pass ${this.rescanAttempts}: independently rescanning ${views.map(view=>view.toUpperCase()).join(" / ")} (${this.rescanAttempts}/${this.maxStructuralRescans}).`);
          scan=await this.performStructuralScan(engine,views,this.rawIntelligentAnalyses,{recovery:this.rescanAttempts===this.maxStructuralRescans});
          this.rawIntelligentAnalyses=scan.raw;
          this.intelligentAnalyses=scan.analyses;
          this.refreshStructuralAudit();
          retryable=(this.structuralAudit?.failures||[]).some(row=>["placement","connection","component-coverage","view-evidence","fabricated-secondary-match"].includes(row.type));
        }

        this.reconstructionMode = "segmented";
        this.intelligentAssembly = null;
        this.calibrateReferences(false);
        this.renderAll();
        const metrics=segmentationMetrics(this.intelligentAnalyses.front);
        const audit=this.structuralAudit;
        if(this.analysisReady)this.notify(`Structural analysis passed: ${metrics.parts} anterior components, ${this.intelligentAnalyses.back?.components?.length||0} posterior components, and ${audit.registration_percent}% occlusion-aware placement/connection registration. BUILD 3D is enabled.`);
        else{
          const first=(audit?.failures||[]).map(row=>row.message).join(" ");
          const errors=VIEW_KEYS.reduce((sum,view)=>sum+(this.rawIntelligentAnalyses?.[view]?.scan_errors?.length||0),0);
          this.notify(`Structural analysis stopped at ${audit?.registration_percent||0}% digital registration after ${this.rescanAttempts} bounded rescan${this.rescanAttempts===1?"":"s"}. ${first||"Load all four references and align them in the Reference Editor."}${errors?` ${errors} Sentra component request${errors===1?"":"s"} failed or returned unusable JSON; the final bounded local recovery also did not produce safe evidence.`:""} BUILD 3D remains blocked.`,true);
        }
      } catch (error) {
        this.reconstructionMode = "visual_hull";
        this.intelligentAssembly = null;
        this.notify(error.message || String(error), true);
      } finally {
        this.intelligentBusy = false;
        this.renderButtons();
      }
    }

    buildIntelligent() {
      try {
        this.refreshStructuralAudit();
        if (!this.analysisReady || !this.intelligentAnalyses.front) {
          const percent=Number(this.structuralAudit?.registration_percent||0);
          const reason=this.structuralAudit?.failures?.[0]?.message||"Analyze all four references and resolve structural conflicts first.";
          throw new Error(`BUILD 3D BLOCKED at ${percent}% digital anchor registration. ${reason}`);
        }
        this.calibrateReferences(false);
        this.reconstructionMode="intelligent";
        return this.generateIntelligent();
      } catch(error) { this.notify(error.message||String(error),true); return null; }
    }

    generateIntelligent(options = {}) {
      const engine = global.ContinuumIntelligentReconstruction;
      const surfaceEngine = global.ContinuumSurfaceReconstruction;
      if (!engine || !this.intelligentAnalyses.front) throw new Error("Run Image Forge structural analysis before intelligent reconstruction.");
      if (!surfaceEngine) throw new Error("Continuum Professional Surface Reconstruction did not load. Restart Continuum; legacy prism fallback is disabled.");
      const scale=resolveScaleFromReferences(this.sources,this.settings);
      const dimensions=reconstructionDimensions(this.sources,this.settings);
      const sideEnvelope=this.sources.side?.mask?globalSideEnvelopeEvidence(this.sources.front,this.sources.side):null,topEnvelope=this.sources.top?.mask?globalTopEnvelopeEvidence(this.sources.front,this.sources.top):null,depthCalibration={
        requested_depth_ratio:dimensions.widthMm>0?dimensions.depthMm/dimensions.widthMm:null,
        side_object_depth_ratio:Number(sideEnvelope?.object_depth_ratio)||null,
        top_object_depth_ratio:Number(topEnvelope?.object_depth_ratio)||null,
        authority:dimensions.units==="relative"?"registered-whole-object-side-top-relative-depth":"resolved-physical-dimensions"
      };
      const assembly = surfaceEngine.buildAssembly(this.intelligentAnalyses, {
        widthMm: dimensions.widthMm,
        heightMm: dimensions.heightMm,
        depthMm: dimensions.depthMm,
        dimensionUnits: dimensions.units,
        relativeShape: dimensions.relative_shape,
        depthCalibration,
        subjectInterpretation: this.settings.subjectInterpretation,
        structuralAudit: JSON.parse(JSON.stringify(this.structuralAudit||{})),
        referenceTransforms: Object.fromEntries(VIEW_KEYS.map(view=>[view,JSON.parse(JSON.stringify(this.sources[view]?.referenceTransform||{}))]))
      });
      this.intelligentAssembly = assembly;
      this.currentMesh = assembly.preview_mesh;
      this.currentStats = {
        method: "Component-local 56×10 four-view visual-hull fusion with reprojection validation",
        surface: "regularized Front/Back faces intersected by component-local Side/Top depth profiles",
        activeCells: null,
        component_count: assembly.components.length,
        subject_class: assembly.subject_class,
        front_reference: true,
        back_reference: Boolean(this.intelligentAnalyses.back),
        side_reference: Boolean(this.intelligentAnalyses.side),
        top_reference: Boolean(this.intelligentAnalyses.top),
        pixel_contours: Number(this.intelligentAnalyses.front?.pixel_refinement?.pixel_contours || 0),
        semantic_fallbacks: Number(this.intelligentAnalyses.front?.pixel_refinement?.semantic_fallbacks || 0),
        truth_state: assembly.truth_state,
        subject_interpretation: this.settings.subjectInterpretation,
        internal_human_form_generated: false,
        human_occupant_fit_reasoning: this.settings.subjectInterpretation==="exterior_assembly",
        occupant_fit_envelope_mesh_generated: false,
        visible_exterior_evidence_is_geometry_authority: this.settings.subjectInterpretation!=="anatomical_figure",
        humanoid_scaffold_applied: Boolean(assembly.summary?.humanoid_scaffold_applied),
        scaffold_corrected_components: Number(assembly.summary?.scaffold_corrected_components || 0),
        anatomy_sanity: assembly.summary?.anatomy_sanity_after || null,
        scale_state: scale.state,
        scale_complete: Boolean(scale.complete),
        reconstruction_dimension_units:dimensions.units,
        relative_shape_applied:dimensions.units==="relative"&&dimensions.relative_shape?.interpreted===true,
        local_depth_measurement_active:Boolean(this.intelligentAnalyses.side?.local_depth_measurement_active&&this.intelligentAnalyses.top?.local_depth_measurement_active),
        sentra_semantic_depth_required:false,
        planar_component_face_caps:false,
        reference_registration: this.calibration,
        structural_audit: JSON.parse(JSON.stringify(this.structuralAudit||{})),
        section_curves_total:Number(assembly.summary?.section_curves_total||0),
        detail_curves_registered:Number(assembly.summary?.detail_curves_registered||0),
        detail_rail_count:Number(assembly.summary?.detail_rail_count||0),
        detail_rail_attempted_count:Number(assembly.summary?.detail_rail_attempted_count||0),
        detail_rail_rejected_count:Number(assembly.summary?.detail_rail_rejected_count||0),
        detail_rail_collapsed_count:Number(assembly.summary?.detail_rail_collapsed_count||0),
        detail_rail_merge_rejected_count:Number(assembly.summary?.detail_rail_merge_rejected_count||0),
        optional_detail_failures_are_nonfatal:Boolean(assembly.summary?.optional_detail_failures_are_nonfatal),
        base_solid_validation_weakened:Boolean(assembly.summary?.base_solid_validation_weakened),
        solid_component_count:Number(assembly.summary?.solid_component_count||0),
        hard_surface_component_count:Number(assembly.summary?.hard_surface_component_count||0),
        mask_contour_components:Number(assembly.summary?.mask_contour_components||0),
        semantic_fallback_components:Number(assembly.summary?.semantic_fallback_components||0),
        mannequin_envelope_fallback_used:Boolean(assembly.summary?.mannequin_envelope_fallback_used),
        reference_fidelity_pipeline:String(assembly.summary?.reference_fidelity_pipeline||"unavailable"),
        open_components:Number(assembly.summary?.open_components||0),
        nonmanifold_components:Number(assembly.summary?.nonmanifold_components||0),
        all_components_outward_winding:Boolean(assembly.summary?.all_components_outward_winding),
        total_component_enclosed_volume_mm3:Number(assembly.summary?.total_component_enclosed_volume_mm3||0),
        top_global_envelope_reused_for_hidden_lower_body:Boolean(assembly.summary?.top_global_envelope_reused_for_hidden_lower_body),
        continuity_adjustments:Number(assembly.summary?.continuity_adjustments||0),
        continuity_score:Number(assembly.summary?.continuity_score||0),
        continuity_gap_improvement:Number(assembly.summary?.continuity_gap_improvement||0),
        component_local_visual_hull:Boolean(assembly.summary?.component_local_visual_hull),
        whole_object_envelopes_can_inflate_components:Boolean(assembly.summary?.whole_object_envelopes_can_inflate_components),
        robust_contour_regularization:Boolean(assembly.summary?.robust_contour_regularization),
        reprojection_validation_active:Boolean(assembly.summary?.reprojection_validation_active),
        reprojection_passed_components:Number(assembly.summary?.reprojection_passed_components||0),
        reprojection_review_components:Number(assembly.summary?.reprojection_review_components||0),
        reprojection_needs_work_components:Number(assembly.summary?.reprojection_needs_work_components||0),
        reprojection_gross_mismatch_components:Number(assembly.summary?.reprojection_gross_mismatch_components||0)
      };
      const viewportStats = this.viewport.setCustomAssembly(assembly.components, {
        previewMesh: assembly.preview_mesh,
        semanticId: "image.interpretation",
        label: `${this.settings.name || "Image-Derived Concept"} · Intelligent Assembly`,
        color: [0.28,0.72,0.66,1],
        metadata: { version: VERSION, reconstruction_mode: "intelligent", stats: this.currentStats },
        parameters: {
          ...(scale.complete ? { image_width_mm: dimensions.widthMm, image_height_mm: dimensions.heightMm, image_depth_mm: dimensions.depthMm } : { image_width_relative: dimensions.widthMm, image_height_relative: dimensions.heightMm, image_depth_relative: dimensions.depthMm, scale_state: scale.state, relative_shape_applied:true })
        }
      });
      this.generated = true;
      this.onModeChange({ active: true, generated: true, forge: this, stats: { ...this.currentStats, ...viewportStats } });
      this.renderAll();
      if (!options.quiet) {
        const envelopeOnly=this.structuralAudit?.view_evidence?.side?.envelope_only||this.structuralAudit?.view_evidence?.top?.envelope_only;
        const omittedDetails=Number(assembly.summary?.detail_rail_rejected_count||0)+Number(assembly.summary?.detail_rail_collapsed_count||0);
        this.setWindowMinimized(true,{announce:false});
        this.notify(`Built ${assembly.components.length} separately selectable exterior components with component-local Front/Back/Side/Top fusion. Each height station now samples ten lateral Top-depth positions instead of one center point; whole-object envelopes can constrain missing evidence but cannot enlarge an individual part. ${Number(assembly.summary?.reprojection_passed_components||0)} component${Number(assembly.summary?.reprojection_passed_components||0)===1?"":"s"} passed source-space reprojection, ${Number(assembly.summary?.reprojection_review_components||0)} need review, and ${Number(assembly.summary?.reprojection_needs_work_components||0)} need owner correction.${envelopeOnly?" Some occluded parts still use conservative fallback depth because no component-local Side/Top identity was observed.":" Component-local Side/Top measurements were used where independently identified."}${omittedDetails?` ${omittedDetails} collapsed or unsafe optional detail segment${omittedDetails===1?" was":"s were"} omitted without removing the valid base component.`:""} Every displayed component passed fold, enclosed-volume, open-edge, non-manifold, and outward-winding checks. Reprojection is an editable-draft diagnostic; hidden geometry and physical accuracy remain unproven.`);
      }
      return assembly;
    }

    async loadScanProjection(scan = {}) {
      try {
        const files=scan.files||{},dimensions=scan.dimensions_mm||{};
        if(!files.front)throw new Error("The scan needs a front view before surface reconstruction.");
        this.settings.name=String(scan.name||"Object Scan");
        this.settings.mode="form";
        this.settings.assumption="rounded_volume";
        this.settings.widthMm=Math.max(.1,Number(dimensions.width)||120);
        this.settings.heightMm=Math.max(.1,Number(dimensions.height)||80);
        this.settings.depthMm=Math.max(.1,Number(dimensions.depth)||40);
        this.settings.scanMetadata={
          view_count:Number(scan.view_count||Object.keys(files).length),
          scale_evidence:String(scan.scale_evidence||"declared_dimensions"),
          truth_state:String(scan.truth_state||"inferred_exterior"),
          captured_views:Object.keys(files)
        };
        this.sources={front:null,back:null,side:null,top:null};
        this.syncFields();
        this.open();
        await this.loadSource("front",files.front);
        const back=files.back||files.rear;
        if(back)await this.loadSource("back",back);
        const side=files.right||files.left;
        if(side)await this.loadSource("side",side);
        if(files.top)await this.loadSource("top",files.top);
        this.generate();
        this.notify("Multi-view scan projection generated as an editable exterior draft. Hidden interiors remain unknown.");
        return true;
      } catch(error){this.notify(error.message||String(error),true);return false;}
    }

    async commitToProject() {
      try {
        if(!this.currentMesh)throw new Error("Generate a 3D draft before adding it to the project.");
        const sources={};
        for(const view of VIEW_KEYS){if(this.sources[view])sources[view]={name:this.sources[view].name,pixels:[this.sources[view].originalWidth,this.sources[view].originalHeight],scope:this.sources[view].scope,region:this.sources[view].region,projection:this.sources[view].projection,reference_transform:JSON.parse(JSON.stringify(this.sources[view].referenceTransform||{})),manual_landmarks:JSON.parse(JSON.stringify(this.sources[view].manualLandmarks||{})),manual_evidence_points:JSON.parse(JSON.stringify(cleanManualEvidencePoints(this.sources[view].manualEvidencePoints,view))),learning_recorded_at:this.sources[view].guidanceLearnedAt||null};}
        const accepted=await this.onCommit({
          name:this.settings.name||"Image-Derived Draft",
          mesh:this.currentParts?null:JSON.parse(JSON.stringify(this.currentMesh)),
          parts:this.currentParts&&this.reconstructionMode==="visual_hull"?JSON.parse(JSON.stringify(this.currentParts)):null,
          settings:JSON.parse(JSON.stringify(this.settings)),
          stats:JSON.parse(JSON.stringify(this.currentStats||{})),
          sources,
          components:this.intelligentAssembly ? JSON.parse(JSON.stringify(this.intelligentAssembly.components)) : null,
          reconstruction_mode:this.reconstructionMode,
          visual_decomposition:this.intelligentAnalyses.front ? JSON.parse(JSON.stringify(this.intelligentAnalyses)) : null,
          structural_audit:this.structuralAudit?JSON.parse(JSON.stringify(this.structuralAudit)):null,
          analysis_passes:JSON.parse(JSON.stringify(this.analysisPasses||[])),
          permanent_learning:{model_version:Number(this.permanentLearning?.model_version||0),remote_sentra_model_weights_changed:false},
          truth_state:this.reconstructionMode === "intelligent" ? "mixed_observed_and_inferred" : "rough_visual_hull"
        });
        if(accepted!==false)this.returnToDesign();
      } catch(error){this.notify(error.message||String(error),true);}
    }

    syncFields() {
      const map = {
        imageForgeSubjectInterpretation: this.settings.subjectInterpretation||"exterior_assembly", imageForgeMode: this.settings.mode, imageForgeAssumption: this.settings.assumption, imageForgeName: this.settings.name, imageForgeWidth: this.settings.widthMm,
        imageForgeHeight: this.settings.heightMm, imageForgeDepth: this.settings.depthMm, imageForgeBase: this.settings.baseMm,
        imageForgeResolution: this.settings.resolution, imageForgeThreshold: this.sources[this.activeView]?.maskSettings?.threshold ?? this.settings.threshold,
        imageForgeSmoothing: this.sources[this.activeView]?.maskSettings?.smoothing ?? this.settings.smoothing, imageForgeRoundness: this.settings.roundness, imageForgeSideFaces: this.settings.sideFaces, imageForgeLines: this.settings.lines,
        imageForgeBrushSize: this.brushSize
      };
      for (const [id, value] of Object.entries(map)) {
        const el=byId(id); if(!el)continue;
        if(["imageForgeWidth","imageForgeHeight","imageForgeDepth"].includes(id) && !this.settings.scaleKnown) el.value=""; else el.value=value;
      }
      if(byId("imageForgeScaleKnown"))byId("imageForgeScaleKnown").checked=Boolean(this.settings.scaleKnown);
      if(byId("imageForgeScaleAxis"))byId("imageForgeScaleAxis").value=this.settings.scaleAxis||"height";
      if(byId("imageForgeScaleValue"))byId("imageForgeScaleValue").value=this.settings.scaleKnown&&this.settings.scaleValueMm?this.settings.scaleValueMm:"";
      for(const view of VIEW_KEYS){const source=this.sources[view];if(!source)continue;normalizeReferenceMeta(source,view);const cap=view[0].toUpperCase()+view.slice(1);if(byId(`image${cap}Scope`))byId(`image${cap}Scope`).value=source.scope;if(byId(`image${cap}Region`))byId(`image${cap}Region`).value=source.region;if(byId(`image${cap}Projection`))byId(`image${cap}Projection`).value=source.projection;}
      const checks = {
        imageForgeInvertMask: this.sources[this.activeView]?.maskSettings?.invertMask ?? this.settings.invertMask, imageForgeInvertDepth: this.settings.invertDepth,
        imageForgeCrop: this.settings.cropBackground, imageForgeLargest: this.sources[this.activeView]?.maskSettings?.keepLargest ?? this.settings.keepLargest,
        imageForgePlate: this.settings.keepPlate
      };
      for (const [id, value] of Object.entries(checks)) if (byId(id)) byId(id).checked = Boolean(value);
      this.updateReadouts();
    }

    updateReadouts() {
      const activeMask=this.sources[this.activeView]?.maskSettings||this.settings;
      if (byId("imageForgeThresholdValue")) byId("imageForgeThresholdValue").textContent = `${Math.round(activeMask.threshold ?? this.settings.threshold)}%`;
      if (byId("imageForgeSmoothingValue")) { const value=Math.round(activeMask.smoothing ?? this.settings.smoothing); byId("imageForgeSmoothingValue").textContent = `${value} pass${value === 1 ? "" : "es"}`; }
      if (byId("imageForgeRoundnessValue")) byId("imageForgeRoundnessValue").textContent = `${Math.round(this.settings.roundness)}%`;
      if (byId("imageForgeBrushValue")) byId("imageForgeBrushValue").textContent = `${Math.round(this.brushSize)} px`;
      const modeHelp = {
        form: "Builds a solid from the visible outline, then applies the chosen hidden-form assumption. Side and top images can constrain rounded volume.",
        relief: "Converts light and shadow into a raised surface. Best for faces, textures, terrain, and sculptural references.",
        linework: "Raises blueprint, logo, sketch, or drawing lines into a three-dimensional draft."
      };
      const assumptionHelp = {
        flat_extrusion: "Flat extrusion keeps one constant assumed depth behind the visible silhouette.",
        rounded_volume: "Rounded volume uses distance from the outline plus optional side/top silhouettes to infer hidden depth.",
        rotational_form: "Rotational form revolves the front profile around a vertical axis. Use only for objects that are approximately axisymmetric."
      };
      if (byId("imageForgeModeHelp")) byId("imageForgeModeHelp").textContent = modeHelp[this.settings.mode] || modeHelp.form;
      if (byId("imageForgeAssumptionHelp")) byId("imageForgeAssumptionHelp").textContent = this.settings.mode === "form" ? (assumptionHelp[this.settings.assumption] || assumptionHelp.rounded_volume) : "Hidden-form assumptions apply only to FORM FROM SILHOUETTE.";
      const assumption = byId("imageForgeAssumption");
      if (assumption) assumption.disabled = this.settings.mode !== "form";
      const depthInput = byId("imageForgeDepth");
      if (depthInput) {
        const rotational = this.settings.mode === "form" && this.settings.assumption === "rotational_form";
        depthInput.disabled = rotational;
        depthInput.title = rotational ? "Rotational form uses the front width as the revolved diameter." : "Assumed hidden depth in millimeters.";
      }
      const scale=resolveScaleFromReferences(this.sources,this.settings);
      const relative=relativeShapeFromReferences(this.sources);
      if(scale.width)this.settings.widthMm=Number(scale.width.toFixed(3)); if(scale.height)this.settings.heightMm=Number(scale.height.toFixed(3)); if(scale.depth)this.settings.depthMm=Number(scale.depth.toFixed(3));
      for(const id of ["imageForgeWidth","imageForgeHeight","imageForgeDepth"]){const el=byId(id);if(el){el.disabled=!this.settings.scaleKnown;el.title=this.settings.scaleKnown?"Dimension is measured or derived from a full-object reference and the trusted scale anchor.":"Scale unresolved. Add a trusted measurement first.";}}
      const scaleState=byId("imageForgeScaleState");if(scaleState){const unresolved=[];for(const axis of ["width","height","depth"])if(!scale[axis])unresolved.push(axis);scaleState.textContent=scale.state==="unresolved"?"SCALE UNRESOLVED":scale.complete?`SCALE RESOLVED · ${String(scale.anchor_axis).toUpperCase()} ANCHOR`:`SCALE PARTIAL · ${unresolved.join(" / ").toUpperCase()} INFERRED`;scaleState.classList.toggle("good",Boolean(scale.complete));}
      const relativeEl=byId("imageForgeRelativeShape");if(relativeEl){const ratio=value=>Number.isFinite(Number(value))?Number(value).toFixed(3):"—",pointText=relative.owner_labeled_point_count?` · ${relative.owner_labeled_point_count} OWNER-LABELED POINTS ACTIVE`:"";relativeEl.innerHTML=`<b>RELATIVE X/Y/Z SHAPE:</b> W/H ${ratio(relative.width_to_height)} · D/H ${ratio(relative.depth_to_height)} · W/D ${ratio(relative.width_to_depth)}${esc(pointText)} · ${relative.interpreted?"SIDE + TOP PROPORTIONS ARE ACTIVE; millimeters still require one trusted measurement.":"load full Front, Side, and Top views or label the Whole Object envelope."}`;}
      const multiView = byId("imageForgeMultiViewState");
      if (multiView) {
        const count = VIEW_KEYS.filter(view => this.sources[view]).length;
        multiView.textContent = count <= 1 ? "SINGLE VIEW · DEPTH INFERRED" : `${count}-VIEW FUSION · DEPTH CONSTRAINED`;
        multiView.classList.toggle("signal", count > 1);
      }
      this.renderEvidenceEditor();
    }

    // Several pictures at once: put each in its place by the word in its name.
    async loadSeveral(files) {
      const word = name => { const n = String(name).toLowerCase(); return /top|above|overhead/.test(n) ? "top" : /back|rear|behind/.test(n) ? "back" : /right/.test(n) ? "right" : /left/.test(n) ? "left" : /side|profile/.test(n) ? "side" : /front|face/.test(n) ? "front" : null; };
      const place = {}, extra = [], unknown = [];
      for (const file of files) { const role = word(file.name); if (!role) unknown.push(file.name); else if (place[role]) extra.push(file.name); else place[role] = file; }
      const side = place.right ? "right" : place.side ? "side" : place.left ? "left" : null;
      for (const other of ["right", "side", "left"]) if (place[other] && other !== side) extra.push(place[other].name);
      const queue = [["front", place.front], ["back", place.back], ["side", side && place[side]], ["top", place.top]].filter(row => row[1]), done = [];
      for (const [view, file] of queue) if (await this.loadSource(view, file, { quiet: true })) done.push(view);
      if (side) { this.settings.sideFaces = side === "left" ? "left" : "right"; this.syncFields(); if (this.sources.front) this.generate({ quiet: true }); }
      this.notify([done.length ? `Loaded ${done.join(", ")}.` : "", extra.length ? `Not used: ${extra.join(", ")}. Each view takes one picture.` : "", unknown.length ? `Could not tell which view this is: ${unknown.join(", ")}. Put front, back, side or top in the name, or load it with that view's own button.` : ""].filter(Boolean).join(" "), !done.length);
    }

    async loadSource(view, file, options = {}) {
      try {
        if (global.ContinuumPsd?.isPsd(file)) file = await global.ContinuumPsd.flatten(file);
        if (!/^image\/(png|jpe?g|webp|gif|bmp)$/i.test(file.type || "")) throw new Error("Choose a PNG, JPG, WebP, GIF, BMP, or PSD picture.");
        const dataUrl = await readFileAsDataUrl(file);
        const image = await decodeImage(dataUrl);
        const prepared = createSourceCanvas(image, 1600);
        const analysisPrepared = createSourceCanvas(image, 1024);
        const pixels = new Uint8ClampedArray(prepared.imageData.data);
        const luminance=luminanceFromPixels(pixels);
        const source = {
          view,
          name: file.name,
          mime: file.type || "image/unknown",
          originalWidth: image.naturalWidth || image.width,
          originalHeight: image.naturalHeight || image.height,
          originalDataUrl: dataUrl,
          sourceId:options.sourceId||null,
          artifactHash:options.artifactHash||null,
          width: prepared.width,
          height: prepared.height,
          pixels,
          luminance,
          edges:sobel(luminance,prepared.width,prepared.height),
          overrides: new Int8Array(prepared.width * prepared.height),
          automaticMask: null,
          mask: null,
          objectBounds:null,
          maskSettings:{ threshold:this.settings.threshold, smoothing:this.settings.smoothing, invertMask:this.settings.invertMask, keepLargest:this.settings.keepLargest },
          scope: "full",
          region: "whole",
          projection: "near-orthographic",
          viewState:{zoom:1},
          referenceTransform: structuralEngine()?.sanitizeTransform({}) || {translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false,lockAspect:true},
          referenceHistory: structuralEngine()?.createEditorHistory({}) || {entries:[{translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false,lockAspect:true}],index:0},
          manualLandmarks: {},
          manualEvidencePoints: [],
          guidanceLearnedAt: null,
          guidanceDirty: false,
          thumbnail: analysisPrepared.canvas.toDataURL("image/webp", 0.94)
        };
        const restoredGuidance=this.restoreGuidanceForSource(source);
        this.sources[view] = source;
        this.settings.keepSize=false;
        this.blueprintEvidencePackage=null;this.settings.blueprintDimensions=null;this.settings.blueprintDimensionUnits=null;
        this.clearIntelligentAnalysis();

        this.recomputeMask(view);
        this.setActiveView(view);
        this.history = [];
        this.historyIndex = -1;
        this.pushHistory();
        this.calibrateReferences(false);
        this.renderAll();
        if (this.sources.front && !this.analysisReady) this.generate({quiet:true});
        if(!options.quiet)this.notify(`${view[0].toUpperCase() + view.slice(1)} reference loaded locally at ${source.originalWidth}×${source.originalHeight}. Native aspect is preserved; use FREE TRANSFORM, MOVE YELLOW ANCHORS, or ADD + LABEL POINTS for reversible correction.${restoredGuidance?" Matching project-local correction evidence was restored.":""}`);
        return true;
      } catch (error) {
        if(options.rethrow)throw error;
        this.notify(error.message, true);
        return false;
      }
    }

    loadBlueprintPackage(blueprint = {}) {
      const format=String(blueprint?.format||"");if(format!=="sentra.continuum.bidirectional-blueprint.v1")throw new Error("Image Forge needs a Continuum bidirectional Blueprint package.");const forbidden=new Set(["mesh","vertices","triangles","preview_mesh"]),walk=node=>{if(!node||typeof node!=="object")return;for(const [key,child] of Object.entries(node)){if(forbidden.has(key))throw new Error(`Blueprint → 3D rejected forbidden exact-mesh field: ${key}.`);walk(child);}};walk(blueprint);const views=blueprint.views||{};let expectedCount=null,frontIds=null;for(const view of VIEW_KEYS){const rows=views[view]?.components;if(!Array.isArray(rows)||!rows.length)throw new Error(`Blueprint → 3D is missing ${view.toUpperCase()} component evidence.`);if(expectedCount==null)expectedCount=rows.length;else if(rows.length!==expectedCount)throw new Error(`Blueprint → 3D has ${rows.length} ${view.toUpperCase()} components but ${expectedCount} FRONT components.`);const values=rows.map(part=>String(part?.id||"").trim());if(values.some(id=>!id)||new Set(values).size!==values.length)throw new Error(`Blueprint → 3D needs unique nonblank ${view.toUpperCase()} component IDs.`);if(rows.some(part=>!Array.isArray(part?.outline)||part.outline.length<3))throw new Error(`Blueprint → 3D contains an unusable ${view.toUpperCase()} component contour.`);const current=new Set(values);if(view==="front")frontIds=current;else for(const id of frontIds)if(!current.has(id))throw new Error(`Blueprint → 3D correspondence is missing ${id} in ${view.toUpperCase()}.`);if(view==="side"||view==="top"){const field=view==="side"?"depth_sections":"lateral_sections";for(const part of rows){const sections=part?.[field];if(!Array.isArray(sections)||sections.length!==56||sections.some((section,index)=>!Number.isFinite(Number(section?.t))||!Number.isFinite(Number(section?.depth_ratio))||Number(section.depth_ratio)<=0||!Number.isFinite(Number(section?.center_offset))||index&&Number(section.t)<=Number(sections[index-1]?.t)))throw new Error(`Blueprint → 3D needs 56 ordered positive ${view.toUpperCase()} depth sections for ${part?.id||"each component"}.`);}}}
      for(const link of blueprint.connections||[])if(!frontIds.has(String(link?.parent_id||""))||!frontIds.has(String(link?.child_id||"")))throw new Error("Blueprint → 3D contains a connection to a missing component ID.");
      if(Number(blueprint.source_component_count||expectedCount)!==expectedCount)throw new Error("Blueprint → 3D component count does not match its four registered views.");const dimensions=blueprint.dimensions_mm||blueprint.model_dimensions||blueprint.dimensions||{},rawDimensions=[dimensions.width,dimensions.height,dimensions.depth].map(Number);if(!rawDimensions.every(value=>Number.isFinite(value)&&value>0))throw new Error("Blueprint → 3D needs positive Width X, Height Y, and Depth Z dimensions.");const [width,height,depth]=rawDimensions,grounded=blueprint.dimension_status==="dimensionally-grounded"&&blueprint.units==="mm"&&Boolean(blueprint.dimensions_mm);
      this.settings.name=String(blueprint.name||"Blueprint-Derived Concept");this.settings.mode="linework";this.settings.subjectInterpretation="exterior_assembly";this.settings.scaleKnown=grounded;this.settings.scaleAxis="height";this.settings.scaleValueMm=grounded?height:0;this.settings.widthMm=width;this.settings.heightMm=height;this.settings.depthMm=depth;this.settings.blueprintDimensionUnits=grounded?"mm":"relative";this.settings.blueprintDimensions={width,height,depth,units:this.settings.blueprintDimensionUnits};
      this.intelligentAnalyses=JSON.parse(JSON.stringify(views));this.rawIntelligentAnalyses=JSON.parse(JSON.stringify(views));this.sources=Object.fromEntries(VIEW_KEYS.map(view=>[view,blueprintVectorSource(view,this.intelligentAnalyses[view],this.settings.name)]));this.structuralAudit=JSON.parse(JSON.stringify(blueprint.structural_audit||{ready:true,registration_percent:100,connections:blueprint.connections||[],failures:[]}));this.structuralAudit.ready=true;this.structuralAudit.registration_percent=100;this.analysisReady=true;this.reconstructionMode="intelligent";this.blueprintEvidencePackage=JSON.parse(JSON.stringify(blueprint));this.open();this.syncFields();this.renderAll();const assembly=this.generateIntelligent({quiet:true});this.notify(`Blueprint → 3D built ${assembly.components.length} separately selectable components from registered Front, Back, Side, and Top vector evidence. ${grounded?"The Blueprint carries declared millimeter scale.":"Shape is preserved in relative model units; physical millimeter scale remains unresolved."} Hidden geometry is calculated, not claimed as observed; the original exact mesh was not smuggled into the package.`);return assembly;
    }

    recomputeMask(view) {
      const source = this.sources[view];
      if (!source) return;
      source.automaticMask = inferAutomaticMask(source, { ...this.settings, ...(source.maskSettings||{}) });
      source.mask = applyOverrides(source, source.automaticMask);
      source.objectBounds=maskBounds(source.mask,source.width,source.height);
      this.renderSource(view);
    }

    recomputeMasks() {
      VIEW_KEYS.forEach(view => this.recomputeMask(view));
      this.updateReadouts();
    }

    setActiveView(view) {
      if (!VIEW_KEYS.includes(view)) return;
      this.activeView = view;
      document.querySelectorAll("[data-image-view-card]").forEach(card => card.classList.toggle("active", card.dataset.imageViewCard === view));
      this.syncFields();
      this.syncReferenceEditor();
      this.renderStatus();
      this.syncInteractionUi();
    }

    renderSource(view) {
      const source = this.sources[view];
      const cap=view[0].toUpperCase()+view.slice(1);
      const canvas = byId(`image${cap}Canvas`);
      const name = byId(`image${cap}Name`);
      const empty = byId(`image${cap}Empty`);
      if (!canvas || !name || !empty) return;
      if (!source) {
        canvas.width = 640; canvas.height = 420;
        const ctx = canvas.getContext("2d"); ctx.clearRect(0,0,canvas.width,canvas.height);
        name.textContent = `${cap} image required`;
        empty.style.display = "grid"; return;
      }
      empty.style.display = "none";
      canvas.width = source.width; canvas.height = source.height;
      const ctx = canvas.getContext("2d");
      const imageData = ctx.createImageData(source.width, source.height);
      for (let p = 0, i = 0; p < source.mask.length; p += 1, i += 4) {
        const m = clamp(source.mask[p], 0, 1), override=source.overrides[p];
        let r=source.pixels[i], g=source.pixels[i+1], b=source.pixels[i+2], a=source.pixels[i+3];
        if(this.display.mask){const overlay=override<0?[255,92,105]:override>0?[117,231,202]:[78,176,210]; const strength=m*.28+(override?.18:0); r=Math.round(r*(1-strength)+overlay[0]*strength); g=Math.round(g*(1-strength)+overlay[1]*strength); b=Math.round(b*(1-strength)+overlay[2]*strength);}
        if(this.display.edges && source.edges[p]>.22){const e=clamp((source.edges[p]-.22)*1.55,0,.72); r=Math.round(r*(1-e)+235*e); g=Math.round(g*(1-e)+205*e); b=Math.round(b*(1-e)+115*e);}
        imageData.data[i]=r; imageData.data[i+1]=g; imageData.data[i+2]=b; imageData.data[i+3]=a;
      }
      ctx.putImageData(imageData,0,0);
      const bounds=source.objectBounds||maskBounds(source.mask,source.width,source.height); source.objectBounds=bounds;
      const occupiedLabels=[];
      const drawOverlayLabel=(label,desiredX,desiredY,maxWidth,background,foreground)=>{
        const lineHeight=Math.max(18,source.width/58),width=Math.min(maxWidth,ctx.measureText(label).width+12),x=clamp(desiredX,0,Math.max(0,source.width-width));
        const candidates=[desiredY,desiredY+lineHeight+3,desiredY-lineHeight-3].map(y=>clamp(y,0,Math.max(0,source.height-lineHeight)));
        const y=candidates.find(candidate=>!occupiedLabels.some(rect=>x<rect.x+rect.w&&x+width>rect.x&&candidate<rect.y+rect.h&&candidate+lineHeight>rect.y));
        if(y==null)return false;
        occupiedLabels.push({x,y,w:width,h:lineHeight});ctx.fillStyle=background;ctx.fillRect(x,y,width,lineHeight);ctx.fillStyle=foreground;ctx.fillText(label,x+5,y+lineHeight-5);return true;
      };
      if(this.display.guides){
        ctx.save(); ctx.lineWidth=Math.max(1,source.width/700); ctx.setLineDash([Math.max(6,source.width/140),Math.max(5,source.width/180)]); ctx.strokeStyle="rgba(242,198,109,.78)";
        const cx=(bounds.x+bounds.w/2)*source.width, top=bounds.y*source.height, base=(bounds.y+bounds.h)*source.height;
        ctx.beginPath(); ctx.moveTo(cx,top); ctx.lineTo(cx,base); ctx.stroke();
        ctx.strokeStyle="rgba(117,231,202,.65)"; for(const t of [0,.25,.5,.75,1]){const y=(bounds.y+bounds.h*t)*source.height;ctx.beginPath();ctx.moveTo(bounds.x*source.width,y);ctx.lineTo((bounds.x+bounds.w)*source.width,y);ctx.stroke();}
        ctx.strokeRect(bounds.x*source.width,bounds.y*source.height,bounds.w*source.width,bounds.h*source.height); ctx.restore();
      }
      const analysis=this.intelligentAnalyses[view];
      if(this.display.segments && analysis?.components?.length){
        ctx.save(); ctx.lineWidth=Math.max(2,source.width/500); ctx.font=`${Math.max(11,source.width/90)}px Segoe UI,Arial`; let n=0;
        for(const part of analysis.components){
          const outline=Array.isArray(part.image_outline)&&part.image_outline.length>=3?part.image_outline:Array.isArray(part.outline)&&part.outline.length>=3?part.outline:null; const b=part.image_bbox||part.bbox,isReview=Boolean(this.reviewComponentId&&canonicalPartId(part)===canonicalPartId({id:this.reviewComponentId}));
          ctx.lineWidth=isReview?Math.max(5,source.width/260):Math.max(2,source.width/500);ctx.strokeStyle=isReview?"rgba(255,151,84,1)":n%2?"rgba(199,163,90,.96)":"rgba(117,231,202,.96)"; ctx.fillStyle=isReview?"rgba(255,151,84,.20)":n%2?"rgba(199,163,90,.10)":"rgba(117,231,202,.10)";
          ctx.beginPath();
          if(outline){outline.forEach((pt,i)=>{const x=pt[0]*source.width,y=pt[1]*source.height;i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.closePath();}
          else if(b){ctx.rect(b.x*source.width,b.y*source.height,b.w*source.width,b.h*source.height);}
          ctx.fill();ctx.stroke();
          if(this.display.labels && b){const label=`${isReview?"REVIEW · ":""}${String(part.label||part.id||`Part ${n+1}`)}`;drawOverlayLabel(label,b.x*source.width,b.y*source.height-Math.max(18,source.width/58)-2,source.width*.42,isReview?"rgba(52,18,2,.94)":"rgba(3,8,12,.86)",isReview?"#ffb27f":"#f4f1e9");}
          n+=1;
        }
        ctx.restore();
      }
      if(this.display.segments && analysis?.rejected_components?.length){
        ctx.save();ctx.lineWidth=Math.max(2,source.width/450);ctx.setLineDash([8,5]);ctx.strokeStyle="rgba(255,82,99,.98)";ctx.fillStyle="rgba(255,82,99,.12)";ctx.font=`${Math.max(11,source.width/90)}px Segoe UI,Arial`;
        for(const part of analysis.rejected_components){const b=part.image_bbox||part.bbox;if(!b)continue;ctx.strokeRect(b.x*source.width,b.y*source.height,b.w*source.width,b.h*source.height);ctx.fillRect(b.x*source.width,b.y*source.height,b.w*source.width,b.h*source.height);if(this.display.labels){const label=view==="side"||view==="top"?"UNKNOWN · UNCONFIRMED CANDIDATE":`REJECTED · ${String(part.label||part.id||"component")}`;ctx.setLineDash([]);drawOverlayLabel(label,b.x*source.width,b.y*source.height-Math.max(18,source.width/58)-2,source.width*.46,"rgba(60,0,8,.90)","#ffd9df");ctx.setLineDash([8,5]);ctx.fillStyle="rgba(255,82,99,.12)";}}
        ctx.restore();
      }
      const editableLandmarks=this.editableLandmarks(view),manualLandmarks=source.manualLandmarks||{};
      if(this.display.guides && Object.keys(editableLandmarks).length){ctx.save();ctx.fillStyle="#f2c66d";ctx.lineWidth=Math.max(2,source.width/420);for(const [key,pt] of Object.entries(editableLandmarks)){if(!Array.isArray(pt))continue;const x=pt[0]*source.width,y=pt[1]*source.height,isManual=Object.prototype.hasOwnProperty.call(manualLandmarks,key);ctx.strokeStyle=isManual?"rgba(117,231,202,.98)":"rgba(5,8,10,.95)";ctx.beginPath();ctx.arc(x,y,Math.max(isManual?6:4,source.width/(isManual?150:180)),0,Math.PI*2);ctx.fill();ctx.stroke();if(isManual){ctx.beginPath();ctx.arc(x,y,Math.max(9,source.width/115),0,Math.PI*2);ctx.stroke();}if(this.display.labels&&(this.interactionMode==="anchors"||/center|neck|sternum|pelvis|extent/.test(key))){drawOverlayLabel(`${isManual?"USER · ":""}${String(key).replace(/_/g," ")}`,x+7,y-14,source.width*.34,"rgba(3,8,12,.86)","#f2c66d");ctx.fillStyle="#f2c66d";}}ctx.restore();}
      const activeConnection=this.selectedConnection(),connectionKey=this.connectionLandmarkKey(activeConnection),connectionPoint=connectionKey&&["front","back"].includes(view)?manualLandmarks[connectionKey]:null;
      if(Array.isArray(connectionPoint)){
        const x=connectionPoint[0]*source.width,y=connectionPoint[1]*source.height,size=Math.max(10,source.width/110);ctx.save();ctx.fillStyle="#ff9754";ctx.strokeStyle="rgba(3,8,12,.98)";ctx.lineWidth=Math.max(2,source.width/420);ctx.beginPath();ctx.moveTo(x,y-size);ctx.lineTo(x+size,y);ctx.lineTo(x,y+size);ctx.lineTo(x-size,y);ctx.closePath();ctx.fill();ctx.stroke();ctx.beginPath();ctx.arc(x,y,size*1.45,0,Math.PI*2);ctx.strokeStyle="rgba(255,178,127,.94)";ctx.stroke();if(this.display.labels||this.interactionMode==="connections")drawOverlayLabel(`OWNER CONNECTION · ${String(activeConnection?.parent||"").replace(/-/g," ")} → ${String(activeConnection?.child||"").replace(/-/g," ")}`,x+size+3,y-size-3,source.width*.58,"rgba(28,10,2,.94)","#ffb27f");ctx.restore();
      }
      const ownerPoints=cleanManualEvidencePoints(source.manualEvidencePoints,view);
      if(ownerPoints.length){
        ctx.save();ctx.lineWidth=Math.max(2,source.width/430);ctx.font=`${Math.max(11,source.width/92)}px Segoe UI,Arial`;
        for(const rows of ownerEvidenceGroups(source,view).values()){
          const roles=Object.fromEntries(rows.map(item=>[item.role,item.point]));ctx.strokeStyle="rgba(242,198,109,.82)";ctx.setLineDash([Math.max(5,source.width/180),Math.max(4,source.width/220)]);
          if(roles.x_min&&roles.x_max){ctx.beginPath();ctx.moveTo(roles.x_min[0]*source.width,roles.x_min[1]*source.height);ctx.lineTo(roles.x_max[0]*source.width,roles.x_max[1]*source.height);ctx.stroke();}
          if(roles.y_min&&roles.y_max){ctx.beginPath();ctx.moveTo(roles.y_min[0]*source.width,roles.y_min[1]*source.height);ctx.lineTo(roles.y_max[0]*source.width,roles.y_max[1]*source.height);ctx.stroke();}
          if(roles.x_min&&roles.x_max&&roles.y_min&&roles.y_max){const x0=Math.min(roles.x_min[0],roles.x_max[0])*source.width,x1=Math.max(roles.x_min[0],roles.x_max[0])*source.width,y0=Math.min(roles.y_min[1],roles.y_max[1])*source.height,y1=Math.max(roles.y_min[1],roles.y_max[1])*source.height;ctx.strokeRect(x0,y0,x1-x0,y1-y0);}
        }
        ctx.setLineDash([]);
        for(const point of ownerPoints){const x=point.point[0]*source.width,y=point.point[1]*source.height,selected=point.id===this.selectedEvidencePointId;ctx.fillStyle=selected?"#75e7ca":"#f2c66d";ctx.strokeStyle=selected?"#f2c66d":"rgba(3,8,12,.96)";ctx.beginPath();ctx.arc(x,y,Math.max(selected?8:6,source.width/(selected?125:155)),0,Math.PI*2);ctx.fill();ctx.stroke();if(selected){ctx.beginPath();ctx.arc(x,y,Math.max(12,source.width/98),0,Math.PI*2);ctx.stroke();}if(this.display.labels&&(this.interactionMode==="identify"||selected))drawOverlayLabel(`USER ID · ${point.label} · ${point.role.replace(/_/g," ")}`,x+8,y-18,source.width*.48,"rgba(3,8,12,.91)","#f2c66d");}
        ctx.restore();
      }
      const zoom=source.viewState?.zoom||1;
      const reference=structuralEngine()?.sanitizeTransform(source.referenceTransform)||{translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false};
      const flip=reference.flipX?-1:1;
      canvas.style.transform=`translate(${reference.translateX*100}%,${reference.translateY*100}%) rotate(${reference.rotateDeg||0}deg) scale(${zoom*reference.scaleX*flip},${zoom*reference.scaleY})`;
      canvas.style.transformOrigin="center center";
      this.syncTransformFrame(view);
      const quality=byId(`image${cap}Quality`); if(quality){const cal=this.calibration?.views?.[view];quality.textContent=cal?`${Math.round(cal.score*100)}% REG · ${String(source.scope||"?").toUpperCase()} · ${source.width}×${source.height}`:`${source.width}×${source.height} WORK`;quality.classList.toggle("good",Boolean(cal&&cal.score>=.75));}
      name.textContent = `${source.name} · ${source.originalWidth}×${source.originalHeight}`;
    }

    renderAll() {
      VIEW_KEYS.forEach(view => this.renderSource(view));
      this.updateReadouts();
      this.renderStatus();
      this.renderCalibration();
      this.renderSegmentList();
      this.renderPassLedger();
      this.renderConnectionEditor();
      this.syncReferenceEditor();
      this.renderButtons();
    }

    calibrateReferences(announce = false) {
      this.calibration=calibrationForSources(this.sources,this.settings,this.intelligentAnalyses);
      this.renderCalibration(); VIEW_KEYS.forEach(view=>this.renderSource(view));
      if(announce){const score=Math.round((this.calibration.overall_score||0)*100);this.notify(`${this.calibration.view_count}-view calibration evaluated at ${score}% reference agreement. Mask bounds, known dimensions, and view proportions are now linked in object space.`);}
      return this.calibration;
    }

    renderCalibration() {
      const el=byId("imageForgeAlignmentReport"); if(!el)return;
      const cal=this.calibration||{views:{},overall_score:0,view_count:0,scale:{state:"unresolved"},region_agreement:{}};
      if(!cal.view_count){el.innerHTML="<strong>NOT REGISTERED</strong><span>Load references, set each reference scope, and refine the masks.</span>";return;}
      const score=Math.round((cal.registration_score??cal.overall_score??0)*100);
      const rows=VIEW_KEYS.filter(v=>cal.views[v]).map(v=>{const row=cal.views[v];return `${v.toUpperCase()} ${Math.round(row.score*100)}% · ${String(row.scope).toUpperCase()}/${String(row.region).toUpperCase()}`}).join(" · ");
      const regionRows=Object.entries(cal.region_agreement||{}).map(([region,row])=>row.score==null?`${region.toUpperCase()} FRONT ONLY`:`${region.toUpperCase()} ${Math.round(row.score*100)}%`).join(" · ");
      const landmarkRows=(cal.landmark_registration||[]).filter(row=>row.shared).map(row=>`${row.view.toUpperCase()} LANDMARKS ${Math.round((row.score||0)*100)}% (${row.shared})`).join(" · ");
      const relative=relativeShapeFromReferences(this.sources),ownerRows=VIEW_KEYS.map(view=>[view,cleanManualEvidencePoints(this.sources[view]?.manualEvidencePoints,view).length]).filter(row=>row[1]).map(row=>`${row[0].toUpperCase()} OWNER POINTS ${row[1]}`).join(" · ");
      const scaleLabel=cal.scale?.state==="resolved"?"SCALE RESOLVED":cal.scale?.state==="partially-resolved"?"SCALE PARTIAL":"SCALE UNRESOLVED";
      const structural=this.structuralAudit?` · STRUCTURE ${this.structuralAudit.registration_percent}%${this.structuralAudit.ready?" READY":" BLOCKED"}`:"";
      el.innerHTML=`<strong>${score}% REFERENCE READINESS${esc(structural)} · ${esc(scaleLabel)}${relative.interpreted?" · RELATIVE X/Y/Z ACTIVE":""}</strong><span>${esc(rows)}${regionRows?`<br>${esc(regionRows)}`:""}${landmarkRows?`<br>${esc(landmarkRows)}`:""}${ownerRows?`<br>${esc(ownerRows)}`:""}</span>`;
      el.classList.toggle("good",score>=75); el.classList.toggle("warn",score<55);
    }

    renderSegmentList() {
      const el=byId("imageForgeSegmentList"); if(!el)return; const analysis=this.intelligentAnalyses.front; const metrics=segmentationMetrics(analysis);
      if(!metrics.parts){el.innerHTML='<div class="forgeEmptyList">No structural segmentation yet. Choose <strong>ANALYZE STRUCTURE</strong> after all four references are loaded and aligned.</div>';return;}
      const failed=new Set((this.structuralAudit?.failures||[]).flatMap(row=>[row.part_id,row.connection_id?.split("--")[0],row.connection_id?.split("--")[1]]).filter(Boolean));
      const accepted=(analysis.components||[]).map((part,index)=>{const id=String(part.id||"");const state=failed.has(id)?"REVIEW CONNECTION":"PLACEMENT + CONNECTION OK";return `<div class="forgeSegmentRow${failed.has(id)?" structuralFail":""}"><b>${index+1}</b><span><strong>${esc(part.label||part.id||"Component")}</strong><small>${esc(id)} · ${esc(state)} · ${Math.round(clamp(part.confidence??.5,0,1)*100)}%</small></span></div>`;}).join("");
      const rejected=(analysis.rejected_components||[]).map(part=>`<div class="forgeSegmentRow" style="border-color:rgba(255,82,99,.55)"><b>!</b><span><strong>REJECTED · ${esc(part.label||part.id||"Component")}</strong><small>${esc(part.rejection_reason||"exterior assembly placement is inconsistent")}</small></span></div>`).join("");
      el.innerHTML=accepted+rejected;
    }

    renderPassLedger() {
      const el=byId("imageForgePassLedger");if(!el)return;
      if(!this.analysisPasses.length){el.innerHTML='<div class="forgeEmptyList">Eight structural review stages will appear here after two-pass Analyze Structure.</div>';return;}
      el.innerHTML=this.analysisPasses.map((pass,index)=>`<div class="forgePassRow ${esc(pass.status)}"><b>${index+1}</b><span><strong>${esc(pass.label)}</strong><small>${esc(pass.summary)} · ${esc(String(pass.truth_state||"unknown").toUpperCase())}</small></span><i>${esc(String(pass.status).toUpperCase())}</i></div>`).join("");
    }

    renderStatus() {
      const status = byId("imageForgeStatus");
      const uncertainty = byId("imageForgeUncertainty");
      if (!status || !uncertainty) return;
      if (!this.sources.front) {
        status.innerHTML = "<strong>Start with a front image.</strong> A transparent PNG, isolated product photo, sketch, blueprint, or logo works best.";
        uncertainty.textContent = "No model exists yet.";
        return;
      }
      const count = VIEW_KEYS.filter(view => this.sources[view]).length;
      const brush = this.brushMode === "add" ? "paint object" : this.brushMode === "remove" ? "remove background" : "return pixels to automatic interpretation";
      const assumptionLabel = this.settings.mode === "form" ? String(this.settings.assumption || "rounded_volume").replace(/_/g, " ") : this.settings.mode;
      if (this.reconstructionMode === "segmented" && this.analysisReady) {
        const metrics=segmentationMetrics(this.intelligentAnalyses.front);
        status.innerHTML = `<strong>${esc(this.settings.name || "Image-Derived Concept")}</strong><br>STRUCTURAL REVIEW · ${metrics.parts} anterior + ${this.intelligentAnalyses.back?.components?.length||0} posterior components · ${this.structuralAudit?.registration_percent||0}% DIGITAL ANCHOR REGISTRATION · BUILD READY.`;
        uncertainty.textContent = "Front/Back placement and every parent/child connection passed; human-fit and articulation order were checked without generating an occupant mesh; independently visible Side/Top components supplied depth support. Occluded identities remained unknown. This is digital evidence registration, not proof of physical fit or manufacturing accuracy.";
        return;
      }
      if(this.reconstructionMode==="segmented"&&this.structuralAudit&&!this.analysisReady){
        status.innerHTML=`<strong>${esc(this.settings.name||"Image-Derived Concept")}</strong><br>STRUCTURAL REVIEW · ${this.structuralAudit.registration_percent}% DIGITAL ANCHOR REGISTRATION · ${this.structuralAudit.failures.length} CONFLICT${this.structuralAudit.failures.length===1?"":"S"} · BUILD BLOCKED.`;
        const connectionFailures=this.connectionRows().filter(row=>!row.passed).length;
        uncertainty.textContent=connectionFailures?`${connectionFailures} exact parent/child link${connectionFailures===1?" is":"s are"} unresolved. Open CONFIRM CONNECTIONS, select each link, and place its intended human-fit/articulation center through the visible armor in Front and Back. The occupant remains reasoning context and is never generated as mesh.`:"Use Edit Active Reference or Add + Label Points to correct the named evidence conflict, then re-analyze.";
        return;
      }
      if (this.reconstructionMode === "intelligent" && this.intelligentAssembly) {
        status.innerHTML = `<strong>${esc(this.settings.name || "Image-Derived Concept")}</strong><br>INTELLIGENT ASSEMBLY · ${esc(this.intelligentAssembly.components.length)} separately interpreted components · active reference: ${esc(this.activeView)}.`;
        uncertainty.textContent = "Visible component outlines are grounded in the selected reference image. Thickness, hidden surfaces, rear geometry, fit, and internal structure remain inferred until supported by additional views or measurements.";
        return;
      }
      status.innerHTML = `<strong>${esc(this.settings.name || "Image-Derived Concept")}</strong><br>ROUGH VISUAL HULL · local silhouette/depth preview only. For complex subjects, use INTELLIGENT RECONSTRUCTION. Interpretation: ${esc(assumptionLabel)} · active mask: ${esc(this.activeView)} · brush will ${esc(brush)}.`;
      if (this.settings.mode === "form" && this.settings.assumption === "flat_extrusion") {
        uncertainty.textContent = "The visible outline is evidence; the entire hidden depth is assumed constant. Measure depth before manufacturing.";
      } else if (this.settings.mode === "form" && this.settings.assumption === "rotational_form") {
        uncertainty.textContent = "The profile is revolved around a vertical axis. This is valid only when the real object is approximately rotationally symmetric.";
      } else if (count === 1) uncertainty.textContent = "The back and side depth are extrapolated from one view. Add side or top references to constrain them.";
      else if (count === 2) uncertainty.textContent = "Two silhouettes constrain the form; the missing third axis remains inferred.";
      else if(count===4) uncertainty.textContent = "Front, back, side, and top evidence are loaded. Analyze Structure will compare placement and connections in repeated passes.";
      else uncertainty.textContent = "Four-view structural reconstruction needs Front, Back, Side, and Top. Hidden detail and scale still require measurement.";
    }

    renderButtons() {
      const intelligentButton = byId("imageForgeIntelligent");
      if (intelligentButton) {
        intelligentButton.disabled = this.intelligentBusy || !this.sources.front;
        intelligentButton.textContent = this.intelligentBusy ? "STRUCTURAL PASSES…" : (this.structuralAudit ? "RE-ANALYZE STRUCTURE" : "ANALYZE STRUCTURE");
      }
      const pendingCorrections=this.correctionCounts().pending>0;
      const failedConnections=this.connectionRows().filter(row=>!row.passed).length,connectionButton=byId("imageForgeConnectionTool");
      if(connectionButton){connectionButton.textContent=failedConnections?`CONFIRM CONNECTIONS (${failedConnections})`:this.connectionRows().length?"CONNECTIONS ✓":"CONFIRM CONNECTIONS";connectionButton.classList.toggle("needs-review",failedConnections>0);}
      const buildButton=byId("imageForgeBuild3D"); if(buildButton){buildButton.disabled=this.intelligentBusy||pendingCorrections||!this.analysisReady||Number(this.structuralAudit?.registration_percent||0)!==100;buildButton.textContent=this.reconstructionMode==="intelligent"?"REBUILD 3D":"BUILD 3D";buildButton.title=pendingCorrections?"Owner corrections changed the evidence. Choose TEACH + REANALYZE before Build 3D.":this.analysisReady?"All digital placement and connection checks passed.":`Blocked until structural registration reaches 100%. Current: ${Number(this.structuralAudit?.registration_percent||0)}%.`;}
      const hasFront = Boolean(this.sources.front);
      if (byId("imageForgeGenerate")) byId("imageForgeGenerate").disabled = !hasFront;
      if (byId("imageForgeExportStl")) byId("imageForgeExportStl").disabled = !this.currentMesh || !resolveScaleFromReferences(this.sources,this.settings).complete;
      if (byId("imageForgeExportProject")) byId("imageForgeExportProject").disabled = !hasFront;
      if (byId("imageForgeCommit")) byId("imageForgeCommit").disabled = !this.currentMesh;
      if (byId("imageForgeUndo")) byId("imageForgeUndo").disabled = this.historyIndex <= 0;
      if (byId("imageForgeRedo")) byId("imageForgeRedo").disabled = this.historyIndex < 0 || this.historyIndex >= this.history.length - 1;
      if (byId("imageForgeResetMask")) byId("imageForgeResetMask").disabled = !this.sources[this.activeView];
      for(const id of ["imageForgeInspect3D","imageForgeInspect3DFooter"]){const button=byId(id);if(button)button.disabled=!this.generated||!this.currentMesh;}
      this.renderGuidanceState();
    }

    handleCanvasPointerDown(view,event) {
      if(this.interactionMode==="anchors")return this.startAnchorGesture(view,event);
      if(this.interactionMode==="identify")return this.startEvidencePointGesture(view,event);
      if(this.interactionMode==="connections")return this.startConnectionPointGesture(view,event);
      if(this.interactionMode==="transform")return;
      this.startBrush(view,event);
    }

    handleCanvasPointerMove(view,event) {
      if(this.interactionMode==="anchors")return this.moveAnchorGesture(view,event);
      if(this.interactionMode==="identify")return this.moveEvidencePointGesture(view,event);
      if(this.interactionMode==="connections")return this.moveConnectionPointGesture(view,event);
      if(this.interactionMode==="transform")return;
      this.moveBrush(view,event);
    }

    handleCanvasPointerUp(view,event) {
      if(this.anchorGesture)return this.endAnchorGesture(view,event);
      if(this.evidencePointGesture)return this.endEvidencePointGesture(view,event);
      if(this.connectionPointGesture)return this.endConnectionPointGesture(view,event);
      if(this.interactionMode==="transform")return;
      this.endBrush(view,event);
    }

    startBrush(view, event) {
      const source = this.sources[view];
      if (!source) return;
      this.setActiveView(view);
      const canvas = event.currentTarget;
      canvas.setPointerCapture(event.pointerId);
      this.strokeActive = true;
      this.paint(view, event);
      event.preventDefault();
    }

    moveBrush(view, event) {
      if (!this.strokeActive || !this.sources[view]) return;
      this.paint(view, event);
      event.preventDefault();
    }

    endBrush(view, event) {
      if (!this.strokeActive) return;
      this.strokeActive = false;
      try { event.currentTarget.releasePointerCapture(event.pointerId); } catch (_) {}
      this.recomputeMask(view);
      this.clearIntelligentAnalysis();
      this.pushHistory();
      this.calibrateReferences(false);
      this.renderAll();
    }

    paint(view, event) {
      const source = this.sources[view];
      const canvas = event.currentTarget;
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width * source.width;
      const y = (event.clientY - rect.top) / rect.height * source.height;
      const radius = Math.max(1, this.brushSize / rect.width * source.width);
      const minX = Math.max(0, Math.floor(x - radius));
      const maxX = Math.min(source.width - 1, Math.ceil(x + radius));
      const minY = Math.max(0, Math.floor(y - radius));
      const maxY = Math.min(source.height - 1, Math.ceil(y + radius));
      const value = this.brushMode === "add" ? 1 : this.brushMode === "remove" ? -1 : 0;
      for (let yy = minY; yy <= maxY; yy += 1) {
        for (let xx = minX; xx <= maxX; xx += 1) {
          if (Math.hypot(xx - x, yy - y) <= radius) source.overrides[yy * source.width + xx] = value;
        }
      }
      source.mask = applyOverrides(source, source.automaticMask);
      this.renderSource(view);
    }

    resetActiveMask() {
      const source = this.sources[this.activeView];
      if (!source) return;
      source.overrides.fill(0);
      this.recomputeMask(this.activeView);
      this.clearIntelligentAnalysis();
      this.pushHistory();
      this.calibrateReferences(false);
      this.notify(`${this.activeView[0].toUpperCase()+this.activeView.slice(1)} mask returned to automatic interpretation. Existing semantic segmentation was invalidated so stale boundaries cannot be reused.`);
    }

    pushHistory() {
      const snapshot = {
        settings: JSON.parse(JSON.stringify(this.settings)),
        brushSize: this.brushSize,
        activeView: this.activeView,
        overrides: {}, maskSettings:{}, referenceTransforms:{}, referenceHistories:{}, manualLandmarks:{}, manualEvidencePoints:{}, autoLandmarks:{}
      };
      for (const view of VIEW_KEYS) if (this.sources[view]) { snapshot.overrides[view] = Array.from(this.sources[view].overrides); snapshot.maskSettings[view]=JSON.parse(JSON.stringify(this.sources[view].maskSettings||{}));snapshot.referenceTransforms[view]=JSON.parse(JSON.stringify(this.sources[view].referenceTransform||{}));snapshot.referenceHistories[view]=JSON.parse(JSON.stringify(this.sources[view].referenceHistory||{}));snapshot.manualLandmarks[view]=JSON.parse(JSON.stringify(this.sources[view].manualLandmarks||{}));snapshot.manualEvidencePoints[view]=JSON.parse(JSON.stringify(cleanManualEvidencePoints(this.sources[view].manualEvidencePoints,view)));snapshot.autoLandmarks[view]=JSON.parse(JSON.stringify(this.sources[view].autoLandmarks||{})); }
      if (this.historyIndex < this.history.length - 1) this.history = this.history.slice(0, this.historyIndex + 1);
      this.history.push(snapshot);
      this.historyIndex = this.history.length - 1;
      this.renderButtons();
    }

    restoreSnapshot(snapshot) {
      if (!snapshot) return;
      this.settings = JSON.parse(JSON.stringify(snapshot.settings));
      this.brushSize = snapshot.brushSize;
      this.activeView = snapshot.activeView;
      for (const view of VIEW_KEYS) {
        const source = this.sources[view];
        const stored = snapshot.overrides[view];
        if (source && stored && stored.length === source.overrides.length) source.overrides.set(stored);
        if (source && snapshot.maskSettings?.[view]) source.maskSettings=JSON.parse(JSON.stringify(snapshot.maskSettings[view]));
        if (source && snapshot.referenceTransforms?.[view]) source.referenceTransform=JSON.parse(JSON.stringify(snapshot.referenceTransforms[view]));
        if (source && snapshot.referenceHistories?.[view]) source.referenceHistory=JSON.parse(JSON.stringify(snapshot.referenceHistories[view]));
        if (source && snapshot.manualLandmarks?.[view]) source.manualLandmarks=JSON.parse(JSON.stringify(snapshot.manualLandmarks[view]));
        if (source && snapshot.manualEvidencePoints?.[view]) source.manualEvidencePoints=JSON.parse(JSON.stringify(snapshot.manualEvidencePoints[view]));
        if (source && snapshot.autoLandmarks?.[view]) source.autoLandmarks=JSON.parse(JSON.stringify(snapshot.autoLandmarks[view]));
      }
      this.syncFields();
      this.recomputeMasks();
      this.generate();
      this.renderAll();
    }

    undo() {
      if (this.historyIndex <= 0) return;
      this.historyIndex -= 1;
      this.restoreSnapshot(this.history[this.historyIndex]);
      this.notify("Image interpretation moved back one reversible step.");
    }

    redo() {
      if (this.historyIndex >= this.history.length - 1) return;
      this.historyIndex += 1;
      this.restoreSnapshot(this.history[this.historyIndex]);
      this.notify("Image interpretation moved forward one step.");
    }

    scheduleGenerate() {
      clearTimeout(this.renderTimer);
      this.renderTimer = setTimeout(() => this.generate({ quiet: true }), 180);
    }

    setDimensionFromViewport(parameter, value) {
      const map = { image_width_mm: "widthMm", image_height_mm: "heightMm", image_depth_mm: "depthMm" };
      const key = map[parameter];
      if (!key || !this.sources.front) return false;
      const numeric = Number(value);
      if(!Number.isFinite(numeric))return false;
      this.settings[key] = Math.max(key === "depthMm" ? 0.4 : 1, numeric);
      this.settings.keepSize = true;
      this.syncFields();
      if (!this.analysisReady) this.scheduleGenerate(); else this.calibrateReferences(false);
      clearTimeout(this.dimensionHistoryTimer);
      this.dimensionHistoryTimer = setTimeout(() => {
        this.pushHistory();
        this.notify(`${key === "widthMm" ? "Width" : key === "heightMm" ? "Height" : "Depth"} changed directly in the 3D viewport. The source image and prior interpretation remain reversible.`);
      }, 520);
      return true;
    }

    // One picture is enough when it is a line drawing with closed-off areas.
    drawnParts() {
      if (this.settings.lines === "off" || this.settings.lines === "on") return false;
      try { const V = global.ContinuumFourView, built = V.buildFromViews({ front: this.sources.front }, { ...this.settings, detail: 120 }); return (built.drawing || this.settings.lines === "parts") && V.areas(built.active, built.lines, built.nx, built.ny, built.distance).count > 1; } catch (_) { return false; }
    }

    generate(options = {}) {
      try {
        if (!this.sources.front) throw new Error("Load a front image before generating a 3D draft.");
        if (this.reconstructionMode === "intelligent" && this.intelligentAnalyses.front) return this.generateIntelligent(options);
        this.settings.widthMm = Math.max(1, Number(this.settings.widthMm) || 1);
        this.settings.heightMm = Math.max(1, Number(this.settings.heightMm) || 1);
        this.settings.depthMm = Math.max(0.4, Number(this.settings.depthMm) || 0.4);
        this.settings.baseMm = Math.max(0.2, Number(this.settings.baseMm) || 0.2);
        this.settings.resolution = Math.max(12, Math.round(Number(this.settings.resolution) || 12));
        this.recomputeMasks();
        let result;
        if (this.settings.mode === "relief") result = generateReliefMesh(this.sources, this.settings);
        else if (this.settings.mode === "linework") result = generateLineworkMesh(this.sources, this.settings);
        else if (this.settings.assumption === "rotational_form") result = generateRotationalMesh(this.sources, this.settings);
        else if (this.settings.assumption !== "flat_extrusion" && (this.sources.side || this.sources.back || this.sources.top || this.drawnParts())) {
          // Two or more pictures: build from all of them (image-forge-views.js).
          const s=this.settings,built=global.ContinuumFourView.buildFromViews(this.sources,{...s,detail:clamp(s.resolution*5,60,320),keepSize:Boolean(s.keepSize||s.blueprintDimensions)});
          const repairs=resolveLayerDiagonalPinches(built.active,built.zFront,built.zBack,built.occupancy,built.nx,built.ny);
          s.widthMm=Number(built.widthMm.toFixed(3));s.depthMm=Number(built.depthMm.toFixed(3));
          const wanted=s.lines==="parts"||(s.lines==="auto"&&built.drawing),split=wanted?global.ContinuumFourView.buildParts(built,{buildAdaptiveLayeredMesh,resolveLayerDiagonalPinches}):null,pictures=built.views===1?"1 picture":`${built.views} pictures`;
          if(split)result={mesh:split.mesh,parts:split.parts,stats:{nx:built.nx,ny:built.ny,topologyRepairs:repairs,method:`${pictures}: ${split.parts.length} separate parts${split.back?` (${split.front} front, ${split.back} back, and the core)`:""}`,assumption:s.assumption,surface:"one part for each area between the lines, touching",notes:built.notes,outline_match:built.match}};
          else result={mesh:global.ContinuumFourView.finishMesh(buildAdaptiveLayeredMesh(built.active,built.zFront,built.zBack,built.nx,built.ny,built.widthMm,built.heightMm),built),stats:{nx:built.nx,ny:built.ny,topologyRepairs:repairs,method:`${built.views} pictures`,assumption:s.assumption,surface:built.grooves?"drawn lines cut in as grooves":"smooth",notes:built.notes,outline_match:built.match}};
        }
        else result = generateFormMesh(this.sources, this.settings);
        this.reconstructionMode = "visual_hull";
        this.intelligentAssembly = null;
        this.currentMesh = result.mesh;
        this.currentParts = result.parts || null;
        this.currentStats = { ...result.stats, truth_state: "rough_visual_hull", reconstruction_mode: "visual_hull" };
        const viewportStats = this.viewport.setCustomMesh(result.mesh, {
          semanticId: "image.interpretation",
          label: this.settings.name || "Image-Derived 3D Draft",
          color: this.settings.mode === "linework" ? [0.36,0.55,0.82,1] : this.settings.mode === "relief" ? [0.55,0.42,0.72,1] : [0.20,0.62,0.55,1],
          metadata: { version: VERSION, settings: JSON.parse(JSON.stringify(this.settings)), stats: this.currentStats },
          parameters: {
            image_width_mm: this.settings.widthMm,
            image_height_mm: this.settings.heightMm,
            image_depth_mm: this.settings.depthMm
          }
        });
        this.generated = true;
        this.onModeChange({ active: true, generated: true, forge: this, stats: { ...this.currentStats, ...viewportStats } });
        this.renderAll();
        if (!options.quiet) this.notify([`Built from ${result.stats.method}.`,...(result.stats.notes||[])].join(" "));
      } catch (error) {
        this.notify(error.message, true);
      }
    }

    exportStl() {
      if (!this.currentMesh) return this.notify("Generate an image-derived 3D draft before exporting STL.", true);
      const scale=resolveScaleFromReferences(this.sources,this.settings);
      if(!scale.complete)return this.notify("STL export is blocked because real scale is not fully resolved. Add a trusted measurement and full-object references for the remaining axes before manufacturing export.",true);
      const safeName = String(this.settings.name || "continuum-image-draft").trim().replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "") || "continuum-image-draft";
      downloadBlob(stlBlob(this.currentMesh, safeName), `${safeName}-INFERRED-DRAFT.stl`);
      this.notify("Draft STL exported locally. No printer was contacted. Verify dimensions, watertightness, material, and loads before fabrication.");
    }

    exportInterpretation() {
      if (!this.sources.front) return;
      const payload = {
        format: "sentra.continuum.image-interpretation.v1",
        version: VERSION,
        created_at: new Date().toISOString(),
        truth_state: "inferred",
        warning: "This package records a visual extrapolation, not measured or engineering-verified geometry.",
        settings: JSON.parse(JSON.stringify(this.settings)),
        sources: {},
        mesh_summary: this.currentMesh ? {
          vertices: this.currentMesh.positions.length / 3,
          triangles: this.currentMesh.indices.length / 3,
          bounds_mm: this.currentMesh.bounds
        } : null,
        interpretation_stats: this.currentStats,
        reconstruction_mode: this.reconstructionMode,
        visual_decomposition: this.intelligentAnalyses.front ? JSON.parse(JSON.stringify(this.intelligentAnalyses)) : null,
        component_summary: this.intelligentAssembly ? this.intelligentAssembly.components.map(item => ({ id:item.id,label:item.label,category:item.category,confidence:item.confidence,truth_state:item.truth_state,depth_mm:item.depth_mm })) : [],
        reference_calibration: JSON.parse(JSON.stringify(this.calibration||{})),
        segmentation_ready: Boolean(this.analysisReady),
        permanent_continuum_learning: { model_version:Number(this.permanentLearning?.model_version||0), permanent_storage:Boolean(this.permanentLearning?.permanent_storage), learned_priors_applied:Object.fromEntries(VIEW_KEYS.map(view=>[view,[...(this.sources[view]?.learnedPriorIds||[])]])), remote_sentra_model_weights_changed:false }
        ,structural_audit: this.structuralAudit ? JSON.parse(JSON.stringify(this.structuralAudit)) : null
        ,analysis_passes: JSON.parse(JSON.stringify(this.analysisPasses||[]))
      };
      for (const view of VIEW_KEYS) {
        const source = this.sources[view];
        if (!source) continue;
        payload.sources[view] = {
          filename: source.name,
          mime: source.mime,
          original_pixels: [source.originalWidth, source.originalHeight],
          working_pixels: [source.width, source.height],
          thumbnail_data_url: source.thumbnail,
          mask_rle: encodeMaskRle(source.mask),
          object_bounds: source.objectBounds || maskBounds(source.mask,source.width,source.height),
          mask_settings: JSON.parse(JSON.stringify(source.maskSettings||{})),
          reference_scope: source.scope,
          covered_region: source.region,
          projection_class: source.projection
          ,reference_transform: JSON.parse(JSON.stringify(source.referenceTransform||{}))
          ,manual_landmarks: JSON.parse(JSON.stringify(source.manualLandmarks||{}))
          ,manual_evidence_points: JSON.parse(JSON.stringify(cleanManualEvidencePoints(source.manualEvidencePoints,view)))
          ,learning_recorded_at: source.guidanceLearnedAt||null
          ,original_preserved: true
        };
      }
      const safeName = String(this.settings.name || "continuum-image-draft").trim().replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "") || "continuum-image-draft";
      downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), `${safeName}.continuum-image.json`);
      this.notify("The local image-interpretation package was saved with its assumptions and inferred-truth label.");
    }

    inspectorHtml() {
      const count = VIEW_KEYS.filter(view => this.sources[view]).length;
      const stats = this.currentStats;
      const sourceList = VIEW_KEYS.filter(view => this.sources[view]).map(view => `${view.toUpperCase()}: ${esc(this.sources[view].name)}`).join("<br>") || "No source image loaded.";
      const intelligent = this.reconstructionMode === "intelligent" && this.intelligentAssembly;
      const stateLabel = intelligent ? `STRUCTURAL ASSEMBLY · ${this.intelligentAssembly.components.length} MANIPULABLE COMPONENTS · ${Number(stats?.reprojection_passed_components||0)} REPROJECT PASSED · ${Number(stats?.reprojection_review_components||0)+Number(stats?.reprojection_needs_work_components||0)} REVIEW` : this.analysisReady ? `100% DIGITAL ANCHOR REGISTRATION · ${this.intelligentAnalyses.front?.components?.length||0} COMPONENTS` : this.structuralAudit ? `${this.structuralAudit.registration_percent}% REGISTRATION · BUILD BLOCKED` : "ROUGH VISUAL HULL";
      const scale=resolveScaleFromReferences(this.sources,this.settings),relative=relativeShapeFromReferences(this.sources); const relativeValue=axis=>axis==="height"?1:axis==="width"?relative.width_to_height:relative.depth_to_height,dim=(axis)=>scale[axis]?`${Number(scale[axis]).toFixed(2)} mm${scale.axes?.[axis]==="measured"?" measured":" derived"}`:relativeValue(axis)?`${Number(relativeValue(axis)).toFixed(3)} × HEIGHT · RELATIVE`:"UNRESOLVED",scaleLabel=scale.state==="unresolved"&&relative.interpreted?"UNRESOLVED mm · RELATIVE SHAPE ACTIVE":String(scale.state||"unresolved").toUpperCase();
      return `<div class="imageInspectorCard"><strong>${esc(this.settings.name || "Image-Derived Concept")}</strong><span>${esc(stateLabel)}</span><p>${sourceList}</p></div>
        <div class="imageInspectorGrid"><div><span>Method</span><strong>${esc(stats?.method || this.settings.mode)}</strong></div><div><span>Views</span><strong>${count}</strong></div><div><span>Width</span><strong>${esc(dim("width"))}</strong></div><div><span>Height</span><strong>${esc(dim("height"))}</strong></div><div><span>Depth</span><strong>${esc(dim("depth"))}</strong></div><div><span>Scale</span><strong>${esc(scaleLabel)}</strong></div><div><span>Reprojection</span><strong>${intelligent?`${Number(stats?.reprojection_passed_components||0)} PASS · ${Number(stats?.reprojection_review_components||0)} REVIEW · ${Number(stats?.reprojection_needs_work_components||0)} NEEDS WORK`:"NOT RUN"}</strong></div><div><span>Depth authority</span><strong>${stats?.component_local_visual_hull?"COMPONENT-LOCAL SIDE/TOP INTERSECTION":"NOT BUILT"}</strong></div></div>
        <div class="lockedCard"><strong>Truth boundary.</strong><br>Pixels can suggest form, but they cannot prove hidden geometry, scale, wall thickness, material, tolerances, or strength. Add measured dimensions and more viewpoints before treating this as a manufacturing candidate.</div>`;
    }
  }

  global.ContinuumImageForgeDiagnostics = { maskBounds, regionCrop, remapAnalysisFromCrop, analysisToObjectSpace, calibrationForSources, segmentationMetrics, normalizeReferenceMeta, sourceSupportsRegion, sourceRegistrationReadiness, resolveScaleFromReferences, relativeShapeFromReferences, reconstructionDimensions, cleanManualEvidencePoints, ownerEvidenceGroups, ownerConfirmedComponentAnalysis, mergeOwnerConfirmedComponents, evidenceAxisLabels, broadRegionForPart, regionAgreement, landmarkRegistration, semanticSideForPart, semanticPlacementCheck, semanticPlacementIntegrity, consensusAnalysis, landmarkConsensus, secondaryPlacementAgreement, localStructuralRegionAnalysis, recoveredStructuralRegion, mergeObservedAndRecovered, recoveryAnchorDefinition, maskBoundsAlongAnchors, anchorBoundedRecoveryAnalysis, passAllowsPart, maskedHorizontalSpan, maskedVerticalSpan, globalSideEnvelopeEvidence, globalTopEnvelopeEvidence, localSideDepthEvidence, localTopDepthEvidence, extractDetailCurves, attachSurfaceDetailEvidence, localFrontLandmarks, localBackLandmarks, localSideLandmarks, localTopLandmarks, landmarkAuthorityForView, anatomicalRegionCrop, normalizeForgeWindowLayout, sourceCorrectionSignature, sourceLearningContext };
  global.ContinuumImageForge = ContinuumImageForge;
})(window);
