import { getProduct } from "../productState";
import { PERF } from "./probe";

/**
 * Timestamped EVENT TIMELINE for the intermittent-flicker investigation.
 *
 * `diag` in ./probe counts things; this records WHEN they happened, in
 * order, so a frame drop can be read against the events immediately before
 * it. That correlation is the whole point: a counter saying "3 context
 * losses, 11 buffer resizes" cannot tell you which one preceded the blank.
 *
 * ZERO COST WHEN OFF, by the same contract the measurement sink uses:
 *
 *  · `logEvent` reads one hoisted boolean and returns. No allocation, no
 *    timestamp, no string work beyond whatever the CALLER already built —
 *    which is why the per-frame writers (GlProbe, the Stage wrappers) are
 *    themselves only installed under ?perf=1, and why nothing on a hot
 *    path should build a template literal for this unguarded.
 *  · The ring buffer, the dropout detector and the HUD all live in
 *    ./overlay — a lazy chunk a normal visitor never requests. This module
 *    holds only the null-check and the indirection.
 *
 * Events logged before that chunk resolves (canvas creation, the first
 * clear, the first route) would otherwise be lost, so they queue in a small
 * pre-sink buffer and flush when the overlay installs itself. The buffer is
 * bounded and, like everything else here, only ever filled under ?perf=1.
 */

/** Event family — also the HUD's filter key and the report's grouping. */
export type TimelineCat =
  | "canvas" /* element lifecycle, CSS box, drawing buffer, dpr */
  | "gl" /* context attributes, clear colour/alpha, context loss */
  | "loop" /* frameloop mode, invalidate, rendered-frame sampling */
  | "scene" /* group visibility/opacity, suspense, mesh counts */
  | "route" /* route and product changes */
  | "video" /* hero plate: element state + plate machine (Gate 3) */
  | "glb" /* loader-cache ledger: every preload and clear, with the path */
  | "props" /* prop/identity changes on an instrumented component */
  | "warm" /* the showroom's warm/evict policy, decision by decision */
  | "timer" /* the theme veil, parked rAF, resize debounce */
  | "dropout"; /* the marker itself */

export interface TimelineEvent {
  /** performance.now() at the moment of the call, ms. */
  readonly t: number;
  readonly cat: TimelineCat;
  readonly label: string;
  /** Pre-flattened detail — a string so the hot path never builds objects. */
  readonly data: string;
}

export interface TimelineSink {
  event(e: TimelineEvent): void;
  /** Raise a dropout marker (with its preceding-10-event context) from
   *  outside the detectors — used when a clear lands on the model that is
   *  currently on stage, which is a bug by definition and must not be
   *  something you have to go looking for in the log. */
  mark?(kind: string, detail: string): void;
}

let sink: TimelineSink | null = null;

/** Bounded hand-off for events that happen before ./overlay resolves. */
const PENDING_MAX = 200;
const pending: TimelineEvent[] = [];

export function setTimelineSink(next: TimelineSink | null): void {
  sink = next;
  if (next === null) return;
  for (const e of pending) next.event(e);
  pending.length = 0;
}

export function logEvent(cat: TimelineCat, label: string, data = ""): void {
  if (!PERF) return;
  const e: TimelineEvent = { t: performance.now(), cat, label, data };
  if (sink === null) {
    if (pending.length < PENDING_MAX) pending.push(e);
    return;
  }
  sink.event(e);
}

/* ── Hero plate state ──────────────────────────────────────────────────────
   The Home hero composites a CSS plate, then a poster, then the video (see
   "Production safety" in README.md). Which layer is live is a DOM-side fact
   the canvas cannot see and `getComputedStyle` cannot name, so the hero
   publishes it here and both the HUD and the report read it.

   Declared now, written by the hero in a later step: until then it stays
   "none" and the video sampler reports the element as absent. */
export type PlateState = "none" | "css" | "poster" | "video";

export const plate: { state: PlateState } = { state: "none" };

export function setPlateState(next: PlateState): void {
  if (!PERF) {
    // The value itself is only ever READ by the harness, so when the harness
    // is off this is a pure no-op rather than a tracked assignment.
    return;
  }
  if (plate.state === next) return;
  const from = plate.state;
  plate.state = next;
  logEvent("video", "plate", `${from} -> ${next}`);
}

/* ── Renderer call wrapping ────────────────────────────────────────────────
   `setPixelRatio` and `setSize` each reallocate the drawing buffer and, with
   the post stack up, every render target with it — the single most expensive
   thing that can happen mid-scroll, and a prime suspect for a one-frame
   blank. R3F calls BOTH of them itself (on dpr changes, on its debounced
   resize), so logging only the app's own calls would miss most of them;
   wrapping the methods catches every caller.

   Typed STRUCTURALLY on purpose: this module ships in the main bundle, and a
   runtime `import * as THREE` here would drag the three chunk in with it (the
   same trap documented on GlowBlending in src/theme.ts). */
export interface WrappableRenderer {
  setPixelRatio(value: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  readonly domElement: HTMLCanvasElement;
}

/** Idempotent: a context restore can re-run Canvas onCreated. */
const wrapped = new WeakSet<object>();

export function wrapRendererCalls(gl: WrappableRenderer): void {
  if (!PERF || wrapped.has(gl)) return;
  wrapped.add(gl);

  const box = (c: HTMLCanvasElement): string =>
    `buffer=${String(c.width)}x${String(c.height)} css=${String(c.clientWidth)}x${String(c.clientHeight)} ` +
    `dpr=${String(window.devicePixelRatio)}`;

  const setPixelRatio = gl.setPixelRatio.bind(gl);
  const setSize = gl.setSize.bind(gl);

  gl.setPixelRatio = (value: number): void => {
    setPixelRatio(value);
    logEvent("canvas", "setPixelRatio", `${value.toFixed(3)} ${box(gl.domElement)}`);
  };
  gl.setSize = (width: number, height: number, updateStyle?: boolean): void => {
    setSize(width, height, updateStyle);
    logEvent(
      "canvas",
      "setSize",
      `${String(Math.round(width))}x${String(Math.round(height))} ${box(gl.domElement)}`,
    );
  };

  logEvent("canvas", "renderer:created", box(gl.domElement));
}

/* ── GLB loader-cache ledger ───────────────────────────────────────────────
   Every preload and clear, with the path, the caller, and — the question that
   matters — whether the path belongs to the product currently ON STAGE.

   Why it matters: @react-three/fiber keys suspend-react on [loader, ...keys],
   i.e. [GLTFLoader, path] (events-*.js:1496). Drei's `extensions` closure is
   the loader FACTORY and is not part of the key, so it being rebuilt every
   render is harmless. The consequence is precise: a mounted component can
   only re-suspend if something CLEARED its path. This ledger is therefore the
   whole suspect list, written down as it happens.

   A clear that matches the displayed product raises a dropout marker on the
   spot, so its preceding 10 events are captured at the moment of the mistake
   rather than reconstructed afterwards. */

export type GlbAction = "preload" | "clear";

export function logGlb(action: GlbAction, path: string, id: string, by: string): void {
  if (!PERF) return;
  const displayed = getProduct();
  const matches = action === "clear" && id === displayed;
  logEvent(
    "glb",
    action,
    `${path} by=${by} id=${id} displayed=${displayed}` +
      (matches ? "  *** MATCHES-DISPLAYED ***" : ""),
  );
  if (matches) {
    sink?.mark?.("glb-clear-on-displayed", `${path} cleared by ${by} while displayed`);
  }
}
