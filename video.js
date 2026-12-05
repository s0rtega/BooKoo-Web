// Record the brew with the phone's camera while the app is in use, with the scale's numbers drawn on the video.
// Everything stays on the phone: the clip only leaves it when the brewer saves or shares it.

/** Best container the browser can record: MP4 on iPhone, WebM elsewhere. */
export function pickMime(isSupported = (t) => globalThis.MediaRecorder?.isTypeSupported?.(t)) {
  for (const t of ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]) {
    if (isSupported(t)) return t;
  }
  return "";
}

/** Fit (w, h) inside a box whose long side is `max`, keeping the aspect ratio and even sizes (encoders need them). */
export function fitSize(w, h, max = VIDEO.maxSide) {
  const k = Math.min(1, max / Math.max(w, h));
  const even = (x) => Math.max(2, Math.round(x * k / 2) * 2);
  return { w: even(w), h: even(h) };
}

/**
 * Small enough to send in a chat (20 MB limit) yet clear enough to see the stream, the pour pattern and the bed:
 * 640 px, 15 frames/s, ~0.7 Mbit/s ≈ 15 MB for 3 minutes. If the phone's encoder ignores the bitrate,
 * the clip is cut into parts of at most partBytes, each a normal video file.
 */
export const VIDEO = { maxSide: 640, fps: 15, bitrate: 700_000, partBytes: 18_000_000, firstPartS: 45 };

/** Seconds of video that fit in one part at this data rate (bytes per second), with a margin. */
export const partLength = (bytesPerS) => Math.max(20, Math.min(600, Math.floor(VIDEO.partBytes * 0.85 / Math.max(1, bytesPerS))));

export const videoName = (date = new Date(), mime = "video/mp4", part = 0) => {
  const p = (n) => String(n).padStart(2, "0");
  return `brew-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${part ? `-part${part}` : ""}.${mime.includes("webm") ? "webm" : "mp4"}`;
};

export const cameraSupported = () => !!(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder);

/**
 * The camera, drawn onto a canvas (which is also the preview) with an overlay, recorded from the canvas.
 * overlay(ctx, w, h) draws the numbers each frame.
 */
export class BrewCamera {
  constructor(canvas, overlay) {
    this.canvas = canvas; this.overlay = overlay;
    this.video = Object.assign(document.createElement("video"), { muted: true, playsInline: true, autoplay: true });
    this.video.setAttribute("playsinline", "");
    this.stream = null; this.recorder = null; this.chunks = []; this.facing = "user"; this.raf = 0;
    this.problems = []; // what went wrong while recording, for the brewer and the brew file
  }

  get on() { return !!this.stream; }
  get recording() { return this.recorder?.state === "recording"; }

  async open(facing = this.facing) {
    this.close();
    this.facing = facing;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    await new Promise((ok) => (this.video.videoWidth ? ok() : this.video.addEventListener("loadedmetadata", ok, { once: true })));
    const { w, h } = fitSize(this.video.videoWidth, this.video.videoHeight);
    this.canvas.width = w; this.canvas.height = h;
    const ctx = this.canvas.getContext("2d");
    const draw = () => {
      ctx.drawImage(this.video, 0, 0, w, h);
      try { this.overlay?.(ctx, w, h); } catch { /* never break the video for the overlay */ }
      this.raf = requestAnimationFrame(draw);
    };
    draw();
  }

  close() {
    if (this.recording) this.recorder.stop();
    cancelAnimationFrame(this.raf);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null; this.video.srcObject = null;
  }

  /** Start recording what the canvas shows (camera + numbers). Falls back to the plain camera if the canvas can't be captured. */
  start() {
    if (!this.on || this.recording) return;
    this.mime = pickMime();
    this.useCanvas = !!this.canvas.captureStream;
    this.parts = []; this.finishers = []; this.problems = [];
    this.startedAt = new Date();
    this.partS = VIDEO.firstPartS;
    this.newPart();
  }

  /**
   * One MediaRecorder per part: each part is a complete, playable file. A part ends when its data nears
   * partBytes. Some recorders (Chrome's MP4) only hand over data at the end: then parts are cut by time,
   * and the bytes per second of each part sets the length of the next.
   */
  newPart() {
    // each part records its own capture of the canvas: on iPhone a second recorder on a stream that another
    // recorder used can come out frozen
    const src = this.useCanvas ? this.canvas.captureStream(VIDEO.fps) : this.stream;
    const rec = new MediaRecorder(src, { ...(this.mime ? { mimeType: this.mime } : {}), videoBitsPerSecond: VIDEO.bitrate });
    const chunks = [], t0 = performance.now();
    let bytes = 0, streaming = false;
    const roll = () => { if (rec === this.recorder && rec.state === "recording") { rec.stop(); this.newPart(); } };
    let finish;
    const done = new Promise((ok) => {
      finish = () => {
        if (finish.done) return; finish.done = true;
        clearTimeout(timer);
        if (src !== this.stream) src.getTracks().forEach((t) => t.stop());
        const type = rec.mimeType || this.mime || "video/mp4";
        const blob = chunks.length ? new Blob(chunks, { type: type.split(";")[0] }) : null;
        const secs = (performance.now() - t0) / 1000;
        if (blob && secs > 5) this.partS = partLength(blob.size / secs);
        if (!blob) this.problems.push(`part ${this.parts.length}: the recorder gave no data (${type})`);
        ok(blob);
      };
      rec.onstop = finish;
    });
    rec.onerror = (e) => this.problems.push(`recorder error: ${e?.error?.name || ""} ${e?.error?.message || e?.type || ""}`.trim());
    this.finishers = [...(this.finishers || []), () => finish()];
    rec.ondataavailable = (e) => {
      if (!e.data?.size) return;
      chunks.push(e.data); bytes += e.data.size;
      if (e.data.size > 2048 && performance.now() - t0 < 4000) { streaming = true; clearTimeout(timer); }
      if (bytes >= VIDEO.partBytes) roll();
    };
    // if no data has arrived after 4 s, this recorder holds it all until the end: cut by time
    const timer = setTimeout(() => { if (!streaming) setTimeout(roll, Math.max(0, this.partS * 1000 - 4000)); }, 4000);
    this.parts.push(done);
    this.recorder = rec;
    rec.start(1000);
  }

  /** Stop and hand back the clip as a list of Files (one, or several parts), or null if nothing was recorded. */
  async stop() {
    if (!this.recording) return null;
    try { this.recorder.stop(); } catch (err) { this.problems.push(`stop: ${err.name} ${err.message}`); }
    // some recorders never report that they stopped: after 8 s, keep what they handed over
    const late = setTimeout(() => { this.problems.push("the recorder didn't finish within 8 s"); (this.finishers || []).forEach((f) => f()); }, 8000);
    const blobs = (await Promise.all(this.parts)).filter(Boolean);
    clearTimeout(late); this.finishers = [];
    this.parts = [];
    if (!blobs.length) return null;
    return blobs.map((b, i) => new File([b], videoName(this.startedAt, b.type, blobs.length > 1 ? i + 1 : 0), { type: b.type }));
  }
}
