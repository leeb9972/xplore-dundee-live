// Stations on the map, and the board that opens when a station or a bus stop is clicked. Both maps use this.
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const get = async (path) => { const r = await fetch("/api/" + path), j = await r.json(); if (!r.ok) throw new Error(j.error); return j.data; };

const HEADING = { N: "north", NE: "northeast", E: "east", SE: "southeast", S: "south", SW: "southwest", W: "west", NW: "northwest" };

// extra: given a bus on a stop's board, returns [label, action] for a button, or nothing. train: called with the id of a train to show. minzoom: when stations appear. before: the layer to draw them under. blocked: true if a click belongs to something else.
export function addBoards(map, { train, extra = () => null, minzoom = 8, before, blocked = () => false }) {
  let list = [], open = null, stop = null, data = null, side = "departures", chosen = null, failed = false;
  const box = el("section", { id: "board", hidden: true }); document.body.append(box);
  const feature = ([code, name, x, y]) => ({ type: "Feature", properties: { code, name }, geometry: { type: "Point", coordinates: [x, y] } });
  function layers() {
    if (map.getSource("stations")) return;
    map.addSource("stations", { type: "geojson", data: { type: "FeatureCollection", features: list.map(feature) } });
    const under = before && map.getLayer(before) ? before : undefined;
    map.addLayer({ id: "stations", type: "circle", source: "stations", minzoom, paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 2.5, 11, 5, 15, 9], "circle-color": "#ffb52e", "circle-stroke-color": "#15120c", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 8, 1, 12, 2.5] } }, under);
    map.addLayer({ id: "station-names", type: "symbol", source: "stations", minzoom: Math.max(minzoom, 10), layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-offset": [0, -1], "text-anchor": "bottom", "text-padding": 4 }, paint: { "text-color": "#15120c", "text-halo-color": "#ffdf9f", "text-halo-width": 2 } }, under);
    for (const l of ["stations", "station-names"]) {
      map.on("click", l, (e) => { if (!e.defaultPrevented && (l === "station-names" || !blocked(e))) { e.preventDefault(); show(e.features[0].properties.code); } });
      map.on("mouseenter", l, () => { map.getCanvas().style.cursor = "pointer"; }); map.on("mouseleave", l, () => { map.getCanvas().style.cursor = ""; });
    }
  }
  async function stations() {
    try { list = await get("stations"); map.getSource("stations")?.setData({ type: "FeatureCollection", features: list.map(feature) }); }
    catch { setTimeout(stations, 20_000); } // the timetable takes a minute to load after a restart
  }
  const onward = new Map(); // where each bus goes next, by journey. null while being fetched
  async function loadCalls(key) {
    onward.set(key, null); if (onward.size > 200) onward.delete(onward.keys().next().value);
    try { onward.set(key, await get("calls/" + encodeURIComponent(key))); if (stop) draw(); } catch { setTimeout(() => onward.delete(key), 60_000); }
  }
  async function load() {
    const code = open; let fresh = false; if (!code) return;
    try { const d = await get((stop ? "stop/" : "station/") + code); if (open !== code) return; fresh = !data; data = d; failed = false; } catch { if (open !== code) return; failed = true; }
    draw(); if (fresh && stop) uncover();
  }
  function show(code, move) {
    const s = list.find((x) => x[0] === code); if (code !== open) { data = null; chosen = null; side = "departures"; }
    stop = null; mark(); open = code; failed = false; box.hidden = false; draw(); load();
    if (move && s) map.flyTo({ center: [s[2], s[3]], zoom: Math.max(map.getZoom(), 13), animate: !calm.matches });
  }
  // s: { id, name, place, heading, at } of a bus stop.
  function showStop(s) {
    if (s.id !== open) { data = null; chosen = null; }
    stop = s; open = s.id; failed = false; box.hidden = false; mark(); draw(); load();
  }
  // Keep the stop in sight when the board would cover it.
  function uncover() {
    const p = map.project(stop.at), m = map.getContainer().getBoundingClientRect(), b = box.getBoundingClientRect();
    if (p.y + m.top > b.top - 20 && p.x + m.left > b.left - 20 && p.x + m.left < b.right + 20) map.easeTo({ center: stop.at, offset: [0, Math.min(0, (Math.max(b.top, m.top + 80) - m.top) / 2 - m.height / 2)], animate: !calm.matches });
  }
  // A ring round the stop whose board is open.
  function mark() {
    if (!map.getSource("stop-on")) { if (!stop) return; map.addSource("stop-on", { type: "geojson", data: { type: "FeatureCollection", features: [] } }); map.addLayer({ id: "stop-on", type: "circle", source: "stop-on", paint: { "circle-radius": 11, "circle-color": "#ffb52e", "circle-stroke-color": "#15120c", "circle-stroke-width": 3 } }); }
    map.getSource("stop-on").setData({ type: "FeatureCollection", features: stop ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: stop.at } }] : [] });
  }
  function close() { open = data = stop = null; mark(); box.hidden = true; box.replaceChildren(); drawn = ""; }
  const button = (act, text, fn, on) => { const b = el("button", { type: "button", textContent: text, onclick: fn }); b.dataset.act = act; if (on !== undefined) b.setAttribute("aria-pressed", on); return b; };
  let drawn = "";
  function draw() {
    // Redraw only when something changed, so the scrolling line is not sent back to its start.
    const now = JSON.stringify([open, data, side, chosen, failed, stop && [...onward]]); if (now === drawn) return; drawn = now;
    const had = box.contains(document.activeElement) ? document.activeElement.dataset.act : null, name = stop?.name ?? data?.name ?? list.find((x) => x[0] === open)?.[1] ?? "Station", dep = !!stop || side === "departures";
    const line = box.querySelector(".calls span"), old = line && { text: line.textContent, at: line.getAnimations?.()[0]?.currentTime };
    const flip = (s) => () => { side = s; chosen = null; draw(); };
    box.className = stop ? "stop" : ""; box.setAttribute("aria-label", stop ? "Bus stop board" : "Station board");
    const title = el("h2", { textContent: name }), where = stop && [stop.place, HEADING[stop.heading] && `buses heading ${HEADING[stop.heading]}`].filter(Boolean).join(", "); if (where) title.append(el("small", { textContent: where }));
    const head = el("header", {}, title, ...(stop ? [] : [button("departures", "Departures", flip("departures"), dep), button("arrivals", "Arrivals", flip("arrivals"), !dep)]), button("close", "Close", close));
    const screen = el("div", { className: "screen" }), rows = (stop ? data?.rows : data?.[side]) ?? [];
    if (!data) screen.append(el("p", { textContent: failed ? "Times unavailable. Trying again" : "Please wait" }));
    else if (!rows.length) screen.append(el("p", { textContent: stop ? (data.missing.length ? "Times unavailable. Trying again" : "No more buses listed today") : `No ${side} in the next two hours` }));
    else {
      const table = el("table", {}, el("thead", {}, el("tr", {}, ...(stop ? ["Line", "Destination", "Time", "Due"] : ["Time", dep ? "Destination" : "Origin", "Plat", "Expected"]).map((t) => el("th", { textContent: t, scope: "col" }))))), body = el("tbody");
      const key = (r) => stop ? [r.line, r.time, r.to].join("|") : [r.time, r.place, r.op, r.platform, ...(r.calls ?? []).map((c) => c[0])].join("|"), main = rows.find((r) => key(r) === chosen) ?? rows[0];
      const choose = (r) => { chosen = key(r); draw(); box.querySelector(".more")?.scrollIntoView({ block: "nearest" }); };
      for (const r of rows) {
        const cells = stop ? [r.line, r.to, r.time, r.due] : [r.time, r.place, r.platform, r.status];
        const b = button("row " + key(r), cells[1], (e) => { e.stopPropagation(); choose(r); }), late = !stop && (r.status === "Cancelled" || /\d/.test(r.status));
        const tr = el("tr", { className: (r === main ? "main " : "") + ([r.status, r.due].includes("Cancelled") ? "off" : stop && !r.live ? "plan" : ""), onclick: () => { choose(r); } }, el("td", { textContent: cells[0] }), el("td", {}, b), el("td", { textContent: cells[2] }), el("td", { textContent: cells[3], className: late ? "late" : "" }));
        body.append(tr);
        if (r !== main) continue;
        if (stop && r.key && !onward.has(r.key)) loadCalls(r.key);
        const stops = (stop ? onward.get(r.key) : r.calls)?.map(([n, t]) => `${n} (${t})`) ?? [], words = stop ? stopWords(r, stops) : r.status === "Cancelled" ? `This ${r.op} service has been cancelled.` : dep ? `${calling(stops, r.place)}   ${r.op} ${r.bus ? "replacement bus" : "service"}.` : `${r.op} ${r.bus ? "replacement bus" : "service"} from ${r.place}.`;
        const text = el("span", { textContent: words }), calls = el("div", { className: "calls" }, text), cell = el("td", { colSpan: 4 }, calls);
        const more = stop ? extra(r) : r.id && ["Show this train on the map", () => train(r.id)];
        if (more) cell.append(button("train", more[0], (e) => { e.stopPropagation(); if (stop || matchMedia("(max-width: 760px)").matches) close(); more[1](); }));
        body.append(el("tr", { className: "more" }, cell));
        requestAnimationFrame(() => {
          const over = text.offsetWidth - calls.clientWidth; if (calm.matches || over <= 0) return calls.classList.toggle("wrap", calm.matches);
          const a = text.animate([{ transform: `translateX(${calls.clientWidth}px)` }, { transform: `translateX(${-text.offsetWidth}px)` }], { duration: (text.offsetWidth + calls.clientWidth) * 11, iterations: Infinity });
          a.currentTime = old?.text === words && old.at != null ? old.at : calls.clientWidth * 11; // start with the words in view
        });
      }
      table.append(body); screen.append(table);
    }
    const top = box.querySelector(".screen")?.scrollTop ?? 0;
    box.replaceChildren(head, screen, el("p", { className: "clock", textContent: time() }), el("p", { className: "note", textContent: failed && data ? "These times are out of date. Trying again." : stop ? (data?.missing.length ? `Times for ${data.missing[0]} are unavailable at the moment. ` : "") + "Unofficial. Due times are live. Buses marked Planned are from the timetable and may not be tracked." : "Unofficial. Platforms, and times marked Planned, are from the timetable and can change." }));
    screen.scrollTop = top;
    if (had) [...box.querySelectorAll("button")].find((b) => b.dataset.act === had)?.focus();
  }
  const calling = (stops, only) => `Calling at: ${stops.length > 1 ? stops.slice(0, -1).join(", ") + " and " + stops.at(-1) : (stops[0] ?? only) + " only"}.`;
  const stopWords = (r, stops) => r.due === "Cancelled" ? `This ${r.op} bus has been cancelled.` : [stops.length ? calling(stops) + "  " : `${r.line} to ${r.to}.`, r.op && `${r.op} service.`, r.vehicle && `Bus ${r.vehicle}.`].filter(Boolean).join(" ");
  const time = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Europe/London" });
  setInterval(() => { const c = box.querySelector(".clock"); if (c) c.textContent = time(); }, 1000);
  setInterval(() => { if (!document.hidden) load(); }, 15_000);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) close(); });
  if (map.isStyleLoaded()) layers(); else map.on("style.load", () => setTimeout(layers)); // after the page's own layers
  stations();
  return { show, showStop, close, find: (words) => words.length ? list.filter((s) => words.every((w) => s[1].toLowerCase().includes(w))).sort((a, b) => a[1].length - b[1].length).slice(0, 4) : [] };
}
