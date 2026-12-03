"use strict";
// Unit tests for the SVG → vector PDF writer used by Blueprint plots.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { SYSTEM_DIR } = require("./helpers");

const Pdf = require(path.join(SYSTEM_DIR, "continuum", "svg-pdf.js"));
const SHEET = `<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="270mm" viewBox="0 0 1400 900"><rect width="1400" height="900" fill="#0b3150"/><g stroke="#1a4a69"><line x1="0" y1="0" x2="1400" y2="0"/></g><g fill="none" stroke="#d9f1ff" stroke-width="1.2"><line x1="10" y1="20" x2="110" y2="20"/><rect x="45" y="45" width="610" height="315"/><polygon points="1,1 5,1 3,4" fill="#ffd27a"/><circle cx="50" cy="50" r="5"/></g><g fill="#d9f1ff" stroke="none"><text x="700" y="450" font-size="12" font-weight="700" text-anchor="middle">FRONT · Ø5 (a) &amp; b\\c</text><text x="10" y="10" font-size="10" transform="rotate(-90 10 10)">UP</text></g></svg>`;
const text = bytes => Buffer.from(bytes).toString("latin1");

test("PDF structure: header, objects, and an exact cross-reference table", () => {
  const pdf = text(Pdf.svgToPdf(SHEET, { title: "Sheet (1)" }));
  assert.ok(pdf.startsWith("%PDF-1.4\n"));
  assert.ok(pdf.trimEnd().endsWith("%%EOF"));
  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf)[1]);
  assert.equal(pdf.slice(startxref, startxref + 4), "xref", "startxref points at the xref table");
  const entries = [...pdf.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]));
  assert.equal(entries.length, 7);
  entries.forEach((offset, i) => assert.equal(pdf.slice(offset, offset + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`, `object ${i + 1} offset`));
  const length = Number(/\/Length (\d+) >>\nstream\n/.exec(pdf)[1]);
  const start = pdf.indexOf("stream\n") + "stream\n".length;
  assert.equal(pdf.slice(start + length, start + length + "\nendstream".length), "\nendstream", "stream /Length is exact");
  assert.match(pdf, /\/MediaBox \[0 0 1190\.551 765\.354\]/, "420 × 270 mm page in points");
  assert.match(pdf, /\/Title \(Sheet 1\)/, "title parentheses are stripped safely");
});

test("PDF content: vector paths, fonts, escaping, rotation", () => {
  const pdf = text(Pdf.svgToPdf(SHEET));
  assert.match(pdf, / re /, "rectangles");
  assert.match(pdf, / l S/, "stroked lines");
  assert.match(pdf, / c h /, "circles as Bézier curves");
  assert.match(pdf, /\/F2 \d/, "bold text uses Helvetica-Bold");
  assert.match(pdf, /\(FRONT \\267 \\3305 \\\(a\\\) & b\\\\c\) Tj/, "WinAnsi bytes and PDF escapes");
  assert.match(pdf, /0 1 -1 0 [\d.]+ [\d.]+ Tm \(UP\)/, "rotate(-90) in SVG reads bottom-to-top: baseline (0, 1) in PDF space");
});

test("text widths come from Helvetica metrics", () => {
  assert.equal(Pdf.textWidth("MM", 10), 16.66);
  assert.ok(Pdf.textWidth("MM", 10, true) > Pdf.textWidth("ii", 10, true));
  assert.equal(Pdf.encodeText("→").codes.length, 2, "arrows fall back to ->");
});

test("monochrome plots light ink as black on white paper", () => {
  const color = Pdf.svgToPdf(SHEET), mono = text(Pdf.svgToPdf(SHEET, { monochrome: true }));
  assert.match(text(color), /0\.043 0\.192 0\.314 rg/, "blueprint background in color mode");
  assert.match(mono, /^1 1 1 rg 0 0 1190\.551 765\.354 re f$/m, "background panel becomes paper white");
  assert.match(mono, /^0 0 0 RG/m, "bright linework becomes black");
  const gridGray = Number(/^([\d.]+) [\d.]+ [\d.]+ RG [\d.]+ w 0 765\.354 m/m.exec(mono)[1]);
  assert.ok(gridGray > 0.75, `faint grid stays light (${gridGray})`);
});
