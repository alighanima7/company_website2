import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { JSX, PointerEvent as ReactPointerEvent } from "react";

import {
  BRAND,
  COPY,
  insideBands,
  PAGE_SECTIONS,
  productFeatures,
  productKicker,
  PRODUCTS_PAGE,
  VISIBLE_PRODUCTS,
} from "../content";
import type { Product } from "../content";
import { useLocale } from "../locale";
import { motionState } from "../motion";
import { logEvent } from "../perf/timeline";
import { attachSections, sectionShow } from "../productSections";
import type { SectionSpec } from "../productSections";
import { pairLayout, pairShow, PRODUCTS_SHOW } from "../productScroll";
import { beginDrag, dragRotate, endDrag, resetShowroomView, showroomState } from "../showroom";
import { setProduct } from "../productState";
import type { ProductId } from "../productState";
import { getShowroomProduct, hrefFor, hrefForProduct, setShowroomProduct } from "../router";
import { usePhoneLayout } from "../responsive";
import { useSceneFailed } from "../three/SceneBoundary";
import { useTheme } from "../theme";
import { initReveals } from "../ui/reveal";

/**
 * `#/products` — ONE long scrolling page (Gate 11).
 *
 * The non-scrolling showroom and the per-product detail pages are gone:
 * a visitor meets every product by scrolling five sections, each one a
 * reference treatment:
 *
 *   1 intro      — a plain sheet
 *   2 process    — V1's four stops, VERTICAL; the tracker stages stops
 *                  01–02 and the Smart City system takes over for 03–04
 *   3 devices    — V3: fmc130 then galileosky, each turned by its own
 *                  slice of the scrub; pills jump between them
 *   4 inside     — V2: the teardown pair, both devices staged together,
 *                  narrated layer by layer with a step card
 *   5 CTA        — the quote request
 *
 * HOW IT STAYS COMPOSITOR-SAFE (Gate 5/7, unchanged):
 *  · the canvas is fixed and never moves; 3D sections are sticky bands
 *    with a TRANSPARENT background and the text sections are OPAQUE
 *    sheets that slide over it — the curtain mechanic, zero JS;
 *  · one passive scroll listener for the whole page
 *    (src/productSections.ts), reading only cached numbers;
 *  · nothing writes a DOM transform from scroll. The step card and the
 *    rail change on CROSSINGS (React state / a class), and every model
 *    movement lives in the canvas.
 */

/** Theme-aware poster set (baked by `npm run posters`) — the reduced-motion
 *  and no-WebGL rendering of every product, and §4's phone sibling. */
function posterFor(id: ProductId, mode: "light" | "dark"): string {
  return `/posters/${id}-${mode}.webp`;
}

const SECTION_IDS: readonly string[] = PAGE_SECTIONS.map((s) => s.id);

/* The rail at 1024–1200 px (Gate 13): even the short labels would be cut
   there, so it runs its §4 compact mode — dots, label as a pill on
   hover/focus. Below 1024 the CSS already shows dots only. */
const railCompactQuery =
  typeof window === "undefined"
    ? null
    : window.matchMedia("(min-width: 1024px) and (max-width: 1200px)");

function useRailCompactWidth(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      railCompactQuery?.addEventListener("change", onChange);
      return () => {
        railCompactQuery?.removeEventListener("change", onChange);
      };
    },
    () => railCompactQuery?.matches ?? false,
    () => false,
  );
}

/** A rail label is its heading's FIRST CLAUSE, split at the Arabic or the
 *  Latin comma; the full heading stays the link's accessible name. */
function firstClause(text: string): string {
  return text.split(/[،,]/)[0]?.trim() ?? text;
}

export function ProductsPage(): JSX.Element {
  const l = useLocale();
  const mode = useTheme();
  const phone = usePhoneLayout();
  const railCompactWidth = useRailCompactWidth();
  const glFailed = useSceneFailed();
  const root = useRef<HTMLDivElement | null>(null);
  const tracks = useRef(new Map<string, HTMLElement | null>());
  const cueRef = useRef<HTMLDivElement | null>(null);

  /* No pinning, no runways, no canvas: reduced motion and a failed WebGL
     layer both get the same honest page — every product as its baked
     poster beside its card. The poster set exists for exactly this. */
  const flat = motionState.reduced || glFailed;

  const bands = useMemo(() => insideBands(), []);
  /* §4's band count: desktop narrates both devices on one stage (intro +
     3 + 3); a phone stages one device at a time, so it gets an intro band
     per device (intro + 3, twice). */
  const insideBandCount = phone ? bands.length + 2 : bands.length + 1;

  const [step, setStep] = useState(0);
  const [activeSection, setActiveSection] = useState<string>(SECTION_IDS[0] ?? "intro");
  /* The live SLICE and the product it stages, as React state.
     `setActiveSection` alone is not enough: a crossing inside one section
     passes the same id, React bails on the identical value, and nothing
     re-renders — measured, §2's stops froze lit at 01 for the whole
     section and §3's card never swapped. These two change on every
     crossing, so the DOM follows the stage. */
  const [slice, setSlice] = useState(0);
  const [staged, setStaged] = useState<ProductId | null>(null);

  /* §4's desktop geometry for PairStage: the centered card's and the
     rail's horizontal edges. Measured on mount, resize, fonts-ready and
     whenever either box changes size (the rail narrows to dots in §4) —
     a ResizeObserver, never the scroll handler. */
  const railRef = useRef<HTMLElement | null>(null);
  const pairCardRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (flat || phone) {
      pairLayout.ready = false;
      return undefined;
    }
    const card = pairCardRef.current;
    if (card === null) return undefined;
    const measure = (): void => {
      const c = card.getBoundingClientRect();
      const rail = railRef.current;
      const r = rail === null ? null : rail.getBoundingClientRect();
      pairLayout.cardL = c.left;
      pairLayout.cardR = c.right;
      pairLayout.railL = r === null || r.width === 0 ? 0 : r.left;
      pairLayout.railR = r === null || r.width === 0 ? 0 : r.right;
      pairLayout.ready = c.width > 0;
    };
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(card);
    if (railRef.current !== null) ro?.observe(railRef.current);
    window.addEventListener("resize", measure);
    void document.fonts?.ready.then(measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
      pairLayout.ready = false;
    };
  }, [flat, phone]);

  /* ── The section spec ──────────────────────────────────────────────
     One slice per product the section stages. §4's slices are its
     narration BANDS, so a band crossing is a slice crossing and the step
     card follows for free. */
  const specs = useMemo<SectionSpec[]>(() => {
    const insideSlices = phone
      ? // phone: band 0..3 = fmc920 (intro + its 3 layers), 4..7 = g10
        Array.from({ length: insideBandCount }, (_, i) => ({
          product: (i < insideBandCount / 2 ? "fmc920" : "galileosky10") as ProductId,
          mode: "pair" as const,
        }))
      : // desktop: one stage for the whole section; the own device is the
        // one being narrated, so the slice's product follows the band
        Array.from({ length: insideBandCount }, (_, i) => ({
          product: (i === 0 ? "fmc920" : (bands[i - 1]?.owner ?? "fmc920")) as ProductId,
          mode: "pair" as const,
        }));
    return [
      /* §1 stages §2's FIRST product even though nothing of it can be
         seen — the intro is an opaque sheet over the canvas. That is the
         point: the tracker's materials link their programs HERE, while
         the page is still and covered, instead of during the first fling
         into §2 (measured: 540ms of getProgramParameter inside that
         fling, 67 dropped frames). §2's entry then swaps nothing at all,
         because the product is already staged. Only §5 parks. */
      {
        id: "intro",
        sheet: true,
        slices: [{ product: "tracker" as ProductId, mode: "scene" as const, warmup: true }],
      },
      {
        id: "process",
        slices: (["tracker", "tracker", "city", "city"] as ProductId[]).map((product) => ({
          product,
          mode: "scene" as const,
        })),
      },
      {
        id: "devices",
        slices: (["fmc130", "galileosky"] as ProductId[]).map((product) => ({
          product,
          mode: "v3" as const,
        })),
      },
      { id: "inside", slices: insideSlices },
      { id: "cta", sheet: true, slices: [] },
    ];
  }, [phone, insideBandCount, bands]);

  /* ── The engine ────────────────────────────────────────────────────
     One listener; crossings do the coarse work. Never attached in the
     flat rendering (there is nothing to scrub). */
  useEffect(() => {
    if (flat) return undefined;
    const handle = attachSections(
      specs,
      (id) => tracks.current.get(id) ?? null,
      (product, sectionId) => {
        setActiveSection(sectionId);
        setSlice(sectionShow.slice);
        setStaged(product);
        // §4's step card + the canvas's focus, written once per band.
        if (sectionId === "inside") {
          const band = sectionShow.slice;
          const narrated = phone
            ? // phone: band 0 and the half-way band are the two intros
              band === 0 || band === insideBandCount / 2
              ? null
              : (bands[band < insideBandCount / 2 ? band - 1 : band - 2] ?? null)
            : (bands[band - 1] ?? null);
          pairShow.step = band;
          pairShow.focus = narrated?.key ?? null;
          pairShow.owner = narrated?.owner ?? null;
          setStep(band);
        } else if (pairShow.focus !== null || pairShow.step !== 0) {
          pairShow.step = 0;
          pairShow.focus = null;
          pairShow.owner = null;
          setStep(0);
        }
        // Keep the shareable URL on the product the visitor is looking at.
        if (product !== null && getShowroomProduct() !== product) setShowroomProduct(product);
        /* Warm the neighbours, evict the far ones — the showroom's policy,
           now driven by section crossings. The keep set is sized by what
           THIS SECTION stages, not by the active product alone: §4 mounts
           BOTH pair devices on desktop, so "active + 2 neighbours" asked
           for four entries and the registry rightly refused to evict a
           mounted one (measured: 4 warm). Keeping the section's own
           products first, then filling to three with lineup neighbours,
           bounds it at three in every section.

           Dynamic import keeps the 3D strings out of the bundle the other
           routes load. */
        if (product !== null) {
          const spec = specs.find((x) => x.id === sectionId);
          void import("../three/glbCache").then((cache) => {
            const lineup = VISIBLE_PRODUCTS.map((p) => p.id);
            const keep = new Set<ProductId>([product]);
            for (const sl of spec?.slices ?? []) {
              if (keep.size >= 3) break;
              keep.add(sl.product);
            }
            const i = lineup.indexOf(product);
            for (const d of [1, -1]) {
              if (keep.size >= 3) break;
              const n = lineup[(i + d + lineup.length) % lineup.length];
              if (n !== undefined) keep.add(n);
            }
            cache.applyWarmPolicy(0, i, product, [...keep], lineup);
          });
        }
      },
    );
    void document.fonts?.ready.then(handle.remeasure);
    return handle.detach;
  }, [flat, specs, phone, insideBandCount, bands]);

  /* The stage bands own the drag while the page is scrolling 3D. */
  useEffect(() => {
    if (flat) return undefined;
    showroomState.active = true;
    return () => {
      showroomState.active = false;
      resetShowroomView();
    };
  }, [flat]);

  useEffect(() => {
    const el = root.current;
    return el === null ? undefined : initReveals(el);
  }, [flat]);

  /* ── The deep link ─────────────────────────────────────────────────
     `?p=<id>` (and every retired `#/products/<id>`, which the router has
     already canonicalised into one) jumps to that product's slice. A
     LAYOUT effect, from the engine's cached geometry, and only from the
     top — so it can never fight a restored scroll position. */
  useLayoutEffect(() => {
    if (flat) return;
    const wanted = getShowroomProduct();
    if (wanted === null || window.scrollY > 4) return;
    const handle = attachSections(
      specs,
      (id) => tracks.current.get(id) ?? null,
      () => undefined,
    );
    const y = handle.scrollTargetFor(wanted);
    handle.detach();
    if (y !== null) {
      window.scrollTo(0, y);
      logEvent("route", "deep-link", `p=${wanted} y=${String(y)}`);
    }
    // Mount-only: a later ?p= change comes from this page's own scrolling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* The flat rendering stages nothing — make sure no stale product keeps
     a scene mounted behind the sheets. */
  useEffect(() => {
    if (!flat) return;
    setProduct(VISIBLE_PRODUCTS[0]?.id ?? "tracker");
  }, [flat]);

  /* ── The rail ──────────────────────────────────────────────────────
     Active state from an IntersectionObserver over the five tracks —
     never from the scroll handler, and it writes a CLASS only. */
  useEffect(() => {
    if (typeof IntersectionObserver !== "function") return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActiveSection(e.target.getAttribute("data-section") ?? "intro");
        }
      },
      // A band through the viewport's middle: whichever section crosses it
      // owns the rail, which is the same question the engine asks.
      { rootMargin: "-50% 0px -49% 0px", threshold: 0 },
    );
    for (const id of SECTION_IDS) {
      const el = tracks.current.get(id);
      if (el != null) io.observe(el);
    }
    return () => {
      io.disconnect();
    };
  }, [flat]);

  const setTrack = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      tracks.current.set(id, el);
    },
    [],
  );

  /* ── The drag surface ──────────────────────────────────────────────
     Same law as every other stage in the app. `touch-action: pan-y` (CSS)
     lets the BROWSER arbitrate: a vertical drag scrolls the page and we
     are sent pointercancel, so a flick that became a scroll never also
     spins the model. */
  const drag = useRef({ id: -1, x: 0, y: 0, v: 0, t: 0 });
  const onGrabDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already lifted — rotation still works without capture */
    }
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, v: 0, t: performance.now() };
    beginDrag();
  }, []);
  const onGrabMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    const now = performance.now();
    const dt = Math.max(1, now - d.t);
    d.t = now;
    d.v = d.v * 0.7 + ((dx * 0.0075) / dt) * 1000 * 0.3;
    dragRotate(dx, dy);
  }, []);
  const onGrabUp = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d.id !== e.pointerId) return;
    d.id = -1;
    endDrag(d.v);
  }, []);

  const product = (id: ProductId): Product | undefined =>
    VISIBLE_PRODUCTS.find((p) => p.id === id);

  /** The stage band every 3D section pins: transparent (the canvas shows
   *  through) with the drag surface over it. */
  const stageBand = (label: string, cue?: string): JSX.Element => (
    <section className="stage-band" aria-label={label}>
      <div
        className="stage-grab"
        aria-hidden="true"
        onPointerDown={onGrabDown}
        onPointerMove={onGrabMove}
        onPointerUp={onGrabUp}
        onPointerCancel={onGrabUp}
      />
      {cue !== undefined && (
        <p className="stage-cue" ref={cueRef} aria-hidden="true">
          {cue}
        </p>
      )}
    </section>
  );

  /** A product's quiet facts block — the three feature lines and the spec
   *  rows, all existing copy. */
  const facts = (p: Product): JSX.Element => (
    <>
      <ul className="pp-features">
        {productFeatures(p).map((f) => (
          <li key={f.en}>{f[l]}</li>
        ))}
      </ul>
      <a className="btn primary pp-quote" href={`${hrefFor("requests")}?product=${p.id}`}>
        {COPY.showroom.quoteCta[l]}
      </a>
    </>
  );

  /** The card that rides beside a staged model. */
  const productCard = (p: Product, extra?: JSX.Element): JSX.Element => (
    <div className="pp-card">
      <p className="kicker mono">{productKicker(p)}</p>
      <h3 className="pp-name">{p.name[l]}</h3>
      <p className="mono pp-tag" dir="ltr">
        {p.tag}
      </p>
      <p className="pp-lead">{p.blurb[l]}</p>
      {extra}
      {facts(p)}
    </div>
  );

  const activeBand = step === 0 ? null : (bands[phone ? step - 1 : step - 1] ?? null);

  /* ── FLAT: reduced motion / no WebGL ──────────────────────────────── */
  if (flat) {
    return (
      <div className="page page-products pp pp-flat" ref={root}>
        <section className="pp-intro" data-section="intro" ref={setTrack("intro")}>
          <p className="kicker mono">{PRODUCTS_PAGE.kicker}</p>
          <h1>{PRODUCTS_PAGE.h2[l]}</h1>
          <p className="lead">{PRODUCTS_PAGE.lead[l]}</p>
        </section>
        {VISIBLE_PRODUCTS.map((p) => (
          <section className="pp-flat-row reveal" key={p.id} id={`p-${p.id}`}>
            <img
              className="pp-flat-poster"
              src={posterFor(p.id, mode)}
              alt={`${p.name[l]} — ${PRODUCTS_PAGE.posterAlt[l]}`}
              loading="lazy"
              decoding="async"
            />
            {productCard(p)}
          </section>
        ))}
        <section className="pp-cta" data-section="cta" ref={setTrack("cta")}>
          <h2>{COPY.showroom.quoteCta[l]}</h2>
          <p className="lead">{BRAND.sub[l]}</p>
          <a className="btn primary" href={hrefFor("requests")}>
            {COPY.showroom.quoteCta[l]}
          </a>
        </section>
      </div>
    );
  }

  /* ── The scrolling page ───────────────────────────────────────────── */
  const S = PRODUCTS_SHOW;
  const stop = phone ? S.phone.processStop : S.processStop;
  const turn = phone ? S.phone.deviceTurn : S.deviceTurn;
  const band = phone ? S.phone.insideBand : S.insideBand;
  const lvh = (n: number): string => `${String(n)}lvh`;

  return (
    <div className="page page-products pp" ref={root}>
      {/* ── The section rail ────────────────────────────────────────
          Anchors, so it works with keyboard and without JS; the active
          class comes from the IntersectionObserver above. Hidden on
          phones (it would sit over the stage and the tab bar). */}
      {/* In §4 on desktop the rail collapses to its dots (labels on
          hover/focus): the centered card leaves each device one column,
          and the rail's labels would eat a third of the inline-end one.
          At 1024–1200 px it stays collapsed throughout (Gate 13). */}
      <nav
        className={`pp-rail${
          !phone && (railCompactWidth || activeSection === "inside") ? " is-compact" : ""
        }`}
        aria-label={PRODUCTS_PAGE.h2[l]}
        ref={railRef}
      >
        {[
          { id: "intro", label: PRODUCTS_PAGE.h2[l] },
          { id: "process", label: PRODUCTS_PAGE.process.heading[l] },
          { id: "devices", label: PRODUCTS_PAGE.switchLabel[l] },
          { id: "inside", label: PRODUCTS_PAGE.pair.heading[l] },
          { id: "cta", label: COPY.showroom.quoteCta[l] },
        ].map((s) => {
          /* Gate 13: the full headings were cut at 2–3 of 5 entries. The
             visible label is the first clause; the full heading is the
             accessible name, so the name still contains the label. */
          const short = firstClause(s.label);
          return (
            <a
              key={s.id}
              className={`pp-rail-item${activeSection === s.id ? " is-active" : ""}`}
              href={`#${s.id}`}
              aria-label={short === s.label ? undefined : s.label}
              aria-current={activeSection === s.id ? "true" : undefined}
              onClick={(e) => {
                e.preventDefault();
                tracks.current.get(s.id)?.scrollIntoView({
                  behavior: motionState.reduced ? "auto" : "smooth",
                  block: "start",
                });
              }}
            >
              <span className="pp-rail-dot" aria-hidden="true" />
              {/* Compact rail: CSS lifts this label out of the flow and
                  shows it as a pill on hover/focus only. */}
              <span className="pp-rail-label">{short}</span>
            </a>
          );
        })}
      </nav>

      {/* ── 1 · intro ─────────────────────────────────────────────── */}
      <section
        className="pp-intro"
        data-section="intro"
        ref={setTrack("intro")}
        style={{ minHeight: lvh(S.intro) }}
      >
        <p className="kicker mono reveal">{PRODUCTS_PAGE.kicker}</p>
        <h1 className="reveal">{PRODUCTS_PAGE.h2[l]}</h1>
        <p className="lead reveal">{PRODUCTS_PAGE.lead[l]}</p>
      </section>

      {/* ── 2 · process (V1, vertical) ────────────────────────────── */}
      <div
        className="pp-track"
        data-section="process"
        ref={setTrack("process")}
        style={{ height: lvh(S.pin + stop * 4) }}
      >
        {stageBand(PRODUCTS_PAGE.process.heading[l])}
        <div className="pp-panel pp-panel-process">
          <div className="pp-sheet">
          <p className="kicker mono" dir="ltr">
            {PRODUCTS_PAGE.process.kicker}
          </p>
          <h2 className="pp-heading">{PRODUCTS_PAGE.process.heading[l]}</h2>
          <ol className="pp-stops">
            {PRODUCTS_PAGE.process.steps.map((st, i) => (
              <li
                className={`pp-stop${
                  activeSection === "process" && slice >= i ? " is-on" : ""
                }${activeSection === "process" && slice === i ? " is-current" : ""}`}
                key={st.title.en}
                data-stop={i}
              >
                <span className="pp-stop-dot" aria-hidden="true" />
                <span className="mono pp-stop-num" dir="ltr">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="pp-stop-title">{st.title[l]}</span>
                <span className="pp-stop-desc">{st.desc[l]}</span>
              </li>
            ))}
          </ol>
          </div>
        </div>
      </div>

      {/* ── 3 · devices (V3) ──────────────────────────────────────── */}
      <div
        className="pp-track"
        data-section="devices"
        ref={setTrack("devices")}
        style={{ height: lvh(S.pin + turn * 2) }}
      >
        {stageBand(PRODUCTS_PAGE.switchLabel[l], PRODUCTS_PAGE.v3.cue[l])}
        <div className="pp-panel">
          <div className="pp-sheet">
          <h2 className="pp-heading">{PRODUCTS_PAGE.switchLabel[l]}</h2>
          <nav className="v3-tabs" aria-label={PRODUCTS_PAGE.v3.siblingTabsLabel[l]}>
            {(["fmc130", "galileosky"] as ProductId[]).map((id) => {
              const p = product(id);
              if (p === undefined) return null;
              const on = activeSection === "devices" && staged === id;
              return (
                <a
                  key={id}
                  className={`v3-tab${on ? " is-active" : ""}`}
                  href={hrefForProduct(id)}
                  onClick={(e) => {
                    e.preventDefault();
                    jumpToProduct(id, tracks.current, specs);
                  }}
                >
                  {p.name[l]}
                </a>
              );
            })}
          </nav>
          <div className="pp-swaps">
            {(["fmc130", "galileosky"] as ProductId[]).map((id) => {
              const p = product(id);
              if (p === undefined) return null;
              const on = activeSection === "devices" && staged === id;
              return (
                <div className={`pp-swap${on ? " is-on" : ""}`} key={id} aria-hidden={!on}>
                  {productCard(p)}
                </div>
              );
            })}
          </div>
          </div>
        </div>
      </div>

      {/* ── 4 · inside (V2, the teardown pair) ────────────────────── */}
      <div
        className="pp-track"
        data-section="inside"
        ref={setTrack("inside")}
        style={{ height: lvh(S.pin + band * insideBandCount) }}
      >
        {stageBand(PRODUCTS_PAGE.pair.heading[l], PRODUCTS_PAGE.pair.cue[l])}
        {!phone ? (
          /* DESKTOP: ONE centered card — step counter, progress, the
             narrated part, one line about it, and which device it belongs
             to. The two devices stand in the free columns either side
             (PairStage fits them to this card's measured edges). The
             product's bullets and quote button live in §5's CTA. */
          <div className="pp-panel pp-panel-center">
            <div className="pp-sheet pair-card" ref={pairCardRef}>
              <h2 className="sr-only">{PRODUCTS_PAGE.pair.heading[l]}</h2>
              <div className="pair-step" key={`band-${String(step)}`}>
                <p className="pair-step-kicker mono" dir="ltr">
                  {PRODUCTS_PAGE.pair.kicker} · {String(step).padStart(2, "0")}/
                  {String(insideBandCount - 1).padStart(2, "0")}
                </p>
                <div className="pair-progress" aria-hidden="true">
                  {Array.from({ length: insideBandCount }, (_, i) => (
                    <span key={i} className={i <= step ? "on" : ""} />
                  ))}
                </div>
                <p className="pair-step-title">
                  {quietTodo(
                    activeBand === null
                      ? PRODUCTS_PAGE.pair.introTitle[l]
                      : activeBand.callout.desc[l],
                  )}
                </p>
                {activeBand === null ? (
                  /* The intro line is prose in the page's language — NOT
                     the LTR mono tag line (in Arabic that put the full
                     stop at the wrong end). */
                  <p className="pair-step-desc">{PRODUCTS_PAGE.pair.introDesc[l]}</p>
                ) : (
                  <p className="pair-step-sub mono" dir="ltr">
                    {quietTodo(`${activeBand.callout.tag} · ${activeBand.callout.spec}`)}
                  </p>
                )}
              </div>
              <p className="pair-card-product">
                {activeBand === null ? (
                  <span className="pair-card-name">
                    {(["fmc920", "galileosky10"] as ProductId[])
                      .map((id) => product(id)?.name[l] ?? "")
                      .join(" · ")}
                  </span>
                ) : (
                  <>
                    <span className="kicker mono" dir="ltr">
                      {(() => {
                        const p = product(activeBand.owner);
                        return p === undefined ? "" : quietTodo(productKicker(p));
                      })()}
                    </span>
                    <span className="pair-card-name">{product(activeBand.owner)?.name[l] ?? ""}</span>
                  </>
                )}
              </p>
            </div>
          </div>
        ) : (
        <div className="pp-panel">
          <div className="pp-sheet">
          <h2 className="pp-heading">{PRODUCTS_PAGE.pair.heading[l]}</h2>
          <div className="pair-step" key={`band-${String(step)}`}>
            <p className="pair-step-kicker mono" dir="ltr">
              {PRODUCTS_PAGE.pair.kicker} · {String(step).padStart(2, "0")}/
              {String(insideBandCount - 1).padStart(2, "0")}
            </p>
            <p className="pair-step-title">
              {activeBand === null
                ? PRODUCTS_PAGE.pair.introTitle[l]
                : activeBand.callout.desc[l]}
            </p>
            <p className="pair-step-sub mono" dir="ltr">
              {activeBand === null
                ? PRODUCTS_PAGE.pair.introDesc[l]
                : `${activeBand.callout.tag} · ${activeBand.callout.spec}`}
            </p>
            <div className="pair-progress" aria-hidden="true">
              {Array.from({ length: insideBandCount }, (_, i) => (
                <span key={i} className={i <= step ? "on" : ""} />
              ))}
            </div>
          </div>
          {/* Which device the current band belongs to — and, on phones,
              the sibling as its baked poster (never two live models). */}
          <div className="pp-swaps">
            {(["fmc920", "galileosky10"] as ProductId[]).map((id) => {
              const p = product(id);
              if (p === undefined) return null;
              const on = staged === id && activeSection === "inside";
              return (
                <div className={`pp-swap${on ? " is-on" : ""}`} key={id} aria-hidden={!on}>
                  {productCard(p)}
                </div>
              );
            })}
          </div>
          {phone && (
            <p className="pp-sibling-note">
              {PRODUCTS_PAGE.pair.siblingLabel[l]} ·{" "}
              {product(staged === "fmc920" ? "galileosky10" : "fmc920")?.name[l] ?? ""}
            </p>
          )}
          </div>
        </div>
        )}
      </div>

      {/* ── 5 · CTA ───────────────────────────────────────────────── */}
      <section
        className="pp-cta"
        data-section="cta"
        ref={setTrack("cta")}
        style={{ minHeight: lvh(S.cta) }}
      >
        <h2 className="reveal">{COPY.showroom.quoteCta[l]}</h2>
        <p className="lead reveal">{BRAND.sub[l]}</p>
        <a className="btn primary reveal" href={hrefFor("requests")}>
          {COPY.showroom.quoteCta[l]}
        </a>
      </section>
    </div>
  );
}

/** Quiet placeholder rendering (§4's card): every "[TODO]" becomes a small
 *  dashed-outline badge, and the text after it is set faint and smaller —
 *  still visibly a placeholder, never hidden, just not shouting at a demo
 *  audience. Text without a placeholder passes through untouched. */
function quietTodo(text: string): JSX.Element | string {
  if (!text.includes("[TODO]")) return text;
  const pieces = text.split("[TODO]");
  return (
    <>
      {pieces.map((piece, i) => (
        <span key={i}>
          {i > 0 && (
            <span className="todo-badge mono" dir="ltr">
              TODO
            </span>
          )}
          {piece !== "" && <span className={i > 0 ? "todo-text" : undefined}>{piece}</span>}
        </span>
      ))}
    </>
  );
}

/** Scroll to a product's slice — the V3 pills' "jump". */
function jumpToProduct(
  id: ProductId,
  tracks: Map<string, HTMLElement | null>,
  specs: readonly SectionSpec[],
): void {
  for (const spec of specs) {
    // Same rule as the deep link: a warm-up slice is never a destination.
    const i = spec.slices.findIndex((s) => s.product === id && s.warmup !== true);
    if (i === -1) continue;
    const el = tracks.get(spec.id);
    if (el == null) return;
    const travel = Math.max(1, el.offsetHeight - window.innerHeight);
    window.scrollTo({
      top: Math.round(el.offsetTop + (travel * (i + 0.08)) / spec.slices.length),
      behavior: motionState.reduced ? "auto" : "smooth",
    });
    return;
  }
}
