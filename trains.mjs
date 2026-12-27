// Live trains across Great Britain from Network Rail's open data feeds.
// The feed says when a train passes a reporting point and how late it is. The day's timetable says where it goes next.
// Together they give an estimated position along the track, never past the next place the train has yet to report from.
// A second feed says when a train passes each signal. Where the signal's position is known (signals.mjs), it corrects the estimate.
import { readFileSync } from "node:fs";
import net from "node:net";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { createGunzip, gunzipSync } from "node:zlib";
import { Signals, metres } from "./signals.mjs";

const HOST = "publicdatafeeds.networkrail.co.uk", DAY = 86400;
const COMPANIES = { SR: "ScotRail", GR: "LNER", XC: "CrossCountry", CS: "Caledonian Sleeper", LD: "Lumo", VT: "Avanti West Coast", GW: "Great Western Railway", SW: "South Western Railway", SE: "Southeastern", SN: "Southern", TL: "Thameslink", GX: "Gatwick Express", GN: "Great Northern", LE: "Greater Anglia", LO: "London Overground", XR: "Elizabeth line", CC: "c2c", CH: "Chiltern Railways", EM: "East Midlands Railway", LM: "West Midlands Trains", NT: "Northern", TP: "TransPennine Express", AW: "Transport for Wales", ME: "Merseyrail", HT: "Hull Trains", GC: "Grand Central", HX: "Heathrow Express", IL: "Island Line", LT: "London Underground", TW: "Tyne and Wear Metro", SJ: "South Yorkshire Supertram", ES: "Eurostar", WR: "West Coast Railways", NY: "North Yorkshire Moors Railway", LS: "Locomotive Services", LF: "Grand Union Trains", TY: "Vintage Trains" };

// ---------- track ----------
// Coordinates are whole numbers, in hundred-thousandths of a degree.
function loadRailway() {
  const j = JSON.parse(readFileSync(new URL("./railway.json", import.meta.url))), ids = new Map(), xs = [], ys = [], from = [], to = [];
  const id = (x, y) => { const k = (x + 2e6) * 1e8 + y; let n = ids.get(k); if (n === undefined) { ids.set(k, (n = xs.length)); xs.push(x); ys.push(y); } return n; };
  for (const l of j.lines) { let x = l[0], y = l[1], a = id(x, y); for (let i = 2; i < l.length; i += 2) { const b = id((x += l[i]), (y += l[i + 1])); from.push(a, b); to.push(b, a); a = b; } }
  // Neighbours of point n are next[start[n]] to next[start[n + 1] - 1].
  const start = new Uint32Array(xs.length + 1), next = new Uint32Array(from.length); for (const a of from) start[a + 1]++;
  for (let i = 0; i < xs.length; i++) start[i + 1] += start[i];
  const fill = start.slice(); from.forEach((a, i) => { next[fill[a]++] = to[i]; });
  const stations = {}; for (const [c, [name, x, y, on]] of Object.entries(j.stations)) { const s = (stations[c] = { name, at: [x / 1e5, y / 1e5], on: [] }); for (let i = 0; i < on.length; i += 2) s.on.push(id(on[i], on[i + 1])); }
  return { xs: Int32Array.from(xs), ys: Int32Array.from(ys), start, next, stations, dist: new Float64Array(xs.length), back: new Int32Array(xs.length), mark: new Uint32Array(xs.length), shut: new Uint32Array(xs.length), turn: 0 };
}
const RAIL = loadRailway(), tracks = new Map(), point = (n) => [RAIL.xs[n] / 1e5, RAIL.ys[n] / 1e5];
export const station = (code) => RAIL.stations[code];
// The shortest way along the rails between two stations, as points with the distance covered so far.
export function track(a, b) {
  const key = a + " " + b, hit = tracks.get(key);
  if (hit) return hit;
  const A = RAIL.stations[a], B = RAIL.stations[b], { dist, back, mark, shut, start, next } = RAIL, turn = ++RAIL.turn, straight = metres(A.at, B.at), most = 2.5 * straight + 3000, goal = new Set(B.on), heap = [];
  const push = (e) => { let i = heap.push(e) - 1; while (i && heap[(i - 1) >> 1][0] > e[0]) { heap[i] = heap[(i - 1) >> 1]; i = (i - 1) >> 1; } heap[i] = e; };
  const pop = () => { const top = heap[0], e = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= e[0]) break; heap[i] = heap[c]; i = c; } heap[i] = e; } return top; };
  const left = (n) => Math.max(0, metres(point(n), B.at) - 700); // always an underestimate, so the first arrival is the shortest
  for (const n of A.on) { mark[n] = turn; dist[n] = 0; back[n] = -1; push([left(n), n]); }
  let end = -1;
  while (heap.length) {
    const [, n] = pop();
    if (shut[n] === turn) continue;
    shut[n] = turn;
    if (goal.has(n)) { end = n; break; }
    const p = point(n);
    for (let i = start[n]; i < start[n + 1]; i++) { const m = next[i], d = dist[n] + metres(p, point(m)); if ((mark[m] !== turn || d < dist[m]) && d < most) { mark[m] = turn; dist[m] = d; back[m] = n; push([d + left(m), m]); } }
  }
  let pts = [A.at, B.at];
  if (end >= 0) { pts = []; for (let n = end; n >= 0; n = back[n]) pts.unshift(point(n)); }
  let sum = 0; const out = { pts, at: pts.map((p, i) => sum += i ? metres(pts[i - 1], p) : 0), found: end >= 0 };
  if (tracks.size > 20000) tracks.delete(tracks.keys().next().value);
  tracks.set(key, out);
  return out;
}
export function place(t, share) {
  const want = t.at.at(-1) * Math.min(1, Math.max(0, share)); let lo = 1, hi = Math.max(1, t.at.length - 1);
  while (lo < hi) { const m = (lo + hi) >> 1; if (t.at[m] < want) lo = m + 1; else hi = m; }
  const a = t.pts[lo - 1], b = t.pts[lo] ?? a, k = (want - t.at[lo - 1]) / ((t.at[lo] - t.at[lo - 1]) || 1);
  const bearing = (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360;
  return { at: [+(a[0] + (b[0] - a[0]) * k).toFixed(5), +(a[1] + (b[1] - a[1]) * k).toFixed(5)], bearing: Math.round(bearing) };
}

// The nearest point of the track to p: how far off it is, and what share of the way along.
export function nearest(t, p) {
  let off = Infinity, dist = 0; const kx = Math.cos(p[1] * Math.PI / 180) * 111195, ky = 111195;
  for (let i = 1; i < t.pts.length; i++) {
    const ax = (t.pts[i - 1][0] - p[0]) * kx, ay = (t.pts[i - 1][1] - p[1]) * ky, dx = (t.pts[i][0] - p[0]) * kx - ax, dy = (t.pts[i][1] - p[1]) * ky - ay, l2 = dx * dx + dy * dy;
    const k = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0, d = Math.hypot(ax + dx * k, ay + dy * k);
    if (d < off) { off = d; dist = t.at[i - 1] + (t.at[i] - t.at[i - 1]) * k; }
  }
  return { off, share: dist / (t.at.at(-1) || 1) };
}

// ---------- timetable ----------
const title = (s) => s.trim().toLowerCase().replace(/(^|[\s(.-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
// Some stations have a second code, such as the Elizabeth line's part of Whitechapel. Those are matched by name.
const plain = (s) => s.toLowerCase().replace(/&/g, "and").replace(/\b(el|ell|elizabeth line|xr|crossrail|rail|london)\b|\(.*?\)|[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
const byName = new Map(); for (const [c, s] of Object.entries(RAIL.stations)) { const k = plain(s.name); const o = byName.get(k); byName.set(k, o === undefined ? c : o && metres(RAIL.stations[o].at, s.at) < 1500 ? o : null); }
// Every place in the timetable, numbered. Sidings and junctions that share a station's number use that station's position.
export function parsePlaces(corpus) {
  const list = [], index = new Map(), byStanox = new Map();
  for (const c of corpus) { const t = c.TIPLOC?.trim(), s = c.STANOX?.trim(); if (t && s && RAIL.stations[t] && !byStanox.has(s)) byStanox.set(s, t); }
  for (const c of corpus) {
    const t = c.TIPLOC?.trim(), s = c.STANOX?.trim() || null; if (!t) continue;
    const at = RAIL.stations[t] ? t : byStanox.get(s) ?? (/ (EL|ELL|XR|CROSSRAIL|ELIZABETH LINE)\b/.test(c.NLCDESC ?? "") ? byName.get(plain(c.NLCDESC)) : null) ?? null;
    index.set(t, list.push({ name: at ? RAIL.stations[at].name : title(c.NLCDESC?.trim() || t), stanox: s, at }) - 1);
  }
  return { list, index, platforms: [""] };
}
const find = (places, t) => { let n = places.index.get(t); if (n === undefined) places.index.set(t, (n = places.list.push({ name: RAIL.stations[t]?.name ?? title(t), stanox: null, at: RAIL.stations[t] ? t : null }) - 1)); return n; };
const secs = (s) => s?.trim() ? (+s.slice(0, 2) * 60 + +s.slice(2, 4)) * 60 + (s[4] === "H" ? 30 : 0) : null;
const kindOf = (c) => /^[OX]/.test(c) ? "passenger" : /^E[A-Z]/.test(c) ? "empty" : /^B[RSY]/.test(c) ? "bus" : /^S/.test(c) ? null : "freight"; // null: ships. Buses are only used on station boards.
export function parseSchedule(line, places) {
  const s = JSON.parse(line).JsonScheduleV1;
  if (!s) return null;
  const g = s.schedule_segment ?? {}, kind = kindOf(g.CIF_train_category?.trim() ?? ""), base = { uid: s.CIF_train_uid.trim(), stp: s.CIF_stp_indicator, from: s.schedule_start_date, to: s.schedule_end_date, days: s.schedule_days_runs };
  if (!g.schedule_location || !kind) return base;
  // Four numbers a call: place, arrival, departure, and 2 if the public can use it, 1 if it only halts, 0 if it passes.
  const calls = new Int32Array(g.schedule_location.length * 4); let add = 0, last = 0;
  // Three more a call for passenger trains: public arrival and departure, in minutes after midnight (-1 for none), and platform.
  const pub = kind === "passenger" || kind === "bus" ? new Int16Array(g.schedule_location.length * 3) : null, minute = (t) => t?.trim() ? +t.slice(0, 2) * 60 + +t.slice(2, 4) : -1;
  const platform = (p) => { p = p?.trim() ?? ""; let i = places.platforms.indexOf(p); if (i < 0) i = places.platforms.push(p) - 1; return i; };
  const next = (t) => { if (t === null) return null; if (t + add < last - DAY / 2) add += DAY; return last = t + add; };
  g.schedule_location.forEach((l, i) => { const arr = next(secs(l.arrival ?? l.pass)), dep = next(secs(l.departure ?? l.pass)); calls.set([find(places, l.tiploc_code), arr ?? dep ?? last, dep ?? arr ?? last, l.public_arrival || l.public_departure ? 2 : l.pass ? 0 : 1], i * 4); pub?.set([minute(l.public_arrival), minute(l.public_departure), platform(l.platform)], i * 3); });
  return { ...base, head: g.signalling_id ?? "", kind, op: kind === "freight" ? "Freight" : COMPANIES[s.atoc_code] ?? "Other operators", calls, pub };
}
export function timetable(list, places) {
  const uids = new Map(), heads = new Map(), used = new Set(list.filter((s) => s.calls).map((s) => s.uid)), add = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  for (const s of list) if (used.has(s.uid)) { add(uids, s.uid, s); if (s.calls && s.kind !== "bus") add(heads, s.head, s); }
  return { uids, heads, places: places.list, platforms: places.platforms, ...boards(list, places.list) };
}
// Stations with public trains, and for each one where to find its calls. A station can have more than one code, so those are joined.
function boards(list, places) {
  const group = new Int32Array(places.length).fill(-1), stations = [], names = new Map(), rows = [];
  const find = (n) => {
    const { at } = places[n]; if (!at) return -2;
    const s = RAIL.stations[at], k = plain(s.name), like = names.get(k) ?? names.set(k, []).get(k); let g = like.find((i) => stations[i].code === at || metres(stations[i].at, s.at) < 1500);
    if (g === undefined) { g = stations.push({ code: at, name: s.name, at: s.at }) - 1; rows.push([]); like.push(g); }
    return g;
  };
  list.forEach((s, i) => { if (s.pub) for (let c = 0; c * 4 < s.calls.length; c++) if (s.calls[c * 4 + 3] === 2) { const n = s.calls[c * 4]; if (group[n] === -1) group[n] = find(n); if (group[n] >= 0) rows[group[n]].push(i, c); } });
  return { stations, rows: rows.map((r) => Int32Array.from(r)), codes: new Map(places.flatMap((p, n) => group[n] >= 0 ? [[p.at, group[n]]] : [])), list };
}
const near = (minutes, sec) => { let t = minutes * 60; while (t < sec - DAY / 2) t += DAY; return t; }; // a public time, on the same day as the working one
const weekday = (date) => (new Date(date + "T12:00:00Z").getUTCDay() + 6) % 7, onDate = (s, date) => s.from <= date && date <= s.to && s.days?.[weekday(date)] === "1";
// A date can have a base timetable, a change to it and a cancellation. The first of C, N, O, P applies.
const runs = (s, date, table) => onDate(s, date) && !table.uids.get(s.uid).some((x) => x !== s && x.stp < s.stp && onDate(x, date));
// The timetable is in local time, so work in seconds since local midnight.
const clock = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "medium" });
export function local(ms) { const [date, t] = clock.format(ms).split(" "), [h, m, s] = t.split(":").map(Number); return { date, sec: h * 3600 + m * 60 + s }; }
const shiftDate = (date, days) => new Date(Date.parse(date + "T12:00:00Z") + days * DAY * 1000).toISOString().slice(0, 10);
const hm = (s) => { const m = Math.floor((s + 30) / 60 % 1440 + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };

// ---------- live reports ----------
export class Tracker {
  constructor(signals = new Signals()) { this.signals = signals; this.heads = new Map(); this.off = new Map(); this.moves = { heard: 0, matched: 0, fixed: 0 }; this.trains = new Map(); this.uids = new Map(); this.table = null; this.count = { matched: 0, unknown: 0 }; }
  report(msg, ms) {
    const type = msg.header?.msg_type, b = msg.body ?? {}, old = this.trains.get(b.train_id);
    if (type === "0001") { this.uids.set(b.train_id, { uid: b.train_uid?.trim(), date: b.tp_origin_timestamp?.slice(0, 10), at: ms }); return; }
    if (type === "0002" || type === "0005") {
      const u = this.uids.get(b.train_id) ?? old?.run, key = u && u.uid + " " + u.date;
      if (key && type === "0005") this.off.delete(key); else if (key) { this.off.delete(key); this.off.set(key, b.canx_type === "EN ROUTE" ? b.loc_stanox : null); if (this.off.size > 20000) this.off.delete(this.off.keys().next().value); }
    }
    if (type === "0002") { if (old) old.cancelled = true; return; }
    if (type === "0005") { if (old) old.cancelled = false; return; }
    if (type !== "0003" || !this.table) return;
    const size = Math.round((+b.actual_timestamp - +b.planned_timestamp) / 1000), delay = Number.isFinite(size) && +b.planned_timestamp > 0 && Math.abs(size) < 12 * 3600 ? size : (+b.timetable_variation || 0) * (b.variation_status === "EARLY" ? -60 : 60);
    const now = local(ms), run = old?.run ?? this.match(b, delay, now);
    if (!old) this.count[run ? "matched" : "unknown"]++;
    if (!run) return;
    const { calls } = run, i = this.nearest(calls, b.loc_stanox, now.sec + this.shift(run, now) - delay);
    if (i < 0) return;
    const nextAt = calls.findIndex((c, k) => k > i && c.stanox && c.stanox === b.next_report_stanox), reached = b.event_type === "ARRIVAL" ? calls[i].arr : calls[i].dep;
    if (old && reached < old.reached) return; // arrived out of order
    const t = old ?? { run, berth: null, mark: null, steps: [], fix: null }, limit = nextAt < 0 ? null : calls[nextAt].arr;
    if (t.fix && t.fix.at < reached) t.fix = null; // this report is newer than the last signal
    Object.assign(t, { delay, reached, limit: limit !== null && t.fix?.at >= limit ? null : limit, seen: ms, cancelled: false });
    if (!old) { this.trains.set(b.train_id, t); const h = b.train_id.slice(2, 6), l = this.heads.get(h); if (l) l.add(b.train_id); else this.heads.set(h, new Set([b.train_id])); }
  }
  drop(id) { this.trains.delete(id); const h = id.slice(2, 6), l = this.heads.get(h); l?.delete(id); if (!l?.size) this.heads.delete(h); }
  // A train has moved from one signal section (berth) to the next. The feed names it only by its four-character code,
  // which several trains can share, so pick the one that is in the right place.
  signal(m, heard) {
    this.moves.heard++;
    const from = m.area_id + m.from, to = m.area_id + m.to, k = from + m.to, ms = Math.min(+m.time || heard, heard), now = local(ms); let best = null, gap = Infinity, second = Infinity;
    for (const id of this.heads.get(m.descr) ?? []) {
      const t = this.trains.get(id); if (t.cancelled) continue;
      if (t.berth === from) { best = t; second = Infinity; gap = 0; break; }
      const w = this.locate(t, now), d = w ? this.signals.gap(k, w.pos.at) : Infinity;
      if (d < gap) { second = gap; gap = d; best = t; } else if (d < second) second = d;
    }
    if (!best || gap === Infinity || second < gap * 3) return;
    this.moves.matched++; best.berth = to; best.seen = Math.max(best.seen, heard);
    const { run } = best, sec = now.sec + this.shift(run, now), lag = best.fix?.lag ?? best.delay;
    let fix = null, mark = null;
    for (const s of this.signals.timed.get(k) ?? []) {
      const i = this.nearest(run.calls, s.stanox, sec - lag); if (i < 0) continue;
      const at = s.arrive ? run.calls[i].arr : run.calls[i].dep; fix = { at, lag: sec + s.offset - at }; mark = { i, at, sec: sec + s.offset, arrive: s.arrive }; break;
    }
    if (mark) { if (best.mark) this.teach(run, best.mark, mark, best.steps); best.mark = mark; best.steps = []; }
    else if (best.mark && best.steps.push([k, sec]) > 60) best.steps = [];
    if (!fix) { const p = this.signals.where(k), at = p && this.timeAt(run, p, sec - lag); if (at !== null) fix = { at, lag: sec - at }; }
    if (!fix || Math.abs(fix.lag - lag) > 1200 || fix.at < best.reached - 60) return;
    // Hold the train at the next signal until it is seen to pass it.
    let stop = null; for (const p of this.signals.next(to)) { const at = this.timeAt(run, p, fix.at + 120); if (at !== null && at > fix.at) stop = Math.max(stop ?? 0, at); }
    this.moves.fixed++; best.fix = { ...fix, at: Math.max(fix.at, best.reached), stop, ms };
    if (best.limit !== null && fix.at >= best.limit) best.limit = null;
  }
  // Two well-timed points with nothing but running between them show where the signals passed on the way must be.
  teach(run, a, b, steps) {
    const time = b.sec - a.sec, plan = b.at - a.at; if (b.i <= a.i || time < 30 || time > 1200 || plan < 30 || time > plan * 1.6 + 60 || time < plan * 0.5) return;
    if ((a.arrive && run.calls[a.i].dep > a.at) || (!b.arrive && run.calls[b.i].arr < b.at)) return;
    for (let i = a.i + 1; i < b.i; i++) if (run.calls[i].stops || run.calls[i].dep > run.calls[i].arr) return;
    for (const [k, sec] of steps) if (sec > a.sec && sec < b.sec) this.signals.learn(k, this.spot(run, a.at + plan * (sec - a.sec) / time).pos.at);
  }
  // When the timetable has this train at point p, looking near the expected time. Null if p is not on its way.
  timeAt(run, p, expect) {
    const { known } = run; let best = null, off = 400;
    for (let i = 1; i < known.length; i++) {
      const a = known[i - 1], z = known[i]; if (z.arr < expect - 900 || a.dep > expect + 900) continue;
      const n = nearest(track(a.at, z.at), p); if (n.off < off - 1) { off = n.off; best = a.dep + (z.arr - a.dep) * n.share; }
    }
    return best;
  }
  shift(run, now) { return Math.round((Date.parse(now.date) - Date.parse(run.date)) / 1000); }
  nearest(calls, stanox, sec) { let best = -1, gap = 45 * 60; calls.forEach((c, i) => { const d = Math.abs(c.dep - sec); if (c.stanox === stanox && d < gap) { gap = d; best = i; } }); return best; }
  open(s, date) { // unpack the numbers into something easier to read
    const calls = []; for (let i = 0; i < s.calls.length; i += 4) calls.push({ ...this.table.places[s.calls[i]], arr: s.calls[i + 1], dep: s.calls[i + 2], stops: s.calls[i + 3], pubArr: s.pub?.[i / 4 * 3] >= 0 ? near(s.pub[i / 4 * 3], s.calls[i + 1]) : null, pubDep: s.pub?.[i / 4 * 3 + 1] >= 0 ? near(s.pub[i / 4 * 3 + 1], s.calls[i + 2]) : null });
    return { uid: s.uid, head: s.head, op: s.op, kind: s.kind, date, calls, known: calls.filter((c) => c.at) };
  }
  match(b, delay, now) {
    const told = this.uids.get(b.train_id), exact = told && this.table.uids.get(told.uid)?.find((s) => s.calls && runs(s, told.date, this.table));
    if (exact) return this.open(exact, told.date);
    let best = null, gap = 20 * 60, day = now.date;
    for (const s of this.table.heads.get(b.train_id?.slice(2, 6)) ?? []) for (const [date, shift] of [[now.date, 0], [shiftDate(now.date, -1), DAY]]) {
      const sec = now.sec + shift - delay, c = s.calls; let d = Infinity;
      for (let i = 0; i < c.length; i += 4) if (this.table.places[c[i]].stanox === b.loc_stanox) d = Math.min(d, Math.abs(c[i + 2] - sec), Math.abs(c[i + 1] - sec));
      if (d < gap && runs(s, date, this.table)) { gap = d; best = s; day = date; }
    }
    return best && this.open(best, day);
  }
  // Where a train is now: the time on its timetable, how late it is, and the known places either side of it.
  locate(t, now) {
    const sec = now.sec + this.shift(t.run, now), at = Math.max(t.reached, t.fix?.at ?? 0, Math.min(sec - (t.fix?.lag ?? t.delay), t.limit ?? Infinity, t.fix?.stop ?? Infinity)), s = this.spot(t.run, at);
    return s && { ...s, at, late: Math.max(t.delay, t.limit === null ? -Infinity : sec - t.limit) };
  }
  // Where the timetable has a train at a given time.
  spot({ known, calls }, at) {
    const i = known.findLastIndex((c) => c.arr <= at), a = known[i], z = known[i + 1];
    if (!a || (!z && calls.at(-1) !== a)) return null;
    const here = !z || at <= a.dep, from = z ? a : known[i - 1] ?? a;
    return { here, a, z, pos: place(track(from.at, (z ?? a).at), !z ? 1 : here ? 0 : (at - a.dep) / ((z.arr - a.dep) || 1)) };
  }
  view(id, t, now) {
    const w = this.locate(t, now); if (!w) return null;
    const { calls } = t.run, next = calls.find((c) => (c.stops === 2 || (c.stops && t.run.kind !== "passenger")) && c.arr > w.at);
    return { id: "t" + id, train: true, ...w.pos, line: hm(calls[0].pubDep ?? calls[0].dep), to: calls.at(-1).name, from: calls[0].name, op: t.run.op, kind: t.run.kind, head: t.run.head, late: w.late,
      where: w.here ? (w.a.stops || !w.z ? "At " : "Passing ") + w.a.name : `Between ${w.a.name} and ${w.z.name}`, next: next ? { name: next.name, due: hm((next.pubArr ?? next.arr) + w.late) } : null };
  }
  list(ms) {
    if (this.last && ms - this.last.ms >= 0 && ms - this.last.ms < 4000) return this.last.out;
    const now = local(ms), out = [];
    for (const [id, t] of this.trains) {
      const sec = now.sec + this.shift(t.run, now), quiet = ms - t.seen;
      if (quiet > 45 * 60_000 || sec - t.delay > t.run.calls.at(-1).arr + 180) { if (quiet > 2 * 60_000) this.drop(id); continue; }
      if (t.cancelled) continue;
      const v = this.view(id, t, now); if (v) out.push(v);
    }
    for (const [id, u] of this.uids) if (ms - u.at > 36 * 3600_000) this.uids.delete(id); else break;
    this.last = { ms, out };
    return out;
  }
  // What a station's boards show: the trains due in the next two hours, and late ones still to come.
  board(code, ms) {
    const T = this.table, g = T?.codes.get(code); if (g === undefined) return null;
    const now = local(ms), out = { departures: [], arrivals: [] }, live = new Map(), rows = T.rows[g]; for (const [id, t] of this.trains) live.set(t.run.uid + " " + t.run.date, [id, t]);
    const days = [0, -1, 1].map((d) => [shiftDate(now.date, d), now.sec - d * DAY]);
    for (let r = 0; r < rows.length; r += 2) {
      const s = T.list[rows[r]], i = rows[r + 1], n = s.pub.length / 3;
      for (const [date, sec] of days) {
        const work = s.calls[i * 4 + 2]; if (work < sec - 3 * 3600 || work > sec + 2.2 * 3600 || !runs(s, date, T)) continue;
        const key = s.uid + " " + date, [id, t] = live.get(key) ?? [], w = t && !t.cancelled ? this.locate(t, now) : null, from = this.off.get(key); let stop = from === undefined ? Infinity : 0;
        if (from) { for (let c = 0; c < n; c++) if (T.places[s.calls[c * 4]].stanox === from) { stop = c; break; } }
        const name = (c) => T.places[s.calls[c * 4]].name, bus = s.kind === "bus", platform = bus ? "BUS" : T.platforms[s.pub[i * 3 + 2]];
        for (const [kind, o] of [["arrivals", 0], ["departures", 1]]) {
          const m = s.pub[i * 3 + o]; if (m < 0) continue;
          const plan = s.calls[i * 4 + 1 + o], due = near(m, plan), off = o ? i >= stop : i > stop || stop === 0;
          if (due > sec + 7200 || (w ? w.at > plan || (!o && w.at === plan) : due < sec - (off || bus ? 0 : 240))) continue;
          const late = w ? w.late : 0, row = { id: w ? "t" + id : null, time: hm(due), sort: due - sec, platform, bus, op: s.op, place: name(o ? n - 1 : 0), status: off ? "Cancelled" : w ? (late < 60 ? "On time" : hm(due + late)) : due < sec - 60 ? "No report" : "Planned" };
          if (o) { row.calls = []; for (let c = i + 1; c < n; c++) if (s.pub[c * 3] >= 0) row.calls.push([name(c), hm(near(s.pub[c * 3], s.calls[c * 4 + 1]) + (late < 60 ? 0 : late))]); }
          out[kind].push(row);
        }
      }
    }
    // Some trains are in the timetable twice. Keep one line for each, the one with a live report if there is one.
    const once = (rows) => {
      const kept = new Map(), rank = (r) => r.id ? 2 : r.status === "Cancelled" ? 0 : 1;
      for (const r of rows) { const k = [r.time, r.place, r.platform, r.op, ...(r.calls ?? []).map((c) => c[0])].join("|"), o = kept.get(k); if (!o || rank(r) > rank(o)) kept.set(k, r); }
      return [...kept.values()];
    };
    for (const k in out) out[k] = once(out[k]).sort((a, b) => a.sort - b.sort).slice(0, 20).map(({ sort, ...r }) => r);
    return { code: T.stations[g].code, name: T.stations[g].name, at: T.stations[g].at, ...out };
  }
  // One train in full: every stop, and the way it goes.
  detail(id, ms) {
    const t = this.trains.get(id), now = local(ms), v = t && !t.cancelled ? this.view(id, t, now) : null; if (!v) return null;
    const { at, late } = this.locate(t, now), { calls, known, kind } = t.run, path = [];
    for (let i = 1; i < known.length; i++) path.push(...track(known[i - 1].at, known[i].at).pts.slice(i > 1 ? 1 : 0));
    const show = calls.filter((c, i) => c.stops === 2 || !i || i === calls.length - 1 || (c.stops && kind !== "passenger"));
    return { ...v, seen: Math.round((ms - t.seen) / 1000), signal: t.fix ? Math.round((ms - t.fix.ms) / 1000) : null, calls: show.map((c, i) => { const time = i === show.length - 1 ? c.pubArr ?? c.arr : c.pubDep ?? c.dep, gone = i === show.length - 1 ? c.arr <= at : c.dep < at; return { name: c.name, code: this.table.codes?.has(c.at) ? c.at : null, at: c.at ? RAIL.stations[c.at].at : null, time: hm(time), due: gone || late < 60 ? null : hm(time + late), gone }; }), path };
  }
}

// ---------- connection ----------
export function startTrains(file, memory) {
  let user, pass;
  try { [user, pass] = readFileSync(file, "utf8").split(/\r?\n/); } catch {}
  if (!user || !pass) return { on: false, stations: () => null, known: () => false, board: () => null, read: () => ({ data: [], age: 0, error: null }), detail: () => null };
  const signals = new Signals(memory), tracker = new Tracker(signals), auth = "Basic " + Buffer.from(user + ":" + pass).toString("base64");
  let heard = 0, loaded = 0, tried = 0, wait = 5000;
  const get = async (path) => { const r = await fetch(`https://${HOST}/ntrod/${path}`, { headers: { Authorization: auth }, signal: AbortSignal.timeout(300_000) }); if (!r.ok) throw new Error(`${path.split("=")[1].split("&")[0]} answered ${r.status}`); return r; };
  async function load() {
    const buf = Buffer.from(await (await get("SupportingFileAuthenticate?type=CORPUS")).arrayBuffer());
    const places = parsePlaces(Object.values(JSON.parse(buf[0] === 31 ? gunzipSync(buf) : buf))[0]), all = [], today = local(Date.now()).date, dates = [-1, 0, 1, 2].map((d) => shiftDate(today, d));
    const r = await get("CifFileAuthenticate?type=CIF_ALL_FULL_DAILY&day=toc-full"), unzip = Readable.fromWeb(r.body).on("error", (e) => unzip.destroy(e)).pipe(createGunzip());
    let n = 0;
    for await (const line of createInterface({ input: unzip })) {
      if (!line.startsWith('{"JsonScheduleV1"')) continue;
      // Most of the file is for other dates. Check the dates first, because reading a whole line is slow.
      const f = (k) => line.match(new RegExp(`"${k}":"([^"]+)"`))?.[1], s = { from: f("schedule_start_date"), to: f("schedule_end_date"), days: f("schedule_days_runs") };
      if (dates.some((d) => onDate(s, d))) { const x = parseSchedule(line, places); if (x) all.push(x); }
      if (++n % 2000 === 0) await new Promise(setImmediate); // let the web server answer in between
    }
    if (n < 100_000) throw new Error(`only ${n} schedules in the file`);
    tracker.table = timetable(all, places); loaded = Date.now();
    try {
      const raw = Buffer.from(await (await get("SupportingFileAuthenticate?type=SMART")).arrayBuffer()), spots = new Map();
      for (const p of places.list) if (p.at && p.stanox && !spots.has(p.stanox)) spots.set(p.stanox, RAIL.stations[p.at].at);
      signals.load(Object.values(JSON.parse(raw[0] === 31 ? gunzipSync(raw) : raw))[0], (s) => spots.get(s) ?? null);
      console.log(`Signals: ${signals.timed.size} moves tied to a station, ${signals.count()} learned.`);
    } catch (e) { console.log("Signal reference file not loaded:", e.message); }
    console.log(`Train timetable loaded: ${all.filter((s) => s.calls).length} schedules for ${dates[0]} to ${dates[3]}.`);
  }
  const refresh = () => { if (Date.now() - loaded > 6 * 3600_000 && Date.now() - tried > 540_000) { tried = Date.now(); load().catch((e) => console.log("Train timetable not loaded:", e.message)); } };
  function connect() {
    const f = (c, h) => `${c}\n${Object.entries(h).map(([k, v]) => `${k}:${v}`).join("\n")}\n\n\0`;
    let buf = Buffer.alloc(0), beat, last = Date.now();
    const s = net.connect(61618, HOST, () => s.write(f("CONNECT", { "accept-version": "1.1", host: HOST, login: user, passcode: pass, "heart-beat": "10000,10000" })));
    const watch = setInterval(() => { if (Date.now() - last > 60_000) s.destroy(); }, 10_000);
    s.on("error", (e) => console.log("Train feed:", e.code ?? e.message));
    s.on("close", () => { clearInterval(beat); clearInterval(watch); setTimeout(connect, wait); wait = Math.min(wait * 2, 300_000); });
    s.on("data", (d) => {
      last = Date.now(); buf = Buffer.concat([buf, d]);
      for (;;) {
        let i = 0; while (buf[i] === 10 || buf[i] === 13) i++;
        buf = buf.subarray(i);
        const h = buf.indexOf("\n\n"); if (h < 0) return;
        const head = buf.subarray(0, h).toString(), len = head.match(/^content-length:(\d+)/m)?.[1], n = len ? h + 2 + +len : buf.indexOf(0, h + 2);
        if (n < 0 || buf.length <= n) return;
        const body = buf.subarray(h + 2, n).toString(); buf = buf.subarray(n + 1);
        if (head.startsWith("CONNECTED")) { console.log("Train feed connected."); beat = setInterval(() => s.write("\n"), 9000); s.write(f("SUBSCRIBE", { id: "1", destination: "/topic/TRAIN_MVT_ALL_TOC", ack: "auto" })); s.write(f("SUBSCRIBE", { id: "2", destination: "/topic/TD_ALL_SIG_AREA", ack: "auto" })); }
        else if (head.startsWith("ERROR")) { console.log("Train feed refused:", head.match(/^message:(.*)/m)?.[1]); s.destroy(); return; }
        else if (head.startsWith("MESSAGE")) { heard = Date.now(); wait = 5000; try { for (const m of [JSON.parse(body)].flat()) if (m.header) tracker.report(m, heard); else if (m.CA_MSG) tracker.signal(m.CA_MSG, heard); } catch (e) { console.log("Train message skipped:", e.message); } }
      }
    });
  }
  refresh(); setInterval(refresh, 600_000).unref(); connect();
  setInterval(() => console.log(`Trains: ${tracker.list(Date.now()).length} showing, ${tracker.count.matched} matched to the timetable, ${tracker.count.unknown} reports not matched. Signals: ${tracker.moves.heard} moves heard, ${tracker.moves.matched} matched to a train, ${tracker.moves.fixed} used, ${signals.count()} positions learned.`), 3600_000).unref();
  setInterval(() => signals.save(), 600_000).unref();
  for (const s of ["SIGTERM", "SIGINT"]) process.once(s, () => { signals.save(); process.exit(0); });
  // Quiet spells are normal at night, so only a dropped connection or a missing timetable counts as a fault.
  const start = Date.now();
  return { on: true, tracker, known: (code) => !!tracker.table?.codes.has(code), stations: () => tracker.table?.stations.map((s) => [s.code, s.name, +s.at[0].toFixed(5), +s.at[1].toFixed(5)]), board: (code) => tracker.board(code, Date.now()), detail: (id) => tracker.detail(id, Date.now()), read: () => { const quiet = Date.now() - (heard || start), bad = quiet > 180_000 || (!tracker.table && Date.now() - start > 180_000); return { data: tracker.list(Date.now()), age: bad ? quiet : 0, error: bad ? "Train feed interrupted" : null }; } };
}
