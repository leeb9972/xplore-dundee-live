// Writes public/stops.json, every bus stop with a service in Dundee (640), Angus (649) and Fife (650), from NaPTAN. Usage: node tools/build-stops.mjs FILE
// NaPTAN keeps stops that no bus uses any more, so those bustimes.org lists no service for are left out. Run it again when timetables change.
// Get FILE from https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=csv&atcoAreaCodes=640,649,650
import { readFileSync, writeFileSync } from "node:fs";
import { areaOf } from "../areas.mjs";
function cells(line) { const out = []; let c = "", q = false; for (let i = 0; i < line.length; i++) { const h = line[i]; if (q) { if (h !== '"') c += h; else if (line[i + 1] === '"') { c += h; i++; } else q = false; } else if (h === '"') q = true; else if (h === ",") { out.push(c); c = ""; } else c += h; } return [...out, c].map((s) => s.trim()); }
// Angus gives only Ordnance Survey grid references. This turns one into longitude and latitude, to within about five metres.
function fromGrid(E, N) {
  const { sin, cos, tan, sqrt, atan2, PI } = Math, a = 6377563.396 * 0.9996012717, b = 6356256.909 * 0.9996012717, F = 0.9996012717, e2 = 1 - (b * b) / (a * a), n = (a - b) / (a + b), p0 = 49 * PI / 180;
  let p = p0, M = 0;
  do { p += (N + 100000 - M) / a; const d = p - p0, s = p + p0; M = b * ((1 + n + 1.25 * n ** 2 + 1.25 * n ** 3) * d - (3 * n + 3 * n ** 2 + 2.625 * n ** 3) * sin(d) * cos(s) + 1.875 * (n ** 2 + n ** 3) * sin(2 * d) * cos(2 * s) - 35 / 24 * n ** 3 * sin(3 * d) * cos(3 * s)); } while (Math.abs(N + 100000 - M) > 1e-5);
  const v = a / sqrt(1 - e2 * sin(p) ** 2), r = v * (1 - e2) / (1 - e2 * sin(p) ** 2), h = v / r - 1, t = tan(p), x = E - 400000, c = 1 / cos(p);
  const lat = p - t / (2 * r * v) * x ** 2 + t / (24 * r * v ** 3) * (5 + 3 * t ** 2 + h - 9 * t ** 2 * h) * x ** 4, lon = -2 * PI / 180 + c / v * x - c / (6 * v ** 3) * (v / r + 2 * t ** 2) * x ** 3 + c / (120 * v ** 5) * (5 + 28 * t ** 2 + 24 * t ** 4) * x ** 5;
  // Move from the OSGB36 datum to WGS84.
  const A = a / F, B = b / F, q = 1 - (B * B) / (A * A), V = A / sqrt(1 - q * sin(lat) ** 2), X = V * cos(lat) * cos(lon), Y = V * cos(lat) * sin(lon), Z = (1 - q) * V * sin(lat), k = 1 - 20.4894e-6, [rx, ry, rz] = [0.1502, 0.247, 0.8421].map((w) => w / 3600 * PI / 180);
  const X2 = 446.448 + k * X - rz * Y + ry * Z, Y2 = -125.157 + rz * X + k * Y - rx * Z, Z2 = 542.06 - ry * X + rx * Y + k * Z, w2 = 0.00669437999014, R = Math.hypot(X2, Y2);
  let l = atan2(Z2, R * (1 - w2)); for (let i = 0; i < 6; i++) l = atan2(Z2 + w2 * 6378137 / sqrt(1 - w2 * sin(l) ** 2) * sin(l), R);
  return [atan2(Y2, X2) * 180 / PI, l * 180 / PI];
}
const [head, ...rows] = readFileSync(process.argv[2], "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).map(cells), out = []; let worst = 0;
for (const r of rows) {
  const s = Object.fromEntries(head.map((h, i) => [h, r[i]])), grid = fromGrid(+s.Easting, +s.Northing), [x, y] = s.Longitude ? [+s.Longitude, +s.Latitude] : grid;
  if (s.Longitude) worst = Math.max(worst, Math.hypot((x - grid[0]) * 61500, (y - grid[1]) * 111300));
  if (s.Status !== "active" || !["BCT", "BCS"].includes(s.StopType) || !x || !y || !areaOf([x, y])) continue;
  // "Stop 2" or "Stance 4" tells stops apart. Notes such as "at", "opp" and "NE Bound" are covered by the direction.
  const n = /^(stop|stance|bay|stand)\s*\w+$/i.test(s.Indicator) ? ` (${s.Indicator})` : "";
  out.push([s.ATCOCode, s.CommonName + n, s.LocalityName, /^[NESW]{1,2}$/.test(s.Bearing) ? s.Bearing : "", Math.round(x * 1e5), Math.round(y * 1e5)]);
}
// bustimes.org answers for a small area at a time: ask for each one that has stops in it, one after another.
const served = new Set(), W = 0.3, H = 0.17;
for (const box of new Set(out.map((s) => `${Math.floor(s[4] / 1e5 / W)} ${Math.floor(s[5] / 1e5 / H)}`))) {
  const [x, y] = box.split(" ").map(Number), r = await fetch(`https://bustimes.org/stops.json?ymin=${(y * H).toFixed(3)}&ymax=${((y + 1) * H).toFixed(3)}&xmin=${(x * W).toFixed(3)}&xmax=${((x + 1) * W).toFixed(3)}`);
  if (!r.ok) throw new Error(`bustimes.org answered ${r.status}`);
  for (const f of (await r.json()).features) if (f.properties.services?.length) served.add(f.properties.url.split("/").pop());
}
const all = out.length; out.splice(0, all, ...out.filter((s) => served.has(s[0])));
out.sort((a, b) => a[0] < b[0] ? -1 : 1);
writeFileSync(new URL("../public/stops.json", import.meta.url), JSON.stringify(out)); console.log(out.length, "stops with a service, of", all, "listed. Converted grid references are at most", worst.toFixed(1), "m from the positions given");
