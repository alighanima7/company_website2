import { clamp01, dampK, motionState, phase } from "./motion";
import { FLAGS, timedCall } from "./perf/probe";
import { MOBILE_MAX_PX, viewport } from "./responsive";

/**
 * Home Act 3 — the connected-bus tour (Gate 12). A route-scoped scroll
 * store in the image of homeScroll, with the productSections discipline:
 *
 *  · ONE passive scroll listener per attach, reading `scrollY` against
 *    CACHED geometry — layout is only ever read in `measure()` (attach,
 *    resize, fonts, a page-height change), never per scroll event.
 *  · It writes three normalized TARGETS the canvas consumes (`enter`,
 *    `stop`, `exit`); the camera rig damps them once per frame
 *    (`dampFleet`), and the scene reads the damped copies. All motion of
 *    the tour therefore lives INSIDE the canvas.
 *  · The DOM consequences are the integer stop `index`, published to
 *    React subscribers when it CHANGES (eight renders for a full pass) —
 *    the card's content swap and the rail's state — and the head fade
 *    (Gate 13): the OPACITY of the three head lines, written only inside
 *    their fade window under the top chrome (on phones, above the docked
 *    card) and only when it moves. No
 *    transform is ever written; the card rides `position: sticky`
 *    (native scroll).
 *
 * The store is attached by FleetTour only when the tour can play (not
 * reduced motion, GL alive). Detached, `attached` is false and every
 * consumer sees the neutral values: the map keeps 100% (`mapKeep` 1), the
 * camera never leaves Act 2's pose, the bus stays invisible.
 *
 * homeScroll is NOT touched: Act 2's film still ends when the map
 * section's bottom meets the viewport bottom, and that is exactly where
 * this act's entry window begins (the tour section follows it).
 */

export const FLEET_STOPS = 8;

/** Every tunable of the act. Lengths are lvh of the LARGE viewport (the
 *  iOS toolbar must not change them), snapped to whole px in measure(). */
export const FLEET_SHOW = {
  /** Scroll travel per stop, lvh. */
  stopDesktop: 60,
  stopPhone: 45,
  /** Exit window after the pin releases, in viewport heights. */
  exitVh: 0.6,
  /** Gate 13 — the head fade. The head (kicker, h2, lead) scrolls with
   *  the page while the chrome is fixed, so each line reaches opacity 0
   *  when its top is `headGap` px below the top chrome's bottom edge,
   *  fading over the `headFade` px of scroll before that. On phones the
   *  line is the docked card's top instead (Part 2): the head is gone
   *  before it reaches the band where the bus draws in. */
  headGap: 12,
  headFade: 36,
} as const;

export interface FleetState {
  attached: boolean;
  /** Entry 0..1: the tour section's top at the viewport bottom → the
   *  pinned stage docked. Target + damped current. */
  enter: number;
  enterC: number;
  /** Stop position 0..8 across the pinned runway (stop i = [i, i+1)). */
  stop: number;
  stopC: number;
  /** Exit 0..1 after the pin releases. */
  exit: number;
  exitC: number;
  /** How much of Act 2's map remains (1 − damped entry). KsaMap3D. */
  mapKeep: number;
  /** Integer stop shown by the card/rail (from the TARGET, not damped). */
  index: number;
}

export const fleetTour: FleetState = {
  attached: false,
  enter: 0,
  enterC: 0,
  stop: 0,
  stopC: 0,
  exit: 0,
  exitC: 0,
  mapKeep: 1,
  index: 0,
};

const DAMP_BASE_POINTER = 0.0001; // homeScroll's constants — one feel
const DAMP_BASE_TOUCH = 0.000001;

/** Damp the three signals once per frame (Stage's camera rig, home
 *  route only). Returns the camera weight. Reduced motion never attaches
 *  the store, so the snap branch is a belt for an OS toggle mid-visit. */
export function dampFleet(dt: number): number {
  const s = fleetTour;
  if (!s.attached) {
    s.enterC = 0;
    s.stopC = 0;
    s.exitC = 0;
    s.mapKeep = 1;
    return 0;
  }
  if (motionState.reduced) {
    s.enterC = s.enter;
    s.stopC = s.stop;
    s.exitC = s.exit;
  } else {
    const k = dampK(viewport.coarse ? DAMP_BASE_TOUCH : DAMP_BASE_POINTER, dt);
    s.enterC += (s.enter - s.enterC) * k;
    s.stopC += (s.stop - s.stopC) * k;
    s.exitC += (s.exit - s.exitC) * k;
    /* Land EXACTLY on the target once within a hair: an exponential damp
       never reaches 0 on its own, and Act 2 keys "untouched" on
       `mapKeep === 1` (the scan sweep) after a scroll back up. */
    if (Math.abs(s.enter - s.enterC) < 1e-4) s.enterC = s.enter;
    if (Math.abs(s.stop - s.stopC) < 1e-4) s.stopC = s.stop;
    if (Math.abs(s.exit - s.exitC) < 1e-4) s.exitC = s.exit;
  }
  /* The Kingdom clears in the FIRST half of the entry; the bus draws
     in across the second (FleetVehicle3D), so the two never overlap. */
  s.mapKeep = 1 - phase(s.enterC, 0, 0.5);
  return s.enterC;
}

/* ── Stop index subscription (useSyncExternalStore) ─────────────────── */

const listeners = new Set<() => void>();

export function subscribeFleet(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getFleetIndex(): number {
  return fleetTour.index;
}

function setIndex(i: number): void {
  if (i === fleetTour.index) return;
  fleetTour.index = i;
  for (const cb of listeners) cb();
}

export interface FleetHandle {
  detach: () => void;
  remeasure: () => void;
  /** Native scroll to the middle of stop `i` (rail buttons). */
  scrollToStop: (i: number) => void;
}

/** Document-space top of an element. Layout read — measure() only. */
function docTop(el: HTMLElement): number {
  return el.getBoundingClientRect().top + window.scrollY;
}

/** The fixed TOP chrome's bottom edge, viewport px: brand, nav pill,
 *  toggles. Only chrome in the viewport's upper half counts, which leaves
 *  out the phone's bottom tab bar; the notch inset needs no term, the real
 *  rects already sit below it (the same rule as Home's `--hero-chrome`
 *  measure in HomePage.tsx). Layout read — measure() only. */
function topChromeBottom(): number {
  let bottom = 0;
  for (const sel of [".site-nav", ".hud-brand", ".theme-toggle", ".lang-toggle"]) {
    const el = document.querySelector(sel);
    if (el === null) continue;
    const r = el.getBoundingClientRect();
    if (r.height < 1 || (r.top + r.bottom) / 2 > window.innerHeight / 2) continue;
    bottom = Math.max(bottom, r.bottom);
  }
  return bottom;
}

/**
 * Attach the act. `section` is the whole tour block (head + runway),
 * `runway` the pinned track, `pin` its 100lvh sticky child — whose own
 * height is the lvh probe, so the runway is sized off the LARGE viewport
 * exactly like the hero runway is. `head` holds the head lines' wrappers
 * (kicker, h2, lead), which the head fade writes to.
 */
export function attachFleetTour(
  section: HTMLElement,
  runway: HTMLElement,
  pin: HTMLElement,
  head: readonly HTMLElement[],
): FleetHandle {
  let sectionTop = 0;
  let runwayTop = 0;
  let stopLen = 1;
  let vh = 1;
  /* The head fade (Gate 13): each line's document top, the viewport line
     where a line reaches opacity 0, and the opacity last written to each
     (1 = no inline style). */
  let headTops: number[] = [];
  let chromeLine = 0;
  /* Where a head line reaches opacity 0, viewport px: the chrome line on
     tablet/desktop; on phones the docked card's top (see measure()). */
  let fadeLine = 0;
  const headOp: number[] = head.map(() => 1);
  const card = pin.querySelector<HTMLElement>(".fleet-card");

  /* Writes only when a line's opacity moves by ≥ 1/64 or lands on an end,
     so outside the fade window (fully shown or fully gone) nothing is
     written at all. OPACITY only, on the wrapper: the line's own .reveal
     transition would otherwise animate, and so lag, every write. */
  const writeHead = (i: number, op: number): void => {
    const el = head[i];
    const was = headOp[i];
    if (el === undefined || was === undefined || op === was) return;
    if (op !== 0 && op !== 1 && Math.abs(op - was) < 1 / 64) return;
    headOp[i] = op;
    el.style.opacity = op === 1 ? "" : op.toFixed(3);
  };

  const onScroll = timedCall("scroll:fleet", (): void => {
    const y = window.scrollY;
    const s = fleetTour;
    const enterFrom = sectionTop - vh;
    s.enter = clamp01((y - enterFrom) / Math.max(1, runwayTop - enterFrom));
    s.stop = Math.min(FLEET_STOPS, Math.max(0, (y - runwayTop) / stopLen));
    s.exit = clamp01((y - (runwayTop + FLEET_STOPS * stopLen)) / Math.max(1, FLEET_SHOW.exitVh * vh));
    setIndex(Math.min(FLEET_STOPS - 1, Math.floor(s.stop)));
    /* The head scrolls with the page while the chrome is fixed: each line
       fades out just before its top would pass under the chrome. A pure
       function of scrollY from cached tops — exact at any scroll speed. */
    for (let i = 0; i < head.length; i += 1) {
      const top = headTops[i] ?? Infinity;
      writeHead(i, clamp01((top - y - fadeLine) / FLEET_SHOW.headFade));
    }
  });

  const measure = (): void => {
    /* Whole-px runway: N stops of travel plus one pinned viewport. The
       lvh inline style stays as the no-JS fallback; this overwrites it
       with the rounded equivalent (the hero runway's 0.6px lesson). */
    const lvh = Math.max(1, pin.offsetHeight) / 100;
    const per = viewport.phoneLayout ? FLEET_SHOW.stopPhone : FLEET_SHOW.stopDesktop;
    stopLen = Math.max(1, Math.round(per * lvh));
    const h = `${String(FLEET_STOPS * stopLen + Math.round(100 * lvh))}px`;
    if (runway.style.height !== h) runway.style.height = h;
    sectionTop = docTop(section);
    runwayTop = docTop(runway);
    vh = Math.max(1, window.innerHeight);
    chromeLine = topChromeBottom() + FLEET_SHOW.headGap;
    /* Phones (Gate 13 Part 2): the card docks at the pin's foot and the
       bus owns the band above it, so a head line must be gone BEFORE it
       rises into that band — it passed over the drawing bus during the
       entry. Its line is the docked card's top, i.e. the bus band's lower
       edge; `offsetTop` inside the sticky pin is exactly that docked
       viewport position. (Width read directly, as productSections does:
       the viewport snapshot updates after this resize handler.) */
    fadeLine =
      window.innerWidth <= MOBILE_MAX_PX && card !== null
        ? Math.max(chromeLine, card.offsetTop)
        : chromeLine;
    headTops = head.map(docTop);
    onScroll();
  };

  fleetTour.attached = true;
  measure();
  // A restored scroll position (reload mid-tour) starts ON its beat.
  fleetTour.enterC = fleetTour.enter;
  fleetTour.stopC = fleetTour.stop;
  fleetTour.exitC = fleetTour.exit;
  fleetTour.mapKeep = 1 - phase(fleetTour.enterC, 0, 0.5);

  /* Anything above the act changing height (fonts, the curtain's
     remeasure, images) moves every threshold — observe the page root.
     The runway write inside measure() is guarded on change, so the
     observer cannot feed itself. */
  const root = section.parentElement;
  const ro = typeof ResizeObserver === "function" && root !== null ? new ResizeObserver(measure) : null;
  if (ro !== null && root !== null) ro.observe(root);
  /* The card's height follows its stop's text, so its docked top (the
     phone fade line) moves on a stop crossing — never per scroll event. */
  if (ro !== null && card !== null) ro.observe(card);

  if (!FLAGS.noscroll) window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", measure);

  return {
    detach: () => {
      ro?.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", measure);
      // The head outlives the live tour (the static fallback shows it too).
      for (const el of head) el.style.opacity = "";
      fleetTour.attached = false;
      fleetTour.enter = 0;
      fleetTour.enterC = 0;
      fleetTour.stop = 0;
      fleetTour.stopC = 0;
      fleetTour.exit = 0;
      fleetTour.exitC = 0;
      fleetTour.mapKeep = 1;
      setIndex(0);
    },
    remeasure: measure,
    scrollToStop: (i: number) => {
      window.scrollTo({
        top: Math.round(runwayTop + (i + 0.5) * stopLen),
        behavior: motionState.reduced ? "auto" : "smooth",
      });
    },
  };
}
