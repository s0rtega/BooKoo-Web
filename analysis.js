// Brew analysis: pours, bloom, rates and recipe checkpoints from a weight curve.
// Mirrors tools/brew_curve.py in the PouroverCoach repo. Pure functions, no browser APIs.
import { parsePlan, fmtTime } from "./protocol.js";
import { calmMovement } from "./steady.js";

const POUR_FLOW = 0.8;   // g/s that counts as pouring
const MERGE_GAP = 3;     // pauses shorter than this stay inside one pour
const MIN_POUR = 3;      // ignore blips smaller than this (grams)
export const BAND = 0.2; // a pour rate within ±20 % of the target counts as on target
export const LIFT_DROP = 30; // a fall of this many grams below the peak, held 2 s = the dripper was lifted off
export const SPIKE_G = 6;    // a reading this far from the median of its ±0.6 s neighbours is a bump, not water
export const MAX_WATER_RATE = 25; // g/s: no kettle pours this fast; a rise like that is a hand, a lift or the coffee
export const ANALYSIS_VERSION = 3;

const median = (xs) => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };

/**
 * Find the moment the dripper was lifted off the server: after the heaviest point, the weight falls
 * by more than LIFT_DROP and stays down for 2 s (a quick lift to swirl comes back up, so it doesn't count).
 * Returns {t, before, after} or null. `after` is the steady reading once only the server is on the scale.
 */
export function findLift(pts) {
  if (pts.length < 5) return null;
  let iMax = 0;
  pts.forEach((p, i) => { if (p.g >= pts[iMax].g) iMax = i; });
  const peak = pts[iMax].g;
  if (peak < LIFT_DROP + 5) return null;
  for (let i = iMax + 1; i < pts.length; i++) {
    if (pts[i].g >= peak - LIFT_DROP) continue;
    const rest = pts.filter((p) => p.t >= pts[i].t && p.t <= pts[i].t + 2);
    const endsHere = pts.at(-1).t < pts[i].t + 2;
    if (rest.some((p) => p.g >= peak - LIFT_DROP) || (endsHere && pts.at(-1).t - pts[i].t < 0.8)) continue;
    const settled = pts.filter((p) => p.t < pts[i].t - 0.3 && p.t >= pts[i].t - 3).map((p) => p.g);
    const before = median(settled.length ? settled : [pts[i - 1].g]);
    let j = i - 1;
    while (j > 0 && pts[j].g < before - 1) j--;
    const tail = pts.filter((p) => p.t >= pts[i].t + 1);
    const after = median((tail.length ? tail : pts.slice(i)).map((p) => p.g));
    return { t: pts[j].t, before, after };
  }
  return null;
}

/**
 * Replace short spikes in place: a kettle or hand pressing on the dripper makes the reading jump for a few
 * tenths of a second (one brew read 23 → 39 → 67 → 58 → 28 → 25 g). Left in, it counts as water. A reading
 * more than SPIKE_G from the median of the readings within ±0.6 s is replaced by the line between its good
 * neighbours. Real pours change smoothly and a lift stays down, so both are left alone. Returns how many.
 */
/** Bumps and movement bridged, for drawing: [{t, g}] as recorded, nothing cut or shifted. */
export function smoothed(points) { const pts = points.map((p) => ({ t: p.t, g: p.g })); calmMovement(pts); despike(pts); return pts; }

export function despike(pts, halfWindow = 0.6, limit = SPIKE_G) {
  const n = pts.length;
  if (n < 5) return 0;
  const gs = pts.map((p) => p.g), bad = new Set();
  let lo = 0, hi = 0;
  for (let i = 0; i < n; i++) {
    while (pts[lo].t < pts[i].t - halfWindow) lo++;
    while (hi + 1 < n && pts[hi + 1].t <= pts[i].t + halfWindow) hi++;
    if (Math.abs(gs[i] - median(gs.slice(lo, hi + 1))) > limit) bad.add(i);
  }
  for (const i of bad) {
    let a = i - 1, b = i + 1;
    while (a >= 0 && bad.has(a)) a--;
    while (b < n && bad.has(b)) b++;
    pts[i].g = a < 0 ? gs[b] : b >= n ? gs[a] : gs[a] + (pts[i].t - pts[a].t) / (pts[b].t - pts[a].t) * (gs[b] - gs[a]);
    pts[i].spike = true;
  }
  return bad.size;
}

/**
 * Where the water really starts when the recording began during set-up (coffee tipped in after taring, the
 * dripper lifted): the first sustained rise (still climbing 1–3 s later, never below the plateau − 2 g) from a
 * steady plateau. A coffee drop is a short jump that stops; a lift goes far negative. Returns
 * {index, baseline, lowest, highest} only when it matters: the plateau isn't ~0 g, or the weight moved before.
 */
export function findWaterStart(pts) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    let base = pts[i].g;
    const later = [];
    for (let k = i; k < n && pts[k].t <= pts[i].t + 3; k++) later.push(pts[k]);
    if (!later.length || later.at(-1).t < pts[i].t + 2.5 || Math.min(...later.map((p) => p.g)) < base - 2) continue;
    const g1 = Math.max(base, ...later.filter((p) => p.t <= pts[i].t + 1).map((p) => p.g));
    const g3 = later.at(-1).g;
    if (g3 - base < 6 || g3 - base > 60 || g3 - g1 < 4) continue;
    const before = pts.slice(0, i + 1).filter((p) => p.t >= pts[i].t - 1.5).map((p) => p.g);
    if (pts[i].t - pts[0].t < 1 || Math.max(...before) - Math.min(...before) > 1) return null; // water from the start
    base = median(before);
    let k = i;
    while (k + 1 < n && pts[k + 1].g - base < 0.3) k++;
    const pre = pts.slice(0, i + 1).map((p) => p.g);
    const lo = Math.min(...pre), hi = Math.max(...pre);
    if (Math.abs(base) <= 1 && lo > -2 && hi - lo < 5) return null; // an ordinary start from ~0 g
    return { index: k, baseline: Math.round(base * 10) / 10, lowest: Math.round(lo * 10) / 10, highest: Math.round(hi * 10) / 10 };
  }
  return null;
}

/**
 * Clean a recording before measuring anything: sort, drop repeated times, remove spikes, put 0:00 at the
 * first water and subtract what was on the scale then (usually the dose). Returns {pts, t0, quality}.
 */
export function cleanCurve(points) {
  let pts = points.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.g)).map((p) => ({ t: p.t, g: p.g }))
    .sort((a, b) => a.t - b.t);
  pts = pts.filter((p, i) => i === 0 || p.t > pts[i - 1].t);
  if (pts.length < 5) return null;
  const asRead = new Map(pts.map((p) => [p, p.g])), spikes = despike(pts);
  const pre = findWaterStart(pts);
  let t0, setup = null;
  if (pre) {
    t0 = pts[pre.index].t;
    setup = { baselineG: pre.baseline, setupS: Math.round((t0 - pts[0].t) * 10) / 10, lowestG: pre.lowest, highestG: pre.highest };
    pts = pts.slice(pre.index).map((p) => ({ t: p.t - t0, g: asRead.get(p) - pre.baseline }));
  } else {
    let s = pts.findIndex((p) => p.g >= 1);
    if (s < 0) s = 0;
    while (s > 0 && pts[s - 1].g > 0.2) s--;
    t0 = s > 0 ? pts[s - 1].t : pts[0].t;
    pts = pts.slice(Math.max(0, s - 1)).map((p) => ({ t: p.t - t0, g: asRead.get(p) }));
  }
  // stirring, a push on the lever, a lift to swirl: longer than a spike, and not water. It works on the readings as they
  // came, because half-smoothed stirring can look like a pour; the spikes that are left go after it
  const moved = calmMovement(pts); despike(pts);
  return { pts, t0, quality: { spikesRemoved: spikes, movement: moved, setupS: setup?.setupS ?? 0, baselineG: setup?.baselineG ?? 0,
    baselineSubtracted: !!setup, preBrew: setup, liftAt: null } };
}

const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const mmss = (s) => (s == null ? null : fmtTime(s).slice(0, -2));

/**
 * points: [{t, g}] in seconds and grams (any extra fields are ignored). The curve is cleaned first (cleanCurve).
 * Returns pours, bloom, final weight, data-quality flags and, if a plan is given, each checkpoint
 * ("be at g grams by t") against what happened.
 */
export function analyseBrew(points, { dose = null, planText = "", targetRate = null, dryAt = null, dripperG = null, drinkG = null } = {}) {
  const c = cleanCurve(points);
  if (!c) return null;
  let { pts } = c;
  const { t0, quality } = c;
  // lifting the dripper off ends the brew: analyse only what came before it
  const lift = findLift(pts);
  if (lift) { pts = pts.filter((p) => p.t <= lift.t); quality.liftAt = Math.round(lift.t * 10) / 10; }
  if (pts.length < 5) return null;
  // pour rate from the weight itself (slope over ±1 s)
  let j0 = 0, j1 = 0;
  for (let i = 0; i < pts.length; i++) {
    while (pts[j0].t < pts[i].t - 1) j0++;
    while (j1 + 1 < pts.length && pts[j1 + 1].t <= pts[i].t + 1) j1++;
    const dt = pts[j1].t - pts[j0].t;
    pts[i].f = dt > 0 ? Math.max(0, (pts[j1].g - pts[j0].g) / dt) : 0;
  }
  // a finer rate (±0.5 s) for steadiness: the ±1 s one above finds pours well but hides short surges
  let k0 = 0, k1 = 0;
  for (let i = 0; i < pts.length; i++) {
    while (pts[k0].t < pts[i].t - 0.5) k0++;
    while (k1 + 1 < pts.length && pts[k1 + 1].t <= pts[i].t + 0.5) k1++;
    const dt = pts[k1].t - pts[k0].t;
    pts[i].ff = dt > 0 ? Math.max(0, (pts[k1].g - pts[k0].g) / dt) : 0;
  }
  const segs = [];
  pts.forEach((p, i) => {
    if (p.ff < POUR_FLOW) return; // the finer rate: the ±1 s one bridges a short pause between two pours
    if (segs.length && p.t - pts[segs.at(-1)[1]].t <= MERGE_GAP) segs.at(-1)[1] = i;
    else segs.push([i, i]);
  });
  const pours = [];
  for (const [a, b] of segs) {
    const a0 = Math.max(0, a - 1), b1 = Math.min(pts.length - 1, b + 1);
    const seg = pts.slice(a0, b1 + 1);
    const startG = pts[a0].g;
    const endG = Math.max(...pts.slice(a, b1 + 1).map((p) => p.g));
    if (endG - startG < MIN_POUR) continue;
    // smoothed flow switches on early and off late: time the pour by the weight
    const start = (seg.find((p) => p.g > startG + 0.5) || pts[a]).t;
    const end = (seg.find((p) => p.g >= endG - 0.5) || pts[b]).t;
    const dur = Math.max(end - start, 0.1);
    if ((endG - startG) / dur > MAX_WATER_RATE) { quality.notWater = (quality.notWater || 0) + 1; continue; } // a hand, a lift, the coffee
    // steadiness: how much the rate wobbled while pouring (standard deviation, g/s)
    const inPour = pts.filter((p) => p.t >= start + 0.5 && p.t <= end - 0.5).map((p) => p.ff);
    const mean = inPour.reduce((x, y) => x + y, 0) / (inPour.length || 1);
    const sd = Math.sqrt(inPour.reduce((x, y) => x + (y - mean) ** 2, 0) / (inPour.length || 1));
    const inBand = targetRate ? inPour.filter((f) => Math.abs(f - targetRate) <= targetRate * BAND).length / (inPour.length || 1) : null;
    pours.push({ n: pours.length + 1, start, end, added: endG - startG, endG,
      rate: (endG - startG) / dur, peak: Math.max(...pts.slice(a, b + 1).map((p) => p.f)), sd, inBand });
  }
  const final = lift ? lift.before : median(pts.filter((p) => p.t >= pts.at(-1).t - 10).map((p) => p.g));
  const at = (t) => {
    if (t <= pts[0].t) return pts[0].g;
    for (let i = 1; i < pts.length; i++) if (pts[i].t >= t) {
      const p = pts[i - 1], q = pts[i];
      return p.g + (q.g - p.g) * ((t - p.t) / (q.t - p.t || 1));
    }
    return pts.at(-1).g;
  };
  const reach = (g) => {
    for (let i = 1; i < pts.length; i++) if (pts[i - 1].g < g && pts[i].g >= g) return pts[i].t;
    return null;
  };
  const plan = parsePlan(planText);
  const lastPourEnd = pours.at(-1)?.end ?? null;
  // drawdown: from the end of the last pour until the bed went dry (tapped), or until the dripper came off
  const dry = Number.isFinite(dryAt) && dryAt - t0 > (lastPourEnd ?? 0) ? dryAt - t0 : null;
  const endAt = dry ?? lift?.t ?? null;
  // after the lift the scale reads drink − dripper − coffee (it was tared with both on it)
  const drink = drinkG > 0 ? drinkG : lift && dripperG > 0 && dose > 0 ? lift.after + dripperG + dose : null;
  return {
    lift, drink, totalTime: endAt, endSource: dry != null ? "tapped" : lift ? "lift" : null,
    drawdown: endAt != null && lastPourEnd != null ? endAt - lastPourEnd : null,
    retained: drink != null ? final - drink : null,
    pts, pours, final, dose, planText, targetRate, quality,
    clockOffset: t0,
    recorded: pts.at(-1).t,
    ratio: dose ? final / dose : null,
    bloom: pours[0] ? { grams: pours[0].added, ratio: dose ? pours[0].added / dose : null,
      rest: pours[1] ? pours[1].start - pours[0].start : null } : null,
    lastPourEnd,
    checkpoints: plan.map((c) => {
      const r = reach(c.g - 0.5);
      return { t: c.t, g: c.g, actual: at(c.t), reached: r, margin: r == null ? null : c.t - r };
    }),
  };
}

/** The compact, rounded record that is stored with the brew and sent to the coach. */
export function brewSummary(a) {
  if (!a) return null;
  return {
    finalWeightG: r1(a.final),
    dose: a.dose,
    ratio: a.ratio ? `1:${a.ratio.toFixed(1)}` : null,
    bloom: a.bloom && { grams: r1(a.bloom.grams), ratioToDose: a.bloom.ratio && Math.round(a.bloom.ratio * 100) / 100, restS: r1(a.bloom.rest) },
    lastPourEnd: mmss(a.lastPourEnd),
    totalTime: mmss(a.totalTime),
    totalTimeFrom: a.endSource, // "tapped": the brewer tapped Bed dry; "lift": when the dripper came off
    drawdownS: r1(a.drawdown),
    drinkG: r1(a.drink),
    retainedG: r1(a.retained),
    retainedPerGramCoffee: a.retained != null && a.dose ? Math.round(a.retained / a.dose * 100) / 100 : null,
    targetRateGs: a.targetRate || null,
    recordedS: r1(a.recorded),
    pours: a.pours.map((p) => ({ n: p.n, start: mmss(p.start), end: mmss(p.end), addedG: r1(p.added),
      endWeightG: r1(p.endG), avgRateGs: r1(p.rate), peakRateGs: r1(p.peak), rateWobbleGs: r1(p.sd),
      ...(p.inBand == null ? {} : { onTargetPct: Math.round(p.inBand * 100) }) })),
    plan: a.planText || "",
    checkpoints: a.checkpoints.map((c) => ({ time: mmss(c.t), targetG: c.g, actualG: r1(c.actual),
      reachedAt: mmss(c.reached), marginS: r1(c.margin) })),
    // what the cleaning did: times above are from the first water, with anything on the scale before it subtracted
    quality: { ...a.quality, firstWaterAtS: r1(a.clockOffset) },
    analysisVersion: ANALYSIS_VERSION,
  };
}
