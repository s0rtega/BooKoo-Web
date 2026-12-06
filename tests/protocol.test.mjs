// Run: npm test  (or: node --test tests/)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  uuid16, SERVICE, CMD, command, powderWeightCommand, parsePacket, parseNotification, weightPacket,
  parsePlan, parseTime, fmtTime, pacing, toExportJson, toCsv, exportFileName,
} from "../protocol.js";

const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");

test("full 128-bit UUIDs (Bluefy rejects the short form)", () => {
  assert.equal(SERVICE, "00000ffe-0000-1000-8000-00805f9b34fb");
  assert.equal(uuid16(0xff11), "0000ff11-0000-1000-8000-00805f9b34fb");
});

test("commands match the examples in BooKoo's spec", () => {
  assert.equal(hex(command(CMD.tare)), "03 0a 01 00 00 08");
  assert.equal(hex(command(CMD.timerStart)), "03 0a 04 00 00 0d");
  assert.equal(hex(command(CMD.tareAndStart)), "03 0a 07 00 00 0e");
  assert.equal(hex(powderWeightCommand(20)), "03 0a 0d 00 c8 cc");
  assert.deepEqual([...powderWeightCommand(5000)].slice(3, 5), [0x27, 0x0f]); // clamped to 999.9 g
});

test("weight packets round-trip, including negative weight and flow", () => {
  for (const w of [{ grams: 123.45, flow: 4.2 }, { grams: -0.7, flow: -0.3 }, { grams: 0, flow: 0 }]) {
    const p = parsePacket(weightPacket({ ms: 83_400, battery: 77, smoothing: true, ...w }));
    assert.equal(p.type, "weight");
    assert.equal(p.ms, 83_400);
    assert.equal(p.grams, w.grams);
    assert.equal(p.flow, w.flow);
    assert.equal(p.battery, 77);
    assert.equal(p.smoothing, true);
    assert.equal(p.unit, "g");
  }
});

test("bad checksums and foreign packets are rejected", () => {
  const b = weightPacket({ grams: 10 });
  b[8] ^= 0xff;
  assert.deepEqual(parsePacket(b), { type: "bad-checksum" });
  assert.equal(parsePacket(new Uint8Array(20).fill(1)), null);
  assert.equal(parsePacket(new Uint8Array(5)), null);
});

test("a notification can carry several packets", () => {
  const two = new Uint8Array(40);
  two.set(weightPacket({ grams: 1 }), 0);
  two.set(weightPacket({ grams: 2 }), 20);
  assert.deepEqual(parseNotification(two).map((p) => p.grams), [1, 2]);
});

test("plan parsing and time formatting", () => {
  assert.deepEqual(parsePlan("1:15=120, 0:45=45,junk,2:00=x"), [{ t: 45, g: 45 }, { t: 75, g: 120 }]);
  assert.equal(parseTime("3:30"), 210);
  assert.equal(parseTime("12.5"), 12.5);
  assert.equal(fmtTime(83.44), "1:23.4");
  assert.equal(fmtTime(-3), "0:00.0");
  assert.equal(fmtTime(59.96), "1:00.0");
});

test("pacing: target line, needed rate and the end of the plan", () => {
  const plan = parsePlan("0:45=45,1:15=120");
  const mid = pacing(plan, 60, 70);
  assert.equal(mid.target, 82.5);
  assert.equal(mid.diff, -12.5);
  assert.equal(mid.next.g, 120);
  assert.equal(mid.neededRate, 50 / 15);
  const done = pacing(plan, 100, 121);
  assert.equal(done.next, null);
  assert.equal(done.diff, 1);
  assert.equal(pacing([], 10, 10), null);
});

test("export: the JSON fields tools/brew_curve.py reads, CSV and file name", () => {
  const session = {
    name: "V60", startedAt: "2026-12-03T08:05:00", dose: 20, planText: "0:45=45", scale: "BOOKOO_SC",
    events: [], points: [{ t: 0.123, g: 1.234, flow: 0.5, ms: 100 }, { t: 1, g: 5, flow: 4 }],
  };
  const j = toExportJson(session);
  assert.equal(j.app, "pourover-coach-webapp");
  assert.equal(j.dose, 20);
  assert.equal(j.plan, "0:45=45");
  assert.deepEqual(j.points[0], { time: 0.12, weight: 1.23, flowRate: 0.5, scaleMs: 100 });
  assert.equal(j.points[1].scaleMs, null);
  assert.equal(toCsv(session), "time_s,weight_g,flow_gs,scale_ms\n0.12,1.23,0.50,100\n1.00,5.00,4.00,\n");
  assert.equal(exportFileName(session, "json"), "brew-2026-12-03-0805.json");
});

test("plans are bounded: 0–60 min, 0–5000 g, 30 points", async () => {
  const { parsePlan } = await import("../protocol.js");
  assert.deepEqual(parsePlan("0:45=45,1e300=300,0:50=1e300,61:00=300,-1=5"), [{ t: 45, g: 45 }]);
  assert.equal(parsePlan(Array.from({ length: 50 }, (_, i) => `${i}=${i}`).join(",")).length, 30);
});

import { timerResponse } from "../protocol.js";
test("timer check: obeyed, weight mode, auto mode (brew 2026-12-06: ms 3000 at the first water and never reset)", () => {
  const seq = (at0, ms0, n, dms = 100) => Array.from({ length: n }, (_, i) => ({ at: at0 + i * 100, ms: ms0 + i * dms }));
  assert.deepEqual(timerResponse(0, seq(0, 0, 3, 0).concat(seq(300, 100, 20))), { known: true, reset: true, running: true, hint: "" });
  const weight = timerResponse(0, seq(0, 0, 25, 0));
  assert.equal(weight.running, false); assert.match(weight.hint, /weight mode/);
  const auto = timerResponse(2900, seq(0, 3000, 25));
  assert.equal(auto.reset, false); assert.equal(auto.running, true); assert.match(auto.hint, /auto mode/);
  assert.equal(timerResponse(0, []).known, false);
});

test("powder packet round-trips", async () => {
  const { powderPacket } = await import("../protocol.js");
  assert.deepEqual(parsePacket(powderPacket(20.5)), { type: "powder", grams: 20.5 });
});
