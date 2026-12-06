// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { numberClip, whereClip, stepClips, planClips } from "../voice.js";
import { pourSteps } from "../guide.js";

test("numbers round to the recorded 5 g steps", () => {
  assert.equal(numberClip(45), "n45"); assert.equal(numberClip(301), "n300"); assert.equal(numberClip(233), "n235");
  assert.equal(numberClip(2), "n5"); assert.equal(numberClip(900), "n600"); assert.equal(numberClip("x"), null);
});

test("pour styles match whatever the punctuation or spelling", () => {
  assert.equal(whereClip("Centre, coin-sized circles"), "w-centre-coin-sized-circles");
  assert.equal(whereClip("center circles"), "w-centre-circles");
  assert.equal(whereClip("pour like a champion"), null);
});

test("what is said for each step of the paced recipe", () => {
  const steps = pourSteps("0:10=45,0:45=45,1:00=120,1:15=120,1:27=180,1:45=180,1:55=230,2:15=230,2:30=300");
  assert.deepEqual(stepClips(steps[0], { where: "spiral out and back" }), ["bloom", "n45", "w-spiral-out-and-back"]);
  assert.deepEqual(stepClips(steps[2]), ["next-pour", "n180"]);
  assert.deepEqual(stepClips(steps[4], { last: true, where: "middle only" }), ["last-pour", "n300", "w-middle-only"]);
  const all = planClips(steps);
  assert.ok(all.includes("hands-off") && all.includes("n230") && all.includes("last-pour"));
});
