"use strict";
/*
 * Shader Graph editor: build an object's material from nodes (render-nodes.js).
 *
 * - Palette of node types; drag nodes by their title; drag from an output dot
 *   to an input dot to connect; click a wire or node and press Delete to remove.
 * - Edits apply to the target objects as you work (one undo step per pause), so
 *   Interactive render follows along. The 3D view still shows the base colour.
 * - Image textures upload into the project (stored by hash). UDIM sets are read
 *   from file names such as wall.1001.png, wall.1002.png.
 * - A small path-traced preview sphere shows the material.
 */
(function (global) {
  const doc = global.document;
  const N = global.ContinuumRenderNodes;
  const K = global.ContinuumRenderKernel;
  const api = () => global.ContinuumCreatorAPI;
  const notify = (m, e) => api()?.notify?.(m, e);
  const $ = (s, r = doc) => r.querySelector(s);
  const $$ = (s, r = doc) => Array.from(r.querySelectorAll(s));
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clone = v => JSON.parse(JSON.stringify(v));

  // Which params are edited how (anything not listed is a number).
  const PARAM_UI = {
    color: "color", color1: "color", color2: "color", a: "colorOrNumber", b: "colorOrNumber", baseColor: "color",
    kind: ["bands", "rings"], axis: ["x", "y", "z"], blend: ["mix", "multiply", "add", "subtract", "screen", "overlay", "darken", "lighten", "difference"],
    op: ["add", "subtract", "multiply", "divide", "power", "minimum", "maximum", "sine", "absolute", "greater", "less", "modulo"],
    projection: ["uv", "box"], interpolation: ["linear", "closest", "constant"], extension: ["repeat", "clip"], colorSpace: ["srgb", "linear"],
    scale: "vec3", rotation: "vec3", offset: "vec3", stops: "stops", image: "image", udim: "udim", name: "skip", clamp: "bool",
    "image.blend": "number" // box-projection edge blend (0–1), not a colour blend mode
  };
  const PARAM_LABEL = { blend: "Edge blend (0–1)", size: "Size (mm, or UV units)", boxSize: "Box projection size (mm)", detail: "Detail (octaves)", colorSpace: "Colour space", fac: "Factor", from: "From (mm)", to: "To (mm)", distance: "Bump distance (mm)" };
  const OUTPUT_PARAMS = { baseColor: "color", roughness: 0.45, metalness: 0, emission: 0, alpha: 1 };

  let root = null;
  let graph = null;           // working graph
  let targets = [];           // object ids being edited
  let selectedNode = null;
  let selectedLink = -1;
  let drag = null;
  let saveTimer = 0;
  let previewTimer = 0;
  let previewToken = 0;

  const STYLE = `
.mgStudio{position:fixed;top:72px;left:0;right:0;bottom:0;z-index:112;display:none;grid-template-rows:46px minmax(0,1fr);background:rgb(var(--bg0-rgb));color:var(--text);font:500 13px/1.35 var(--font)}
.mgStudio.open{display:grid}
.mgHeader{display:flex;align-items:center;gap:8px;padding:0 12px;border-bottom:1px solid rgb(var(--line-rgb));background:rgb(var(--bg1-rgb))}
.mgHeader strong{font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin-right:4px}
.mgTarget{flex:1;min-width:0;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mgStudio select,.mgStudio input{height:28px;border:1px solid rgb(var(--line2-rgb));border-radius:6px;background:rgb(var(--bg1-rgb));color:var(--text);font:500 12.5px var(--font);padding:0 6px}
.mgBtn{height:30px;padding:0 12px;border:1px solid rgb(var(--line2-rgb));border-radius:7px;background:transparent;color:var(--text);font:600 12.5px var(--font);cursor:pointer;white-space:nowrap}
.mgBtn:hover{background:rgba(255,255,255,.05)}.mgBtn.primary{border-color:transparent;background:var(--signal,rgb(var(--accent-rgb)));color:var(--on-accent)}
.mgIcon{width:28px;height:28px;border:1px solid rgb(var(--line2-rgb));border-radius:6px;background:transparent;color:var(--soft);cursor:pointer}
.mgBody{display:grid;grid-template-columns:190px minmax(0,1fr) 300px;min-height:0}
.mgPalette{overflow:auto;border-right:1px solid rgb(var(--line-rgb));background:rgb(var(--bg1-rgb));padding:8px}
.mgPalette h5{margin:10px 4px 4px;color:var(--muted);font:700 11.5px var(--font);letter-spacing:.1em;text-transform:uppercase}
.mgPalette button{display:block;width:100%;margin:2px 0;padding:6px 8px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--text);font:500 12.5px var(--font);text-align:left;cursor:pointer}
.mgPalette button:hover{border-color:rgb(var(--line2-rgb));background:rgb(var(--bg1-rgb))}
.mgCanvas{position:relative;overflow:auto;background:rgb(var(--bg0-rgb)) radial-gradient(circle,rgb(var(--bg2-rgb)) 1px,transparent 1px) 0 0/22px 22px}
.mgArea{position:relative;width:1800px;height:1100px}
.mgWires{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.mgWires path{fill:none;stroke:var(--muted);stroke-width:2.2;pointer-events:stroke;cursor:pointer}
.mgWires path.selected{stroke:var(--signal,rgb(var(--accent-rgb)));stroke-width:3}
.mgWires path.drafting{stroke:var(--signal,rgb(var(--accent-rgb)));stroke-dasharray:5 4}
.mgNode{position:absolute;min-width:150px;border:1px solid rgb(var(--line2-rgb));border-radius:9px;background:rgb(var(--bg1-rgb));box-shadow:0 8px 24px rgba(0,0,0,.45);user-select:none}
.mgNode.selected{border-color:var(--signal,rgb(var(--accent-rgb)))}
.mgNode.output{border-color:rgb(var(--line2-rgb))}
.mgNode header{padding:6px 10px;border-bottom:1px solid rgb(var(--line-rgb));border-radius:9px 9px 0 0;background:rgb(var(--bg2-rgb));font:650 12px var(--font);cursor:grab}
.mgNode[data-cat=Texture] header{background:rgb(var(--bg3-rgb))}.mgNode[data-cat=Colour] header{background:rgb(var(--bg3-rgb))}.mgNode[data-cat=Convert] header{background:rgb(var(--bg3-rgb))}.mgNode[data-cat=Vector] header{background:rgb(var(--bg3-rgb))}.mgNode[data-cat=Output] header{background:rgb(var(--bg3-rgb))}
.mgSock{position:relative;display:flex;align-items:center;gap:6px;padding:3px 10px;font-size:11.5px;color:var(--soft)}
.mgSock.out{justify-content:flex-end}
.mgDot{position:absolute;top:50%;width:11px;height:11px;margin-top:-5.5px;border:2px solid rgb(var(--line-rgb));border-radius:50%;background:#8fa6a0;cursor:crosshair}
.mgSock.in .mgDot{left:-7px}.mgSock.out .mgDot{right:-7px}
.mgDot[data-kind=color]{background:rgb(var(--warn-rgb))}.mgDot[data-kind=value]{background:#a7b3b0}.mgDot[data-kind=vector]{background:#7a8cf0}
.mgSide{overflow:auto;border-left:1px solid rgb(var(--line-rgb));background:rgb(var(--bg1-rgb));padding:12px 14px 20px;display:grid;align-content:start;gap:12px}
.mgSide h4{margin:0;color:var(--soft);font:700 11.5px var(--font);letter-spacing:.09em;text-transform:uppercase}
.mgFields{display:grid;gap:8px}
.mgFields label{display:grid;gap:4px;color:var(--muted);font-size:11.5px}
.mgFields .row{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
.mgStop{display:grid;grid-template-columns:1fr 44px 28px;gap:4px;align-items:center}
.mgPreview{display:grid;justify-items:center;gap:6px}
.mgPreview canvas{width:180px;height:180px;border-radius:10px;background:rgb(var(--bg1-rgb))}
.mgProblems{color:#f0a37b;font-size:12px}
.mgHint{color:var(--muted);font-size:11.5px;line-height:1.45}
#mgCommands{display:none}`;

  function build() {
    if (root) return root;
    const style = doc.createElement("style");
    style.textContent = STYLE;
    doc.head.appendChild(style);
    root = doc.createElement("section");
    root.id = "materialGraph";
    root.className = "mgStudio";
    root.setAttribute("aria-label", "Shader graph");
    const cats = {};
    for (const [type, def] of Object.entries(N.NODES)) if (type !== "output") (cats[def.category] = cats[def.category] || []).push([type, def.label]);
    root.innerHTML = `
<div class="mgHeader">
  <strong>Shader Graph</strong>
  <span class="mgTarget" id="mgTarget"></span>
  <select id="mgPreset" aria-label="Start from a preset"><option value="">Start from…</option><option value="checker">Checker</option><option value="marble">Marble</option><option value="wood">Wood</option><option value="rustyMetal">Rusty metal</option><option value="bumpyPaint">Bumpy paint</option><option value="image">Image texture</option><option value="empty">Empty (output only)</option></select>
  <button class="mgBtn" id="mgUseSelection" type="button">Edit selected objects</button>
  <button class="mgBtn" id="mgRemove" type="button">Remove graph</button>
  <button class="mgIcon" id="mgClose" type="button" aria-label="Close shader graph">✕</button>
</div>
<div class="mgBody">
  <nav class="mgPalette" aria-label="Add node">${Object.entries(cats).map(([cat, list]) => `<h5>${cat}</h5>${list.map(([t, l]) => `<button type="button" data-add-node="${t}">${esc(l)}</button>`).join("")}`).join("")}
    <p class="mgHint">Drag a node by its title. Drag from a dot on the right of a node to a dot on the left of another to connect them. Select a node or wire and press Delete to remove it.</p></nav>
  <div class="mgCanvas" id="mgCanvas"><div class="mgArea" id="mgArea"><svg class="mgWires" id="mgWires"></svg></div></div>
  <aside class="mgSide">
    <div class="mgPreview"><canvas id="mgPreview" width="128" height="128"></canvas><span class="mgHint" id="mgPreviewNote">Preview</span></div>
    <div class="mgProblems" id="mgProblems" role="status"></div>
    <div><h4 id="mgNodeTitle">Material Output</h4></div>
    <div class="mgFields" id="mgFields"></div>
  </aside>
</div>
<input type="file" id="mgImageFile" accept="image/*" hidden>
<input type="file" id="mgUdimFiles" accept="image/*" multiple hidden>
<div id="mgCommands">${["open", "placement", "image", "procedural", "udim"].map(c => `<button type="button" data-graph-command="${c}"></button>`).join("")}</div>`;
    doc.body.appendChild(root);
    wire();
    return root;
  }

  // ---------- graph helpers ----------
  const emptyGraph = () => ({ nodes: { out: { type: "output", x: 760, y: 160, params: {} } }, links: [] });
  const outId = () => Object.keys(graph.nodes).find(id => graph.nodes[id].type === "output");
  function newId(type) { let i = 1; while (graph.nodes[`${type}${i}`]) i++; return `${type}${i}`; }
  function addNode(type, x, y, params) {
    const def = N.NODES[type];
    if (!def) return null;
    const id = newId(type);
    const canvas = $("#mgCanvas", root);
    graph.nodes[id] = { type, x: x ?? canvas.scrollLeft + 120 + Math.random() * 80, y: y ?? canvas.scrollTop + 80 + Math.random() * 80, params: Object.assign(clone(def.params || {}), params || {}) };
    selectedNode = id; selectedLink = -1;
    changed();
    return id;
  }
  function connect(fromNode, out, toNode, input) {
    if (fromNode === toNode) return;
    graph.links = graph.links.filter(l => !(l.to[0] === toNode && l.to[1] === input));
    graph.links.push({ from: [fromNode, out], to: [toNode, input] });
    const problems = N.validateGraph(graph);
    if (problems.some(p => /loop/.test(p))) { graph.links.pop(); notify("That connection would make a loop.", true); return; }
    changed();
  }

  // Box projection needs a 3D position; UV projection needs UVs. When an image node's
  // projection changes, switch the Texture Coordinates output feeding it (directly or
  // through Texture Placement) to match.
  const matchCoordinates = imageId => N.matchCoordinates(graph, imageId);
  // Objects without a UV map (built-in shapes, unmapped meshes).
  const lacksUvs = () => targetObjects().some(o => !(o.primitive === "mesh" && Array.isArray(o.mesh?.uvs) && o.mesh.uvs.length));

  // ---------- drawing ----------
  function render() {
    const area = $("#mgArea", root);
    $$(".mgNode", area).forEach(n => n.remove());
    for (const [id, node] of Object.entries(graph.nodes)) {
      const def = N.NODES[node.type];
      if (!def) continue;
      const el = doc.createElement("div");
      el.className = `mgNode${id === selectedNode ? " selected" : ""}${node.type === "output" ? " output" : ""}`;
      el.dataset.node = id;
      el.dataset.cat = def.category;
      el.style.left = `${node.x || 0}px`; el.style.top = `${node.y || 0}px`;
      const outs = def.outputs.map(o => `<div class="mgSock out">${o}<span class="mgDot" data-out="${o}" data-kind="${kindOfOutput(o)}" aria-label="${esc(def.label)} ${o} output"></span></div>`).join("");
      const ins = Object.entries(def.inputs).map(([name, kind]) => `<div class="mgSock in"><span class="mgDot" data-in="${name}" data-kind="${kind}" aria-label="${esc(def.label)} ${name} input"></span>${name}</div>`).join("");
      const caption = node.type === "image" && node.params?.name ? `<div class="mgSock" style="color:#8fa6a0">${esc(node.params.name)}</div>` : "";
      el.innerHTML = `<header>${esc(def.label)}</header>${outs}${caption}${ins}`;
      area.appendChild(el);
    }
    drawWires();
    renderInspector();
  }
  const kindOfOutput = o => (["color"].includes(o) ? "color" : ["vector", "object", "world", "uv", "normal"].includes(o) ? "vector" : "value");
  function dotCenter(nodeId, attr, name) {
    const area = $("#mgArea", root);
    const dot = $(`.mgNode[data-node="${CSS.escape(nodeId)}"] .mgDot[${attr}="${name}"]`, area);
    if (!dot) return null;
    const a = area.getBoundingClientRect(), r = dot.getBoundingClientRect();
    return [r.left + r.width / 2 - a.left, r.top + r.height / 2 - a.top];
  }
  const curve = (a, b) => { const dx = Math.max(40, Math.abs(b[0] - a[0]) / 2); return `M${a[0]},${a[1]} C${a[0] + dx},${a[1]} ${b[0] - dx},${b[1]} ${b[0]},${b[1]}`; };
  function drawWires(draft) {
    const svg = $("#mgWires", root);
    svg.innerHTML = graph.links.map((l, i) => {
      const a = dotCenter(l.from[0], "data-out", l.from[1]), b = dotCenter(l.to[0], "data-in", l.to[1]);
      return a && b ? `<path d="${curve(a, b)}" data-link="${i}" class="${i === selectedLink ? "selected" : ""}"></path>` : "";
    }).join("") + (draft ? `<path class="drafting" d="${curve(draft.a, draft.b)}"></path>` : "");
  }

  // ---------- inspector ----------
  function renderInspector() {
    const node = graph.nodes[selectedNode] || graph.nodes[outId()];
    const id = graph.nodes[selectedNode] ? selectedNode : outId();
    const def = N.NODES[node.type];
    $("#mgNodeTitle", root).textContent = def.label;
    const fields = [];
    const params = node.type === "output" ? Object.assign({}, node.params) : node.params || {};
    const keys = node.type === "output" ? Object.keys(OUTPUT_PARAMS) : Object.keys(def.params || {});
    for (const key of keys) {
      if (node.type === "output" && graph.links.some(l => l.to[0] === id && l.to[1] === key)) { fields.push(`<p class="mgHint">${key}: set by a connected node.</p>`); continue; }
      const ui = PARAM_UI[`${node.type}.${key}`] || PARAM_UI[key] || "number";
      const label = PARAM_LABEL[key] || key.replace(/([A-Z])/g, " $1").replace(/^./, c => c.toUpperCase());
      const value = params[key] ?? (node.type === "output" ? null : def.params?.[key]);
      if (ui === "skip") continue;
      if (Array.isArray(ui)) fields.push(`<label>${label}<select data-param="${key}">${ui.map(o => `<option ${o === value ? "selected" : ""}>${o}</option>`).join("")}</select></label>`);
      else if (ui === "color" || (ui === "colorOrNumber" && typeof value === "string")) fields.push(`<label>${label}<input type="color" data-param="${key}" value="${esc(typeof value === "string" ? value : "#c8c8c8")}"></label>`);
      else if (ui === "vec3") fields.push(`<label>${label}<span class="row">${[0, 1, 2].map(k => `<input type="number" step="any" data-param="${key}" data-index="${k}" value="${(value || [0, 0, 0])[k]}" aria-label="${label} ${"XYZ"[k]}">`).join("")}</span></label>`);
      else if (ui === "bool") fields.push(`<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-param="${key}" ${value !== false ? "checked" : ""}>${label}</label>`);
      else if (ui === "stops") fields.push(`<div><span class="mgHint">Colour stops</span>${(value || []).map((s, i) => `<div class="mgStop"><input type="color" data-stop="${i}" data-field="color" value="${esc(s.color)}" aria-label="Stop ${i + 1} colour"><input type="number" min="0" max="1" step="0.05" data-stop="${i}" data-field="pos" value="${s.pos}" aria-label="Stop ${i + 1} position"><button class="mgIcon" type="button" data-stop-remove="${i}" aria-label="Remove stop">✕</button></div>`).join("")}<button class="mgBtn" type="button" data-stop-add>Add stop</button></div>`);
      else if (ui === "image") fields.push(`<div><button class="mgBtn" type="button" id="mgChooseImage">${params.image ? "Replace image…" : "Choose image…"}</button> <span class="mgHint">${esc(params.name || (params.image ? params.image.slice(0, 10) : "No image yet"))}</span></div>`);
      else if (ui === "udim") fields.push(`<div><button class="mgBtn" type="button" id="mgChooseUdim">${value ? "Replace UDIM tiles…" : "Use UDIM tiles…"}</button> <span class="mgHint">${value ? `${Object.keys(value).length} tiles: ${Object.keys(value).sort().join(", ")}` : "Pick files named like name.1001.png, name.1002.png"}</span>${value ? ` <button class="mgBtn" type="button" id="mgClearUdim">Single image</button>` : ""}</div>`);
      else if (node.type === "output" && value == null) fields.push(`<label>${label}<input type="number" step="any" data-param="${key}" placeholder="object's own" aria-label="${label}"></label>`);
      else fields.push(`<label>${label}<input type="number" step="any" data-param="${key}" value="${value ?? ""}"></label>`);
    }
    if (node.type === "output") fields.unshift(`<p class="mgHint">Anything left empty or unconnected uses the object's own material settings.</p>`);
    if (node.type === "texcoord") fields.push(`<p class="mgHint">Object: position on the object in mm. World: position in the scene. UV: the mesh's UV map (use Mesh › UV projection to make one).</p>`);
    $("#mgFields", root).innerHTML = fields.join("");
    $("#mgFields", root).dataset.node = id;
    const problems = N.validateGraph(graph);
    $("#mgProblems", root).textContent = problems.join(" ");
  }

  function onField(e) {
    const el = e.target;
    const id = $("#mgFields", root).dataset.node, node = graph.nodes[id];
    if (!node) return;
    node.params = node.params || {};
    if (el.dataset.stop != null) {
      const stop = node.params.stops[Number(el.dataset.stop)];
      stop[el.dataset.field] = el.dataset.field === "pos" ? Number(el.value) : el.value;
    } else if (el.dataset.param) {
      const key = el.dataset.param;
      if (el.dataset.index != null) { const v = (node.params[key] || [0, 0, 0]).slice(); v[Number(el.dataset.index)] = Number(el.value) || 0; node.params[key] = v; }
      else if (el.type === "checkbox") node.params[key] = el.checked;
      else if (el.type === "color" || el.tagName === "SELECT") node.params[key] = el.value;
      else if (el.value === "") delete node.params[key];
      else node.params[key] = Number(el.value);
      if (key === "projection" && node.type === "image") { matchCoordinates(id); changed(); return; }
    }
    changed(false);
  }

  // ---------- uploads ----------
  async function upload(file) {
    const boot = global.CONTINUUM_BOOT || {};
    const ext = (file.name.match(/\.([a-z0-9]+)$/i) || [])[1] || "none";
    const query = new URLSearchParams({ name: file.name, kind: "image texture", route: "Shader Graph", extension: ext.toLowerCase(), mime: file.type || "image/png", view_role: "texture" });
    const response = await fetch(`/api/sentra/continuum/projects/${encodeURIComponent(api().projectId())}/sources/upload?${query}`, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream", "X-Sentra-Continuum-CSRF": String(boot.csrfToken || "") }, body: file });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.source?.artifact_hash) throw new Error(payload.error?.message || payload.message || `Upload failed (${response.status}).`);
    return payload.source.artifact_hash;
  }
  async function chooseImage(file) {
    const id = $("#mgFields", root).dataset.node, node = graph.nodes[id];
    if (!file || node?.type !== "image") return;
    try {
      const hash = await upload(file);
      Object.assign(node.params, { image: hash, name: file.name, udim: null });
      changed();
      notify(`Texture added: ${file.name}`);
    } catch (error) { notify(`Could not add the image: ${error.message}`, true); }
  }
  async function chooseUdim(files) {
    const id = $("#mgFields", root).dataset.node, node = graph.nodes[id];
    if (!files.length || node?.type !== "image") return;
    const tiles = {};
    const skipped = [];
    for (const file of files) {
      const m = file.name.match(/(?:^|[._-])(1\d{3})(?=\.[a-z0-9]+$)/i);
      if (!m || Number(m[1]) < 1001) { skipped.push(file.name); continue; }
      try { tiles[m[1]] = await upload(file); } catch (error) { notify(`Could not add ${file.name}: ${error.message}`, true); }
    }
    if (!Object.keys(tiles).length) { notify("No UDIM tiles found. Name files like wall.1001.png, wall.1002.png.", true); return; }
    Object.assign(node.params, { udim: tiles, image: "", name: `${Object.keys(tiles).length} UDIM tiles`, projection: "uv" });
    changed();
    notify(`UDIM set: tiles ${Object.keys(tiles).sort().join(", ")}${skipped.length ? ` (skipped ${skipped.length} without a tile number)` : ""}.`);
  }

  // ---------- applying to objects ----------
  function targetObjects() { const ids = new Set(targets); return (api()?.scene?.() || []).filter(o => ids.has(o.id) && o.primitive !== "rig"); }
  function updateTargetLabel() {
    const list = targetObjects();
    $("#mgTarget", root).textContent = list.length ? `Editing the material of ${list[0].name}${list.length > 1 ? ` and ${list.length - 1} more` : ""}` : "Select objects in the 3D view, then press “Edit selected objects”.";
  }
  function useSelection() {
    const ids = (api()?.selectedIds?.() || []).map(String);
    const list = (api()?.scene?.() || []).filter(o => ids.includes(o.id) && o.primitive !== "rig");
    targets = list.map(o => o.id);
    const existing = list.find(o => o.material?.graph)?.material.graph;
    graph = existing ? clone(existing) : emptyGraph();
    selectedNode = outId(); selectedLink = -1;
    updateTargetLabel();
    render();
    schedulePreview();
  }
  function save() {
    global.clearTimeout(saveTimer);
    if (!targets.length || N.validateGraph(graph).length) return;
    const g = clone(graph);
    api().mutateScene(list => { for (const o of list) if (targets.includes(o.id)) o.material = Object.assign({ model: "continuum-standard", metalness: 0, roughness: 0.45, emission: 0 }, o.material || {}, { graph: clone(g) }); }, { message: `Shader graph updated on ${targets.length} object${targets.length === 1 ? "" : "s"}.` });
  }
  function changed(redraw = true) {
    if (redraw) render(); else { drawWires(); $("#mgProblems", root).textContent = N.validateGraph(graph).join(" "); }
    global.clearTimeout(saveTimer);
    saveTimer = global.setTimeout(save, 450);
    schedulePreview();
  }

  // ---------- preview ----------
  let previewMesh = null;
  function previewSphere() {
    if (previewMesh) return previewMesh;
    const p = [], n = [], uv = [], idx = [], R = 40, rings = 32, seg = 48;
    for (let i = 0; i <= rings; i++) for (let j = 0; j <= seg; j++) {
      const th = (i / rings) * Math.PI, ph = (j / seg) * 2 * Math.PI, v = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      n.push(...v); p.push(v[0] * R, v[1] * R, v[2] * R); uv.push(j / seg, 1 - i / rings);
    }
    for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    previewMesh = { positions: p, normals: n, uvs: uv, localPositions: p.slice(), indices: idx };
    return previewMesh;
  }
  function schedulePreview() { global.clearTimeout(previewTimer); previewTimer = global.setTimeout(renderPreview, 250); }
  async function renderPreview() {
    if (!root?.classList.contains("open") || !K) return;
    const token = ++previewToken;
    const base = targetObjects()[0];
    const material = Object.assign({}, base?.material || { metalness: 0, roughness: 0.45, emission: 0 }, { color: base?.color || [0.8, 0.8, 0.8, 1], graph: N.validateGraph(graph).length ? null : graph });
    let scene = { objects: [Object.assign({ id: "preview", name: "Preview" }, previewSphere(), { material })], camera: { eye: [0, 25, 150], target: [0, 0, 0], fov: 0.62 }, environment: { mode: "studio", intensity: 0.9 } };
    try { if (global.ContinuumRender?.withTextures) scene = await global.ContinuumRender.withTextures(scene); } catch (_) { /* preview without images */ }
    const compiled = K.compileScene(scene);
    const settings = Object.assign(K.defaultSettings(), { width: 128, height: 128, maxBounces: 4, lighting: "studio", colorManagement: { view: "aces", exposure: 0 } });
    const frame = K.createFrame(128, 128, {});
    const canvas = $("#mgPreview", root), ctx = canvas.getContext("2d");
    const note = $("#mgPreviewNote", root);
    const passes = 8;
    for (let pass = 0; pass < passes; pass++) {
      for (let y = 0; y < 128; y += 16) {
        if (token !== previewToken) return;
        K.renderRows(compiled, settings, frame, y, y + 16, pass, 1);
        await new Promise(r => global.setTimeout(r, 0));
      }
      ctx.putImageData(new ImageData(K.toDisplay(frame, settings.colorManagement, false), 128, 128), 0, 0);
      note.textContent = `Preview · ${pass + 1} / ${passes} samples`;
    }
  }

  // ---------- events ----------
  function wire() {
    $("#mgClose", root).addEventListener("click", close);
    $("#mgUseSelection", root).addEventListener("click", useSelection);
    $("#mgRemove", root).addEventListener("click", () => {
      if (!targets.length) return;
      api().mutateScene(list => { for (const o of list) if (targets.includes(o.id) && o.material) delete o.material.graph; }, { message: "Shader graph removed." });
      graph = emptyGraph(); selectedNode = outId(); render(); schedulePreview();
    });
    $("#mgPreset", root).addEventListener("change", e => {
      const name = e.target.value;
      e.target.value = "";
      if (!name) return;
      graph = name === "empty" ? emptyGraph() : N.PRESETS[name]();
      selectedNode = name === "image" ? "img" : outId();
      if (name === "image" && lacksUvs()) { graph.nodes.img.params.projection = "box"; matchCoordinates("img"); notify("This object has no UV map, so the image is projected from three sides (box). Use Mesh › UV projection to map it instead."); }
      changed();
    });
    $$("[data-add-node]", root).forEach(b => b.addEventListener("click", () => addNode(b.dataset.addNode)));
    $$("[data-graph-command]", root).forEach(b => b.addEventListener("click", () => command(b.dataset.graphCommand)));
    $("#mgFields", root).addEventListener("change", onField);
    $("#mgFields", root).addEventListener("input", e => { if (e.target.type === "number" || e.target.type === "color") onField(e); });
    $("#mgFields", root).addEventListener("click", e => {
      const id = $("#mgFields", root).dataset.node, node = graph.nodes[id];
      if (e.target.closest("#mgChooseImage")) $("#mgImageFile", root).click();
      else if (e.target.closest("#mgChooseUdim")) $("#mgUdimFiles", root).click();
      else if (e.target.closest("#mgClearUdim")) { node.params.udim = null; node.params.name = ""; changed(); }
      else if (e.target.closest("[data-stop-add]")) { node.params.stops = (node.params.stops || []).concat([{ pos: 1, color: "#ffffff" }]); changed(); }
      else if (e.target.closest("[data-stop-remove]")) { node.params.stops.splice(Number(e.target.closest("[data-stop-remove]").dataset.stopRemove), 1); changed(); }
    });
    $("#mgImageFile", root).addEventListener("change", e => { chooseImage(e.target.files[0]); e.target.value = ""; });
    $("#mgUdimFiles", root).addEventListener("change", e => { chooseUdim(Array.from(e.target.files)); e.target.value = ""; });

    const area = $("#mgArea", root);
    area.addEventListener("pointerdown", e => {
      const out = e.target.closest(".mgDot[data-out]");
      const nodeEl = e.target.closest(".mgNode");
      const link = e.target.closest("path[data-link]");
      if (out) {
        const from = [out.closest(".mgNode").dataset.node, out.dataset.out];
        drag = { kind: "wire", from, a: dotCenter(from[0], "data-out", from[1]) };
        e.preventDefault();
      } else if (nodeEl && e.target.closest("header")) {
        const id = nodeEl.dataset.node;
        selectedNode = id; selectedLink = -1;
        drag = { kind: "node", id, x: e.clientX, y: e.clientY, ox: graph.nodes[id].x, oy: graph.nodes[id].y, moved: false };
        $$(".mgNode", area).forEach(n => n.classList.toggle("selected", n.dataset.node === id));
        renderInspector();
        e.preventDefault();
      } else if (nodeEl) {
        selectedNode = nodeEl.dataset.node; selectedLink = -1; render();
      } else if (link) {
        selectedLink = Number(link.dataset.link); selectedNode = null; drawWires();
      } else { selectedLink = -1; }
      area.setPointerCapture?.(e.pointerId);
    });
    area.addEventListener("pointermove", e => {
      if (!drag) return;
      if (drag.kind === "node") {
        const node = graph.nodes[drag.id];
        node.x = Math.max(0, drag.ox + e.clientX - drag.x); node.y = Math.max(0, drag.oy + e.clientY - drag.y);
        drag.moved = true;
        const el = $(`.mgNode[data-node="${CSS.escape(drag.id)}"]`, area);
        el.style.left = `${node.x}px`; el.style.top = `${node.y}px`;
        drawWires();
      } else {
        const a = area.getBoundingClientRect();
        drawWires({ a: drag.a, b: [e.clientX - a.left, e.clientY - a.top] });
      }
    });
    area.addEventListener("pointerup", e => {
      if (!drag) return;
      const d = drag; drag = null;
      if (d.kind === "wire") {
        const target = doc.elementFromPoint(e.clientX, e.clientY)?.closest(".mgDot[data-in]");
        if (target) connect(d.from[0], d.from[1], target.closest(".mgNode").dataset.node, target.dataset.in); else drawWires();
      } else if (d.moved) { global.clearTimeout(saveTimer); saveTimer = global.setTimeout(save, 450); }
    });
    doc.addEventListener("keydown", e => {
      if (!root.classList.contains("open") || e.target.closest("input,select,textarea")) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedLink >= 0) { graph.links.splice(selectedLink, 1); selectedLink = -1; changed(); e.preventDefault(); e.stopPropagation(); }
        else if (selectedNode && graph.nodes[selectedNode] && graph.nodes[selectedNode].type !== "output") {
          delete graph.nodes[selectedNode];
          graph.links = graph.links.filter(l => l.from[0] !== selectedNode && l.to[0] !== selectedNode);
          selectedNode = outId(); changed(); e.preventDefault(); e.stopPropagation();
        }
      }
    }, true);
  }

  // ---------- open / close / commands ----------
  function placeBelowHeader() { const bar = doc.querySelector(".topbar"); root.style.top = `${bar ? Math.round(bar.getBoundingClientRect().bottom) : 48}px`; }
  function open() {
    build();
    root.classList.add("open");
    placeBelowHeader();
    useSelection();
  }
  function close() { global.clearTimeout(saveTimer); save(); root?.classList.remove("open"); previewToken++; }
  function selectFirst(type, create) {
    let id = Object.keys(graph.nodes).find(k => graph.nodes[k].type === type);
    if (!id && create) id = create();
    if (id) { selectedNode = id; render(); }
    return id;
  }
  function command(name) {
    open();
    if (name === "placement") {
      // Texture placement: add (or select) a placement node feeding the first texture.
      selectFirst("mapping", () => {
        const tex = Object.keys(graph.nodes).find(k => ["image", "checker", "noise", "voronoi", "wave", "gradient"].includes(graph.nodes[k].type));
        const id = addNode("mapping", tex ? graph.nodes[tex].x - 220 : 200, tex ? graph.nodes[tex].y : 200);
        if (tex) connect(id, "vector", tex, "vector");
        return id;
      });
    } else if (name === "image" || name === "udim") {
      const id = selectFirst("image", () => {
        if (!Object.keys(graph.nodes).length || Object.keys(graph.nodes).length === 1) {
          graph = N.PRESETS.image();
          if (lacksUvs() && name !== "udim") { graph.nodes.img.params.projection = "box"; matchCoordinates("img"); }
          changed(); return "img";
        }
        const nid = addNode("image", 400, 80);
        connect(nid, "color", outId(), "baseColor");
        return nid;
      });
      if (id && targets.length) $(name === "udim" ? "#mgUdimFiles" : "#mgImageFile", root).click();
    } else if (name === "procedural") {
      $(".mgPalette h5:nth-of-type(2)", root)?.scrollIntoView({ block: "start" });
      if (!Object.keys(graph.nodes).some(k => graph.nodes[k].type !== "output")) { graph = N.PRESETS.marble(); selectedNode = "wave"; changed(); }
    }
    if (!targets.length) notify("Select one or more objects, then press “Edit selected objects”.");
  }

  function init() { if (N && K) build(); }
  global.ContinuumShaderGraph = { open, close, command, graph: () => clone(graph), setGraph(g) { graph = clone(g); for (const id of Object.keys(graph.nodes)) if (graph.nodes[id].type === "image") matchCoordinates(id); changed(); }, useSelection, addNode, connect, save };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init); else init();
})(window);
