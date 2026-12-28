// Puts Xplore's own times and bustimes.org's times for one stop together on one board.
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DAY = 1440;
const mins = (s) => { const m = /^(\d{1,2}):(\d\d)$/.exec(s ?? ""); return m ? +m[1] * 60 + +m[2] : null; };
const hhmm = (m) => { m = ((m % DAY) + DAY) % DAY; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
export const minuteOf = (ms) => mins(clock.format(ms));
// Minutes from now until a time of day. Up to four hours back counts as past, anything else is still to come.
const until = (m, now) => { const d = (((m - now) % DAY) + DAY) % DAY; return d > DAY - 240 ? d - DAY : d; };
const same = (a, b) => a.line.toLowerCase() === b.line.toLowerCase() && a.time && b.time && Math.abs(until(mins(a.time), mins(b.time))) <= 1;

// xplore: { at: when it was read, rows: from parseDepartures }. others: rows from parseTimes. Either can be null.
export function stopBoard(xplore, others, ms) {
  const now = minuteOf(ms), read = xplore && minuteOf(xplore.at);
  const mine = (xplore?.rows ?? []).map((r) => {
    const wait = r.due === "Due" ? 0 : +(/^(\d+) min/.exec(r.due)?.[1] ?? NaN), at = Number.isNaN(wait) ? mins(r.due) : read + wait;
    return { line: r.line, to: r.to, time: r.time ?? (at === null ? "" : hhmm(at)), at, word: at === null ? r.due : null, live: r.live, op: "Xplore Dundee", path: r.path };
  });
  // bustimes.org lists Xplore's buses too. Numbers alone can't tell them apart, as Stagecoach also has a 22: compare the times.
  const twin = (r) => !r.op && mine.some((m) => same(m, r)), tally = new Map(), ops = new Map();
  for (const r of others ?? []) { const t = tally.get(r.service) ?? [0, 0]; t[0]++; if (twin(r)) t[1]++; tally.set(r.service, t); if (r.op) ops.set(r.service, r.op); }
  const rest = (others ?? []).filter((r) => { const [all, hits] = tally.get(r.service); return !mine.length || (r.op !== "Xplore Dundee" && ops.get(r.service) !== "Xplore Dundee" && !twin(r) && hits * 2 <= all); })
    .map((r) => { const at = mins(r.expected) ?? mins(r.time); return { line: r.line, to: r.to, time: r.time, at, word: r.expected && mins(r.expected) === null ? r.expected : null, live: !!r.expected, op: r.op ?? ops.get(r.service) ?? "", vehicle: r.vehicle }; });
  return [...mine, ...rest].map((r) => ({ ...r, wait: r.at === null ? (r.time ? until(mins(r.time), now) : 0) : until(r.at, now) })).filter((r) => r.wait >= -1).sort((a, b) => a.wait - b.wait).slice(0, 20)
    .map(({ at, wait, word, ...r }) => ({ ...r, due: word ?? (!r.live ? "Planned" : wait <= 0 ? "Due" : wait < 60 ? `${wait} min` : hhmm(at)) }));
}
