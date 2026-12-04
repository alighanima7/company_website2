import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { JSX, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

import { BRAND, CONTACT, COPY, DOMAINS, HERO_SHOWCASE, HOME_MAP, STATS } from "../content";
import {
  attachCurtain,
  attachHeroScroll,
  heroBand,
  heroBeginDrag,
  heroDragRotate,
  heroEndDrag,
  HERO_MAX_YAW,
  HERO_ROT_PER_PX,
  HERO_SHOW,
  heroView,
  resetHeroBand,
} from "../heroAnchor";
import { attachHomeScroll } from "../homeScroll";
import { useLocale } from "../locale";
import { motionState } from "../motion";
import { usePhoneLayout, viewport } from "../responsive";
import { hrefFor } from "../router";
import { useSceneFailed } from "../three/SceneBoundary";
import { Counter } from "../ui/Counter";
import { FleetTour } from "../ui/FleetTour";
import { initReveals } from "../ui/reveal";

/** Session-scoped, exactly like the showroom's: the rotate gesture is the
 *  same gesture, so the site teaches it once per visit rather than once
 *  per time the visitor comes back to the home page. */
let hintDismissed = false;

/**
 * Home — the Z-axis depth film. The DOM is the scroll runway: the hero
 * section (logo foreground act) and the map section (map stage act) size
 * the track that homeScroll measures; the canvas behind plays the depth
 * passage off that progress. This page alone attaches the scroll
 * listener — unmounting detaches it and resets the state, so the other
 * routes stay plain documents.
 */
export function HomePage(): JSX.Element {
  const l = useLocale();
  const root = useRef<HTMLDivElement | null>(null);
  const mapSection = useRef<HTMLElement | null>(null);
  const heroPanel = useRef<HTMLDivElement | null>(null);
  const cueRef = useRef<HTMLDivElement | null>(null);
  const bandRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const grabRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const hideMarkRef = useRef<HTMLDivElement | null>(null);
  const showMarkRef = useRef<HTMLDivElement | null>(null);
  const [hintGone, setHintGone] = useState(hintDismissed);
  const glFailed = useSceneFailed();
  const phone = usePhoneLayout();

  /* The showcase runway renders only when something can play it: reduced
     motion keeps the pre-sequence hero exactly (no runway, no card, no
     chips — the licences and stats live in the curtain as real text), and
     a failed GL layer has no emblem to choreograph. Same trackOn contract
     as the product detail pages. */
  const showOn = !motionState.reduced && !glFailed;

  useEffect(() => {
    const el = root.current;
    const reveals = el === null ? undefined : initReveals(el);
    const end = mapSection.current;
    let detach: (() => void) | undefined;
    if (end !== null) {
      /* Act 2's film starts where the hero ends, not at the document top:
         with a document-top origin the map had already flown a third of
         the way in while the hero was still on screen, visible straight
         through the transparent canvas. The origin is the TRACK's end —
         the band plus the showcase runway — so the map holds at 0 for the
         whole sequence; with no runway rendered (reduced motion, failed
         GL) the track is exactly the band and this is byte-for-byte the
         pre-Gate-9 behaviour. */
      detach = attachHomeScroll(end, () => {
        const track = trackRef.current;
        if (track !== null) return track.offsetHeight;
        const band = bandRef.current;
        return band === null ? 0 : band.offsetHeight;
      });
    }
    /* ── The band's own signals ────────────────────────────────────────
       `visible` gates the video decoder and the logo's per-frame work;
       `plateOpacity` drives the plate's fade AND the canvas's clear alpha,
       so that the canvas is only ever transparent while there is something
       behind it to show. Keyed on the BAND's height rather than on the
       home-scroll phase: the plate must be gone exactly when the band is,
       which is what lets Act 2 render on its original opaque background
       with no seam. */
    /* Observed element: the TRACK, not the band. The hero — plate, video,
       emblem, chips — must stay alive through the showcase runway (the
       band itself scrolls out after its first 100lvh, which is the "copy
       leaves" beat, not the hero's end); with no runway the track IS the
       band and this is exactly the old behaviour. The curtain still owns
       the real teardown. */
    const observed = trackRef.current ?? bandRef.current;
    let io: IntersectionObserver | undefined;
    if (observed !== null) {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry === undefined) return;
          heroBand.visible = entry.isIntersecting;
          heroBand.syncVideo?.();
          // Scopes the chrome treatment: while the hero owns the viewport the
          // nav pill and toggles drop their backdrop-filter (a flicker
          // suspect, and a per-video-frame blur) for a solid background that
          // also fixes their contrast over the plate.
          document.body.toggleAttribute("data-hero-band", entry.isIntersecting);
        },
        { rootMargin: "10% 0px" },
      );
      io.observe(observed);
    }

    /* Measure where the copy actually ends, so the emblem can be fitted
       beneath it. Re-measured on resize and once the webfonts land, because
       Arabic and Latin wrap the heading to different line counts. */
    const measureCopy = (): void => {
      const copy = heroPanel.current;
      const band = bandRef.current;
      if (copy === null || band === null) return;
      const bandRect = band.getBoundingClientRect();
      const bandH = Math.max(1, band.offsetHeight);

      /* THE CHROME. The nav pill, the brand lockup and the toggles are
         fixed-position and roughly constant in CSS px (~73 at the pill's
         `top: 20px`), while the copy's old `clamp(40px, 6lvh, 72px)` top
         shrank with the viewport — so the shorter the screen, the deeper
         the heading sat INSIDE the nav. Measured: 8px of overlap at
         1920x1080, 19px at 1440x900, 27px at 1366x768.

         Only chrome in the band's UPPER HALF counts. On phones the nav is
         a BOTTOM bar (measured bottom 834 of an 844 band); taking a plain
         max over every chrome element would read 834 and push the heading
         off the screen entirely. The safe-area inset needs no term of its
         own — the real rects already sit below it. */
      let chrome = 0;
      for (const sel of [".site-nav", ".hud-brand", ".theme-toggle", ".lang-toggle"]) {
        const el = document.querySelector(sel);
        if (el === null) continue;
        const r = el.getBoundingClientRect();
        if (r.height < 1) continue;
        /* Upper half of the VIEWPORT, not of the band's scrolled rect —
           same reason as above. This is what excludes the phone's bottom
           nav bar (measured centre 820 of an 844 viewport). */
        if ((r.top + r.bottom) / 2 > window.innerHeight / 2) continue;
        if (r.bottom > chrome) chrome = r.bottom;
      }
      /* NOT relative to the band's current viewport rect. The chrome is
         `position: fixed`, so its rect is already scroll-invariant, while
         `bandRect.top` goes large-negative as soon as the page is scrolled.
         Subtracting it turned 73px of chrome into ~3173px of padding on a
         mid-page load, and since the band is `content-box` that padding is
         ADDED to its `100lvh` height: measured 4032px instead of 900, which
         moved every position below it by 3132px.
 
         The band's document top is 0 — it is the first section — so the
         chrome's viewport-space bottom IS its offset within the band. */
      heroBand.chromeBottom = Math.max(0, Math.min(0.5, chrome / bandH));
      band.style.setProperty("--hero-chrome", `${String(Math.round(chrome))}px`);

      /* Snap the showcase runway to WHOLE pixels. Its lvh height computes
         fractional on most phone viewports (140lvh on an 844px band is
         1181.6px), which lands the curtain's document top on a fraction —
         and a scroll position can only be integral, so the sheet could sit
         0.6px shy of "covering" at the exact threshold. The lvh inline
         style stays as the no-JS fallback; this overwrites it with the
         rounded equivalent, measured off the band's own 100lvh box (NOT
         innerHeight — the iOS toolbar must not move it). */
      const runway = band.parentElement?.querySelector<HTMLElement>(".hero-runway") ?? null;
      if (runway !== null) {
        const lvh = band.getBoundingClientRect().height / 100;
        const r = viewport.phoneLayout ? HERO_SHOW.runwayPhone : HERO_SHOW.runwayDesktop;
        runway.style.height = `${String(Math.round(r * lvh))}px`;
      }

      /* The copy's own bottom, relative to the BAND, measured after the
         chrome has moved it — the emblem is fitted below this, so
         "the headline never overlaps the mark" stays structural. */
      const rect = copy.getBoundingClientRect();
      heroBand.copyBottom = Math.max(
        0,
        Math.min(0.75, (rect.bottom - bandRect.top) / bandH),
      );
    };
    measureCopy();
    void document.fonts?.ready.then(measureCopy);


    /* The rotate surface tracks the emblem's projected box, which the
       scene publishes each frame. Written here on its own rAF because it
       is the only DOM that depends on a value produced inside the canvas;
       guarded on change so a still emblem writes nothing. */
    let grabFrame = 0;
    let lastBox = "";
    let lastDeg = NaN;
    let lastCard = -1;
    const placeGrab = (): void => {
      grabFrame = requestAnimationFrame(placeGrab);

      /* The feature card rides the SAME rAF — one loop, not two. The scene
         publishes `heroBand.cardOpacity` from the damped scrub; this
         writes OPACITY (and the matching visibility), nothing else: the
         card never carries a transform, so there is no position for the
         compositor to disagree with (the Gate 5 rule, and the owner's
         condition). Guarded on change at 1% steps, so a settled card
         costs a comparison. */
      const card = cardRef.current;
      if (card !== null) {
        const o = Math.round(heroBand.cardOpacity * 100) / 100;
        if (o !== lastCard) {
          lastCard = o;
          card.style.opacity = String(o);
          /* Explicit "visible" — an empty string would fall back to the
             class's `visibility: hidden` (the pre-rAF no-flash state). */
          card.style.visibility = o <= 0 ? "hidden" : "visible";
        }
      }

      const el = grabRef.current;
      if (el === null) return;
      const h = heroBand.hit;
      const gone = heroBand.curtained || h.w < 2 || heroBand.plateOpacity <= 0;
      if (gone) {
        // Cheap early-out: once the hero has left, this rAF runs for the
        // whole of Act 2 and should cost a comparison, not a string.
        if (lastBox !== "gone") {
          lastBox = "gone";
          el.style.display = "none";
        }
        return;
      }
      const deg = Math.round((heroView.yaw * 180) / Math.PI);
      if (deg !== lastDeg) {
        lastDeg = deg;
        el.setAttribute("aria-valuenow", String(deg));
      }
      const box = `${String(h.x | 0)},${String(h.y | 0)},${String(h.w | 0)},${String(h.h | 0)}`;
      if (box === lastBox) return;
      lastBox = box;
      el.style.display = "";
      el.style.transform = `translate3d(${String(h.x)}px, ${String(h.y)}px, 0)`;
      el.style.width = `${String(h.w)}px`;
      el.style.height = `${String(h.h)}px`;
    };
    grabFrame = requestAnimationFrame(placeGrab);

    window.addEventListener("resize", measureCopy);

    return () => {
      reveals?.();
      detach?.();
      io?.disconnect();
      cancelAnimationFrame(grabFrame);
      window.removeEventListener("resize", measureCopy);
      document.body.removeAttribute("data-hero-band");
      resetHeroBand();
    };
  }, []);

  /* ── The showcase scrub ──────────────────────────────────────────
     A passive listener mapping scroll over the hero track (band +
     runway) into heroScroll.target; the scene damps and consumes it
     entirely inside the canvas. Attached only while something can play
     it — reduced motion and a failed GL layer render no runway, so the
     page is exactly its pre-sequence self there. */
  useEffect(() => {
    const track = trackRef.current;
    if (track === null || !showOn) return undefined;
    return attachHeroScroll(track);
  }, [showOn]);

  /* The cue AND the hint are answered by the first scroll, whichever
     direction. A passive one-shot listener that adds a class / sets one
     piece of state — no per-frame write, and nothing that touches the hero.

     The hint goes too because it is only correctly placed at scroll 0: it
     is fixed just under the mark, so the moment the sheet rises past it the
     label is floating over the intro copy instead of over the thing it
     names. Its job — teach the drag on arrival — is done by then. */
  useEffect(() => {
    const off = (): void => {
      cueRef.current?.classList.add("cue-off");
      hintDismissed = true;
      setHintGone(true);
    };
    window.addEventListener("scroll", off, { passive: true, once: true });
    return () => {
      window.removeEventListener("scroll", off);
    };
  }, []);

  /* ── The curtain ─────────────────────────────────────────────────
     A LAYOUT effect, not a passive one. It runs after the DOM is in place
     but BEFORE the browser paints, so the very first painted frame already
     has the right answer — no flash of the plate or the mark when the page
     loads already scrolled (reload mid-page, scroll restoration, back/
     forward, a hash jump into Home).

     `attachCurtain` makes that first decision synchronously from cached
     numbers, then hands over to two IntersectionObserver sentinels. Its
     passive scroll listener stays armed as the fail-safe: it is what covers
     a browser without IntersectionObserver, and the restore race where the
     scroll position lands after React has mounted but before the observer
     has delivered anything. It compares `scrollY` against two cached
     numbers — no layout read, and it writes no transform. */
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    const hideMark = hideMarkRef.current;
    const showMark = showMarkRef.current;
    if (sheet === null || hideMark === null || showMark === null) return undefined;
    /* No React state rides on this. The rotate surface stays mounted and
       is covered by the sheet's own z-order — which is the design, and
       also keeps keyboard focus if someone tabbed to it before scrolling.
       So the whole curtain path is zero-render. */
    const handle = attachCurtain(sheet, hideMark, showMark);
    /* Fonts landing changes the sheet's height, which moves both
       thresholds. Cheap, and only on the two events that can move them. */
    void document.fonts?.ready.then(handle.remeasure);
    return handle.detach;
  }, []);

  /* ── The rotate gesture ──────────────────────────────────────────
     Same law as the showroom's stage (src/showroom.ts `dragRotate`): the
     emblem is dragged exactly like the products, so the numbers are
     shared rather than re-invented.

     The one real difference is `touch-action: pan-y` on the surface. The
     showroom page does not scroll, so it can take every touch with
     `touch-action: none`; the hero sits on a page that must still scroll
     under a thumb. `pan-y` makes the BROWSER arbitrate: a vertical drag
     is consumed as a page scroll and we are sent `pointercancel`, which
     ends the drag WITHOUT handing on any velocity — so a flick that
     became a scroll can never also spin the mark. */
  const drag = useRef({ id: -1, x: 0, y: 0, v: 0, t: 0 });

  const onGrabDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already lifted (or synthetic) — rotation still works; the
         capture only guards against losing moves outside the surface */
    }
    if (drag.current.id !== -1) return; // one finger; no pinch, no zoom
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, v: 0, t: performance.now() };
    heroBeginDrag();
    hintDismissed = true;
    setHintGone(true);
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
    // Exponential smoothing keeps one jittery event from launching the mark.
    d.v = d.v * 0.7 + ((dx * HERO_ROT_PER_PX) / dt) * 1000 * 0.3;
    heroDragRotate(dx, dy);
  }, []);

  const endGrab = useCallback((e: ReactPointerEvent<HTMLDivElement>, keep: boolean) => {
    const d = drag.current;
    if (d.id !== e.pointerId) return;
    d.id = -1;
    heroEndDrag(d.v, keep);
  }, []);
  const onGrabUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      endGrab(e, true);
    },
    [endGrab],
  );
  const onGrabCancel = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      endGrab(e, false);
    },
    [endGrab],
  );

  /* Keyboard: the showroom's surface is `aria-hidden` and unreachable, so
     this is an addition rather than a match. A rotation about one axis
     with a floor and a ceiling IS a slider, so that is the role — screen
     readers then announce the angle rather than an anonymous widget. */
  const STEP = 5 * (Math.PI / 180);
  const onGrabKey = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      let d = 0;
      if (e.key === "ArrowLeft") d = -STEP;
      else if (e.key === "ArrowRight") d = STEP;
      else if (e.key === "Home") {
        e.preventDefault();
        heroView.yaw = 0;
        heroView.pitch = 0;
        heroView.yawV = 0;
        heroView.lastInteract = performance.now();
        hintDismissed = true;
    setHintGone(true);
        return;
      } else return;
      e.preventDefault();
      heroView.yawV = 0;
      heroDragRotate(d / HERO_ROT_PER_PX, 0);
      hintDismissed = true;
    setHintGone(true);
    },
    [STEP],
  );

  return (
    <div className="page page-home" ref={root}>
      {/* ── Act 0: the cinematic band ──────────────────────────────────
          The plate itself lives in App (below the canvas). The TRACK is the
          scroll runway and the BAND is what pins over it — the track's extra
          height is literally the distance the emblem takes to assemble.

          The h1 is the only thing in here. The dark ceiling it sits on
          measures 9.1:1 against #F0F6F4 on the worst frame's brightest 1%,
          while every other zone of the clip fails without a scrim — so the
          eyebrow, the sub and the CTAs are all in the section below, on the
          themed page at the page's own contrast. */}
      {/* THE HERO TRACK: the band plus the showcase runway. Its height is
          what both scroll films measure — heroScroll runs 0→1 across it,
          and Act 2's homeScroll begins at its end. With no runway (reduced
          motion, failed GL) it is exactly the band, and everything reads
          as it did before the sequence existed. */}
      <div className="hero-track" ref={trackRef}>
        <section className="home-band" ref={bandRef}>
          <div className="band-copy" ref={heroPanel}>
          {/* The two lines are grid ROWS, so nothing visual separates them
              in the DOM: without the explicit space the heading's text
              serialized as one glued word ("…movementtrack") for copy,
              indexing and the accessible name. The space lives INSIDE the
              first span on purpose — a bare text node between the spans
              would become a third grid item (an extra row), while a
              trailing space collapses at end-of-line in both directions,
              so the rendering is byte-identical. */}
          <h1 className="reveal">
            <span>{BRAND.taglineA[l]} </span>
            <span className="accent">{BRAND.taglineB[l]}</span>
          </h1>
          </div>

          {/* The rotate surface. Sized and positioned every frame from the
              emblem's own projected box (heroBand.hit), so it covers the
              mark and nothing else — it can never sit over the nav, the
              heading or the CTAs. It could not reach the nav even if it
              were bigger: `.site-nav` is z-index 36 and `.hud` 30, both
              above `main`'s 10. */}
          <div
            ref={grabRef}
            className="hero-grab"
            role="slider"
            tabIndex={0}
            aria-label={COPY.heroRotateLabel[l]}
            aria-valuemin={-Math.round((HERO_MAX_YAW * 180) / Math.PI)}
            aria-valuemax={Math.round((HERO_MAX_YAW * 180) / Math.PI)}
            onPointerDown={onGrabDown}
            onPointerMove={onGrabMove}
            onPointerUp={onGrabUp}
            onPointerCancel={onGrabCancel}
            onKeyDown={onGrabKey}
          />
        </section>

        {/* The showcase runway — pure scroll travel, no content. The h1
            above scrolls away NATIVELY across the first ~tenth of it (it
            lives in the band's top sixth), which is the reference's
            "copy leaves" beat with zero writes of any kind. */}
        {showOn && (
          <div
            className="hero-runway"
            style={{ height: `${String(phone ? HERO_SHOW.runwayPhone : HERO_SHOW.runwayDesktop)}lvh` }}
            aria-hidden="true"
          />
        )}
      </div>

      {/* The sequence's feature card. FIXED, non-interactive, and written
          by exactly one property — opacity — from the same rAF that sizes
          the rotate surface; the scene publishes the value off the damped
          scrub. aria-hidden: it is a visual flourish whose facts all stand
          as real text elsewhere (licences + stats + vision in the curtain
          below); a mid-scroll apparition would only disorient a reader. */}
      {showOn && (
        <aside className="hero-card" ref={cardRef} aria-hidden="true">
          <p className="hero-card-eyebrow mono" dir="ltr">
            {HERO_SHOWCASE.eyebrow}
          </p>
          <p className="hero-card-title">{HERO_SHOWCASE.title[l]}</p>
          <ul className="hero-card-bullets">
            {HERO_SHOWCASE.bullets.map((b) => (
              <li key={b.en}>{b[l]}</li>
            ))}
          </ul>
        </aside>
      )}

      {/* ── The band's other half: everything that needed a scrim is here
             instead, on the themed background at the page's own contrast. */}
      {/* Same words as the showroom's hint: one gesture, taught once. It
          needs its own plate — the area under the mark measures p99
          luminance 0.4959, where even white text is 1.76:1. FIXED for the
          same reason as the cue below: it labels the fixed emblem, so
          scrolling it with the band walked it straight over the mark. */}
      {!hintGone && <p className="hero-hint">{COPY.showroom.rotateHint[l]}</p>}

      {/* Scroll invitation. FIXED, not parked in the band: as a child of
          the band it scrolled up and landed on top of the fixed emblem —
          measured 6963px² of overlap. Fixed at the foot of the viewport it
          cannot reach the mark, and it is dismissed by a one-shot class on
          the first scroll (see the effect above) rather than by anything
          per-frame. */}
      <div className="scroll-cue" ref={cueRef} aria-hidden="true">
        <span>{COPY.cue[l]}</span>
        <span className="mono">SCROLL</span>
        <span className="cue-line" />
      </div>

      {/* THE CURTAIN. An opaque sheet in `main` (z-index 10), which already
          sits above the fixed plate and canvas (both z-index 0), so it
          slides up over the hero on the compositor with no JavaScript in
          the path. Its background is `var(--bg)` — the same token
          `.stage-flat` paints behind the canvas — so the edge where the
          hero hands over to Act 2 cannot be seen.

          It is taller than the viewport on purpose: the extra height is the
          window in which the hero can be swapped out unseen. See
          `--curtain-extra`. */}
      <section className="home-intro" ref={sheetRef}>
        {/* The two sentinels. Hidden, zero-size, placed inside the covering
            window: the hero is dropped when the first passes the viewport
            top and picked back up when the second comes back below it. */}
        <div className="curtain-mark curtain-mark-show" ref={showMarkRef} aria-hidden="true" />
        <div className="curtain-mark curtain-mark-hide" ref={hideMarkRef} aria-hidden="true" />
        {/* The licence badge lives here, not on the plate: it is not headline
            material, it cost ~40px of the only dark strip in the frame, and
            it carries a backdrop-filter that must not sit over the canvas. */}
        <p className="eyebrow reveal">
          <span className="eyebrow-dot" />
          {BRAND.licenses[0][l]}
        </p>
        <p className="sub reveal">{BRAND.sub[l]}</p>
        <div className="cta-row reveal">
          <a className="btn primary" href={hrefFor("products")}>
            {l === "ar" ? "استكشف المنتجات" : "Explore products"}
          </a>
          <a className="btn" href={hrefFor("requests")}>
            {l === "ar" ? "اطلب عرض سعر" : "Request a quote"}
          </a>
        </div>

        {/* Act 2's header, lifted out of `.home-map`. Same copy, same
            components — it now occupies the part of the sheet that exists
            only so the hero can be hidden behind it, and introduces the
            map the visitor is about to scroll into. */}
        <div className="copy-block map-intro">
          <p className="kicker mono reveal">{HOME_MAP.kicker}</p>
          <h2 className="reveal">{HOME_MAP.h2[l]}</h2>
          <p className="lead reveal">{HOME_MAP.lead[l]}</p>
          <div className="stats reveal">
            {STATS.map((stat) => (
              <Counter key={stat.tag} value={stat.value} suffix={stat.suffix} en={stat.tag} ar={stat.label[l]} />
            ))}
          </div>
        </div>
      </section>

      {/* ── Act 2: Kingdom network + figures (the film's landing) ──────── */}
      {/* Act 2's STAGE. Its header moved up into the curtain (above): the
          sheet has to be taller than the viewport so the hero can be swapped
          out unseen, and that spare height is better spent introducing the
          map than left blank — measured 543px of empty sheet before any
          content, which read as a bug. The section keeps its `min-height`,
          so the film's scroll travel is unchanged. */}
      <section className="home-map" ref={mapSection} aria-hidden="true" />

      {/* ── Act 3: the connected-bus tour (Gate 12) ──────────────────────
          Purely additive BELOW Act 2: homeScroll still measures
          `.home-map`, so the curtain and the map film are untouched. The
          tour attaches its own store only when it can play (same `showOn`
          contract as the hero runway); otherwise it renders the static
          drawing + all eight stops as plain cards. */}
      <FleetTour live={showOn} />

      {/* ── Solution domains + contact ─────────────────────────────────── */}
      <section className="home-tail">
        <p className="kicker mono reveal">07 // SOLUTIONS</p>
        <h2 className="reveal">{l === "ar" ? "ثلاثون حلًا في أربعة مجالات" : "Thirty solutions across four domains"}</h2>

        <div className="domains reveal">
          {DOMAINS.map((domain) => (
            <article className="domain" key={domain.tag}>
              {/* Real <img> (not CSS background) so the browser can defer
                  the fetch until this block approaches the viewport. */}
              <img className="domain-photo" src={domain.image} alt="" loading="lazy" decoding="async" />
              <span className="domain-scrim" />
              <span className="domain-count mono" dir="ltr">
                {String(domain.count).padStart(2, "0")}
              </span>
              <span className="domain-name">{domain.name[l]}</span>
              <span className="domain-en mono">{domain.tag}</span>
              <ul className="domain-list">
                {domain.solutions.map((solution) => (
                  <li key={solution.en}>{solution[l]}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>

        <div className="contact reveal">
          <a href={`tel:${CONTACT.phone}`} className="contact-item">
            <span className="mono" dir="ltr">
              {CONTACT.phone}
            </span>
            <span>{CONTACT.labels.call[l]}</span>
          </a>
          <a href={`mailto:${CONTACT.email}`} className="contact-item">
            <span className="mono" dir="ltr">
              {CONTACT.email}
            </span>
            <span>{CONTACT.labels.mail[l]}</span>
          </a>
          <a href={`https://${CONTACT.site}`} target="_blank" rel="noopener noreferrer" className="contact-item">
            <span className="mono" dir="ltr">
              {CONTACT.site}
            </span>
            <span>{CONTACT.labels.group[l]}</span>
          </a>
        </div>
      </section>
    </div>
  );
}
