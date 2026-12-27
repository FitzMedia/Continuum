"use strict";
/*
 * Reads Photoshop files (.psd and large-document .psb) into plain layers.
 *
 * Written from Adobe's published file format description. Pure JavaScript, no
 * page access, so it runs in the browser and in Node tests.
 *
 *   const psd = readPsd(arrayBuffer);      // structure only, quick
 *   psd.layers                             // bottom to top, groups have children
 *   await psd.pixels(layer)                // { left, top, width, height, data } RGBA
 *   await psd.mask(layer)                  // grey mask, 0 hides and 255 shows
 *   await psd.flattened()                  // the picture as it was saved, or null
 *
 * The file is untrusted: every size is checked before memory is set aside.
 */
(function (global) {
  const MODES = { 0: "Bitmap", 1: "Grayscale", 2: "Indexed", 3: "RGB", 4: "CMYK", 7: "Multichannel", 8: "Duotone", 9: "Lab" };
  const COLORS = { 0: 1, 1: 1, 2: 1, 3: 3, 4: 4, 7: 1, 8: 1, 9: 3 };
  const BLEND = {
    "pass": "normal", "norm": "normal", "mul ": "multiply", "scrn": "screen", "over": "overlay", "dark": "darken", "lite": "lighten", "div ": "color-dodge", "idiv": "color-burn",
    "hLit": "hard-light", "sLit": "soft-light", "diff": "difference", "smud": "exclusion", "hue ": "hue", "sat ": "saturation", "colr": "color", "lum ": "luminosity"
  };
  // Blend modes Draw does not have, and the closest one it does.
  const NEAR = { "lbrn": "multiply", "lddg": "screen", "vLit": "hard-light", "lLit": "hard-light", "pLit": "hard-light", "hMix": "hard-light", "dkCl": "darken", "lgCl": "lighten", "fsub": "difference", "diss": "normal", "fdiv": "normal" };
  const ADJUSTMENTS = new Set(["levl", "curv", "expA", "vibA", "hue ", "hue2", "blnc", "blwh", "phfl", "mixr", "clrL", "nvrt", "post", "thrs", "grdm", "selc", "brit"]);
  const LONG_KEYS = new Set(["LMsk", "Lr16", "Lr32", "Layr", "Mt16", "Mt32", "Mtrn", "Alph", "FMsk", "lnk2", "FEid", "FXid", "PxSD"]);
  const MAX_LAYERS = 4000, MAX_PIXELS = 160e6;

  class Reader {
    constructor(bytes, at = 0, end = bytes.length) { this.bytes = bytes; this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.at = at; this.end = end; }
    need(n) { if (!(n >= 0) || this.at + n > this.end) throw new Error("This PSD file is damaged or cut short."); const at = this.at; this.at += n; return at; }
    u8() { return this.bytes[this.need(1)]; }
    u16() { return this.view.getUint16(this.need(2)); }
    i16() { return this.view.getInt16(this.need(2)); }
    u32() { return this.view.getUint32(this.need(4)); }
    i32() { return this.view.getInt32(this.need(4)); }
    f64() { return this.view.getFloat64(this.need(8)); }
    size(long) { return long ? this.u32() * 4294967296 + this.u32() : this.u32(); }
    text(n) { const at = this.need(n); let out = ""; for (let i = 0; i < n; i += 1) out += String.fromCharCode(this.bytes[at + i]); return out; }
    part(n) { const at = this.need(n); return new Reader(this.bytes, at, at + n); }
    get left() { return this.end - this.at; }
  }

  // Look for a short ASCII run inside a block (used for on/off flags in descriptors).
  function find(reader, text, from = reader.at) {
    outer: for (let i = from; i <= reader.end - text.length; i += 1) { for (let k = 0; k < text.length; k += 1) if (reader.bytes[i + k] !== text.charCodeAt(k)) continue outer; return i; }
    return -1;
  }

  async function inflate(bytes, expected) {
    if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot open compressed PSD layers. Update it and try again.");
    const out = new Uint8Array(expected); let filled = 0;
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
    try {
      while (filled < expected) {
        const { done, value } = await reader.read(); if (done) break;
        const take = Math.min(value.length, expected - filled); out.set(value.subarray(0, take), filled); filled += take;
      }
    } catch (error) { if (!filled) throw new Error("A layer in this PSD file could not be unpacked."); }
    reader.cancel().catch(() => {});
    return out;
  }

  function unpackRow(source, at, length, out, to, width) {
    const end = Math.min(source.length, at + length), stop = to + width;
    while (at < end && to < stop) {
      const n = source[at++];
      if (n < 128) { for (let i = 0; i <= n && to < stop && at < end; i += 1) out[to++] = source[at++]; }
      else if (n > 128) { const value = source[at++]; for (let i = 0; i < 257 - n && to < stop; i += 1) out[to++] = value; }
    }
  }

  // One or more planes of raw samples: rows * planes rows of rowBytes each.
  async function planes(reader, rows, rowBytes, long, depth, width) {
    const kind = reader.u16(), total = rows * rowBytes;
    if (kind === 0) { const at = reader.need(Math.min(total, reader.left)), out = new Uint8Array(total); out.set(reader.bytes.subarray(at, reader.at)); return out; }
    if (kind === 1) {
      const lengths = new Array(rows); for (let i = 0; i < rows; i += 1) lengths[i] = long ? reader.u32() : reader.u16();
      const out = new Uint8Array(total); let at = reader.at;
      const source = reader.bytes.subarray(0, reader.end);
      for (let i = 0; i < rows; i += 1) { unpackRow(source, at, lengths[i], out, i * rowBytes, rowBytes); at += lengths[i]; }
      return out;
    }
    if (kind !== 2 && kind !== 3) throw new Error("This PSD file uses a compression Continuum does not know.");
    const out = await inflate(reader.bytes.subarray(reader.at, reader.end), total);
    if (kind === 3) for (let y = 0; y < rows; y += 1) {
      const row = out.subarray(y * rowBytes, (y + 1) * rowBytes);
      if (depth === 16) for (let i = 2; i + 1 < rowBytes; i += 2) { const sum = ((row[i] << 8 | row[i + 1]) + (row[i - 2] << 8 | row[i - 1])) & 65535; row[i] = sum >> 8; row[i + 1] = sum & 255; }
      else {
        for (let i = 1; i < rowBytes; i += 1) row[i] = (row[i] + row[i - 1]) & 255;
        if (depth === 32) { const flat = row.slice(); for (let i = 0; i < width; i += 1) for (let b = 0; b < 4; b += 1) row[i * 4 + b] = flat[b * width + i]; }
      }
    }
    return out;
  }

  const rowSize = (width, depth) => depth === 1 ? Math.ceil(width / 8) : width * depth / 8;
  const curve = linear => linear <= 0 ? 0 : linear >= 1 ? 255 : Math.round(255 * (linear <= .0031308 ? linear * 12.92 : 1.055 * Math.pow(linear, 1 / 2.4) - .055));
  // Any sample size to 0..255. 32-bit colour is linear light, so it gets the screen curve.
  function toBytes(raw, offset, count, width, height, depth, color) {
    if (depth === 8) return raw.subarray(offset, offset + count);
    const out = new Uint8Array(count);
    if (depth === 16) for (let i = 0; i < count; i += 1) out[i] = Math.min(255, Math.round((raw[offset + i * 2] << 8 | raw[offset + i * 2 + 1]) / 257));
    else if (depth === 32) { const view = new DataView(raw.buffer, raw.byteOffset + offset); for (let i = 0; i < count; i += 1) { const v = view.getFloat32(i * 4); out[i] = color ? curve(v) : Math.max(0, Math.min(255, Math.round(v * 255))); } }
    else { const row = rowSize(width, 1); for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out[y * width + x] = raw[offset + y * row + (x >> 3)] & (128 >> (x & 7)) ? 0 : 255; }
    return out;
  }

  function colorize(mode, channels, alpha, count, palette) {
    const out = new Uint8ClampedArray(count * 4), [a, b, c, d] = channels, zero = a || new Uint8Array(count);
    for (let i = 0, o = 0; i < count; i += 1, o += 4) {
      if (mode === 3) { out[o] = zero[i]; out[o + 1] = b ? b[i] : 0; out[o + 2] = c ? c[i] : 0; }
      else if (mode === 4) { const k = d ? d[i] / 255 : 1; out[o] = zero[i] * k; out[o + 1] = (b ? b[i] : 255) * k; out[o + 2] = (c ? c[i] : 255) * k; }
      else if (mode === 2 && palette) { const n = zero[i]; out[o] = palette[n]; out[o + 1] = palette[256 + n]; out[o + 2] = palette[512 + n]; }
      else if (mode === 9) {
        const fy = (zero[i] / 255 * 100 + 16) / 116, fx = fy + ((b ? b[i] : 128) - 128) / 500, fz = fy - ((c ? c[i] : 128) - 128) / 200;
        const un = t => t > 6 / 29 ? t * t * t : 3 * (6 / 29) ** 2 * (t - 4 / 29), X = .9642 * un(fx), Y = un(fy), Z = .8249 * un(fz);
        out[o] = curve(3.1339 * X - 1.6169 * Y - .4906 * Z); out[o + 1] = curve(-.9788 * X + 1.9161 * Y + .0335 * Z); out[o + 2] = curve(.0719 * X - .229 * Y + 1.4052 * Z);
      } else { out[o] = out[o + 1] = out[o + 2] = zero[i]; }
      out[o + 3] = alpha ? alpha[i] : 255;
    }
    return out;
  }

  function readPath(block) {
    if (block.left < 8) return null;
    block.u32(); const flags = block.u32(), shapes = []; let shape = null;
    while (block.left >= 26) {
      const record = block.part(26), type = record.u16();
      if (type === 0 || type === 3) { record.u16(); shape = { closed: type === 0, op: record.i16(), knots: [] }; shapes.push(shape); }
      else if ([1, 2, 4, 5].includes(type) && shape) { const n = []; for (let i = 0; i < 6; i += 1) n.push(record.i32() / 16777216); shape.knots.push({ in: [n[1], n[0]], at: [n[3], n[2]], out: [n[5], n[4]] }); }
    }
    return shapes.length ? { shapes, inverted: Boolean(flags & 1), disabled: Boolean(flags & 4) } : null;
  }

  function solidColor(block) {
    const value = key => { const at = find(block, key + "doub"); return at < 0 ? null : block.view.getFloat64(at + key.length + 4); };
    const rgb = [value("Rd  "), value("Grn "), value("Bl  ")];
    if (rgb.every(n => n != null)) return rgb.map(n => Math.max(0, Math.min(255, Math.round(n))));
    const cmyk = [value("Cyn "), value("Mgnt"), value("Ylw "), value("Blck")];
    if (cmyk.every(n => n != null)) return cmyk.slice(0, 3).map(n => Math.round(255 * (1 - n / 100) * (1 - cmyk[3] / 100)));
    const grey = value("Gry "); return grey == null ? null : Array(3).fill(Math.round(255 * (1 - grey / 100)));
  }

  function readPsd(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input), r = new Reader(bytes);
    if (bytes.length < 26 || r.text(4) !== "8BPS") throw new Error("This is not a PSD file.");
    const version = r.u16(); if (version !== 1 && version !== 2) throw new Error("This PSD file version is not supported.");
    const long = version === 2; r.need(6);
    const channelCount = r.u16(), height = r.u32(), width = r.u32(), depth = r.u16(), mode = r.u16();
    if (!(mode in MODES) || ![1, 8, 16, 32].includes(depth) || channelCount < 1 || channelCount > 56) throw new Error("This PSD file uses a color type Continuum cannot read.");
    if (!width || !height) throw new Error("This PSD file has no size.");
    if (width > 30000 || height > 30000 || width * height > MAX_PIXELS) throw new Error(`This picture is ${width} × ${height} pixels, which is too big to open here. Make a smaller copy first.`);
    const colorData = r.part(r.u32()), palette = mode === 2 && colorData.left >= 768 ? colorData.bytes.subarray(colorData.at, colorData.at + 768) : null;

    const resources = r.part(r.u32()); let merged = true, profile = "";
    try {
      while (resources.left >= 12) {
        if (!/^(8BIM|MeSa|AgHg|PHUT|DCSR)$/.test(resources.text(4))) break;
        const id = resources.u16(), name = resources.u8(); resources.need(name + (name % 2 ? 0 : 1));
        const length = resources.u32(), body = resources.part(length); if (length % 2 && resources.left) resources.need(1);
        if (id === 1057 && length >= 5) { body.u32(); merged = body.u8() !== 0; }
        if (id === 1039) profile = /s\0?R\0?G\0?B/.test(new TextDecoder("latin1").decode(body.bytes.subarray(body.at, Math.min(body.end, body.at + 4096)))) ? "sRGB" : "other";
      }
    } catch (_) { /* extra information only */ }

    const section = r.part(r.size(long)), image = new Reader(bytes, r.at);
    let records = [], mergedAlpha = false;
    const readInfo = info => {
      if (info.left < 2) return;
      let count = info.i16(); if (count < 0) { mergedAlpha = true; count = -count; }
      if (count > MAX_LAYERS) throw new Error(`This file has ${count} layers, which is more than Continuum can open.`);
      const list = [];
      for (let n = 0; n < count; n += 1) {
        const top = info.i32(), left = info.i32(), bottom = info.i32(), right = info.i32(), channels = [], total = info.u16();
        if (total > 60) throw new Error("This PSD file is damaged or cut short.");
        for (let i = 0; i < total; i += 1) channels.push({ id: info.i16(), length: info.size(long) });
        info.need(4);
        const blend = info.text(4), opacity = info.u8() / 255, clipped = info.u8() === 1, flags = info.u8(); info.need(1);
        const layer = { name: "", top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top), channels, blend, blendMode: BLEND[blend] || NEAR[blend] || "normal", blendExact: blend in BLEND, opacity, fillOpacity: 1, clipped, visible: !(flags & 2), kind: "pixels", mask: null, path: null, color: null, effects: false, stroke: false, text: false, section: 0 };
        const extra = info.part(info.u32()), maskBlock = extra.part(extra.u32());
        if (maskBlock.left >= 18) { const t = maskBlock.i32(), l = maskBlock.i32(), b = maskBlock.i32(), rt = maskBlock.i32(), base = maskBlock.u8(), f = maskBlock.u8(); layer.mask = { top: t, left: l, width: Math.max(0, rt - l), height: Math.max(0, b - t), base, disabled: Boolean(f & 2), rendered: Boolean(f & 8), density: 1, feather: 0, pathDensity: 1, pathFeather: 0 };
          if (f & 16 && maskBlock.left) { const has = maskBlock.u8(), m = layer.mask; if (has & 1) m.density = maskBlock.u8() / 255; if (has & 2) m.feather = maskBlock.f64(); if (has & 4) m.pathDensity = maskBlock.u8() / 255; if (has & 8) m.pathFeather = maskBlock.f64(); }
        }
        extra.part(extra.u32());
        const nameLength = extra.u8(); layer.name = extra.text(Math.min(nameLength, extra.left)); const pad = (4 - (nameLength + 1) % 4) % 4; if (extra.left >= pad) extra.need(pad);
        while (extra.left >= 12) {
          const mark = extra.text(4); if (mark !== "8BIM" && mark !== "8B64") break;
          const key = extra.text(4), length = extra.size(long && LONG_KEYS.has(key)); if (length > extra.left) break;
          const block = extra.part(length); if (length % 2 && extra.left) extra.need(1);
          if (key === "luni" && length >= 4) { const chars = block.u32(); let out = ""; for (let i = 0; i < chars && block.left >= 2; i += 1) out += String.fromCharCode(block.u16()); layer.name = out.replace(/\0+$/, "") || layer.name; }
          else if (key === "iOpa") layer.fillOpacity = block.u8() / 255;
          else if (key === "lsct" || key === "lsdk") { layer.section = block.u32(); if (block.left >= 8) { block.need(4); const mode = block.text(4); if (mode in BLEND || mode in NEAR) { layer.blend = mode; layer.blendMode = BLEND[mode] || NEAR[mode]; layer.blendExact = mode in BLEND; } } }
          else if (key === "vmsk" || key === "vsms") layer.path = readPath(block);
          else if (key === "SoCo") { layer.kind = "color"; layer.color = solidColor(block); }
          else if (key === "GdFl" || key === "PtFl") layer.kind = key === "GdFl" ? "gradient" : "pattern";
          else if (key === "TySh" || key === "tySh") layer.text = true;
          else if (key === "clbl") layer.clipApart = length > 0 && block.u8() === 0;
          else if (key === "knko") layer.knockout = length > 0 && block.u8() > 0;
          else if (key === "artb" || key === "artd") layer.artboard = true;
          else if (key === "vstk") layer.stroke = find(block, "strokeEnabledbool\x01") >= 0;
          else if (key === "lfx2" || key === "lfxs" || key === "lmfx") layer.effects = layer.effects || (find(block, "masterFXSwitchbool\0") < 0 && find(block, "enabbool\x01") >= 0);
          else if (ADJUSTMENTS.has(key)) layer.kind = "adjustment";
        }
        list.push(layer);
      }
      for (const layer of list) for (const channel of layer.channels) { const at = info.need(Math.min(channel.length, info.left)); channel.at = at; channel.end = info.at; }
      if (list.length) records = list;
    };
    if (section.left >= (long ? 8 : 4)) {
      const info = section.part(section.size(long)); readInfo(info);
      if (section.left >= 4) { const global = section.u32(); if (global <= section.left) section.need(global); }
      while (section.left >= 12) {
        const mark = section.text(4); if (mark !== "8BIM" && mark !== "8B64") { section.at -= 3; continue; }
        const key = section.text(4), length = section.size(long && LONG_KEYS.has(key)); if (length > section.left) break;
        const block = section.part(length); if (key === "Lr16" || key === "Lr32" || key === "Layr") readInfo(block);
        const pad = (4 - length % 4) % 4; if (section.left >= pad) section.need(pad);
      }
    }

    // Records run bottom to top. A closing marker comes first, then the
    // contents, then the group itself.
    const root = [], stack = [root];
    for (const layer of records) {
      if (layer.section === 3) { stack.push([]); continue; }
      if (layer.section === 1 || layer.section === 2) { layer.kind = "group"; layer.children = stack.length > 1 ? stack.pop() : []; }
      stack[stack.length - 1].push(layer);
    }
    while (stack.length > 1) { const loose = stack.pop(); stack[stack.length - 1].push(...loose); }

    async function channel(layer, id, w, h, color) {
      const entry = layer.channels.find(item => item.id === id); if (!entry || entry.end - entry.at < 2 || !w || !h) return null;
      const raw = await planes(new Reader(bytes, entry.at, entry.end), h, rowSize(w, depth), long, depth, w);
      return toBytes(raw, 0, w * h, w, h, depth, color);
    }
    const allowed = (w, h) => { if (w * h > MAX_PIXELS) throw new Error("A layer in this file is too big to open."); };
    return {
      width, height, depth, mode, modeName: MODES[mode], version, profile, layers: root, hasFlattened: merged || !records.length,
      async pixels(layer) {
        const { width: w, height: h } = layer; if (!w || !h || layer.kind === "group") return null; allowed(w, h);
        const colors = []; for (let i = 0; i < COLORS[mode]; i += 1) colors.push(await channel(layer, i, w, h, true));
        if (!colors[0]) return null;
        return { left: layer.left, top: layer.top, width: w, height: h, data: colorize(mode, colors, await channel(layer, -1, w, h, false), w * h, palette) };
      },
      async mask(layer) {
        const m = layer.mask; if (!m || m.disabled) return null; allowed(m.width, m.height);
        return { left: m.left, top: m.top, width: m.width, height: m.height, base: m.base, rendered: m.rendered, density: m.density, feather: m.feather, data: await channel(layer, -2, m.width, m.height, false) };
      },
      async flattened() {
        if (!this.hasFlattened || image.left < 2) return null;
        const row = rowSize(width, depth), wanted = COLORS[mode], raw = await planes(image, height * channelCount, row, long, depth, width); image.at = r.at;
        const count = width * height, plane = (n, color) => n < channelCount ? toBytes(raw, n * row * height, count, width, height, depth, color) : null;
        const colors = []; for (let i = 0; i < wanted; i += 1) colors.push(plane(i, true));
        const alpha = mergedAlpha ? plane(wanted, false) : null, data = colorize(mode, colors, alpha, count, palette);
        // See-through pixels are saved mixed with white; take the white back out.
        if (alpha) for (let i = 0, o = 0; i < count; i += 1, o += 4) { const a = alpha[i] / 255; if (a > 0 && a < 1) for (let k = 0; k < 3; k += 1) data[o + k] = (data[o + k] - 255 * (1 - a)) / a; }
        return { left: 0, top: 0, width, height, data };
      }
    };
  }

  const API = { readPsd, isPsd: name => /\.ps[db]$/i.test(String(name || "")) };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  global.ContinuumPsdReader = API;
})(typeof window !== "undefined" ? window : globalThis);
