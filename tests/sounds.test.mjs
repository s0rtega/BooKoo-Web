// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeWav, TONES } from "../sounds.js";

test("tones are valid WAV files of the right length", () => {
  const w = makeWav(TONES.stop, 22050);
  const v = new DataView(w.buffer);
  assert.equal(String.fromCharCode(...w.slice(0, 4)), "RIFF");
  assert.equal(String.fromCharCode(...w.slice(8, 12)), "WAVE");
  assert.equal(v.getUint32(24, true), 22050);
  const seconds = v.getUint32(40, true) / 2 / 22050;
  assert.ok(Math.abs(seconds - (0.09 + 0.06 + 0.09 + 0.03)) < 0.002, seconds);
  // fades: the first and last samples are silent, the middle isn't
  assert.equal(v.getInt16(44, true), 0);
  assert.ok(Math.max(...Array.from({ length: 200 }, (_, i) => Math.abs(v.getInt16(44 + (500 + i) * 2, true)))) > 15000);
});
