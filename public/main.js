import * as maplibregl from "./vendor/maplibre-gl.mjs";
import { along, measure, metres, plan } from "./motion.js";

const POLL = 10_000, DROP = 90_000, JUMP = 2500;
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const buses = new Map(), routes = new Map();
let lines = [], chosenLine = null, bus = null, stop = null, follow = false, lastGood = 0, problem = false;

async function get(path) {
  const r = await fetch("/api/" + path), j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}
// Letters after a number are variants of one line: 5a belongs to 5. School lines such as 5s have their own entry.
const lineOf = (n) => lines.find((l) => l.id === n) ?? lines.find((l) => l.id === n.replace(/[a-z]$/i, ""));
const plate = (name, bg, fg) => { const p = el("span", { className: "plate", textContent: name }); p.style.background = bg; p.style.color = fg; return p; };

// ---------- map ----------
const CITY = [[-3.075, 56.448], [-2.845, 56.51]];
const map = new maplibregl.Map({
  container: "map", bounds: CITY, fitBoundsOptions: { padding: 24 }, minZoom: 7, attributionControl: { compact: true },
  style: "https://tiles.openfreemap.org/styles/positron", dragRotate: false, pitchWithRotate: false,
});
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
map.addControl(new maplibregl.GeolocateControl({ trackUserLocation: true }), "top-right");
map.on("dragstart", () => { if (follow) { follow = false; showDetail(); } });
const FC = (features = []) => ({ type: "FeatureCollection", features });
map.on("style.load", () => {
  const labels = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
  map.addSource("routes", { type: "geojson", data: FC() });
  map.addSource("stops", { type: "geojson", data: FC() });
  map.addLayer({ id: "routes", type: "line", source: "routes", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": ["get", "bg"], "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 15, 5], "line-opacity": 0.35 } }, labels);
  map.addLayer({ id: "stops", type: "circle", source: "stops", minzoom: 13.5, paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 13.5, 3, 17, 8], "circle-color": "#fff", "circle-stroke-color": "#204c2c", "circle-stroke-width": 2 } });
  map.on("click", "stops", (e) => { const f = e.features[0]; openStop({ id: f.properties.id, name: f.properties.name }); });
  map.on("mouseenter", "stops", () => { map.getCanvas().style.cursor = "pointer"; });
  map.on("mouseleave", "stops", () => { map.getCanvas().style.cursor = ""; });
  drawRoutes();
});
function drawRoutes() {
  if (!map.getSource("routes")) return;
  const show = lines.filter((l) => routes.get(l.id)?.stops && (!chosenLine || chosenLine === l.id));
  map.getSource("routes").setData(FC(show.map((l) => ({ type: "Feature", properties: { bg: l.bg }, geometry: { type: "MultiLineString", coordinates: routes.get(l.id).shapes.map((s) => s.points) } }))));
  map.setPaintProperty("routes", "line-opacity", chosenLine ? 0.8 : 0.35);
  map.setLayerZoomRange("stops", chosenLine ? 11.5 : 13.5, 24);
  const stops = new Map(show.flatMap((l) => routes.get(l.id).stops.map((s) => [s.id, s])));
  map.getSource("stops").setData(FC([...stops.values()].map((s) => ({ type: "Feature", properties: { id: s.id, name: s.name }, geometry: { type: "Point", coordinates: s.at } }))));
}
async function loadRoute(id) {
  if (routes.has(id)) return;
  routes.set(id, { shapes: [] });
  try { const { data } = await get("route/" + id); routes.set(id, { shapes: data.shapes.map(measure), stops: data.stops }); drawRoutes(); }
  catch { setTimeout(() => routes.delete(id), 60_000); }
}

// ---------- buses ----------
function addBus(d, now) {
  const face = el("i"), e = el("button", { className: "bus", type: "button" }, face);
  const b = { ...d, e, face, now: d.at, moved: null, seen: now, since: now, trip: null };
  e.addEventListener("click", (ev) => { ev.stopPropagation(); selectBus(b); });
  b.marker = new maplibregl.Marker({ element: e }).setLngLat(d.at).addTo(map);
  buses.set(d.id, b);
  return b;
}
function update(list, now) {
  for (const d of list) {
    const old = buses.get(d.id), b = old ?? addBus(d, now), step = old ? metres(b.at, d.at) : 0;
    if (step > 8) {
      // Take as long to cover the ground as the bus did, so it arrives about when the next report is due.
      const took = Math.min(35_000, Math.max(POLL, now - (b.moved ?? now - POLL)));
      if (step > JUMP || calm.matches || document.hidden) { b.trip = null; b.now = d.at; b.marker.setLngLat(d.at); }
      else b.trip = { path: plan(b.now, d.at, routes.get(lineOf(d.line)?.id)?.shapes ?? []), start: performance.now(), took: took * 1.1 };
      b.moved = b.since = now;
    }
    Object.assign(b, d, { at: step > 8 || !old ? d.at : b.at, seen: now });
    if (!b.trip) b.turn = d.bearing;
    paint(b);
  }
  for (const b of buses.values()) if (b.seen < now) {
    if (now - b.seen > DROP) { b.marker.remove(); buses.delete(b.id); if (bus === b) { bus = null; follow = false; showDetail(); } } else paint(b);
  }
}
function paint(b) {
  const c = b.e.classList;
  b.face.textContent = b.line === "FLY" ? "Fly" : b.line;
  b.e.style.setProperty("--bg", b.bg); b.e.style.setProperty("--fg", b.fg);
  b.e.setAttribute("aria-label", `${b.line} to ${b.to}, bus ${b.id}`);
  c.toggle("dim", !!chosenLine && lineOf(b.line)?.id !== chosenLine);
  c.toggle("on", b === bus); c.toggle("lost", b.seen < lastGood); c.toggle("still", b.moved !== null && Date.now() - b.since > 60_000);
  turn(b);
}
function turn(b) { b.e.classList.toggle("unknown", b.turn == null); if (b.turn != null) b.e.style.setProperty("--turn", `${b.turn}deg`); }
function frame(t) {
  for (const b of buses.values()) if (b.trip) {
    const k = (t - b.trip.start) / b.trip.took, p = along(b.trip.path, k);
    b.now = p.at; b.marker.setLngLat(p.at);
    if (p.bearing != null) { b.turn = p.bearing; turn(b); }
    if (k >= 1) b.trip = null;
  }
  if (follow && bus) map.jumpTo({ center: bus.now });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- panel ----------
function selectBus(b) { bus = b; stop = null; follow = false; for (const x of buses.values()) paint(x); showDetail(); }
async function openStop(s) {
  stop = s; bus = null; follow = false; for (const x of buses.values()) paint(x); showDetail();
  try { const { data, age } = await get("stop/" + s.id); if (stop?.id === s.id) { stop = { ...stop, deps: data, late: age > 90_000, failed: false }; showDetail(); } }
  catch { if (stop?.id === s.id) { stop = { ...stop, failed: true }; showDetail(); } }
}
function status(b) {
  const secs = Math.round((Date.now() - b.since) / 1000);
  if (b.seen < lastGood) return "Not reporting at the moment. This is its last known position.";
  if (secs < 45 && b.moved) return "On the move";
  if (secs < 45) return "Waiting for its next report";
  return secs < 90 ? "Hasn’t moved for a minute" : `Hasn’t moved for ${Math.round(secs / 60)} minutes`;
}
function showDetail() {
  const box = $("detail"); box.hidden = !bus && !stop;
  if (box.hidden) return box.replaceChildren();
  const had = box.contains(document.activeElement) ? document.activeElement.dataset.act : null;
  const act = (name, label, fn, on) => { const b = el("button", { type: "button", textContent: label }); b.dataset.act = name; if (on !== undefined) b.setAttribute("aria-pressed", on); b.addEventListener("click", fn); return b; };
  const close = act("close", "Close", () => { bus = stop = null; follow = false; for (const x of buses.values()) paint(x); showDetail(); });
  if (bus) {
    box.replaceChildren(
      el("h2", { className: "blind" }, el("b", { textContent: bus.line }), el("span", { textContent: bus.to || "Destination not given" })),
      el("p", { textContent: status(bus) }),
      el("p", { textContent: `Bus ${bus.id}, ${bus.deck === 2 ? "double" : "single"} decker${bus.model ? ` (${bus.model})` : ""}${bus.plate ? `, ${bus.plate}` : ""}` }),
      el("div", { className: "acts" }, act("follow", follow ? "Following" : "Follow this bus", () => { follow = !follow; if (follow) map.jumpTo({ center: bus.now, zoom: Math.max(map.getZoom(), 14.5) }); showDetail(); }, follow), close));
  } else {
    const kids = [el("h2", { className: "blind" }, el("span", { textContent: stop.name }))];
    if (stop.failed) kids.push(el("p", { textContent: "Departures couldn’t be loaded. Trying again shortly." }));
    else if (!stop.deps) kids.push(el("p", { textContent: "Loading departures" }));
    else if (!stop.deps.length) kids.push(el("p", { textContent: "No more buses listed from this stop." }));
    else {
      const t = el("table", { className: "deps" });
      for (const d of stop.deps.slice(0, 8)) t.append(el("tr", { className: d.live ? "" : "timetable" }, el("td", { textContent: d.line }), el("td", { textContent: d.to }), el("td", { textContent: d.due })));
      kids.push(t, el("p", { textContent: stop.late ? "These times are out of date. Trying again shortly." : "Bright times are live. Dimmed times are from the timetable." }));
    }
    kids.push(el("div", { className: "acts" }, close)); box.replaceChildren(...kids);
  }
  if (had) box.querySelector(`[data-act=${had}]`)?.focus();
}
function showLines() {
  const n = new Map(); for (const b of buses.values()) { const id = lineOf(b.line)?.id; n.set(id, (n.get(id) ?? 0) + 1); }
  const box = $("lines"), had = box.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  const running = lines.filter((l) => n.get(l.id) || l.id === chosenLine), kids = running.map((l) => {
    const r = el("button", { type: "button", className: "row" + (n.get(l.id) ? "" : " none") }, plate(l.id === "FLY" ? "Fly" : l.id, l.bg, l.fg), el("span", { textContent: l.about }), el("span", { className: "n", textContent: n.get(l.id) ?? 0, title: "Buses out now" }));
    r.dataset.id = l.id; r.setAttribute("aria-pressed", chosenLine === l.id);
    r.addEventListener("click", () => choose(chosenLine === l.id ? null : l.id));
    return r;
  });
  if (chosenLine) kids.unshift(el("button", { type: "button", className: "all", textContent: "Show all lines", onclick: () => choose(null) }));
  box.replaceChildren(...kids);
  if (had) box.querySelector(`[data-id="${had}"]`)?.focus();
}
function choose(id) {
  chosenLine = id;
  if (bus && id && lineOf(bus.line)?.id !== id) { bus = null; follow = false; showDetail(); }
  for (const b of buses.values()) paint(b);
  showLines(); drawRoutes();
  const pts = routes.get(id)?.shapes.flatMap((s) => s.points);
  if (!id) map.fitBounds(CITY, { padding: 24 });
  else if (pts?.length) map.fitBounds(pts.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(pts[0], pts[0])), { padding: 40 });
}
function showState() {
  const age = Math.round((Date.now() - lastGood) / 1000), s = $("state"), n = [...buses.values()].filter((b) => b.seen >= lastGood).length;
  const bad = problem || (lastGood && age > 40);
  s.className = bad ? "bad" : "";
  const msg = !lastGood ? (problem ? "Can’t reach the bus feed. Trying again." : "Finding buses")
    : bad ? `Feed interrupted. Showing positions from ${age < 90 ? `${age} seconds` : `${Math.round(age / 60)} minutes`} ago.`
    : n ? `${n} ${n === 1 ? "bus" : "buses"} out now` : "No buses are reporting at the moment.";
  if (s.textContent !== msg) s.textContent = msg;
}
async function showAlerts() {
  try {
    const { data } = await get("alerts");
    $("alerts").replaceChildren(...(data.length ? [el("h2", { textContent: "Service updates" }), ...data.map((a) => el("details", {}, el("summary", { textContent: a.title }), el("p", { textContent: [a.when, a.body].filter(Boolean).join(". ") })))] : []));
  } catch { $("alerts").replaceChildren(el("p", { textContent: "Service updates couldn’t be loaded." })); }
}

// ---------- keep it live ----------
let busy = false;
async function tick() {
  if (busy || document.hidden) return;
  busy = true;
  try {
    if (!lines.length) lines = (await get("lines")).data;
    const { data, age, error } = await get("buses"), at = Date.now() - age;
    problem = !!error;
    if (at > lastGood + 500) { lastGood = at; update(data, at); showLines(); for (const id of new Set(data.map((d) => lineOf(d.line)?.id))) if (id) loadRoute(id); }
  } catch { problem = true; } finally { busy = false; }
  showState(); if (bus) showDetail();
}
tick(); showAlerts();
setInterval(tick, POLL); setInterval(showState, 1000);
setInterval(() => { if (stop && !document.hidden) openStop(stop); }, 30_000);
setInterval(() => { if (!document.hidden) showAlerts(); }, 600_000);
document.addEventListener("visibilitychange", tick);
