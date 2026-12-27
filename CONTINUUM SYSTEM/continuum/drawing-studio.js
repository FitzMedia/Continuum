"use strict";

(function drawingStudioModule(global) {
  const Studio = global.ContinuumStudio2D;
  if (!Studio) throw new Error("ContinuumStudio2D must load before Drawing Studio.");

  const STORAGE_KEY = "sentra.continuum.drawing-studio.v1";
  const WORKSPACE_KEY = "sentra.continuum.drawing-workspace.v2";
  const BIG = "\"stored-in-database\"";
  const clone = Studio.clone;
  const clamp = Studio.clamp;
  const uid = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const escapeXml = value => String(value).replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&apos;"})[char]);
  const safeAttr = value => escapeXml(value == null ? "" : value);

  class ContinuumDrawingStudio {
    constructor(options = {}) {
      this.notify = typeof options.notify === "function" ? options.notify : (() => {});
      this.onCreate3D = typeof options.onCreate3D === "function" ? options.onCreate3D : (async () => false);
      this.document = this.load() || this.freshDocument();
      this.tool = "select";
      this.selectedId = null;
      this.drag = null;
      this.preview = null;
      this.history = [];
      this.future = [];
      this.zoom = 1;
      this.pan = { x: 0, y: 0 };
      this.selectionRegion = null;
      this.clipboard = null;
      this.cloneSample = null;
      this.rasterStroke = null;
      this.spacePan = false;
      this.panelDrag = null;
      this.workspaceState = this.loadWorkspaceState();
      this.inject();
      this.bind();
      this.renderAll();
      // Extension point: modules loaded after this file (e.g. image
      // adjustments) register with ContinuumDrawingStudio.extend(fn) and are
      // applied to the live instance whether they load before or after it.
      ContinuumDrawingStudio.instance = this;
      for (const extension of ContinuumDrawingStudio.extensions) extension(this);
      this.restoreBig();
    }

    freshDocument() {
      const layer = Studio.normalizeLayer({ id: uid("layer"), name: "Artwork", visible: true, locked: false }, 0);
      return Studio.migrateDocument({
        version: 2,
        name: "Untitled Visual",
        width: 1600,
        height: 900,
        background: "#f4f1e8",
        colorProfile: "sRGB IEC61966-2.1",
        bitDepth: 8,
        grid: true,
        snap: true,
        gridSize: 20,
        activeLayerId: layer.id,
        layers: [layer],
        elements: [],
        guides: { horizontal: [], vertical: [] },
        updatedAt: new Date().toISOString()
      });
    }

    // Small drawings are saved in the quick store. Ones with big pictures go to
    // the browser's database, which has room for them.
    bigStore(mode, work) {
      this.bigStoreOpen = this.bigStoreOpen || new Promise((resolve, reject) => { const ask = indexedDB.open("continuum-drawing", 1); ask.onupgradeneeded = () => ask.result.createObjectStore("documents"); ask.onsuccess = () => resolve(ask.result); ask.onerror = () => reject(ask.error); });
      return this.bigStoreOpen.then(db => new Promise((resolve, reject) => { const task = db.transaction("documents", mode), ask = work(task.objectStore("documents")); task.oncomplete = () => resolve(ask.result); task.onerror = task.onabort = () => reject(task.error || new Error("full")); }));
    }
    async restoreBig() {
      if (localStorage.getItem(STORAGE_KEY) !== BIG) return;
      try {
        const value = await this.bigStore("readonly", store => store.get("current"));
        if (!value || !Array.isArray(value.layers) || this.document.elements.length || this.history.length) return;
        this.document = Studio.migrateDocument(value); this.renderAll(); this.fit();
      } catch (_) { this.notify("Your last drawing could not be loaded.", true); }
    }
    saveState(text) { const status = this.panel?.querySelector("#drawingSaveState"); if (status) status.textContent = text; }

    load() {
      try {
        const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
        if (!value || !Array.isArray(value.layers) || !Array.isArray(value.elements)) return null;
        return Studio.migrateDocument(value);
      } catch (_) { return null; }
    }

    save() {
      this.document.updatedAt = new Date().toISOString();
      let size = 0;
      for (const element of this.document.elements) size += (element.href?.length || 0) + (element.sourceDataUrl?.length || 0);
      for (const layer of this.document.layers) size += layer.mask?.raster?.length || 0;
      clearTimeout(this.bigSave);
      if (size < 4e6) try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.document)); this.saveState("Saved"); return; } catch (_) { /* no room: use the big store */ }
      this.saveState("Saving…");
      this.bigSave = setTimeout(async () => {
        try { await this.bigStore("readwrite", store => store.put(clone(this.document), "current")); localStorage.setItem(STORAGE_KEY, BIG); this.saveState("Saved"); }
        catch (_) { this.saveState("Not saved"); this.notify("This drawing is too big to save here. Use File › Save drawing to keep it.", true); }
      }, 500);
    }

    inject() {
      const style = document.createElement("style");
      style.textContent = `
.drawingStudio{position:fixed;inset:0;z-index:120;background:rgb(var(--bg0-rgb));color:var(--text);display:grid;grid-template-rows:48px minmax(0,1fr) 24px;opacity:0;pointer-events:none;transform:scale(.995);transition:opacity .18s ease,transform .18s ease;font-family:var(--font)}
.drawingStudio.open{opacity:1;pointer-events:auto;transform:none}.drawingTop{display:flex;align-items:center;gap:9px;padding:0 10px;background:rgb(var(--bg1-rgb));border-bottom:1px solid rgb(var(--line-rgb))}.drawingBrand{display:flex;align-items:center;gap:8px;min-width:225px}.drawingMonogram{width:30px;height:30px;border:1px solid rgb(var(--accent-rgb) / 0.48);border-radius:8px;display:grid;place-items:center;color:rgb(var(--accent-rgb));font:800 12.5px var(--font)}.drawingBrand strong{display:block;font:600 12.5px var(--font)}.drawingBrand span{display:block;color:var(--muted);font-size:11.5px;letter-spacing:.12em;margin-top:2px}.drawingDocName{flex:1;display:flex;justify-content:center}.drawingDocName input{width:min(390px,100%);border:0;border-bottom:1px solid rgb(var(--line2-rgb));background:transparent;color:var(--text);text-align:center;padding:6px;font:500 12px var(--font);outline:none}.drawingTopActions{display:flex;gap:4px;align-items:center}.drawingTop button,.drawingPanel button{border:1px solid rgb(var(--line2-rgb));background:linear-gradient(180deg,rgb(var(--bg3-rgb)),rgb(var(--bg2-rgb)));color:var(--text);border-radius:5px;padding:6px 8px;font-size:11.5px;font-weight:800;letter-spacing:.04em;box-shadow:inset 0 1px rgba(255,255,255,.045),0 1px 2px rgba(0,0,0,.45);transition:border-color .12s,color .12s,background .12s,transform .08s,box-shadow .12s}.drawingTop button:hover,.drawingPanel button:hover{border-color:rgb(var(--accent-rgb));color:var(--text);background:linear-gradient(180deg,rgb(var(--line-rgb)),rgb(var(--bg3-rgb)))}.drawingTop button:active,.drawingPanel button:active{transform:translateY(1px);box-shadow:inset 0 1px 3px rgba(0,0,0,.55)}.drawingTop button.primary,.drawing3dAction{background:linear-gradient(180deg,rgb(var(--accent-rgb)),rgb(var(--accent-rgb)))!important;border-color:rgb(var(--accent-rgb))!important;color:var(--on-accent)!important;box-shadow:inset 0 1px rgba(255,255,255,.35),0 2px 8px rgb(var(--accent-rgb) / 0.22)!important}.drawingTop button.close{font-size:15px;width:30px;padding:4px}
.drawingBody{min-height:0;display:grid;grid-template-columns:92px 218px minmax(360px,1fr) 258px;background:rgb(var(--bg0-rgb))}.drawingToolRail{padding:7px 7px 18px;border-right:1px solid rgb(var(--line2-rgb));background:linear-gradient(180deg,rgb(var(--bg2-rgb)) 0%,rgb(var(--bg1-rgb)) 100%);display:flex;flex-direction:column;gap:4px;overflow:auto}.drawingTool{width:76px;min-height:36px;padding:5px 7px!important;display:grid;grid-template-columns:22px minmax(0,1fr);align-items:center;justify-items:start;gap:6px;background:linear-gradient(180deg,rgb(var(--bg3-rgb)),rgb(var(--bg2-rgb)))!important;border:1px solid rgb(var(--line2-rgb))!important;color:var(--muted)!important;border-radius:5px!important;box-shadow:inset 0 1px rgba(255,255,255,.035),0 1px 2px rgba(0,0,0,.42);transition:background .12s,border-color .12s,color .12s,transform .08s,box-shadow .12s}.drawingTool i{font-style:normal;font-size:15px;width:22px;text-align:center;color:var(--soft)}.drawingTool span{font-size:11.5px;letter-spacing:.065em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.drawingTool:hover{background:linear-gradient(180deg,rgb(var(--bg3-rgb)),rgb(var(--bg2-rgb)))!important;border-color:rgb(var(--line2-rgb))!important;color:var(--text)!important}.drawingTool.active{background:linear-gradient(180deg,rgb(var(--line-rgb)),rgb(var(--bg3-rgb)))!important;border-color:rgb(var(--accent-rgb))!important;color:var(--text)!important;box-shadow:inset 3px 0 rgb(var(--accent-rgb)),inset 0 1px rgba(255,255,255,.05),0 0 0 1px rgb(var(--accent-rgb) / 0.08)}.drawingTool:active{transform:translateY(1px)}.drawingDivider{height:auto;background:transparent;margin:7px 0 2px;padding:5px 3px 3px;border-top:1px solid rgb(var(--line-rgb))}.drawingDivider:after{content:""}.drawingToolSection{margin:7px 2px 2px;padding:6px 3px 3px;border-top:1px solid rgb(var(--line-rgb));color:var(--muted);font-size:11.5px;font-weight:900;letter-spacing:.17em}
.drawingToolRail{overflow-y:scroll!important;overflow-x:hidden!important;scrollbar-gutter:stable}.drawingToolRail::-webkit-scrollbar,.drawingPanel::-webkit-scrollbar{width:11px;height:11px}.drawingToolRail::-webkit-scrollbar-track,.drawingPanel::-webkit-scrollbar-track{background:rgb(var(--bg0-rgb));border-left:1px solid rgb(var(--line-rgb))}.drawingToolRail::-webkit-scrollbar-thumb,.drawingPanel::-webkit-scrollbar-thumb{background:linear-gradient(90deg,rgb(var(--line-rgb)),#52666e);border:2px solid rgb(var(--line-rgb));border-radius:8px}.drawingToolRail::-webkit-scrollbar-thumb:hover,.drawingPanel::-webkit-scrollbar-thumb:hover{background:#627981}.drawingEraserToolbarGroup{display:grid;gap:4px;margin:6px 0 4px;padding:7px 0 8px;border-top:1px solid rgb(var(--line2-rgb));border-bottom:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg1-rgb))}.drawingToolGroupLabel{display:block;text-align:left;color:rgb(var(--accent-rgb));font-size:11.5px;font-weight:900;letter-spacing:.16em;padding:0 4px 2px}.drawingEraserToolbarGroup .drawingTool{margin:0}.drawingEraserToolbarGroup .drawingTool.active{box-shadow:inset 3px 0 rgb(var(--accent-rgb)),0 0 0 1px rgb(var(--accent-rgb) / 0.08)}
.drawingPanel{min-height:0;border-right:1px solid rgb(var(--line-rgb));background:linear-gradient(180deg,rgb(var(--bg2-rgb)),rgb(var(--bg1-rgb)));padding:10px;overflow:auto}.drawingRight{border-right:0;border-left:1px solid rgb(var(--line-rgb))}.drawingPanel h3{margin:0 0 8px;color:rgb(var(--accent-rgb));font-size:11.5px;letter-spacing:.16em}.drawingPanel h4{margin:12px 0 6px;color:var(--muted);font-size:11.5px;letter-spacing:.12em}.drawingPreset{display:grid;grid-template-columns:1fr 1fr;gap:4px}.drawingPreset button{padding:7px 4px}.drawingField{margin-bottom:7px}.drawingField label{display:flex;justify-content:space-between;color:var(--muted);font-size:11.5px;margin-bottom:3px}.drawingField input,.drawingField select{width:100%;box-sizing:border-box;border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg0-rgb));color:var(--text);border-radius:6px;padding:6px;font-size:11.5px}.drawingField input[type=color]{height:28px;padding:2px}.drawingRow{display:grid;grid-template-columns:1fr 1fr;gap:4px}.drawingCheck{display:flex;align-items:center;gap:5px;color:var(--muted);font-size:11.5px;margin:6px 0}.drawingCheck input{accent-color:rgb(var(--accent-rgb))}.drawingTruth{border-left:2px solid rgb(var(--accent-rgb));padding:6px 7px;background:rgb(var(--accent-rgb) / 0.04);color:var(--muted);font-size:11.5px;line-height:1.5;margin-top:9px}.drawingTiny{font-size:11.5px;color:var(--muted);line-height:1.45}.drawingSectionActions{display:grid;grid-template-columns:1fr 1fr;gap:4px}.drawingDanger{border-color:rgb(var(--line2-rgb))!important;color:#dc8d8d!important}
.drawingStage{position:relative;min-width:0;min-height:0;overflow:hidden;padding-right:15px;padding-bottom:15px;background-color:rgb(var(--bg2-rgb));background-image:radial-gradient(circle at 1px 1px,rgba(210,220,226,.10) 1px,transparent 1.2px),radial-gradient(circle at 50% 40%,rgb(var(--accent-rgb) / 0.045),transparent 42%);background-size:24px 24px,100% 100%;background-position:0 0,0 0}.drawingStage:before{content:"";position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 100px rgba(0,0,0,.28)}.drawingViewport{position:absolute;left:0;top:0;right:15px;bottom:15px;overflow:hidden;touch-action:none}.drawingArtboard{position:absolute;left:50%;top:50%;width:1600px;height:900px;transform-origin:0 0;background:#f4f1e8;box-shadow:0 0 0 1px rgba(235,241,238,.20),0 28px 90px rgba(0,0,0,.62);overflow:hidden}.drawingGrid{position:absolute;inset:0;pointer-events:none;opacity:.18;background-image:linear-gradient(to right,#6f7480 1px,transparent 1px),linear-gradient(to bottom,#6f7480 1px,transparent 1px);background-size:20px 20px}.drawingArtboard svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;touch-action:none}.drawingSelection{fill:none;stroke:rgb(var(--accent-rgb));stroke-width:2;stroke-dasharray:8 5;vector-effect:non-scaling-stroke;pointer-events:none}.drawingGuide{stroke:rgb(var(--accent-rgb));stroke-width:1;vector-effect:non-scaling-stroke;opacity:.65;pointer-events:none}.drawingMaskCursor{fill:none;stroke:rgb(var(--accent-rgb));stroke-width:1.5;vector-effect:non-scaling-stroke;pointer-events:none}.drawingCursor{position:absolute;left:10px;bottom:10px;display:flex;gap:5px}.drawingChip{border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg1-rgb) / 0.88);border-radius:999px;padding:5px 7px;color:var(--muted);font-size:11.5px;letter-spacing:.07em}.drawingChip.gold{color:rgb(var(--accent-rgb));border-color:rgb(var(--line2-rgb))}.drawingEmpty{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:var(--muted);text-align:center;pointer-events:none}.drawingEmpty strong{display:block;font:500 22px var(--font)}.drawingEmpty span{display:block;font-size:11.5px;margin-top:5px}.drawingZoom{position:absolute;right:10px;bottom:10px;display:flex;align-items:center;gap:3px;border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg1-rgb) / 0.9);padding:3px;border-radius:8px}.drawingZoom button{width:28px;height:24px;padding:0;border:0;background:transparent;color:var(--text)}.drawingZoom span{min-width:42px;text-align:center;font-size:11.5px;color:var(--muted)}.drawingZoom input[type=range]{width:110px;accent-color:rgb(var(--accent-rgb))}.drawingNavigator{position:absolute;left:10px;top:10px;width:150px;height:92px;border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg0-rgb) / 0.9);border-radius:8px;overflow:hidden;box-shadow:0 10px 30px rgba(0,0,0,.35);z-index:3}.drawingNavigator svg{width:100%;height:100%;display:block;background:rgb(var(--bg2-rgb))}.drawingNavigatorFrame{fill:none;stroke:rgb(var(--accent-rgb));stroke-width:2;vector-effect:non-scaling-stroke}.drawingPanelHandle{position:sticky;top:-10px;z-index:12;margin:-10px -10px 8px;padding:6px 7px;display:flex;align-items:center;justify-content:space-between;gap:6px;background:rgb(var(--bg2-rgb));border-bottom:1px solid rgb(var(--line2-rgb));cursor:grab}.drawingPanelHandle strong{font-size:11.5px;letter-spacing:.12em;color:var(--muted)}.drawingPanelHandle div{display:flex;gap:3px}.drawingPanelHandle button{padding:3px 5px!important;font-size:11.5px!important}.drawingPanel.floating{position:fixed!important;z-index:180!important;width:280px!important;height:min(72vh,720px)!important;min-width:190px;min-height:180px;resize:both;overflow:auto!important;box-shadow:0 24px 80px rgba(0,0,0,.72);border:1px solid rgb(var(--line2-rgb))!important;border-radius:9px;left:70px;top:70px}.drawingPanel.floating .drawingPanelHandle{top:0;margin:-10px -10px 8px}.drawingToolRail{scrollbar-width:thin;scrollbar-color:rgb(var(--line-rgb)) rgb(var(--bg1-rgb))}.drawingPanel,.drawingToolRail{overscroll-behavior:contain}.drawingViewport{cursor:default}.drawingViewport.panning,.drawingViewport.spacePan{cursor:grabbing!important}.drawingCanvasHelp{position:absolute;left:50%;top:10px;transform:translateX(-50%);z-index:4;border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg0-rgb) / 0.88);border-radius:999px;padding:5px 9px;color:var(--muted);font-size:11.5px;pointer-events:none}.drawingCanvasHelp b{color:rgb(var(--accent-rgb))}.drawingPopoutNotice{font-size:11.5px;color:var(--muted);margin-left:auto;white-space:nowrap}
.layerList{display:grid;gap:5px}.layerItem{display:grid;grid-template-columns:24px minmax(0,1fr) 24px 24px;align-items:center;gap:3px;border:1px solid rgb(var(--line2-rgb));border-radius:5px;padding:5px;background:linear-gradient(180deg,rgb(var(--bg2-rgb)),rgb(var(--bg1-rgb)));box-shadow:inset 0 1px rgba(255,255,255,.02)}.layerItem.active{border-color:rgb(var(--accent-rgb) / 0.62);background:linear-gradient(180deg,rgb(var(--line-rgb) / 0.36),rgb(var(--bg3-rgb) / 0.36));box-shadow:inset 3px 0 rgb(var(--accent-rgb))}.layerItem button{padding:4px!important;border:0!important;background:transparent!important;box-shadow:none!important}.layerItem button:hover{background:rgb(var(--bg3-rgb))!important}.layerItem button.layerTrash:hover{color:#ff8e8e!important;background:rgb(var(--bg3-rgb))!important}.layerItem strong{font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.layerItem span{font-size:11.5px;color:var(--muted);display:block;margin-top:2px}.layerActions{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-top:7px}.layerActions button{padding:7px 5px}.layerActions .layerDeleteAction{border-color:rgb(var(--line2-rgb));color:#e49a9a}.layerActions .layerDeleteAction:hover{border-color:#b35d66;color:var(--text);background:linear-gradient(180deg,rgb(var(--bg3-rgb)),rgb(var(--bg2-rgb)))}.drawingStatus{display:flex;align-items:center;justify-content:space-between;padding:0 9px;border-top:1px solid rgb(var(--line-rgb));background:rgb(var(--bg1-rgb));color:var(--muted);font-size:11.5px;letter-spacing:.07em}.drawingStatus strong{color:rgb(var(--accent-rgb))}.drawingSelectionCard{border:1px solid rgb(var(--line2-rgb));border-radius:7px;padding:7px;background:rgb(var(--bg1-rgb));color:var(--muted);font-size:11.5px;line-height:1.5}.drawingSelectionCard strong{display:block;color:var(--text);font-size:11.5px;margin-bottom:3px}.drawing3dAction{width:100%;background:rgb(var(--accent-rgb))!important;border-color:rgb(var(--accent-rgb))!important;color:var(--on-accent)!important;font-weight:900!important}
.drawingCanvasVScroll{position:absolute;right:1px;top:0;bottom:15px;width:14px;z-index:8;background:rgb(var(--bg1-rgb));border-left:1px solid rgb(var(--line-rgb));display:flex;align-items:center;justify-content:center}.drawingCanvasHScroll{position:absolute;left:0;right:15px;bottom:1px;height:14px;z-index:8;background:rgb(var(--bg1-rgb));border-top:1px solid rgb(var(--line-rgb));display:flex;align-items:center}.drawingCanvasVScroll input{appearance:none;-webkit-appearance:none;writing-mode:vertical-lr;direction:rtl;width:12px;height:calc(100% - 4px);background:transparent}.drawingCanvasHScroll input{appearance:none;-webkit-appearance:none;width:100%;height:12px;background:transparent}.drawingCanvasVScroll input::-webkit-slider-runnable-track{width:8px;background:rgb(var(--bg2-rgb));border:1px solid rgb(var(--line-rgb));border-radius:7px}.drawingCanvasHScroll input::-webkit-slider-runnable-track{height:8px;background:rgb(var(--bg2-rgb));border:1px solid rgb(var(--line-rgb));border-radius:7px}.drawingCanvasVScroll input::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;width:10px;height:44px;margin-left:-2px;background:linear-gradient(90deg,rgb(var(--line-rgb)),#6d858e);border:1px solid rgb(var(--line2-rgb));border-radius:7px;box-shadow:0 1px 3px rgba(0,0,0,.55)}.drawingCanvasHScroll input::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;width:54px;height:10px;margin-top:-2px;background:linear-gradient(180deg,#526970,rgb(var(--line-rgb)));border:1px solid rgb(var(--line2-rgb));border-radius:7px;box-shadow:0 1px 3px rgba(0,0,0,.55)}.drawingCanvasVScroll input::-webkit-slider-thumb:hover,.drawingCanvasHScroll input::-webkit-slider-thumb:hover{background:#6f8a93}.drawingCanvasCorner{position:absolute;right:0;bottom:0;width:15px;height:15px;background:rgb(var(--bg1-rgb));border-left:1px solid rgb(var(--line-rgb));border-top:1px solid rgb(var(--line-rgb));z-index:9}.drawingCanvasScrollLabel{position:absolute;right:20px;bottom:20px;z-index:4;color:var(--muted);font-size:11.5px;letter-spacing:.08em;pointer-events:none}@media(max-width:1050px){.drawingBody{grid-template-columns:82px 188px minmax(340px,1fr)}.drawingRight{position:absolute;right:0;top:48px;bottom:24px;width:238px;z-index:4;box-shadow:-22px 0 55px rgba(0,0,0,.45)}.drawingBrand{min-width:170px}}

.drawingWorkspaceMenu{position:absolute;right:12px;top:54px;z-index:210;width:260px;border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg1-rgb) / 0.98);box-shadow:0 24px 80px rgba(0,0,0,.66);border-radius:10px;padding:9px;display:none}.drawingWorkspaceMenu.open{display:block}.drawingWorkspaceMenu h3{margin:0 0 7px;color:rgb(var(--accent-rgb));font-size:11.5px;letter-spacing:.14em}.drawingWorkspaceMenu p{margin:0 0 8px;color:var(--muted);font-size:11.5px;line-height:1.5}.drawingWorkspaceGrid{display:grid;grid-template-columns:1fr 1fr;gap:5px}.drawingWorkspaceMenu button{width:100%;padding:8px 5px}.drawingStudio.hideSidePanels .drawingLeft,.drawingStudio.hideSidePanels .drawingRight{display:none!important}.drawingStudio.hideSidePanels .drawingBody{grid-template-columns:92px minmax(360px,1fr)!important}.drawingStudio.focusCanvas .drawingLeft,.drawingStudio.focusCanvas .drawingRight,.drawingStudio.focusCanvas .drawingToolRail{display:none!important}.drawingStudio.focusCanvas .drawingBody{grid-template-columns:minmax(360px,1fr)!important}.drawingStudio.focusCanvas .drawingTop{opacity:.28;transition:opacity .18s}.drawingStudio.focusCanvas .drawingTop:hover{opacity:1}.drawingStudio.focusCanvas .drawingStatus{opacity:.35}.drawingPanel.floating{max-width:calc(100vw - 20px);max-height:calc(100vh - 70px)}.drawingPanel.floating.snapLeft{left:8px!important;top:58px!important;height:calc(100vh - 92px)!important}.drawingPanel.floating.snapRight{left:auto!important;right:8px!important;top:58px!important;height:calc(100vh - 92px)!important}.drawingPanelHandle:after{content:"⋮⋮";color:var(--muted);font-size:11.5px;letter-spacing:-2px;margin-left:4px}.drawingStageCoordinates{position:absolute;right:12px;top:12px;z-index:4;border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg0-rgb) / 0.82);border-radius:6px;padding:4px 7px;color:var(--muted);font-size:11.5px;pointer-events:none}.drawingStageCoordinates b{color:var(--soft)}.drawingQuickNav{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);z-index:4;display:flex;gap:4px;border:1px solid rgb(var(--line2-rgb));background:rgb(var(--bg1-rgb) / 0.88);padding:4px;border-radius:8px}.drawingQuickNav button{border:0;background:transparent;color:var(--muted);font-size:11.5px;padding:5px 7px;border-radius:5px}.drawingQuickNav button:hover{background:rgb(var(--bg3-rgb));color:rgb(var(--accent-rgb))}
@media(max-width:720px){.drawingBrand>div:last-child{display:none}.drawingTopActions button:not(.close){display:none}.drawingBody{grid-template-columns:74px minmax(280px,1fr)}.drawingPanel:not(.drawingRight){display:none}.drawingRight{width:220px;transform:translateX(100%);pointer-events:none}}
`;
      document.head.appendChild(style);

      const panel = document.createElement("section");
      panel.className = "drawingStudio";
      panel.id = "drawingStudio";
      panel.setAttribute("aria-hidden", "true");
      panel.tabIndex = -1;
      panel.innerHTML = `
<header class="drawingTop">
  <div class="drawingBrand"><div class="drawingMonogram">C</div><div><strong>Continuum · 2D Studio</strong><span>PROFESSIONAL IMAGE + DRAWING WORKSPACE</span></div></div>
  <div class="drawingDocName"><input id="drawingName" value="Untitled Visual" aria-label="Document name"></div>
  <div class="drawingTopActions"><button id="drawingNew" type="button">NEW</button><button id="drawingImportImage" type="button">IMPORT IMAGE</button><button id="drawingExportProject" type="button">PROJECT</button><button id="drawingExportSvg" type="button">SVG</button><button id="drawingExportPng" type="button">PNG</button><button id="drawingExportJpg" type="button">JPG</button><button id="drawingExportWebp" type="button">WEBP</button><button id="drawingWorkspace" type="button">WORKSPACE</button><button id="drawingPopOut" type="button">POP OUT</button><button class="primary" id="drawingCreate3DTop" type="button">CREATE 3D</button><button class="close" id="drawingClose" type="button" aria-label="Close">×</button></div>
  <input id="drawingImageFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.psd,.psb" hidden>
</header>
<div class="drawingWorkspaceMenu" id="drawingWorkspaceMenu"><h3>WORKSPACE</h3><p>Layouts stay local to this machine and restore when Drawing Studio opens.</p><div class="drawingWorkspaceGrid"><button data-workspace-preset="draw" type="button">DRAW</button><button data-workspace-preset="focus" type="button">FOCUS</button><button data-workspace-preset="review" type="button">REVIEW</button><button data-workspace-preset="reset" type="button">RESET</button><button id="drawingToggleSidePanels" type="button">SIDE PANELS</button><button id="drawingToggleAllPanels" type="button">ALL PANELS</button></div></div><main class="drawingBody">
  <nav class="drawingToolRail" aria-label="Drawing tools">
    <div class="drawingToolSection">SELECT</div>
    <button class="drawingTool active" data-drawing-tool="select" type="button" title="Move / Object Select (V)"><i>⌖</i><span>MOVE</span></button>
    <button class="drawingTool" data-drawing-tool="marquee" type="button" title="Rectangular Marquee (M)"><i>▭</i><span>MARQUEE</span></button>
    <button class="drawingTool" data-drawing-tool="ellipse-marquee" type="button" title="Elliptical Marquee"><i>◯</i><span>ELLIPSE SEL</span></button>
    <button class="drawingTool" data-drawing-tool="lasso" type="button" title="Lasso (L)"><i>➰</i><span>LASSO</span></button>
    <button class="drawingTool" data-drawing-tool="crop" type="button" title="Crop (C)"><i>⌗</i><span>CROP</span></button>
    <button class="drawingTool" data-drawing-tool="eyedropper" type="button" title="Eyedropper (I)"><i>⌁</i><span>EYEDROP</span></button>
    <div class="drawingToolSection">PAINT</div>
    <button class="drawingTool" data-drawing-tool="brush" type="button" title="Brush (B)"><i>●</i><span>BRUSH</span></button>
    <button class="drawingTool" data-drawing-tool="pencil" type="button" title="Pencil"><i>✎</i><span>PENCIL</span></button>
    <div class="drawingEraserToolbarGroup" role="group" aria-label="Eraser tools">
      <span class="drawingToolGroupLabel">ERASE</span>
      <button class="drawingTool" data-drawing-tool="eraser" type="button" title="Eraser (E) — erase raster pixels to transparency; vectors fall back to reversible mask erase"><i>⌫</i><span>ERASER</span></button>
      <button class="drawingTool" data-drawing-tool="background-eraser" type="button" title="Background Eraser (Shift+E cycles eraser family)"><i>◩</i><span>BG ERASE</span></button>
      <button class="drawingTool" data-drawing-tool="magic-eraser" type="button" title="Magic Eraser (Shift+E cycles eraser family)"><i>✦</i><span>MAGIC</span></button>
    </div>
    <button class="drawingTool" data-drawing-tool="gradient" type="button" title="Gradient (G)"><i>◩</i><span>GRADIENT</span></button>
    <button class="drawingTool" data-drawing-tool="fill" type="button" title="Paint Bucket"><i>▣</i><span>FILL</span></button>
    <div class="drawingToolSection">RETOUCH</div>
    <button class="drawingTool" data-drawing-tool="clone" type="button" title="Clone Stamp — Alt-click source, then paint"><i>♊</i><span>CLONE</span></button>
    <button class="drawingTool" data-drawing-tool="heal" type="button" title="Healing Brush — Alt-click source, then paint"><i>✚</i><span>HEAL</span></button>
    <button class="drawingTool" data-drawing-tool="blur-brush" type="button" title="Blur brush"><i>◌</i><span>BLUR</span></button>
    <button class="drawingTool" data-drawing-tool="sharpen-brush" type="button" title="Sharpen brush"><i>◇</i><span>SHARPEN</span></button>
    <button class="drawingTool" data-drawing-tool="dodge" type="button" title="Dodge"><i>☀</i><span>DODGE</span></button>
    <button class="drawingTool" data-drawing-tool="burn" type="button" title="Burn"><i>◐</i><span>BURN</span></button>
    <button class="drawingTool" data-drawing-tool="sponge" type="button" title="Sponge / desaturate"><i>◍</i><span>SPONGE</span></button>
    <div class="drawingToolSection">CREATE</div>
    <button class="drawingTool" data-drawing-tool="pen" type="button" title="Pen / Path (P)"><i>⌁</i><span>PATH</span></button>
    <button class="drawingTool" data-drawing-tool="line" type="button"><i>╱</i><span>LINE</span></button>
    <button class="drawingTool" data-drawing-tool="rect" type="button"><i>□</i><span>SHAPE</span></button>
    <button class="drawingTool" data-drawing-tool="ellipse" type="button"><i>○</i><span>ELLIPSE</span></button>
    <button class="drawingTool" data-drawing-tool="text" type="button" title="Type (T)"><i>T</i><span>TYPE</span></button>
    <button class="drawingTool" data-drawing-tool="hand" type="button" title="Hand / Pan (H)"><i>✋</i><span>HAND</span></button>
    <button class="drawingTool" data-drawing-tool="zoom" type="button" title="Zoom (Z)"><i>⌕</i><span>ZOOM</span></button>
    <div class="drawingToolSection">HISTORY</div>
    <button class="drawingTool" id="drawingUndo" type="button"><i>↶</i><span>UNDO</span></button>
    <button class="drawingTool" id="drawingRedo" type="button"><i>↷</i><span>REDO</span></button>
    <button class="drawingTool" id="drawingDelete" type="button"><i>×</i><span>DELETE</span></button>
  </nav>
  <aside class="drawingPanel drawingLeft" id="drawingLeftPanel">
    <div class="drawingPanelHandle"><strong>DOCUMENT + TOOLS</strong><div><button data-panel-float="drawingLeftPanel" type="button">FLOAT</button><button data-panel-dock="drawingLeftPanel" type="button">DOCK</button></div></div>
    <h3>CANVAS + COLOR</h3>
    <div class="drawingPreset"><button data-preset="1920,1080">VIDEO 16:9</button><button data-preset="1080,1080">SOCIAL 1:1</button><button data-preset="1080,1350">POST 4:5</button><button data-preset="1080,1920">STORY 9:16</button></div>
    <div class="drawingRow" style="margin-top:9px"><div class="drawingField"><label>Width</label><input id="drawingWidth" type="number" min="100" max="30000"></div><div class="drawingField"><label>Height</label><input id="drawingHeight" type="number" min="100" max="30000"></div></div>
    <div class="drawingField"><label>Background</label><input id="drawingBackground" type="color"></div>
    <div class="drawingField"><label>Color profile</label><select id="drawingColorProfile">${Studio.COLOR_PROFILES.map(value => `<option>${escapeXml(value)}</option>`).join("")}</select></div>
    <div class="drawingField"><label>Bit depth</label><select id="drawingBitDepth"><option value="8">8-bit</option><option value="16">16-bit metadata</option><option value="32">32-bit metadata</option></select></div>
    <label class="drawingCheck"><input id="drawingGridToggle" type="checkbox"> Precision grid</label><label class="drawingCheck"><input id="drawingSnapToggle" type="checkbox"> Snap to grid</label>
    <div class="drawingField"><label>Grid spacing <span id="drawingGridValue">20 px</span></label><input id="drawingGridSize" type="range" min="5" max="100" step="5"></div>

    <h4>PAINT + VECTOR</h4>
    <div class="drawingRow"><div class="drawingField"><label>Foreground</label><input id="drawingFill" type="color" value="#62d9bb"></div><div class="drawingField"><label>Stroke</label><input id="drawingStroke" type="color" value="#12161b"></div></div>
    <div class="drawingField"><label>Fill mode</label><select id="drawingFillMode"><option value="solid">SOLID</option><option value="linear">LINEAR GRADIENT</option></select></div>
    <div class="drawingRow"><div class="drawingField"><label>Gradient end</label><input id="drawingGradientEnd" type="color" value="#245f70"></div><div class="drawingField"><label>Angle</label><input id="drawingGradientAngle" type="number" min="-360" max="360" value="0"></div></div>
    <div class="drawingField"><label>Stroke width <span id="drawingStrokeValue">4 px</span></label><input id="drawingStrokeWidth" type="range" min="0" max="80" step="1" value="4"></div>
    <div class="drawingField"><label>Object opacity <span id="drawingOpacityValue">100%</span></label><input id="drawingOpacity" type="range" min="1" max="100" step="1" value="100"></div>
    <div class="drawingField"><label>Brush size <span id="drawingBrushValue">36 px</span></label><input id="drawingBrushSize" type="range" min="1" max="500" step="1" value="36"></div>
    <div class="drawingField"><label>Brush hardness <span id="drawingHardnessValue">85%</span></label><input id="drawingBrushHardness" type="range" min="1" max="100" step="1" value="85"></div>
    <div class="drawingField"><label>Stroke smoothing <span id="drawingSmoothingValue">35%</span></label><input id="drawingSmoothing" type="range" min="0" max="100" step="1" value="35"></div>

    <h4>ERASER FAMILY</h4>
    <div class="drawingField"><label>Eraser opacity <span id="drawingEraserOpacityValue">100%</span></label><input id="drawingEraserOpacity" type="range" min="1" max="100" value="100"></div>
    <div class="drawingField"><label>Background sampling</label><select id="drawingBgEraserSampling"><option value="continuous">CONTINUOUS</option><option value="once">ONCE</option><option value="background">BACKGROUND SWATCH</option></select></div>
    <div class="drawingField"><label>Background limits</label><select id="drawingBgEraserLimits"><option value="contiguous">CONTIGUOUS</option><option value="discontiguous">DISCONTIGUOUS</option><option value="find-edges">FIND EDGES</option></select></div>
    <div class="drawingField"><label>Background tolerance <span id="drawingBgToleranceValue">50</span></label><input id="drawingBgTolerance" type="range" min="0" max="255" value="50"></div>
    <div class="drawingRow"><div class="drawingField"><label>Background swatch</label><input id="drawingBgSampleColor" type="color" value="#ffffff"></div><div class="drawingField"><label>Protected foreground</label><input id="drawingEraserForegroundColor" type="color" value="#000000"></div></div>
    <label class="drawingCheck"><input id="drawingBgProtectForeground" type="checkbox"> Protect foreground color</label>
    <div class="drawingField"><label>Magic tolerance <span id="drawingMagicToleranceValue">32</span></label><input id="drawingMagicTolerance" type="range" min="0" max="255" value="32"></div>
    <div class="drawingField"><label>Magic opacity <span id="drawingMagicOpacityValue">100%</span></label><input id="drawingMagicOpacity" type="range" min="1" max="100" value="100"></div>
    <label class="drawingCheck"><input id="drawingMagicContiguous" type="checkbox" checked> Magic Eraser contiguous</label>
    <label class="drawingCheck"><input id="drawingMagicAntiAlias" type="checkbox" checked> Magic Eraser anti-alias</label>
    <div class="drawingTiny">E selects the regular Eraser. Shift+E cycles Eraser → Background Eraser → Magic Eraser. Imported raster images are edited on their reversible working copy; RESTORE SOURCE returns the preserved original.</div>

    <h4>NON-DESTRUCTIVE ADJUSTMENTS</h4>
    <div class="drawingField"><label>Brightness <span id="drawingBrightnessValue">100%</span></label><input id="drawingBrightness" type="range" min="0" max="250" value="100"></div>
    <div class="drawingField"><label>Contrast <span id="drawingContrastValue">100%</span></label><input id="drawingContrast" type="range" min="0" max="250" value="100"></div>
    <div class="drawingField"><label>Saturation <span id="drawingSaturationValue">100%</span></label><input id="drawingSaturation" type="range" min="0" max="300" value="100"></div>
    <div class="drawingField"><label>Hue <span id="drawingHueValue">0°</span></label><input id="drawingHue" type="range" min="-180" max="180" value="0"></div>
    <div class="drawingField"><label>Blur <span id="drawingBlurValue">0 px</span></label><input id="drawingBlur" type="range" min="0" max="40" step="0.5" value="0"></div>
    <div class="drawingSectionActions"><button id="drawingFilterMono" type="button">B/W</button><button id="drawingFilterSepia" type="button">SEPIA</button><button id="drawingFilterInvert" type="button">INVERT</button><button id="drawingFilterReset" type="button">RESET</button></div>

    <h4>RASTER QUICK LAB</h4>
    <div class="drawingField"><label>Threshold <span id="drawingRasterThresholdValue">170</span></label><input id="drawingRasterThreshold" type="range" min="0" max="255" value="170"></div>
    <div class="drawingField"><label>White removal <span id="drawingWhiteThresholdValue">242</span></label><input id="drawingWhiteThreshold" type="range" min="180" max="255" value="242"></div>
    <div class="drawingSectionActions"><button id="drawingAutoContrast" type="button">AUTO CONTRAST</button><button id="drawingRasterSharpen" type="button">SHARPEN</button><button id="drawingThreshold" type="button">THRESHOLD</button><button id="drawingEdgeDetect" type="button">EDGE DETECT</button><button id="drawingOutlineExtract" type="button">CLEAN OUTLINE</button><button id="drawingRemoveWhite" type="button">REMOVE WHITE</button><button id="drawingRestoreSource" type="button">RESTORE SOURCE</button><button id="drawingFlattenVisible" type="button">FLATTEN COPY</button></div>
    <div class="drawingTiny" style="margin-top:6px">Raster Quick Lab processes the selected imported smart image into a reversible working copy. RESTORE SOURCE returns that image to its preserved original pixels.</div>
    <div class="drawingTruth"><strong>2D SOURCE OF TRUTH:</strong> imported images remain original-source smart objects; transforms, blend modes, masks, filters, and layer effects are stored as reversible metadata. 16/32-bit and professional color profiles are tracked but browser preview remains an 8-bit display approximation until a native color engine is installed.</div>
  </aside>

  <section class="drawingStage">
    <div class="drawingViewport" id="drawingViewport"><div class="drawingStageCoordinates" id="drawingStageCoordinates"><b>CANVAS</b> · 0, 0</div><div class="drawingArtboard" id="drawingArtboard"><div class="drawingGrid" id="drawingGrid"></div><svg id="drawingSvg" xmlns="http://www.w3.org/2000/svg"></svg><div class="drawingEmpty" id="drawingEmpty"><strong>Make the first mark.</strong><span>Paint, draw, place an image, composite layers, or create type.</span></div></div></div><div class="drawingCanvasVScroll" title="Vertical canvas scroll"><input id="drawingVScroll" type="range" min="-100" max="100" value="0" step="1" aria-label="Vertical canvas scroll"></div><div class="drawingCanvasHScroll" title="Horizontal canvas scroll"><input id="drawingHScroll" type="range" min="-100" max="100" value="0" step="1" aria-label="Horizontal canvas scroll"></div><div class="drawingCanvasCorner"></div><div class="drawingCanvasScrollLabel">SCROLL · PAN</div>
    <div class="drawingNavigator" id="drawingNavigator" title="Navigator — click to recenter"><svg id="drawingNavigatorSvg" xmlns="http://www.w3.org/2000/svg"></svg></div>
    <div class="drawingCanvasHelp"><b>SPACE / MIDDLE DRAG</b> PAN · <b>CTRL+WHEEL</b> ZOOM · WHEEL PAN</div>
    <div class="drawingCursor"><span class="drawingChip gold" id="drawingToolChip">SELECT</span><span class="drawingChip" id="drawingSizeChip">1600 × 900</span><span class="drawingChip" id="drawingProfileChip">sRGB · 8-bit</span></div>
    <div class="drawingQuickNav"><button id="drawingQuickFit" type="button">FIT</button><button id="drawingQuick100" type="button">100%</button><button id="drawingQuickCenter" type="button">CENTER</button><button id="drawingQuickPanels" type="button">PANELS</button></div><div class="drawingZoom"><button id="drawingZoomOut" type="button">−</button><span id="drawingZoomValue">100%</span><button id="drawingZoomIn" type="button">+</button><input id="drawingZoomRange" type="range" min="2" max="800" value="100" aria-label="Zoom percent"><button id="drawing100" type="button">100%</button><button id="drawingCenter" type="button">CENTER</button><button id="drawingFit" type="button">FIT</button></div>
  </section>

  <aside class="drawingPanel drawingRight" id="drawingRightPanel">
    <div class="drawingPanelHandle"><strong>LAYERS + PROPERTIES</strong><div><button data-panel-float="drawingRightPanel" type="button">FLOAT</button><button data-panel-dock="drawingRightPanel" type="button">DOCK</button></div></div>
    <h3>LAYERS + COMPOSITING</h3><div class="layerList" id="drawingLayers"></div><div class="layerActions"><button id="drawingAddLayer" type="button">+ NEW LAYER</button><button id="drawingDuplicateLayer" type="button">DUPLICATE LAYER</button><button id="drawingLayerUp" type="button">MOVE UP</button><button id="drawingLayerDown" type="button">MOVE DOWN</button><button id="drawingMergeDown" type="button">MERGE DOWN</button><button class="layerDeleteAction" id="drawingDeleteLayer" type="button">DELETE LAYER</button></div>
    <div class="drawingField" style="margin-top:8px"><label>Layer blend mode</label><select id="drawingLayerBlend">${Studio.BLEND_MODES.map(value => `<option value="${value}">${value.toUpperCase()}</option>`).join("")}</select></div>
    <div class="drawingField"><label>Layer opacity <span id="drawingLayerOpacityValue">100%</span></label><input id="drawingLayerOpacity" type="range" min="0" max="100" value="100"></div>
    <div class="drawingSectionActions"><button id="drawingMaskEnable" type="button">ADD/TOGGLE MASK</button><button id="drawingMaskInvert" type="button">INVERT MASK</button><button id="drawingMaskClear" class="drawingDanger" type="button">CLEAR MASK</button><button id="drawingMaskReveal" type="button">MASK PAINT: HIDE</button></div>
    <h4>LAYER EFFECT</h4>
    <label class="drawingCheck"><input id="drawingShadowEnable" type="checkbox"> Drop shadow</label>
    <div class="drawingRow"><div class="drawingField"><label>X</label><input id="drawingShadowX" type="number" value="12"></div><div class="drawingField"><label>Y</label><input id="drawingShadowY" type="number" value="12"></div></div>
    <div class="drawingRow"><div class="drawingField"><label>Blur</label><input id="drawingShadowBlur" type="number" min="0" value="18"></div><div class="drawingField"><label>Opacity</label><input id="drawingShadowOpacity" type="number" min="0" max="100" value="35"></div></div>
    <div class="drawingField"><label>Shadow color</label><input id="drawingShadowColor" type="color" value="#000000"></div>

    <h4>SELECTION + TRANSFORM</h4><div class="drawingSelectionCard" id="drawingSelectionCard"><strong>Nothing selected</strong>Select an object, smart image, type layer object, or painted stroke.</div>
    <div class="drawingSectionActions" style="margin-top:6px"><button id="drawingSelectAll" type="button">SELECT ALL</button><button id="drawingDeselect" type="button">DESELECT</button><button id="drawingCopy" type="button">COPY</button><button id="drawingCut" type="button">CUT</button><button id="drawingPaste" type="button">PASTE</button><button id="drawingFreeTransform" type="button">FREE TRANSFORM</button></div>
    <div class="drawingRow" style="margin-top:8px"><div class="drawingField"><label>X</label><input id="drawingX" type="number"></div><div class="drawingField"><label>Y</label><input id="drawingY" type="number"></div></div>
    <div class="drawingRow"><div class="drawingField"><label>Width</label><input id="drawingElementWidth" type="number" min="1"></div><div class="drawingField"><label>Height</label><input id="drawingElementHeight" type="number" min="1"></div></div>
    <div class="drawingField"><label>Rotation</label><input id="drawingRotation" type="number" min="-3600" max="3600" step="0.1" value="0"></div>
    <div class="drawingSectionActions"><button id="drawingFlipH" type="button">FLIP H</button><button id="drawingFlipV" type="button">FLIP V</button><button id="drawingBringFront" type="button">FRONT</button><button id="drawingSendBack" type="button">BACK</button></div>

    <h4>TYPE</h4>
    <div class="drawingField"><label>Font family</label><input id="drawingFontFamily" type="text" value="Georgia, serif"></div>
    <div class="drawingRow"><div class="drawingField"><label>Size</label><input id="drawingFontSize" type="number" min="4" max="1000" value="72"></div><div class="drawingField"><label>Weight</label><select id="drawingFontWeight"><option>400</option><option>500</option><option>600</option><option>700</option><option>800</option><option>900</option></select></div></div>

    <h4>CREATE 3D SOLID</h4>
    <div class="drawingField"><label>Profiles</label><select id="drawing3dSource"><option value="selected">SELECTED OBJECT / AUTO TRACE</option><option value="all">ALL VISIBLE CLOSED SHAPES</option></select></div>
    <div class="drawingRow"><div class="drawingField"><label>Depth <span>mm</span></label><input id="drawing3dDepth" type="number" min="0.1" max="5000" step="0.1" value="8"></div><div class="drawingField"><label>Scale <span>px / mm</span></label><input id="drawing3dScale" type="number" min="0.01" max="1000" step="0.1" value="10"></div></div>
    <label class="drawingCheck"><input id="drawing3dMeasured" type="checkbox"> Scale grounded by real measurement</label>
    <button class="drawing3dAction" id="drawingCreate3D" type="button">EXTRUDE TO 3D</button>
    <div class="drawingTiny" style="margin-top:5px">Rectangles, ellipses, pen/brush/pencil paths, and imported raster silhouettes can feed Continuum 3D. Raster images are traced to a closed outer silhouette before extrusion; the preserved smart-image source is not modified.</div>
  </aside>
</main>
<footer class="drawingStatus"><span id="drawingSaveState">SAVED LOCALLY</span><span>MOVE · SELECT · CROP · PAINT · ERASER / BACKGROUND ERASER / MAGIC ERASER · CLONE/HEAL · LAYERS · MASKS · RASTER LAB</span><strong>CONTINUUM · PROFESSIONAL 2D</strong></footer>`;
      document.body.appendChild(panel);
      this.panel = panel;
      this.svg = panel.querySelector("#drawingSvg");
      this.artboard = panel.querySelector("#drawingArtboard");
      this.viewport = panel.querySelector("#drawingViewport");
    }

    bind() {
      const q = id => this.panel.querySelector(`#${id}`);
      q("drawingClose").addEventListener("click", () => this.close());
      q("drawingName").addEventListener("change", event => { this.record(); this.document.name = event.target.value.trim() || "Untitled Visual"; this.save(); });
      q("drawingNew").addEventListener("click", () => this.newDocument());
      q("drawingImportImage").addEventListener("click", () => q("drawingImageFile").click());
      q("drawingImageFile").addEventListener("change", event => this.importImage(event.target.files?.[0]));
      q("drawingExportProject").addEventListener("click", () => this.exportProject());
      q("drawingExportSvg").addEventListener("click", () => this.exportSvg());
      q("drawingExportPng").addEventListener("click", () => this.exportRaster("png"));
      q("drawingExportJpg").addEventListener("click", () => this.exportRaster("jpeg"));
      q("drawingExportWebp").addEventListener("click", () => this.exportRaster("webp"));
      q("drawingCreate3DTop").addEventListener("click", () => this.create3D());
      q("drawingCreate3D").addEventListener("click", () => this.create3D());
      this.panel.querySelectorAll("[data-drawing-tool]").forEach(button => button.addEventListener("click", () => this.setTool(button.dataset.drawingTool)));
      this.panel.querySelectorAll("[data-preset]").forEach(button => button.addEventListener("click", () => { const [w,h] = button.dataset.preset.split(",").map(Number); this.resizeDocument(w,h); }));
      q("drawingUndo").addEventListener("click", () => this.undo()); q("drawingRedo").addEventListener("click", () => this.redo()); q("drawingDelete").addEventListener("click", () => this.deleteSelected());
      q("drawingAddLayer").addEventListener("click", () => this.addLayer()); q("drawingDuplicateLayer").addEventListener("click", () => this.duplicateLayer()); q("drawingLayerUp").addEventListener("click", () => this.moveLayer(1)); q("drawingLayerDown").addEventListener("click", () => this.moveLayer(-1)); q("drawingMergeDown").addEventListener("click", () => this.mergeLayerDown()); q("drawingDeleteLayer").addEventListener("click", () => this.deleteLayer());
      q("drawingWidth").addEventListener("change", () => this.resizeDocument(Number(q("drawingWidth").value), this.document.height)); q("drawingHeight").addEventListener("change", () => this.resizeDocument(this.document.width, Number(q("drawingHeight").value)));
      q("drawingBackground").addEventListener("input", event => { this.document.background = event.target.value; this.renderAll(); this.save(); });
      q("drawingColorProfile").addEventListener("change", event => { this.record(); this.document.colorProfile = event.target.value; this.renderAll(); this.save(); });
      q("drawingBitDepth").addEventListener("change", event => { this.record(); this.document.bitDepth = Number(event.target.value); this.renderAll(); this.save(); });
      q("drawingGridToggle").addEventListener("change", event => { this.document.grid = event.target.checked; this.renderAll(); this.save(); }); q("drawingSnapToggle").addEventListener("change", event => { this.document.snap = event.target.checked; this.save(); });
      q("drawingGridSize").addEventListener("input", event => { this.document.gridSize = Number(event.target.value); this.renderAll(); this.save(); });
      ["drawingFill","drawingStroke","drawingStrokeWidth","drawingOpacity"].forEach(id => q(id).addEventListener("input", () => this.applyAppearance()));
      ["drawingBrushSize","drawingBrushHardness","drawingSmoothing"].forEach(id => q(id).addEventListener("input", () => this.renderBrushReadouts()));
      q("drawingEraserOpacity").addEventListener("input", event => q("drawingEraserOpacityValue").textContent = `${event.target.value}%`);
      q("drawingBgTolerance").addEventListener("input", event => q("drawingBgToleranceValue").textContent = event.target.value);
      q("drawingMagicTolerance").addEventListener("input", event => q("drawingMagicToleranceValue").textContent = event.target.value);
      q("drawingMagicOpacity").addEventListener("input", event => q("drawingMagicOpacityValue").textContent = `${event.target.value}%`);
      ["drawingX","drawingY","drawingElementWidth","drawingElementHeight","drawingRotation"].forEach(id => q(id).addEventListener("change", () => this.applyGeometry()));
      q("drawingFlipH").addEventListener("click", () => this.flipSelected("x")); q("drawingFlipV").addEventListener("click", () => this.flipSelected("y")); q("drawingBringFront").addEventListener("click", () => this.moveSelectedZ(1)); q("drawingSendBack").addEventListener("click", () => this.moveSelectedZ(-1));
      q("drawingFontFamily").addEventListener("change", () => this.applyTextProperties()); q("drawingFontSize").addEventListener("change", () => this.applyTextProperties()); q("drawingFontWeight").addEventListener("change", () => this.applyTextProperties());
      q("drawingLayerBlend").addEventListener("change", () => this.applyLayerCompositing()); q("drawingLayerOpacity").addEventListener("input", () => this.applyLayerCompositing());
      q("drawingMaskEnable").addEventListener("click", () => this.toggleMask()); q("drawingMaskInvert").addEventListener("click", () => this.invertMask()); q("drawingMaskClear").addEventListener("click", () => this.clearMask()); q("drawingMaskReveal").addEventListener("click", () => this.toggleMaskPaintMode());
      ["drawingShadowEnable","drawingShadowX","drawingShadowY","drawingShadowBlur","drawingShadowOpacity","drawingShadowColor"].forEach(id => q(id).addEventListener(id === "drawingShadowEnable" ? "change" : "input", () => this.applyLayerEffect()));
      ["drawingBrightness","drawingContrast","drawingSaturation","drawingHue","drawingBlur"].forEach(id => q(id).addEventListener("input", () => this.applyLayerFilters()));
      q("drawingFilterMono").addEventListener("click", () => this.toggleSingleFilter("grayscale")); q("drawingFilterSepia").addEventListener("click", () => this.toggleSingleFilter("sepia")); q("drawingFilterInvert").addEventListener("click", () => this.toggleSingleFilter("invert")); q("drawingFilterReset").addEventListener("click", () => this.resetLayerFilters());
      q("drawingRasterThreshold").addEventListener("input", event => q("drawingRasterThresholdValue").textContent = event.target.value);
      q("drawingWhiteThreshold").addEventListener("input", event => q("drawingWhiteThresholdValue").textContent = event.target.value);
      q("drawingAutoContrast").addEventListener("click", () => this.processSelectedRaster("auto-contrast"));
      q("drawingRasterSharpen").addEventListener("click", () => this.processSelectedRaster("sharpen"));
      q("drawingThreshold").addEventListener("click", () => this.processSelectedRaster("threshold"));
      q("drawingEdgeDetect").addEventListener("click", () => this.processSelectedRaster("edge"));
      q("drawingOutlineExtract").addEventListener("click", () => this.processSelectedRaster("outline"));
      q("drawingRemoveWhite").addEventListener("click", () => this.processSelectedRaster("remove-white"));
      q("drawingRestoreSource").addEventListener("click", () => this.restoreSelectedRaster());
      q("drawingFlattenVisible").addEventListener("click", () => this.flattenVisibleCopy());
      q("drawingSelectAll").addEventListener("click", () => this.selectAllVisible());
      q("drawingDeselect").addEventListener("click", () => { this.selectedId = null; this.selectionRegion = null; this.renderAll(); });
      q("drawingCopy").addEventListener("click", () => this.copySelected());
      q("drawingCut").addEventListener("click", () => this.cutSelected());
      q("drawingPaste").addEventListener("click", () => this.pasteClipboard());
      q("drawingFreeTransform").addEventListener("click", () => this.beginFreeTransform());
      q("drawingZoomIn").addEventListener("click", () => this.setZoom(this.zoom * 1.2)); q("drawingZoomOut").addEventListener("click", () => this.setZoom(this.zoom / 1.2)); q("drawingFit").addEventListener("click", () => this.fit());
      q("drawing100").addEventListener("click", () => { this.zoom=1; this.pan={x:0,y:0}; this.applyTransform(); });
      q("drawingCenter").addEventListener("click", () => { this.pan={x:0,y:0}; this.applyTransform(); });
      q("drawingVScroll").addEventListener("input", event => { this.pan.y=-Number(event.target.value||0); this.applyTransform(false); }); q("drawingHScroll").addEventListener("input", event => { this.pan.x=-Number(event.target.value||0); this.applyTransform(false); });
      q("drawingZoomRange").addEventListener("input", event => this.setZoom(Number(event.target.value)/100));
      q("drawingWorkspace").addEventListener("click", () => this.toggleWorkspaceMenu());
      q("drawingPopOut").addEventListener("click", () => this.popOut());
      q("drawingQuickFit").addEventListener("click", () => this.fit());
      q("drawingQuick100").addEventListener("click", () => { this.zoom=1; this.pan={x:0,y:0}; this.applyTransform(); });
      q("drawingQuickCenter").addEventListener("click", () => { this.pan={x:0,y:0}; this.applyTransform(); });
      q("drawingQuickPanels").addEventListener("click", () => this.toggleSidePanels());
      q("drawingToggleSidePanels").addEventListener("click", () => this.toggleSidePanels());
      q("drawingToggleAllPanels").addEventListener("click", () => this.toggleFocusCanvas());
      this.panel.querySelectorAll("[data-workspace-preset]").forEach(button => button.addEventListener("click", () => this.applyWorkspacePreset(button.dataset.workspacePreset)));
      this.setupPanelControls();
      this.restoreWorkspaceState();
      this.svg.addEventListener("pointerdown", event => this.pointerDown(event));
      this.viewport.addEventListener("pointerdown", event => this.viewportPointerDown(event));
      this.viewport.addEventListener("wheel", event => this.viewportWheel(event), {passive:false});
      q("drawingNavigator").addEventListener("pointerdown", event => this.navigatorPointer(event));
      window.addEventListener("pointermove", event => this.pointerMove(event)); window.addEventListener("pointerup", event => this.pointerUp(event));
      this.panel.addEventListener("keydown", event => this.keyDown(event));
      window.addEventListener("keydown", event => { if(this.isOpen() && event.code==="Space" && !["INPUT","SELECT","TEXTAREA"].includes(document.activeElement?.tagName)){this.spacePan=true;this.viewport.classList.add("spacePan");event.preventDefault();} });
      window.addEventListener("keyup", event => { if(event.code==="Space"){this.spacePan=false;this.viewport.classList.remove("spacePan");} });
      window.addEventListener("resize", () => { if (this.isOpen()) this.applyTransform(); });
      if (new URLSearchParams(location.search).get("drawing-popout") === "1") setTimeout(() => this.open(), 60);
    }

    isOpen() { return this.panel.classList.contains("open"); }
    open() { this.panel.classList.add("open"); this.panel.setAttribute("aria-hidden", "false"); this.renderAll(); this.restoreWorkspaceState(); requestAnimationFrame(() => { if(!this.workspaceState?.viewPreserved)this.fit(); this.renderNavigator(); }); }
    close() { this.save(); this.saveWorkspaceState(); this.panel.classList.remove("open"); this.panel.setAttribute("aria-hidden", "true"); }
    popOut() { this.save(); const url=new URL(location.href);url.searchParams.set("drawing-popout","1");const child=window.open(url.toString(),"continuum-drawing-studio","popup=yes,width=1500,height=950,resizable=yes,scrollbars=yes");if(!child)return this.notify("Pop-up blocked. Allow pop-ups for Continuum to detach the 2D Studio into its own OS window.",true);this.notify("2D Studio opened in a separate movable window."); }
    loadWorkspaceState(){try{return JSON.parse(localStorage.getItem(WORKSPACE_KEY)||"null")||{}}catch(_){return {}}}
    saveWorkspaceState(){
      const panels={};
      for(const id of ["drawingLeftPanel","drawingRightPanel"]){const panel=this.panel?.querySelector(`#${id}`);if(!panel)continue;const rect=panel.getBoundingClientRect();panels[id]={floating:panel.classList.contains("floating"),left:panel.style.left||"",top:panel.style.top||"",right:panel.style.right||"",width:panel.style.width||"",height:panel.style.height||"",snapLeft:panel.classList.contains("snapLeft"),snapRight:panel.classList.contains("snapRight")};}
      this.workspaceState={panels,hideSidePanels:this.panel?.classList.contains("hideSidePanels")||false,focusCanvas:this.panel?.classList.contains("focusCanvas")||false,zoom:this.zoom,pan:this.pan,viewPreserved:true};
      localStorage.setItem(WORKSPACE_KEY,JSON.stringify(this.workspaceState));
    }
    restoreWorkspaceState(){const state=this.workspaceState||this.loadWorkspaceState();this.workspaceState=state;this.panel.classList.toggle("hideSidePanels",!!state.hideSidePanels);this.panel.classList.toggle("focusCanvas",!!state.focusCanvas);for(const [id,cfg] of Object.entries(state.panels||{})){const panel=this.panel.querySelector(`#${id}`);if(!panel)continue;if(cfg.floating){panel.classList.add("floating");panel.classList.toggle("snapLeft",!!cfg.snapLeft);panel.classList.toggle("snapRight",!!cfg.snapRight);for(const key of ["left","top","right","width","height"])if(cfg[key])panel.style[key]=cfg[key];}else this.dockPanel(id,false);}if(state.viewPreserved&&Number.isFinite(state.zoom)){this.zoom=clamp(state.zoom,.02,8);this.pan={x:Number(state.pan?.x)||0,y:Number(state.pan?.y)||0};this.applyTransform();}}
    toggleWorkspaceMenu(){this.panel.querySelector("#drawingWorkspaceMenu")?.classList.toggle("open")}
    toggleSidePanels(){this.panel.classList.toggle("hideSidePanels");this.panel.classList.remove("focusCanvas");this.saveWorkspaceState();requestAnimationFrame(()=>this.applyTransform())}
    toggleFocusCanvas(){this.panel.classList.toggle("focusCanvas");this.panel.classList.remove("hideSidePanels");this.saveWorkspaceState();requestAnimationFrame(()=>this.applyTransform())}
    applyWorkspacePreset(name){
      if(name==="focus"){this.panel.classList.add("focusCanvas");this.panel.classList.remove("hideSidePanels");}
      else if(name==="draw"){this.panel.classList.remove("focusCanvas","hideSidePanels");this.dockPanel("drawingLeftPanel",false);this.dockPanel("drawingRightPanel",false);}
      else if(name==="review"){this.panel.classList.remove("focusCanvas","hideSidePanels");this.dockPanel("drawingLeftPanel",false);this.floatPanel("drawingRightPanel",false);const p=this.panel.querySelector("#drawingRightPanel");if(p){p.style.left="";p.style.right="12px";p.style.top="70px";p.style.width="300px";p.style.height="70vh";}}
      else if(name==="reset"){localStorage.removeItem(WORKSPACE_KEY);this.workspaceState={};this.panel.classList.remove("focusCanvas","hideSidePanels");this.dockPanel("drawingLeftPanel",false);this.dockPanel("drawingRightPanel",false);this.zoom=1;this.pan={x:0,y:0};this.fit();}
      this.panel.querySelector("#drawingWorkspaceMenu")?.classList.remove("open");this.saveWorkspaceState();requestAnimationFrame(()=>this.applyTransform());
    }
    setupPanelControls(){
      this.panel.querySelectorAll("[data-panel-float]").forEach(button=>button.addEventListener("click",()=>this.floatPanel(button.dataset.panelFloat)));
      this.panel.querySelectorAll("[data-panel-dock]").forEach(button=>button.addEventListener("click",()=>this.dockPanel(button.dataset.panelDock)));
      this.panel.querySelectorAll(".drawingPanelHandle").forEach(handle=>handle.addEventListener("pointerdown",event=>{if(event.target.closest("button"))return;const panel=handle.closest(".drawingPanel");if(!panel.classList.contains("floating"))return;const rect=panel.getBoundingClientRect();panel.classList.remove("snapLeft","snapRight");panel.style.right="";this.panelDrag={panel,startX:event.clientX,startY:event.clientY,left:rect.left,top:rect.top};handle.setPointerCapture?.(event.pointerId);event.preventDefault();}));
    }
    floatPanel(id,persist=true){const panel=this.panel.querySelector(`#${id}`);if(!panel)return;const rect=panel.getBoundingClientRect();panel.classList.add("floating");panel.classList.remove("snapLeft","snapRight");panel.style.right="";panel.style.left=`${Math.max(10,Math.min(rect.left,window.innerWidth-240))}px`;panel.style.top=`${Math.max(56,Math.min(rect.top,window.innerHeight-220))}px`;panel.style.width=`${Math.max(220,rect.width)}px`;panel.style.height=`${Math.max(240,Math.min(rect.height,window.innerHeight*.72))}px`;if(persist)this.saveWorkspaceState();}
    dockPanel(id,persist=true){const panel=this.panel.querySelector(`#${id}`);if(!panel)return;panel.classList.remove("floating","snapLeft","snapRight");for(const key of ["left","top","right","width","height"])panel.style[key]="";if(persist)this.saveWorkspaceState();}
    snapFloatingPanel(panel){if(!panel)return;const rect=panel.getBoundingClientRect(),margin=26;panel.classList.remove("snapLeft","snapRight");if(rect.left<margin){panel.classList.add("snapLeft");panel.style.right="";}else if(window.innerWidth-rect.right<margin){panel.classList.add("snapRight");panel.style.left="";}this.saveWorkspaceState();}
    updateCoordinateReadout(event){if(!this.isOpen()||!this.viewport)return;const rect=this.viewport.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)return;const cx=(event.clientX-rect.left-rect.width/2-this.pan.x)/Math.max(.02,this.zoom)+this.document.width/2,cy=(event.clientY-rect.top-rect.height/2-this.pan.y)/Math.max(.02,this.zoom)+this.document.height/2;const el=this.panel.querySelector("#drawingStageCoordinates");if(el)el.innerHTML=`<b>CANVAS</b> · ${Math.round(cx)}, ${Math.round(cy)} px`}
    viewportPointerDown(event){if(event.button===1 || (event.button===0&&this.spacePan)){this.drag={type:"pan",startClient:{x:event.clientX,y:event.clientY},original:{...this.pan}};this.viewport.classList.add("panning");event.preventDefault();}}
    viewportWheel(event){if(!this.isOpen())return;event.preventDefault();if(event.ctrlKey||event.metaKey){const rect=this.viewport.getBoundingClientRect(),before={x:event.clientX-rect.left-rect.width/2-this.pan.x,y:event.clientY-rect.top-rect.height/2-this.pan.y},old=this.zoom,next=clamp(old*Math.exp(-event.deltaY*.0015),.02,8),ratio=next/old;this.pan.x-=before.x*(ratio-1);this.pan.y-=before.y*(ratio-1);this.zoom=next;this.applyTransform();}else{this.pan.x-=event.shiftKey?event.deltaY:event.deltaX;this.pan.y-=event.shiftKey?0:event.deltaY;this.applyTransform();}}
    navigatorPointer(event){const rect=event.currentTarget.getBoundingClientRect(),nx=clamp((event.clientX-rect.left)/rect.width,0,1),ny=clamp((event.clientY-rect.top)/rect.height,0,1);this.pan.x=(.5-nx)*this.document.width*this.zoom;this.pan.y=(.5-ny)*this.document.height*this.zoom;this.applyTransform();}
    setTool(tool) { this.tool = tool; this.preview = null; this.selectionRegion = null; this.panel.querySelectorAll("[data-drawing-tool]").forEach(button => button.classList.toggle("active", button.dataset.drawingTool === tool)); this.panel.querySelector("#drawingToolChip").textContent = tool.toUpperCase().replace(/-/g," "); if (["mask","eraser"].includes(tool)) { const layer=this.activeLayer(); if(layer&&!layer.mask.enabled){layer.mask.enabled=true;this.save();this.renderAll();} } this.renderAll(); }
    activeLayer() { return this.document.layers.find(layer => layer.id === this.document.activeLayerId) || this.document.layers[this.document.layers.length - 1]; }
    layerFor(element) { return this.document.layers.find(layer => layer.id === element.layerId); }
    selectedElement() { return this.document.elements.find(element => element.id === this.selectedId); }
    record() { this.history.push(clone(this.document)); if (this.history.length > 100) this.history.shift(); this.future = []; }
    undo() { if (!this.history.length) return; this.future.push(clone(this.document)); this.document = Studio.migrateDocument(this.history.pop()); this.selectedId = null; this.renderAll(); this.save(); }
    redo() { if (!this.future.length) return; this.history.push(clone(this.document)); this.document = Studio.migrateDocument(this.future.pop()); this.selectedId = null; this.renderAll(); this.save(); }
    snap(value) { const size = this.document.gridSize || 20; return this.document.snap ? Math.round(value / size) * size : value; }
    point(event) { const rect = this.svg.getBoundingClientRect(); return { x: clamp((event.clientX - rect.left) / this.zoom, 0, this.document.width), y: clamp((event.clientY - rect.top) / this.zoom, 0, this.document.height), pressure: clamp(event.pressure || .5, .05, 1) }; }

    pointerDown(event) {
      if (event.button !== 0) return;
      if(this.spacePan){this.drag={type:"pan",startClient:{x:event.clientX,y:event.clientY},original:{...this.pan}};this.viewport.classList.add("panning");event.preventDefault();return;}
      const point = this.point(event); const targetId = event.target?.dataset?.elementId;
      if (this.tool === "hand") { this.drag={type:"pan",startClient:{x:event.clientX,y:event.clientY},original:{...this.pan}}; return; }
      if (this.tool === "zoom") { this.setZoom(this.zoom * (event.altKey ? 1/1.25 : 1.25)); return; }
      if (["marquee","ellipse-marquee","crop"].includes(this.tool)) { this.selectionRegion={type:this.tool,x1:point.x,y1:point.y,x2:point.x,y2:point.y}; this.drag={type:this.tool,start:point}; this.renderAll(); return; }
      if (this.tool === "lasso") { this.selectionRegion={type:"lasso",points:[point]}; this.drag={type:"lasso"}; this.renderAll(); return; }
      if (this.tool === "eyedropper") { this.sampleColor(point,targetId); return; }
      if (this.tool === "fill") { this.fillAtPoint(targetId); return; }
      if (this.tool === "select") {
        this.selectedId = targetId || null; this.renderAll();
        const element = this.selectedElement();
        if (element && !this.layerFor(element)?.locked) { this.record(); this.drag = { type:"move", start:point, original:clone(element) }; }
        return;
      }
      const layer = this.activeLayer(); if (!layer || layer.locked || !layer.visible) return this.notify("Choose a visible, unlocked layer before editing.", true);
      if (["eraser","background-eraser","magic-eraser"].includes(this.tool)) {
        const targetImage=this.document.elements.find(item=>item.id===targetId&&item.type==="image") || this.selectedImage();
        if (targetImage) {
          this.selectedId=targetImage.id;
          if (this.tool === "magic-eraser") { this.record(); this.magicEraseAt(targetImage, point); return; }
          this.record(); this.drag={type:"raster-erase",tool:this.tool,imageId:targetImage.id,points:[point]}; this.renderAll(); return;
        }
        if (this.tool !== "eraser") return this.notify("Select an imported raster image before using Background Eraser or Magic Eraser.",true);
      }
      if (["mask","eraser"].includes(this.tool)) {
        this.record(); layer.mask.enabled = true; const stroke={id:uid("mask"),mode:this.tool==="eraser"?"hide":(this.maskPaintMode||"hide"),size:Number(this.value("drawingBrushSize")),points:[point]}; layer.mask.strokes.push(stroke); this.drag={type:"mask",stroke}; this.renderAll(); return;
      }
      if (["clone","heal","blur-brush","sharpen-brush","dodge","burn","sponge"].includes(this.tool)) {
        const image=this.selectedImage();
        if(!image) return this.notify("Select an imported image layer before using this raster brush.",true);
        if(["clone","heal"].includes(this.tool) && event.altKey){this.cloneSample={elementId:image.id,point};this.notify(`${this.tool === "clone" ? "Clone" : "Healing"} source sampled. Paint where you want it applied.`);return;}
        if(["clone","heal"].includes(this.tool) && (!this.cloneSample || this.cloneSample.elementId!==image.id)) return this.notify("Alt-click the selected image to set a clone/healing source first.",true);
        this.record();
        const patch={id:uid("patch"),layerId:layer.id,type:["clone","heal"].includes(this.tool)?"clonePatch":"effectPatch",effect:this.tool,sourceElementId:image.id,sourcePoint:this.cloneSample?clone(this.cloneSample.point):null,points:[point],size:Number(this.value("drawingBrushSize"))||36,opacity:Number(this.value("drawingOpacity"))/100,rotation:0,flipX:false,flipY:false};
        this.document.elements.push(patch);this.selectedId=patch.id;this.drag={type:"patch",patch};this.renderAll();return;
      }
      this.record();
      const base = { id:uid("element"), layerId:layer.id, type:this.tool, fill:this.value("drawingFill"), stroke:this.value("drawingStroke"), strokeWidth:Number(this.value("drawingStrokeWidth")), opacity:Number(this.value("drawingOpacity"))/100, rotation:0, flipX:false, flipY:false, smartObject:false };
      if (this.tool === "text") { const text = prompt("Enter the text to place:", "Continuum"); if (!text) { this.history.pop(); return; } Object.assign(base,{x:this.snap(point.x),y:this.snap(point.y),text,fontSize:Number(this.value("drawingFontSize"))||72,fontFamily:this.value("drawingFontFamily")||"Georgia, serif",fontWeight:this.value("drawingFontWeight")||"400",fill:this.value("drawingFill")}); this.document.elements.push(base); this.selectedId=base.id; this.save(); this.renderAll(); return; }
      if (["brush","pencil","pen"].includes(this.tool)) {
        Object.assign(base,{points:[point],size:this.tool==="pencil"?Math.max(1,Number(this.value("drawingStrokeWidth"))):Number(this.value("drawingBrushSize")),hardness:Number(this.value("drawingBrushHardness")),smoothing:Number(this.value("drawingSmoothing"))});
      } else {
        Object.assign(base,{x1:this.snap(point.x),y1:this.snap(point.y),x2:this.snap(point.x),y2:this.snap(point.y)});
        if (this.tool === "gradient") { base.type="rect"; base.gradient={type:"linear",start:this.value("drawingFill"),end:this.value("drawingGradientEnd"),angle:Number(this.value("drawingGradientAngle"))||0}; base.strokeWidth=0; }
        else if (["rect","ellipse"].includes(this.tool) && this.value("drawingFillMode") === "linear") base.gradient={type:"linear",start:this.value("drawingFill"),end:this.value("drawingGradientEnd"),angle:Number(this.value("drawingGradientAngle"))||0};
      }
      this.preview = base; this.drag = {type:"draw",start:point}; this.document.elements.push(base); this.selectedId=base.id; this.renderAll();
    }

    pointerMove(event) {
      this.updateCoordinateReadout(event);
      if(this.panelDrag){const {panel,startX,startY,left,top}=this.panelDrag;panel.style.left=`${clamp(left+(event.clientX-startX),-panel.offsetWidth+80,window.innerWidth-80)}px`;panel.style.top=`${clamp(top+(event.clientY-startY),0,window.innerHeight-40)}px`;return;}
      if (!this.drag) return; const point = this.point(event);
      if (this.drag.type === "pan") { this.pan.x=this.drag.original.x+(event.clientX-this.drag.startClient.x);this.pan.y=this.drag.original.y+(event.clientY-this.drag.startClient.y);this.applyTransform();return; }
      if (["marquee","ellipse-marquee","crop"].includes(this.drag.type)) { this.selectionRegion.x2=point.x;this.selectionRegion.y2=point.y;this.renderAll();return; }
      if (this.drag.type === "lasso") { this.selectionRegion.points.push(point);this.renderAll();return; }
      if (this.drag.type === "mask") { this.drag.stroke.points.push(point); this.renderAll(); return; }
      if (this.drag.type === "raster-erase") { this.drag.points.push(point); return; }
      if (this.drag.type === "patch") { this.drag.patch.points.push(point); this.renderAll(); return; }
      const element = this.selectedElement(); if (!element) return;
      if (this.drag.type === "move") { const dx = point.x - this.drag.start.x, dy = point.y - this.drag.start.y; this.moveElement(element, dx, dy, this.drag.original); }
      else if (["brush","pencil","pen","clonePatch","effectPatch"].includes(element.type)) this.addSmoothedPoint(element, point);
      else { element.x2 = this.snap(point.x); element.y2 = this.snap(point.y); }
      this.renderAll();
    }
    pointerUp() {
      if(this.panelDrag){const panel=this.panelDrag.panel;this.panelDrag=null;this.snapFloatingPanel(panel);return;}
      this.viewport?.classList.remove("panning");
      if (!this.drag) return;
      const pending=this.drag,kind=pending.type;
      this.drag = null; this.preview = null;
      if (kind === "raster-erase") { this.commitRasterErase(pending); return; }
      if (["marquee","ellipse-marquee","lasso"].includes(kind)) this.selectFromRegion();
      if (kind === "crop") this.cropToSelection();
      this.save(); this.renderAll();
    }

    addSmoothedPoint(element, point) { const points=element.points; const last=points[points.length-1]; const smoothing=clamp(element.smoothing||0,0,100)/100; const next={x:last.x+(point.x-last.x)*(1-smoothing*.8),y:last.y+(point.y-last.y)*(1-smoothing*.8),pressure:point.pressure}; points.push(next); }
    moveElement(element, dx, dy, original) { if (["brush","pencil","pen","clonePatch","effectPatch"].includes(element.type)) element.points = original.points.map(point => ({...point,x:point.x+dx,y:point.y+dy})); else if (element.type === "text") { element.x = this.snap(original.x+dx); element.y = this.snap(original.y+dy); } else { element.x1=this.snap(original.x1+dx);element.y1=this.snap(original.y1+dy);element.x2=this.snap(original.x2+dx);element.y2=this.snap(original.y2+dy); } }

    keyDown(event) {
      if (!this.isOpen() || ["INPUT","SELECT","TEXTAREA"].includes(document.activeElement?.tagName)) return;
      const key=event.key.toLowerCase();
      if ((event.ctrlKey||event.metaKey)&&key==="z") { event.preventDefault(); event.shiftKey?this.redo():this.undo(); }
      else if ((event.ctrlKey||event.metaKey)&&key==="y") {event.preventDefault();this.redo();}
      else if ((event.ctrlKey||event.metaKey)&&key==="j") {event.preventDefault();this.duplicateSelected();}
      else if (event.key==="Delete"||event.key==="Backspace") {event.preventDefault();this.deleteSelected();}
      else if ((event.ctrlKey||event.metaKey)&&key==="c") {event.preventDefault();this.copySelected();}
      else if ((event.ctrlKey||event.metaKey)&&key==="x") {event.preventDefault();this.cutSelected();}
      else if ((event.ctrlKey||event.metaKey)&&key==="v") {event.preventDefault();this.pasteClipboard();}
      else if (key==="0" && (event.ctrlKey||event.metaKey)) {event.preventDefault();this.fit();}
      else if (key==="1" && (event.ctrlKey||event.metaKey)) {event.preventDefault();this.zoom=1;this.pan={x:0,y:0};this.applyTransform();}
      else if (key==="f" && !event.ctrlKey && !event.metaKey) {event.preventDefault();this.fit();}
      else if (key==="home") {event.preventDefault();this.pan={x:0,y:0};this.applyTransform();}
      else if (key==="tab") {event.preventDefault();event.shiftKey?this.toggleSidePanels():this.toggleFocusCanvas();}
      else if (key==="v") this.setTool("select"); else if (key==="m") this.setTool("marquee"); else if (key==="l") this.setTool("lasso"); else if (key==="c") this.setTool("crop"); else if (key==="i") this.setTool("eyedropper"); else if (key==="b") this.setTool("brush"); else if (key==="e") event.shiftKey?this.cycleEraserTool():this.setTool("eraser"); else if (key==="g") this.setTool("gradient"); else if (key==="p") this.setTool("pen"); else if (key==="t") this.setTool("text"); else if (key==="h") this.setTool("hand"); else if (key==="z") this.setTool("zoom");
    }

    bounds(element) {
      if (!element) return {x:0,y:0,width:0,height:0};
      if (["brush","pencil","pen","clonePatch","effectPatch"].includes(element.type)) { const xs=element.points.map(p=>p.x),ys=element.points.map(p=>p.y);return{x:Math.min(...xs),y:Math.min(...ys),width:Math.max(1,Math.max(...xs)-Math.min(...xs)),height:Math.max(1,Math.max(...ys)-Math.min(...ys))};}
      if(element.type==="text")return{x:element.x,y:element.y-element.fontSize,width:Math.max(20,element.text.length*element.fontSize*.56),height:element.fontSize*1.2};
      return{x:Math.min(element.x1,element.x2),y:Math.min(element.y1,element.y2),width:Math.max(1,Math.abs(element.x2-element.x1)),height:Math.max(1,Math.abs(element.y2-element.y1))};
    }

    elementTransform(element) { const b=this.bounds(element),cx=b.x+b.width/2,cy=b.y+b.height/2,sx=element.flipX?-1:1,sy=element.flipY?-1:1,rotation=Number(element.rotation)||0; return `translate(${cx} ${cy}) rotate(${rotation}) scale(${sx} ${sy}) translate(${-cx} ${-cy})`; }
    gradientDefinition(element) { if (!element.gradient) return ""; const id=`gradient-${element.id}`,angle=(Number(element.gradient.angle)||0)*Math.PI/180,x=Math.cos(angle),y=Math.sin(angle),x1=(.5-x*.5)*100,y1=(.5-y*.5)*100,x2=(.5+x*.5)*100,y2=(.5+y*.5)*100; return `<linearGradient id="${id}" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%"><stop offset="0%" stop-color="${safeAttr(element.gradient.start)}"/><stop offset="100%" stop-color="${safeAttr(element.gradient.end)}"/></linearGradient>`; }
    // Composite the layers whose parent is `parentId`, bottom to top.
    // Groups recurse; adjustment layers wrap everything composited so far in
    // their group with their filter (blended by their opacity and limited by
    // their mask); clipped layers are masked by the alpha of the nearest
    // unclipped layer below them (the clipping base), as in Photoshop.
    compositeLayers(parentId,defs){
      const layers=this.document.layers.filter(layer=>(layer.parentId||null)===parentId);
      let acc="",clipBase=null;
      // Clipped layers are mixed into their base first; then the base's own
      // blend mode, opacity and mask apply to the pair together.
      const followers=new Map();{let base=null;for(const layer of layers){if(layer.kind==="adjustment")continue;if(!layer.clipped)base=layer;else if(base&&base.visible)followers.set(layer,base);}}
      const hosts=new Set(followers.values()),held=new Map();
      for(const layer of layers){
        if(layer.kind==="adjustment"){
          if(!layer.visible||!Studio.Adjustments?.hasAdjustments(layer.adjustments))continue;
          const id=`adjl-${layer.id}`,o=clamp(layer.opacity,0,1);
          defs.push(Studio.Adjustments.adjustmentFilterSvg(id,layer.adjustments).replace(/<\/filter>$/,`<feComposite in2="SourceGraphic" operator="arithmetic" k1="0" k2="${o}" k3="${1-o}" k4="0"/></filter>`).replace(/filterUnits="objectBoundingBox"/,'filterUnits="userSpaceOnUse"').replace(/ x="0" y="0" width="100%" height="100%"/,` x="0" y="0" width="${this.document.width}" height="${this.document.height}"`));
          acc=layer.mask?.enabled?`${acc}<g mask="url(#mask-${safeAttr(layer.id)})"><g filter="url(#${id})">${acc}</g></g>`:`<g filter="url(#${id})">${acc}</g>`;
          continue;
        }
        if(!layer.clipped)clipBase=layer;
        if(!layer.visible)continue;
        const cssFilter=Studio.filterCss(layer.filters,layer.effects),adjusted=Studio.Adjustments?.hasAdjustments(layer.adjustments),filter=adjusted?`url(#adj-${layer.id})${cssFilter!=="none"?` ${cssFilter}`:""}`:cssFilter,mask=layer.mask?.enabled?` mask="url(#mask-${safeAttr(layer.id)})"`:"";
        const style=`mix-blend-mode:${safeAttr(layer.blendMode)};opacity:${clamp(layer.opacity,0,1)};${filter!=="none"?`filter:${safeAttr(filter)};`:""}`;
        let inner="";
        if(layer.kind==="group")inner=this.compositeLayers(layer.id,defs);
        else if(layer.kind==="fill")inner=`<rect x="0" y="0" width="${this.document.width}" height="${this.document.height}" fill="${safeAttr(layer.fill?.color||"#7f8c8d")}"/>`;
        else inner=this.document.elements.filter(item=>item.layerId===layer.id).map(item=>this.elementMarkup(item)).join("");
        if(hosts.has(layer)){
          const own=`<g id="B-${safeAttr(layer.id)}"${filter!=="none"?` style="filter:${safeAttr(filter)}"`:""}>${inner}</g>`,slot=`<!--clip:${layer.id}-->`;
          held.set(layer,"");acc+=`<g id="L-${safeAttr(layer.id)}" data-layer-id="${safeAttr(layer.id)}" style="mix-blend-mode:${safeAttr(layer.blendMode)};opacity:${clamp(layer.opacity,0,1)};isolation:isolate"${mask}>${own}${slot}</g>`;
          continue;
        }
        let content=`<g id="L-${safeAttr(layer.id)}" data-layer-id="${safeAttr(layer.id)}" style="${style}"${mask}>${inner}</g>`;
        if(layer.clipped&&clipBase&&clipBase!==layer&&clipBase.visible){
          defs.push(`<mask id="clip-${safeAttr(layer.id)}" maskUnits="userSpaceOnUse" x="0" y="0" width="${this.document.width}" height="${this.document.height}" style="mask-type:alpha"><use href="#B-${safeAttr(clipBase.id)}"/></mask>`);
          content=`<g mask="url(#clip-${safeAttr(layer.id)})">${content}</g>`;
          held.set(clipBase,held.get(clipBase)+content);
          continue;
        }
        acc+=content;
      }
      for(const [layer,content] of held)acc=acc.split(`<!--clip:${layer.id}-->`).join(content);
      return acc;
    }

    layerMaskDefinition(layer) { if (!layer.mask?.enabled) return ""; /* A raster mask covers the whole document, so its transparent (cleared) pixels must read as hidden: put it on black. */ const base=layer.mask.raster?"black":layer.mask.invert?"black":"white"; const strokes=layer.mask.strokes.map(stroke=>{const color=stroke.mode==="reveal"?"white":"black";return `<polyline points="${stroke.points.map(p=>`${Number(p.x).toFixed(2)},${Number(p.y).toFixed(2)}`).join(" ")}" fill="none" stroke="${color}" stroke-width="${Math.max(1,Number(stroke.size)||30)}" stroke-linecap="round" stroke-linejoin="round"/>`;}).join(""); const raster=layer.mask.raster?`<image href="${safeAttr(layer.mask.raster)}" x="0" y="0" width="${this.document.width}" height="${this.document.height}" preserveAspectRatio="none"${layer.mask.invert?' style="filter:invert(1)"':""}/>`:""; return `<mask id="mask-${layer.id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${this.document.width}" height="${this.document.height}"><rect width="100%" height="100%" fill="${base}"/>${raster}${strokes}</mask>`; }

    patchFilterDefinition(element) {
      if(element.type!=="effectPatch") return "";
      const id=`effect-${element.id}`;
      const effect=element.effect;
      if(effect==="blur-brush") return `<filter id="${id}"><feGaussianBlur stdDeviation="2.2"/></filter>`;
      if(effect==="sharpen-brush") return `<filter id="${id}"><feConvolveMatrix order="3" kernelMatrix="0 -1 0 -1 5 -1 0 -1 0" preserveAlpha="true"/></filter>`;
      if(effect==="dodge") return `<filter id="${id}"><feComponentTransfer><feFuncR type="linear" slope="1.28"/><feFuncG type="linear" slope="1.28"/><feFuncB type="linear" slope="1.28"/></feComponentTransfer></filter>`;
      if(effect==="burn") return `<filter id="${id}"><feComponentTransfer><feFuncR type="linear" slope=".72"/><feFuncG type="linear" slope=".72"/><feFuncB type="linear" slope=".72"/></feComponentTransfer></filter>`;
      if(effect==="sponge") return `<filter id="${id}"><feColorMatrix type="saturate" values="0.35"/></filter>`;
      return "";
    }
    patchMarkup(element) {
      const source=this.document.elements.find(item=>item.id===element.sourceElementId&&item.type==="image");if(!source)return"";
      const b=this.bounds(source),size=Math.max(2,Number(element.size)||36),sample=element.sourcePoint||element.points?.[0]||{x:b.x+b.width/2,y:b.y+b.height/2};
      const bits=[];
      for(let i=0;i<(element.points||[]).length;i+=Math.max(1,Math.floor((element.points||[]).length/55))){const p=element.points[i],clip=`clip-${element.id}-${i}`,dx=p.x-sample.x,dy=p.y-sample.y;bits.push(`<defs><clipPath id="${clip}"><circle cx="${p.x}" cy="${p.y}" r="${size/2}"/></clipPath></defs><image href="${safeAttr(source.href)}" x="${b.x+dx}" y="${b.y+dy}" width="${b.width}" height="${b.height}" preserveAspectRatio="none" clip-path="url(#${clip})" ${element.type==="effectPatch"?`filter="url(#effect-${element.id})"`:""} opacity="${element.effect==="heal"?.72:clamp(element.opacity??1,0,1)}"/>`);}
      return `<g data-element-id="${safeAttr(element.id)}">${bits.join("")}</g>`;
    }

    elementMarkup(element) {
      const common=`data-element-id="${safeAttr(element.id)}" opacity="${clamp(element.opacity??1,0,1)}" transform="${this.elementTransform(element)}"`;
      if(["clonePatch","effectPatch"].includes(element.type))return this.patchMarkup(element);
      if(element.type==="brush")return `<polyline ${common} fill="none" stroke="${safeAttr(element.fill)}" stroke-width="${Math.max(1,Number(element.size)||24)}" stroke-linecap="round" stroke-linejoin="round" points="${element.points.map(p=>`${p.x},${p.y}`).join(" ")}"/>`;
      if(element.type==="pencil")return `<polyline ${common} fill="none" stroke="${safeAttr(element.fill)}" stroke-width="${Math.max(1,Number(element.size)||2)}" stroke-linecap="round" stroke-linejoin="round" points="${element.points.map(p=>`${p.x},${p.y}`).join(" ")}"/>`;
      if(element.type==="pen")return `<polyline ${common} fill="none" stroke="${safeAttr(element.stroke)}" stroke-width="${Math.max(1,Number(element.strokeWidth)||2)}" stroke-linecap="round" stroke-linejoin="round" points="${element.points.map(p=>`${p.x},${p.y}`).join(" ")}"/>`;
      if(element.type==="line")return `<line ${common} stroke="${safeAttr(element.stroke)}" stroke-width="${Math.max(1,Number(element.strokeWidth)||1)}" x1="${element.x1}" y1="${element.y1}" x2="${element.x2}" y2="${element.y2}"/>`;
      if(element.type==="rect"){const b=this.bounds(element),fill=element.gradient?`url(#gradient-${element.id})`:safeAttr(element.fill);return `<rect ${common} x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" fill="${fill}" stroke="${safeAttr(element.stroke)}" stroke-width="${Number(element.strokeWidth)||0}"/>`;}
      if(element.type==="ellipse"){const b=this.bounds(element),fill=element.gradient?`url(#gradient-${element.id})`:safeAttr(element.fill);return `<ellipse ${common} cx="${b.x+b.width/2}" cy="${b.y+b.height/2}" rx="${b.width/2}" ry="${b.height/2}" fill="${fill}" stroke="${safeAttr(element.stroke)}" stroke-width="${Number(element.strokeWidth)||0}"/>`;}
      if(element.type==="text")return `<text ${common} x="${element.x}" y="${element.y}" fill="${safeAttr(element.fill)}" font-size="${element.fontSize}" font-family="${safeAttr(element.fontFamily)}" font-weight="${safeAttr(element.fontWeight||400)}">${escapeXml(element.text)}</text>`;
      if(element.type==="image"){const b=this.bounds(element);return `<image ${common} href="${safeAttr(element.href)}" x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" preserveAspectRatio="none"/>`;}
      return "";
    }

    documentSvg(includeSelection=false) {
      const defs=[]; for(const element of this.document.elements){if(element.gradient)defs.push(this.gradientDefinition(element));if(element.type==="effectPatch")defs.push(this.patchFilterDefinition(element));} for(const layer of this.document.layers){if(layer.mask?.enabled)defs.push(this.layerMaskDefinition(layer));if(layer.visible&&Studio.Adjustments?.hasAdjustments(layer.adjustments))defs.push(Studio.Adjustments.adjustmentFilterSvg(`adj-${layer.id}`,layer.adjustments));}
      const parts=[`<defs>${defs.join("")}</defs>`];
      parts.push(this.compositeLayers(null,defs));
      parts[0]=`<defs>${defs.join("")}</defs>`;
      const showGuides=includeSelection&&this.document.showGuides!==false;
      if(showGuides)for(const y of this.document.guides?.horizontal||[])parts.push(`<line class="drawingGuide" x1="0" y1="${y}" x2="${this.document.width}" y2="${y}"/>`);
      if(showGuides)for(const x of this.document.guides?.vertical||[])parts.push(`<line class="drawingGuide" x1="${x}" y1="0" x2="${x}" y2="${this.document.height}"/>`);
      if(includeSelection&&this.selectedElement()){const b=this.bounds(this.selectedElement());parts.push(`<rect class="drawingSelection" x="${b.x-6}" y="${b.y-6}" width="${b.width+12}" height="${b.height+12}" transform="${this.elementTransform(this.selectedElement())}"/>`);}
      if(includeSelection&&this.selectionRegion){const r=this.selectionRegion;if(r.type==="lasso")parts.push(`<polyline class="drawingSelection" points="${(r.points||[]).map(p=>`${p.x},${p.y}`).join(" ")}"/>`);else{const x=Math.min(r.x1,r.x2),y=Math.min(r.y1,r.y2),w=Math.abs(r.x2-r.x1),h=Math.abs(r.y2-r.y1);if(r.type==="ellipse-marquee")parts.push(`<ellipse class="drawingSelection" cx="${x+w/2}" cy="${y+h/2}" rx="${w/2}" ry="${h/2}"/>`);else parts.push(`<rect class="drawingSelection" x="${x}" y="${y}" width="${w}" height="${h}"/>`);}} return parts.join("");
    }

    renderAll() {
      this.document=Studio.migrateDocument(this.document); this.document.activeLayerId=this.activeLayer()?.id;
      this.panel.querySelector("#drawingName").value=this.document.name;this.artboard.style.width=`${this.document.width}px`;this.artboard.style.height=`${this.document.height}px`;this.artboard.style.background=this.document.background;this.svg.setAttribute("viewBox",`0 0 ${this.document.width} ${this.document.height}`);this.svg.innerHTML=this.documentSvg(true);
      const grid=this.panel.querySelector("#drawingGrid");grid.style.display=this.document.grid?"block":"none";grid.style.backgroundSize=`${this.document.gridSize}px ${this.document.gridSize}px`;this.panel.querySelector("#drawingEmpty").style.display=this.document.elements.length?"none":"block";
      this.value("drawingWidth",this.document.width);this.value("drawingHeight",this.document.height);this.value("drawingBackground",this.document.background);this.value("drawingColorProfile",this.document.colorProfile);this.value("drawingBitDepth",this.document.bitDepth);this.panel.querySelector("#drawingGridToggle").checked=this.document.grid;this.panel.querySelector("#drawingSnapToggle").checked=this.document.snap;this.value("drawingGridSize",this.document.gridSize);this.panel.querySelector("#drawingGridValue").textContent=`${this.document.gridSize} px`;this.panel.querySelector("#drawingSizeChip").textContent=`${this.document.width} × ${this.document.height}`;this.panel.querySelector("#drawingProfileChip").textContent=`${this.document.colorProfile} · ${this.document.bitDepth}-bit`;
      this.renderLayers();this.renderSelection();this.renderLayerControls();this.renderBrushReadouts();this.applyTransform();
    }

    renderLayers() {
      const wrap=this.panel.querySelector("#drawingLayers");wrap.innerHTML=this.document.layers.slice().reverse().map(layer=>`<div class="layerItem ${layer.id===this.document.activeLayerId?"active":""}" data-layer-id="${layer.id}"><button data-layer-visible="${layer.id}" title="Show or hide">${layer.visible?"◉":"○"}</button><div><strong>${escapeXml(layer.name)}</strong><span>${this.document.elements.filter(e=>e.layerId===layer.id).length} object(s) · ${layer.blendMode.toUpperCase()}${layer.mask?.enabled?" · MASK":""}${layer.locked?" · LOCKED":""}</span></div><button data-layer-lock="${layer.id}" title="Lock or unlock">${layer.locked?"◆":"◇"}</button><button class="layerTrash" data-layer-delete="${layer.id}" title="Delete layer">⌫</button></div>`).join("");
      wrap.querySelectorAll(".layerItem").forEach(item=>item.addEventListener("click",event=>{if(event.target.closest("button"))return;this.document.activeLayerId=item.dataset.layerId;this.selectedId=null;this.renderAll();}));
      wrap.querySelectorAll("[data-layer-visible]").forEach(button=>button.addEventListener("click",()=>{const layer=this.document.layers.find(l=>l.id===button.dataset.layerVisible);layer.visible=!layer.visible;this.renderAll();this.save();}));
      wrap.querySelectorAll("[data-layer-lock]").forEach(button=>button.addEventListener("click",()=>{const layer=this.document.layers.find(l=>l.id===button.dataset.layerLock);layer.locked=!layer.locked;this.renderAll();this.save();}));
      wrap.querySelectorAll("[data-layer-delete]").forEach(button=>button.addEventListener("click",()=>this.deleteLayer(button.dataset.layerDelete)));
    }

    renderSelection() {
      const card=this.panel.querySelector("#drawingSelectionCard"),element=this.selectedElement();
      if(!element){card.innerHTML="<strong>Nothing selected</strong>Select an object, smart image, type object, or painted stroke.";["drawingX","drawingY","drawingElementWidth","drawingElementHeight","drawingRotation"].forEach(id=>this.value(id,""));return;}
      const b=this.bounds(element),smart=element.smartObject?" · SMART SOURCE":"";card.innerHTML=`<strong>${element.type.toUpperCase()}</strong>${Math.round(b.width)} × ${Math.round(b.height)} px · ${escapeXml(this.layerFor(element)?.name||"Layer")}${smart}`;this.value("drawingX",Math.round(b.x));this.value("drawingY",Math.round(b.y));this.value("drawingElementWidth",Math.round(b.width));this.value("drawingElementHeight",Math.round(b.height));this.value("drawingRotation",Number(element.rotation)||0);this.value("drawingFill",element.fill||"#62d9bb");this.value("drawingStroke",element.stroke||"#12161b");this.value("drawingStrokeWidth",element.strokeWidth??0);this.value("drawingOpacity",Math.round((element.opacity??1)*100));if(element.type==="text"){this.value("drawingFontFamily",element.fontFamily||"Georgia, serif");this.value("drawingFontSize",element.fontSize||72);this.value("drawingFontWeight",element.fontWeight||400);} }

    renderLayerControls() {
      const layer=this.activeLayer(); if(!layer)return;
      this.value("drawingLayerBlend",layer.blendMode);this.value("drawingLayerOpacity",Math.round(layer.opacity*100));this.panel.querySelector("#drawingLayerOpacityValue").textContent=`${Math.round(layer.opacity*100)}%`;
      const f=layer.filters;for(const [id,key,suffix] of [["drawingBrightness","brightness","%"],["drawingContrast","contrast","%"],["drawingSaturation","saturation","%"],["drawingHue","hue","°"],["drawingBlur","blur"," px"]]){this.value(id,f[key]);this.panel.querySelector(`#${id}Value`).textContent=`${f[key]}${suffix}`;}
      const s=layer.effects.dropShadow;this.panel.querySelector("#drawingShadowEnable").checked=!!s.enabled;this.value("drawingShadowX",s.x);this.value("drawingShadowY",s.y);this.value("drawingShadowBlur",s.blur);this.value("drawingShadowOpacity",s.opacity);this.value("drawingShadowColor",s.color);
      this.panel.querySelector("#drawingMaskReveal").textContent=`MASK PAINT: ${(this.maskPaintMode||"hide").toUpperCase()}`;
    }
    renderBrushReadouts(){this.panel.querySelector("#drawingStrokeValue").textContent=`${this.value("drawingStrokeWidth")} px`;this.panel.querySelector("#drawingOpacityValue").textContent=`${this.value("drawingOpacity")}%`;this.panel.querySelector("#drawingBrushValue").textContent=`${this.value("drawingBrushSize")} px`;this.panel.querySelector("#drawingHardnessValue").textContent=`${this.value("drawingBrushHardness")}%`;this.panel.querySelector("#drawingSmoothingValue").textContent=`${this.value("drawingSmoothing")}%`;}
    value(id,next) { const input=this.panel.querySelector(`#${id}`);if(!input)return "";if(next!==undefined)input.value=String(next);return input.value; }

    applyAppearance() { const element=this.selectedElement();if(element){element.fill=this.value("drawingFill");element.stroke=this.value("drawingStroke");element.strokeWidth=Number(this.value("drawingStrokeWidth"));element.opacity=Number(this.value("drawingOpacity"))/100;if(element.gradient){element.gradient.start=this.value("drawingFill");element.gradient.end=this.value("drawingGradientEnd");element.gradient.angle=Number(this.value("drawingGradientAngle"))||0;}}this.renderBrushReadouts();this.renderAll();this.save(); }
    applyGeometry() { const element=this.selectedElement();if(!element)return;this.record();const b=this.bounds(element),x=Number(this.value("drawingX")),y=Number(this.value("drawingY")),w=Math.max(1,Number(this.value("drawingElementWidth"))),h=Math.max(1,Number(this.value("drawingElementHeight")));if(["brush","pencil","pen","clonePatch","effectPatch"].includes(element.type)){const sx=b.width?w/b.width:1,sy=b.height?h/b.height:1;element.points=element.points.map(p=>({...p,x:x+(p.x-b.x)*sx,y:y+(p.y-b.y)*sy}));}else if(element.type==="text"){element.x=x;element.y=y+h*.82;element.fontSize=Math.max(4,h/1.2);}else{element.x1=x;element.y1=y;element.x2=x+w;element.y2=y+h;}element.rotation=Number(this.value("drawingRotation"))||0;this.renderAll();this.save(); }
    applyTextProperties(){const element=this.selectedElement();if(!element||element.type!=="text")return;this.record();element.fontFamily=this.value("drawingFontFamily")||"Georgia, serif";element.fontSize=Math.max(4,Number(this.value("drawingFontSize"))||72);element.fontWeight=this.value("drawingFontWeight")||"400";this.renderAll();this.save();}
    flipSelected(axis){const element=this.selectedElement();if(!element)return;this.record();if(axis==="x")element.flipX=!element.flipX;else element.flipY=!element.flipY;this.renderAll();this.save();}
    moveSelectedZ(direction){const element=this.selectedElement();if(!element)return;const same=this.document.elements.filter(item=>item.layerId===element.layerId),index=this.document.elements.indexOf(element);if(index<0)return;this.record();this.document.elements.splice(index,1);if(direction>0)this.document.elements.push(element);else{const firstIndex=this.document.elements.findIndex(item=>item.layerId===element.layerId);this.document.elements.splice(firstIndex<0?0:firstIndex,0,element);}this.renderAll();this.save();}

    addLayer(name) { this.record();const layer=Studio.normalizeLayer({id:uid("layer"),name:name||`Layer ${this.document.layers.length+1}`,visible:true,locked:false},this.document.layers.length);this.document.layers.push(layer);this.document.activeLayerId=layer.id;this.selectedId=null;this.renderAll();this.save();return layer; }
    duplicateLayer(){const source=this.activeLayer();if(!source)return;this.record();const copy=Studio.normalizeLayer(clone(source),this.document.layers.length);copy.id=uid("layer");copy.name=`${source.name} copy`;const copiedElements=this.document.elements.filter(e=>e.layerId===source.id).map(element=>{const next=clone(element);next.id=uid("element");next.layerId=copy.id;return next;});const index=this.document.layers.findIndex(l=>l.id===source.id);this.document.layers.splice(index+1,0,copy);this.document.elements.push(...copiedElements);this.document.activeLayerId=copy.id;this.selectedId=null;this.renderAll();this.save();this.notify(`Duplicated layer ${source.name}.`);}
    deleteLayer(layerId=this.document.activeLayerId){const index=this.document.layers.findIndex(l=>l.id===layerId);if(index<0)return;if(this.document.layers.length<=1){this.notify("A document must keep at least one layer. Clear the layer instead.",true);return;}const layer=this.document.layers[index];this.record();this.document.elements=this.document.elements.filter(e=>e.layerId!==layer.id);this.document.layers.splice(index,1);const next=this.document.layers[Math.min(index,this.document.layers.length-1)]||this.document.layers[0];this.document.activeLayerId=next.id;this.selectedId=null;this.renderAll();this.save();this.notify(`Deleted layer ${layer.name}. Undo restores it.`);}
    mergeLayerDown(){const index=this.document.layers.findIndex(l=>l.id===this.document.activeLayerId);if(index<=0){this.notify("There is no layer below the active layer to merge into.",true);return;}const source=this.document.layers[index],target=this.document.layers[index-1];this.record();for(const element of this.document.elements)if(element.layerId===source.id)element.layerId=target.id;target.name=`${target.name} + ${source.name}`;this.document.layers.splice(index,1);this.document.activeLayerId=target.id;this.selectedId=null;this.renderAll();this.save();this.notify(`Merged ${source.name} down into ${target.name}.`);}
    moveLayer(direction){const id=this.document.activeLayerId,index=this.document.layers.findIndex(l=>l.id===id),next=clamp(index+direction,0,this.document.layers.length-1);if(index===next)return;this.record();const [layer]=this.document.layers.splice(index,1);this.document.layers.splice(next,0,layer);this.renderAll();this.save();}
    deleteSelected(){if(!this.selectedId)return;this.record();this.document.elements=this.document.elements.filter(e=>e.id!==this.selectedId);this.selectedId=null;this.renderAll();this.save();}
    duplicateSelected(){const source=this.selectedElement();if(!source)return;this.record();const copy=clone(source);copy.id=uid("element");if(["brush","pencil","pen","clonePatch","effectPatch"].includes(copy.type))copy.points=copy.points.map(p=>({...p,x:p.x+20,y:p.y+20}));else if(copy.type==="text"){copy.x+=20;copy.y+=20;}else{copy.x1+=20;copy.x2+=20;copy.y1+=20;copy.y2+=20;}this.document.elements.push(copy);this.selectedId=copy.id;this.renderAll();this.save();}
    applyLayerCompositing(){const layer=this.activeLayer();if(!layer)return;layer.blendMode=this.value("drawingLayerBlend");layer.opacity=Number(this.value("drawingLayerOpacity"))/100;this.panel.querySelector("#drawingLayerOpacityValue").textContent=`${Math.round(layer.opacity*100)}%`;this.renderAll();this.save();}
    applyLayerFilters(){const layer=this.activeLayer();if(!layer)return;layer.filters.brightness=Number(this.value("drawingBrightness"));layer.filters.contrast=Number(this.value("drawingContrast"));layer.filters.saturation=Number(this.value("drawingSaturation"));layer.filters.hue=Number(this.value("drawingHue"));layer.filters.blur=Number(this.value("drawingBlur"));this.renderAll();this.save();}
    toggleSingleFilter(name){const layer=this.activeLayer();if(!layer)return;this.record();layer.filters[name]=layer.filters[name]>0?0:100;this.renderAll();this.save();}
    resetLayerFilters(){const layer=this.activeLayer();if(!layer)return;this.record();layer.filters=Studio.defaultFilters();this.renderAll();this.save();}
    applyLayerEffect(){const layer=this.activeLayer();if(!layer)return;const s=layer.effects.dropShadow;s.enabled=this.panel.querySelector("#drawingShadowEnable").checked;s.x=Number(this.value("drawingShadowX"));s.y=Number(this.value("drawingShadowY"));s.blur=Math.max(0,Number(this.value("drawingShadowBlur")));s.opacity=clamp(Number(this.value("drawingShadowOpacity")),0,100);s.color=this.value("drawingShadowColor");this.renderAll();this.save();}
    toggleMask(){const layer=this.activeLayer();if(!layer)return;this.record();layer.mask.enabled=!layer.mask.enabled;this.renderAll();this.save();}
    invertMask(){const layer=this.activeLayer();if(!layer)return;this.record();layer.mask.enabled=true;layer.mask.invert=!layer.mask.invert;this.renderAll();this.save();}
    clearMask(){const layer=this.activeLayer();if(!layer)return;this.record();layer.mask.strokes=[];layer.mask.invert=false;this.renderAll();this.save();}
    toggleMaskPaintMode(){this.maskPaintMode=(this.maskPaintMode||"hide")==="hide"?"reveal":"hide";this.panel.querySelector("#drawingMaskReveal").textContent=`MASK PAINT: ${this.maskPaintMode.toUpperCase()}`;}

    selectedImage(){const e=this.selectedElement();return e&&e.type==="image"?e:null;}
    cycleEraserTool(){const group=["eraser","background-eraser","magic-eraser"],index=group.indexOf(this.tool);this.setTool(group[(index+1+group.length)%group.length]);}
    rasterPointForImage(element, point, width, height){const b=this.bounds(element);return{x:clamp((point.x-b.x)/Math.max(1,b.width)*width,0,width-1),y:clamp((point.y-b.y)/Math.max(1,b.height)*height,0,height-1)};}
    rasterBrushSizeForImage(element,width,height){const b=this.bounds(element),sx=width/Math.max(1,b.width),sy=height/Math.max(1,b.height);return Math.max(1,(Number(this.value("drawingBrushSize"))||36)*((sx+sy)/2));}
    async commitRasterErase(stroke){const element=this.document.elements.find(item=>item.id===stroke.imageId&&item.type==="image");if(!element)return this.notify("The raster erase target no longer exists.",true);try{const img=await this.loadImageElement(element.href),canvas=document.createElement("canvas");canvas.width=img.naturalWidth||img.width;canvas.height=img.naturalHeight||img.height;const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(img,0,0);const image=ctx.getImageData(0,0,canvas.width,canvas.height),points=stroke.points.map(point=>this.rasterPointForImage(element,point,canvas.width,canvas.height)),options={size:this.rasterBrushSizeForImage(element,canvas.width,canvas.height),hardness:(Number(this.value("drawingBrushHardness"))||85)/100,opacity:(Number(this.value("drawingEraserOpacity"))||100)/100};let result;
      if(stroke.tool==="background-eraser") result=Studio.EraserKernel.backgroundErase(image,canvas.width,canvas.height,points,Object.assign(options,{sampling:this.value("drawingBgEraserSampling"),limits:this.value("drawingBgEraserLimits"),tolerance:Number(this.value("drawingBgTolerance"))||0,backgroundColor:this.value("drawingBgSampleColor"),foregroundColor:this.value("drawingEraserForegroundColor"),protectForeground:this.panel.querySelector("#drawingBgProtectForeground").checked}));
      else result=Studio.EraserKernel.regularErase(image,canvas.width,canvas.height,points,options);
      ctx.putImageData(image,0,0);element.href=canvas.toDataURL("image/png");element.smartObject=true;element.lastRasterOperation=stroke.tool;this.renderAll();this.save();this.notify(`${stroke.tool==="background-eraser"?"BACKGROUND ERASER":"ERASER"}: ${result.changed.toLocaleString()} pixels affected.`);
    }catch(e){this.notify(e.message||String(e),true);}}
    async magicEraseAt(element, point){try{const img=await this.loadImageElement(element.href),canvas=document.createElement("canvas");canvas.width=img.naturalWidth||img.width;canvas.height=img.naturalHeight||img.height;const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(img,0,0);const image=ctx.getImageData(0,0,canvas.width,canvas.height),p=this.rasterPointForImage(element,point,canvas.width,canvas.height),result=Studio.EraserKernel.magicErase(image,canvas.width,canvas.height,p.x,p.y,{tolerance:Number(this.value("drawingMagicTolerance"))||0,opacity:(Number(this.value("drawingMagicOpacity"))||100)/100,contiguous:this.panel.querySelector("#drawingMagicContiguous").checked,antiAlias:this.panel.querySelector("#drawingMagicAntiAlias").checked});ctx.putImageData(image,0,0);element.href=canvas.toDataURL("image/png");element.smartObject=true;element.lastRasterOperation="magic-eraser";this.renderAll();this.save();this.notify(`MAGIC ERASER: ${result.changed.toLocaleString()} pixels affected.`);}catch(e){this.notify(e.message||String(e),true);}}

    selectAllVisible(){const visible=this.document.elements.filter(e=>this.layerFor(e)?.visible!==false);this.selectedId=visible.length?visible[visible.length-1].id:null;this.selectionRegion={type:"marquee",x1:0,y1:0,x2:this.document.width,y2:this.document.height};this.renderAll();this.notify(`${visible.length} visible elements are inside the selection; the topmost is active.`);}
    copySelected(){const e=this.selectedElement();if(!e)return this.notify("Select an element to copy.",true);this.clipboard=clone(e);this.notify("Copied selected 2D element.");}
    cutSelected(){const e=this.selectedElement();if(!e)return this.notify("Select an element to cut.",true);this.clipboard=clone(e);this.deleteSelected();this.notify("Cut selected 2D element.");}
    pasteClipboard(){if(!this.clipboard)return this.notify("The 2D clipboard is empty.",true);this.record();const e=clone(this.clipboard);e.id=uid("element");e.layerId=this.activeLayer()?.id||e.layerId;if(e.points)e.points=e.points.map(p=>({...p,x:p.x+20,y:p.y+20}));else if(e.type==="text"){e.x+=20;e.y+=20;}else if(Number.isFinite(e.x1)){e.x1+=20;e.x2+=20;e.y1+=20;e.y2+=20;}this.document.elements.push(e);this.selectedId=e.id;this.renderAll();this.save();this.notify("Pasted 2D element.");}
    beginFreeTransform(){const e=this.selectedElement();if(!e)return this.notify("Select an element first.",true);this.setTool("select");this.panel.querySelector("#drawingX")?.focus();this.notify("Free Transform is active through the X/Y/Width/Height/Rotation fields and viewport Move tool.");}
    regionBounds(){const r=this.selectionRegion;if(!r)return null;if(r.type==="lasso"){const xs=r.points.map(p=>p.x),ys=r.points.map(p=>p.y);if(!xs.length)return null;return{x:Math.min(...xs),y:Math.min(...ys),width:Math.max(1,Math.max(...xs)-Math.min(...xs)),height:Math.max(1,Math.max(...ys)-Math.min(...ys))};}return{x:Math.min(r.x1,r.x2),y:Math.min(r.y1,r.y2),width:Math.max(1,Math.abs(r.x2-r.x1)),height:Math.max(1,Math.abs(r.y2-r.y1))};}
    selectFromRegion(){const b=this.regionBounds();if(!b)return;const hits=this.document.elements.filter(e=>{if(this.layerFor(e)?.visible===false)return false;const eb=this.bounds(e),cx=eb.x+eb.width/2,cy=eb.y+eb.height/2;return cx>=b.x&&cx<=b.x+b.width&&cy>=b.y&&cy<=b.y+b.height;});this.selectedId=hits.length?hits[hits.length-1].id:null;this.notify(`${hits.length} element${hits.length===1?"":"s"} intersect the selection.`);}
    cropToSelection(){const b=this.regionBounds();if(!b||b.width<2||b.height<2)return this.notify("Draw a crop region first.",true);this.record();for(const e of this.document.elements){if(e.points)e.points=e.points.map(p=>({...p,x:p.x-b.x,y:p.y-b.y}));else if(e.type==="text"){e.x-=b.x;e.y-=b.y;}else if(Number.isFinite(e.x1)){e.x1-=b.x;e.x2-=b.x;e.y1-=b.y;e.y2-=b.y;}}this.document.width=Math.round(b.width);this.document.height=Math.round(b.height);this.selectionRegion=null;this.renderAll();this.save();this.fit();this.notify(`Cropped document to ${this.document.width} × ${this.document.height}.`);}
    fillAtPoint(targetId){const target=this.document.elements.find(e=>e.id===targetId);this.record();if(target&&!["image","clonePatch","effectPatch"].includes(target.type)){target.fill=this.value("drawingFill");this.selectedId=target.id;}else{const layer=this.activeLayer();const e={id:uid("fill"),layerId:layer.id,type:"rect",x1:0,y1:0,x2:this.document.width,y2:this.document.height,fill:this.value("drawingFill"),stroke:"none",strokeWidth:0,opacity:Number(this.value("drawingOpacity"))/100,rotation:0,flipX:false,flipY:false,smartObject:false};this.document.elements.unshift(e);this.selectedId=e.id;}this.renderAll();this.save();}
    async sampleColor(point,targetId){const target=this.document.elements.find(e=>e.id===targetId);if(target&&target.type!=="image"){const color=target.fill||target.stroke;if(/^#[0-9a-f]{6}$/i.test(String(color||""))){this.value("drawingFill",color);this.notify(`Sampled ${color}.`);return;}}const image=target?.type==="image"?target:this.selectedImage();if(!image)return this.notify("Click a colored object or select an imported image first.",true);try{const b=this.bounds(image),img=await this.loadImageElement(image.href),canvas=document.createElement("canvas");canvas.width=img.naturalWidth||img.width;canvas.height=img.naturalHeight||img.height;const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(img,0,0);const px=Math.max(0,Math.min(canvas.width-1,Math.round((point.x-b.x)/b.width*canvas.width))),py=Math.max(0,Math.min(canvas.height-1,Math.round((point.y-b.y)/b.height*canvas.height))),d=ctx.getImageData(px,py,1,1).data,hex="#"+[d[0],d[1],d[2]].map(v=>v.toString(16).padStart(2,"0")).join("");this.value("drawingFill",hex);this.notify(`Sampled ${hex}.`);}catch(e){this.notify(e.message||String(e),true);}}
    loadImageElement(src){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error("The selected raster image could not be decoded."));img.src=src;});}
    async processSelectedRaster(operation){const element=this.selectedImage();if(!element)return this.notify("Select an imported smart image before using Raster Quick Lab.",true);try{const img=await this.loadImageElement(element.href),canvas=document.createElement("canvas");canvas.width=img.naturalWidth||img.width;canvas.height=img.naturalHeight||img.height;const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(img,0,0);const image=ctx.getImageData(0,0,canvas.width,canvas.height),d=image.data,threshold=Number(this.value("drawingRasterThreshold"))||170,white=Number(this.value("drawingWhiteThreshold"))||242;
      this.record();
      if(operation==="auto-contrast"){let lo=255,hi=0;for(let i=0;i<d.length;i+=4){if(d[i+3]<8)continue;const y=(d[i]*.2126+d[i+1]*.7152+d[i+2]*.0722);lo=Math.min(lo,y);hi=Math.max(hi,y);}const span=Math.max(1,hi-lo);for(let i=0;i<d.length;i+=4)for(let c=0;c<3;c++)d[i+c]=clamp((d[i+c]-lo)*255/span,0,255);}
      else if(operation==="threshold"){for(let i=0;i<d.length;i+=4){const y=d[i]*.2126+d[i+1]*.7152+d[i+2]*.0722,v=y>=threshold?255:0;d[i]=d[i+1]=d[i+2]=v;}}
      else if(operation==="remove-white"){for(let i=0;i<d.length;i+=4){if(d[i]>=white&&d[i+1]>=white&&d[i+2]>=white)d[i+3]=0;}}
      else if(["edge","outline"].includes(operation)){const src=new Uint8ClampedArray(d),w=canvas.width,h=canvas.height,lum=(x,y)=>{const j=(y*w+x)*4;return src[j]*.2126+src[j+1]*.7152+src[j+2]*.0722;};for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const gx=-lum(x-1,y-1)-2*lum(x-1,y)-lum(x-1,y+1)+lum(x+1,y-1)+2*lum(x+1,y)+lum(x+1,y+1),gy=-lum(x-1,y-1)-2*lum(x,y-1)-lum(x+1,y-1)+lum(x-1,y+1)+2*lum(x,y+1)+lum(x+1,y+1),m=Math.min(255,Math.hypot(gx,gy)),j=(y*w+x)*4;if(operation==="outline"){d[j]=d[j+1]=d[j+2]=0;d[j+3]=m>=Math.max(18,255-threshold)?Math.min(255,m*1.6):0;}else{d[j]=d[j+1]=d[j+2]=m;d[j+3]=255;}}}
      else if(operation==="sharpen"){const src=new Uint8ClampedArray(d),w=canvas.width,h=canvas.height,k=[0,-1,0,-1,5,-1,0,-1,0];for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const j=(y*w+x)*4;for(let c=0;c<3;c++){let sum=0,ki=0;for(let yy=-1;yy<=1;yy++)for(let xx=-1;xx<=1;xx++)sum+=src[((y+yy)*w+(x+xx))*4+c]*k[ki++];d[j+c]=clamp(sum,0,255);}}}
      ctx.putImageData(image,0,0);element.href=canvas.toDataURL("image/png");element.smartObject=true;element.lastRasterOperation=operation;this.renderAll();this.save();this.notify(`${operation.replace(/-/g," ").toUpperCase()} applied to the working smart-image copy.`);
    }catch(e){this.notify(e.message||String(e),true);}}
    restoreSelectedRaster(){const e=this.selectedImage();if(!e||!e.sourceDataUrl)return this.notify("Select an imported smart image with a preserved source.",true);this.record();e.href=e.sourceDataUrl;e.lastRasterOperation="restored";this.renderAll();this.save();this.notify("Restored the selected image to its preserved source pixels.");}
    async flattenVisibleCopy(){try{const source=`<svg xmlns="http://www.w3.org/2000/svg" width="${this.document.width}" height="${this.document.height}" viewBox="0 0 ${this.document.width} ${this.document.height}"><rect width="100%" height="100%" fill="${this.document.background}"/>${this.documentSvg(false)}</svg>`,url=URL.createObjectURL(new Blob([source],{type:"image/svg+xml"})),img=await this.loadImageElement(url),canvas=document.createElement("canvas");canvas.width=this.document.width;canvas.height=this.document.height;canvas.getContext("2d").drawImage(img,0,0);URL.revokeObjectURL(url);const layer=this.addLayer("Flattened Copy"),e={id:uid("image"),layerId:layer.id,type:"image",x1:0,y1:0,x2:this.document.width,y2:this.document.height,href:canvas.toDataURL("image/png"),sourceDataUrl:canvas.toDataURL("image/png"),sourceName:"Flattened Copy",smartObject:true,opacity:1,rotation:0,flipX:false,flipY:false};this.document.elements.push(e);this.selectedId=e.id;this.renderAll();this.save();this.notify("Created a flattened raster copy on a new layer; original layers remain intact.");}catch(e){this.notify(e.message||String(e),true);}}

    resizeDocument(width,height){width=clamp(Math.round(width),1,30000);height=clamp(Math.round(height),1,30000);this.record();this.document.width=width;this.document.height=height;this.renderAll();this.save();this.fit();}
    newDocument(){if(this.document.elements.length&&!confirm("Start a new visual? The current document is saved locally, but the active canvas will be replaced."))return;this.record();this.document=this.freshDocument();this.selectedId=null;this.renderAll();this.save();this.fit();}
    setZoom(value){this.zoom=clamp(value,.02,8);this.applyTransform();}
    fit(){const rect=this.viewport.getBoundingClientRect(),pad=55;this.pan={x:0,y:0};this.zoom=clamp(Math.min((rect.width-pad)/this.document.width,(rect.height-pad)/this.document.height),.02,2);this.applyTransform();}
    applyTransform(syncScroll=true){this.artboard.style.transform=`translate(${-this.document.width*this.zoom/2+(Number(this.pan.x)||0)}px,${-this.document.height*this.zoom/2+(Number(this.pan.y)||0)}px) scale(${this.zoom})`;this.panel.querySelector("#drawingZoomValue").textContent=`${Math.round(this.zoom*100)}%`;const range=this.panel.querySelector("#drawingZoomRange");if(range)range.value=String(Math.round(this.zoom*100));this.syncCanvasScrollbars(syncScroll);this.renderNavigator();}
    syncCanvasScrollbars(writeValues=true){if(!this.viewport)return;const rect=this.viewport.getBoundingClientRect(),maxX=Math.max(120,Math.round((this.document.width*this.zoom+rect.width)*.55)),maxY=Math.max(120,Math.round((this.document.height*this.zoom+rect.height)*.55)),h=this.panel.querySelector("#drawingHScroll"),v=this.panel.querySelector("#drawingVScroll");if(h){h.min=String(-maxX);h.max=String(maxX);if(writeValues)h.value=String(clamp(Math.round(-this.pan.x),-maxX,maxX));}if(v){v.min=String(-maxY);v.max=String(maxY);if(writeValues)v.value=String(clamp(Math.round(-this.pan.y),-maxY,maxY));}}
    renderNavigator(){const svg=this.panel?.querySelector("#drawingNavigatorSvg");if(!svg)return;const w=this.document.width,h=this.document.height,stage=this.viewport.getBoundingClientRect(),visibleW=stage.width/Math.max(.02,this.zoom),visibleH=stage.height/Math.max(.02,this.zoom),cx=w/2-this.pan.x/Math.max(.02,this.zoom),cy=h/2-this.pan.y/Math.max(.02,this.zoom),x=clamp(cx-visibleW/2,0,w),y=clamp(cy-visibleH/2,0,h),vw=Math.min(w,visibleW),vh=Math.min(h,visibleH);svg.setAttribute("viewBox",`0 0 ${w} ${h}`);svg.innerHTML=`<rect width="${w}" height="${h}" fill="${safeAttr(this.document.background)}"/>${this.documentSvg(false)}<rect class="drawingNavigatorFrame" x="${x}" y="${y}" width="${vw}" height="${vh}"/>`; }

    async importImage(file){if(!file)return;try{const dataUrl=await this.readFileAsDataUrl(file),size=await this.imageSize(dataUrl),layer=this.addLayer(file.name.replace(/\.[^.]+$/,""));const scale=Math.min(1,(this.document.width*.82)/size.width,(this.document.height*.82)/size.height),w=Math.max(1,size.width*scale),h=Math.max(1,size.height*scale),x=(this.document.width-w)/2,y=(this.document.height-h)/2;const element={id:uid("image"),layerId:layer.id,type:"image",x1:x,y1:y,x2:x+w,y2:y+h,href:dataUrl,sourceDataUrl:dataUrl,sourceName:file.name,smartObject:true,opacity:1,rotation:0,flipX:false,flipY:false};this.document.elements.push(element);this.selectedId=element.id;this.renderAll();this.save();this.notify(`Imported ${file.name} as a non-destructive smart image layer.`);}catch(error){this.notify(error.message||String(error),true);}finally{this.panel.querySelector("#drawingImageFile").value="";}}
    readFileAsDataUrl(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error("The image could not be read."));reader.readAsDataURL(file);});}
    imageSize(dataUrl){return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve({width:image.naturalWidth||image.width,height:image.naturalHeight||image.height});image.onerror=()=>reject(new Error("The imported image format could not be decoded."));image.src=dataUrl;});}

    filename(extension){return `${this.document.name.replace(/[^a-z0-9._-]+/gi,"-").replace(/^-|-$/g,"")||"Continuum-Visual"}.${extension}`;}
    download(url,name){const link=document.createElement("a");link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();}
    exportProject(){const blob=new Blob([JSON.stringify(this.document,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob);this.download(url,this.filename("continuum2d.json"));setTimeout(()=>URL.revokeObjectURL(url),1000);this.notify("Editable Continuum 2D project exported.");}
    exportSvg(){const source=`<svg xmlns="http://www.w3.org/2000/svg" width="${this.document.width}" height="${this.document.height}" viewBox="0 0 ${this.document.width} ${this.document.height}"><rect width="100%" height="100%" fill="${this.document.background}"/>${this.documentSvg(false)}</svg>`;const url=URL.createObjectURL(new Blob([source],{type:"image/svg+xml"}));this.download(url,this.filename("svg"));setTimeout(()=>URL.revokeObjectURL(url),1000);this.notify("Layered visual exported to SVG. Blend/filter support depends on the receiving SVG renderer.");}
    exportRaster(format="png") { const mime=format==="jpeg"?"image/jpeg":format==="webp"?"image/webp":"image/png",ext=format==="jpeg"?"jpg":format;const source=`<svg xmlns="http://www.w3.org/2000/svg" width="${this.document.width}" height="${this.document.height}" viewBox="0 0 ${this.document.width} ${this.document.height}"><rect width="100%" height="100%" fill="${this.document.background}"/>${this.documentSvg(false)}</svg>`;const img=new Image(),url=URL.createObjectURL(new Blob([source],{type:"image/svg+xml"}));img.onload=()=>{const canvas=document.createElement("canvas");canvas.width=this.document.width;canvas.height=this.document.height;const ctx=canvas.getContext("2d");if(format==="jpeg"){ctx.fillStyle=this.document.background;ctx.fillRect(0,0,canvas.width,canvas.height);}ctx.drawImage(img,0,0);URL.revokeObjectURL(url);this.download(canvas.toDataURL(mime,format==="jpeg"?.94:.92),this.filename(ext));this.notify(`${ext.toUpperCase()} exported from the 2D Studio.`);};img.onerror=()=>{URL.revokeObjectURL(url);this.notify("Raster export could not render this document.",true);};img.src=url; }

    profilePoints(element) { const b=this.bounds(element);if(element.type==="rect")return [[b.x,b.y],[b.x+b.width,b.y],[b.x+b.width,b.y+b.height],[b.x,b.y+b.height]];if(element.type==="ellipse")return Array.from({length:64},(_,index)=>{const angle=index*Math.PI*2/64;return[b.x+b.width/2+Math.cos(angle)*b.width/2,b.y+b.height/2+Math.sin(angle)*b.height/2];});if(["pen","brush","pencil"].includes(element.type)){const source=element.points||[],step=Math.max(1,Math.ceil(source.length/240)),points=source.filter((_,index)=>index%step===0).map(point=>[point.x,point.y]);const last=source[source.length-1];if(last&&(!points.length||points[points.length-1][0]!==last.x||points[points.length-1][1]!==last.y))points.push([last.x,last.y]);return points;}return []; }
    async traceImageProfile(element){const img=await this.loadImageElement(element.href),maxDim=512,scale=Math.min(1,maxDim/Math.max(img.naturalWidth||img.width,img.naturalHeight||img.height)),w=Math.max(8,Math.round((img.naturalWidth||img.width)*scale)),h=Math.max(8,Math.round((img.naturalHeight||img.height)*scale)),canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(img,0,0,w,h);const data=ctx.getImageData(0,0,w,h).data;const corners=[[0,0],[w-1,0],[0,h-1],[w-1,h-1]],bg=corners.map(([x,y])=>{const i=(y*w+x)*4;return[data[i],data[i+1],data[i+2]];}).reduce((a,c)=>a.map((v,i)=>v+c[i]/4),[0,0,0]);const mask=(x,y)=>{const i=(y*w+x)*4,a=data[i+3],dr=data[i]-bg[0],dg=data[i+1]-bg[1],db=data[i+2]-bg[2],dist=Math.hypot(dr,dg,db);return a>24 && (a<245 || dist>24);};const left=[],right=[];for(let y=0;y<h;y++){let lo=-1,hi=-1;for(let x=0;x<w;x++){if(mask(x,y)){lo=x;break;}}if(lo<0)continue;for(let x=w-1;x>=lo;x--){if(mask(x,y)){hi=x;break;}}if(hi>=lo){left.push([lo,y]);right.push([hi,y]);}}if(left.length<4)throw new Error("The selected image did not contain a traceable silhouette. Use Remove White/Clean Outline or select a vector shape.");const step=Math.max(1,Math.ceil(left.length/120)),outline=left.filter((_,i)=>i%step===0).concat(right.filter((_,i)=>i%step===0).reverse());const b=this.bounds(element);return outline.map(([x,y])=>[b.x+(x/(w-1))*b.width,b.y+(y/(h-1))*b.height]);}
    async create3D() { try { const depth=Number(this.value("drawing3dDepth")),scale=Number(this.value("drawing3dScale"));if(!Number.isFinite(depth)||depth<=0)throw new Error("Enter an extrusion depth greater than zero.");if(!Number.isFinite(scale)||scale<=0)throw new Error("Enter how many drawing pixels equal one millimeter.");const selected=this.selectedElement(),sourceMode=this.value("drawing3dSource");let elements=sourceMode==="selected"&&selected?[selected]:this.document.elements.filter(element=>this.layerFor(element)?.visible!==false);const profiles=[];for(const element of elements){let points=[];if(element.type==="image")points=await this.traceImageProfile(element);else points=this.profilePoints(element);if(points.length<3)continue;profiles.push({id:element.id,name:`${this.document.name} · ${element.type} ${profiles.length+1}`,type:element.type==="image"?"traced-raster":element.type,color:element.fill||"#62d9bb",closure_assumption:["pen","brush","pencil","image"].includes(element.type),points:points.map(point=>[Number(((point[0]-this.document.width/2)/scale).toFixed(5)),Number(((point[1]-this.document.height/2)/scale).toFixed(5))])});}if(!profiles.length)throw new Error("Select a rectangle, ellipse, pen/brush/pencil path, or imported image with a traceable silhouette.");const accepted=await this.onCreate3D({name:this.document.name,depth_mm:depth,pixels_per_mm:scale,scale_evidence:this.panel.querySelector("#drawing3dMeasured").checked?"measured_reference":"declared_scale",source_document:{width_px:this.document.width,height_px:this.document.height,updated_at:this.document.updatedAt,color_profile:this.document.colorProfile,bit_depth:this.document.bitDepth},profiles});if(accepted!==false){this.notify(`Created ${profiles.length} 3D extrusion profile${profiles.length===1?"":"s"} from the 2D Studio.`);this.close();}} catch(error){this.notify(error.message||String(error),true);} }
  }

  ContinuumDrawingStudio.extensions = [];
  ContinuumDrawingStudio.instance = null;
  ContinuumDrawingStudio.extend = function extend(extension) {
    if (typeof extension !== "function") return;
    ContinuumDrawingStudio.extensions.push(extension);
    if (ContinuumDrawingStudio.instance) extension(ContinuumDrawingStudio.instance);
  };
  global.ContinuumDrawingStudio = ContinuumDrawingStudio;
})(window);
