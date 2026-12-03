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
export function fitSize(w, h, max = 960) {
  const k = Math.min(1, max / Math.max(w, h));
  const even = (x) => Math.max(2, Math.round(x * k / 2) * 2);
  return { w: even(w), h: even(h) };
}

export const videoName = (date = new Date(), mime = "video/mp4") => {
  const p = (n) => String(n).padStart(2, "0");
  return `brew-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.${mime.includes("webm") ? "webm" : "mp4"}`;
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
    const mime = pickMime();
    const src = this.canvas.captureStream ? this.canvas.captureStream(30) : this.stream;
    this.mime = mime || "video/mp4";
    this.chunks = [];
    this.startedAt = new Date();
    this.recorder = new MediaRecorder(src, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 2_000_000 });
    this.recorder.ondataavailable = (e) => { if (e.data?.size) this.chunks.push(e.data); };
    this.recorder.start(1000);
  }

  /** Stop and hand back the clip as a File (null if nothing was recorded). */
  stop() {
    if (!this.recording) return Promise.resolve(null);
    return new Promise((ok) => {
      this.recorder.onstop = () => {
        const type = this.recorder.mimeType || this.mime;
        ok(this.chunks.length ? new File(this.chunks, videoName(this.startedAt, type), { type: type.split(";")[0] }) : null);
        this.chunks = [];
      };
      this.recorder.stop();
    });
  }
}
