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
    return { line: get("single-visit__name"), to: get("single-visit__description"), due: get("single-visit__arrival-time__cell"), live: kind === "expected", bg: colour(h.match(/background-color:\s*(#\w+)/)?.[1], "#204C2C") };
  });
}

export function parseAlerts(html) {
  return html.split(/<div class="disruption-item[ "]/).slice(1).map((h) => ({
    title: text(h.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1]), when: text(h.match(/__meta">([\s\S]*?)<\/p>/)?.[1]),
    lines: [...new Set([...h.matchAll(/data-id="TRDU:([\w-]+)"/g)].map((m) => m[1]))],
    body: text(h.match(/<\/ul>\s*((?:<p>[\s\S]*?<\/p>\s*)+)/)?.[1]),
  })).filter((a) => a.title);
}
