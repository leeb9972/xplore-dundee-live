// Live trains across Great Britain from Network Rail's open data feeds.
// The feed says when a train passes a reporting point and how late it is. The day's timetable says where it goes next.
// Together they give an estimated position along the track, never past the next place the train has yet to report from.
import { readFileSync } from "node:fs";
import net from "node:net";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { createGunzip, gunzipSync } from "node:zlib";

const HOST = "publicdatafeeds.networkrail.co.uk", DAY = 86400;
const COMPANIES = { SR: "ScotRail", GR: "LNER", XC: "CrossCountry", CS: "Caledonian Sleeper", LD: "Lumo", VT: "Avanti West Coast", GW: "Great Western Railway", SW: "South Western Railway", SE: "Southeastern", SN: "Southern", TL: "Thameslink", GX: "Gatwick Express", GN: "Great Northern", LE: "Greater Anglia", LO: "London Overground", XR: "Elizabeth line", CC: "c2c", CH: "Chiltern Railways", EM: "East Midlands Railway", LM: "West Midlands Trains", NT: "Northern", TP: "TransPennine Express", AW: "Transport for Wales", ME: "Merseyrail", HT: "Hull Trains", GC: "Grand Central", HX: "Heathrow Express", IL: "Island Line", LT: "London Underground", TW: "Tyne and Wear Metro", SJ: "South Yorkshire Supertram", ES: "Eurostar", WR: "West Coast Railways", NY: "North Yorkshire Moors Railway", LS: "Locomotive Services", LF: "Grand Union Trains", TY: "Vintage Trains" };
const metres = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos((a[1] + b[1]) * Math.PI / 360), b[1] - a[1]) * 111195;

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
  return { list, index };
}
const find = (places, t) => { let n = places.index.get(t); if (n === undefined) places.index.set(t, (n = places.list.push({ name: RAIL.stations[t]?.name ?? title(t), stanox: null, at: RAIL.stations[t] ? t : null }) - 1)); return n; };
const secs = (s) => s?.trim() ? (+s.slice(0, 2) * 60 + +s.slice(2, 4)) * 60 + (s[4] === "H" ? 30 : 0) : null;
const kindOf = (c) => /^[OX]/.test(c) ? "passenger" : /^E[A-Z]/.test(c) ? "empty" : /^(B[RSY]|S)/.test(c) ? null : "freight"; // null: buses and ships
export function parseSchedule(line, places) {
  const s = JSON.parse(line).JsonScheduleV1;
  if (!s) return null;
  const g = s.schedule_segment ?? {}, kind = kindOf(g.CIF_train_category?.trim() ?? ""), base = { uid: s.CIF_train_uid.trim(), stp: s.CIF_stp_indicator, from: s.schedule_start_date, to: s.schedule_end_date, days: s.schedule_days_runs };
  if (!g.schedule_location || !kind) return base;
  // Four numbers a call: place, arrival, departure, and 2 if the public can use it, 1 if it only halts, 0 if it passes.
  const calls = new Int32Array(g.schedule_location.length * 4); let add = 0, last = 0;
  const next = (t) => { if (t === null) return null; if (t + add < last - DAY / 2) add += DAY; return last = t + add; };
  g.schedule_location.forEach((l, i) => { const arr = next(secs(l.arrival ?? l.pass)), dep = next(secs(l.departure ?? l.pass)); calls.set([find(places, l.tiploc_code), arr ?? dep ?? last, dep ?? arr ?? last, l.public_arrival || l.public_departure ? 2 : l.pass ? 0 : 1], i * 4); });
  return { ...base, head: g.signalling_id ?? "", kind, op: kind === "freight" ? "Freight" : COMPANIES[s.atoc_code] ?? "Other operators", calls };
}
export function timetable(list, places) {
  const uids = new Map(), heads = new Map(), used = new Set(list.filter((s) => s.calls).map((s) => s.uid)), add = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  for (const s of list) if (used.has(s.uid)) { add(uids, s.uid, s); if (s.calls) add(heads, s.head, s); }
  return { uids, heads, places: places.list };
}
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
  constructor() { this.trains = new Map(); this.uids = new Map(); this.table = null; this.count = { matched: 0, unknown: 0 }; }
  report(msg, ms) {
    const type = msg.header?.msg_type, b = msg.body ?? {}, old = this.trains.get(b.train_id);
    if (type === "0001") { this.uids.set(b.train_id, { uid: b.train_uid?.trim(), date: b.tp_origin_timestamp?.slice(0, 10), at: ms }); return; }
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
    this.trains.set(b.train_id, { run, delay, reached, limit: nextAt < 0 ? null : calls[nextAt].arr, seen: ms, cancelled: false });
  }
  shift(run, now) { return Math.round((Date.parse(now.date) - Date.parse(run.date)) / 1000); }
  nearest(calls, stanox, sec) { let best = -1, gap = 45 * 60; calls.forEach((c, i) => { const d = Math.abs(c.dep - sec); if (c.stanox === stanox && d < gap) { gap = d; best = i; } }); return best; }
  open(s, date) { // unpack the numbers into something easier to read
    const calls = []; for (let i = 0; i < s.calls.length; i += 4) calls.push({ ...this.table.places[s.calls[i]], arr: s.calls[i + 1], dep: s.calls[i + 2], stops: s.calls[i + 3] });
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
    const { known, calls } = t.run, sec = now.sec + this.shift(t.run, now), at = Math.max(t.reached, Math.min(sec - t.delay, t.limit ?? Infinity));
    const i = known.findLastIndex((c) => c.arr <= at), a = known[i], z = known[i + 1];
    if (!a || (!z && calls.at(-1) !== a)) return null;
    const here = !z || at <= a.dep, from = z ? a : known[i - 1] ?? a;
    return { at, late: Math.max(t.delay, sec - at), here, a, z, pos: place(track(from.at, (z ?? a).at), !z ? 1 : here ? 0 : (at - a.dep) / ((z.arr - a.dep) || 1)) };
  }
  view(id, t, now) {
    const w = this.locate(t, now); if (!w) return null;
    const { calls } = t.run, next = calls.find((c) => (c.stops === 2 || (c.stops && t.run.kind !== "passenger")) && c.arr > w.at);
    return { id: "t" + id, train: true, ...w.pos, line: hm(calls[0].dep), to: calls.at(-1).name, from: calls[0].name, op: t.run.op, kind: t.run.kind, head: t.run.head, late: w.late,
      where: w.here ? (w.a.stops || !w.z ? "At " : "Passing ") + w.a.name : `Between ${w.a.name} and ${w.z.name}`, next: next ? { name: next.name, due: hm(next.arr + w.late) } : null };
  }
  list(ms) {
    if (this.last && ms - this.last.ms >= 0 && ms - this.last.ms < 4000) return this.last.out;
    const now = local(ms), out = [];
    for (const [id, t] of this.trains) {
      const sec = now.sec + this.shift(t.run, now), quiet = ms - t.seen;
      if (quiet > 45 * 60_000 || sec - t.delay > t.run.calls.at(-1).arr + 180) { if (quiet > 2 * 60_000) this.trains.delete(id); continue; }
      if (t.cancelled) continue;
      const v = this.view(id, t, now); if (v) out.push(v);
    }
    for (const [id, u] of this.uids) if (ms - u.at > 36 * 3600_000) this.uids.delete(id); else break;
    this.last = { ms, out };
    return out;
  }
  // One train in full: every stop, and the way it goes.
  detail(id, ms) {
    const t = this.trains.get(id), now = local(ms), v = t && !t.cancelled ? this.view(id, t, now) : null; if (!v) return null;
    const { at, late } = this.locate(t, now), { calls, known, kind } = t.run, path = [];
    for (let i = 1; i < known.length; i++) path.push(...track(known[i - 1].at, known[i].at).pts.slice(i > 1 ? 1 : 0));
    const show = calls.filter((c, i) => c.stops === 2 || !i || i === calls.length - 1 || (c.stops && kind !== "passenger"));
    return { ...v, seen: Math.round((ms - t.seen) / 1000), calls: show.map((c, i) => { const time = i === show.length - 1 ? c.arr : c.dep, gone = i === show.length - 1 ? c.arr <= at : c.dep < at; return { name: c.name, at: c.at ? RAIL.stations[c.at].at : null, time: hm(time), due: gone || late < 60 ? null : hm(time + late), gone }; }), path };
  }
}

// ---------- connection ----------
export function startTrains(file) {
  let user, pass;
  try { [user, pass] = readFileSync(file, "utf8").split(/\r?\n/); } catch {}
  if (!user || !pass) return { on: false, read: () => ({ data: [], age: 0, error: null }), detail: () => null };
  const tracker = new Tracker(), auth = "Basic " + Buffer.from(user + ":" + pass).toString("base64");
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
        if (head.startsWith("CONNECTED")) { console.log("Train feed connected."); beat = setInterval(() => s.write("\n"), 9000); s.write(f("SUBSCRIBE", { id: "1", destination: "/topic/TRAIN_MVT_ALL_TOC", ack: "auto" })); }
        else if (head.startsWith("ERROR")) { console.log("Train feed refused:", head.match(/^message:(.*)/m)?.[1]); s.destroy(); return; }
        else if (head.startsWith("MESSAGE")) { heard = Date.now(); wait = 5000; try { for (const m of [JSON.parse(body)].flat()) tracker.report(m, heard); } catch (e) { console.log("Train message skipped:", e.message); } }
      }
    });
  }
  refresh(); setInterval(refresh, 600_000).unref(); connect();
  setInterval(() => console.log(`Trains: ${tracker.list(Date.now()).length} showing, ${tracker.count.matched} matched to the timetable, ${tracker.count.unknown} reports not matched.`), 3600_000).unref();
  // Quiet spells are normal at night, so only a dropped connection or a missing timetable counts as a fault.
  const start = Date.now();
  return { on: true, count: tracker.count, detail: (id) => tracker.detail(id, Date.now()), read: () => { const quiet = Date.now() - (heard || start), bad = quiet > 180_000 || (!tracker.table && Date.now() - start > 180_000); return { data: tracker.list(Date.now()), age: bad ? quiet : 0, error: bad ? "Train feed interrupted" : null }; } };
}
