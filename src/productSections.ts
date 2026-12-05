import { useSyncExternalStore } from "react";

import { clamp01 } from "./motion";
import { PERF } from "./perf/probe";
import { PRODUCTS_SHOW, productScroll } from "./productScroll";
import { getProduct, setProduct } from "./productState";
import type { ProductId } from "./productState";
import { MOBILE_MAX_PX, PHONE_LAYOUT_MAX_PX } from "./responsive";

/**
 * The products page's scroll engine (Gate 11).
 *
 * `#/products` is ONE long page. Each 3D section is a pinned stage band
 * over a runway, and a runway is divided into SLICES — one per product (or
 * per narration band) that the section stages. This module owns the
 * mapping from "where the page is scrolled" to "which product is on the
 * canvas and how far through its own 0→1 scrub it is".
 *
 * THE RULES IT EXISTS TO KEEP (Gate 5/7, re-proven here):
 *
 *  · ONE passive scroll listener for the whole page — not one per section.
 *  · It NEVER reads layout. Every section's document geometry is measured
 *    once (mount, resize, fonts-ready) and cached; the handler does
 *    arithmetic on numbers. That is what stops a long page with several
 *    pinned sections from re-introducing the forced-layout stutter.
 *  · It writes no DOM transform. The only per-event writes are two plain
 *    numbers (`productScroll.target`, `sectionShow.progress`); everything
 *    visual follows from the canvas reading those in `useFrame`, or from a
 *    class toggled on a CROSSING (never per event). The one exception is
 *    the stage veil's OPACITY (Gate 13), written only inside the two
 *    sheet-edge windows (and, on phones, the seam dips of Gate 13 Part 2)
 *    and only when it moves (see below).
 *  · A crossing — the active slice changing — is the only moment anything
 *    coarse happens: the scene swaps, the warm policy runs, the URL's `?p=`
 *    is rewritten. At most a handful per full-page scroll.
 */

/** Which 3D treatment a slice stages — RouteScene switches on this. */
export type SliceMode = "scene" | "v3" | "pair";

export interface Slice {
  /** The product whose scene mounts while this slice is active. */
  readonly product: ProductId;
  readonly mode: SliceMode;
  /** For `pair`: the narration band index within this slice's section. */
  readonly bands?: number;
  /** A WARM-UP slice stages its product behind an opaque sheet only so its
   *  programs link while nothing moves (§1 pre-staging §2's tracker). It
   *  is never a destination: deep links and jumps skip it (Gate 13 —
   *  landing on it put the sheet's edge straight through the device). */
  readonly warmup?: boolean;
}

export interface SectionSpec {
  readonly id: string;
  /** Slices in scroll order. Empty = a text-only section (canvas parks). */
  readonly slices: readonly Slice[];
  /** An OPAQUE text sheet (§1 intro, §5 CTA) that scrolls over the pinned
   *  stage. While its edge is near the staged device the engine veils the
   *  live canvas, so a device is never seen cut by it (Gate 13). */
  readonly sheet?: boolean;
}

/** Where the staged device, its floor ring and its callouts sit, as
 *  fractions of the stage height (`PRODUCTS_SHOW.veil`). */
interface VeilZone {
  readonly top: number;
  readonly bottom: number;
}

interface Measured {
  readonly id: string;
  readonly slices: readonly Slice[];
  readonly sheet: boolean;
  /** Document-space top of the section's TRACK. */
  top: number;
  /** The track's full height. */
  height: number;
  /** Scroll distance across which this section's slices run: the track's
   *  height minus the pinned band's viewport (so progress hits 1 exactly
   *  as the track's bottom reaches the viewport bottom). */
  travel: number;
}

/**
 * What the page is showing right now. A plain mutable snapshot, read per
 * frame by the canvas and on crossings by the DOM — the same contract
 * `heroBand` and `productScroll` already use.
 */
export const sectionShow: {
  /** Index into the measured list, -1 before the first measure. */
  index: number;
  /** The active section's id ("" when none). */
  id: string;
  /** The active slice's product, or null when the section stages nothing
   *  (the intro and the CTA) — RouteScene parks the canvas then. */
  product: ProductId | null;
  mode: SliceMode | null;
  /** 0→1 across the ACTIVE SLICE (what the scenes scrub on), mirrored into
   *  `productScroll.target`. */
  progress: number;
  /** 0→1 across the whole active section (the rail's fill, the step card's
   *  band maths). */
  sectionProgress: number;
  /** How many slices the active section has, and which one is live. */
  slice: number;
  slices: number;
  /** The stage veil (Gate 13): 1 = live canvas fully shown, 0 = fully
   *  veiled because an opaque sheet's edge is at the staged device. */
  veil: number;
} = {
  index: -1,
  id: "",
  product: null,
  mode: null,
  progress: 0,
  sectionProgress: 0,
  slice: 0,
  slices: 0,
  veil: 1,
};

/* ── The React-visible slice ──────────────────────────────────────────────
   `sectionShow` is read PER FRAME by the canvas and must stay a plain
   object. React needs one thing from it — the treatment currently staged,
   which decides what RouteScene mounts and whether the loop parks — and it
   must learn about that only on a CROSSING, never per scroll event. So the
   mode gets its own tiny store, notified from `apply()` exactly when it
   changes: a few renders per full-page scroll, not hundreds. */

const modeListeners = new Set<() => void>();
let stagedMode: SliceMode | null = null;

function notifyMode(next: SliceMode | null): void {
  if (next === stagedMode) return;
  stagedMode = next;
  modeListeners.forEach((listener) => {
    listener();
  });
}

function subscribeMode(listener: () => void): () => void {
  modeListeners.add(listener);
  return () => {
    modeListeners.delete(listener);
  };
}

export function getSectionStage(): SliceMode | null {
  return stagedMode;
}

/** What the active slice is staging — null between 3D sections. */
export function useSectionStage(): SliceMode | null {
  return useSyncExternalStore(subscribeMode, getSectionStage, () => null);
}

/* ── The stage veil (Gate 13) ─────────────────────────────────────────────
   The canvas is fixed and the sheets scroll, so an opaque sheet's edge
   used to slice straight through the staged device (§1 over the warm-up
   tracker, §5 over the §4 pair). While a sheet edge is near the device
   the live stage fades out instead. OPACITY ONLY, on the stage's own
   container: `.stage-flat` underneath already paints the identical empty
   stage, the canvas keeps rendering (so the warm-up still links its
   programs early), and the drei callouts portalled into the container go
   with it. The value is a pure function of scrollY from cached geometry,
   so it is exact at any scroll speed; the DOM is written only when it
   moves by ≥1/64 or lands on an end, i.e. only inside the two windows. */

let veilEl: HTMLElement | null = null;
/** The opacity last written to `veilEl` (1 = no inline style). */
let veilWritten = 1;

function writeVeil(op: number): void {
  sectionShow.veil = op;
  if (veilEl === null || op === veilWritten) return;
  if (op !== 0 && op !== 1 && Math.abs(op - veilWritten) < 1 / 64) return;
  veilWritten = op;
  veilEl.style.opacity = op === 1 ? "" : op.toFixed(3);
}

/** The live stage's container registers itself here (Stage.tsx ref) and
 *  takes the current veil at once — on a cold visit the three chunk
 *  mounts AFTER the page, with no scroll event to catch it up. */
export function bindStageVeil(el: HTMLElement | null): void {
  veilEl = el;
  if (el === null) return;
  veilWritten = -1;
  writeVeil(sectionShow.veil);
}

export function resetSections(): void {
  writeVeil(1);
  notifyMode(null);
  sectionShow.index = -1;
  sectionShow.id = "";
  sectionShow.product = null;
  sectionShow.mode = null;
  sectionShow.progress = 0;
  sectionShow.sectionProgress = 0;
  sectionShow.slice = 0;
  sectionShow.slices = 0;
  productScroll.target = 0;
  productScroll.current = 0;
  productScroll.driven = false;
}

export interface SectionsHandle {
  detach: () => void;
  /** Re-measure after a resize or the fonts landing. */
  remeasure: () => void;
  /** Document-space scroll position that puts a product's slice on stage —
   *  the deep-link target. Null if the product is not staged anywhere. */
  scrollTargetFor: (product: ProductId) => number | null;
}

/**
 * Attach the engine.
 *
 * `specs` lists the sections in document order with their slices;
 * `elementFor` resolves each id to its track element (the page keeps the
 * refs). `onCross` fires on every slice change AFTER the store is
 * updated — the page uses it for the warm policy and the URL.
 */
export function attachSections(
  specs: readonly SectionSpec[],
  elementFor: (id: string) => HTMLElement | null,
  onCross: (product: ProductId | null, sectionId: string) => void,
): SectionsHandle {
  const measured: Measured[] = [];
  /** Each opaque sheet's document edges, and the device zone of the 3D
   *  section on either side of it in the current composition. */
  const sheets: { top: number; bottom: number; prev: VeilZone | null; next: VeilZone | null }[] = [];
  /** Phones (Gate 13 Part 2): the document tops of the 3D sections that
   *  follow another 3D section — the seams where a stacked sheet docks
   *  and the device swaps in view. Empty on tablet/desktop. */
  const seams: number[] = [];
  /** The zones are fractions of the CANVAS, which is 100lvh tall — not
   *  innerHeight while an iOS toolbar is showing. */
  let stageH = window.innerHeight;
  let lastKey = "";

  const remeasure = (): void => {
    measured.length = 0;
    const vh = window.innerHeight;
    for (const spec of specs) {
      const el = elementFor(spec.id);
      if (el === null) continue;
      const top = el.offsetTop;
      const height = el.offsetHeight;
      measured.push({
        id: spec.id,
        slices: spec.slices,
        sheet: spec.sheet === true,
        top,
        height,
        // A pinned section's progress must complete while its band is
        // still pinned, i.e. by the time the track's bottom meets the
        // viewport bottom. A text section has no pinning: its whole
        // height is the travel.
        travel: Math.max(1, height - (spec.slices.length > 0 ? vh : 0)),
      });
    }

    // The veil's inputs. `.stage-flat` is the first `.stage` and has the
    // canvas's exact box. Phones (≤767 px, the camera's stacked
    // composition) frame the device differently from tablet/desktop; the
    // width is read here rather than from the media-query snapshot, which
    // updates only after the resize event this runs from.
    const box = document.querySelector<HTMLElement>(".stage")?.offsetHeight ?? 0;
    stageH = box > 0 ? box : vh;
    const Z = window.innerWidth <= MOBILE_MAX_PX ? PRODUCTS_SHOW.veil.phone : PRODUCTS_SHOW.veil.desktop;
    // §3's V3 turn shares the scene zone (no sheet borders §3 today).
    const zoneOf = (s: Slice | undefined): VeilZone | null =>
      s === undefined ? null : s.mode === "pair" ? Z.pair : Z.scene;
    sheets.length = 0;
    measured.forEach((m, i) => {
      if (!m.sheet) return;
      const before = measured[i - 1]?.slices;
      sheets.push({
        top: m.top,
        bottom: m.top + m.height,
        prev: zoneOf(before?.[before.length - 1]),
        next: zoneOf(measured[i + 1]?.slices.find((s) => s.warmup !== true)),
      });
    });
    // The stacked phone layout is ProductsPage's (≤820 px), read here
    // from the width for the same reason as the zones above.
    seams.length = 0;
    if (window.innerWidth <= PHONE_LAYOUT_MAX_PX) {
      measured.forEach((m, i) => {
        const prev = measured[i - 1];
        if (prev !== undefined && !prev.sheet && !m.sheet && prev.slices.length > 0 && m.slices.length > 0) {
          seams.push(m.top);
        }
      });
    }
  };

  /* 1 while every sheet is at least margin + ramp clear of the zone it
     borders; 0 from `margin` away onward (and while a sheet covers the
     zone); linear between. A sheet above the viewport's middle borders
     the section after it (its BOTTOM edge is the one moving over the
     device), a sheet below it the section before it (its TOP edge). */
  const veilFor = (y: number): number => {
    const { margin, ramp } = PRODUCTS_SHOW.veil;
    let op = 1;
    for (const s of sheets) {
      const top = (s.top - y) / stageH;
      const bottom = (s.bottom - y) / stageH;
      const upper = s.prev === null || (s.next !== null && top + bottom < 1);
      const gap =
        upper && s.next !== null
          ? s.next.top - bottom
          : s.prev !== null
            ? top - s.prev.bottom
            : Infinity;
      op = Math.min(op, clamp01((gap - margin) / ramp));
    }
    /* Phones: 0 exactly where the viewport's middle — the engine's own
       probe, i.e. the swap — meets a seam, back to 1 a `seam` either side.
       innerHeight is a viewport property, not a layout read. */
    if (seams.length > 0) {
      const mid = y + window.innerHeight * 0.5;
      const half = stageH * PRODUCTS_SHOW.veil.seam;
      for (const s of seams) op = Math.min(op, clamp01(Math.abs(s - mid) / half));
    }
    return op;
  };

  const apply = (): void => {
    const y = window.scrollY;
    writeVeil(veilFor(y));
    // The viewport's MIDDLE decides which section owns the stage: a
    // pinned band fills the screen, so the middle is unambiguous where
    // the top edge would flicker between neighbours at a boundary.
    const probe = y + window.innerHeight * 0.5;
    let active: Measured | null = null;
    for (const m of measured) {
      if (probe >= m.top && probe < m.top + m.height) {
        active = m;
        break;
      }
    }
    // Past the end (or before the first): clamp to the nearest.
    if (active === null && measured.length > 0) {
      const first = measured[0];
      const last = measured[measured.length - 1];
      if (first !== undefined && probe < first.top) active = first;
      else if (last !== undefined) active = last;
    }
    if (active === null) return;

    const sectionProgress = clamp01((y - active.top) / active.travel);
    const n = active.slices.length;
    let product: ProductId | null = null;
    let mode: SliceMode | null = null;
    let sliceIndex = 0;
    let progress = 0;
    if (n > 0) {
      sliceIndex = Math.min(n - 1, Math.floor(sectionProgress * n + 1e-9));
      const slice = active.slices[sliceIndex];
      if (slice !== undefined) {
        product = slice.product;
        mode = slice.mode;
      }
      // Local progress inside this slice, 0→1 — what the scenes scrub on.
      progress = clamp01(sectionProgress * n - sliceIndex);
    }

    sectionShow.index = measured.indexOf(active);
    sectionShow.id = active.id;
    sectionShow.sectionProgress = sectionProgress;
    sectionShow.slice = sliceIndex;
    sectionShow.slices = n;
    sectionShow.progress = progress;
    sectionShow.product = product;
    sectionShow.mode = mode;

    /* The scenes' one input: they damp `productScroll` themselves and know
       nothing about sections.

       WHICH progress depends on the treatment. A V3 device owns its slice
       and must turn fully within it, so it gets the slice-local value. The
       V2 teardown is ONE continuous opening narrated by several bands — if
       it read the slice it would slam open and shut once per band
       (measured: band 00, "the device as it arrives", showed the unit
       fully apart), so it reads the whole section instead and the bands
       only change the card. */
    productScroll.target = mode === "pair" ? sectionProgress : progress;
    productScroll.driven = product !== null;

    const key = `${active.id}:${String(sliceIndex)}`;
    if (key !== lastKey) {
      lastKey = key;
      if (product !== null && getProduct() !== product) setProduct(product);
      // The ONE React-visible write: what is staged now. Everything else
      // the canvas needs it reads from `sectionShow` in useFrame.
      notifyMode(mode);
      onCross(product, active.id);
    }
  };

  remeasure();
  apply();
  // A restored scroll position starts the section ON its beat rather than
  // flying there from zero (the productScroll contract).
  productScroll.current = productScroll.target;

  window.addEventListener("scroll", apply, { passive: true });
  const onResize = (): void => {
    remeasure();
    apply();
  };
  window.addEventListener("resize", onResize);

  return {
    detach: () => {
      window.removeEventListener("scroll", apply);
      window.removeEventListener("resize", onResize);
      lastKey = "";
      resetSections();
    },
    remeasure: onResize,
    scrollTargetFor: (product) => {
      for (const m of measured) {
        // Warm-up slices are skipped: the first REAL slice is the target.
        const i = m.slices.findIndex((s) => s.product === product && s.warmup !== true);
        if (i === -1) continue;
        // Land a little INTO the slice so the section is unambiguously
        // active and its scene is staged on arrival.
        return Math.round(m.top + (m.travel * (i + 0.08)) / m.slices.length);
      }
      return null;
    },
  };
}

/* ── Audit hook (?perf=1 only) ───────────────────────────────────────────
   Read-only: the Gate 11 harness asserts the active slice against what the
   canvas actually staged. No mutator — a test must not move what it
   measures. */
if (PERF && typeof window !== "undefined") {
  (window as unknown as { __sections?: unknown }).__sections = sectionShow;
}
