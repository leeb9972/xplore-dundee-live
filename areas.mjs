// Which council area a point is in. Outlines: Office for National Statistics (see README).
import { readFileSync } from "node:fs";
const AREAS = JSON.parse(readFileSync(new URL("./areas.json", import.meta.url)));
// The outlines stop at the coast and are slightly rounded off, so allow a margin and add the Tay with its bridge.
const MARGIN = 700, TAY = [-3.02, 56.425, -2.86, 56.47], K = Math.PI / 180 * 6371000;
function inside(ring, [x, y]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i], [c, d] = ring[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) hit = !hit;
  }
  return hit;
}
function distance(ring, [x, y]) {
  const k = Math.cos(y * Math.PI / 180); let best = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const ax = (ring[i - 1][0] - x) * k, ay = ring[i - 1][1] - y, bx = (ring[i][0] - ring[i - 1][0]) * k, by = ring[i][1] - ring[i - 1][1], l = bx * bx + by * by;
    const t = l ? Math.max(0, Math.min(1, -(ax * bx + ay * by) / l)) : 0;
    best = Math.min(best, Math.hypot(ax + bx * t, ay + by * t));
  }
  return best * K;
}
export function areaOf(p) {
  for (const n in AREAS) if (AREAS[n].some((r) => inside(r, p))) return n;
  let best = null, d = MARGIN;
  for (const n in AREAS) for (const r of AREAS[n]) { const m = distance(r, p); if (m < d) { d = m; best = n; } }
  if (best) return best;
  return p[0] > TAY[0] && p[0] < TAY[2] && p[1] > TAY[1] && p[1] < TAY[3] ? "dundee" : null;
}
