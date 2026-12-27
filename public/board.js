// Stations on the map, and the departure board that opens when one is clicked. Both maps use this.
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const get = async (path) => { const r = await fetch("/api/" + path), j = await r.json(); if (!r.ok) throw new Error(j.error); return j.data; };

// train: called with the id of a train to show. minzoom: when stations appear. before: the layer to draw them under. blocked: true if a click belongs to something else.
export function addBoards(map, { train, minzoom = 8, before, blocked = () => false }) {
  let list = [], open = null, data = null, side = "departures", chosen = null, failed = false;
  const box = el("section", { id: "board", hidden: true }); box.setAttribute("aria-label", "Station board"); document.body.append(box);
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
  async function load() {
    const code = open; if (!code) return;
    try { const d = await get("station/" + code); if (open !== code) return; data = d; failed = false; } catch { if (open !== code) return; failed = true; }
    draw();
  }
  function show(code, move) {
    const s = list.find((x) => x[0] === code); if (code !== open) { data = null; chosen = null; side = "departures"; }
    open = code; failed = false; box.hidden = false; draw(); load();
    if (move && s) map.flyTo({ center: [s[2], s[3]], zoom: Math.max(map.getZoom(), 13), animate: !calm.matches });
  }
  function close() { open = data = null; box.hidden = true; box.replaceChildren(); drawn = ""; }
  const button = (act, text, fn, on) => { const b = el("button", { type: "button", textContent: text, onclick: fn }); b.dataset.act = act; if (on !== undefined) b.setAttribute("aria-pressed", on); return b; };
  let drawn = "";
  function draw() {
    // Redraw only when something changed, so the scrolling line is not sent back to its start.
    const now = JSON.stringify([open, data, side, chosen, failed]); if (now === drawn) return; drawn = now;
    const had = box.contains(document.activeElement) ? document.activeElement.dataset.act : null, name = data?.name ?? list.find((x) => x[0] === open)?.[1] ?? "Station", dep = side === "departures";
    const line = box.querySelector(".calls span"), old = line && { text: line.textContent, at: line.getAnimations?.()[0]?.currentTime };
    const flip = (s) => () => { side = s; chosen = null; draw(); };
    const head = el("header", {}, el("h2", { textContent: name }), button("departures", "Departures", flip("departures"), dep), button("arrivals", "Arrivals", flip("arrivals"), !dep), button("close", "Close", close));
    const screen = el("div", { className: "screen" }), rows = data?.[side] ?? [];
    if (!data) screen.append(el("p", { textContent: failed ? "Times unavailable. Trying again" : "Please wait" }));
    else if (!rows.length) screen.append(el("p", { textContent: `No ${side} in the next two hours` }));
    else {
      const table = el("table", {}, el("thead", {}, el("tr", {}, ...["Time", dep ? "Destination" : "Origin", "Plat", "Expected"].map((t) => el("th", { textContent: t, scope: "col" }))))), body = el("tbody");
      const key = (r) => [r.time, r.place, r.op, r.platform, ...(r.calls ?? []).map((c) => c[0])].join("|"), main = rows.find((r) => key(r) === chosen) ?? rows[0];
      const choose = (r) => { chosen = key(r); draw(); box.querySelector(".more")?.scrollIntoView({ block: "nearest" }); };
      for (const r of rows) {
        const b = button("row " + key(r), r.place, (e) => { e.stopPropagation(); choose(r); }), late = r.status === "Cancelled" || /\d/.test(r.status);
        const tr = el("tr", { className: (r === main ? "main " : "") + (r.status === "Cancelled" ? "off" : ""), onclick: () => { choose(r); } }, el("td", { textContent: r.time }), el("td", {}, b), el("td", { textContent: r.platform }), el("td", { textContent: r.status, className: late ? "late" : "" }));
        body.append(tr);
        if (r !== main) continue;
        const stops = r.calls?.map(([n, t]) => `${n} (${t})`) ?? [], words = r.status === "Cancelled" ? `This ${r.op} service has been cancelled.` : dep ? `Calling at: ${stops.length > 1 ? stops.slice(0, -1).join(", ") + " and " + stops.at(-1) : (stops[0] ?? r.place) + " only"}.   ${r.op} ${r.bus ? "replacement bus" : "service"}.` : `${r.op} ${r.bus ? "replacement bus" : "service"} from ${r.place}.`;
        const text = el("span", { textContent: words }), calls = el("div", { className: "calls" }, text), cell = el("td", { colSpan: 4 }, calls);
        if (r.id) cell.append(button("train", "Show this train on the map", (e) => { e.stopPropagation(); if (matchMedia("(max-width: 760px)").matches) close(); train(r.id); }));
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
    box.replaceChildren(head, screen, el("p", { className: "clock", textContent: time() }), el("p", { className: "note", textContent: failed && data ? "These times are out of date. Trying again." : "Unofficial. Platforms, and times marked Planned, are from the timetable and can change." }));
    screen.scrollTop = top;
    if (had) [...box.querySelectorAll("button")].find((b) => b.dataset.act === had)?.focus();
  }
  const time = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Europe/London" });
  setInterval(() => { const c = box.querySelector(".clock"); if (c) c.textContent = time(); }, 1000);
  setInterval(() => { if (!document.hidden) load(); }, 15_000);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) close(); });
  if (map.isStyleLoaded()) layers(); else map.on("style.load", () => setTimeout(layers)); // after the page's own layers
  stations();
  return { show, close, find: (words) => words.length ? list.filter((s) => words.every((w) => s[1].toLowerCase().includes(w))).sort((a, b) => a[1].length - b[1].length).slice(0, 4) : [] };
}
