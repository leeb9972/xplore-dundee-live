// Live map of buses and trains in Dundee, Fife and Angus: node server.mjs, then open http://localhost:4174
// Reads xploredundee.com (Xplore) and bustimes.org (everyone else) on the map's behalf.
// Bus data is cached and shared between viewers, and none is fetched while nobody is watching.
// Trains are optional: they need NR_LOGIN, a file with a Network Rail data feeds email and password on two lines.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { fileURLToPath } from "node:url";
import { areaOf } from "./areas.mjs";
import { parseAlerts, parseAround, parseBuses, parseCalls, parseDepartures, parseLines, parseService, parseShapes, parseStops, parseTimes } from "./parse.mjs";
import { stopBoard } from "./stops.mjs";
import { startTrains } from "./trains.mjs";

const SITE = "https://www.xploredundee.com", OTHERS = "https://bustimes.org", PORT = +process.env.PORT || 4174, HOST = process.env.HOST || "127.0.0.1";
const S = 1000, MIN = 60 * S, HOUR = 60 * MIN;
const ROOT = resolve(fileURLToPath(new URL("./public", import.meta.url)));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".ttf": "font/ttf" };

const zip = promisify(gzip);
// Stop pages are the one thing a visitor can ask for in bulk, so all visitors together get a fixed number a minute from each site.
const STOPS_A_MINUTE = 60;
let minute = 0; const used = new Map();
function allowStop(site) {
  const m = Math.floor(Date.now() / MIN), n = m === minute ? (used.get(site) ?? 0) + 1 : 1;
  if (m !== minute) { minute = m; used.clear(); }
  used.set(site, n);
  if (n > STOPS_A_MINUTE) throw new Error("Too many stops asked for. Try again in a minute");
}

async function read(path, kind = "text", site = SITE) {
  const r = await fetch(site + path, { signal: AbortSignal.timeout(15 * S) });
  if (!r.ok) throw new Error(`${new URL(site).host} answered ${r.status}`);
  return r[kind]();
}

const cache = new Map();
// One request at a time per key. If a refresh fails, the last good copy is served with its real time.
async function cached(key, life, load) {
  let c = cache.get(key);
  if (!c) { if (cache.size > 600) for (const k of cache.keys()) if (/^(stop|times|calls) /.test(k)) { cache.delete(k); break; } cache.set(key, (c = { at: 0, tried: 0 })); }
  if (Date.now() - c.at < life) return c;
  if (!c.busy && Date.now() - c.tried > 5 * S) {
    c.tried = Date.now();
    c.busy = load().then((v) => { c.value = v; c.at = Date.now(); c.error = null; }, (e) => { c.error = e.message; console.error(key, e.message); }).finally(() => { c.busy = null; });
  }
  await c.busy;
  if (c.value === undefined) throw new Error(c.error ?? "No data yet");
  return c;
}

const lines = () => cached("lines", 6 * HOUR, async () => { const l = parseLines(await read("/services")); if (!l.length) throw new Error("No lines found on the services page"); return l; });
const buses = () => cached("buses", 8 * S, async () => parseBuses(await read("/_ajax/lines/vehicles?" + (await lines()).value.map((l, i) => `lines%5B${i}%5D=TRDU:${l.id}`).join("&"), "json")).map((b) => ({ ...b, area: areaOf(b.at) })));
// bustimes.org is run by volunteers, so go easy on it: positions every 15 seconds, and each route once a day.
const known = new Set();
const around = () => cached("around", 15 * S, async () => {
  const list = parseAround(await read("/vehicles.json?ymin=55.99&ymax=57.0&xmin=-3.85&xmax=-2.35", "json", OTHERS), areaOf, Date.now());
  for (const b of list) known.add(String(b.svc));
  return list;
});
const route = async (id) => {
  if (!(await lines()).value.some((l) => l.id === id)) return null;
  return cached("route " + id, 24 * HOUR, async () => {
    const [m, s] = await Promise.all([read(`/_ajax/lines/map/TRDU/${id}`, "json"), read(`/_ajax/lines/stops/TRDU/${id}`, "json")]);
    return { shapes: parseShapes(m), stops: parseStops(s) };
  });
};

// Which stops Xplore uses is known once its routes are loaded, which every open map does. Until then, ask about any stop in Dundee.
async function hasXplore(id) {
  const all = (await lines()).value.map((l) => cache.get("route " + l.id)?.value);
  return all.some((r) => r?.stops.some((s) => s.id === id)) || (id.startsWith("640") && !all.every(Boolean));
}
const journeys = new Map(); // journeys seen on a board lately, so that only those can be looked up
async function stopTimes(id) {
  // A site that has no page for the stop has no buses there, which is not a fault.
  const page = async (site, path, parse) => { allowStop(site); try { return parse(await read(path, "text", site)); } catch (e) { if (/ 404$/.test(e.message)) return []; throw e; } };
  const own = async () => !(await hasXplore(id)) ? null : cached("stop " + id, 25 * S, () => page(SITE, "/stops/" + id, parseDepartures));
  const [x, b] = await Promise.allSettled([own(), cached("times " + id, 30 * S, () => page(OTHERS, `/stops/${id}/departures`, parseTimes))]);
  // Old times are worse than none at a bus stop, so drop a source that has been out for three minutes and say so.
  const now = Date.now(), ok = (r) => r.status === "fulfilled" && (!r.value || now - r.value.at < 3 * MIN), missing = [...(ok(x) ? [] : ["Xplore Dundee"]), ...(ok(b) ? [] : ["other companies"])];
  if (missing.length === 2) throw new Error("No times could be loaded for this stop");
  const rows = stopBoard(ok(x) && x.value ? { at: x.value.at, rows: x.value.value } : null, ok(b) ? b.value.value : null, now).map(({ path, ...r }) => {
    if (!path) return r;
    const key = `${id}-${r.time.replace(":", "")}-${r.line}`;
    journeys.delete(key); journeys.set(key, { path, id, time: r.time }); if (journeys.size > 3000) journeys.delete(journeys.keys().next().value);
    return { ...r, key };
  });
  return { value: { rows, missing }, at: now, error: null };
}

const trains = startTrains(process.env.NR_LOGIN, process.env.SIGNALS);
const nearHere = ([x, y]) => x > -3.9 && x < -2.2 && y > 55.9 && y < 57.1; // a quick check before the exact one
const localTrains = (list) => list.flatMap((t) => { const area = t.kind === "passenger" && nearHere(t.at) ? areaOf(t.at) : null; return area ? [{ ...t, area }] : []; });
// Every train in the country, packed small: names are listed once and referred to by number.
function pack(list) {
  const names = [], ids = new Map(), n = (s) => { let i = ids.get(s); if (i === undefined) ids.set(s, (i = names.push(s) - 1)); return i; };
  return { trains: list.map((t) => [t.id, Math.round(t.at[0] * 1e5), Math.round(t.at[1] * 1e5), t.bearing, Math.round(t.late / 60), n(t.op), ["passenger", "empty", "freight"].indexOf(t.kind), t.line, n(t.to), n(t.from), t.head]), names };
}

const boards = new Map(); // station boards worked out in the last few seconds
async function api(path) {
  const [, , what, id] = path.split("/");
  if (what === "lines") return lines();
  if (what === "buses") return buses();
  if (what === "around") return around();
  if (what === "trains") { const t = trains.read(); return { value: localTrains(t.data), at: Date.now() - t.age, error: t.error }; }
  if (what === "uk") { const t = trains.read(); return { value: pack(t.data), at: Date.now() - t.age, error: t.error ?? (trains.on ? null : "Trains are not set up on this server") }; }
  if (what === "train" && /^t\w{6,14}$/.test(id ?? "")) { const t = trains.detail(id.slice(1)); return t && { value: t, at: Date.now(), error: null }; }
  if (what === "stations") { const v = trains.stations(); if (!v) throw new Error("The timetable is still loading"); return { value: v, at: Date.now(), error: null }; }
  if (what === "station" && trains.known(id)) {
    let b = boards.get(id); if (!b || Date.now() - b.at > 5 * S) { if (boards.size > 200) boards.clear(); boards.set(id, (b = { value: trains.board(id), at: Date.now(), error: null })); }
    return b;
  }
  if (what === "service" && known.has(id)) return cached("service " + id, 24 * HOUR, async () => parseService(await read(`/services/${id}.json`, "json", OTHERS)));
  if (what === "stop" && /^\d{3,4}[0-9A-Z]{3,10}$/.test(id ?? "")) return stopTimes(id);
  if (what === "calls" && journeys.has(id)) { const j = journeys.get(id); return cached("calls " + id, HOUR, async () => { allowStop(SITE); return parseCalls(await read(j.path), j.id, j.time); }); }
  if (what === "alerts") return cached("alerts", 10 * MIN, async () => parseAlerts(await read("/service-updates")));
  if (what === "route" && id) return route(id);
  return null;
}

createServer(async (q, r) => {
  const send = async (code, type, body, extra) => {
    const head = { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", vary: "accept-encoding", ...extra };
    if (body.length > 1000 && type !== "font/woff2" && /\bgzip\b/.test(q.headers["accept-encoding"] ?? "")) { body = await zip(body); head["content-encoding"] = "gzip"; }
    r.writeHead(code, head).end(q.method === "HEAD" ? undefined : body);
  };
  const json = (code, v) => send(code, "application/json", JSON.stringify(v));
  if (q.method !== "GET" && q.method !== "HEAD") return send(405, "text/plain", "Read only", { allow: "GET, HEAD" });
  let path;
  try { path = decodeURIComponent(new URL(q.url, "http://x").pathname); } catch { return send(400, "text/plain", "Bad address"); }
  if (path === "/healthz") return send(200, "text/plain", "ok");
  if (path.startsWith("/api/")) {
    try { const c = await api(path); return c ? json(200, { data: c.value, age: Date.now() - c.at, error: c.error ?? null }) : json(404, { error: "Not found" }); }
    catch (e) { return json(502, { error: e.message }); }
  }
  if (path === "/uk") path = "/uk.html";
  const file = resolve(ROOT, "." + (path.endsWith("/") ? path + "index.html" : path));
  if (!file.startsWith(ROOT + sep)) return send(403, "text/plain", "Forbidden");
  let body;
  try { body = await readFile(file); } catch { return send(404, "text/plain", "Not found"); }
  return send(200, TYPES[extname(file)] ?? "application/octet-stream", body, { "cache-control": /[\\/](vendor|fonts)[\\/]/.test(file) ? "public, max-age=86400" : "no-cache" });
}).listen(PORT, HOST, () => console.log(`Live map: http://localhost:${PORT}`));
