"use strict";
// Writes a tiny PSD for the tests: paper, and a group holding a masked,
// multiplied red layer and a hidden, half-strength blue one.
function samplePsd() {
  const text = s => [...s].map(c => c.charCodeAt(0)), u16 = n => [n >> 8 & 255, n & 255], u32 = n => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255], block = b => [...u32(b.length), ...b];
  const run = (value, n) => [257 - n, value]; // PackBits
  const plane = (value, w, h) => [0, 1, ...Array(h).fill(u16(2)).flat(), ...Array(h).fill(run(value, w)).flat()], raw = values => [0, 0, ...values];
  const tag = (key, data) => [...text("8BIM"), ...text(key), ...block(data), ...(data.length % 2 ? [0] : [])];
  const layer = ({ name, box: [t, l, b, r] = [0, 0, 0, 0], color, alpha = 255, blend = "norm", opacity = 255, hidden = false, mask, section }) => {
    const w = r - l, h = b - t, channels = color ? [[-1, plane(alpha, w, h)], ...color.map((v, i) => [i, plane(v, w, h)])] : [[-1, [0, 0]], [0, [0, 0]], [1, [0, 0]], [2, [0, 0]]];
    if (mask) channels.push([-2, raw(mask.data)]);
    const short = name.replace(/[^\x20-\x7e]/g, "?"), pascal = [short.length, ...text(short)]; while (pascal.length % 4) pascal.push(0);
    const wide = [...u32(name.length), ...[...name].flatMap(c => u16(c.charCodeAt(0)))];
    const extra = [...block(mask ? [...mask.box.flatMap(u32), 255, 0, 0, 0] : []), ...block([]), ...pascal, ...tag("luni", wide), ...(section ? tag("lsct", [...u32(section), ...text("8BIMpass")]) : [])];
    return { head: [...[t, l, b, r].flatMap(u32), ...u16(channels.length), ...channels.flatMap(([id, d]) => [...u16(id & 65535), ...u32(d.length)]), ...text("8BIM"), ...text(blend), opacity, 0, hidden ? 2 : 0, 0, ...block(extra)], data: channels.flatMap(([, d]) => d) };
  };
  const rows = [
    layer({ name: "Paper", box: [0, 0, 6, 8], color: [250, 240, 230] }), layer({ name: "</Layer group>", section: 3 }),
    layer({ name: "Red ✓", box: [1, 2, 4, 6], color: [220, 20, 30], alpha: 200, blend: "mul ", mask: { box: [1, 2, 3, 5], data: [0, 0, 0, 255, 255, 255] } }),
    layer({ name: "Blue", box: [2, 1, 5, 7], color: [20, 40, 220], opacity: 128, hidden: true }), layer({ name: "Parts", section: 1 })
  ];
  const info = [...u16(rows.length), ...rows.flatMap(r => r.head), ...rows.flatMap(r => r.data)]; if (info.length % 2) info.push(0);
  return Uint8Array.from([...text("8BPS"), ...u16(1), 0, 0, 0, 0, 0, 0, ...u16(3), ...u32(6), ...u32(8), ...u16(8), ...u16(3), ...u32(0), ...u32(0), ...block([...block(info), ...u32(0)]), 0, 1, ...Array(18).fill(u16(2)).flat(), ...[250, 240, 230].flatMap(v => Array(6).fill(run(v, 8)).flat())]);
}
module.exports = { samplePsd };
