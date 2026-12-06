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
    // The camera plays in a <video> that is only a source for the canvas. It must be in the page: iPhone pauses a
    // muted video it considers invisible (not in the document), and the camera picture then freezes mid-brew
    // while the numbers drawn on top keep going.
    this.video = Object.assign(document.createElement("video"), { muted: true, playsInline: true });
    this.video.setAttribute("playsinline", ""); this.video.setAttribute("aria-hidden", "true");
    Object.assign(this.video.style, { position: "fixed", left: "0", bottom: "0", width: "2px", height: "2px", opacity: "0.01", pointerEvents: "none", zIndex: "-1" });
    this.stream = null; this.recorder = null; this.chunks = []; this.facing = "user"; this.raf = 0;
    this.problems = []; // what went wrong while recording, for the brewer and the brew file
    this.frameAt = 0; this.stallAt = null; this.reopening = false; this.lastReopen = -1e9;
    this.holdUntil = 0; // while a cue is spoken: iPhone pauses the camera for the speech, and restarting it silences the voice
    this.log = []; // everything, for the brew file; problems: only what the brewer should hear about
  }

  get on() { return !!this.stream; }
  get recording() { return this.recorder?.state === "recording"; }

  /** A note with the time into the recording, kept for the brew file. minor: handled by itself, no need to tell the brewer. */
  note(msg, minor = false) {
    const s = this.startedAt ? `${((Date.now() - this.startedAt.getTime()) / 1000).toFixed(0)} s: ` : "";
    if (this.log.length < 40) this.log.push(s + msg);
    if (!minor && this.problems.length < 20) this.problems.push(s + msg);
  }

  /**
   * A cue is about to be spoken: let the camera pause for it (iPhone pauses other media while it speaks) and don't
   * restart it until the speech ends (resume()) or `ms` has passed. The picture holds still for those seconds.
   */
  yieldToSpeech(ms) { this.holdUntil = performance.now() + ms; }
  resume() {
    if (!this.holdUntil) return;
    this.holdUntil = 0;
    if (this.stream && this.video.paused) this.video.play().catch(() => {});
  }
  get holding() {
    if (this.holdUntil && performance.now() >= this.holdUntil) this.resume();
    return !!this.holdUntil;
  }

  async getCamera(facing) {
    return navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    });
  }

  /** Play a camera stream in the source video, and say when the camera stops or the video is paused. */
  async attach(stream) {
    this.stream = stream;
    for (const tr of stream.getVideoTracks()) {
      tr.onmute = () => this.note("camera muted by the phone", this.holding);
      tr.onunmute = () => this.note("camera back", true);
      tr.onended = () => this.note("camera ended");
    }
    if (!this.video.isConnected) document.body.appendChild(this.video);
    this.video.onpause = () => {
      if (this.stream !== stream) return;
      if (this.holding) { this.note("camera paused while a cue is spoken", true); return; } // resume() restarts it
      this.note("camera preview paused by the browser", true);
      this.video.play().catch(() => {});
    };
    this.video.srcObject = stream;
    await this.video.play().catch(() => {});
    await new Promise((ok) => (this.video.videoWidth ? ok() : this.video.addEventListener("loadedmetadata", ok, { once: true })));
    this.frameAt = performance.now(); this.stallAt = null;
    this.watchFrames();
  }

  /** Count the frames the camera delivers (new frame → frameAt), so a frozen picture is noticed. */
  watchFrames() {
    const v = this.video;
    if (v.requestVideoFrameCallback) {
      const id = this.watchId = (this.watchId || 0) + 1; // one chain of callbacks per stream
      const cb = () => { this.frameAt = performance.now(); if (this.stream && id === this.watchId) v.requestVideoFrameCallback(cb); };
      v.requestVideoFrameCallback(cb);
    } else this.lastTime = -1;
  }

  /** Called every drawn frame: no new camera frame for 1.5 s → play again; for 4 s → open the camera again. */
  checkFrames(now) {
    const v = this.video;
    if (!v.requestVideoFrameCallback && v.currentTime !== this.lastTime) { this.lastTime = v.currentTime; this.frameAt = now; }
    if (this.holding) { this.frameAt = now; return; } // paused on purpose for a spoken cue
    const stale = now - this.frameAt;
    if (stale < 1500) { if (this.stallAt != null) { this.note(`camera picture moving again after ${((now - this.stallAt) / 1000).toFixed(1)} s`, true); this.stallAt = null; } return; }
    if (this.stallAt == null) {
      this.stallAt = now;
      const tr = this.stream?.getVideoTracks()[0];
      this.note(`camera picture froze (video ${v.paused ? "paused" : "playing"}, readyState ${v.readyState}, track ${tr ? `${tr.readyState}${tr.muted ? " muted" : ""}` : "none"}, page ${document.visibilityState})`, true);
      v.play().catch((e) => this.note(`play: ${e.name}`));
    } else if (stale > 4000 && !this.reopening && now - this.lastReopen > 8000 && document.visibilityState === "visible") {
      this.reopen();
    }
  }

  /** Get a fresh camera stream and keep drawing (and recording) on the same canvas. */
  async reopen() {
    this.reopening = true; this.lastReopen = performance.now();
    const old = this.stream;
    try {
      const fresh = await this.getCamera(this.facing);
      if (this.stream !== old) { fresh.getTracks().forEach((t) => t.stop()); return; } // closed meanwhile
      old?.getTracks().forEach((t) => t.stop());
      await this.attach(fresh);
      this.note("camera reopened", true);
    } catch (err) {
      this.note(`camera reopen failed: ${err?.name || ""} ${err?.message || ""}`.trim());
    } finally { this.reopening = false; }
  }

  async open(facing = this.facing) {
    this.close();
    this.facing = facing;
    await this.attach(await this.getCamera(facing));
    const { w, h } = fitSize(this.video.videoWidth, this.video.videoHeight);
    this.canvas.width = w; this.canvas.height = h;
    const ctx = this.canvas.getContext("2d");
    const draw = () => {
      ctx.drawImage(this.video, 0, 0, w, h);
      try { this.overlay?.(ctx, w, h); } catch { /* never break the video for the overlay */ }
      try { if (this.stream) this.checkFrames(performance.now()); } catch { /* never break the video for the watchdog */ }
      this.raf = requestAnimationFrame(draw);
    };
    draw();
  }

  close() {
    if (this.recording) this.recorder.stop();
    cancelAnimationFrame(this.raf);
    const s = this.stream;
    this.stream = null;
    s?.getTracks().forEach((t) => { t.onmute = t.onunmute = t.onended = null; t.stop(); });
    this.video.onpause = null; this.video.srcObject = null;
    this.video.remove();
  }

  /** Start recording what the canvas shows (camera + numbers). Falls back to the plain camera if the canvas can't be captured. */
  start() {
    if (!this.on || this.recording) return;
    this.mime = pickMime();
    this.useCanvas = !!this.canvas.captureStream;
    this.parts = []; this.finishers = []; this.problems = []; this.log = [];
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
        if (!blob) this.note(`part ${this.parts.length}: the recorder gave no data (${type})`);
        ok(blob);
      };
      rec.onstop = finish;
    });
    rec.onerror = (e) => this.note(`recorder error: ${e?.error?.name || ""} ${e?.error?.message || e?.type || ""}`.trim());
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
    if (this.stallAt != null) this.note("the camera picture was still frozen at the end of the recording");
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
