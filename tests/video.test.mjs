// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickMime, fitSize, videoName } from "../video.js";

test("records MP4 when the browser can (iPhone), else WebM", () => {
  assert.equal(pickMime((t) => t.startsWith("video/mp4")), "video/mp4;codecs=avc1");
  assert.equal(pickMime((t) => t === "video/webm"), "video/webm");
  assert.equal(pickMime(() => false), "");
});

test("video size fits the limit (640 px by default, small enough to send), keeps the shape and stays even", () => {
  assert.deepEqual(fitSize(1280, 720), { w: 640, h: 360 });
  assert.deepEqual(fitSize(1280, 720, 960), { w: 960, h: 540 });
  assert.deepEqual(fitSize(720, 1280, 960), { w: 540, h: 960 });
  assert.deepEqual(fitSize(640, 481, 960), { w: 640, h: 482 });
});

test("file name from the brew time", () => {
  assert.equal(videoName(new Date(2026, 11, 3, 8, 5), "video/mp4"), "brew-2026-12-03-0805.mp4");
  assert.equal(videoName(new Date(2026, 11, 3, 8, 5), "video/webm;codecs=vp9"), "brew-2026-12-03-0805.webm");
});

test("parts are numbered only when there are several", async () => {
  const { videoName } = await import("../video.js");
  assert.equal(videoName(new Date(2026, 11, 5, 8, 5), "video/mp4", 2), "brew-2026-12-05-0805-part2.mp4");
});

test("part length from the data rate", async () => {
  const { partLength } = await import("../video.js");
  assert.equal(partLength(87_500), 174);    // 0.7 Mbit/s: about 3 minutes per part
  assert.equal(partLength(400_000), 38);    // 3.2 Mbit/s if the phone ignores the bitrate
  assert.equal(partLength(10), 600);
});
