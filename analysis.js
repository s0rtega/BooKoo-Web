// Brew analysis: pours, bloom, rates and recipe checkpoints from a weight curve.
// Mirrors tools/brew_curve.py in the PouroverCoach repo. Pure functions, no browser APIs.
import { parsePlan, fmtTime } from "./protocol.js";

const POUR_FLOW = 0.8;   // g/s that counts as pouring
const MERGE_GAP = 3;     // pauses shorter than this stay inside one pour
const MIN_POUR = 3;      // ignore blips smaller than this (grams)

const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const mmss = (s) => (s == null ? null : fmtTime(s).slice(0, -2));

/**
 * points: [{t, g}] in seconds and grams (any extra fields are ignored).
 * Returns pours, bloom, final weight and, if a plan is given, each checkpoint
 * ("be at g grams by t") against what happened.
 */
export function analyseBrew(points, { dose = null, planText = "" } = {}) {
  let pts = points.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.g)).map((p) => ({ t: p.t, g: p.g }))
    .sort((a, b) => a.t - b.t);
  pts = pts.filter((p, i) => i === 0 || p.t > pts[i - 1].t);
  if (pts.length < 5) return null;
  // 0:00 is when water first lands
  let s = pts.findIndex((p) => p.g >= 1);
  if (s < 0) s = 0;
  while (s > 0 && pts[s - 1].g > 0.2) s--;
  const t0 = s > 0 ? pts[s - 1].t : pts[0].t;
  pts = pts.slice(Math.max(0, s - 1)).map((p) => ({ t: p.t - t0, g: p.g }));
  // pour rate from the weight itself (slope over ±1 s)
  let j0 = 0, j1 = 0;
  for (let i = 0; i < pts.length; i++) {
    while (pts[j0].t < pts[i].t - 1) j0++;
    while (j1 + 1 < pts.length && pts[j1 + 1].t <= pts[i].t + 1) j1++;
    const dt = pts[j1].t - pts[j0].t;
    pts[i].f = dt > 0 ? Math.max(0, (pts[j1].g - pts[j0].g) / dt) : 0;
  }
  const segs = [];
  pts.forEach((p, i) => {
    if (p.f < POUR_FLOW) return;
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
    pours.push({ n: pours.length + 1, start, end, added: endG - startG, endG,
      rate: (endG - startG) / dur, peak: Math.max(...pts.slice(a, b + 1).map((p) => p.f)) });
  }
  const tail = pts.filter((p) => p.t >= pts.at(-1).t - 10).map((p) => p.g).sort((x, y) => x - y);
  const final = tail[Math.floor(tail.length / 2)];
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
  return {
    pts, pours, final, dose, planText,
    clockOffset: t0,
    recorded: pts.at(-1).t,
    ratio: dose ? final / dose : null,
    bloom: pours[0] ? { grams: pours[0].added, ratio: dose ? pours[0].added / dose : null,
      rest: pours[1] ? pours[1].start - pours[0].start : null } : null,
    lastPourEnd: pours.at(-1)?.end ?? null,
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
    recordedS: r1(a.recorded),
    pours: a.pours.map((p) => ({ n: p.n, start: mmss(p.start), end: mmss(p.end), addedG: r1(p.added),
      endWeightG: r1(p.endG), avgRateGs: r1(p.rate), peakRateGs: r1(p.peak) })),
    plan: a.planText || "",
    checkpoints: a.checkpoints.map((c) => ({ time: mmss(c.t), targetG: c.g, actualG: r1(c.actual),
      reachedAt: mmss(c.reached), marginS: r1(c.margin) })),
  };
}
