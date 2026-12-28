// Turns Xplore Dundee's web pages and feeds into small, plain JSON.
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", pound: "£" };
export const text = (h = "") => h.replace(/<[^>]*>/g, " ")
  .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(/x/i.test(e[1]) ? parseInt(e.slice(2), 16) : +e.slice(1)) : NAMED[e] ?? m)
  .replace(/\s+/g, " ").trim();
const colour = (s, d) => /^#[\da-f]{3,8}$/i.test(s ?? "") ? s : d;

// Lines on the services page. Aberdeen services run by the same company are left out.
export function parseLines(html) {
  const out = new Map();
  for (const m of html.matchAll(/href="\/services\/TRDU\/([\w-]+)"\s+class="line-block[^>]*?background-color:\s*(#\w+);\s*color:\s*(#\w+)[^>]*?data-name="([^"]*)"[\s\S]*?line-list__line__description">([^<]*)</g)) {
    const [, id, bg, fg, name, about] = m;
    if (!out.has(id) && !/aberdeen/i.test(name + about)) out.set(id, { id, name: text(name), about: text(about), bg: colour(bg, "#204C2C"), fg: colour(fg, "#FFFFFF") });
  }
  return [...out.values()];
}

export function parseBuses(geo) {
  return geo.features.filter((f) => f.geometry?.coordinates?.every(Number.isFinite) && f.properties?.vehicle).map(({ geometry: g, properties: p }) => ({
    id: String(p.vehicle), at: g.coordinates, line: String(p.line), to: p.destination ?? "", bearing: Number.isFinite(p.bearing) ? p.bearing : null,
    bg: colour(p.background, "#204C2C"), fg: colour(p.foreground, "#FFFFFF"),
    plate: p.meta?.number_plate ?? "", model: [p.meta?.make, p.meta?.model].filter(Boolean).join(" "), deck: p.meta?.type === "doubleDeckerBus" ? 2 : 1,
  }));
}

// The site repeats the same shape many times over: keep each once.
export function parseShapes(geo) {
  const seen = new Map();
  for (const f of geo.features) if (f.geometry?.type === "LineString") seen.set(JSON.stringify(f.geometry.coordinates), f.geometry.coordinates);
  // Shapes that only join up stops with straight lines have few points; use them only when nothing better exists.
  const all = [...seen.values()], good = all.filter((s) => s.length > 80);
  return good.length ? good : all;
}

export const parseStops = (geo) => geo.features.map((f) => ({ id: f.properties.atcoCode, name: f.properties.commonName, at: f.geometry.coordinates }));

export function parseDepartures(html) {
  return [...html.matchAll(/<a class="single-visit single-visit--(\w+)[\s\S]*?<\/a>/g)].map(([h, kind]) => {
    const get = (c) => text(h.match(new RegExp(`${c}"[^>]*>([\\s\\S]*?)</div>`))?.[1]);
    return { line: get("single-visit__name"), to: get("single-visit__description"), due: get("single-visit__arrival-time__cell"), live: kind === "expected", bg: colour(h.match(/background-color:\s*(#\w+)/)?.[1], "#204C2C"), time: h.match(/[?;&]time=(\d\d:\d\d)/)?.[1], path: h.match(/href="(\/journey\/[^"]+)"/)?.[1].replace(/&amp;/g, "&") };
  });
}
// The stops a journey still has to make after the one it was opened from.
export function parseCalls(html, stop, time) {
  const all = [...html.matchAll(/data-atcocode="(\w+)" data-time="(\d\d:\d\d)"[\s\S]*?__button__stop">([\s\S]*?)<\/div>/g)].map(([, id, at, name]) => ({ id, at, name: text(name) }));
  let i = all.findIndex((s) => s.id === stop && s.at === time); if (i < 0) i = all.findIndex((s) => s.id === stop);
  return i < 0 ? [] : all.slice(i + 1).map((s) => [s.name, s.at]);
}

export function parseAlerts(html) {
  return html.split(/<div class="disruption-item[ "]/).slice(1).map((h) => ({
    title: text(h.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1]), when: text(h.match(/__meta">([\s\S]*?)<\/p>/)?.[1]),
    lines: [...new Set([...h.matchAll(/data-id="TRDU:([\w-]+)"/g)].map((m) => m[1]))],
    body: text(h.match(/<\/ul>\s*((?:<p>[\s\S]*?<\/p>\s*)+)/)?.[1]),
  })).filter((a) => a.title);
}

// ---------- bustimes.org: every other operator ----------
const COMPANY = [[/^embr/, "Ember"], [/^flix/, "FlixBus"], [/^mega/, "Megabus"], [/^loth/, "Lothian"], [/^ecbu/, "East Coast Buses"], [/^(sc|st)/, "Stagecoach"]];
export function company(v) {
  const code = v?.url?.match(/^\/vehicles\/([a-z]+)-/)?.[1];
  return COMPANY.find(([r]) => r.test(code ?? ""))?.[1] ?? (/^flixbus/i.test(v?.name ?? "") ? "FlixBus" : "Other operators");
}
export function parseAround(list, areaOf, now) {
  return list.flatMap((v) => {
    if (!v.coordinates?.every(Number.isFinite) || !v.service?.line_name || !v.service_id) return [];
    if (now - Date.parse(v.datetime) > 10 * 60_000 || /\/vehicles\/trdu-/.test(v.vehicle?.url ?? "")) return []; // out of date, or already in Xplore's own feed
    const area = areaOf(v.coordinates);
    if (!area) return [];
    return [{ id: "b" + v.id, at: v.coordinates, line: String(v.service.line_name), svc: v.service_id, to: text(v.destination), bearing: Number.isFinite(v.heading) ? v.heading : null, op: company(v.vehicle), vehicle: text(v.vehicle?.name), late: Number.isFinite(v.delay) ? v.delay : null, area }];
  });
}
// Routes arrive in short pieces: join each one to the piece it carries on from.
export function parseService(j) {
  const shapes = [];
  for (const c of (j.geometry?.type === "LineString" ? [j.geometry.coordinates] : j.geometry?.coordinates ?? []).filter((s) => s.length > 1)) {
    const last = shapes.at(-1), end = last?.at(-1);
    if (end && Math.abs(end[0] - c[0][0]) < 1e-4 && Math.abs(end[1] - c[0][1]) < 1e-4) last.push(...c.slice(1)); else shapes.push([...c]);
  }
  const seen = new Map(shapes.map((s) => [JSON.stringify(s), s]));
  return { shapes: [...seen.values()], stops: (j.stops?.features ?? []).flatMap((f) => { const id = f.properties?.url?.match(/\/stops\/(\w+)/)?.[1]; return id ? [{ id, name: text(f.properties.name), at: f.geometry.coordinates }] : []; }) };
}
export function parseTimes(html) {
  const table = html.match(/<table>[\s\S]*?<\/table>/)?.[0] ?? "";
  return [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].flatMap(([, r]) => {
    const cells = [...r.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]), bus = cells[1]?.match(/<div class="vehicle">([\s\S]*?)<\/div>/), url = bus?.[1].match(/href="([^"]+)"/)?.[1] ?? "";
    const [line, to, time, expected] = [cells[0], cells[1]?.replace(bus?.[0] ?? "", ""), cells[2], cells[3]].map(text);
    return line && time ? [{ line, to, time, expected, service: cells[0].match(/\/services\/([\w-]+)/)?.[1] ?? line, vehicle: text(bus?.[1]), op: !bus ? null : /\/trdu-/.test(url) ? "Xplore Dundee" : company({ url, name: "" }) }] : [];
  });
}
