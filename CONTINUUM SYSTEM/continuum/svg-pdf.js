"use strict";
// Vector PDF from Continuum drawing SVG (Blueprint sheets and annotations).
//
// Supports the SVG subset Continuum generates: svg (viewBox + mm size), g
// (inherited style), rect, line, polyline, polygon, circle, and text. Output
// is a single-page PDF 1.4 with true vector linework and standard Helvetica
// text (exact AFM widths, so centered and right-aligned labels line up), so
// it plots at scale from any PDF viewer. "monochrome" inverts luminance
// for printing light-on-dark sheets as dark-on-white, like a monochrome
// plot style.
(function continuumSvgPdf(global) {
  const MM_TO_PT = 72 / 25.4;

  // Helvetica and Helvetica-Bold glyph widths (1/1000 em) for ASCII 32..126.
  const HELVETICA = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const HELVETICA_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
  // Characters outside ASCII that WinAnsiEncoding can show, and their widths.
  const WIN_ANSI = { "·": [0xb7, 278], "×": [0xd7, 584], "°": [0xb0, 400], "±": [0xb1, 584], "²": [0xb2, 333], "³": [0xb3, 333], "Ø": [0xd8, 778], "ø": [0xf8, 611], "–": [0x96, 556], "—": [0x97, 1000], "µ": [0xb5, 556], "é": [0xe9, 556], "è": [0xe8, 556], "ü": [0xfc, 556], "ö": [0xf6, 556], "ä": [0xe4, 556], " ": [0x20, 278] };
  const FALLBACK = { "→": "->", "←": "<-", "↔": "<->", "≈": "~", "≤": "<=", "≥": ">=", "‘": "'", "’": "'", "“": "\"", "”": "\"", "…": "...", "⌀": "Ø", "∅": "Ø" };

  // Text as WinAnsi byte codes, with each code's glyph width.
  function encodeText(text, bold) {
    const table = bold ? HELVETICA_BOLD : HELVETICA, codes = [], widths = [];
    for (const raw of String(text)) {
      const chars = FALLBACK[raw] || raw;
      for (const ch of chars) {
        const code = ch.charCodeAt(0);
        if (code >= 32 && code <= 126) { codes.push(code); widths.push(table[code - 32]); }
        else if (WIN_ANSI[ch]) { codes.push(WIN_ANSI[ch][0]); widths.push(WIN_ANSI[ch][1]); }
        else { codes.push(63); widths.push(table[63 - 32]); } // "?"
      }
    }
    return { codes, width: widths.reduce((sum, w) => sum + w, 0) };
  }

  function textWidth(text, size, bold = false) { return (encodeText(text, bold).width / 1000) * size; }

  function pdfString(codes) {
    let out = "(";
    for (const code of codes) {
      if (code === 40 || code === 41 || code === 92) out += `\\${String.fromCharCode(code)}`;
      else if (code < 32 || code > 126) out += `\\${code.toString(8).padStart(3, "0")}`;
      else out += String.fromCharCode(code);
    }
    return `${out})`;
  }

  const NAMED = { black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", gray: "#808080", grey: "#808080", none: null, transparent: null };
  function parseColor(value) {
    if (value == null) return undefined;
    const v = String(value).trim().toLowerCase();
    if (v in NAMED) return NAMED[v] && parseColor(NAMED[v]);
    let m = /^#([0-9a-f]{3})$/.exec(v);
    if (m) return m[1].split("").map(h => parseInt(h + h, 16) / 255);
    m = /^#([0-9a-f]{6})$/.exec(v);
    if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255);
    m = /^rgba?\(([^)]+)\)$/.exec(v);
    if (m) return m[1].split(",").slice(0, 3).map(n => Math.max(0, Math.min(255, parseFloat(n))) / 255);
    return undefined;
  }
  const luminance = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

  const unescapeXml = text => String(text)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");

  function attributes(source) {
    const out = {};
    for (const m of source.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) out[m[1]] = unescapeXml(m[3] ?? m[4] ?? "");
    if (out.style) for (const decl of out.style.split(";")) { const [k, v] = decl.split(":"); if (k && v) out[k.trim()] = v.trim(); }
    return out;
  }

  const INHERITED = ["fill", "stroke", "stroke-width", "font-size", "font-weight", "font-family", "text-anchor"];

  // Flatten the SVG into drawing operations with fully resolved styles.
  function parseSvg(svg) {
    const ops = [], stack = [{ fill: "#000000", stroke: "none", "stroke-width": "1", "font-size": "16", "font-weight": "400", "text-anchor": "start" }];
    let page = null, openText = null;
    const tagRe = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    for (const m of String(svg).matchAll(tagRe)) {
      if (m[5] !== undefined) { if (openText) openText.text += unescapeXml(m[5]); continue; }
      const closing = m[1] === "/", name = m[2].toLowerCase(), selfClosing = m[4] === "/";
      if (closing) {
        if (name === "text" && openText) { if (openText.text.trim()) ops.push(openText); openText = null; }
        if (["g", "svg", "text"].includes(name) && stack.length > 1) stack.pop();
        continue;
      }
      const attrs = attributes(m[3] || "");
      const style = Object.assign({}, stack[stack.length - 1]);
      for (const key of INHERITED) if (attrs[key] !== undefined) style[key] = attrs[key];
      if (name === "svg") {
        const viewBox = (attrs.viewBox || "").split(/[\s,]+/).map(Number);
        const mm = v => { const n = parseFloat(v); return /mm$/.test(String(v)) ? n : /pt$/.test(String(v)) ? n / MM_TO_PT : /in$/.test(String(v)) ? n * 25.4 : n * 25.4 / 96; };
        const vb = viewBox.length === 4 && viewBox.every(Number.isFinite) ? viewBox : [0, 0, parseFloat(attrs.width) || 1000, parseFloat(attrs.height) || 1000];
        page = { viewBox: vb, widthMm: attrs.width ? mm(attrs.width) : vb[2] * 25.4 / 96, heightMm: attrs.height ? mm(attrs.height) : vb[3] * 25.4 / 96 };
        if (!selfClosing) stack.push(style);
        continue;
      }
      if (name === "g") { if (!selfClosing) stack.push(style); continue; }
      const n = key => parseFloat(attrs[key]) || 0;
      if (name === "rect") ops.push({ kind: "rect", x: n("x"), y: n("y"), w: n("width"), h: n("height"), style });
      else if (name === "line") ops.push({ kind: "path", points: [[n("x1"), n("y1")], [n("x2"), n("y2")]], closed: false, style });
      else if (name === "polyline" || name === "polygon") {
        const nums = (attrs.points || "").trim().split(/[\s,]+/).map(Number), points = [];
        for (let i = 0; i + 1 < nums.length; i += 2) points.push([nums[i], nums[i + 1]]);
        if (points.length >= 2) ops.push({ kind: "path", points, closed: name === "polygon", style });
      } else if (name === "circle") ops.push({ kind: "circle", cx: n("cx"), cy: n("cy"), r: n("r"), style });
      else if (name === "text") {
        // Only rotate(angle [cx cy]) is supported on text; it is what Continuum emits.
        const rot = /rotate\(\s*(-?[\d.]+)(?:[\s,]+(-?[\d.]+)[\s,]+(-?[\d.]+))?\s*\)/.exec(attrs.transform || "");
        openText = { kind: "text", x: n("x"), y: n("y"), text: "", style, rotate: rot ? { angle: Number(rot[1]), cx: rot[2] != null ? Number(rot[2]) : 0, cy: rot[3] != null ? Number(rot[3]) : 0 } : null };
        if (selfClosing) openText = null; else stack.push(style);
      }
    }
    return { page: page || { viewBox: [0, 0, 1000, 1000], widthMm: 264.6, heightMm: 264.6 }, ops };
  }

  const fmt = v => (Math.abs(v) < 1e-9 ? "0" : Number(v.toFixed(3)).toString());

  function svgToPdf(svg, options = {}) {
    const { page, ops } = parseSvg(svg);
    const mono = options.monochrome === true;
    const widthPt = page.widthMm * MM_TO_PT, heightPt = page.heightMm * MM_TO_PT;
    const [vx, vy, vw, vh] = page.viewBox, sx = widthPt / vw, sy = heightPt / vh;
    const X = x => (x - vx) * sx, Y = y => heightPt - (y - vy) * sy;
    const pageArea = vw * vh;
    const color = (value, role) => {
      const c = parseColor(value);
      if (!c) return c;
      if (!mono) return c;
      // Monochrome plot: big dark panels become paper; ink is inverted luminance.
      if (role === "panel") return [1, 1, 1];
      // Bright ink → black; faint guide colors (grids) → light gray.
      const g = Math.max(0, Math.min(1, 1 - Math.pow(luminance(c), 1.4) * 1.2));
      return [g, g, g];
    };
    const rgb = (c, op) => `${fmt(c[0])} ${fmt(c[1])} ${fmt(c[2])} ${op}`;
    const lines = ["1 J 1 j"];
    for (const op of ops) {
      const s = op.style, lineWidth = Math.max(0.1, (parseFloat(s["stroke-width"]) || 1) * Math.min(sx, sy));
      if (op.kind === "text") {
        const fill = color(s.fill, "ink");
        if (!fill) continue;
        const bold = /^(bold|[6-9]00)$/.test(String(s["font-weight"]));
        const size = (parseFloat(s["font-size"]) || 16) * sy;
        const { codes, width } = encodeText(op.text, bold);
        const w = (width / 1000) * size, anchor = s["text-anchor"], shift = anchor === "middle" ? w / 2 : anchor === "end" ? w : 0;
        let ax = op.x, ay = op.y, phi = 0;
        if (op.rotate && op.rotate.angle) {
          // SVG rotates clockwise in a y-down space; PDF is y-up, so negate.
          const t = op.rotate.angle * Math.PI / 180, dx = op.x - op.rotate.cx, dy = op.y - op.rotate.cy;
          ax = op.rotate.cx + dx * Math.cos(t) - dy * Math.sin(t);
          ay = op.rotate.cy + dx * Math.sin(t) + dy * Math.cos(t);
          phi = -t;
        }
        const c = Math.cos(phi), sn = Math.sin(phi), px = X(ax) - shift * c, py = Y(ay) - shift * sn;
        lines.push(`BT ${rgb(fill, "rg")} /${bold ? "F2" : "F1"} ${fmt(size)} Tf ${fmt(c)} ${fmt(sn)} ${fmt(-sn)} ${fmt(c)} ${fmt(px)} ${fmt(py)} Tm ${pdfString(codes)} Tj ET`);
        continue;
      }
      const isPanel = op.kind === "rect" && op.w * op.h >= pageArea * 0.04;
      const fill = color(s.fill, isPanel ? "panel" : "ink"), stroke = color(s.stroke, "ink");
      let path = "";
      if (op.kind === "rect") path = `${fmt(X(op.x))} ${fmt(Y(op.y + op.h))} ${fmt(op.w * sx)} ${fmt(op.h * sy)} re`;
      else if (op.kind === "circle") {
        const k = 0.5523, cx = X(op.cx), cy = Y(op.cy), rx = op.r * sx, ry = op.r * sy;
        path = `${fmt(cx + rx)} ${fmt(cy)} m ${fmt(cx + rx)} ${fmt(cy + ry * k)} ${fmt(cx + rx * k)} ${fmt(cy + ry)} ${fmt(cx)} ${fmt(cy + ry)} c ${fmt(cx - rx * k)} ${fmt(cy + ry)} ${fmt(cx - rx)} ${fmt(cy + ry * k)} ${fmt(cx - rx)} ${fmt(cy)} c ${fmt(cx - rx)} ${fmt(cy - ry * k)} ${fmt(cx - rx * k)} ${fmt(cy - ry)} ${fmt(cx)} ${fmt(cy - ry)} c ${fmt(cx + rx * k)} ${fmt(cy - ry)} ${fmt(cx + rx)} ${fmt(cy - ry * k)} ${fmt(cx + rx)} ${fmt(cy)} c h`;
      } else path = op.points.map((p, i) => `${fmt(X(p[0]))} ${fmt(Y(p[1]))} ${i ? "l" : "m"}`).join(" ") + (op.closed ? " h" : "");
      const canFill = op.kind !== "path" || op.closed;
      if (fill && canFill && stroke) lines.push(`${rgb(fill, "rg")} ${rgb(stroke, "RG")} ${fmt(lineWidth)} w ${path} B`);
      else if (fill && canFill) lines.push(`${rgb(fill, "rg")} ${path} f`);
      else if (stroke) lines.push(`${rgb(stroke, "RG")} ${fmt(lineWidth)} w ${path} S`);
    }
    const content = lines.join("\n");
    const title = String(options.title || "Continuum Drawing").replace(/[()\\]/g, "");
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(widthPt)} ${fmt(heightPt)}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
      `<< /Title (${title}) /Producer (Continuum) /Creator (Continuum Blueprint) >>`
    ];
    let pdf = "%PDF-1.4\n%âãÏÓ\n";
    const offsets = [];
    objects.forEach((body, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    // Every character above is a single byte (content is ASCII; the header
    // comment uses Latin-1), so offsets measured in characters are byte offsets.
    const bytes = new Uint8Array(pdf.length);
    for (let i = 0; i < pdf.length; i += 1) bytes[i] = pdf.charCodeAt(i) & 0xff;
    return bytes;
  }

  const API = { parseSvg, svgToPdf, textWidth, encodeText, MM_TO_PT };
  global.ContinuumSvgPdf = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
