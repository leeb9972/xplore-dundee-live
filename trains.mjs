// Live trains from Network Rail's open data feeds.
// The feed says when a train passes a reporting point and how late it is. Today's timetable says where it goes next.
// Together they give an estimated position along the track, never past the next place the train has yet to report from.
import { readFileSync } from "node:fs";
import net from "node:net";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { createGunzip, gunzipSync } from "node:zlib";

const HOST = "publicdatafeeds.networkrail.co.uk", DAY = 86400;
const TOCS = { HA: "ScotRail", HB: "LNER", EH: "CrossCountry", ES: "Caledonian Sleeper" };
const RAIL = JSON.parse(readFileSync(new URL("./railway.json", import.meta.url)));
const metres = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos((a[1] + b[1]) * Math.PI / 360), b[1] - a[1]) * 111195;

// ---------- track ----------
const links = RAIL.points.map(() => []);
for (const l of RAIL.lines) for (let i = 1; i < l.length; i++) { const d = metres(RAIL.points[l[i - 1]], RAIL.points[l[i]]); links[l[i - 1]].push([l[i], d]); links[l[i]].push([l[i - 1], d]); }
const tracks = new Map();
// The shortest way along the rails between two stations, as points with the distance covered so far.
export function track(a, b) {
  const key = a + b;
  if (tracks.has(key)) return tracks.get(key);
  const goal = new Set(RAIL.stations[b].on), dist = new Map(RAIL.stations[a].on.map((n) => [n, 0])), back = new Map(), done = new Set(), heap = RAIL.stations[a].on.map((n) => [0, n]);
  const up = (e) => { let i = heap.push(e) - 1; while (i && heap[(i - 1) >> 1][0] > e[0]) { heap[i] = heap[(i - 1) >> 1]; i = (i - 1) >> 1; } heap[i] = e; };
  const pop = () => { const top = heap[0], e = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= e[0]) break; heap[i] = heap[c]; i = c; } heap[i] = e; } return top; };
  let end = null;
  while (heap.length) {
    const [d, n] = pop();
    if (done.has(n)) continue;
    done.add(n);
    if (goal.has(n)) { end = n; break; }
    for (const [m, w] of links[n]) if (d + w < (dist.get(m) ?? Infinity)) { dist.set(m, d + w); back.set(m, n); up([d + w, m]); }
  }
  let pts = [RAIL.stations[a].at, RAIL.stations[b].at];
  if (end !== null && dist.get(end) < 3 * metres(...pts) + 2000) { pts = []; for (let n = end; n !== undefined; n = back.get(n)) pts.unshift(RAIL.points[n]); }
  let sum = 0; const out = { pts, at: pts.map((p, i) => sum += i ? metres(pts[i - 1], p) : 0) };
  tracks.set(key, out);
  return out;
}
export function place(t, share) {
  const want = t.at.at(-1) * Math.min(1, Math.max(0, share));
  let i = 1; while (i < t.at.length - 1 && t.at[i] < want) i++;
  const a = t.pts[i - 1], b = t.pts[i] ?? a, k = (want - t.at[i - 1]) / ((t.at[i] - t.at[i - 1]) || 1);
  const bearing = (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360;
  return { at: [+(a[0] + (b[0] - a[0]) * k).toFixed(5), +(a[1] + (b[1] - a[1]) * k).toFixed(5)], bearing: Math.round(bearing) };
}

// ---------- timetable ----------
const title = (s) => s.trim().toLowerCase().replace(/(^|[\s(.-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
export function parsePlaces(corpus) {
  const crs = new Map(), names = new Map(), stanox = new Map(), byStanox = new Map();
  for (const c of corpus) { const s = c.STANOX?.trim(), a = c["3ALPHA"]?.trim(); if (s && a && RAIL.stations[a]) byStanox.set(s, a); }
  for (const c of corpus) {
    const t = c.TIPLOC?.trim(), s = c.STANOX?.trim(), a = c["3ALPHA"]?.trim(); if (!t) continue;
    const at = RAIL.stations[a] ? a : byStanox.get(s);
    if (at) crs.set(t, at);
    if (s) stanox.set(t, s);
    names.set(t, at ? RAIL.stations[at].name : title(c.NLCDESC ?? t));
  }
  return { crs, names, stanox };
}
const secs = (s) => s ? (+s.slice(0, 2) * 60 + +s.slice(2, 4)) * 60 + (s[4] === "H" ? 30 : 0) : null;
export function parseSchedule(line, places, wanted) {
  const s = JSON.parse(line).JsonScheduleV1;
  if (!s) return null;
  const g = s.schedule_segment ?? {}, base = { uid: s.CIF_train_uid, stp: s.CIF_stp_indicator, from: s.schedule_start_date, to: s.schedule_end_date, days: s.schedule_days_runs };
  // Passenger trains only: O and X categories. Empty trains, freight and replacement buses are left out.
  if (!g.schedule_location || !/^[OX]/.test(g.CIF_train_category ?? "")) return base;
  let add = 0, last = 0, local = false;
  const next = (t) => { if (t === null) return null; if (t + add < last - DAY / 2) add += DAY; return last = t + add; };
  const calls = g.schedule_location.map((l) => {
    const arr = next(secs(l.arrival ?? l.pass)), dep = next(secs(l.departure ?? l.pass)), crs = places.crs.get(l.tiploc_code) ?? null;
    if (wanted.has(crs)) local = true;
    return { crs, name: places.names.get(l.tiploc_code) ?? title(l.tiploc_code), stanox: places.stanox.get(l.tiploc_code), arr: arr ?? dep, dep: dep ?? arr, stops: !!(l.public_arrival || l.public_departure) };
  });
  return local ? { ...base, head: g.signalling_id, calls } : base;
}
export function timetable(list) {
  const uids = new Map(), heads = new Map(), local = new Set(list.filter((s) => s.calls).map((s) => s.uid));
  for (const s of list) if (local.has(s.uid)) { (uids.get(s.uid) ?? uids.set(s.uid, []).get(s.uid)).push(s); if (s.calls) (heads.get(s.head) ?? heads.set(s.head, []).get(s.head)).push(s); }
  return { uids, heads };
}
// A date can have a base timetable, a change to it and a cancellation. The first of C, N, O, P applies.
function runs(s, date, table) {
  const day = (new Date(date + "T12:00:00Z").getUTCDay() + 6) % 7, on = (x) => x.from <= date && date <= x.to && x.days[day] === "1";
  return on(s) && !table.uids.get(s.uid).some((x) => x !== s && on(x) && x.stp < s.stp);
}
// The timetable is in local time, so work in seconds since local midnight.
const clock = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "medium" });
export function local(ms) { const [date, t] = clock.format(ms).split(" "), [h, m, s] = t.split(":").map(Number); return { date, sec: h * 3600 + m * 60 + s }; }
const before = (date) => new Date(Date.parse(date + "T12:00:00Z") - DAY * 1000).toISOString().slice(0, 10);

// ---------- live reports ----------
export class Tracker {
  constructor(areaOf) { this.areaOf = areaOf; this.trains = new Map(); this.table = null; }
  report(msg, ms) {
    const type = msg.header?.msg_type, b = msg.body ?? {}, old = this.trains.get(b.train_id);
    if (type === "0002") { if (old) old.cancelled = true; return; }
    if (type === "0005") { if (old) old.cancelled = false; return; }
    if (type !== "0003" || !this.table) return;
    const size = Math.round((+b.actual_timestamp - +b.planned_timestamp) / 1000), delay = Number.isFinite(size) && Math.abs(size) < 6 * 3600 ? size : (+b.timetable_variation || 0) * (b.variation_status === "EARLY" ? -60 : 60);
    const now = local(ms), found = old?.run ?? this.match(b, delay, now);
    if (!found) return;
    const calls = found.calls, shift = (now.date === found.date ? 0 : DAY), i = this.nearest(calls, b.loc_stanox, now.sec + shift - delay);
    if (i < 0) return;
    const nextAt = calls.findIndex((c, k) => k > i && c.stanox === b.next_report_stanox);
    const reached = b.event_type === "ARRIVAL" ? calls[i].arr : calls[i].dep;
    if (old && reached < old.reached) return; // arrived out of order
    this.trains.set(b.train_id, { run: found, delay, reached, limit: nextAt < 0 ? null : calls[nextAt].arr, seen: ms, cancelled: false });
  }
  nearest(calls, stanox, sec) { let best = -1, gap = 45 * 60; calls.forEach((c, i) => { const d = Math.abs(c.dep - sec); if (c.stanox === stanox && d < gap) { gap = d; best = i; } }); return best; }
  match(b, delay, now) {
    let best = null, gap = 20 * 60;
    for (const s of this.table.heads.get(b.train_id?.slice(2, 6)) ?? []) for (const [date, shift] of [[now.date, 0], [before(now.date), DAY]]) {
      const sec = now.sec + shift - delay;
      if (!runs(s, date, this.table)) continue;
      for (const c of s.calls) if (c.stanox === b.loc_stanox) { const d = Math.min(Math.abs(c.dep - sec), Math.abs(c.arr - sec)); if (d < gap) { gap = d; best = { ...s, date }; } }
    }
    return best;
  }
  list(ms) {
    const now = local(ms), out = [];
    for (const [id, t] of this.trains) {
      const { calls, date } = t.run, sec = now.sec + (now.date === date ? 0 : DAY);
      if (ms - t.seen > 45 * 60_000 || sec - t.delay > calls.at(-1).arr + 180) { if (ms - t.seen > 2 * 60_000) this.trains.delete(id); continue; }
      if (t.cancelled) continue;
      const at = Math.max(t.reached, Math.min(sec - t.delay, t.limit ?? Infinity)), late = Math.max(t.delay, sec - at);
      const known = calls.filter((c) => c.crs), i = known.findLastIndex((c) => c.arr <= at), a = known[i], z = known[i + 1];
      if (!a || !z && calls.at(-1) !== a) continue;
      const here = !z || at <= a.dep, pos = place(z ? track(a.crs, z.crs) : track(known[i - 1]?.crs ?? a.crs, a.crs), !z ? 1 : here ? 0 : (at - a.dep) / ((z.arr - a.dep) || 1));
      const area = this.areaOf(pos.at); if (!area) continue;
      const next = calls.find((c) => c.stops && c.arr > at), hm = (s) => { const m = Math.round(s / 60) % 1440; return `${String(m / 60 | 0).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
      out.push({ id: "t" + id, train: true, ...pos, line: hm(calls[0].dep), to: calls.at(-1).name, from: calls[0].name, op: t.run.op, late, area,
        where: here ? (a.stops || !z ? "At " : "Passing ") + a.name : `Between ${a.name} and ${z.name}`, next: next ? { name: next.name, due: hm(next.arr + late) } : null });
    }
    return out;
  }
}

// ---------- connection ----------
export function startTrains(file, areaOf) {
  let user, pass;
  try { [user, pass] = readFileSync(file, "utf8").split(/\r?\n/); } catch {}
  if (!user || !pass) return { read: () => ({ data: [], age: 0, error: null }) };
  const tracker = new Tracker(areaOf), auth = "Basic " + Buffer.from(user + ":" + pass).toString("base64");
  const wanted = new Set(Object.entries(RAIL.stations).filter(([, s]) => areaOf(s.at)).map(([c]) => c));
  let heard = 0, loaded = 0, wait = 5000;
  const get = async (path) => { const r = await fetch(`https://${HOST}/ntrod/${path}`, { headers: { Authorization: auth }, signal: AbortSignal.timeout(60_000) }); if (!r.ok) throw new Error(`${path.split("=")[1].split("&")[0]} answered ${r.status}`); return r; };
  async function load() {
    const buf = Buffer.from(await (await get("SupportingFileAuthenticate?type=CORPUS")).arrayBuffer());
    const places = parsePlaces(Object.values(JSON.parse(buf[0] === 31 ? gunzipSync(buf) : buf))[0]), all = [];
    for (const [toc, op] of Object.entries(TOCS)) {
      const r = await get(`CifFileAuthenticate?type=CIF_${toc}_TOC_FULL_DAILY&day=toc-full`), unzip = Readable.fromWeb(r.body).on("error", (e) => unzip.destroy(e)).pipe(createGunzip());
      for await (const line of createInterface({ input: unzip })) if (line.startsWith('{"JsonScheduleV1"')) { const s = parseSchedule(line, places, wanted); if (s) all.push(s.calls ? { ...s, op } : s); }
    }
    tracker.table = timetable(all); loaded = Date.now();
    console.log(`Train timetable loaded: ${all.filter((s) => s.calls).length} local schedules.`);
  }
  const refresh = () => { if (Date.now() - loaded > 6 * 3600_000) load().catch((e) => console.log("Train timetable not loaded:", e.message)); };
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
  // Quiet spells are normal at night, so only a dropped connection or a missing timetable counts as a fault.
  const start = Date.now();
  return { read: () => { const quiet = Date.now() - (heard || start), bad = quiet > 180_000 || (!tracker.table && Date.now() - start > 90_000); return { data: tracker.list(Date.now()), age: bad ? quiet : 0, error: bad ? "Train feed interrupted" : null }; } };
}
