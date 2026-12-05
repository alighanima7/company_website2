import { dampK, motionState } from "./motion";
import { PERF } from "./perf/probe";
import { viewport } from "./responsive";

/**
 * The products page's scrub — the one input every staged scene reads.
 *
 * Since Gate 11 it is fed by the section engine (src/productSections.ts):
 * `#/products` is ONE long page, and the ACTIVE SLICE's local 0→1 progress
 * lands in `target`. The scenes are unchanged by that and know nothing
 * about sections:
 *
 *  · `target` — raw progress across the active slice. 0 = assembled /
 *    un-turned, 1 = fully exploded / fully turned.
 *  · `current` — the frame-damped copy the 3D side reads; the scene (or
 *    PairStage's coordinator, for two synced mounts) damps it once per
 *    frame with the shared dt-normalized law, so scrolling back retraces
 *    the exact same curve.
 *  · `driven` — whether a slice is staging anything right now. Scenes use
 *    it to damp their idle motion while the scroll is the deliberate one;
 *    reduced motion never drives it (the page renders no runways).
 */

/**
 * THE PRODUCTS PAGE'S LENGTHS — the one tuning block (Gate 11).
 *
 * All in **lvh**, never svh/vh: the LARGE viewport is constant for the
 * page's life, so an iOS toolbar sliding cannot change a section's travel
 * mid-scroll (the Gate 9 lesson — and the page px-SNAPS these at measure
 * time, because fractional lvh once put a threshold half a pixel out of
 * reach).
 *
 * Each pinned section = `pin` (the sticky band, one viewport) + one
 * runway slice per staged product/band. Shipped first pass ≈ 10.5
 * viewports on desktop, ≈ 9.7 on a phone; raise or lower any number here
 * and nothing else needs to change.
 */
export const PRODUCTS_SHOW = {
  /** The sticky stage band every 3D section pins. */
  pin: 100,
  /** §1 intro and §5 CTA — plain sheets, no pinning. */
  intro: 55,
  cta: 50,
  /** §2 process: scroll per V1 stop (×4 stops). */
  processStop: 52,
  /** §3 devices: scroll per device turn (×2 devices). */
  deviceTurn: 78,
  /** §4 inside: scroll per narration band (×7 desktop: intro + 3 + 3). */
  insideBand: 40,
  /** Phones take the same shape, shorter — a thumb flick covers more of
   *  the page, and a long pinned run reads as a stall on a small screen. */
  phone: {
    processStop: 42,
    deviceTurn: 62,
    /** ×8 on phones: the pair splits into two sub-stages (one live device
     *  each, sibling as its poster), so intro+3 twice. */
    insideBand: 34,
  },
  /** Gate 13 — the stage veil (src/productSections.ts). While an opaque
   *  sheet's edge (§1's bottom, §5's top) is near the staged device, the
   *  live canvas fades out, so nothing on the stage is ever seen sliced.
   *  A zone is where the device, its floor ring AND its callout chips sit,
   *  as fractions of the stage height, per camera composition (phones
   *  ≤767 px stack centered; tablet/desktop zone the model beside the
   *  copy) and per treatment. Measured with the canvas edge mask plus the
   *  chips' boxes (Gate 13 probe):
   *   · desktop 1366–1920: tracker 0.385–0.574, ring to 0.786, chips from
   *     0.135 · §4's pair ≤0.62 at the section's end (≤0.67 across bands)
   *   · tablets 1024x768, 820x1180, 768x1024 sit inside the desktop zones
   *   · phones 360–430: chips from 0.094, ring to 0.445, pair 0.149–0.445 */
  veil: {
    /** Clearance kept between a sheet edge and the zone before fading. */
    margin: 0.02,
    /** The stretch of scroll (stage fraction) the fade runs over. */
    ramp: 0.05,
    /** Phones only (Gate 13 Part 2): the 3D sections' sheets STACK, so
     *  the device swaps in full view the moment an incoming sheet docks.
     *  The stage dips to 0 exactly at that seam and is back to 1 this far
     *  (stage fraction) either side of it — ~84px of scroll at 390x844. */
    seam: 0.05,
    desktop: {
      scene: { top: 0.12, bottom: 0.8 },
      pair: { top: 0.32, bottom: 0.69 },
    },
    phone: {
      scene: { top: 0.08, bottom: 0.46 },
      /* bottom ≥ 0.48: the fade must END before the viewport's middle
         reaches the CTA, where the canvas parks — with the ring's 0.445
         alone it ended at 0.48 and the park popped at ~40% opacity. */
      pair: { top: 0.13, bottom: 0.49 },
    },
  },
} as const;

/** The scrub the mounted FMC showcase reads. */
export const productScroll = { target: 0, current: 0, driven: false };

/** The V2 paired-teardown's step state — the one bridge between the step
 *  card (DOM, writes on band crossings only) and the canvas (PairStage /
 *  FmcDevice read it per frame).
 *
 *  · `focus` — the narrated part's sanitized node key (null = nothing
 *    ghosted);
 *  · `owner` — WHICH device that key belongs to, because the long page's
 *    §4 narrates both in one section (fmc920's three layers, then
 *    galileosky10's); a mount ghosts only when it is the owner;
 *  · `step` — the card's band index, published so the harness can assert
 *    the DOM and the canvas agree.
 *
 *  Reset by the section engine's detach, like the scrub itself. */
export const pairShow: { focus: string | null; owner: string | null; step: number } = {
  focus: null,
  owner: null,
  step: 0,
};

/** §4's desktop composition — the free columns either side of the centered
 *  step card, in viewport px. Written by ProductsPage on mount, resize,
 *  fonts-ready and the rail's own resize (a ResizeObserver — never from
 *  scroll); read per frame by PairStage, which fits one device into each
 *  column. Only horizontal edges are kept: the card is vertically centered
 *  in a sticky band, so its left/right are scroll-invariant.
 *
 *  `ready` false = not measured yet (PairStage then assumes a 440px card
 *  and no rail, which is close to the real layout at every desktop size). */
export const pairLayout = {
  ready: false,
  cardL: 0,
  cardR: 0,
  /** The rail's box; railR <= railL means "no rail". */
  railL: 0,
  railR: 0,
  /** Its vertical edges too (Gate 13 Part 2) — the rail is fixed and
   *  vertically centred, so they are scroll-invariant as well. Read per
   *  frame by Tracker, which keeps its callout chips off the rail. */
  railT: 0,
  railB: 0,
};

const DAMP_BASE_POINTER = 0.0001; // remaining fraction after exactly 1s
const DAMP_BASE_TOUCH = 0.000001;

/** Damp `current` toward `target`; called once per frame by the mounted
 *  FMC showcase (dt is clamped inside dampK, so a tab-switch hitch
 *  converges over a few frames instead of teleporting). */
export function dampProductScroll(dt: number): number {
  if (motionState.reduced) {
    productScroll.current = productScroll.target;
    return productScroll.current;
  }
  const k = dampK(viewport.coarse ? DAMP_BASE_TOUCH : DAMP_BASE_POINTER, dt);
  productScroll.current += (productScroll.target - productScroll.current) * k;
  return productScroll.current;
}

/* `attachProductScroll` lived here until Gate 11. The products page is now
   ONE long page whose sections each own a slice of the scrub, so the
   listener moved to src/productSections.ts — one listener for the page,
   measuring nothing per event. The store below is unchanged: the scenes
   still read `current` and know nothing about sections. */

/* ── Audit hooks (?perf=1 only) ────────────────────────────────────────────
   Read-only state for the Gate 10 harness: the scrub and the pair's step
   narration. No mutators — a test must not move what it measures. */
if (PERF && typeof window !== "undefined") {
  (window as unknown as { __productScroll?: unknown }).__productScroll = productScroll;
  (window as unknown as { __pairShow?: unknown }).__pairShow = pairShow;
  (window as unknown as { __pairLayout?: unknown }).__pairLayout = pairLayout;
}
