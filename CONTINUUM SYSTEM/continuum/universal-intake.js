(function () {
  "use strict";

  const EXTENSIONS = {
    "png":"image","jpg":"image","jpeg":"image","gif":"image","webp":"image","bmp":"image","tif":"image","tiff":"image","svg":"vector","ai":"vector","eps":"vector","psd":"layered image","psb":"layered image",
    "stl":"3D mesh","obj":"3D mesh","3mf":"3D print project","ply":"scan or mesh","gltf":"3D scene","glb":"3D scene","fbx":"3D scene","blend":"3D project","step":"CAD exchange","stp":"CAD exchange","iges":"CAD exchange","igs":"CAD exchange","dwg":"CAD drawing","dxf":"CAD drawing","skp":"3D project",
    "kicad_pcb":"PCB layout","kicad_sch":"electronic schematic","brd":"PCB layout","sch":"electronic schematic","gbr":"Gerber fabrication","ger":"Gerber fabrication","ipc":"electronics manufacturing",
    "pdf":"document or drawing","doc":"document","docx":"document","xls":"spreadsheet","xlsx":"spreadsheet","ppt":"presentation","pptx":"presentation","txt":"text","md":"text","csv":"data table","json":"structured data","xml":"structured data","yaml":"structured data","yml":"structured data",
    "zip":"archive","7z":"archive","rar":"archive","tar":"archive","gz":"archive","mp4":"video","mov":"video","mkv":"video","avi":"video","wav":"audio","mp3":"audio","flac":"audio",
    "js":"source code","ts":"source code","jsx":"source code","tsx":"source code","py":"source code","c":"source code","cpp":"source code","h":"source code","ino":"firmware source","hex":"firmware image","bin":"binary data"
  };

  const ROUTES = {
    "image":"2D→3D Image Forge / Reverse Engineering","vector":"Drawing & Visual Design","layered image":"Drawing & Visual Design","3D mesh":"3D & Product Design / Reverse Engineering","3D print project":"Fabrication & 3D Printing","scan or mesh":"Reverse Engineering","3D scene":"3D & Product Design","3D project":"3D & Product Design","CAD exchange":"3D & Product Design","CAD drawing":"Drawing & Visual Design / 3D & Product Design","PCB layout":"Electronics & PCB","electronic schematic":"Electronics & PCB","Gerber fabrication":"Electronics & PCB / Fabrication","electronics manufacturing":"Electronics & PCB / Fabrication","source code":"Prototype Lab","firmware source":"Electronics & PCB / Prototype Lab","firmware image":"Electronics & PCB","archive":"Universal Project Center","document or drawing":"Universal Project Center","document":"Universal Project Center","spreadsheet":"Prototype Lab","presentation":"Universal Project Center","text":"Universal Project Center","data table":"Prototype Lab","structured data":"Prototype Lab","video":"Reverse Engineering / Visual Design","audio":"Visual Design","binary data":"Universal Project Center"
  };

  function extension(name) {
    const lower = String(name || "").toLowerCase();
    const special = ["kicad_pcb", "kicad_sch"].find(ext => lower.endsWith(`.${ext}`));
    return special || (lower.includes(".") ? lower.split(".").pop() : "");
  }

  function signature(bytes) {
    const hex = Array.from(bytes.slice(0, 12), value => value.toString(16).padStart(2, "0")).join("");
    const text = new TextDecoder("utf-8", { fatal:false }).decode(bytes.slice(0, 128)).trim();
    if (hex.startsWith("89504e470d0a1a0a")) return "image";
    if (hex.startsWith("ffd8ff")) return "image";
    if (hex.startsWith("38425053")) return "layered image";
    if (hex.startsWith("474946383761") || hex.startsWith("474946383961")) return "image";
    if (hex.startsWith("25504446")) return "document or drawing";
    if (hex.startsWith("504b0304")) return "archive";
    if (hex.startsWith("676c5446")) return "3D scene";
    if (text.startsWith("solid") && /facet\s+normal/i.test(text)) return "3D mesh";
    if (/^\s*<svg[\s>]/i.test(text) || /<svg[\s>]/i.test(text)) return "vector";
    if (/^(ISO-10303-21|HEADER;)/i.test(text)) return "CAD exchange";
    if (/^\s*\{/.test(text) || /^\s*\[/.test(text)) return "structured data";
    return "";
  }

  function formatBytes(size) {
    if (size < 1024) return `${size} B`;
    if (size < 1048576) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / 1048576).toFixed(1)} MB`;
  }

  function inferViewRole(file, kind) {
    if (kind !== "image") return "reference";
    const name = String(file?.name || "").toLowerCase();
    if (/(^|[._ -])(front|face|frontal)([._ -]|$)/.test(name)) return "front";
    if (/(^|[._ -])(side|profile|left|right)([._ -]|$)/.test(name)) return "side";
    if (/(^|[._ -])(top|overhead|above)([._ -]|$)/.test(name)) return "top";
    if (/(^|[._ -])(back|rear)([._ -]|$)/.test(name)) return "rear_reference";
    return "image_reference";
  }

  async function inspect(file) {
    const bytes = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    const ext = extension(file.name);
    const byExtension = EXTENSIONS[ext] || "";
    const bySignature = signature(bytes);
    const kind = bySignature || byExtension || "unrecognized format";
    return {
      name:file.name,
      size:file.size,
      size_bytes:file.size,
      extension:ext || "none",
      mime:file.type || "application/octet-stream",
      kind,
      route:ROUTES[kind] || "Universal Project Center",
      confidence:bySignature ? "content signature verified" : byExtension ? "identified by extension" : "adapter required",
      mismatch:Boolean(bySignature && byExtension && bySignature !== byExtension && !(bySignature === "archive" && ["document","spreadsheet","presentation","3D print project"].includes(byExtension))),
      view_role:inferViewRole(file, kind),
      fingerprint:[file.name,file.size,file.lastModified || 0,file.type || ""].join("|")
    };
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
  }

  function renderResults(results, attached = false) {
    const report = document.getElementById("universalIntakeReport");
    if (!report) return;
    report.innerHTML = `<h2>${attached ? "PROJECT SOURCES" : "FILE INTELLIGENCE"} · ${results.length} FILE${results.length === 1 ? "" : "S"}</h2>` + results.map(result => `
      <div class="intakeFile"><strong>${escapeHtml(result.name)}</strong><span><b>${escapeHtml(result.kind.toUpperCase())}</b> · ${formatBytes(result.size)} · ${escapeHtml(result.confidence)}</span><span>Route: ${escapeHtml(result.route)}${result.view_role && result.view_role !== "reference" ? ` · Role: ${escapeHtml(result.view_role.toUpperCase())}` : ""}${result.mismatch ? " · Warning: extension and file signature disagree" : ""}</span><span>${attached ? "ATTACHED TO ACTIVE PROJECT · RAW FILE REMAINS LOCAL" : "INSPECTED LOCALLY · ATTACHING TO ACTIVE PROJECT…"}</span></div>`).join("");
  }

  async function inspectFiles(files) {
    const list = Array.from(files || []).slice(0, 50);
    const report = document.getElementById("universalIntakeReport");
    if (!report || !list.length) return;
    report.innerHTML = '<h2>FILE INTELLIGENCE</h2><div class="intakeEmpty">Inspecting locally…</div>';
    try {
      const results = await Promise.all(list.map(inspect));
      renderResults(results, false);
      window.dispatchEvent(new CustomEvent("continuum:sources-inspected", { detail:{ files:list, results } }));
    } catch (error) {
      report.innerHTML = `<h2>FILE INTELLIGENCE</h2><div class="intakeEmpty">Source inspection failed: ${escapeHtml(error.message || String(error))}</div>`;
    }
  }

  function bindDropTarget(target, input) {
    if (!target) return;
    target.addEventListener("click", () => input.click());
    target.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); input.click(); }
    });
    ["dragenter", "dragover"].forEach(type => target.addEventListener(type, event => {
      event.preventDefault();
      event.stopPropagation();
      target.classList.add("drag");
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    }));
    ["dragleave", "dragend"].forEach(type => target.addEventListener(type, event => {
      event.preventDefault();
      target.classList.remove("drag");
    }));
    target.addEventListener("drop", event => {
      event.preventDefault();
      event.stopPropagation();
      target.classList.remove("drag");
      inspectFiles(event.dataTransfer?.files || []);
    });
  }

  function start() {
    const choose = document.getElementById("universalFileChoose");
    const drop = document.getElementById("universalIntakeDrop");
    const input = document.getElementById("universalFileInput");
    if (!input) return;
    if (choose) choose.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); input.click(); });
    bindDropTarget(drop, input);
    input.addEventListener("change", () => { inspectFiles(input.files); input.value = ""; });
    window.addEventListener("continuum:sources-attached", event => {
      const results = Array.isArray(event.detail?.results) ? event.detail.results : [];
      if (results.length) renderResults(results, true);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
