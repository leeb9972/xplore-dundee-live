// Draws the dot-matrix lettering of the station boards and writes public/fonts/platform.ttf. Usage: node tools/build-font.mjs
// Each letter is a list of columns. In a column, bit 0 is the top dot, bit 6 sits on the line, and bits 7 and 8 hang below it.
import { writeFileSync } from "node:fs";
const G = {
  "0": "3E 41 41 41 3E", "1": "00 42 7F 40 00", "2": "42 61 51 49 46", "3": "22 41 49 49 36", "4": "18 14 12 7F 10", "5": "27 45 45 45 39", "6": "3E 49 49 49 32", "7": "01 71 09 05 03", "8": "36 49 49 49 36", "9": "26 49 49 49 3E",
  A: "7E 09 09 09 7E", B: "7F 49 49 49 36", C: "3E 41 41 41 22", D: "7F 41 41 41 3E", E: "7F 49 49 49 41", F: "7F 09 09 09 01", G: "3E 41 49 49 3A", H: "7F 08 08 08 7F", I: "41 7F 41", J: "30 40 40 40 3F", K: "7F 08 14 22 41", L: "7F 40 40 40 40", M: "7F 02 0C 02 7F", N: "7F 04 08 10 7F", O: "3E 41 41 41 3E", P: "7F 09 09 09 06", Q: "3E 41 51 21 5E", R: "7F 09 19 29 46", S: "26 49 49 49 32", T: "01 01 7F 01 01", U: "3F 40 40 40 3F", V: "1F 20 40 20 1F", W: "3F 40 38 40 3F", X: "63 14 08 14 63", Y: "03 04 78 04 03", Z: "61 51 49 45 43",
  a: "20 54 54 54 78", b: "7F 44 44 44 38", c: "38 44 44 44 28", d: "38 44 44 44 7F", e: "38 54 54 54 18", f: "08 7E 09 01", g: "38 144 144 144 FC", h: "7F 04 04 04 78", i: "7D", j: "100 FD", k: "7F 10 28 44", l: "3F 40", m: "7C 04 78 04 78", n: "7C 04 04 04 78", o: "38 44 44 44 38", p: "1FC 44 44 44 38", q: "38 44 44 44 1FC", r: "7C 08 04 04", s: "48 54 54 54 24", t: "04 3F 44 40", u: "3C 40 40 40 7C", v: "1C 20 40 20 1C", w: "3C 40 30 40 3C", x: "44 28 10 28 44", y: "3C 140 140 140 FC", z: "44 64 54 4C 44",
  " ": "00 00", "!": "5F", '"': "03 00 03", "&": "36 49 56 20 50", "'": "03", "\u2019": "03", "(": "1C 22 41", ")": "41 22 1C", "*": "2A 1C 7F 1C 2A", "+": "08 08 3E 08 08", ",": "80 60", "-": "08 08 08", ".": "40", "/": "60 10 08 04 03", ":": "14", ";": "80 54", "?": "02 01 51 09 06",
};
const CELL = 100, R = 43, dot = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [Math.round(R + R * Math.cos((22.5 - i * 45) * Math.PI / 180)), Math.round(R + R * Math.sin((22.5 - i * 45) * Math.PI / 180))]);
const u16 = (...v) => v.flatMap((x) => [(x >> 8) & 255, x & 255]), u32 = (...v) => v.flatMap((x) => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]), pad = (b, n) => { while (b.length % n) b.push(0); return b; };
// Glyph 0 is an empty box, glyph 1 a single dot. Every letter is a set of copies of that dot.
const chars = Object.keys(G).sort((a, b) => a.codePointAt() - b.codePointAt()), glyphs = [[], [...u16(1, Math.min(...dot.map((p) => p[0])), Math.min(...dot.map((p) => p[1])), Math.max(...dot.map((p) => p[0])), Math.max(...dot.map((p) => p[1])), 7, 0), ...dot.map(() => 1), ...["0", "1"].flatMap((a) => dot.flatMap((p, i) => u16(p[a] - (i ? dot[i - 1][a] : 0))))]], widths = [500, 100], lsb = [0, 3];
let most = 0;
for (const c of chars) {
  const cols = G[c].split(" ").map((h) => parseInt(h, 16)), at = []; cols.forEach((v, x) => { for (let r = 0; r < 9; r++) if (v >> r & 1) at.push([x * CELL + 7, 607 - r * CELL]); });
  widths.push((cols.length + 1) * CELL); most = Math.max(most, at.length);
  if (!at.length) { glyphs.push([]); lsb.push(0); continue; }
  const xs = at.map((p) => p[0]), ys = at.map((p) => p[1]), x0 = Math.min(...xs) + 3; lsb.push(x0);
  // Flags: words, offsets, not scaled; 0x20 says another dot follows.
  glyphs.push([...u16(-1, x0, Math.min(...ys) + 3, Math.max(...xs) + 83, Math.max(...ys) + 83), ...at.flatMap(([x, y], i) => u16(i < at.length - 1 ? 0x23 : 0x03, 1, x, y))]);
}
const n = glyphs.length, loca = [0], glyf = []; for (const g of glyphs) { glyf.push(...pad([...g], 4)); loca.push(glyf.length); }
const segs = []; chars.forEach((c, i) => { const p = c.codePointAt(), s = segs.at(-1); if (s && s[1] === p - 1) s[1] = p; else segs.push([p, p, i + 2 - p]); }); segs.push([0xffff, 0xffff, 1]);
const k = segs.length, e = Math.floor(Math.log2(k)), sub = [...u16(k * 2, 2 ** (e + 1), e, k * 2 - 2 ** (e + 1)), ...segs.flatMap((s) => u16(s[1])), 0, 0, ...segs.flatMap((s) => u16(s[0])), ...segs.flatMap((s) => u16(s[2])), ...segs.flatMap(() => u16(0))];
const names = [[1, "Platform Dots"], [2, "Regular"], [3, "Platform Dots 1"], [4, "Platform Dots"], [5, "Version 1.0"], [6, "PlatformDots-Regular"]].map(([id, s]) => [id, [...s].flatMap((c) => u16(c.charCodeAt()))]); let off = 0;
const T = {
  "OS/2": [...u16(4, 500, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 250, 0), ...Array(10).fill(0), ...u32(1, 0, 0, 0), ...[..."NONE"].map((c) => c.charCodeAt()), ...u16(0x40, 32, 0x2019, 800, -200, 0, 800, 200), ...u32(1, 0), ...u16(500, 700, 0, 32, 1)],
  cmap: [...u16(0, 1, 3, 1), ...u32(12), ...u16(4, sub.length + 6, 0), ...sub],
  glyf, head: [...u32(0x10000, 0x10000, 0, 0x5f0f3cf5), ...u16(3, 1000), ...u32(0, 0, 0, 0), ...u16(0, -200, 700, 700, 0, 8, 2, 1, 0)],
  hhea: [...u32(0x10000), ...u16(800, -200, 0, Math.max(...widths), 0, 0, 700, 1, 0, 0, 0, 0, 0, 0, 0, n)], hmtx: widths.flatMap((w, i) => u16(w, lsb[i])), loca: loca.flatMap((x) => u32(x)),
  maxp: [...u32(0x10000), ...u16(n, 8, 1, most * 8, most, 1, 0, 0, 0, 0, 0, 0, most, 1)],
  name: [...u16(0, names.length, 6 + names.length * 12), ...names.flatMap(([id, s]) => { const r = u16(3, 1, 0x409, id, s.length, off); off += s.length; return r; }), ...names.flatMap(([, s]) => s)],
  post: [...u32(0x30000, 0), ...u16(-100, 50), ...u32(0, 0, 0, 0, 0)],
};
const sum = (b) => { let s = 0; const p = pad([...b], 4); for (let i = 0; i < p.length; i += 4) s = (s + p[i] * 2 ** 24 + (p[i + 1] << 16) + (p[i + 2] << 8) + p[i + 3]) % 2 ** 32; return s; };
const tags = Object.keys(T).sort((a, b) => a < b ? -1 : 1), q = Math.floor(Math.log2(tags.length)), dir = [...u32(0x10000), ...u16(tags.length, 2 ** (q + 4), q, tags.length * 16 - 2 ** (q + 4))], data = []; let headAt = 0;
for (const t of tags) { const at = 12 + tags.length * 16 + data.length; if (t === "head") headAt = at; dir.push(...[...t].map((c) => c.charCodeAt()), ...u32(sum(T[t]), at, T[t].length)); data.push(...pad([...T[t]], 4)); }
const font = [...dir, ...data]; font.splice(headAt + 8, 4, ...u32((0xb1b0afba - sum(font) + 2 ** 32) % 2 ** 32));
writeFileSync(new URL("../public/fonts/platform.ttf", import.meta.url), Buffer.from(font)); console.log(chars.length, "characters,", font.length, "bytes");
