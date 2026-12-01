import { clamp01, dampK, motionState } from "./motion";
import { FLAGS, timedCall } from "./perf/probe";
import { viewport } from "./responsive";

/**
 * Home-route scroll progress — the Z-axis depth film's one input.
 *
 * Deliberately NOT a global scroll system: HomePage attaches the listener
 * on mount and detaches on unmount, and the only consumers (Logo3D,
 * KsaMap3D, the camera rig's home branch) are mounted on the home route
 * alone — the other pages stay plain documents with zero scroll coupling.
 *
 *  · `target` is the raw progress (0..1) across the home depth track
 *    (document top → bottom edge of the map section).
 *  · `current` is the frame-damped copy the 3D side reads; the rig damps
 *    it once per frame with the same dt-normalized convergence law the
 *    old scroll film used (touch gets the tighter constant — the OS
 *    momentum curve has already smoothed the signal there).
 *  · Reduced motion maps scroll directly: current = target, no easing —
 *    the acts still respond to the user's own scrolling, but nothing
 *    glides on its own.
 */

export const homeScroll = { target: 0, current: 0 };

const DAMP_BASE_POINTER = 0.0001; // remaining fraction after exactly 1s
const DAMP_BASE_TOUCH = 0.000001;

/** Damp `current` toward `target`; called once per frame by the camera
 *  rig while the home route is live (dt is clamped inside dampK, so a
 *  tab-switch hitch converges over a few frames instead of teleporting). */
export function dampHomeScroll(dt: number): number {
  if (motionState.reduced) {
    homeScroll.current = homeScroll.target;
    return homeScroll.current;
  }
  const k = dampK(viewport.coarse ? DAMP_BASE_TOUCH : DAMP_BASE_POINTER, dt);
  homeScroll.current += (homeScroll.target - homeScroll.current) * k;
  return homeScroll.current;
}

/**
 * Start tracking: progress runs 0→1 from `getStart()` to the moment
 * `endEl`'s bottom edge reaches the viewport bottom (the map section —
 * everything below it scrolls over a finished, fully-staged film).
 *
 * `getStart` is the hero runway's end. Act 2's film must not begin while
 * Act 1 is still on screen, and once the hero band became a pinned section
 * over a 160lvh runway that is exactly what a document-top origin did: by
 * the time the emblem finished assembling, the map had already flown a
 * third of the way in and was visible THROUGH the transparent hero canvas.
 * Giving the film its own origin keeps `homeScroll` at 0 for the whole hero
 * and hands Act 2 its full travel afterwards. A start of 0 reproduces the
 * document-top behaviour exactly — which is what reduced motion gets for
 * free, since it collapses the track onto the band and the runway's end is
 * then the document top.
 *
 * Returns the detach function; detaching also resets the state so no
 * scroll value leaks into other routes or a later Home visit.
 */
export function attachHomeScroll(endEl: HTMLElement, getStart?: () => number): () => void {
  const onScroll = timedCall("scroll:home", (): void => {
    const start = getStart === undefined ? 0 : getStart();
    const end = Math.max(
      start + 1,
      endEl.offsetTop + endEl.offsetHeight - window.innerHeight,
    );
    homeScroll.target = clamp01((window.scrollY - start) / (end - start));
  });
  onScroll();
  // A restored scroll position (reload mid-page) starts the film ON its
  // beat instead of flying there from zero.
  homeScroll.current = homeScroll.target;
  // ?noscroll=1 — bind no listener; the scene holds the pose the first
  // read produced, so only the per-event handler cost disappears.
  if (FLAGS.noscroll) {
    return () => {
      homeScroll.target = 0;
      homeScroll.current = 0;
    };
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll);
  return () => {
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onScroll);
    homeScroll.target = 0;
    homeScroll.current = 0;
  };
}
