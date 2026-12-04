"use strict";
// 3D studio commands for the professional menus (Maya-style Modify, Display,
// and File › Export glTF). Commands are exposed two ways:
//   - window.Continuum3DCommands.run(name)      for scripts and tests
//   - hidden <button data-3d-command="name">    so menu items can target them
// The buttons always exist, so menu commands work whether or not the
// inspector currently shows an object.
(function continuum3DCommands(global) {
  const api = () => global.ContinuumCreatorAPI;
  const notify = (message, error = false) => api()?.notify?.(message, error);

  function requireSelection() {
    const ids = api()?.selectedIds?.() || [];
    if (!ids.length) throw new Error("Select one or more creator objects first.");
    return ids;
  }

  function download(bytes, fileName, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const link = global.document.createElement("a");
    link.href = url;
    link.download = fileName;
    global.document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function setDisplayMode(mode) {
    const viewport = api()?.viewport?.();
    if (!viewport?.setDisplayMode) throw new Error("The 3D viewport is not ready yet.");
    const applied = viewport.setDisplayMode(mode);
    const labels = { shaded: "Shaded", wireframe: "Wireframe", "shaded-wireframe": "Shaded Wireframe" };
    notify(`Display: ${labels[applied]}.`);
    return applied;
  }

  function exportGlb() {
    const creator = api();
    const exporter = global.ContinuumGltfExport;
    if (!creator || !exporter) throw new Error("glTF export is not available.");
    const scope = creator.exportScope?.() || "visible";
    const objects = scope === "selected" ? creator.selectedObjects() : creator.scene();
    const bytes = exporter.glbFromObjects(objects, { CSG: creator.mechanical?.() || global.ContinuumCSG, name: creator.projectName?.(), version: global.CONTINUUM_BOOT?.continuumVersion, animation: global.ContinuumAnimation?.gltfAnimationOptions?.(objects) || undefined });
    const stem = (creator.projectName?.() || "continuum-model").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "continuum-model";
    download(bytes, `${stem}.glb`, "model/gltf-binary");
    const parsedJson = exporter.parseGlb(bytes).json, parts = parsedJson.nodes.length, clip = parsedJson.animations?.[0];
    notify(`glTF 2.0 (GLB) exported locally: ${parts} node${parts === 1 ? "" : "s"}${clip ? `, animation with ${clip.channels.length} channels` : ""}, in meters. Opens in Blender, Maya, Unity, Unreal, and web viewers.`);
    return bytes;
  }

  const COMMANDS = {
    "mirror-x": () => { requireSelection(); api().mirrorSelected("x"); },
    "mirror-y": () => { requireSelection(); api().mirrorSelected("y"); },
    "mirror-z": () => { requireSelection(); api().mirrorSelected("z"); },
    group: () => { requireSelection(); api().groupSelected(); },
    "drop-to-floor": () => { requireSelection(); api().dropSelectedToFloor(); },
    "center-xz": () => { requireSelection(); api().centerSelected(); },
    "reset-rotation": () => { requireSelection(); api().resetSelectedRotation(); },
    "display-shaded": () => setDisplayMode("shaded"),
    "display-wireframe": () => setDisplayMode("wireframe"),
    "display-shaded-wireframe": () => setDisplayMode("shaded-wireframe"),
    "export-glb": exportGlb
  };

  function run(name) {
    const command = COMMANDS[name];
    if (!command) throw new Error(`Unknown 3D command "${name}".`);
    try { return command(); } catch (error) { notify(error.message || String(error), true); return undefined; }
  }

  function installTriggers() {
    if (!global.document?.body || global.document.getElementById("continuum3DCommandTriggers")) return;
    const holder = global.document.createElement("div");
    holder.id = "continuum3DCommandTriggers";
    holder.hidden = true;
    holder.innerHTML = Object.keys(COMMANDS).map(name => `<button type="button" data-3d-command="${name}"></button>`).join("");
    holder.addEventListener("click", event => {
      const name = event.target.closest("[data-3d-command]")?.getAttribute("data-3d-command");
      if (name) run(name);
    });
    global.document.body.appendChild(holder);
  }

  // Keyboard: 4 / 5 / 6 switch wireframe / shaded / shaded-wireframe, as in Maya.
  function displayKeys(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
    const studioOpen = global.document.querySelector("#drawingStudio[aria-hidden='false'],#sketchStudio[aria-hidden='false'],#scanStudio[aria-hidden='false'],#blueprintStudio[aria-hidden='false'],#imageForgePanel[aria-hidden='false']:not(.forgeWindowMinimized)");
    if (studioOpen) return;
    const mode = { 4: "wireframe", 5: "shaded", 6: "shaded-wireframe" }[event.key];
    if (!mode || !api()?.viewport?.()) return;
    event.preventDefault();
    run(`display-${mode}`);
  }

  if (global.document?.readyState === "loading") global.document.addEventListener("DOMContentLoaded", installTriggers, { once: true });
  else installTriggers();
  global.addEventListener?.("keydown", displayKeys);
  global.Continuum3DCommands = { run, commands: Object.keys(COMMANDS) };
})(typeof window !== "undefined" ? window : globalThis);
