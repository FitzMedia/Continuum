"use strict";
/*
 * Print export: turns a finished Continuum model into files a slicer opens
 * the right way up.
 *
 * Continuum models with Y pointing up. Slicers and printers use Z up, so every
 * point (x, y, z) is written as (x, -z, y). That is a rotation, not a mirror:
 * faces keep pointing outward and text stays readable.
 *
 * 3MF is written from the published 3MF Core Specification. It carries units
 * (millimetres), a title and a colour, which STL cannot.
 */
(function (global) {
  const toZUp = point => [point[0], point[2] === 0 ? 0 : -point[2], point[1]];
  const trianglesToZUp = triangles => triangles.map(triangle => triangle.map(toZUp));

  const xml = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  let crcTable = null;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (let i = 0; i < 256; i += 1) { let v = i; for (let b = 0; b < 8; b += 1) v = v & 1 ? 0xEDB88320 ^ (v >>> 1) : v >>> 1; crcTable[i] = v >>> 0; }
    }
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  // Uncompressed ZIP container (fixed 2026-01-01 stamp, so output is repeatable).
  function zipStore(files) {
    const encoder = new TextEncoder(), DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
    const parts = [], central = [];
    let offset = 0, centralSize = 0;
    for (const file of files) {
      const name = encoder.encode(file.name), bytes = typeof file.data === "string" ? encoder.encode(file.data) : file.data, crc = crc32(bytes);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
      local.setUint16(12, DATE, true); local.setUint32(14, crc, true); local.setUint32(18, bytes.length, true); local.setUint32(22, bytes.length, true); local.setUint16(26, name.length, true);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true); entry.setUint16(8, 0x0800, true);
      entry.setUint16(14, DATE, true); entry.setUint32(16, crc, true); entry.setUint32(20, bytes.length, true); entry.setUint32(24, bytes.length, true); entry.setUint16(28, name.length, true); entry.setUint32(42, offset, true);
      parts.push(new Uint8Array(local.buffer), name, bytes);
      central.push(new Uint8Array(entry.buffer), name);
      offset += 30 + name.length + bytes.length; centralSize += 46 + name.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of all) { out.set(part, at); at += part.length; }
    return out;
  }

  const number = value => { const text = Number(value).toFixed(6).replace(/\.?0+$/, ""); return text === "-0" ? "0" : text; };

  // triangles: world-space, Y up, already sealed (CSG watertightTriangles).
  function threeMfBytes(triangles, options = {}) {
    if (!triangles?.length) throw new Error("There is no solid geometry to export.");
    const index = new Map(), vertices = [], faces = [], min = [Infinity, Infinity, Infinity];
    for (const triangle of triangles) {
      const ids = triangle.map(point => {
        const p = toZUp(point), text = p.map(number), key = text.join(" ");
        p.forEach((value, axis) => { if (value < min[axis]) min[axis] = value; });
        let id = index.get(key);
        if (id === undefined) { id = vertices.length; index.set(key, id); vertices.push(`<vertex x="${text[0]}" y="${text[1]}" z="${text[2]}"/>`); }
        return id;
      });
      if (ids[0] !== ids[1] && ids[1] !== ids[2] && ids[2] !== ids[0]) faces.push(`<triangle v1="${ids[0]}" v2="${ids[1]}" v3="${ids[2]}"/>`);
    }
    const color = /^#[0-9a-f]{6}$/i.test(options.color || "") ? options.color.toUpperCase() : "#C9CDD2";
    const name = xml(options.name || "Continuum model");
    // Stand the part on the bed, in the positive corner the format asks for.
    const place = `1 0 0 0 1 0 0 0 1 ${min.map(value => number(-value)).join(" ")}`;
    const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${name}</metadata><metadata name="Application">Continuum</metadata><resources><basematerials id="1"><base name="Default" displaycolor="${color}"/></basematerials><object id="2" type="model" name="${name}" pid="1" pindex="0"><mesh><vertices>${vertices.join("")}</vertices><triangles>${faces.join("")}</triangles></mesh></object></resources><build><item objectid="2" transform="${place}"/></build></model>`;
    return zipStore([
      { name: "[Content_Types].xml", data: '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>' },
      { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>' },
      { name: "3D/3dmodel.model", data: model }
    ]);
  }

  const API = { toZUp, trianglesToZUp, threeMfBytes, zipStore };
  global.ContinuumPrintExport = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
