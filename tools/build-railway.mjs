// Turns an OpenStreetMap (Overpass) download into railway.json. Usage: node tools/build-railway.mjs DOWNLOAD
// Download: way[railway=rail][!service] with geometry, and stations and halts with ref:crs, for 55.9,-3.9,57.2,-2.0.
// Glenrothes with Thornton (GLT) had no ref:crs in OpenStreetMap, so its position was added from NaPTAN: 56.162357,-3.143015.
import { readFileSync, writeFileSync } from "node:fs";
const els = JSON.parse(readFileSync(process.argv[2])).elements, K = Math.PI / 180 * 6371000;
const flat = ([x, y]) => [x * K * Math.cos(56.4 * Math.PI / 180), y * K], r5 = (n) => +n.toFixed(5);
const stations = {}; for (const e of els) if (e.type === "node") stations[e.tags["ref:crs"]] ??= { name: e.tags.name, at: [r5(e.lon), r5(e.lat)], on: [] };
const points = [], index = new Map(), lines = [], uses = new Map();
const id = (p) => { const k = p.join(); if (!index.has(k)) index.set(k, points.push(p) - 1); return index.get(k); };
const ways = els.filter((e) => e.type === "way").map((w) => w.geometry.map((g) => [r5(g.lon), r5(g.lat)]));
for (const w of ways) for (const k of new Set(w.map(String))) uses.set(k, (uses.get(k) ?? 0) + 1);
for (const w of ways) {
  // Add a point on every track beside each station, so a train can be placed at its platform.
  const pts = [{ p: w[0], keep: true }];
  for (let i = 1; i < w.length; i++) {
    const a = flat(w[i - 1]), b = flat(w[i]), l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2, add = [];
    for (const [crs, s] of Object.entries(stations)) {
      const c = flat(s.at), t = l2 ? ((c[0] - a[0]) * (b[0] - a[0]) + (c[1] - a[1]) * (b[1] - a[1])) / l2 : 0;
      if (t < 0 || t > 1) continue;
      if (Math.hypot(a[0] + (b[0] - a[0]) * t - c[0], a[1] + (b[1] - a[1]) * t - c[1]) < 60) add.push({ t, crs, p: [r5(w[i - 1][0] + (w[i][0] - w[i - 1][0]) * t), r5(w[i - 1][1] + (w[i][1] - w[i - 1][1]) * t)], keep: true });
    }
    pts.push(...add.sort((x, y) => x.t - y.t), { p: w[i], keep: i === w.length - 1 || uses.get(String(w[i])) > 1 });
  }
  // Drop points that are within 4 metres of a straight line.
  const out = [pts[0]]; let from = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = flat(pts[from].p), b = flat(pts[i].p), d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const bent = pts.slice(from + 1, i).some(({ p }) => { const c = flat(p); return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / d > 4; });
    if (bent) { out.push(pts[i - 1]); from = i - 1; }
    if (pts[i].keep) { out.push(pts[i]); from = i; }
  }
  const ids = out.map((o) => { const n = id(o.p); if (o.crs && !stations[o.crs].on.includes(n)) stations[o.crs].on.push(n); return n; }).filter((n, i, a) => n !== a[i - 1]);
  if (ids.length > 1) lines.push(ids);
}
writeFileSync(new URL("../railway.json", import.meta.url), JSON.stringify({ source: "© OpenStreetMap contributors, ODbL", stations, points, lines }));
console.log("points", points.length, "lines", lines.length, "stations", Object.keys(stations).length, "off track:", Object.entries(stations).filter(([, s]) => !s.on.length).map(([c]) => c).join(" ") || "none");
