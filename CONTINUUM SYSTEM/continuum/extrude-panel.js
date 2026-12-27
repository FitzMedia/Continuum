"use strict";
/*
 * Extrude controls for the Sketch studio: distance type, draft angle and a live
 * 3D preview with an arrow you drag to set the depth.
 *
 * The preview draws the same solid the engine will build (csg-engine
 * extrusionPreview), so what you see is what you get.
 */
(function (global) {
  const Studio = global.ContinuumSketchStudio;
  if (!Studio?.extend) return;
  const doc = global.document;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };

  function attach(studio) {
    const q = id => studio.panel.querySelector(`#${id}`);
    const canvas = q("studioPreview"), note = q("studioPreviewNote"), depth = q("studioDepth");
    if (!canvas) return;
    let model = null, camera = null, drag = null, timer = 0;
    const view = { yaw: -0.7, pitch: 0.5 };

    const options = () => ({
      operation: q("studioOperation").value, extent: q("studioExtent").value,
      depth: Math.max(0.1, Number(depth.value) || 0.1), draft: Number(q("studioDraft").value) || 0,
      flip_direction: q("studioDirection").value === "flip"
    });

    function rebuild() {
      if (!studio.isOpen() || !studio.face) return;
      const face = studio.face, target = studio.targetFor?.(face) || null, solved = studio.lastSolve;
      model = null; note.textContent = "";
      if (!solved || solved.closed_profiles < 1) note.textContent = "Close a shape to see it in 3D.";
      else {
        try { model = global.ContinuumCSG.extrusionPreview(target, { ...options(), sketch: studio.sketch, center: face.point, normal: face.normal, uAxis: face.uAxis, openPlane: Boolean(face.open_plane) }); }
        catch (error) { note.textContent = error.message; }
      }
      canvas.dataset.ready = model ? "yes" : "no";
      draw();
    }
    const schedule = () => { global.clearTimeout(timer); timer = global.setTimeout(rebuild, 60); };

    function fit(width, height) {
      const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
      const toEye = unit([sy * cp, sp, cy * cp]), right = unit(cross([0, 1, 0], toEye)), up = cross(toEye, right);
      const all = [...model.tool, ...model.base].flat(), xs = all.map(p => dot(p, right)), ys = all.map(p => dot(p, up));
      const range = v => { let a = Infinity, b = -Infinity; for (const x of v) { if (x < a) a = x; if (x > b) b = x; } return [a, b]; };
      const [x0, x1] = range(xs), [y0, y1] = range(ys);
      camera = { right, up, toEye, scale: Math.min((width - 56) / Math.max(1, x1 - x0), (height - 56) / Math.max(1, y1 - y0)), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
    }
    const project = (p, w, h) => [w / 2 + (dot(p, camera.right) - camera.cx) * camera.scale, h / 2 - (dot(p, camera.up) - camera.cy) * camera.scale];

    // The arrow starts at the sketch and ends past the far side of the extrusion.
    function arrow(w, h) {
      const tip = model.reach, along = t => model.center.map((v, i) => v + model.normal[i] * t);
      const a = project(along(0), w, h), b = project(along(tip), w, h), length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      return { a, b: [b[0] + dir[0] * 18, b[1] + dir[1] * 18], dir, perMm: Math.max(0.05, length / Math.max(0.1, Math.abs(tip))) };
    }

    function draw() {
      const box = canvas.getBoundingClientRect(), w = box.width, h = box.height;
      if (!w || !h) return;
      const dpr = Math.min(2, global.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      if (!model) return;
      if (!drag || drag.kind === "orbit" || !camera) fit(w, h);
      const style = global.getComputedStyle(canvas), tone = (style.getPropertyValue("--preview-rgb") || "120,140,255").trim(), light = unit([0.4, 0.8, 0.6]);
      const faces = [];
      for (const [list, solid] of [[model.base, false], [model.tool, true]]) for (const t of list) {
        const n = unit(cross(t[1].map((v, i) => v - t[0][i]), t[2].map((v, i) => v - t[0][i])));
        if (dot(n, camera.toEye) <= 0.001) continue;
        faces.push({ t, solid, z: dot(t[0], camera.toEye) + dot(t[1], camera.toEye) + dot(t[2], camera.toEye), shade: 0.45 + 0.55 * Math.max(0, dot(n, light)) });
      }
      faces.sort((x, y) => (x.solid - y.solid) || x.z - y.z);
      for (const face of faces) {
        const p = face.t.map(point => project(point, w, h));
        ctx.beginPath(); ctx.moveTo(...p[0]); ctx.lineTo(...p[1]); ctx.lineTo(...p[2]); ctx.closePath();
        const rgb = face.solid ? tone.split(",").map(v => Math.round(Number(v) * face.shade)).join(",") : [150, 158, 170].map(v => Math.round(v * face.shade)).join(",");
        ctx.fillStyle = ctx.strokeStyle = face.solid ? `rgb(${rgb})` : `rgba(${rgb},.45)`;
        ctx.lineWidth = face.solid ? 0.7 : 0; ctx.fill(); if (face.solid) ctx.stroke();
      }
      if (options().extent === "through") return;
      const r = arrow(w, h), side = [-r.dir[1], r.dir[0]];
      ctx.strokeStyle = ctx.fillStyle = drag?.kind === "depth" ? "#ffffff" : "#ffd166"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(...r.a); ctx.lineTo(...r.b); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(r.b[0] + r.dir[0] * 10, r.b[1] + r.dir[1] * 10); ctx.lineTo(r.b[0] + side[0] * 7, r.b[1] + side[1] * 7); ctx.lineTo(r.b[0] - side[0] * 7, r.b[1] - side[1] * 7); ctx.closePath(); ctx.fill();
      ctx.font = `600 12px ${style.fontFamily}`; ctx.fillStyle = "#fff"; ctx.textAlign = r.b[0] > w - 70 ? "right" : "left";
      ctx.fillText(`${depth.value} mm`, r.b[0] + (r.b[0] > w - 70 ? -14 : 14), Math.max(12, Math.min(h - 6, r.b[1] + 4)));
    }

    canvas.addEventListener("pointerdown", e => {
      if (!model) return;
      const w = canvas.clientWidth, h = canvas.clientHeight, r = arrow(w, h);
      const hit = options().extent !== "through" && Math.hypot(e.offsetX - r.b[0], e.offsetY - r.b[1]) < 24;
      canvas.setPointerCapture?.(e.pointerId);
      drag = hit ? { kind: "depth", at: [e.offsetX, e.offsetY], depth: options().depth, ...r } : { kind: "orbit", at: [e.offsetX, e.offsetY], yaw: view.yaw, pitch: view.pitch };
      draw();
    });
    canvas.addEventListener("pointermove", e => {
      if (!drag) return;
      const dx = e.offsetX - drag.at[0], dy = e.offsetY - drag.at[1];
      if (drag.kind === "orbit") { view.yaw = drag.yaw - dx * 0.01; view.pitch = Math.max(-1.45, Math.min(1.45, drag.pitch + dy * 0.01)); draw(); return; }
      const twice = options().extent === "both" ? 2 : 1, step = e.shiftKey ? 0.1 : 0.5;
      const value = drag.depth + (dx * drag.dir[0] + dy * drag.dir[1]) / drag.perMm * twice;
      depth.value = String(Number(Math.max(step, Math.round(value / step) * step).toFixed(1)));
      rebuild();
    });
    const release = () => { if (!drag) return; drag = null; studio.updateStatus(); draw(); };
    canvas.addEventListener("pointerup", release); canvas.addEventListener("pointercancel", release);
    canvas.addEventListener("keydown", e => {
      const change = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
      if (!change) return;
      e.preventDefault(); depth.value = String(Number(Math.max(0.1, options().depth + change * (e.shiftKey ? 0.1 : 1)).toFixed(2))); rebuild();
    });

    function sync() {
      const o = options(), open = Boolean(studio.face?.open_plane), target = studio.face ? studio.targetFor?.(studio.face) : null;
      for (const option of q("studioOperation").options) option.disabled = option.value !== "new_body" && !target;
      for (const option of q("studioExtent").options) option.disabled = option.value === "through" && o.operation !== "cut";
      if (q("studioOperation").selectedOptions[0]?.disabled) q("studioOperation").value = "new_body";
      if (q("studioExtent").selectedOptions[0]?.disabled) q("studioExtent").value = "one";
      const extent = q("studioExtent").value;
      depth.disabled = extent === "through"; q("studioDirection").disabled = extent === "both" || (extent === "through" && open);
      schedule();
    }
    for (const id of ["studioOperation", "studioExtent", "studioDirection", "studioDraft", "studioDepth"]) { q(id).addEventListener("input", sync); q(id).addEventListener("change", sync); }
    const solve = studio.solve.bind(studio), open = studio.open.bind(studio);
    studio.solve = (...args) => { const result = solve(...args); schedule(); return result; };
    studio.open = (face, feature) => {
      open(face, feature);
      const f = feature?.feature || {};
      q("studioExtent").value = f.extent || "one"; q("studioDraft").value = String(f.draft_deg || 0);
      sync();
    };
    new ResizeObserver(draw).observe(canvas);
    studio.extrudePreview = { rebuild, handle: () => model && arrow(canvas.clientWidth, canvas.clientHeight).b, model: () => model };
  }
  Studio.extend(attach);
})(window);
