// Downloads Great Britain's railway from OpenStreetMap, in tiles, and the official station list. Usage: node tools/download-railway.mjs FOLDER [OVERPASS SERVER]
// The two tiles east of Scotland are only sea, so they are skipped. One tile at a time, with a pause between, because the map server is shared. Run it again to fetch any tile that failed.
import { existsSync, writeFileSync } from "node:fs";
const SERVER = process.argv[3] ?? "https://overpass-api.de/api/interpreter";
const dir = process.argv[2], lat = [49.9, 51, 52, 53, 54, 55.5, 57, 58.8], lon = [-6.4, -3.5, -1.5, 1.9], jobs = [];
for (let y = 1; y < lat.length; y++) for (let x = 1; x < lon.length; x++) if (y < 6 || x < 3) jobs.push([`rail-${y}-${x}.json`, `[out:json][timeout:60];way[railway=rail][!service](${lat[y - 1]},${lon[x - 1]},${lat[y]},${lon[x]});out tags geom qt;`]);
async function save(name, url, body) {
  if (existsSync(`${dir}/${name}`)) return;
  const r = await fetch(url, { method: body ? "POST" : "GET", body: body && new URLSearchParams({ data: body }), headers: { "user-agent": "train-map-build" }, signal: AbortSignal.timeout(70_000) }), t = await r.text();
  if (!r.ok || (body && (!t.includes('"elements"') || t.includes('"remark"')))) { console.log(name, "busy or failed", r.status); return false; }
  writeFileSync(`${dir}/${name}`, t); console.log(name, (t.length / 1e6).toFixed(1) + " MB");
}
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
await save("naptan.csv", "https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=csv&atcoAreaCodes=910");
for (const [name, query] of jobs) for (let go = 1; go <= 6; go++) {
  if (existsSync(`${dir}/${name}`)) break;
  if (await save(name, SERVER, query).catch((e) => { console.log(name, e.message); return false; }) !== false) { await wait(3); break; }
  await wait(20 * go);
}
console.log("Missing:", jobs.filter(([n]) => !existsSync(`${dir}/${n}`)).map(([n]) => n).join(" ") || "none");
