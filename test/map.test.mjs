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
  const rows = parseTimes(`<table><tr><th></th></tr>${row("")}${row("<td>20:45</td>")}</table>`);
  assert.deepEqual(rows.map((r) => [r.line, r.to, r.time, r.expected]), [["64", "St Andrews", "20:42", ""], ["64", "St Andrews", "20:42", "20:45"]]);
  assert.deepEqual(stopBoard(null, rows, Date.parse("2026-12-28T20:40:00Z")).map((r) => [r.due, r.live]), [["Planned", false], ["5 min", true]]);
});
import { Tracker, local, parsePlaces, parseSchedule, place, timetable, track } from "../trains.mjs";
const CORPUS = [["DUNDETB", "03054"], ["BRFRY", "03041"], ["ARBROTH", "03023"], ["ABRDEEN", "02050"], ["DNDEJN", "03053"]].map(([TIPLOC, STANOX]) => ({ TIPLOC, STANOX, NLCDESC: TIPLOC }));
const places = parsePlaces(CORPUS), stopAt = (tiploc_code, arrival, departure, pub = true) => ({ tiploc_code, arrival, departure, pass: null, public_arrival: pub ? arrival : null, public_departure: pub ? departure : null });
const plan1 = (o = {}, cat = "OO", op = "SR") => parseSchedule(JSON.stringify({ JsonScheduleV1: { CIF_train_uid: "A1", CIF_stp_indicator: "P", atoc_code: op, schedule_start_date: "2026-12-01", schedule_end_date: "2027-05-01", schedule_days_runs: "1111111", schedule_segment: { signalling_id: "1A23", CIF_train_category: cat, schedule_location: [stopAt("DUNDETB", null, "2000"), stopAt("BRFRY", "2005", "2006"), stopAt("ARBROTH", "2020", "2021"), stopAt("ABRDEEN", "2110", null)] }, ...o } }), places);
const at = (t) => Date.parse(`2026-12-24T${t}Z`), move = (stanox, type, planned, actual, next) => ({ header: { msg_type: "0003" }, body: { train_id: "031A23M424", loc_stanox: stanox, event_type: type, planned_timestamp: String(at(planned)), actual_timestamp: String(at(actual)), next_report_stanox: next } });
const tracker = (list) => { const t = new Tracker(); t.table = timetable(list, places); return t; };
const go = move("03054", "DEPARTURE", "20:00:00", "20:00:00", "03041");
test("a train glides along the track, and waits at the next place it must report from", () => {
  const t = tracker([plan1()]);
  t.report(move("03054", "DEPARTURE", "20:00:00", "20:03:00", "03041"), at("20:03:05"));
  const [a] = t.list(at("20:04:00")), [b] = t.list(at("20:06:00")), [c] = t.list(at("20:12:00"));
  assert.deepEqual([a.line, a.to, a.op, a.kind, a.late, a.next.due], ["20:00", "Aberdeen", "ScotRail", "passenger", 180, "20:08"]);
  assert.ok(b.at[0] > a.at[0]); assert.match(a.where, /^Between Dundee and Broughty Ferry$/);
  assert.match(c.where, /Broughty Ferry$/); assert.equal(c.late, 420); // no report yet, so it is at least 7 minutes late
});
test("cancelled trains and cancelled dates are not shown", () => {
  const off = plan1({ CIF_stp_indicator: "C", schedule_segment: {} });
  assert.equal(tracker([plan1(), off]).match(go.body, 0, local(at("20:00:00"))), null);
  const t = tracker([plan1()]); t.report(go, at("20:00:05")); assert.equal(t.list(at("20:01:00")).length, 1);
  t.report({ header: { msg_type: "0002" }, body: { train_id: "031A23M424" } }, at("20:01:00")); assert.equal(t.list(at("20:01:05")).length, 0);
});
test("freight and empty trains are labelled, and buses left out", () => {
  assert.equal(plan1({}, "EE").kind, "empty"); assert.equal(plan1({}, "H4").op, "Freight"); assert.equal(plan1({}, "SS").calls, undefined);
  const t = timetable([plan1({}, "BR")], places); assert.equal(t.heads.size, 0); assert.equal(t.stations.length > 1, true); // a replacement bus is on the boards but never on the map
});
test("a train's details list its stops, and which it has left", () => {
  const t = tracker([plan1()]); t.report(go, at("20:00:05"));
  const d = t.detail("031A23M424", at("20:02:00"));
  assert.deepEqual(d.calls.map((c) => [c.name, c.time, c.gone]), [["Dundee", "20:00", true], ["Broughty Ferry", "20:06", false], ["Arbroath", "20:21", false], ["Aberdeen", "21:10", false]]);
  assert.ok(d.path.length > 20); assert.equal(t.detail("nothing", at("20:02:00")), null);
});
test("a train that runs past midnight keeps its place", () => {
  const p = plan1(); for (let i = 0; i < p.calls.length; i += 4) { p.calls[i + 1] += 13800; p.calls[i + 2] += 13800; } // 23:50, 23:55, 00:10, 01:00
  const t = tracker([p]); t.uids.set("031A23M424", { uid: "A1", date: "2026-12-24", at: 0 });
  const late = Date.parse("2026-12-25T00:11:00Z"), m = move("03023", "DEPARTURE", "20:00:00", "20:00:00", "02050");
  m.body.planned_timestamp = m.body.actual_timestamp = String(late); t.report(m, late + 1000);
  assert.match(t.list(late + 60_000)[0].where, /^Between Arbroath and Aberdeen$/);
});
test("track between stations is about as long as the real railway", () => {
  for (const [a, b, km] of [["DUNDETB", "ARBROTH", 27], ["LEUCHRS", "DUNDETB", 13], ["KNGX", "PBRO", 123], ["RDNGSTN", "DIDCOTP", 27.5], ["CREWE", "STAFFRD", 39.5]]) { const t = track(a, b); assert.ok(t.found, `no track from ${a} to ${b}`); assert.ok(Math.abs(t.at.at(-1) / 1000 - km) < km * 0.05 + 1, `${a} to ${b}: ${t.at.at(-1) / 1000} km`); }
  assert.ok(metres(place(track("KNGX", "PBRO"), 0.5).at, [-0.27, 52.1]) < 15000);
});
import { Signals } from "../signals.mjs";
import { nearest, station } from "../trains.mjs";
const SMART = [["0001", "0002", "03054", "D", 0], ["0004", "0005", "03041", "C", 0]].map(([FROMBERTH, TOBERTH, STANOX, EVENT, o]) => ({ STEPTYPE: "B", TD: "DE", FROMBERTH, TOBERTH, STANOX, EVENT, BERTHOFFSET: String(o) }));
const spots = { "03054": station("DUNDETB").at, "03041": station("BRFRY").at }, passes = (from, to, t) => ({ area_id: "DE", descr: "1A23", from, to, time: String(at(t)) });
const withSignals = () => { const s = new Signals(); s.load(SMART, (x) => spots[x] ?? null); const t = new Tracker(s); t.table = timetable([plan1()], places); t.report(go, at("20:00:05")); return t; };
test("a signal's place is learned from trains timed either side of it", () => {
  const t = withSignals();
  for (let i = 0; i < 3; i++) { // three trains, each passing the signal 2 minutes into a 5 minute run
    const u = withSignals(); u.signals = t.signals;
    u.signal(passes("0001", "0002", "20:00:00"), at("20:00:01")); u.signal(passes("0002", "0004", "20:02:00"), at("20:02:01")); u.signal(passes("0004", "0005", "20:05:00"), at("20:05:01"));
  }
  const way = track("DUNDETB", "BRFRY"), n = nearest(way, t.signals.where("DE00020004")); assert.ok(n.off < 5); assert.ok(Math.abs(n.share - 0.4) < 0.02);
  // A train that reaches the signal a minute late is moved back to it, then held at the next one it has not passed.
  t.signals.learn("DE00040006", place(way, 0.7).at); t.signals.learn("DE00040006", place(way, 0.7).at); t.signals.learn("DE00040006", place(way, 0.7).at);
  t.signal(passes("0001", "0002", "20:00:00"), at("20:00:01")); t.signal(passes("0002", "0004", "20:03:00"), at("20:03:01"));
  assert.ok(Math.abs(nearest(way, t.list(at("20:03:01"))[0].at).share - 0.4) < 0.03);
  assert.ok(Math.abs(nearest(way, t.list(at("20:09:00"))[0].at).share - 0.7) < 0.03);
});
test("a signal move is ignored when two trains could have made it, or it is far away", () => {
  const t = withSignals(), twin = { ...t.trains.get("031A23M424"), berth: null }; t.trains.set("041A23M424", twin); t.heads.get("1A23").add("041A23M424");
  t.signal(passes("0001", "0002", "20:00:10"), at("20:00:11")); assert.equal(t.moves.matched, 0);
  const u = withSignals(); u.signals.areas.set("LO", new Map([["1", [-0.1, 51.5]]])); u.signal({ ...passes("9", "8", "20:00:10"), area_id: "LO" }, at("20:00:11")); assert.equal(u.moves.matched, 0);
});
test("learned positions survive a restart", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs"), { tmpdir } = await import("node:os"), dir = mkdtempSync(tmpdir() + "/signals-"), f = dir + "/s.json", s = new Signals(f);
  for (let i = 0; i < 3; i++) s.learn("DE00020004", [-2.9, 56.46]); s.save(); assert.deepEqual(new Signals(f).where("DE00020004"), [-2.9, 56.46]); rmSync(dir, { recursive: true });
});
test("a station board shows live lateness, calling points and cancellations", () => {
  const full = (uid, head, h) => { const t = (m) => String(h).padStart(2, "0") + m; return parseSchedule(JSON.stringify({ JsonScheduleV1: { CIF_train_uid: uid, CIF_stp_indicator: "P", atoc_code: "SR", schedule_start_date: "2026-12-01", schedule_end_date: "2027-05-01", schedule_days_runs: "1111111", schedule_segment: { signalling_id: head, CIF_train_category: "OO", schedule_location: [{ ...stopAt("DUNDETB", null, t("00")), platform: "4" }, stopAt("BRFRY", t("05"), t("06")), stopAt("ARBROTH", t("20"), null)] } } }), places); };
  const t = new Tracker(); t.table = timetable([full("A1", "1A23", 20), full("B2", "1B45", 21), full("B3", "1B46", 21)], places); // B3 is B2 filed twice
  t.report(move("03054", "DEPARTURE", "20:00:00", "20:03:00", "03041"), at("20:03:05"));
  const b = t.board("BRFRY", at("20:04:00")); assert.deepEqual(b.departures.map((r) => [r.time, r.place, r.status]), [["20:06", "Arbroath", "20:09"], ["21:06", "Arbroath", "Planned"]]);
  assert.deepEqual(b.departures[0].calls, [["Arbroath", "20:23"]]); assert.equal(b.arrivals[0].place, "Dundee");
  assert.deepEqual(t.board("DUNDETB", at("20:04:00")).departures.map((r) => [r.time, r.platform]), [["21:00", "4"]]); // the 20:00 has gone
  t.report({ header: { msg_type: "0001" }, body: { train_id: "031B45M424", train_uid: "B2", tp_origin_timestamp: "2026-12-24" } }, at("20:05:00"));
  t.report({ header: { msg_type: "0002" }, body: { train_id: "031B45M424", canx_type: "AT ORIGIN", loc_stanox: "03054" } }, at("20:06:00"));
  assert.equal(t.board("BRFRY", at("20:07:00")).departures[1].status, "Planned"); // its twin still runs
  t.off.set("B3 2026-12-24", null); assert.equal(t.board("BRFRY", at("20:07:00")).departures[1].status, "Cancelled"); assert.equal(t.board("NOWHERE", at("20:07:00")), null);
});

import { parseCalls } from "../parse.mjs";
import { minuteOf, stopBoard } from "../stops.mjs";
const when = (t) => Date.parse(`2026-12-28T${t}:00Z`), X = (line, time, due, live = true) => ({ line, to: "Ninewells", time, due, live, path: "/journey/" + line });
const B = (line, time, expected = "", op = null, service = line) => ({ line, to: "Kirriemuir", time, expected, op, service, vehicle: "" });
const board = (x, b, t) => stopBoard(x && { at: when(t), rows: x }, b, when(t)).map((r) => [r.line, r.time, r.due, r.op]);
test("a stop's board lists each Xplore bus once and keeps another company's bus with the same number", () => {
  const x = [X("22", "15:30", "5 mins"), X("22", "15:50", "24 mins")], b = [B("22", "15:30", "", null, "xplore-22"), B("22", "15:50", "", null, "xplore-22"), B("22", "16:10", "", null, "xplore-22"), B("22", "15:31", "15:40", "Stagecoach", "kirriemuir-22"), B("22", "17:45", "", null, "kirriemuir-22")];
  assert.deepEqual(board(x, b, "15:26"), [["22", "15:30", "5 min", "Xplore Dundee"], ["22", "15:31", "14 min", "Stagecoach"], ["22", "15:50", "24 min", "Xplore Dundee"], ["22", "17:45", "Planned", "Stagecoach"]]);
});
test("without Xplore's own times, bustimes.org's are used", () => assert.equal(board(null, [B("5", "15:30")], "15:26").length, 1));
test("due times count down from when they were read, and work across midnight", () => {
  assert.equal(stopBoard({ at: when("15:20"), rows: [X("5", "15:30", "10 mins")] }, [], when("15:22"))[0].due, "8 min");
  assert.deepEqual(board([], [B("5", "23:50", "23:58"), B("5", "00:10", "00:12"), B("5", "05:30")], "23:56").map((r) => r[2]), ["2 min", "16 min", "Planned"]);
  assert.deepEqual(board([], [B("5", "15:00", "15:10"), B("5", "15:10", "Cancelled"), B("5", "17:00", "17:05")], "15:12").map((r) => r[2]), ["17:05"]);
  assert.deepEqual(board([], [B("5", "15:15", "Cancelled")], "15:12").map((r) => r[2]), ["Cancelled"]);
  assert.equal(minuteOf(Date.parse("2026-07-01T12:00:00Z")), 13 * 60);
});
test("the fleet number is kept apart from the destination", () => {
  const row = `<table><tr><td><a href="/services/73-arbroath">73</a></td><td>City Centre <div class="vehicle"><a href="/vehicles/scfi-80225">80225 - SK25 AVL</a></div></td><td><a>15:22</a></td><td><a>15:27</a></td></tr></table>`;
  assert.deepEqual(parseTimes(row), [{ line: "73", to: "City Centre", time: "15:22", expected: "15:27", service: "73-arbroath", vehicle: "80225 - SK25 AVL", op: "Stagecoach" }]);
  assert.equal(parseTimes(row.replace("scfi", "trdu"))[0].op, "Xplore Dundee");
});
test("a journey's calls start after the stop it was opened from", () => {
  const s = (id, t, n) => `<button data-atcocode="${id}" data-time="${t}"><div class="journey-list__button__stop"> ${n} </div></button>`, h = s("A", "15:00", "One") + s("B", "15:02", "Two &amp; a half") + s("A", "15:05", "One") + s("C", "15:09", "Three");
  assert.deepEqual(parseCalls(h, "A", "15:05"), [["Three", "15:09"]]); assert.equal(parseCalls(h, "A", "15:00").length, 3); assert.deepEqual(parseCalls(h, "Z", "15:00"), []);
});
test("the list of stops is complete and in the right place", async () => {
  const { readFile } = await import("node:fs/promises"), list = JSON.parse(await readFile(new URL("../public/stops.json", import.meta.url)));
  for (const code of ["640", "649", "650"]) assert.ok(list.filter((s) => s[0].startsWith(code)).length > 700, code);
  assert.equal(new Set(list.map((s) => s[0])).size, list.length); assert.ok(list.every((s) => s[1] && areaOf([s[4] / 1e5, s[5] / 1e5])));
});
