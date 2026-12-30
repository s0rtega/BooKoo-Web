// What the pouring screen follows: a recipe turned into one ordered list of pours, valve moves, kettle changes and
// swirls, and a guide that answers "what now?". Pure functions, no browser APIs.
// Pours come from the recipe's `steps` (pour windows) or its plan; everything else is read out of its cues.
import { parsePlan, parseTime } from "./protocol.js";

const pT = (s) => parseTime(String(s ?? "").trim());
/** Seconds as a clock: 98 → "1:38". */
export const mm = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const POUR_CUE = /pour|water|bloom|\bto\b|spiral|circle|centre|center|middle|finish by/i;
const WORDS = { sixty: 60, seventy: 70, eighty: 80, ninety: 90, five: 5 };
const tempIn = (s) => { // "seventy five degree water" → 75, "75 C" → 75
  const d = String(s || "").match(/\b([6-9]\d)\s*°?\s*C\b/i); if (d) return +d[1];
  const w = String(s || "").toLowerCase().match(/\b(sixty|seventy|eighty|ninety)(?:[ -](five))?\b(?=\s*(?:degree|$))/);
  return w ? WORDS[w[1]] + (w[2] ? 5 : 0) : null;
};
const valveIn = (s) => { const t = String(s || "").toLowerCase(); let m;
  if ((m = t.match(/\b(open|close)\b[^.;]*?\bvalve\b/))) return m[1] === "open" ? "open" : "closed";
  if ((m = t.match(/\bvalve\s+(open|closed)\b/))) return m[1]; return null; };

/** Pours from the windows, or from the plan the way withHolds reads it. */
function poursOf(r) {
  let out = [];
  if (r.steps?.length) { let g = 0; for (const s of r.steps) { out.push({ kind: "pour", at: pT(s.start), end: pT(s.end), from: g, to: s.toG, rate: s.rateGs || null, where: s.where || "", soft: !!s.soft }); g = s.toG; } }
  else {
    const starts = (r.cues || []).filter((c) => POUR_CUE.test(c.say)).map((c) => pT(c.at)).filter(Number.isFinite).sort((a, b) => a - b);
    let prev = { t: 0, g: 0 };
    for (const p of parsePlan(r.plan)) {
      if (p.g > prev.g + 0.5) { const c = starts.find((x) => x > prev.t + 0.5 && x < p.t - 1); // a finish-by time isn't a pour window: "0:45=45" must not become a 45 s trickle. The bloom gets about 10 s; other
        // pours without a start of their own are "soft": no pace advice, only the finish time.
        const soft = c == null && !(p.t - prev.t <= 15), first = !out.length;
        out.push({ kind: "pour", at: c ?? prev.t, end: first && soft ? prev.t + 10 : p.t, from: prev.g, to: p.g, rate: r.pourRateGs || null, where: "", soft }); }
      prev = p;
    }
  }
  return out.map((p, i) => ({ ...p, i, waterC: tempIn(p.where) }));
}

/** Actions a recipe already describes in words. */
function deriveActions(r) {
  const P = poursOf(r), A = [], add = (a) => A.push(a);
  for (const c of r.cues || []) {
    const s = c.say.toLowerCase(), v = valveIn(c.say), t = pT(c.at);
    const bp = s.match(/add (one hundred|two hundred|\d+) ?(?:g|grams)\b.*server/);
    if (bp) { add({ at: null, after: "drain", do: "bypass", addG: { "one hundred": 100, "two hundred": 200 }[bp[1]] || +bp[1] }); continue; }
    if (/remove the dripper/.test(s)) { add({ at: c.at, do: "end" }); continue; }
    if (/^(gentle |gently )?swirl/.test(s) || /^spin/.test(s)) add({ at: c.at, do: "swirl" });
    if (v) add({ at: c.at, do: "valve", to: v });
    if (/cool the kettle|degree water|cool(er)? kettle|cooler water|cool water/.test(s) && !(A.at(-1)?.do === "water" && t - pT(A.at(-1).at) < 15)) {
      const next = P.find((p) => p.at >= t - 0.5 && p.waterC);
      add({ at: c.at, do: "water", toC: tempIn(c.say) ?? next?.waterC ?? null });
    }
  }
  if (r.dripper === "switch" && !A.some((a) => a.do === "valve" && pT(a.at) === 0)) { const v = valveIn(P[0]?.where) || valveIn(r.notes); if (v) add({ at: "0:00", do: "valve", to: v }); }
  P.forEach((p, i) => {
    const prev = P[i - 1];
    if (prev?.waterC && p.waterC && p.waterC !== prev.waterC && !A.some((a) => a.do === "water" && pT(a.at) >= prev.at && pT(a.at) <= p.at)) add({ at: mm(prev.end + 1), do: "water", toC: p.waterC });
    if (/then .*\b(swirl|spin)/i.test(p.where)) add({ at: mm(p.end), do: "swirl", say: p.where.replace(/^.*?then /i, ""), afterPour: true });
  });
  return A;
}

/** Everything in order: { start:{valve,waterC}, items:[pour|valve|water|swirl|stir|note|end], bypass } */
export function timelineOf(r) {
  const acts = deriveActions(r), P = poursOf(r), start = { valve: null, waterC: r.waterC || null };
  const items = P.map((p) => ({ ...p, where: p.where.replace(/,?\s*valve (open|closed)\s*,?\s*/i, "").replace(/^,\s*/, "").replace(/^\d\d\s*C( water)?$/i, "") }));
  let bypass = null;
  for (const a of acts) {
    const t = pT(a.at);
    if (a.do === "bypass") { bypass = a; continue; }
    if (a.do === "valve" && t === 0) { start.valve = a.to; continue; }
    if (!Number.isFinite(t)) continue;
    items.push({ ...a, kind: a.do, at: t });
  }
  const rank = (x) => (x.kind === "pour" ? 1 : x.afterPour ? 2 : 0);
  items.sort((a, b) => a.at - b.at || rank(a) - rank(b));
  items.forEach((x, n) => { x.n = n; });
  const m = String(r.notes || "").match(/(?:Expected total|Total)[: ]+(?:about )?(\d:\d\d)/i) || String(r.notes || "").match(/bed dry around (\d:\d\d)/i);
  return { start, items, pours: items.filter((x) => x.kind === "pour"), bypass, dryBy: m ? pT(m[1]) : null };
}

/** Set-up amounts, worked out once so nothing is calculated mid-brew: how much to put in the kettle and, for each step that
 *  cools it, ONE cup of room-temperature water (simple mixing, 22 °C). Recipes that cool: rinse first, then fill to `fill`. Others: `fill` includes 100 g to rinse. */
const RINSE = 100, SPARE = 50, ROOM = 22;
export function kettlePlan(tl, startC = tl.start.waterC) {
  const total = tl.pours.at(-1).to + (tl.bypass?.addG || 0), cools = []; let temp = startC, at0 = 0;
  const temps = tl.items.filter((x) => x.kind === "water"), hot = Math.ceil((total + RINSE + SPARE) / 50) * 50;
  if (temps.length === 1 && temps[0].toC > ROOM && startC > temps[0].toC) { // fill so that the rest plus the cup covers the later pours
    const w = temps[0], before = w.n ? tl.pours.filter((p) => p.n < w.n).at(-1)?.to || 0 : 0, c = (startC - w.toC) / (w.toC - ROOM);
    const fill = Math.ceil((before + (total - before + SPARE) / (1 + c)) / 10) * 10, left = fill - before; // filled after the rinse, so the amount is exact
    return { fill, exact: true, cups: { [w.n]: Math.round(left * c / 5) * 5 }, left };
  }
  let left = hot - RINSE; const cups = {};
  for (const w of temps) { const before = tl.pours.filter((p) => p.n < w.n).at(-1)?.to || 0; left -= before - at0; at0 = before; if (w.toC && temp > w.toC) { cups[w.n] = Math.round(left * (temp - w.toC) / (w.toC - ROOM) / 5) * 5; left += cups[w.n]; } if (w.toC) temp = w.toC; }
  const exact = Object.keys(cups).length > 0; return { fill: exact ? hot - RINSE : hot, exact, cups, left };
}

/** Gaps in the recipe itself that hands or gravity can't meet. Rough limits: 8 s to change the water, 8 g/s through an open valve. */
export function tightGaps(tl, dose) {
  const out = []; let open = null, inBed = 0;
  for (const x of tl.items) {
    const nx = tl.pours.find((p) => p.n > x.n);
    if (x.kind === "pour") inBed = x.to;
    if (x.kind === "water" && nx && nx.at - x.at < 8) out.push(nx.at - x.at < 1 ? `No time is left to change the water before the pour at ${mm(nx.at)}.` : `Only ${Math.round(nx.at - x.at)} s to change the water before the pour at ${mm(nx.at)}.`);
    if (x.kind === "valve" && nx && nx.at - x.at < 1.5) out.push(`Valve and pour are both due at ${mm(nx.at)}. The guide shows the valve first.`);
    if (x.kind === "valve" && x.to === "open") open = { at: x.at, g: inBed };
    if (x.kind === "valve" && x.to === "closed" && open && x.at - open.at < (open.g - 2 * (dose || 0)) / 8) out.push(`The valve is open for only ${Math.round(x.at - open.at)} s at ${mm(open.at)}. The water probably won't all drain.`);
  }
  return out;
}

/** The guide: feed it time, water grams and flow; it answers with ONE thing to show.
 *  Overshoot, short-pour and half-done rules are PourGuide's (guide.js). New here: valve, kettle and swirl steps,
 *  and a late pour moves everything after it. */
export class StepGuide {
  constructor(tl, { lead = 5, tol = 1.5, holdS = 0.5, settleS = 3 } = {}) {
    Object.assign(this, { tl, lead, tol, holdS, settleS, p: 0, held: null, peak: 0, riseT: 0, stillG: 0, stillT: 0, restG: 0, lastTo: 0, lastEnd: null, begun: null, over: 0, covered: 0, delay: 0, delayT: -99, done: new Set(), changed: { valve: -99, water: -99 }, valve: tl.start.valve, waterC: tl.start.waterC, fired: new Set(), short: 0 });
  }
  /** Plain data, so a brew survives a page reload. */
  save() { const { tl, done, fired, ...x } = this; return { ...x, tl: { start: tl.start, items: tl.items, bypass: tl.bypass, dryBy: tl.dryBy }, done: [...done], fired: [...fired] }; }
  static load(o) { const tl = { ...o.tl, pours: o.tl.items.filter((x) => x.kind === "pour") }, g = new StepGuide(tl); return Object.assign(g, o, { tl, done: new Set(o.done), fired: new Set(o.fired) }); }
  once(k, ev, name) { if (!this.fired.has(k)) { this.fired.add(k); ev.push(name); } }
  /** This pour is over. */
  endPour(t, g, settled) { const p = this.tl.pours[this.p]; p.doneAt = t; this.short = Math.max(0, Math.round(p.to - g)); this.over = 0; this.covered = 0; const nx = this.tl.pours[this.p + 1]; this.rolled = this.short >= 3 && nx && t >= nx.at - 1 ? { n: nx.n, g: this.short } : null; this.lastTo = p.to; this.lastEnd = p.end; this.lastN = p.n; this.p++; this.held = null; this.begun = null; this.restG = null; if (settled) this.settle(t, g, true); }
  /** The stream has stopped: note grams over, skip a pour that's already covered, and move the rest if this one ran late. */
  settle(t, g, live) {
    const P = this.tl.pours; this.restG = Math.max(this.lastTo, this.peak);
    if (!live || this.lastEnd == null) return;
    const o = g - this.lastTo; this.over = o >= 5 ? Math.round(o) : 0;
    while (P[this.p] && g >= P[this.p].to - 3) { P[this.p].doneAt = t; this.covered++; this.lastTo = P[this.p].to; this.p++; }
    const end = this.lastEnd, d = this.riseT - end; this.lastEnd = null;
    if (d <= 0.9) return;
    for (const x of this.tl.items) if (x.n > this.lastN && x.at >= end - 0.6) { x.at += d; if (x.end) x.end += d; }
    if (this.tl.dryBy) this.tl.dryBy += d;
    this.delay += d; if (d >= 4) { this.delayT = t; this.lastDelay = Math.round(d); }
  }
  /** A pour running past its window: how late (s) the steps after it will be, before that's settled. */
  pending(t) {
    if (this.restG == null && this.lastEnd != null) return { n: this.lastN, end: this.lastEnd, d: Math.max(0, t - this.lastEnd) };
    const p = this.tl.pours[this.p]; if (!p || t < p.at) return null;
    return { n: p.n, end: p.end, d: Math.max(0, Math.max(t, (this.begun ?? t) + p.end - p.at) - p.end) };
  }
  skip(t, g) { if (this.tl.pours[this.p]) { this.riseT = Math.max(this.riseT, t); this.endPour(t, g, true); } }
  /** calmedFrom: the reading can be trusted again after movement that began then, so water that shows up now may have gone in any time since. */
  update(t, g, flow = 0, live = true, calmedFrom = null) {
    const ev = [], P = this.tl.pours, acts = this.tl.items.filter((x) => x.kind !== "pour");
    if (g > this.peak + 0.3) { this.peak = g; this.riseT = calmedFrom == null ? t : Math.max(calmedFrom, Math.min(t, this.lastEnd ?? P[this.p]?.end ?? t)); }
    else if (g < this.peak - 3) { this.peak = g; if (this.restG != null) { this.restG = Math.max(this.lastTo, Math.min(this.restG, g)); this.over = g - this.lastTo >= 5 ? Math.round(g - this.lastTo) : 0; } } // that peak was a hand, not water
    if (Math.abs(g - this.stillG) > 0.5) { this.stillG = g; this.stillT = t; }
    let pour = P[this.p];
    // 1. pours finish on weight. Until the stream has stopped, it's still the last pour, however much goes in
    if (pour && this.restG != null) {
      const hit = live ? g >= pour.to - this.tol : t >= pour.end;
      this.held = hit ? this.held ?? t : null;
      if (hit && t - this.held >= this.holdS) { this.endPour(t, g, !live); pour = P[this.p]; }
      else if (live && !hit && t - this.stillT >= this.settleS && g > pour.from) { // stopped a little short, or half done with the next one due
        const size = pour.to - pour.from, short = pour.to - g, nx = P[this.p + 1], lateBy = Math.max(0, (this.begun ?? pour.at) - pour.at);
        if ((short <= Math.max(5, size * 0.1) && short < size / 2) || (nx && t >= nx.at + lateBy && short <= size / 2)) { this.endPour(t, g, true); pour = P[this.p]; }
      }
    }
    // 2. still running after the target: say stop. It becomes the next pour only if the recipe has no pause there.
    if (this.restG == null) {
      const runsOn = pour && this.lastEnd != null && pour.at - this.lastEnd < 1;
      if (!live || t - this.riseT >= 1 || runsOn) { this.settle(t, g, live); pour = P[this.p]; }
      else {
        const over = g - this.lastTo; if (over >= 8) this.once("over" + this.lastN, ev, "stop");
        return this.out("stop", P.find((p) => p.n === this.lastN), { over: over >= 3 ? Math.round(over) : 0, last: !pour, ev });
      }
    }
    const early = live && pour && this.restG != null && this.p > 0 && g > this.restG + 3;
    const pourOn = pour && (t >= pour.at - 0.2 || early);
    if (pourOn && this.begun == null && live && g > Math.max(pour.from, this.restG ?? 0) + 1.5) this.begun = t;
    // 3. actions run on the clock, but never overtake a pour that should come first. One due mid-pour waits as a band.
    const when = (a) => (a.afterPour ? Math.max(a.at, P.filter((p) => p.n < a.n).at(-1)?.doneAt ?? Infinity) : live && pour && a.n > pour.n && a.at >= pour.end - 0.6 ? Infinity : a.at);
    let act = acts.find((a) => !this.done.has(a.n) && t >= when(a)) || null;
    const busy = pourOn && live && flow > 0.8 && (!act || pour.at <= act.at);
    const next = (x) => this.tl.items.find((y) => y !== x && y.at >= (x ? x.at : t) && !this.done.has(y.n) && !(y.kind === "pour" && y.i < this.p) && (x ? y.n > x.n : y.at > t));
    if (act) {
      if (!busy) act.shownAt ??= t;
      this.once("a" + act.n, ev, act.kind === "valve" ? "valve" : "go");
      if (act.kind === "valve" && this.valve !== act.to) { this.valve = act.to; this.changed.valve = t; if (act.to === "open") this.openAt = t; }
      const nx = next(act), until = act.shownAt == null ? Infinity : Math.max(act.shownAt + 3, act.kind === "water" ? (nx ? nx.at - (nx.kind === "pour" ? 3 : this.lead) : act.at + 12) : Math.min(act.shownAt + 6, nx && nx.at > act.at ? nx.at : act.shownAt + 3));
      if (act.kind === "water" && t >= until - 0.3) { this.waterC = act.toC; this.changed.water = t; }
      if (t >= until && !busy) { this.finish(act, t); act = null; }
      else if (!busy) return this.out("action", act, { count: Math.max(0, until - t), next: nx, ev, pour });
    }
    if (pourOn) {
      this.once("p" + pour.n, ev, pour.i ? "go" : "");
      if (g >= pour.to - 6) this.once("s" + pour.n, ev, "stop");
      if (live && g >= pour.to - this.tol) return this.out("stop", pour, { over: 0, last: this.p === P.length - 1, ev });
      const lateBy = Math.max(0, (this.begun ?? t) - pour.at), k = Math.min(1, Math.max(0, (t - pour.at - (live ? lateBy : 0)) / Math.max(1, pour.end - pour.at)));
      const up = act || acts.find((a) => a !== act && !this.done.has(a.n) && !a.afterPour && a.at < pour.end - 0.6 && a.at - t < 8 && a.at > t);
      return this.out("pour", pour, { count: live ? Math.max(1, pour.to - g) : Math.max(0, pour.end - t), should: pour.soft ? null : pour.from + (pour.to - pour.from) * k, late: live && lateBy > 4, waiting: live && this.begun == null, rolled: this.rolled?.n === pour.n ? this.rolled.g : 0, band: act, soon: !act ? up : null, next: next(pour), ev });
    }
    const nx = this.tl.items.find((y) => y.at > t && !this.done.has(y.n) && !(y.kind === "pour" && y.i < this.p));
    if (nx) {
      const left = nx.at - t;
      for (const n of [3, 2, 1]) if (left <= n && left > n - 1) this.once(`${nx.n}:${n}`, ev, "tick");
      return this.out(left <= this.lead && nx.kind !== "pour" ? "ready" : "wait", nx, { count: left, next: this.tl.items[nx.n + 1], over: this.over, covered: this.covered, short: this.short, moved: t - this.delayT < 15 ? this.lastDelay : 0, ev });
    }
    return this.out("drain", null, { count: null, over: this.over, ev });
  }
  finish(a, t) { this.done.add(a.n); if (a.kind === "valve") this.valve = a.to; if (a.kind === "water") { this.waterC = a.toC; this.changed.water = t; } }
  out(phase, item, x) { return { phase, item, valve: this.valve, waterC: this.waterC, changed: this.changed, delay: this.delay, poursDone: this.p >= this.tl.pours.length, ...x }; }
}

/** More was poured before the cooling step than planned, so less hot water is left for the same cup: the temperature it will really be. */
export function cooledTo(tl, kp, x, g) {
  const cup = kp.cups[x.n], plan = tl.pours.filter((p) => p.n < x.n).at(-1)?.to || 0;
  if (!cup || g - plan < 3) return x.toC;
  const left = Math.max(10, kp.fill - g);
  return Math.round((left * tl.start.waterC + cup * ROOM) / (left + cup));
}
/** A step in words, with grams as the scale shows them (shift: what its display is off by). */
export function stepText(x, shift = 0) {
  return { pour: () => `Pour to ${Math.round(x.to + shift)} g`, valve: () => (x.to === "open" ? "Open the valve" : "Close the valve"),
    water: () => (x.toC ? `Kettle to ${x.toC} °C` : "Cooler water"), swirl: () => "Swirl gently", end: () => "Take the dripper off" }[x.kind]?.() || "";
}
