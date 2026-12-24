// Writes public/railway-lines.json, the railway drawn on the map. Run after build-railway.mjs: node tools/build-lines.mjs
import { writeFileSync } from "node:fs";
import { track } from "../trains.mjs";
// Passenger lines in and just beyond Dundee, Fife and Angus, station by station.
const ROUTES = ["DAM NQU INK DAG AUR BTS KGH KDY MNC LDY SPF CUP LEU DEE BYF BSI MON BYL GOF CAN ARB MTS LAU", "INK ROS DFE DFL COW LCG CDD GLT KDY", "LDY PTH", "DEE ING PTH", "GLT CBX LEV"];
const seen = new Set(), lines = [];
for (const r of ROUTES) {
  const c = r.split(" "), pts = c.slice(1).flatMap((b, i) => track(c[i], b).pts.slice(i ? 1 : 0));
  let run = [];
  // Draw shared track once, so two sets of dots never overlap.
  for (let i = 1; i < pts.length; i++) {
    const k = [String(pts[i - 1]), String(pts[i])].sort().join("|");
    if (seen.has(k) || String(pts[i - 1]) === String(pts[i])) { if (run.length > 1) lines.push(run); run = []; continue; }
    seen.add(k); if (!run.length) run.push(pts[i - 1]); run.push(pts[i]);
  }
  if (run.length > 1) lines.push(run);
}
writeFileSync(new URL("../public/railway-lines.json", import.meta.url), JSON.stringify({ type: "Feature", properties: { source: "© OpenStreetMap contributors, ODbL" }, geometry: { type: "MultiLineString", coordinates: lines } }));
console.log("lines", lines.length, "points", lines.map((l) => l.length).join());
