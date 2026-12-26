// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { timelineOf, StepGuide, kettlePlan, tightGaps, cooledTo, stepText, mm } from "../steps.js";

const V60 = { dripper: "v60", doseG: 20, waterC: 93, plan: "0:10=45,1:00=120,1:30=180", cues: [{ at: "0:45", say: "Pour to one twenty" }, { at: "1:15", say: "Pour to one eighty" }] };
const HYBRID = { dripper: "switch", doseG: 20, waterC: 90, plan: "0:10=40,0:56=120,1:46=200,2:30=300",
  steps: [{ start: "0:00", end: "0:10", toG: 40 }, { start: "0:40", end: "0:56", toG: 120 }, { start: "1:30", end: "1:46", toG: 200 }, { start: "2:10", end: "2:30", toG: 300 }],
  cues: [{ at: "0:00", say: "Valve closed, bloom to forty" }, { at: "0:38", say: "Open the valve" }, { at: "1:47", say: "Cool the kettle to seventy" },
    { at: "2:08", say: "Close the valve" }, { at: "2:45", say: "Open the valve" }] };
/** Pour by hand: pours = [[start, end, grams], …]; returns what the guide said at each time asked for. */
const run = (r, pours, until, { live = () => true } = {}) => {
  const tl = timelineOf(r), g = new StepGuide(tl), log = []; let w = 0, last = 0;
  for (let t = 0; t <= until + 1e-6; t += 0.1) {
    for (const [a, b, to, from] of pours) if (t >= a && t <= b) w = Math.max(w, from + (to - from) * Math.min(1, (t - a) / (b - a)));
    log.push({ t, w, o: g.update(t, live(t) ? w : last, live(t) ? (w - last) / 0.1 : 0, live(t)) }); last = w;
  }
  const at = (t) => log.find((x) => x.t >= t - 0.01).o;
  return { g, tl, at, log };
};

test("a recipe's cues become valve, kettle and pour steps in order", () => {
  const tl = timelineOf(HYBRID);
  assert.deepEqual(tl.start, { valve: "closed", waterC: 90 });
  assert.deepEqual(tl.items.map((x) => `${mm(x.at)} ${stepText(x)}`), ["0:00 Pour to 40 g", "0:38 Open the valve", "0:40 Pour to 120 g", "1:30 Pour to 200 g",
    "1:47 Kettle to 70 °C", "2:08 Close the valve", "2:10 Pour to 300 g", "2:45 Open the valve"]);
});

test("grams are written the way the scale shows them", () => assert.equal(stepText({ kind: "pour", to: 120 }, 20.4), "Pour to 140 g"));

test("water into the server, and cooling water worked out before the brew", () => {
  assert.equal(timelineOf({ ...V60, cues: [{ at: "3:00", say: "When drained, add one hundred grams of kettle water to the server and stir" }] }).bypass.addG, 100);
  const tl = timelineOf(HYBRID), kp = kettlePlan(tl), x = tl.items.find((i) => i.kind === "water"), cup = kp.cups[x.n];
  const left = kp.fill - 200, mix = (left * 90 + cup * 22) / (left + cup);
  assert.ok(Math.abs(mix - 70) < 1, `mixes to ${mix}`); assert.ok(left + cup >= 100, "enough for the last pour");
  assert.equal(cooledTo(tl, kp, x, 200), 70); assert.ok(cooledTo(tl, kp, x, 230) < 68, "30 g over: less hot water left, so cooler");
});

test("a Switch brew on time: every valve move is shown, the valve state follows", () => {
  const { at } = run(HYBRID, [[0.5, 10, 40, 0], [40.5, 56, 120, 40], [90.5, 106, 200, 120], [130.5, 150, 300, 200]], 200);
  assert.equal(at(20).phase, "wait"); assert.equal(at(20).valve, "closed");
  assert.equal(at(34).phase, "ready"); assert.equal(at(38.5).phase, "action"); assert.equal(at(39).valve, "open");
  assert.equal(at(50).phase, "pour"); assert.equal(at(50).item.to, 120);
  assert.equal(at(109).item.kind, "water"); assert.equal(at(129).valve, "closed"); assert.equal(at(166).valve, "open"); assert.equal(at(190).phase, "drain");
});

test("going over says stop, then the next pour waits for its time", () => {
  const { at, log } = run(V60, [[0.5, 14, 62, 0]], 46);
  assert.equal(at(13.5).phase, "stop"); assert.ok(at(13.5).over >= 10);
  assert.equal(at(20).phase, "wait"); assert.equal(at(20).over, 17);
  assert.equal(log.filter((x) => x.t < 44 && x.o.phase === "pour" && x.o.item.i > 0).length, 0);
});

test("a late pour moves every later step", () => {
  const { at, g } = run(HYBRID, [[0.5, 10, 40, 0], [50, 66, 120, 40]], 100);
  assert.ok(g.delay > 9 && g.delay < 11); assert.equal(at(95).phase, "wait"); assert.ok(at(95).count > 3);
});

test("3 g short moves on; the guide never hangs", () => {
  const { at } = run(V60, [[0.5, 10, 42, 0]], 20);
  assert.equal(at(18).phase, "wait"); assert.equal(at(18).short, 3);
});

test("without the scale the steps go on by the clock, and pick up when it's back", () => {
  const { at } = run(V60, [[0.5, 10, 45, 0], [45.5, 60, 120, 45], [75.5, 90, 180, 120]], 110, { live: (t) => t < 40 || t > 70 });
  assert.equal(at(50).phase, "pour"); assert.equal(at(65).phase, "wait"); assert.equal(at(80).phase, "pour"); assert.equal(at(80).item.to, 180); assert.equal(at(105).phase, "drain");
});

test("a brew survives a reload halfway", () => {
  const { g } = run(HYBRID, [[0.5, 10, 40, 0], [40.5, 56, 120, 40]], 60);
  const h = StepGuide.load(JSON.parse(JSON.stringify(g.save())));
  assert.deepEqual(h.update(61, 120, 0), g.update(61, 120, 0)); assert.equal(h.update(61.1, 120, 0).valve, "open");
});

test("a finish-by time alone doesn't stretch the bloom, and impossible gaps are named", () => {
  assert.equal(timelineOf({ dripper: "v60", plan: "0:45=45,1:15=120" }).pours[0].end, 10);
  assert.match(tightGaps(timelineOf({ dripper: "switch", doseG: 20, plan: "0:10=50,1:00=150,1:30=300", cues: [{ at: "1:00", say: "Close the valve, cooler water to three hundred" }] }), 20).join(), /No time is left to change the water/);
  assert.deepEqual(tightGaps(timelineOf(V60), 20), []);
});
