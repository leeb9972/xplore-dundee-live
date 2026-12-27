import * as maplibregl from "./vendor/maplibre-gl.mjs";
import { addBoards } from "./board.js";

const POLL = 10_000, CLOSE = 7.5, BRITAIN = [[-6.3, 49.9], [1.9, 58.7]];
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const trains = new Map(), COLOURS = { good: "#17713c", late: "#c26a00", bad: "#b3201a", other: "#59617a" };
let picked = null, full = null, follow = false, company = null, words = [], good = 0, bad = false, busy = false;
const kinds = new Set(["passenger"]);
const mood = (t) => t.kind !== "passenger" ? "other" : t.late >= 15 ? "bad" : t.late >= 5 ? "late" : "good";
const wanted = (t) => t.id === picked || (kinds.has(t.kind) && (!company || t.op === company) && words.every((w) => t.text.includes(w)));

async function get(path) { const r = await fetch("/api/" + path), j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status }); return j; }

// ---------- map ----------
const map = new maplibregl.Map({ container: "map", bounds: BRITAIN, fitBoundsOptions: { padding: 10 }, minZoom: 4, attributionControl: { compact: true }, style: "https://tiles.openfreemap.org/styles/positron", dragRotate: false, pitchWithRotate: false, fadeDuration: 0 });
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
map.addControl(new maplibregl.GeolocateControl({ trackUserLocation: true }), "top-right");
map.on("dragstart", () => { if (follow) { follow = false; showDetail(); } });
map.on("moveend", () => draw(true));
function pointer(colour) { // a disc with a point showing which way the train is going
  const c = el("canvas", { width: 56, height: 72 }), g = c.getContext("2d");
  g.beginPath(); g.moveTo(28, 4); g.lineTo(44, 28); g.arc(28, 40, 20, -0.64, Math.PI + 0.64); g.closePath();
  g.fillStyle = colour; g.strokeStyle = "#fff"; g.lineWidth = 5; g.lineJoin = "round"; g.stroke(); g.fill();
  g.beginPath(); g.arc(28, 40, 7, 0, 7); g.fillStyle = "#fff"; g.fill();
  return g.getImageData(0, 0, 56, 72);
}
const FC = (features = []) => ({ type: "FeatureCollection", features });
let ready = false;
map.on("style.load", () => {
  const layers = map.getStyle().layers, labels = layers.find((l) => l.type === "symbol")?.id, tiles = layers.find((l) => l["source-layer"] === "transportation")?.source;
  for (const k in COLOURS) map.addImage("train-" + k, pointer(COLOURS[k]), { pixelRatio: 2 });
  map.addSource("outline", { type: "geojson", data: "outline.json" });
  map.addLayer({ id: "train-outline", type: "line", source: "outline", maxzoom: 9, layout: { "line-join": "round" }, paint: { "line-color": "#1c2340", "line-opacity": 0.4, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 9, 1.4] } }, labels);
  // Round caps on dashes of no length make dots.
  if (tiles) map.addLayer({ id: "train-lines", type: "line", source: tiles, "source-layer": "transportation", minzoom: 9, filter: ["all", ["==", ["get", "class"], "rail"], ["!", ["has", "service"]]], layout: { "line-cap": "round" }, paint: { "line-color": "#1c2340", "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2, 15, 4], "line-dasharray": [0, 2] } }, labels);
  for (const s of ["way", "stops", "trains"]) map.addSource(s, { type: "geojson", data: FC() });
  map.addLayer({ id: "way", type: "line", source: "way", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#f0a010", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 3, 12, 6], "line-opacity": 0.75 } }, labels);
  map.addLayer({ id: "stops", type: "circle", source: "stops", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 2, 12, 5], "circle-color": "#fff", "circle-stroke-color": "#1c2340", "circle-stroke-width": 2 } });
  map.addLayer({ id: "picked", type: "circle", source: "trains", filter: ["==", ["get", "on"], 1], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 9, 12, 19], "circle-color": "#ffb52e", "circle-stroke-color": "#15120c", "circle-stroke-width": 2 } });
  map.addLayer({ id: "dots", type: "circle", source: "trains", maxzoom: CLOSE, paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 1.8, 7.5, 4.5], "circle-color": ["match", ["get", "mood"], "bad", COLOURS.bad, "late", COLOURS.late, "good", COLOURS.good, COLOURS.other], "circle-stroke-color": "#fff", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 5, 0.3, 7.5, 1] } });
  map.addLayer({ id: "pointers", type: "symbol", source: "trains", minzoom: CLOSE, layout: { "icon-image": ["concat", "train-", ["get", "mood"]], "icon-size": ["interpolate", ["linear"], ["zoom"], 7.5, 0.5, 12, 0.95], "icon-rotate": ["get", "turn"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true, "text-field": ["step", ["zoom"], "", 10.5, ["get", "to"]], "text-font": ["Noto Sans Regular"], "text-size": 12, "text-offset": [0, 1.7], "text-anchor": "top", "text-optional": true }, paint: { "text-color": "#1c2340", "text-halo-color": "#fff", "text-halo-width": 2 } });
  map.on("click", (e) => {
    if (e.defaultPrevented || (map.getLayer("station-names") && map.queryRenderedFeatures(e.point, { layers: ["station-names"] }).length)) return; // that opens a station board
    const r = 10, hit = map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ["dots", "pointers"] });
    const gap = (f) => { const t = trains.get(f.properties.id); if (!t) return Infinity; const p = map.project(t.now); return Math.hypot(p.x - e.point.x, p.y - e.point.y); };
    if (hit.length) pick(hit.sort((a, b) => gap(a) - gap(b))[0].properties.id);
  });
  for (const l of ["dots", "pointers"]) { map.on("mouseenter", l, () => { map.getCanvas().style.cursor = "pointer"; }); map.on("mouseleave", l, () => { map.getCanvas().style.cursor = ""; }); }
  ready = true; showWay(); draw(true);
});
const atTrain = (e) => map.queryRenderedFeatures([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]], { layers: ["dots", "pointers"] }).length > 0;
const boards = addBoards(map, { train: (id) => pick(id, true), before: "dots", blocked: atTrain });
let drawn = 0;
function draw(now) {
  if (!ready) return;
  // Far out, a train takes a minute to cross a pixel. Close in, few are in view. So draw often only when it shows.
  const z = map.getZoom(), t = performance.now(), gap = calm.matches || z < CLOSE ? 1000 : z < 10 ? 150 : 50;
  if (now !== true && t - drawn < gap) return;
  drawn = t;
  const b = map.getBounds(), w = (b.getEast() - b.getWest()) * 0.1, h = (b.getNorth() - b.getSouth()) * 0.1, out = [];
  for (const x of trains.values()) {
    const k = calm.matches ? 1 : Math.min(1, (t - x.start) / (POLL * 1.1)); x.now = [x.a[0] + (x.b[0] - x.a[0]) * k, x.a[1] + (x.b[1] - x.a[1]) * k];
    if (!wanted(x) || x.now[0] < b.getWest() - w || x.now[0] > b.getEast() + w || x.now[1] < b.getSouth() - h || x.now[1] > b.getNorth() + h) continue;
    out.push({ type: "Feature", properties: { id: x.id, mood: mood(x), turn: x.turn, to: x.to, on: x.id === picked ? 1 : 0 }, geometry: { type: "Point", coordinates: x.now } });
  }
  map.getSource("trains").setData(FC(out));
}
function frame() { requestAnimationFrame(frame); draw(); if (follow && trains.has(picked)) map.jumpTo({ center: trains.get(picked).now }); }
requestAnimationFrame(frame);
function showWay() {
  if (!ready) return;
  map.getSource("way").setData(full?.path?.length > 1 ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: full.path } } : FC());
  map.getSource("stops").setData(FC((full?.calls ?? []).filter((c) => c.at).map((c) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: c.at } }))));
}

// ---------- panel ----------
async function pick(id, fly) {
  picked = id; full = null; follow = false; showWay(); draw(true); showDetail();
  const t = trains.get(id); if (fly && t) map.flyTo({ center: t.now, zoom: Math.max(map.getZoom(), 10.5), animate: !calm.matches });
  await load();
}
async function load() {
  const id = picked; if (!id) return;
  try { const { data } = await get("train/" + id); if (picked === id) { full = data; showWay(); showDetail(); } }
  catch (e) { if (picked === id && e.status === 404) { full = { gone: true }; showWay(); showDetail(); } }
}
function punctual(s) { const m = Math.round(Math.abs(s) / 60); return m < 1 ? "On time" : `${m} ${m === 1 ? "minute" : "minutes"} ${s > 0 ? "late" : "early"}`; }
function showDetail() {
  const box = $("detail"), t = trains.get(picked); box.hidden = !picked;
  if (!picked) return box.replaceChildren();
  const had = box.contains(document.activeElement) ? document.activeElement.dataset.act : null, open = box.querySelector("details")?.open;
  const act = (name, label, fn, on) => { const b = el("button", { type: "button", textContent: label }); b.dataset.act = name; if (on !== undefined) b.setAttribute("aria-pressed", on); b.addEventListener("click", fn); return b; };
  const close = act("close", "Close", () => { picked = full = null; follow = false; showWay(); draw(true); showDetail(); });
  const f = full && !full.gone ? full : null, kids = [];
  if (!t || full?.gone) kids.push(el("p", { textContent: "This train has finished its journey or stopped reporting." }), el("div", { className: "acts" }, close));
  else {
    kids.push(el("h2", { className: "blind" }, el("b", { textContent: t.line }), el("span", { textContent: t.to })), el("p", {}, el("strong", { textContent: f ? punctual(f.late) : t.late >= 1 ? `${t.late} ${t.late === 1 ? "minute" : "minutes"} late` : "On time" })));
    if (f) kids.push(el("p", { textContent: f.where }), ...(f.next ? [el("p", { textContent: `Next stop: ${f.next.name}, expected ${f.next.due}` })] : []));
    kids.push(el("p", { textContent: `${t.kind === "freight" ? "Freight train" : t.kind === "empty" ? `Empty ${t.op} train` : `${t.op} train`}, the ${t.line} from ${t.from}${t.head ? ` (${t.head})` : ""}` }));
    if (f && f.signal !== null && f.signal <= 600) kids.push(el("p", { textContent: `Passed a signal ${f.signal < 60 ? `${f.signal} seconds` : f.signal < 120 ? "1 minute" : `${Math.floor(f.signal / 60)} minutes`} ago` }));
    if (f?.seen > 600) kids.push(el("p", { textContent: `Last reported ${Math.round(f.seen / 60)} minutes ago, so this position is less certain.` }));
    kids.push(el("div", { className: "acts" }, act("follow", follow ? "Following" : "Follow this train", () => { follow = !follow; if (follow) map.jumpTo({ center: t.now, zoom: Math.max(map.getZoom(), 12.5) }); showDetail(); }, follow), close));
    if (f) {
      const table = el("table", { className: "deps" });
      for (const c of f.calls) table.append(el("tr", { className: c.gone ? "timetable" : "" }, el("td", { textContent: c.time }), el("td", {}, c.code ? act("stop " + c.code, c.name, () => boards.show(c.code, true)) : c.name), el("td", { textContent: c.gone ? "Left" : c.due ?? "On time" })));
      kids.push(el("details", { open: open ?? innerWidth > 700 }, el("summary", { textContent: "All stops" }), table));
    }
  }
  box.replaceChildren(...kids);
  if (had) box.querySelector(`[data-act="${had}"]`)?.focus();
}
function showList() {
  const box = $("lines"), had = box.contains(document.activeElement) ? document.activeElement.dataset.id : null, kids = [], row = (id, colour, text, n, fn, on) => {
    const r = el("button", { type: "button", className: "row" }, el("i", { className: "dot" }), el("span", {}, ...text), el("span", { className: "n", textContent: n })); r.firstChild.style.background = colour; r.dataset.id = id; if (on !== undefined) r.setAttribute("aria-pressed", on); r.addEventListener("click", fn); return r;
  };
  const count = {}, ops = new Map(); for (const t of trains.values()) { count[t.kind] = (count[t.kind] ?? 0) + 1; if (kinds.has(t.kind)) { const o = ops.get(t.op) ?? { n: 0, late: 0 }; o.n++; if (t.late >= 5) o.late++; ops.set(t.op, o); } }
  for (const i of document.querySelectorAll("#find [type=checkbox]")) i.parentElement.querySelector("b").textContent = count[i.value] ?? 0;
  if (words.length || company) {
    const hits = [...trains.values()].filter((t) => kinds.has(t.kind) && (!company || t.op === company) && words.every((w) => t.text.includes(w))).sort((a, b) => a.line.localeCompare(b.line));
    kids.push(el("button", { type: "button", className: "all", textContent: "Show all trains", onclick: () => { company = null; words = []; $("q").value = ""; showList(); draw(true); } }));
    const near = company ? [] : boards.find(words); if (near.length) kids.push(el("h2", { textContent: "Station boards" }), ...near.map(([code, name]) => row("at " + code, "#ffb52e", [name], "", () => boards.show(code, true))));
    kids.push(el("h2", { textContent: company ?? "Matching trains" }), ...(hits.length ? hits.slice(0, 60).map((t) => row(t.id, COLOURS[mood(t)], [el("b", { textContent: t.line }), ` ${t.from} to ${t.to}`], t.late >= 1 ? `+${t.late}` : "", () => pick(t.id, true), t.id === picked)) : [el("p", { textContent: "No trains out now match that. Try a start or end point." })]));
    if (hits.length > 60) kids.push(el("p", { textContent: `And ${hits.length - 60} more. Add a place or time to narrow it down.` }));
  } else if (ops.size) kids.push(el("h2", { textContent: "Companies" }), ...[...ops].sort((a, b) => b[1].n - a[1].n).map(([op, o]) => row(op, o.late / o.n > 0.3 ? COLOURS.bad : o.late / o.n > 0.12 ? COLOURS.late : COLOURS.good, [op, el("small", { textContent: o.late ? `${o.late} running 5 minutes late or more` : "All on time" })], o.n, () => { company = op; showList(); draw(true); $("lines").querySelector("button")?.focus(); })));
  box.replaceChildren(...kids);
  if (had) box.querySelector(`[data-id="${CSS.escape(had)}"]`)?.focus();
}
function showState() {
  const n = [...trains.values()].filter((t) => kinds.has(t.kind)).length, down = bad || (good && Date.now() - good > 45_000), s = $("state");
  const msg = down ? (good ? "The train feed is interrupted. Showing last known positions." : "Can’t reach the train feed. Trying again.") : !good ? "Finding trains" : n ? `${n.toLocaleString("en-GB")} ${n === 1 ? "train" : "trains"} out now` : "No trains are reporting at the moment.";
  s.className = down ? "bad" : ""; if (s.textContent !== msg) s.textContent = msg;
}
$("find").addEventListener("submit", (e) => e.preventDefault());
$("q").addEventListener("input", () => { words = $("q").value.toLowerCase().split(/\s+/).filter(Boolean); showList(); draw(true); });
for (const i of document.querySelectorAll("#find [type=checkbox]")) i.addEventListener("change", () => { if (i.checked) kinds.add(i.value); else kinds.delete(i.value); showList(); showState(); draw(true); });

// ---------- keep it live ----------
async function tick() {
  if (busy || document.hidden) return;
  busy = true;
  try {
    const { data, age, error } = await get("uk"), now = performance.now(), seen = new Set(); bad = !!error;
    for (const [id, x, y, turn, late, op, kind, line, to, from, head] of data.trains) {
      const at = [x / 1e5, y / 1e5], old = trains.get(id), a = old && Math.hypot(old.now[0] - at[0], old.now[1] - at[1]) < 0.08 ? old.now : at, t = { id, a, b: at, now: a, start: now, turn, late, op: data.names[op], kind: ["passenger", "empty", "freight"][kind], line, to: data.names[to], from: data.names[from], head };
      t.text = old?.text ?? `${t.line} ${t.from} ${t.to} ${t.op} ${head}`.toLowerCase(); trains.set(id, t); seen.add(id);
    }
    if (!error) for (const id of trains.keys()) if (!seen.has(id)) trains.delete(id);
    good = Date.now() - age; showList(); draw(true); load();
    if (location.hash.startsWith("#t")) { const id = location.hash.slice(1); history.replaceState(null, "", location.pathname); if (trains.has(id)) pick(id, true); } // sent here from a station board on the other map
  } catch { bad = true; } finally { busy = false; }
  showState();
}
tick(); setInterval(tick, POLL); setInterval(showState, 1000);
document.addEventListener("visibilitychange", tick);
