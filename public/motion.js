// Works out how a bus gets from one reported position to the next: along its route where possible.
const R = 6371000, RAD = Math.PI / 180;
export const metres = (a, b) => Math.hypot((b[0] - a[0]) * RAD * Math.cos(((a[1] + b[1]) / 2) * RAD), (b[1] - a[1]) * RAD) * R;
export const heading = (a, b) => (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * RAD), b[1] - a[1]) / RAD + 360) % 360;
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export function measure(points) { const d = [0]; for (let i = 1; i < points.length; i++) d.push(d[i - 1] + metres(points[i - 1], points[i])); return { points, d }; }

// Every place where the route passes near p (a route may use the same street twice).
export function near(shape, p, limit) {
  const { points: s, d } = shape, k = Math.cos(p[1] * RAD), hits = [];
  let best = null;
  for (let i = 1; i < s.length; i++) {
    const ax = (s[i - 1][0] - p[0]) * k, ay = s[i - 1][1] - p[1], bx = (s[i][0] - s[i - 1][0]) * k, by = s[i][1] - s[i - 1][1], l = bx * bx + by * by;
    const t = l ? Math.max(0, Math.min(1, -(ax * bx + ay * by) / l)) : 0, off = Math.hypot(ax + bx * t, ay + by * t) * RAD * R;
    if (off <= limit) { if (!best || off < best.off) best = { off, along: d[i - 1] + (d[i] - d[i - 1]) * t }; }
    else if (best) { hits.push(best); best = null; }
  }
  if (best) hits.push(best);
  return hits;
}

function slice({ points, d }, from, to) {
  const at = (x) => { let i = 1; while (i < d.length - 1 && d[i] < x) i++; return mix(points[i - 1], points[i], d[i] > d[i - 1] ? (x - d[i - 1]) / (d[i] - d[i - 1]) : 0); };
  return [at(from), ...points.filter((_, i) => d[i] > from && d[i] < to), at(to)];
}

export function plan(from, to, shapes, limit = 45) {
  const straight = metres(from, to), direct = measure([from, to]);
  if (straight < 15) return direct;
  let best = null;
  for (const s of shapes) for (const a of near(s, from, limit)) for (const b of near(s, to, limit)) {
    const run = b.along - a.along;
    if (run <= 0 || run > straight * 2 + 150) continue; // forwards only, no long way round
    const cost = a.off + b.off + (run - straight) * 0.1;
    if (!best || cost < best.cost) best = { cost, s, a, b };
  }
  return best ? measure([from, ...slice(best.s, best.a.along, best.b.along), to]) : direct;
}

export function along({ points, d }, t) {
  const x = d.at(-1) * Math.max(0, Math.min(1, t));
  let i = 1; while (i < d.length - 1 && d[i] < x) i++;
  const seg = d[i] - d[i - 1];
  return { at: mix(points[i - 1], points[i], seg ? (x - d[i - 1]) / seg : 1), bearing: seg > 1 ? heading(points[i - 1], points[i]) : null };
}
