import { activeSwitches, bumpDiag, diag, FLAGS, setSink } from "./probe";
import type { ProbeSink } from "./probe";
import { logEvent, plate, setTimelineSink } from "./timeline";
import type { TimelineEvent } from "./timeline";

/**
 * The measurement harness — overlay UI, frame/longtask/renderer sampling,
 * the automated scroll sweep, and the CSS A/B overrides.
 *
 * Dynamically imported from main.tsx only when ?perf=1 is present, so this
 * whole module (and its CSS) is a separate Rollup chunk that a normal
 * visitor never requests.
 *
 * Deliberately plain DOM, not React: the overlay must never enter the
 * app's reconciliation, never trigger an app re-render, and never show up
 * in a React profile of the thing it is measuring. For the same reason the
 * panel carries no backdrop-filter, no blur and no transition — the HUD
 * must not be a term in its own measurement — and its text is rewritten
 * as one string at 4Hz rather than per field per frame.
 *
 * Honest limits, stated here because they bound what the numbers mean:
 *  · The sweep drives scroll with scrollTo() inside rAF. That is exactly
 *    ONE scroll event per frame. Real wheel/trackpad input is coalesced by
 *    the compositor and can dispatch more than one scroll event per frame,
 *    so the sweep UNDERSTATES any cost that scales with event count — the
 *    scroll-handler suspects. That is what Record mode is for: scroll by
 *    hand, capture the same statistics, and compare the two.
 *  · The panel occupies real viewport area, which marginally reduces what
 *    the compositor has to paint. Press "p" to hide it; sampling continues
 *    while hidden, so a hidden pass is the clean one.
 */

/* ── Statistics ────────────────────────────────────────────────────────── */

interface JsSpan {
  calls: number;
  total: number;
  max: number;
}

interface GlCounters {
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  samples: number;
}

interface Bucket {
  label: string;
  pass: number;
  /** Every frame time in this bucket, ms. */
  times: number[];
  max: number;
  longTasks: number;
  longTaskMs: number;
  js: Map<string, JsSpan>;
  gl: GlCounters;
}

function newBucket(label: string, pass: number): Bucket {
  return {
    label,
    pass,
    times: [],
    max: 0,
    longTasks: 0,
    longTaskMs: 0,
    js: new Map(),
    gl: { calls: 0, triangles: 0, geometries: 0, textures: 0, samples: 0 },
  };
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[i] ?? 0;
}

function round(v: number, places = 2): number {
  const f = 10 ** places;
  return Math.round(v * f) / f;
}

interface Summary {
  label: string;
  pass: number;
  frames: number;
  fps: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  pctOver16: number;
  pctOver33: number;
  pctOver50: number;
  longTasks: number;
  longTaskMs: number;
  gl: Record<string, number>;
  js: Record<string, { msPerFrame: number; callsPerFrame: number; max: number }>;
}

function summarize(b: Bucket): Summary {
  const n = b.times.length;
  const sorted = [...b.times].sort((x, y) => x - y);
  const total = b.times.reduce((a, v) => a + v, 0);
  const mean = n === 0 ? 0 : total / n;
  const over = (ms: number): number =>
    n === 0 ? 0 : round((b.times.filter((t) => t > ms).length / n) * 100, 1);

  const js: Summary["js"] = {};
  b.js.forEach((span, label) => {
    js[label] = {
      msPerFrame: round(n === 0 ? 0 : span.total / n, 3),
      callsPerFrame: round(n === 0 ? 0 : span.calls / n, 2),
      max: round(span.max, 3),
    };
  });

  const s = b.gl.samples;
  return {
    label: b.label,
    pass: b.pass,
    frames: n,
    fps: round(mean === 0 ? 0 : 1000 / mean, 1),
    mean: round(mean),
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(b.max),
    pctOver16: over(16.7),
    pctOver33: over(33.4),
    pctOver50: over(50),
    longTasks: b.longTasks,
    longTaskMs: round(b.longTaskMs),
    gl:
      s === 0
        ? {}
        : {
            drawCalls: Math.round(b.gl.calls / s),
            triangles: Math.round(b.gl.triangles / s),
            geometries: Math.round(b.gl.geometries / s),
            textures: Math.round(b.gl.textures / s),
          },
    js,
  };
}

/* ── State ─────────────────────────────────────────────────────────────── */

/** Rolling window for the on-screen readout (not part of the report). */
const LIVE_FRAMES = 120;
const live = newBucket("live", 0);

/** Buckets being recorded for the report; null = not recording. */
let recording: Bucket[] | null = null;
let current: Bucket | null = null;

const env: Record<string, string | number> = {};
/** Collapsed by default on a phone: an open HUD covers the very composition
 *  it exists to watch, and there is no keyboard to press "p" with. Desktop
 *  keeps the panel open, exactly as before. Sampling runs either way. */
let panelVisible = typeof window === "undefined" || window.innerWidth >= 520;
let sweeping = false;
let lastReport: string | null = null;
/** Segment count of the last completed capture, for the HUD. */
let reportSegments = 0;

function feedJs(label: string, ms: number): void {
  for (const bucket of [live, current]) {
    if (bucket === null) continue;
    const span = bucket.js.get(label);
    if (span === undefined) bucket.js.set(label, { calls: 1, total: ms, max: ms });
    else {
      span.calls += 1;
      span.total += ms;
      if (ms > span.max) span.max = ms;
    }
  }
}

const sink: ProbeSink = {
  js: feedJs,
  gl(calls, triangles, geometries, textures) {
    for (const bucket of [live, current]) {
      if (bucket === null) continue;
      bucket.gl.calls += calls;
      bucket.gl.triangles += triangles;
      bucket.gl.geometries += geometries;
      bucket.gl.textures += textures;
      bucket.gl.samples += 1;
    }
  },
  env(info) {
    Object.assign(env, info);
  },
};

/* ── Sampling ──────────────────────────────────────────────────────────── */

/** Frame-time glyphs for the inline stutter strip. */
function glyph(ms: number): string {
  if (ms <= 16.7) return ".";
  if (ms <= 25) return ":";
  if (ms <= 33.4) return "|";
  if (ms <= 50) return "#";
  return "█";
}

const strip: string[] = [];

/** Frames accumulated into the live window's JS/GL sums since their last
 *  clear. The frame-time array rolls via shift(), so its length pins at
 *  LIVE_FRAMES and cannot be used as the divisor — doing that made the
 *  readout's ms/frame climb forever, because the sums kept accumulating
 *  while the divisor stayed at 120. */
let liveFrames = 0;

function recordFrame(ms: number): void {
  live.times.push(ms);
  if (live.times.length > LIVE_FRAMES) live.times.shift();

  liveFrames += 1;
  if (liveFrames > LIVE_FRAMES) {
    // Roll the window: JS spans, renderer counters and the peak all
    // describe "the last couple of seconds", not "since page load".
    live.js.clear();
    live.gl = { calls: 0, triangles: 0, geometries: 0, textures: 0, samples: 0 };
    live.max = 0;
    liveFrames = 1;
  }
  if (ms > live.max) live.max = ms;

  strip.push(glyph(ms));
  if (strip.length > 60) strip.shift();

  if (current !== null) {
    current.times.push(ms);
    if (ms > current.max) current.max = ms;
  }
}

function observeLongTasks(): void {
  if (typeof PerformanceObserver === "undefined") return;
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        for (const bucket of [live, current]) {
          if (bucket === null) continue;
          bucket.longTasks += 1;
          bucket.longTaskMs += entry.duration;
        }
      }
    });
    observer.observe({ type: "longtask", buffered: true });
  } catch {
    /* longtask unsupported — the rest of the harness still works */
  }
}

/* ── Segments ──────────────────────────────────────────────────────────── */

interface Segment {
  label: string;
  top: number;
  bottom: number;
}

/** Browse pages segment by product track; everything else by tenths. */
function segments(): readonly Segment[] {
  const tracks = [...document.querySelectorAll<HTMLElement>(".browse-seg")];
  if (tracks.length > 0) {
    return tracks.map((el, i) => ({
      label: el.getAttribute("data-product") ?? `track-${String(i + 1)}`,
      top: el.offsetTop,
      bottom: el.offsetTop + el.offsetHeight,
    }));
  }
  const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  const step = max / 10;
  return Array.from({ length: 10 }, (_, i) => ({
    label: `${String(i * 10)}-${String((i + 1) * 10)}%`,
    top: i * step,
    bottom: (i + 1) * step,
  }));
}

function labelFor(y: number, segs: readonly Segment[]): string {
  for (const s of segs) {
    if (y >= s.top && y < s.bottom) return s.label;
  }
  // Outside every track: the browse page has an intro above the first one
  // and a footer below the last. These MUST get their own labels — folding
  // them into the nearest track would blame a product for frames it never
  // rendered (the intro is ~70svh, which is a lot of frames at the top).
  const first = segs[0];
  const last = segs[segs.length - 1];
  if (first !== undefined && y < first.top) return "intro";
  if (last !== undefined && y >= last.bottom) return "tail";
  return "page";
}

/* ── The loop (sampling + sweep in ONE rAF, so bucket switches and frame
      times can never land on different frames) ───────────────────────── */

interface SweepState {
  segs: readonly Segment[];
  pass: number;
  y: number;
  maxY: number;
  /** Frames to idle before the next pass starts measuring. */
  settle: number;
}

let sweep: SweepState | null = null;
let last = 0;

function switchBucket(label: string, pass: number): void {
  if (recording === null) return;
  if (current !== null && current.label === label && current.pass === pass) return;
  if (current !== null && current.times.length > 0) recording.push(current);
  current = newBucket(label, pass);
}

function tick(now: number): void {
  // Dropout watch rides the existing rAF loop: it must notice three NOT
  // rendering, which only a per-frame observer can distinguish from rAF
  // itself having stopped.
  checkFrameDropout(now);
  checkHiddenDropout(now);
  const dt = last === 0 ? 0 : now - last;
  last = now;
  // Skip the first frame and any tab-switch gap, which are not stutter.
  if (dt > 0 && dt < 2000) recordFrame(dt);

  if (sweep !== null) {
    if (sweep.settle > 0) {
      sweep.settle -= 1;
      if (sweep.settle === 0) switchBucket(labelFor(0, sweep.segs), sweep.pass);
    } else {
      sweep.y = Math.min(sweep.maxY, sweep.y + (FLAGS.speed * dt) / 1000);
      window.scrollTo(0, sweep.y);
      switchBucket(labelFor(sweep.y, sweep.segs), sweep.pass);
      if (sweep.y >= sweep.maxY) {
        if (sweep.pass >= FLAGS.passes) {
          finishSweep();
        } else {
          sweep.pass += 1;
          sweep.y = 0;
          sweep.settle = 30;
          window.scrollTo(0, 0);
          // Re-measure at the boundary only: a pass may have changed layout
          // (lazy images decoding, one-shot reveals firing). Deliberately
          // NOT per frame - reading scrollHeight/offsetTop every frame
          // would add the exact forced layout this harness is looking for.
          sweep.segs = segments();
          sweep.maxY = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
          if (current !== null && current.times.length > 0) recording?.push(current);
          current = null;
        }
      }
    }
  }

  requestAnimationFrame(tick);
}

function startSweep(): void {
  if (sweeping) return;
  sweeping = true;
  recording = [];
  current = null;
  window.scrollTo(0, 0);
  sweep = {
    segs: segments(),
    pass: 1,
    y: 0,
    maxY: Math.max(1, document.documentElement.scrollHeight - window.innerHeight),
    settle: 30,
  };
}

function finishSweep(): void {
  if (current !== null && current.times.length > 0) recording?.push(current);
  current = null;
  sweep = null;
  sweeping = false;
  lastReport = buildReport("sweep");
  reportSegments = recording?.length ?? 0;
  recording = null;
  void copyReport();
}

function startRecord(): void {
  if (sweeping) return;
  recording = [];
  current = newBucket(`manual ${location.hash || "#/"}`, 1);
}

function stopRecord(): void {
  if (recording === null) return;
  if (current !== null && current.times.length > 0) recording.push(current);
  current = null;
  lastReport = buildReport("record");
  reportSegments = recording.length;
  recording = null;
  void copyReport();
}

/* ── Timeline ──────────────────────────────────────────────────────────────
   The event ring and the dropout marker. Lives HERE, not in ./timeline, so
   none of it ships to a normal visitor: that module holds only a null check,
   and this installs itself as its sink.

   Capped and allocation-stable: once full, writes overwrite in place rather
   than shifting a 2000-element array, so a busy moment cannot make the
   logger itself the thing that drops a frame. */

const RING_MAX = 2000;
const ring: TimelineEvent[] = [];
/** Write cursor once the ring is full (index of the OLDEST entry). */
let ringCursor = 0;
let ringDropped = 0;

function pushEvent(e: TimelineEvent): void {
  if (ring.length < RING_MAX) {
    ring.push(e);
    return;
  }
  ring[ringCursor] = e;
  ringCursor = (ringCursor + 1) % RING_MAX;
  ringDropped += 1;
}

/** Oldest → newest. Only called by the HUD (4Hz) and the report. */
function eventsInOrder(): readonly TimelineEvent[] {
  if (ring.length < RING_MAX) return ring;
  return [...ring.slice(ringCursor), ...ring.slice(0, ringCursor)];
}

function formatEvent(e: TimelineEvent, t0: number): string {
  const at = ((e.t - t0) / 1000).toFixed(2).padStart(7);
  return `${at}s ${e.cat.padEnd(7)} ${e.label}${e.data === "" ? "" : "  " + e.data}`;
}

/* ── Dropout marker ────────────────────────────────────────────────────────
   Two independent definitions of "the stage went away", because they have
   different causes and different fixes:

     · NO FRAMES — three's render counter has not advanced for >100ms while
       the document is visible AND the loop is supposed to be running. A
       PARKED route legitimately draws nothing, so the loop mode is tracked
       off the timeline itself and demand mode is exempt.
     · NOT OPAQUE — the canvas (or its .stage wrapper) computes to
       opacity < 1 or visibility other than visible. Nothing in the app is
       supposed to do that; if something does, it is a compositing bug by
       definition.

   Either way the marker carries the preceding 10 events, which is the whole
   reason the ring exists. */

const DROPOUT_FRAME_MS = 100;
let loopMode = "unknown";
let lastRenderFrame = -1;
let lastAdvanceAt = 0;
let dropoutOpen = false;
let dropouts = 0;
/** Rendered context of the most recent dropout, for the HUD and the report. */
let lastDropout: string | null = null;

function emitDropout(kind: string, detail: string): void {
  if (dropoutOpen) return;
  dropoutOpen = true;
  dropouts += 1;
  const before = eventsInOrder().slice(-10);
  const t0 = before[0]?.t ?? performance.now();
  lastDropout =
    `#${String(dropouts)} ${kind} - ${detail}\n` +
    (before.length === 0
      ? "  (no preceding events)"
      : before.map((e) => "  " + formatEvent(e, t0)).join("\n"));
  // Logged THROUGH the normal path so the marker also sits in the ring, in
  // order, for anyone reading the raw log rather than this summary.
  logEvent("dropout", kind, detail);
}

function checkFrameDropout(now: number): void {
  const frame = diag.renderFrame;
  if (frame !== lastRenderFrame) {
    lastRenderFrame = frame;
    lastAdvanceAt = now;
    if (dropoutOpen) {
      dropoutOpen = false;
      logEvent("dropout", "recovered", "frames advancing again");
    }
    return;
  }
  // Never fire before the first render has actually been REPORTED (diag
  // starts at -1 for exactly this reason), on a parked loop, or in a hidden
  // tab.
  if (lastRenderFrame < 0 || loopMode !== "always") return;
  if (document.visibilityState !== "visible") return;
  const stalled = now - lastAdvanceAt;
  if (stalled > DROPOUT_FRAME_MS) {
    emitDropout("no-frames", `render.frame stuck at ${String(frame)} for ${stalled.toFixed(0)}ms`);
  }
}

/* ── Dropout definition 3: MOUNTED BUT INVISIBLE ───────────────────────────
   The first two detectors are blind to the bug this investigation is chasing.
   A model that is mounted and rendering, but whose group has been hidden,
   keeps the frame counter advancing and the canvas fully opaque — so
   "no-frames" and "not-opaque" both stay quiet while the product is gone from
   the screen for ~0.3s.

   This watches for solid meshes being MOUNTED while none are VISIBLE, on a
   route that is supposed to be staging something. The grace window matches
   the others (>100ms), which also lets a legitimate entrance through: the
   four scenes that mount `<group visible={false}>` flip it on their first
   frame, well inside 100ms. */

const DROPOUT_HIDDEN_MS = 100;
let hiddenSince = 0;

function checkHiddenDropout(now: number): void {
  const staging = loopMode === "always";
  const hidden = diag.meshesMounted > 0 && diag.meshes === 0;
  if (!hidden || !staging || document.visibilityState !== "visible") {
    if (hiddenSince !== 0 && dropoutOpen) {
      dropoutOpen = false;
      logEvent("dropout", "recovered", "solid meshes visible again");
    }
    hiddenSince = 0;
    return;
  }
  if (hiddenSince === 0) {
    hiddenSince = now;
    return;
  }
  if (now - hiddenSince > DROPOUT_HIDDEN_MS) {
    emitDropout(
      "mounted-but-hidden",
      `${String(diag.meshesMounted)} solid meshes mounted, 0 visible for ` +
        `${(now - hiddenSince).toFixed(0)}ms, hiddenBy=${diag.hiddenBy === "" ? "?" : diag.hiddenBy}`,
    );
  }
}

/* ── Scrollbar-flip forensics ──────────────────────────────────────────────
   A viewport width change of exactly the scrollbar width means the document
   gained or lost a page scrollbar, and every one of those reallocates the
   drawing buffer and all post-processing targets. On the showroom — which is
   `position: fixed` and must never scroll — it should be impossible.

   So when the canvas CSS width moves, this records the document's scroll
   geometry, the overflow that governs it, and the three elements sticking out
   furthest past the viewport, with their overflow in px. That names the
   culprit instead of leaving "something scrolls" as the conclusion. Rare
   event, so the DOM walk costs nothing in steady state. */

function overflowAudit(): string {
  const root = document.scrollingElement ?? document.documentElement;
  const scrollH = root.scrollHeight;
  const clientH = root.clientHeight;
  const bits = [
    `scrollHeight=${String(scrollH)} clientHeight=${String(clientH)}`,
    `overflowBy=${String(Math.max(0, scrollH - clientH))}px`,
    `showroomAttr=${String(document.body.hasAttribute("data-showroom"))}`,
    `htmlOverflow=${getComputedStyle(document.documentElement).overflow}`,
    `bodyOverflow=${getComputedStyle(document.body).overflow}`,
  ];
  if (scrollH > clientH) {
    const offenders: Array<{ sel: string; by: number }> = [];
    for (const el of document.body.querySelectorAll<HTMLElement>("*")) {
      const style = getComputedStyle(el);
      if (style.position === "fixed" || style.display === "none") continue;
      const by = Math.round(el.getBoundingClientRect().bottom - clientH);
      if (by > 0) {
        const id = el.id === "" ? "" : `#${el.id}`;
        const cls = el.className === "" ? "" : `.${String(el.className).split(" ")[0] ?? ""}`;
        offenders.push({ sel: `${el.tagName.toLowerCase()}${id}${cls}`, by });
      }
    }
    offenders.sort((a, b) => b.by - a.by);
    bits.push(
      `offenders=[${offenders
        .slice(0, 3)
        .map((o) => `${o.sel}+${String(o.by)}px`)
        .join(", ")}]`,
    );
  }
  return bits.join(" ");
}

/* ── DOM-side state sampling (4Hz, logged on CHANGE only) ──────────────────
   Everything the canvas cannot see about itself: its own CSS compositing
   state, the DOM poster the showroom cross-fades, and the hero plate's video
   element. Sampled rather than observed because `opacity` has no event; the
   250ms cadence bounds the forced style reads to four per second, and
   comparing a signature means a steady page logs nothing at all. */

let domSignature = "";
let videoSignature = "";
/** Canvas CSS-width changes — each one reallocates the drawing buffer. */
let scrollbarFlips = 0;

function sampleDom(): void {
  const stage = document.querySelector(".stage:not(.stage-flat)");
  const canvas = stage === null ? null : stage.querySelector("canvas");

  if (canvas !== null && stage !== null) {
    const cs = getComputedStyle(canvas);
    const ss = getComputedStyle(stage);
    const opacity = Number(cs.opacity) * Number(ss.opacity);
    /* The products page's stage VEIL (Gate 13) fades the stage on purpose
       while a sheet edge is at the device; stage opacity it explains is not
       a dropout. The engine writes in ≥1/64 steps, hence the tolerance. */
    const veil = (window as unknown as { __sections?: { veil?: number } }).__sections?.veil ?? 1;
    const veiled = veil < 1 && Math.abs(Number(ss.opacity) - veil) <= 1 / 64 + 0.001;
    const signature =
      `canvasOpacity=${opacity.toFixed(2)}${veiled ? ` veil=${veil.toFixed(2)}` : ""} ` +
      `visibility=${cs.visibility}/${ss.visibility} ` +
      `buffer=${String(canvas.width)}x${String(canvas.height)} ` +
      `css=${String(canvas.clientWidth)}x${String(canvas.clientHeight)} dpr=${String(window.devicePixelRatio)}`;
    if (signature !== domSignature) {
      const prevWidth = domSignature.match(/css=(\d+)x/)?.[1];
      domSignature = signature;
      logEvent("canvas", "css", signature);
      // A width change is the scrollbar appearing or disappearing: audit the
      // document's scroll geometry while the state is still live.
      const nextWidth = signature.match(/css=(\d+)x/)?.[1];
      // R3F's canvas starts at the HTML default 300x150 and grows to its real
      // size on first mount. That is one legitimate width change per session,
      // not a scrollbar, and counting it buried the real signal.
      const grewFromDefault = prevWidth === "300";
      if (
        prevWidth !== undefined &&
        nextWidth !== undefined &&
        prevWidth !== nextWidth &&
        !grewFromDefault
      ) {
        scrollbarFlips += 1;
        logEvent(
          "canvas",
          "widthFlip",
          `${prevWidth} -> ${nextWidth}px  ${overflowAudit()}`,
        );
      } else if (grewFromDefault) {
        logEvent("canvas", "firstSizing", `300 -> ${String(nextWidth)}px (not a flip)`);
      }
    }
    // The second dropout definition, checked here because this is where the
    // computed value is already in hand.
    const unexplained = veiled ? Number(cs.opacity) : opacity;
    if (unexplained < 1 || cs.visibility !== "visible" || ss.visibility !== "visible") {
      emitDropout("not-opaque", signature);
    } else if (dropoutOpen && lastRenderFrame >= 0) {
      dropoutOpen = false;
      logEvent("dropout", "recovered", "canvas opaque again");
    }
  }

  // DOM poster. The showroom's cross-fading <img> went with the showroom
  // (Gate 11) — the products page renders its posters only in the flat
  // (reduced-motion / no-WebGL) path, which stages no canvas at all. The
  // IN-CANVAS poster plane is a scene object, so its opacity arrives on
  // the `scene shape` line instead. Kept as a lookup so a future poster
  // layer reports here without re-plumbing the overlay.
  const poster = document.querySelector(".pp-flat-poster");
  const posterOpacity =
    poster === null ? "-" : Number(getComputedStyle(poster).opacity).toFixed(2);

  // Hero plate. The element does not exist yet (it arrives with the hero);
  // until then this reports absent and `plate.state` stays "none".
  const video = document.querySelector<HTMLVideoElement>(".hero-video video, video");
  const vs =
    video === null
      ? `video=absent plate=${plate.state} poster=${posterOpacity}`
      : `video src=${video.currentSrc.split("/").pop() ?? "?"} paused=${String(video.paused)} ` +
        `t=${video.currentTime.toFixed(2)} readyState=${String(video.readyState)} ` +
        `netState=${String(video.networkState)} ` +
        `err=${video.error === null ? "none" : String(video.error.code)} ` +
        `plate=${plate.state} poster=${posterOpacity}`;
  if (vs !== videoSignature) {
    videoSignature = vs;
    logEvent("video", "state", vs);
  }
}

/* ── Rendered frames per second (4Hz) ──────────────────────────────────────
   Distinct from the frame-TIME fps above: this counts three's actual
   render() calls, so a stalled loop reads 0 even while rAF keeps ticking. */

let fpsLastFrame = -1;
let fpsLastAt = 0;
let renderedFps = 0;

function sampleRenderedFps(now: number): void {
  if (fpsLastFrame >= 0 && now > fpsLastAt) {
    renderedFps = ((diag.renderFrame - fpsLastFrame) * 1000) / (now - fpsLastAt);
  }
  fpsLastFrame = diag.renderFrame;
  fpsLastAt = now;
}

/* ── Report ────────────────────────────────────────────────────────────── */

function buildReport(mode: "sweep" | "record"): string {
  const buckets = recording ?? [];
  const everything = newBucket("ALL", 0);
  for (const b of buckets) {
    everything.times.push(...b.times);
    everything.max = Math.max(everything.max, b.max);
    everything.longTasks += b.longTasks;
    everything.longTaskMs += b.longTaskMs;
    everything.gl.calls += b.gl.calls;
    everything.gl.triangles += b.gl.triangles;
    everything.gl.geometries += b.gl.geometries;
    everything.gl.textures += b.gl.textures;
    everything.gl.samples += b.gl.samples;
    b.js.forEach((span, label) => {
      const into = everything.js.get(label);
      if (into === undefined) everything.js.set(label, { ...span });
      else {
        into.calls += span.calls;
        into.total += span.total;
        into.max = Math.max(into.max, span.max);
      }
    });
  }

  const nav = navigator as Navigator & { deviceMemory?: number };
  return JSON.stringify(
    {
      capturedAt: new Date().toISOString(),
      mode,
      url: location.href,
      route: location.hash || "#/",
      theme: document.documentElement.dataset["theme"] ?? "light",
      locale: document.documentElement.lang,
      buildMode: import.meta.env.MODE,
      switches: activeSwitches(),
      sweep: mode === "sweep" ? { speedPxPerSec: FLAGS.speed, passes: FLAGS.passes } : null,
      viewport: {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollHeight: document.documentElement.scrollHeight,
      },
      env: {
        ...env,
        userAgent: navigator.userAgent,
        hardwareConcurrency: navigator.hardwareConcurrency,
        deviceMemoryGb: nav.deviceMemory ?? "unavailable",
      },
      diag: { ...diag },
      // Timeline SUMMARY only - the full event log is plain text behind
      // "Copy log", because 2000 events of JSON is neither readable nor
      // pasteable on a phone.
      dropouts,
      lastDropout,
      timelineEvents: ring.length,
      totals: summarize(everything),
      segments: buckets.map(summarize),
    },
    null,
    2,
  );
}

async function copyReport(): Promise<void> {
  if (lastReport === null) return;
  // Shares the phone-safe delivery chain with the timeline log (see
  // deliverText): on a plain-http LAN address there is no clipboard at all.
  await deliverText("nns-perf-report.json", lastReport);
}

/* ── Log export ────────────────────────────────────────────────────────────
   The timeline leaves as PLAIN TEXT, not inside the JSON report: it is read
   top-to-bottom by a human looking for what preceded a dropout, and 2000
   events of JSON is neither readable nor pasteable. The statistics report
   keeps its own shape and only gains the dropout summary. */

function buildLog(): string {
  const all = eventsInOrder();
  const t0 = all[0]?.t ?? 0;
  const head = [
    // FIRST LINE = build identity. Logs get captured on a laptop and a phone,
    // from dev and production builds, before and after a fix — without this
    // they are indistinguishable once they leave the device.
    `NNS timeline  build=${__GIT_COMMIT__}  hero_media=${__HERO_MEDIA_LABEL__}  mode=${import.meta.env.MODE}`,
    `captured     ${new Date().toISOString()}`,
    `url          ${location.href}`,
    `ua           ${navigator.userAgent}`,
    `viewport     ${String(window.innerWidth)}x${String(window.innerHeight)} dpr ${String(window.devicePixelRatio)}`,
    `theme/locale ${document.documentElement.dataset["theme"] ?? "light"} / ${document.documentElement.lang}`,
    `gpu          ${String(env["gpu"] ?? "unknown")}`,
    `switches     ${activeSwitches().join(", ") || "none (baseline)"}`,
    `loop         ${loopMode}`,
    `events       ${String(all.length)}${ringDropped === 0 ? "" : ` (+${String(ringDropped)} overwritten)`}`,
    `DROPOUTS     ${String(dropouts)}`,
    ``,
    `-- diag totals --`,
    `  ctxLost=${String(diag.ctxLost)} ctxRestored=${String(diag.ctxRestored)} canvasSwaps=${String(diag.canvasSwaps)}`,
    `  bufferResizes=${String(diag.bufferResizes)} cssResizes=${String(diag.cssResizes)} lastBuffer=${diag.lastBuffer}`,
    `  framesSkipped=${String(diag.framesSkipped)} longestSkipRun=${String(diag.longestSkipRun)}`,
    `  longFrames=${String(diag.longFrames)} maxFrameMs=${String(diag.maxFrameMs)}`,
    `  meshes visible=${String(diag.meshes)} mounted=${String(diag.meshesMounted)} hiddenBy=${diag.hiddenBy === "" ? "-" : diag.hiddenBy}`,
    `  visibleMeshDrops=${String(diag.visibleMeshDrops)} envRegens=${String(diag.envRegens)}`,
    `  scrollbarFlips=${String(scrollbarFlips)}  (canvas CSS width changes = drawing-buffer reallocations)`,
    `  gpu geometries=${String(diag.glGeometries)} textures=${String(diag.glTextures)}  (renderer.info.memory)`,
    ``,
  ];
  if (lastDropout !== null) head.push(`-- most recent dropout, with the 10 events before it --`, lastDropout, ``);
  head.push(`-- timeline (t = seconds since the first event) --`);
  return head.join("\n") + "\n" + all.map((e) => formatEvent(e, t0)).join("\n") + "\n";
}

/* ── Delivery ──────────────────────────────────────────────────────────────
   Getting text OFF a phone is the hard part of this whole feature. The app
   is reached over a plain-http LAN address during device testing, which is
   NOT a secure context, so `navigator.clipboard` does not exist there at
   all. The chain below ends in something that always works:

     1. clipboard  — desktop and any https origin.
     2. Web Share  — the iOS/Android path on plain http; hands the text to
        Notes, Mail, AirDrop, whatever the user has.
     3. textarea   — read-only and pre-selected, so one long-press → Copy.
     4. download   — a .txt via a Blob URL, for when even Share is refused.

   3 and 4 are offered TOGETHER, because by that point the user needs a
   choice rather than another automatic attempt. */

async function deliverText(filename: string, text: string): Promise<void> {
  if (window.isSecureContext && typeof navigator.clipboard !== "undefined") {
    try {
      await navigator.clipboard.writeText(text);
      flash("copied to clipboard");
      return;
    } catch {
      /* fall through — a blocked gesture or a denied permission */
    }
  }
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: filename, text });
      flash("shared");
      return;
    } catch (e) {
      // AbortError means the user dismissed the sheet on purpose: respect
      // that and stop rather than escalating to a textarea they did not ask
      // for. Anything else is a real failure and falls through.
      if (e instanceof DOMException && e.name === "AbortError") return;
    }
  }
  showTextFallback(filename, text);
}

let fallbackBox: HTMLDivElement | null = null;

function showTextFallback(filename: string, text: string): void {
  fallbackBox?.remove();

  const box = document.createElement("div");
  box.className = "perf-fallback";

  const area = document.createElement("textarea");
  area.readOnly = true;
  area.value = text;
  area.setAttribute("aria-label", filename);

  const row = document.createElement("div");
  row.className = "perf-hud-row";

  const download = document.createElement("button");
  download.type = "button";
  download.textContent = "Download .txt";
  download.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    // Revoke on the next task: revoking synchronously can race the download
    // on some engines.
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 0);
  });

  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Close";
  close.addEventListener("click", () => {
    box.remove();
    fallbackBox = null;
  });

  row.append(download, close);
  box.append(area, row);
  document.body.appendChild(box);
  fallbackBox = box;

  // Pre-selected so a long-press offers Copy immediately. iOS needs focus
  // before setSelectionRange has any effect.
  area.focus();
  area.setSelectionRange(0, area.value.length);
  flash("clipboard unavailable — long-press to copy, or download");
}
/* ── UI ────────────────────────────────────────────────────────────────── */

let readout: HTMLPreElement | null = null;
let notice: HTMLSpanElement | null = null;
let hudEl: HTMLDivElement | null = null;
let chipEl: HTMLButtonElement | null = null;

function flash(message: string): void {
  if (notice === null) return;
  notice.textContent = message;
  window.setTimeout(() => {
    if (notice !== null) notice.textContent = "";
  }, 4000);
}

const CSS = `
.perf-hud {
  position: fixed; z-index: 2147483647; bottom: 12px; inset-inline-start: 12px;
  width: 310px; max-height: calc(100vh - 24px); overflow: auto;
  background: #0a0f12; color: #d7e6e2; border: 1px solid #2c4a52;
  border-radius: 8px; padding: 9px 11px;
  font: 11px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  direction: ltr; text-align: left; white-space: pre;
  contain: layout style paint;
}
.perf-hud[hidden] { display: none; }
.perf-hud pre { margin: 0; font: inherit; white-space: pre-wrap; }
.perf-hud-row { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
.perf-hud button {
  flex: 1 1 auto; font: inherit; cursor: pointer; padding: 4px 6px;
  background: #16333c; color: #d7e6e2; border: 1px solid #2c4a52; border-radius: 5px;
}
.perf-hud button:hover { background: #1e4450; }
.perf-hud-note { display: block; margin-top: 6px; color: #7fe3ac; min-height: 1.45em; }
/* A dropout is the thing this panel exists to catch - make it unmissable
   without animating anything (the HUD must not be a term in its own
   measurement). */
.perf-hud[data-dropout="1"] { border-color: #e2554f; box-shadow: 0 0 0 1px #e2554f; }

/* The collapse chip. Parked mid-edge: on a phone the app owns top-start
   (brand), top-end (toggles) and bottom-centre (tab bar). */
.perf-chip {
  position: fixed; z-index: 2147483647; inset-inline-end: 6px; top: 50%;
  translate: 0 -50%;
  font: 10px/1 ui-monospace, Menlo, Consolas, monospace;
  padding: 7px 5px; writing-mode: vertical-rl;
  background: #16333c; color: #d7e6e2; border: 1px solid #2c4a52;
  border-radius: 5px; cursor: pointer;
}
.perf-chip[data-dropout="1"] { background: #e2554f; color: #0a0f12; }

/* Copy fallback sheet (no clipboard on a plain-http LAN origin). */
.perf-fallback {
  position: fixed; z-index: 2147483647; inset: 8px;
  display: flex; flex-direction: column; gap: 6px;
  background: #0a0f12; border: 1px solid #2c4a52; border-radius: 8px; padding: 10px;
}
.perf-fallback textarea {
  flex: 1 1 auto; width: 100%; resize: none;
  background: #060c0e; color: #d7e6e2; border: 1px solid #2c4a52; border-radius: 5px;
  font: 10px/1.4 ui-monospace, Menlo, Consolas, monospace;
  direction: ltr; text-align: left;
}
.perf-fallback button {
  flex: 1 1 auto; font: 11px/1.4 ui-monospace, Menlo, Consolas, monospace; cursor: pointer;
  padding: 9px 6px; background: #16333c; color: #d7e6e2;
  border: 1px solid #2c4a52; border-radius: 5px;
}

/* Phones: full-width panel, smaller type, bounded height, and touch-sized
   buttons. Verified at 390px. */
@media (max-width: 520px) {
  .perf-hud {
    width: auto; inset-inline: 8px; bottom: 8px; max-height: 58svh;
    font-size: 10px; line-height: 1.4; padding: 8px 9px;
  }
  .perf-hud button { padding: 9px 6px; }
}
`;

/** A/B overrides. Injected here so the production stylesheet carries none
 *  of this: the switches cost a normal visitor nothing at all. */
function overrideCss(): string {
  let css = "";
  if (FLAGS.nobackdrop) {
    // 11 of the 12 backdrop-filter rules read these two custom properties;
    // .eyebrow is the one literal and needs naming.
    css += `:root, :root[data-theme="dark"] {
      --tile-backdrop: none !important; --panel-backdrop: none !important; }
      .eyebrow { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }\n`;
  }
  if (FLAGS.noblend) {
    css += `:root, :root[data-theme="dark"] { --scan-blend: normal !important; }\n`;
  }
  if (FLAGS.nodom) {
    // visibility, NOT display: the page must keep its height so the scroll
    // track is identical and the sweep stays comparable.
    css += `main, .hud, .site-nav, .hud-brand, .theme-toggle, .lang-toggle {
      visibility: hidden !important; }\n`;
  }
  return css;
}

/** The newest `n` events, newest last - the HUD's scrolling tail. */
function timelineTail(n: number): string {
  const all = eventsInOrder();
  const slice = all.slice(Math.max(0, all.length - n));
  if (slice.length === 0) return "  (no events yet)";
  const t0 = slice[0]?.t ?? 0;
  return slice.map((e) => "  " + formatEvent(e, t0).slice(0, 96)).join("\n");
}

function render(): void {
  // The dropout flag is written even while the panel is collapsed - that is
  // the whole point on a phone, where the HUD starts closed.
  const flagged = dropouts > 0 ? "1" : "0";
  if (hudEl !== null) hudEl.dataset["dropout"] = flagged;
  if (chipEl !== null) chipEl.dataset["dropout"] = flagged;
  if (readout === null || !panelVisible) return;
  const n = live.times.length;
  const sorted = [...live.times].sort((a, b) => a - b);
  const mean = n === 0 ? 0 : live.times.reduce((a, v) => a + v, 0) / n;
  const s = live.gl.samples;

  const windowFrames = Math.max(1, liveFrames);
  const jsLines = [...live.js.entries()]
    .map(([label, span]) => ({
      label,
      ms: span.total / windowFrames,
      per: span.calls / windowFrames,
    }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 9)
    .map((x) => `  ${x.label.padEnd(17)}${x.ms.toFixed(3)}ms  x${x.per.toFixed(1)}`)
    .join("\n");

  const switches = activeSwitches();
  const status = sweeping
    ? `SWEEP pass ${String(sweep?.pass ?? 0)}/${String(FLAGS.passes)}  ${String(current?.label ?? "")}`
    : recording !== null
      ? `RECORDING  ${String(recording.length)} seg  ${String(current?.times.length ?? 0)} frames`
      : lastReport !== null
        ? `DONE  ${String(reportSegments)} segments  -  Copy JSON ready`
        : "idle";

  readout.textContent = [
    `PERF  ${location.hash || "#/"}  ${document.documentElement.dataset["theme"] ?? "light"}  ${import.meta.env.MODE}`,
    `${status}`,
    ``,
    `fps ${(mean === 0 ? 0 : 1000 / mean).toFixed(1).padStart(5)}   frame ${mean.toFixed(1)}ms`,
    `rendered ${renderedFps.toFixed(1).padStart(5)}/s  (three render() calls, 4Hz sample)`,
    `p50 ${percentile(sorted, 50).toFixed(1)}  p95 ${percentile(sorted, 95).toFixed(1)}  max ${live.max.toFixed(1)}`,
    `>16.7 ${n === 0 ? "0" : String(Math.round((live.times.filter((t) => t > 16.7).length / n) * 100))}%` +
      `  >33 ${n === 0 ? "0" : String(Math.round((live.times.filter((t) => t > 33.4).length / n) * 100))}%` +
      `  >50 ${n === 0 ? "0" : String(Math.round((live.times.filter((t) => t > 50).length / n) * 100))}%`,
    `longtask ${String(live.longTasks)} (${live.longTaskMs.toFixed(0)}ms) since load`,
    strip.join(""),
    ``,
    `-- renderer (per frame) --`,
    s === 0
      ? `  no canvas`
      : `  calls ${String(Math.round(live.gl.calls / s))}  tris ${String(Math.round(live.gl.triangles / s))}` +
        `\n  geo ${String(Math.round(live.gl.geometries / s))}  tex ${String(Math.round(live.gl.textures / s))}`,
    `  ${String(env["backingStore"] ?? "?")} @ dpr ${String(env["rendererDpr"] ?? "?")} = ${String(env["megapixelsPerFrame"] ?? "?")} Mpx`,
    `  aa=${String(env["contextAntialias"] ?? "?")} shadows=${String(env["shadowMapEnabled"] ?? "?")}`,
    `  ${String(env["gpu"] ?? "gpu: pending")}`.slice(0, 70),
    ``,
    `-- js per frame (top 9) --`,
    jsLines === "" ? "  nothing instrumented yet" : jsLines,
    ``,
    ``,
    `-- diag (blank-canvas watch) --`,
    `  ctx lost/restored ${String(diag.ctxLost)}/${String(diag.ctxRestored)}` +
      `   canvasSwap ${String(diag.canvasSwaps)}`,
    `  frames NOT redrawn ${String(diag.framesSkipped)} (run ${String(diag.longestSkipRun)})`,
    `  long frames ${String(diag.longFrames)} max ${String(diag.maxFrameMs)}ms`,
    `  meshes vis/mounted ${String(diag.meshes)}/${String(diag.meshesMounted)}` +
      `${diag.hiddenBy === "" ? "" : ` hiddenBy=${diag.hiddenBy}`}`,
    `  visibleMeshDrops ${String(diag.visibleMeshDrops)}  widthFlips ${String(scrollbarFlips)}`,
    `  gpu geo/tex ${String(diag.glGeometries)}/${String(diag.glTextures)}`,
    `  resize buf/css ${String(diag.bufferResizes)}/${String(diag.cssResizes)}  ${diag.lastBuffer}`,
    `  glb load/clear ${String(diag.glbLoads)}/${String(diag.glbClears)}` +
      `${diag.lastClear === "" ? "" : ` (${diag.lastClear})`}`,
    `  envRegens ${String(diag.envRegens)}`,
    ``,
    `-- timeline --`,
    `  ${String(ring.length)} events${ringDropped === 0 ? "" : ` (+${String(ringDropped)} dropped)`}` +
      `   loop=${loopMode}   DROPOUTS ${String(dropouts)}`,
    lastDropout === null ? "  no dropout yet" : `  last: ${lastDropout.split("\n")[0] ?? ""}`,
    timelineTail(8),
    ``,
    `switches: ${switches.length === 0 ? "none (baseline)" : switches.join(", ")}`,
    `[p] hide panel`,
  ].join("\n");
}

function mountUi(): void {
  const style = document.createElement("style");
  style.textContent = CSS + overrideCss();
  document.head.appendChild(style);

  const hud = document.createElement("div");
  hud.className = "perf-hud";
  hud.hidden = !panelVisible;
  hudEl = hud;

  readout = document.createElement("pre");
  hud.appendChild(readout);

  const row = document.createElement("div");
  row.className = "perf-hud-row";

  const sweepButton = document.createElement("button");
  sweepButton.type = "button";
  sweepButton.textContent = "Sweep";
  sweepButton.addEventListener("click", startSweep);

  const recordButton = document.createElement("button");
  recordButton.type = "button";
  recordButton.textContent = "Record";
  recordButton.addEventListener("click", () => {
    if (sweeping) {
      flash("sweep in progress - wait for it to finish");
      return;
    }
    if (recording === null) {
      startRecord();
      recordButton.textContent = "Stop";
    } else {
      stopRecord();
      recordButton.textContent = "Record";
    }
  });

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.textContent = "Copy JSON";
  copyButton.addEventListener("click", () => {
    if (lastReport === null) flash("nothing captured yet — Sweep or Record first");
    else void copyReport();
  });

  const logButton = document.createElement("button");
  logButton.type = "button";
  logButton.textContent = "Copy log";
  logButton.addEventListener("click", () => {
    void deliverText("nns-timeline.txt", buildLog());
  });

  row.append(sweepButton, recordButton, copyButton, logButton);
  hud.appendChild(row);

  notice = document.createElement("span");
  notice.className = "perf-hud-note";
  hud.appendChild(notice);

  document.body.appendChild(hud);

  /* Tap target for the panel, since a phone has no "p" key. Always present:
     it is 20px wide and costs a desktop user nothing. */
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "perf-chip";
  chip.textContent = "PERF";
  chip.setAttribute("aria-label", "Toggle the performance panel");
  chip.addEventListener("click", () => {
    panelVisible = !panelVisible;
    hud.hidden = !panelVisible;
  });
  document.body.appendChild(chip);
  chipEl = chip;

  window.addEventListener("keydown", (e) => {
    if (e.key !== "p" || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    // Never swallow the key while the visitor is typing in a form.
    if (target !== null && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    panelVisible = !panelVisible;
    hud.hidden = !panelVisible;
  });
}

/* ── DOM-side diagnostics ──────────────────────────────────────────────
   The canvas-side counters live in GlProbe; these are the ones only the
   DOM can see — the <canvas> element being replaced, its CSS box being
   resized, and the context lifecycle as the element reports it. */

function observeCanvas(): void {
  const stage = document.querySelector(".stage");
  if (stage === null) {
    // The stage mounts with React; retry until it exists.
    window.setTimeout(observeCanvas, 400);
    return;
  }
  let canvas = stage.querySelector("canvas");
  let cssBox = "";

  // NOTE: the context lifecycle is counted by ContextLossGuard inside the
  // canvas, not here — it is present whether or not this chunk loaded, and
  // counting in both places double-reported every event.
  new MutationObserver(() => {
    const now = stage.querySelector("canvas");
    if (now !== canvas) {
      canvas = now;
      bumpDiag("canvasSwaps");
      logEvent("canvas", "element:swap", now === null ? "removed" : "replaced");
    }
  }).observe(stage, { childList: true, subtree: true });

  new ResizeObserver((entries) => {
    const e = entries[0];
    if (e === undefined) return;
    const box = `${String(Math.round(e.contentRect.width))}x${String(Math.round(e.contentRect.height))}`;
    if (cssBox !== "" && box !== cssBox) {
      bumpDiag("cssResizes");
      logEvent("canvas", "cssResize", cssBox + " -> " + box);
    }
    cssBox = box;
  }).observe(stage);
}

/* ── Entry ─────────────────────────────────────────────────────────────── */

let mounted = false;

export function mount(): void {
  if (mounted || !FLAGS.on) return;
  mounted = true;

  setSink(sink);
  // Draining the pre-sink queue here is what preserves the events that
  // happened before this chunk resolved - canvas creation, the first clear,
  // the first route - which are exactly the ones a startup flicker needs.
  setTimelineSink({
    event: (e) => {
      pushEvent(e);
      // The dropout detector has to know when the loop is parked on purpose.
      if (e.cat === "loop" && e.label === "frameloop") {
        const next = e.data.split(" ")[0] ?? "unknown";
        // Returning from a PARKED route: three drew nothing for the whole
        // time the loop was on demand, and that is correct behaviour. The
        // stall clock has to restart HERE, or the first tick after re-arming
        // reports the entire parked period as one long dropout (measured:
        // a 1166ms phantom marker on every support -> home navigation).
        if (next === "always" && loopMode !== "always") lastAdvanceAt = performance.now();
        loopMode = next;
      }
    },
  });
  observeLongTasks();
  observeCanvas();
  mountUi();
  requestAnimationFrame(tick);
  window.setInterval(() => {
    const now = performance.now();
    sampleRenderedFps(now);
    sampleDom();
    render();
  }, 250);

  /* AUDIT HOOK (?perf=1 only, like window.__measure in ./measure): lets the
     headless timeline check inject a dropout and read the log back without
     screen-scraping the HUD. Absent from a normal visitor's page because
     this whole chunk is. */
  (
    window as unknown as { __timeline?: Record<string, unknown> }
  ).__timeline = {
    log: (cat: string, label: string, data?: string) => {
      logEvent(cat as Parameters<typeof logEvent>[0], label, data);
    },
    inject: (kind: string, detail: string) => {
      // Clear any open dropout first, so an injected one is never swallowed
      // by the de-duplication that stops a single stall logging every frame.
      dropoutOpen = false;
      emitDropout(kind, detail);
    },
    stats: () => ({
      events: ring.length,
      dropped: ringDropped,
      dropouts,
      lastDropout,
      loopMode,
      scrollbarFlips,
      visibleMeshDrops: diag.visibleMeshDrops,
      meshes: diag.meshes,
      meshesMounted: diag.meshesMounted,
      hiddenBy: diag.hiddenBy,
      glbClears: diag.glbClears,
      canvasSwaps: diag.canvasSwaps,
      ctxLost: diag.ctxLost,
      ctxRestored: diag.ctxRestored,
      glGeometries: diag.glGeometries,
      glTextures: diag.glTextures,
      glbLoads: diag.glbLoads,
      build: __GIT_COMMIT__,
    }),
    /** Count matching event lines — the repro harness asserts on these. */
    count: (pattern: string) => {
      const re = new RegExp(pattern);
      return eventsInOrder().filter((e) => re.test(`${e.cat} ${e.label} ${e.data}`)).length;
    },
    log_text: () => buildLog(),
  };

  if (FLAGS.sweep) {
    // Let fonts, the first GLB and the idle-deferred terrain build land
    // before measuring, or pass 1 just measures page startup.
    window.setTimeout(startSweep, 2500);
  }
}
