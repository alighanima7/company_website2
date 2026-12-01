/**
 * The Home hero's geometry and state — the one place the clip's framing is
 * encoded, and the one signal the DOM and the canvas share.
 *
 * Deliberately free of any `three` import: this module is reached from the
 * main bundle (HomePage) as well as from the 3D chunk (HeroLogo3D, Stage), and
 * a runtime `import * as THREE` here would drag the three chunk into the shell
 * — the trap already documented on `GlowBlending` in src/theme.ts. The
 * projection helper therefore takes plain numbers and returns plain offsets;
 * the caller applies them with its own vectors.
 */

/* ── The clip's framing ───────────────────────────────────────────────────
   Measured by fitting the holographic platform's rim ellipse frame by frame:
   for an ellipse, the WIDEST row of rim pixels IS the horizontal diameter, so
   that row gives the centre and its half-width gives the radius.

   Re-measure whenever the clip is replaced:  npm run video -- --measure
   prints this block ready to paste. Nothing else encodes the framing. */
export const PLATFORM = {
  /** Platform centre X, as a fraction of VIDEO width. Static across the clip
   *  (48.30%–48.42% measured, i.e. a hair left of centre). */
  fx: 0.484,
  /** Centre Y at the first frame → the last. The camera dollies in, so the
   *  platform slides down and grows; anchoring to a single Y would let the
   *  logo drift ~40px off the platform on a 900px band over each pass. */
  fyStart: 0.7667,
  fyEnd: 0.8104,
  /** Rim radius X over the same span, as a fraction of VIDEO width. */
  rxStart: 0.1815,
  rxEnd: 0.2196,
  /** Forward-pass duration (s). The shipped loop ping-pongs, so one full
   *  cycle is twice this and the phase runs as a triangle over it. */
  forwardSeconds: 4.0417,
  /** Intrinsic size of the shipped clip, for the cover-crop maths. */
  videoWidth: 854,
  videoHeight: 480,
} as const;

/** Mid-clip anchor — what `object-position` pins, and the resting value when
 *  no video is playing (CSS plate, poster-only, reduced motion). */
export const ANCHOR_X = PLATFORM.fx;
export const ANCHOR_Y = (PLATFORM.fyStart + PLATFORM.fyEnd) / 2;
export const ANCHOR_RX = (PLATFORM.rxStart + PLATFORM.rxEnd) / 2;

/**
 * Triangle phase over the ping-pong loop: 0 at the clip's first frame, 1 at
 * its last, back to 0. `currentTime` may be any point in the doubled loop.
 */
export function loopPhase(currentTime: number): number {
  const t = currentTime / PLATFORM.forwardSeconds;
  const u = 1 - Math.abs(1 - (t % 2));
  return u < 0 ? 0 : u > 1 ? 1 : u;
}

/** Where the platform centre sits, as a fraction of the BAND, at phase `u`.
 *
 *  Both axes are constant across viewport aspect because the band pins
 *  `object-position: <fx> <fy>`: under `object-fit: cover` the point at
 *  fraction p of the image lands at `(1 - D/B)·p + f·(D/B)` of the box, which
 *  collapses to `f` exactly when `p === f`, on whichever axis is cropped —
 *  and the uncropped axis is `f` trivially. So the anchor is aspect-free and
 *  the phone-portrait case (where cover shows only ~26% of the clip's width)
 *  needs no special handling. */
export function platformAt(u: number): { x: number; y: number; rx: number } {
  return {
    x: PLATFORM.fx,
    y: PLATFORM.fyStart + (PLATFORM.fyEnd - PLATFORM.fyStart) * u,
    rx: PLATFORM.rxStart + (PLATFORM.rxEnd - PLATFORM.rxStart) * u,
  };
}

/**
 * Project a BAND fraction onto the camera's own basis at distance `d`.
 *
 * Returns the offsets to add to `camPos + forward·d`, along the camera's right
 * and up vectors. Screen-space by construction, so it is invariant to the
 * rig's lateral truck and to pointer parallax — which is exactly right here:
 * the video plate is flat and does not parallax, so a logo that did would
 * slide off the platform.
 */
export function bandToCamera(
  bandX: number,
  bandY: number,
  fovDeg: number,
  aspect: number,
  d: number,
): { right: number; up: number } {
  const halfH = Math.tan((fovDeg * Math.PI) / 360) * d;
  const halfW = halfH * aspect;
  return {
    right: (2 * bandX - 1) * halfW,
    up: (1 - 2 * bandY) * halfH,
  };
}

/* ── Plate mode ───────────────────────────────────────────────────────────
   The hero composites a CSS plate, then a poster, then the video. Which layer
   is live is DOM-side state the canvas cannot see, so it is published here and
   read by the ?perf=1 timeline. */

export type PlateMode = "css" | "poster" | "video";

/* ── Coarse-pointer plate-only switch ─────────────────────────────────────
   DEFAULT OFF: touch devices get the video like everyone else.

   Turn it ON to serve the CSS plate alone (no <video> element, no media
   request) on coarse pointers — the escape hatch if phone logs show the
   decoder and WebGL contending badly. Two ways to flip it:

     · permanently — set COARSE_PLATE_ONLY to true below and rebuild;
     · for one session — `?hero=plate` in the URL (and `?hero=video` to force
       the video back on even when the constant is true).

   The query form is parsed here rather than through src/perf/probe.ts because
   it must work WITHOUT ?perf=1: it is a product switch, not a measurement
   switch. One substring scan on a cold path. */
export const COARSE_PLATE_ONLY = false;

function heroOverride(): "plate" | "video" | null {
  if (typeof window === "undefined") return null;
  if (!window.location.search.includes("hero")) return null;
  const v = new URLSearchParams(window.location.search).get("hero");
  return v === "plate" || v === "video" ? v : null;
}

/** Whether this visit should mount the video at all. */
export function heroWantsVideo(coarsePointer: boolean): boolean {
  const override = heroOverride();
  if (override !== null) return override === "video";
  return !(COARSE_PLATE_ONLY && coarsePointer);
}

/* ── The band signal ──────────────────────────────────────────────────────
   One mutable snapshot shared by the DOM side (video play/pause, plate fade)
   and the canvas side (clear alpha, the logo's render gate). A plain object,
   not a store: the canvas reads it once per frame and must never touch
   matchMedia or React state on that path — the same contract `viewport` and
   `motionState` already use.

     · `plateOpacity` — the plate's own fade, driven by the Home scroll. It is
       ALSO what decides the canvas's clear alpha: the canvas may only be
       transparent while there is something behind it to show. Once the plate
       has faded, the clear returns to the theme's opaque colour so Act 2
       renders exactly as it always has.
     · `visible` — the band's IntersectionObserver. Gates the video's decoder
       and the logo's per-frame work.
     · `phase` — the loop phase (0→1→0), from the video clock when it is
       playing and frozen at its last value when it is not, so resuming never
       snaps the anchor. */
export const heroBand: {
  plateOpacity: number;
  visible: boolean;
  phase: number;
  mode: PlateMode;
  /** How far the band has scrolled away, 0 → 1 across its own height.
   *  Moves the plate and the emblem's anchor by the SAME amount, from the
   *  same rAF read, so the emblem cannot slide off the platform. */
  release: number;
  /** Bottom of the band's copy, as a fraction of the VIEWPORT height —
   *  measured, not assumed. The emblem is fitted BELOW it, so "the headline
   *  never overlaps the logo" is a structural property rather than a tuned
   *  constant. It has to be measured because the two locales do not wrap the
   *  same: the English heading takes three lines on a phone where the Arabic
   *  takes two, and one pair of fractions cannot serve both. */
  copyBottom: number;
  /** Bottom of the page chrome that sits OVER the band's top — the nav
   *  pill, the brand lockup, the toggles — as a fraction of the band,
   *  measured the same way `copyBottom` is. The copy is placed below it.
   *
   *  It has to be measured rather than assumed: the chrome's height is a
   *  near-constant ~73 CSS px (the pill is `top: 20px`), while the old
   *  `clamp(40px, 6lvh, 72px)` padding SHRANK with the viewport — so the
   *  shorter the screen the deeper the heading sat inside the nav (measured
   *  8px of overlap at 1920x1080, 27px at 1366x768). */
  chromeBottom: number;
  /** The emblem's projected box in CSS px, published by HeroLogo3D so the
   *  DOM rotate surface can cover exactly the mark and nothing else. */
  hit: { x: number; y: number; w: number; h: number };
  /** Installed by HeroPlate: re-evaluates whether the video should be
   *  playing. The band observer calls it so the decoder stops the moment the
   *  hero leaves the viewport. */
  syncVideo: (() => void) | null;
} = {
  plateOpacity: 1,
  visible: true,
  phase: 0,
  mode: "css",
  release: 0,
  copyBottom: 0.3,
  chromeBottom: 0.09,
  hit: { x: 0, y: 0, w: 0, h: 0 },
  syncVideo: null,
};

/* ── The view the visitor controls ───────────────────────────────────────
   Same shape and the same tuning as `showroomState` (src/showroom.ts): the
   hero's emblem is rotated by drag exactly like the products in the
   showroom, so the numbers are copied from there rather than re-invented —
   0.0075 rad per CSS px, velocity smoothed 0.7/0.3, inertia decaying at
   exp(-3.2·dt), and the view easing home after 4s of stillness.

   Plain mutable fields on purpose: the pointer handlers write them and
   `HeroLogo3D` reads them in `useFrame`. No React state in the hot path.

   What is deliberately NOT copied from the showroom: zoom (the hero has
   none), a free 360° yaw (capped, see HERO_MAX_YAW) and a ±60° pitch (the
   hero's is ±6°, enough to feel alive without lifting the mark off its
   platform or turning the slab edge-on). */
export const heroView: {
  yaw: number;
  pitch: number;
  yawV: number;
  pitchV: number;
  dragging: boolean;
  /** performance.now() of the last interaction — the idle return and the
   *  idle sway both wait on it. */
  lastInteract: number;
} = {
  yaw: 0,
  pitch: 0,
  yawV: 0,
  pitchV: 0,
  dragging: false,
  lastInteract: 0,
};

/** Yaw limit, radians (±60°). The mark is a layered slab 1.520 wide by
 *  0.762 deep, so its silhouette never collapses to an edge — it peaks at
 *  112% of head-on near 27° and is still 93% at 60° — but past that the
 *  four concentric ribbons start stacking into one another. */
export const HERO_MAX_YAW = Math.PI / 3;
/** Pitch limit, radians (±6°). */
export const HERO_MAX_PITCH = 0.1047;
/** Seconds of stillness before the view eases home (matches the showroom). */
export const HERO_IDLE_RETURN_S = 4;
/** Radians of yaw per CSS pixel of drag (matches the showroom). */
export const HERO_ROT_PER_PX = 0.0075;
export const HERO_PITCH_PER_PX = 0.006;

/** One-finger rotate, mirroring the showroom's `dragRotate`. */
export function heroDragRotate(dx: number, dy: number): void {
  heroView.yaw += dx * HERO_ROT_PER_PX;
  heroView.pitch += dy * HERO_PITCH_PER_PX;
  heroView.lastInteract = performance.now();
}

export function heroBeginDrag(): void {
  heroView.dragging = true;
  heroView.yawV = 0;
  heroView.pitchV = 0;
  heroView.lastInteract = performance.now();
}

/** `keepVelocity` is false for a CANCELLED gesture — `pointercancel` is how
 *  the browser tells us it took the touch for a vertical scroll, and a
 *  flick that became a page scroll must not also spin the emblem. */
export function heroEndDrag(yawVelocity: number, keepVelocity: boolean): void {
  heroView.dragging = false;
  heroView.yawV = keepVelocity ? yawVelocity : 0;
  heroView.lastInteract = performance.now();
}

export function resetHeroView(): void {
  heroView.yaw = 0;
  heroView.pitch = 0;
  heroView.yawV = 0;
  heroView.pitchV = 0;
  heroView.dragging = false;
  heroView.lastInteract = 0;
}

/* The plate's pose is decided by the runway (attachHeroScroll, below) but
   written to the DOM by the layer that owns the element (HeroPlate), which
   also owns the hide/pause ORDERING. One publisher, one writer, one listener.

   It carries BOTH opacity and translate: the release slides the plate off the
   top rather than cross-fading it, and the fallback path (reduced motion, or
   if the slide ever has to go) uses the opacity instead. */
export interface PlatePose {
  readonly opacity: number;
  /** CSS pixels, negative = up. */
  readonly translateY: number;
}

let plateSink: ((pose: PlatePose) => void) | null = null;

export function setPlateSink(fn: ((pose: PlatePose) => void) | null): void {
  plateSink = fn;
}

export function writePlate(pose: PlatePose): void {
  heroBand.plateOpacity = pose.opacity;
  plateSink?.(pose);
}

/** Reset on leaving Home, so a later visit starts from the top of the film
 *  rather than inheriting the last scroll's state. */
export function resetHeroBand(): void {
  heroBand.plateOpacity = 1;
  heroBand.visible = true;
  heroBand.phase = 0;
  heroBand.mode = "css";
  heroBand.release = 0;
  heroBand.copyBottom = 0.3;
  heroBand.chromeBottom = 0.09;
  heroBand.hit = { x: 0, y: 0, w: 0, h: 0 };
  heroBand.syncVideo = null;
  resetHeroView();
}

/* ── The band's scroll ───────────────────────────────────────────────────
   One passive scroll listener that only raises a flag, and one rAF that
   does all the reading and writing. That shape matters twice over:

     · a scroll burst costs ONE layout read per frame, not one per event;
     · the plate's transform and the emblem's anchor are computed from the
       SAME scroll value in the SAME frame, so they move together. They may
       both trail the OS scroll by a frame, but they cannot trail EACH
       OTHER — the only thing that would let the emblem slide off the
       platform. (This is why the plate is not handed to a CSS
       scroll-timeline: that would put it on the compositor's clock while
       the emblem stayed on rAF, and in Chrome they would visibly diverge.)

   `release` now runs over the BAND's own height rather than a pinned
   runway's, which makes `translateY` exactly `-scrollY`: the fixed plate
   tracks the document one-for-one and reads as a normal block scrolling
   away. The rAF is still load-bearing even so — the emblem lives in a
   fixed canvas and can only be moved by JS.

   Progress comes from the BAND's own rect, never from window.innerHeight,
   so an iOS toolbar changing the visual viewport cannot move it. */

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function attachHeroScroll(
  band: HTMLElement,
  cue: HTMLElement | null,
): () => void {
  let frame = 0;
  let stopped = false;
  let paintedCue = -1;

  const tick = (): void => {
    frame = 0;
    if (stopped) return;
    const bandPx = Math.max(1, band.offsetHeight);
    const travelled = -band.getBoundingClientRect().top;
    const release = clamp01(travelled / bandPx);
    heroBand.release = release;
    writePlate({ opacity: 1, translateY: -release * bandPx });

    /* The cue is painted from this tick rather than from a rAF of its own:
       it is a pure function of the same scroll read, and a second always-on
       rAF would burn a frame callback on Home even while nothing scrolls.
       It dies over the first ~14% of the band — "scroll to explore" has
       been answered the moment the page moves. */
    if (cue !== null) {
      const o = clamp01(1 - release * 7);
      if (paintedCue !== o) {
        paintedCue = o;
        cue.style.opacity = String(o);
      }
    }
  };

  const request = (): void => {
    if (frame === 0 && !stopped) frame = requestAnimationFrame(tick);
  };

  tick();
  window.addEventListener("scroll", request, { passive: true });
  window.addEventListener("resize", request);
  return () => {
    stopped = true;
    if (frame !== 0) cancelAnimationFrame(frame);
    window.removeEventListener("scroll", request);
    window.removeEventListener("resize", request);
  };
}

