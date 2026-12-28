import * as maplibregl from "./vendor/maplibre-gl.mjs";
import { along, measure, metres, plan } from "./motion.js";
import { addBoards } from "./board.js";

const POLL = 10_000, DROP = 90_000, JUMP = 2500, XPLORE = "Xplore Dundee";
const AREAS = { dundee: ["Dundee", [[-3.075, 56.448], [-2.845, 56.51]]], fife: ["Fife", [[-3.72, 56.02], [-2.58, 56.44]]], angus: ["Angus", [[-3.2, 56.46], [-2.42, 56.8]]] };
const OPS = { Stagecoach: "#003f87", Ember: "#c4341c", FlixBus: "#3f7d00", Megabus: "#1b2f8a", Lothian: "#7a1630", "East Coast Buses": "#0b6b4f", "Other operators": "#4a4a4a" };
const TRAIN = "<svg viewBox='0 0 24 24' fill='currentColor' aria-hidden='true'><path fill-rule='evenodd' d='M12 2C7.5 2 5 3 5 6v9.5A3.5 3.5 0 0 0 8.5 19L6.500 21.500h2.300L10.800 19h2.400l2 2.500h2.300L15.500 19a3.500 3.500 0 0 0 3.500-3.500V6c0-3-2.500-4-7-4ZM7 7h10v4H7V7Zm1.500 7a1.400 1.400 0 1 1 0 2.800 1.400 1.400 0 0 1 0-2.800Zm7 0a1.400 1.400 0 1 1 0 2.800 1.400 1.400 0 0 1 0-2.800Z'/></svg>";
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const buses = new Map(), routes = new Map(), lines = new Map();
// The two feeds are kept apart, so one can fail while the other carries on.
const feeds = { xplore: { path: "buses", good: 0, bad: false }, others: { path: "around", good: 0, bad: false }, trains: { path: "trains", good: 0, bad: false } };
const FEEDS = { xplore: "Xplore Dundee buses", others: "other companies’ buses", trains: "trains" };
let area = "dundee", chosen = null, bus = null, follow = false;
try { const a = localStorage.getItem("area"); if (AREAS[a]) area = a; } catch {}

async function get(path) {
  const r = await fetch("/api/" + path), j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}
// Two different lines can share a number (there is a 6 in more than one town), so each has its own key.
// On Xplore, letters are variants of one line: 5a belongs to 5. School lines such as 5s have their own entry.
function keyOf(d) {
  if (d.train) return "t" + d.op + d.to;
  if (d.svc) return "s" + d.svc;
  const k = "x" + d.line, base = "x" + d.line.replace(/[a-z]$/i, "");
  return lines.has(k) || !lines.has(base) ? k : base;
}
const short = (n) => n === "FLY" ? "Fly" : n;
function plate(l) {
  const p = el("span", { className: "plate" + (l.ring ? " other" : ""), textContent: short(l.name) });
  if (l.train) { p.className = "plate train"; p.innerHTML = TRAIN; }
  p.style.background = l.bg; p.style.color = l.fg; if (l.ring) p.style.setProperty("--ring", l.ring);
  return p;
}

// ---------- map ----------
const map = new maplibregl.Map({
  container: "map", bounds: AREAS[area][1], fitBoundsOptions: { padding: 24 }, minZoom: 7, attributionControl: { compact: true },
  style: "https://tiles.openfreemap.org/styles/positron", dragRotate: false, pitchWithRotate: false,
});
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
map.addControl(new maplibregl.GeolocateControl({ trackUserLocation: true }), "top-right");
map.on("dragstart", () => { if (follow) { follow = false; showDetail(); } });
map.on("moveend", loadNearby);
const FC = (features = []) => ({ type: "FeatureCollection", features });
map.on("style.load", () => {
  const labels = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
  map.addSource("routes", { type: "geojson", data: FC() });
  map.addSource("stops", { type: "geojson", data: FC() });
  map.addSource("train-lines", { type: "geojson", data: "railway-lines.json" });
  // Round caps on dashes of no length make dots.
  map.addLayer({ id: "train-lines", type: "line", source: "train-lines", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#1c2340", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 2, 11, 3, 15, 5], "line-dasharray": [0, 2] } }, labels);
  map.addLayer({ id: "routes", type: "line", source: "routes", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": ["get", "colour"], "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 15, 5], "line-opacity": ["get", "strong"] } }, labels);
  map.addLayer({ id: "stops", type: "circle", source: "stops", minzoom: 13.5, filter: ["any", ["get", "on"], [">=", ["zoom"], 13]], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 2.5, 13.5, 3.5, 17, 8], "circle-color": "#fff", "circle-stroke-color": "#204c2c", "circle-stroke-width": 2 } });
  map.addLayer({ id: "stop-names", type: "symbol", source: "stops", minzoom: 15.5, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12, "text-offset": [0, 0.9], "text-anchor": "top", "text-padding": 6, "text-optional": true }, paint: { "text-color": "#204c2c", "text-halo-color": "#fff", "text-halo-width": 1.5 } });
  // Stops are small, so a tap close to one counts. Stations and buses come first.
  map.on("click", ({ point: { x, y } }) => {
    const on = ["stations", "station-names"].filter((l) => map.getLayer(l)), near = map.queryRenderedFeatures([[x - 12, y - 12], [x + 12, y + 12]], { layers: ["stops"] });
    if (!near.length || (on.length && map.queryRenderedFeatures([x, y], { layers: on }).length)) return;
    const far = (f) => { const p = map.project(f.geometry.coordinates); return Math.hypot(p.x - x, p.y - y); }, s = allStops.get(near.sort((a, b) => far(a) - far(b))[0].properties.id);
    if (s) boards.showStop(s);
  });
  map.on("mouseenter", "stops", () => { map.getCanvas().style.cursor = "pointer"; });
  map.on("mouseleave", "stops", () => { map.getCanvas().style.cursor = ""; });
  drawRoutes();
});
// Every bus stop in the three areas. The list is only fetched once someone has zoomed in far enough to see them.
const allStops = new Map(); let stopsAsked = false;
async function loadStops() {
  if (stopsAsked || map.getZoom() < 12.5) return;
  stopsAsked = true;
  try {
    const r = await fetch("stops.json"); if (!r.ok) throw new Error();
    for (const [id, name, place, heading, x, y] of await r.json()) allStops.set(id, { id, name, place, heading, at: [x / 1e5, y / 1e5] });
    drawRoutes();
  } catch { setTimeout(() => { stopsAsked = false; loadStops(); }, 20_000); }
}
map.on("moveend", loadStops);
// Xplore's network is always drawn. Other companies' routes appear when their line or bus is picked.
function drawRoutes() {
  if (!map.getSource("routes")) return;
  const focus = chosen ?? (bus?.svc ? bus.key : null);
  const show = [...routes].filter(([k, r]) => r.stops && (chosen ? k === chosen : k[0] === "x" || k === focus));
  map.getSource("routes").setData(FC(show.map(([k, r]) => ({ type: "Feature", properties: { colour: lines.get(k)?.ring ?? lines.get(k)?.bg ?? "#204c2c", strong: k === focus ? 0.8 : 0.35 }, geometry: { type: "MultiLineString", coordinates: r.shapes.map((s) => s.points) } }))));
  map.setLayerZoomRange("stops", focus ? 11.5 : 13.5, 24);
  for (const [, r] of show) for (const s of r.stops) if (!allStops.has(s.id)) allStops.set(s.id, s);
  // A picked line shows only its own stops. A picked bus shows its route's from further out, and the rest close up.
  const own = new Set((routes.get(focus)?.stops ?? []).map((s) => s.id)), stops = [...allStops.values()].filter((s) => !chosen || own.has(s.id));
  map.getSource("stops").setData(FC(stops.map((s) => ({ type: "Feature", properties: { id: s.id, name: s.name, on: own.has(s.id) }, geometry: { type: "Point", coordinates: s.at } }))));
}
const queue = []; let loading = 0;
function loadRoute(key) {
  if (key[0] === "t") return; // trains arrive already placed on the track
  if (routes.has(key)) return routes.get(key).ready;
  const r = { shapes: [] };
  r.ready = new Promise((done) => queue.push(async () => {
    try { const { data } = await get((key[0] === "x" ? "route/" : "service/") + key.slice(1)); Object.assign(r, { shapes: data.shapes.map(measure), stops: data.stops }); drawRoutes(); }
    catch { setTimeout(() => routes.delete(key), 60_000); }
    done();
  }));
  routes.set(key, r); pump();
  return r.ready;
}
async function pump() { if (loading >= 3 || !queue.length) return; loading++; await queue.shift()(); loading--; pump(); }
// Close up, a bus should be seen to follow the road, so fetch the routes of the buses in view.
function loadNearby() {
  if (map.getZoom() < 11.5) return;
  const view = map.getBounds();
  for (const b of buses.values()) if (b.svc && view.contains(b.now)) loadRoute(b.key);
}

const small = matchMedia("(max-width: 760px)");
const boards = addBoards(map, {
  extra(r) { // a bus on a stop's board
    const b = r.vehicle && [...buses.values()].find((b) => b.vehicle === r.vehicle); if (b) return ["Show this bus on the map", () => { selectBus(b); map.flyTo({ center: b.now, zoom: Math.max(map.getZoom(), 14), animate: !calm.matches }); }];
    if (r.op === XPLORE) { const k = keyOf(r); if (lines.has(k)) return [`Show line ${short(lines.get(k).name)} on the map`, () => choose(k)]; }
  },
  train: (id) => { const b = buses.get(id); if (!b) return void (location.href = "uk.html#" + id); selectBus(b); map.flyTo({ center: b.now, zoom: Math.max(map.getZoom(), 12), animate: !calm.matches }); } });

// ---------- buses ----------
function addBus(d, now) {
  const face = el("i"), e = el("button", { className: "bus", type: "button" }, face);
  const b = { ...d, e, face, now: d.at, moved: null, seen: now, since: now, trip: null };
  e.addEventListener("click", (ev) => { ev.stopPropagation(); selectBus(b); });
  b.marker = new maplibregl.Marker({ element: e }).setLngLat(d.at).addTo(map);
  buses.set(d.id, b);
  return b;
}
function update(list, now, feed) {
  for (const d of list) {
    d.feed = feed; d.key = keyOf(d);
    if (d.train) { d.bg = "#1c2340"; d.fg = "#fff"; if (!lines.has(d.key)) lines.set(d.key, { key: d.key, name: d.to, bg: d.bg, fg: d.fg, train: true, op: d.op + " trains", about: "To " + d.to }); }
    if (d.svc) { d.bg = "#fff"; d.fg = d.ring = OPS[d.op] ?? OPS["Other operators"]; if (!lines.has(d.key)) lines.set(d.key, { key: d.key, name: d.line, bg: d.bg, fg: d.fg, ring: d.ring, op: d.op }); }
    const old = buses.get(d.id), b = old ?? addBus(d, now), step = old ? metres(b.at, d.at) : 0;
    if (step > 8) {
      // Take as long to cover the ground as the bus did, so it arrives about when the next report is due.
      const took = Math.min(35_000, Math.max(POLL, now - (b.moved ?? now - POLL)));
      if (step > JUMP || calm.matches || document.hidden) { b.trip = null; b.now = d.at; b.marker.setLngLat(d.at); }
      else b.trip = { path: plan(b.now, d.at, routes.get(d.key)?.shapes ?? []), start: performance.now(), took: took * 1.1 };
      b.moved = b.since = now;
    }
    Object.assign(b, d, { at: step > 8 || !old ? d.at : b.at, seen: now });
    if (!b.trip) b.turn = d.bearing;
    paint(b);
  }
  for (const b of buses.values()) if (b.feed === feed && b.seen < now) {
    if (now - b.seen > DROP) { b.marker.remove(); buses.delete(b.id); if (bus === b) { bus = null; follow = false; showDetail(); drawRoutes(); } } else paint(b);
  }
}
const lost = (b) => b.seen < feeds[b.feed].good;
function paint(b) {
  const c = b.e.classList;
  if (!b.train) b.face.textContent = short(b.line); else if (!b.face.firstChild) b.face.innerHTML = TRAIN;
  b.e.style.setProperty("--bg", b.bg); b.e.style.setProperty("--fg", b.fg); if (b.ring) b.e.style.setProperty("--ring", b.ring);
  b.e.setAttribute("aria-label", b.train ? `${b.op} train, ${b.line} to ${b.to}` : `${b.op ?? XPLORE} ${b.line} to ${b.to}`);
  c.toggle("train", !!b.train); c.toggle("other", !!b.ring); c.toggle("long", !b.train && b.line.length > 3);
  c.toggle("dim", !!chosen && b.key !== chosen);
  c.toggle("on", b === bus); c.toggle("lost", lost(b)); c.toggle("still", !b.train && b.moved !== null && Date.now() - b.since > 60_000);
  turn(b);
}
function turn(b) { b.e.classList.toggle("unknown", b.turn == null); if (b.turn != null) b.e.style.setProperty("--turn", `${b.turn}deg`); }
let drawn = 0;
function frame(t) {
  requestAnimationFrame(frame);
  // Twenty steps a second looks smooth at bus speeds and is easy on phones. A followed bus gets every frame.
  const all = t - drawn >= 50; if (all) drawn = t;
  for (const b of all ? buses.values() : follow && bus ? [bus] : []) if (b.trip) {
    const k = (t - b.trip.start) / b.trip.took, p = along(b.trip.path, k);
    b.now = p.at; b.marker.setLngLat(p.at);
    if (p.bearing != null) { b.turn = p.bearing; turn(b); }
    if (k >= 1) b.trip = null;
  }
  if (follow && bus) map.jumpTo({ center: bus.now });
}
requestAnimationFrame(frame);

// ---------- panel ----------
const repaint = () => { for (const b of buses.values()) paint(b); };
function selectBus(b) { bus = b; follow = false; if (small.matches) boards.close(); loadRoute(b.key); repaint(); showDetail(); drawRoutes(); }
function punctual(s) {
  if (s == null) return null;
  const m = Math.round(Math.abs(s) / 60);
  return m < 2 ? "On time" : `${m} minutes ${s > 0 ? "late" : "early"}`;
}
function status(b) {
  const secs = Math.round((Date.now() - b.since) / 1000);
  if (lost(b)) return "Not reporting at the moment. This is its last known position.";
  if (b.train) return b.where;
  if (secs < 45 && b.moved) return "On the move";
  if (secs < 45) return "Waiting for its next report";
  return secs < 90 ? "Hasn’t moved for a minute" : `Hasn’t moved for ${Math.round(secs / 60)} minutes`;
}
function about(b) {
  if (b.train) return `${b.op} train, the ${b.line} from ${b.from}`;
  if (b.svc) return b.op === "Other operators" ? b.vehicle : `${b.op}${b.vehicle && b.vehicle !== b.op ? `, ${b.vehicle}` : ""}`;
  return `${XPLORE}, bus ${b.id}, ${b.deck === 2 ? "double" : "single"} decker${b.model ? ` (${b.model})` : ""}${b.plate ? `, ${b.plate}` : ""}`;
}
function showDetail() {
  const box = $("detail"); box.hidden = !bus;
  if (box.hidden) return box.replaceChildren();
  const had = box.contains(document.activeElement) ? document.activeElement.dataset.act : null;
  const act = (name, label, fn, on) => { const b = el("button", { type: "button", textContent: label }); b.dataset.act = name; if (on !== undefined) b.setAttribute("aria-pressed", on); b.addEventListener("click", fn); return b; };
  const close = act("close", "Close", () => { bus = null; follow = false; repaint(); showDetail(); drawRoutes(); });
  const on = punctual(bus.late);
  box.replaceChildren(
    el("h2", { className: "blind" }, el("b", { textContent: short(bus.line) }), el("span", { textContent: bus.to || "Destination not given" })),
    ...(on ? [el("p", {}, el("strong", { textContent: on }))] : []),
    el("p", { textContent: status(bus) }), ...(bus.next ? [el("p", { textContent: `Next stop: ${bus.next.name}, expected ${bus.next.due}` })] : []), el("p", { textContent: about(bus) }),
    el("div", { className: "acts" }, act("follow", follow ? "Following" : `Follow this ${bus.train ? "train" : "bus"}`, () => { follow = !follow; if (follow) map.jumpTo({ center: bus.now, zoom: Math.max(map.getZoom(), 14.5) }); showDetail(); }, follow), close));
  if (had) box.querySelector(`[data-act=${had}]`)?.focus();
}
function showAreas() {
  const box = $("areas");
  if (!box.children.length) for (const [id, [name]] of Object.entries(AREAS)) { const b = el("button", { type: "button", textContent: name }); b.dataset.id = id; b.addEventListener("click", () => goTo(id)); box.append(b); }
  for (const b of box.children) b.setAttribute("aria-pressed", b.dataset.id === area);
}
function goTo(id) {
  area = id; try { localStorage.setItem("area", id); } catch {}
  chosen = null; follow = false; repaint(); showAreas(); showLines(); drawRoutes();
  map.fitBounds(AREAS[id][1], { padding: 24 });
}
function showLines() {
  const count = new Map(), going = new Map();
  for (const b of buses.values()) if (b.area === area || b.key === chosen) { count.set(b.key, (count.get(b.key) ?? 0) + 1); if (b.to) going.set(b.key, (going.get(b.key) ?? new Set()).add(b.to)); }
  const box = $("lines"), had = box.contains(document.activeElement) ? document.activeElement.dataset.id : null, kids = [];
  if (chosen) kids.push(el("button", { type: "button", className: "all", textContent: "Show all lines", onclick: () => choose(null) }));
  const groups = new Map();
  for (const l of lines.values()) if (count.get(l.key) || l.key === chosen) groups.set(l.op, [...(groups.get(l.op) ?? []), l]);
  const rank = (op) => op === XPLORE ? "0" : op.endsWith(" trains") ? "0" + op : op === "Other operators" ? "2" : "1" + op;
  for (const [op, list] of [...groups].sort((a, b) => rank(a[0]).localeCompare(rank(b[0])))) {
    kids.push(el("h2", { textContent: op }));
    for (const l of list.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))) {
      const n = count.get(l.key) ?? 0, r = el("button", { type: "button", className: "row" + (n ? "" : " none") }, plate(l), el("span", { textContent: l.about ?? "To " + [...going.get(l.key) ?? ["unknown"]].sort().join(", ") }), el("span", { className: "n", textContent: n, title: "Out now" }));
      r.dataset.id = l.key; r.setAttribute("aria-pressed", chosen === l.key);
      r.addEventListener("click", () => choose(chosen === l.key ? null : l.key));
      kids.push(r);
    }
  }
  if (!groups.size && (feeds.xplore.good || feeds.others.good)) kids.push(el("p", { textContent: `No buses or trains are reporting in ${AREAS[area][0]} at the moment.` }));
  box.replaceChildren(...kids);
  if (had) box.querySelector(`[data-id="${had}"]`)?.focus();
}
async function choose(key) {
  chosen = key;
  if (bus && key && bus.key !== key) { bus = null; follow = false; showDetail(); }
  repaint(); showLines(); drawRoutes();
  if (!key) return void map.fitBounds(AREAS[area][1], { padding: 24 });
  await loadRoute(key);
  const pts = routes.get(key)?.shapes.flatMap((s) => s.points);
  if (chosen === key && pts?.length) map.fitBounds(pts.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(pts[0], pts[0])), { padding: 40 });
}
function showState() {
  const s = $("state"), live = [...buses.values()].filter((b) => !lost(b)), t = live.filter((b) => b.train).length, n = live.length - t;
  const down = Object.keys(feeds).filter((k) => feeds[k].bad || (feeds[k].good && Date.now() - feeds[k].good > 45_000)), any = Object.values(feeds).some((f) => f.good);
  const some = (n, one, many) => n ? [`${n} ${n === 1 ? one : many}`] : [], out = [...some(n, "bus", "buses"), ...some(t, "train", "trains")].join(" and ");
  s.className = down.length ? "bad" : "";
  const msg = down.length === 3 ? (any ? "All live feeds are interrupted. Showing last known positions." : "Can’t reach the live feeds. Trying again.")
    : down.length ? `Live positions are interrupted for ${down.map((k) => FEEDS[k]).join(" and ")}. The rest are live.`
    : !any ? "Finding buses and trains" : out ? out + " out now" : "No buses or trains are reporting at the moment.";
  if (s.textContent !== msg) s.textContent = msg;
}
async function showAlerts() {
  try {
    const { data } = await get("alerts");
    $("alerts").replaceChildren(...(data.length ? [el("h2", { textContent: "Xplore Dundee updates" }), ...data.map((a) => el("details", {}, el("summary", { textContent: a.title }), el("p", { textContent: [a.when, a.body].filter(Boolean).join(". ") })))] : []));
  } catch { $("alerts").replaceChildren(el("p", { textContent: "Service updates couldn’t be loaded." })); }
}

// ---------- keep it live ----------
async function pull(name) {
  const f = feeds[name];
  if (f.busy) return;
  f.busy = true;
  try {
    if (name === "xplore" && !f.lines) { for (const l of (await get("lines")).data) lines.set("x" + l.id, { ...l, key: "x" + l.id, name: l.id, op: XPLORE }); f.lines = true; }
    const { data, age, error } = await get(f.path), at = Date.now() - age;
    f.bad = !!error;
    if (at > f.good + 500) { f.good = at; update(data, at, name); if (name === "xplore") for (const d of data) if (lines.has(d.key)) loadRoute(d.key); loadNearby(); showLines(); }
  } catch { f.bad = true; } finally { f.busy = false; }
  showState(); if (bus?.feed === name) showDetail();
}
function tick() { if (!document.hidden) for (const name in feeds) pull(name); }
showAreas(); tick(); showAlerts();
setInterval(tick, POLL); setInterval(showState, 1000);
setInterval(() => { if (!document.hidden) showAlerts(); }, 600_000);
document.addEventListener("visibilitychange", tick);
