// Turns the downloads into railway.json (track and stations) and public/outline.json (the simple outline for the national map).
// Usage: node tools/build-railway.mjs FOLDER   (after download-railway.mjs)
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const dir = process.argv[2], M = 111195, flat = ([x, y]) => [x * M * Math.cos(y * Math.PI / 180), y * M], r5 = (n) => Math.round(n * 1e5);
// National Grid to longitude and latitude, good to about 5 metres (Ordnance Survey's published formulas).
function fromGrid(E, N) {
  const { sin, cos, tan, sqrt, atan2, PI } = Math, a = 6377563.396, b = 6356256.909, F = 0.9996012717, p0 = 49 * PI / 180, e2 = 1 - b * b / (a * a), n = (a - b) / (a + b);
  const arc = (p) => b * F * ((1 + n + 1.25 * n ** 2 + 1.25 * n ** 3) * (p - p0) - (3 * n + 3 * n ** 2 + 21 / 8 * n ** 3) * sin(p - p0) * cos(p + p0) + 15 / 8 * (n ** 2 + n ** 3) * sin(2 * (p - p0)) * cos(2 * (p + p0)) - 35 / 24 * n ** 3 * sin(3 * (p - p0)) * cos(3 * (p + p0)));
  let p = p0; for (let i = 0; i < 20; i++) p += (N + 100000 - arc(p)) / (a * F);
  const s2 = sin(p) ** 2, v = a * F / sqrt(1 - e2 * s2), r = a * F * (1 - e2) / (1 - e2 * s2) ** 1.5, h = v / r - 1, t = tan(p), c = 1 / cos(p), d = E - 400000;
  const la = p - t / (2 * r * v) * d ** 2 + t / (24 * r * v ** 3) * (5 + 3 * t ** 2 + h - 9 * t ** 2 * h) * d ** 4, lo = -2 * PI / 180 + c / v * d - c / (6 * v ** 3) * (v / r + 2 * t ** 2) * d ** 3 + c / (120 * v ** 5) * (5 + 28 * t ** 2 + 24 * t ** 4) * d ** 5;
  const u = a / sqrt(1 - e2 * sin(la) ** 2), x = u * cos(la) * cos(lo), y = u * cos(la) * sin(lo), z = u * (1 - e2) * sin(la), q = PI / 648000, k = 1 - 20.4894e-6, rx = 0.1502 * q, ry = 0.247 * q, rz = 0.8421 * q;
  const X = 446.448 + k * x - rz * y + ry * z, Y = -125.157 + rz * x + k * y - rx * z, Z = 542.06 - ry * x + rx * y + k * z, w2 = 0.00669438, R = sqrt(X * X + Y * Y);
  let l = atan2(Z, R * (1 - w2)); for (let i = 0; i < 5; i++) l = atan2(Z + w2 * 6378137 / sqrt(1 - w2 * sin(l) ** 2) * sin(l), R);
  return [atan2(Y, X) * 180 / PI, l * 180 / PI];
}
// ---------- stations: NaPTAN, keyed by the railway's own location code ----------
const rows = readFileSync(`${dir}/naptan.csv`, "utf8").split(/\r?\n/), cells = (l) => [...l.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => m[1] ?? m[2]), cols = cells(rows[0]), col = (n) => cols.indexOf(n);
const stations = {}, grid = new Map(), cell = (x, y) => `${Math.floor(x * 100)},${Math.floor(y * 100)}`;
for (const l of rows.slice(1)) {
  const c = cells(l), code = c[0]?.replace(/^9100/, ""), os = [+c[col("Easting")], +c[col("Northing")]];
  let x = +c[col("Longitude")], y = +c[col("Latitude")]; if (!x && os[0]) [x, y] = fromGrid(...os);
  if (!code || !x || !y || /^(inactive|del)/i.test(c[col("Status")] ?? "")) continue;
  const s = { name: c[col("CommonName")].replace(/ (Rail(way)? )?Station$/i, "").trim(), at: [x, y], on: [], far: null };
  stations[code] = s; const k = cell(x, y); (grid.get(k) ?? grid.set(k, []).get(k)).push(s);
}
const near = (x, y) => { const out = []; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) out.push(...(grid.get(cell(x + i / 100, y + j / 100)) ?? [])); return out; };
// ---------- track ----------
const ways = new Map();
for (const f of readdirSync(dir)) if (/^rail-.*json$/.test(f)) for (const w of JSON.parse(readFileSync(`${dir}/${f}`)).elements) if (!/industrial|military|tourism|test|leisure/.test(w.tags?.usage ?? "")) ways.set(w.id, { main: /main|branch/.test(w.tags?.usage ?? "") || !!w.tags?.maxspeed, p: w.geometry.map((g) => [g.lon, g.lat]) });
const uses = new Map(); for (const { p } of ways.values()) for (const k of new Set(p.map(String))) uses.set(k, (uses.get(k) ?? 0) + 1);
const lines = [], outline = [];
for (const { p: w, main } of ways.values()) {
  const pts = [{ p: w[0], keep: true }];
  for (let i = 1; i < w.length; i++) {
    const a = flat(w[i - 1]), b = flat(w[i]), l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2, add = [];
    const n = Math.ceil(Math.sqrt(l2) / 800) + 1, todo = new Set(); for (let k = 0; k <= n; k++) for (const s of near(w[i - 1][0] + (w[i][0] - w[i - 1][0]) * k / n, w[i - 1][1] + (w[i][1] - w[i - 1][1]) * k / n)) todo.add(s);
    // A point on every track beside each station, so a train can be placed at its platform.
    for (const s of todo) {
      const c = [s.at[0] * M * Math.cos(w[i - 1][1] * Math.PI / 180), s.at[1] * M], t = l2 ? Math.max(0, Math.min(1, ((c[0] - a[0]) * (b[0] - a[0]) + (c[1] - a[1]) * (b[1] - a[1])) / l2)) : 0;
      const d = Math.hypot(a[0] + (b[0] - a[0]) * t - c[0], a[1] + (b[1] - a[1]) * t - c[1]), p = [w[i - 1][0] + (w[i][0] - w[i - 1][0]) * t, w[i - 1][1] + (w[i][1] - w[i - 1][1]) * t];
      if (d < 160 || (d < 600 && d < (s.far?.d ?? Infinity))) { const e = { t, p, d, s, keep: true }; add.push(e); if (d >= 160) s.far = e; else s.on.push(e); }
    }
    pts.push(...add.sort((x, y) => x.t - y.t), { p: w[i], keep: i === w.length - 1 || uses.get(String(w[i])) > 1 });
  }
  const out = [pts[0]]; let from = 0; // drop points within 5 metres of a straight line
  for (let i = 1; i < pts.length; i++) {
    const a = flat(pts[from].p), b = flat(pts[i].p), d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    if (pts.slice(from + 1, i).some(({ p }) => { const c = flat(p); return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / d > 5; })) { out.push(pts[i - 1]); from = i - 1; }
    if (pts[i].keep) { out.push(pts[i]); from = i; }
  }
  const ints = out.map((o) => o.p.map(r5)).filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
  if (ints.length > 1) { lines.push(ints.flatMap((p, i) => i ? [p[0] - ints[i - 1][0], p[1] - ints[i - 1][1]] : p)); if (main) outline.push(ints); }
}
const codes = {}; let lost = 0;
for (const [c, s] of Object.entries(stations)) { const on = s.on.length ? s.on : s.far ? [s.far] : []; if (!on.length) lost++; else codes[c] = [s.name, r5(s.at[0]), r5(s.at[1]), [...new Set(on.map((e) => e.p.map(r5).join()))].flatMap((k) => k.split(",").map(Number))]; }
writeFileSync(new URL("../railway.json", import.meta.url), JSON.stringify({ source: "Track © OpenStreetMap contributors, ODbL. Stations: NaPTAN, OGL v3.0", stations: codes, lines }));
// ---------- outline: parallel tracks merged on a grid of about 300 metres ----------
const G = [500, 300], links = new Map(), link = (a, b) => (links.get(a) ?? links.set(a, new Set()).get(a)).add(b);
for (const l of outline) { let last = null; for (let i = 1; i < l.length; i++) { const n = Math.max(1, Math.ceil(Math.max(Math.abs(l[i][0] - l[i - 1][0]) / G[0], Math.abs(l[i][1] - l[i - 1][1]) / G[1]) * 2)); for (let k = i > 1 ? 1 : 0; k <= n; k++) { const c = [0, 1].map((d) => Math.round((l[i - 1][d] + (l[i][d] - l[i - 1][d]) * k / n) / G[d])).join(); if (last && last !== c) { link(last, c); link(c, last); } last = c; } } }
const done = new Set(), edge = (a, b) => a < b ? a + "|" + b : b + "|" + a, paths = [];
const walk = (a, b) => { const p = [a]; for (;;) { done.add(edge(a, b)); p.push(b); const on = [...links.get(b)].filter((c) => !done.has(edge(b, c))); if (links.get(b).size !== 2 || !on.length) break; a = b; b = on[0]; } paths.push(p); };
for (const pass of [1, 2]) for (const [a, to] of links) if (pass === 2 || to.size !== 2) for (const b of to) if (!done.has(edge(a, b))) walk(a, b);
const thin = (p) => { if (p.length < 3) return p; let far = 0, at = 0; const a = p[0], z = p.at(-1), d = Math.hypot(z[0] - a[0], z[1] - a[1]); for (let i = 1; i < p.length - 1; i++) { const e = d ? Math.abs((z[0] - a[0]) * (p[i][1] - a[1]) - (z[1] - a[1]) * (p[i][0] - a[0])) / d : Math.hypot(p[i][0] - a[0], p[i][1] - a[1]); if (e > far) { far = e; at = i; } } return far > 0.003 ? [...thin(p.slice(0, at + 1)), ...thin(p.slice(at)).slice(1)] : [a, z]; };
const out = paths.filter((p) => p.length > 3).map((p) => thin(p.map((c) => c.split(",").map((v, d) => +(v * G[d] / 1e5).toFixed(4)))));
writeFileSync(new URL("../public/outline.json", import.meta.url), JSON.stringify({ type: "Feature", properties: { source: "© OpenStreetMap contributors, ODbL" }, geometry: { type: "MultiLineString", coordinates: out } }));
console.log("ways", ways.size, "points", lines.reduce((n, l) => n + l.length / 2, 0), "stations", Object.keys(codes).length, "without track", lost, "outline", out.length, out.reduce((n, p) => n + p.length, 0));
