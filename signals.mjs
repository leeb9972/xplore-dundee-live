// Where the signals are. Network Rail's signal feed says when a train moves from one signal section to the next, but not where that is.
// Its reference file (SMART) ties some of these moves to a station and a time. The rest are learned here:
// a move timed between two such points is placed on the track in proportion, and the middle of several trains is used.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
export const metres = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos((a[1] + b[1]) * Math.PI / 360), b[1] - a[1]) * 111195;
const KEEP = 9, ENOUGH = 3, SPREAD = 600, middle = (l) => l.sort((a, b) => a - b)[l.length >> 1];

export class Signals {
  constructor(file) {
    this.file = file; this.seen = new Map(); this.after = new Map(); this.timed = new Map(); this.areas = new Map(); this.changed = false;
    try { for (const [k, l] of Object.entries(JSON.parse(readFileSync(file, "utf8")))) { this.seen.set(k, { l }); this.link(k); } } catch {}
  }
  link(k) { const from = k.slice(0, 6), l = this.after.get(from); if (!l) this.after.set(from, [k]); else if (!l.includes(k)) l.push(k); }
  // rows: the reference file. spot: gives the position of a reporting point, or null.
  load(rows, spot) {
    this.timed = new Map(); this.areas = new Map();
    for (const r of rows) {
      const at = spot(r.STANOX); if (!at) continue;
      const a = this.areas.get(r.TD) ?? this.areas.set(r.TD, new Map()).get(r.TD); a.set(r.STANOX, at);
      if (r.STEPTYPE !== "B" || !r.FROMBERTH || !r.TOBERTH || !/^[A-D]$/.test(r.EVENT)) continue;
      const k = r.TD + r.FROMBERTH + r.TOBERTH, l = this.timed.get(k) ?? this.timed.set(k, []).get(k);
      l.push({ stanox: r.STANOX, at, arrive: r.EVENT === "A" || r.EVENT === "C", offset: +r.BERTHOFFSET || 0 });
    }
  }
  learn(k, [x, y]) {
    const s = this.seen.get(k) ?? this.seen.set(k, { l: [] }).get(k); s.l.push(Math.round(x * 1e5), Math.round(y * 1e5)); if (s.l.length > KEEP * 2) s.l.splice(0, 2);
    s.pos = undefined; this.link(k); this.changed = true;
  }
  // The learned position, once enough trains agree on it.
  where(k) {
    const s = this.seen.get(k); if (!s) return null;
    if (s.pos === undefined) {
      const xs = s.l.filter((_, i) => i % 2 === 0), ys = s.l.filter((_, i) => i % 2), p = [middle([...xs]) / 1e5, middle([...ys]) / 1e5];
      s.pos = xs.length >= ENOUGH && middle(xs.map((x, i) => metres(p, [x / 1e5, ys[i] / 1e5]))) < SPREAD ? p : null;
    }
    return s.pos;
  }
  // The signals a train in this section can come to next.
  next(berth) { return (this.after.get(berth) ?? []).map((k) => this.where(k)).filter(Boolean); }
  // How far a point is from the place a move happened. Infinity if it is too far to be the same train.
  gap(k, p) {
    const w = this.where(k); if (w) { const d = metres(w, p); return d < 8000 ? d : Infinity; }
    const t = this.timed.get(k); if (t) { const d = Math.min(...t.map((x) => metres(x.at, p))); return d < 12000 ? d : Infinity; }
    let d = Infinity; for (const at of this.areas.get(k.slice(0, 2))?.values() ?? []) d = Math.min(d, metres(at, p));
    return d < 15000 ? d + 3000 : Infinity;
  }
  count() { let n = 0; for (const k of this.seen.keys()) if (this.where(k)) n++; return n; }
  save() {
    if (!this.file || !this.changed) return;
    try { const o = {}; for (const [k, s] of this.seen) o[k] = s.l; writeFileSync(this.file + ".new", JSON.stringify(o)); renameSync(this.file + ".new", this.file); this.changed = false; }
    catch (e) { console.log("Signal positions not saved:", e.message); }
  }
}
