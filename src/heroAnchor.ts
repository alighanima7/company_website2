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
  /** Bottom of the band's copy, as a fraction of the VIEWPORT height —
   *  measured, not assumed. The emblem is fitted BELOW it, so "the headline
   *  never overlaps the logo" is a structural property rather than a tuned
   *  constant. It has to be measured because the two locales do not wrap the
   *  same: the English heading takes three lines on a phone where the Arabic
   *  takes two, and one pair of fractions cannot serve both. */
  copyBottom: number;
  /** Installed by HeroPlate: re-evaluates whether the video should be
   *  playing. The band observer calls it so the decoder stops the moment the
   *  hero leaves the viewport. */
  syncVideo: (() => void) | null;
} = {
  plateOpacity: 1,
  visible: true,
  phase: 0,
  mode: "css",
  copyBottom: 0.3,
  syncVideo: null,
};

/* The plate's opacity is decided by the Home scroll (HomePage) but written to
   the DOM by the layer that owns the element (HeroPlate), which also owns the
   hide/pause ORDERING. One publisher, one writer, one listener. */
let plateSink: ((value: number) => void) | null = null;

export function setPlateOpacitySink(fn: ((value: number) => void) | null): void {
  plateSink = fn;
}

export function writePlateOpacity(value: number): void {
  const v = value < 0 ? 0 : value > 1 ? 1 : value;
  heroBand.plateOpacity = v;
  plateSink?.(v);
}

/** Reset on leaving Home, so a later visit starts from the top of the film
 *  rather than inheriting the last scroll's state. */
export function resetHeroBand(): void {
  heroBand.plateOpacity = 1;
  heroBand.visible = true;
  heroBand.phase = 0;
  heroBand.mode = "css";
  heroBand.copyBottom = 0.3;
  heroBand.syncVideo = null;
}
