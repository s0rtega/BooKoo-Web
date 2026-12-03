// Pour practice with water only: short drills for kettle control, scored, so progress shows over weeks.
// Pure functions and data, no browser APIs.

export const DRILLS = {
  steady: {
    title: "Steady stream",
    how: "Pour into the empty server and hold the target rate for 30 seconds. Keep the kettle spout low and the stream thin and unbroken.",
    durationS: 30,
  },
  stop: {
    title: "Stop on the number",
    how: "Pour and stop exactly at 60 g, wait for the reading to settle, then 120 g, then 180 g. No stop tone in this drill: train your eye and hand.",
    targets: [60, 120, 180],
  },
  pulse: {
    title: "Pulse rhythm",
    how: "Four pulses of 50 g, starting every 20 seconds (tones count you in). Each pulse should start on the beat and stop at its mark.",
    everyS: 20, pulseG: 50, count: 4,
  },
};

/** Pour rate from the weight over the last second (steadier than the scale's own flow for scoring). */
export function rates(points, windowS = 1) {
  const out = [];
  let j = 0;
  for (let i = 0; i < points.length; i++) {
    while (points[j].t < points[i].t - windowS) j++;
    const dt = points[i].t - points[j].t;
    out.push(dt >= windowS * 0.6 ? (points[i].g - points[j].g) / dt : null);
  }
  return out;
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const clamp = (x) => Math.max(0, Math.min(100, Math.round(x)));

/** Steady stream: share of the time (after the first 3 s) within ±20 % of the target. */
export function scoreSteady(points, target, { fromS = 3, toS = 30, band = 0.2 } = {}) {
  const r = rates(points);
  const win = points.map((p, i) => ({ t: p.t, f: r[i] })).filter((x) => x.t >= fromS && x.t <= toS && x.f != null);
  if (win.length < 10) return null;
  const inBand = win.filter((x) => Math.abs(x.f - target) <= target * band).length / win.length;
  const avg = mean(win.map((x) => x.f));
  const sd = Math.sqrt(mean(win.map((x) => (x.f - avg) ** 2)));
  return { score: clamp(inBand * 100), avgRate: Math.round(avg * 10) / 10, wobble: Math.round(sd * 10) / 10,
    tip: avg > target * 1.1 ? "On average too fast: lower the kettle and tilt less." : avg < target * 0.9 ? "On average too slow: tilt a touch more and keep it there."
      : sd > target * 0.2 ? "Right average, but it surges: steady your wrist, brace the kettle against your body." : "Smooth and on target." };
}

/**
 * Stop on the number, live: follows the weight and records where each stop settled.
 *   update(t, g) → { target, stops: [{target, settled, err}], done }
 */
export class StopDrill {
  constructor(targets = DRILLS.stop.targets) { this.targets = targets; this.stops = []; this.quietSince = null; this.last = null; this.poured = false; }
  update(t, g) {
    const target = this.targets[this.stops.length];
    if (target == null) return { target: null, stops: this.stops, done: true };
    const moving = this.last && Math.abs(g - this.last.g) > 0.15;
    if (moving && g > this.last.g) this.poured = true; // a stop only counts after a new pour
    this.last = { t, g };
    if (g < target - 3 || moving || !this.poured) { this.quietSince = null; return { target, stops: this.stops, done: false }; }
    this.quietSince ??= t;
    if (t - this.quietSince >= 1.2) {
      this.stops.push({ target, settled: Math.round(g * 10) / 10, err: Math.round((g - target) * 10) / 10 });
      this.quietSince = null; this.poured = false;
    }
    return { target: this.targets[this.stops.length] ?? null, stops: this.stops, done: this.stops.length === this.targets.length };
  }
}
/** 1 g off on average scores 80, 2.5 g scores 50. */
export function scoreStops(stops) {
  if (!stops.length) return null;
  const e = mean(stops.map((s) => Math.abs(s.err)));
  const over = stops.filter((s) => s.err > 0.5).length;
  return { score: clamp(100 - e * 20), avgErr: Math.round(e * 10) / 10,
    tip: e <= 1 ? "Excellent control." : over > stops.length / 2 ? "You overshoot: start easing off about 5 g before the mark: the stream in the air still lands."
      : "You stop short: keep the stream going until the number, then cut it cleanly." };
}

/** Pulse rhythm: how late or early each pulse started, and how much each pulse added compared with pulseG. */
export function scorePulses(points, { everyS = 20, pulseG = 50, count = 4 } = {}) {
  const pulses = [];
  let landed = 0;
  for (let k = 0; k < count; k++) {
    const startAt = k * everyS;
    const started = points.find((p) => p.t >= startAt - 5 && p.g > landed + 1.5);
    const end = points.filter((p) => p.t < startAt + everyS - 1).at(-1);
    if (!started || !end || started.t >= startAt + everyS) break;
    const added = end.g - landed;
    pulses.push({ delay: Math.round((started.t - startAt) * 10) / 10, added: Math.round(added * 10) / 10, err: Math.round((added - pulseG) * 10) / 10 });
    landed = end.g;
  }
  if (!pulses.length) return null;
  const d = mean(pulses.map((p) => Math.abs(p.delay))), e = mean(pulses.map((p) => Math.abs(p.err)));
  return { score: clamp(100 - d * 15 - e * 10), pulses, avgDelay: Math.round(d * 10) / 10, avgErr: Math.round(e * 10) / 10,
    tip: d > 1.5 ? "Start on the beep: have the kettle tilted and ready a second before." : e > 3 ? "Timing is good; now make each pulse the same size." : "Good rhythm." };
}

/** Best and recent scores for a drill, newest first in `runs`. */
export function practiceStats(runs, drill) {
  const rs = runs.filter((r) => r.drill === drill && Number.isFinite(r.score));
  if (!rs.length) return null;
  const last5 = rs.slice(0, 5).map((r) => r.score);
  const prev5 = rs.slice(5, 10).map((r) => r.score);
  return { runs: rs.length, best: Math.max(...rs.map((r) => r.score)), last: rs[0].score, avg5: Math.round(mean(last5)),
    trend: prev5.length ? Math.round(mean(last5) - mean(prev5)) : null };
}
