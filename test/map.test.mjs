import test from "node:test"; import assert from "node:assert/strict";
import { along, measure, metres, plan } from "../public/motion.js";
import { parseAlerts, parseBuses, parseDepartures, parseLines, parseShapes, text } from "../parse.mjs";
// An L-shaped street: east for about 620 m, then north for about 560 m.
const L = [[-2.98, 56.46], [-2.97, 56.46], [-2.97, 56.465]];
test("a bus turns the corner instead of cutting across it", () => {
  const p = plan([-2.975, 56.46], [-2.97, 56.4625], [measure(L)]);
  assert.ok(Math.min(...p.points.map((q) => metres(q, L[1]))) < 1);
  assert.ok(Math.abs(p.d.at(-1) - (metres([-2.975, 56.46], L[1]) + metres(L[1], [-2.97, 56.4625]))) < 2);
  assert.deepEqual(along(p, 1).at, [-2.97, 56.4625]); assert.deepEqual(along(p, 0).at, [-2.975, 56.46]);
  assert.ok(Math.abs(along(p, 0.2).bearing - 90) < 1); assert.ok(along(p, 0.9).bearing < 1);
});
test("off the route, or against its direction, it goes straight", () => {
  assert.equal(plan([-2.975, 56.47], [-2.97, 56.472], [measure(L)]).points.length, 2);
  assert.equal(plan([-2.97, 56.4625], [-2.975, 56.46], [measure(L)]).points.length, 2);
});
test("a bus that has not moved stays put", () => { const p = [-2.97, 56.46]; assert.deepEqual(along(plan(p, p, []), 0.5).at, p); });
test("lines are read once each and Aberdeen ones left out", () => {
  const row = (id, about) => `<a href="/services/TRDU/${id}"\n class="line-block " style="background-color: #0046C2; color:#FFFFFF" data-id="TRDU:${id}" data-name="${id}" data-type="line"></a><p class="line-list__line__description">${about}</p>`;
  assert.deepEqual(parseLines(row(5, "A &amp; B") + row(14, "Kingswells to Aberdeen") + row(5, "A")), [{ id: "5", name: "5", about: "A & B", bg: "#0046C2", fg: "#FFFFFF" }]);
});
test("buses without a position are skipped and odd colours replaced", () => {
  const f = (c, p) => ({ geometry: { coordinates: c }, properties: { vehicle: "1", line: "5", ...p } });
  const b = parseBuses({ features: [f([-3, 56], { background: "red;x", bearing: 0 }), f([null, 56])] });
  assert.equal(b.length, 1); assert.equal(b[0].bg, "#204C2C"); assert.equal(b[0].bearing, 0);
});
test("repeated route shapes are kept once", () => { const f = { geometry: { type: "LineString", coordinates: L } }; assert.equal(parseShapes({ features: [f, f] }).length, 1); });
test("departures say whether they are live", () => {
  const v = (k, n) => `<a class="single-visit single-visit--${k}" href="#"><div class="single-visit__highlight" style="background-color:#002464;"></div><div class="single-visit__name">${n}</div><div class="single-visit__description">Ninewells </div><div class="single-visit__arrival-time"> <div class="single-visit__arrival-time__cell">7 mins</div></div></a>`;
  assert.deepEqual(parseDepartures(v("expected", "5a") + v("aimed", "10")).map((d) => [d.line, d.to, d.due, d.live]), [["5a", "Ninewells", "7 mins", true], ["10", "Ninewells", "7 mins", false]]);
});
test("alerts and entities", () => {
  assert.equal(text("Mill O&#039; Mains"), "Mill O' Mains");
  const [a] = parseAlerts('<div class="disruption-item disruption-item--line"><h3 class="x"> Delays </h3><p class="disruption-item__meta">Today</p><ul><li><a data-id="TRDU:FLY"></a></li></ul> <p>Roadworks.</p></div>');
  assert.deepEqual(a, { title: "Delays", when: "Today", lines: ["FLY"], body: "Roadworks." });
});
import { areaOf } from "../areas.mjs";
import { company, parseAround, parseService, parseTimes } from "../parse.mjs";
test("towns fall in the right area", () => {
  const at = { dundee: [[-2.97, 56.46]], fife: [[-2.8, 56.34], [-2.7, 56.222], [-3.72, 56.07]], angus: [[-2.585, 56.558], [-2.467, 56.71]], null: [[-3.43, 56.395], [-3.19, 55.95], [-3.42, 56.205]] };
  for (const [a, ps] of Object.entries(at)) for (const p of ps) assert.equal(String(areaOf(p)), a);
  assert.ok(areaOf([-2.945, 56.448])); // the middle of the Tay Road Bridge
});
test("other companies' buses: old, duplicate and distant ones are left out", () => {
  const now = Date.parse("2026-12-24T19:44:30Z"), v = (o) => ({ id: 1, coordinates: [-2.8, 56.34], datetime: "2026-12-24T19:44:07Z", destination: "St Andrews", service_id: 5, service: { line_name: "X58" }, vehicle: { url: "/vehicles/scfi-54317", name: "54317" }, delay: 180, ...o });
  const out = parseAround([v(), v({ datetime: "2026-12-24T19:20:00Z" }), v({ vehicle: { url: "/vehicles/trdu-8901" } }), v({ coordinates: [-3.19, 55.95] }), v({ service: undefined })], areaOf, now);
  assert.equal(out.length, 1); assert.deepEqual([out[0].op, out[0].late, out[0].area], ["Stagecoach", 180, "fife"]);
  assert.equal(company({ name: "FlixBus" }), "FlixBus");
});
test("route pieces are joined, and empty ones ignored", () => {
  const j = { geometry: { type: "MultiLineString", coordinates: [[], [L[0], L[1]], [L[1], L[2]], [[-3, 56], [-3.1, 56]]] }, stops: { features: [{ geometry: { coordinates: L[0] }, properties: { name: "A &amp; B", url: "/stops/64006819" } }] } };
  const s = parseService(j); assert.deepEqual(s.shapes.map((x) => x.length), [3, 2]); assert.deepEqual(s.stops, [{ id: "64006819", name: "A & B", at: L[0] }]);
});
test("expected times count as live", () => {
  const row = (x) => `<tr> <td class="nowrap"><a href="#">64</a></td> <td>St Andrews</td> <td><a>20:42</a></td>${x} </tr>`;
  assert.deepEqual(parseTimes(`<table><tr><th></th></tr>${row("")}${row("<td>20:45</td>")}</table>`), [{ line: "64", to: "St Andrews", due: "20:42", live: false }, { line: "64", to: "St Andrews", due: "20:45", live: true }]);
});
import { Tracker, local, parsePlaces, parseSchedule, timetable, track } from "../trains.mjs";
const CORPUS = [["DUNDETB", "DEE", "03054"], ["BRFYFRY", "BYF", "03041"], ["ARBROTH", "ARB", "03023"], ["ABRDEEN", "ABD", "02050"], ["DNDEJN", "", "03053"]].map(([TIPLOC, a, STANOX]) => ({ TIPLOC, "3ALPHA": a || " ", STANOX, NLCDESC: TIPLOC }));
const places = parsePlaces(CORPUS), stopAt = (tiploc_code, arrival, departure, pub = true) => ({ tiploc_code, arrival, departure, pass: null, public_arrival: pub ? arrival : null, public_departure: pub ? departure : null });
const plan1 = (o = {}, cat = "OO") => parseSchedule(JSON.stringify({ JsonScheduleV1: { CIF_train_uid: "A1", CIF_stp_indicator: "P", schedule_start_date: "2026-12-01", schedule_end_date: "2027-05-01", schedule_days_runs: "1111111", schedule_segment: { signalling_id: "1A23", CIF_train_category: cat, schedule_location: [stopAt("DUNDETB", null, "2000"), stopAt("BRFYFRY", "2005", "2006"), stopAt("ARBROTH", "2020", "2021"), stopAt("ABRDEEN", "2110", null)] }, ...o } }), places, new Set(["DEE", "BYF", "ARB"]));
const at = (t) => Date.parse(`2026-12-24T${t}Z`), move = (stanox, type, planned, actual, next) => ({ header: { msg_type: "0003" }, body: { train_id: "031A23M424", loc_stanox: stanox, event_type: type, planned_timestamp: String(at(planned)), actual_timestamp: String(at(actual)), next_report_stanox: next } });
const tracker = (list) => { const t = new Tracker(areaOf); t.table = timetable(list); return t; };
test("a train glides along the track, and waits at the next place it must report from", () => {
  const t = tracker([{ ...plan1(), op: "ScotRail" }]);
  t.report(move("03054", "DEPARTURE", "20:00:00", "20:03:00", "03041"), at("20:03:05"));
  const [a] = t.list(at("20:04:00")), [b] = t.list(at("20:06:00")), [c] = t.list(at("20:12:00"));
  assert.deepEqual([a.line, a.to, a.op, a.late, a.next.due], ["20:00", "Aberdeen", "ScotRail", 180, "20:08"]);
  assert.ok(b.at[0] > a.at[0]); assert.match(a.where, /^Between Dundee and Broughty Ferry$/);
  assert.match(c.where, /Broughty Ferry$/); assert.equal(c.late, 420); // no report yet, so it is at least 7 minutes late
});
test("cancelled trains, cancelled dates and empty trains are not shown", () => {
  const go = move("03054", "DEPARTURE", "20:00:00", "20:00:00", "03041"), off = { ...plan1({ CIF_stp_indicator: "C", schedule_segment: {} }) };
  assert.equal(tracker([plan1(), off]).match(go.body, 0, local(at("20:00:00"))), null);
  assert.equal(plan1({}, "EE").calls, undefined);
  const t = tracker([plan1()]); t.report(go, at("20:00:05")); assert.equal(t.list(at("20:01:00")).length, 1);
  t.report({ header: { msg_type: "0002" }, body: { train_id: "031A23M424" } }, at("20:01:00")); assert.equal(t.list(at("20:01:05")).length, 0);
});
test("track between stations is about as long as the real railway", () => { for (const [a, b, km] of [["DEE", "ARB", 27], ["LEU", "DEE", 13], ["INK", "KDY", 20]]) assert.ok(Math.abs(track(a, b).at.at(-1) / 1000 - km) < 2, a + b); });
