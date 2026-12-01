import { useEffect, useRef } from "react";
import type { JSX } from "react";

import { BRAND, CONTACT, COPY, DOMAINS, HOME_MAP, STATS } from "../content";
import { attachHeroScroll, heroBand, resetHeroBand } from "../heroAnchor";
import { attachHomeScroll } from "../homeScroll";
import { useLocale } from "../locale";
import { hrefFor } from "../router";
import { Counter } from "../ui/Counter";
import { initReveals } from "../ui/reveal";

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
  const bandRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = root.current;
    const reveals = el === null ? undefined : initReveals(el);
    const end = mapSection.current;
    let detach: (() => void) | undefined;
    if (end !== null) {
      /* No DOM callback any more: the band's own elements — the headline
         and the scroll cue — are written by the runway, which is the only
         thing that knows `p`. Act 2's film starts where that runway ends,
         not at the document top. */
      detach = attachHomeScroll(end, () => {
        const track = trackRef.current;
        const band = bandRef.current;
        if (track === null || band === null) return 0;
        return Math.max(0, track.offsetTop + track.offsetHeight - band.offsetHeight);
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
    const band = bandRef.current;
    let io: IntersectionObserver | undefined;
    if (band !== null) {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry === undefined) return;
          heroBand.visible = entry.isIntersecting;
          heroBand.syncVideo?.();
          // Scopes the chrome treatment: while the band owns the viewport the
          // nav pill and toggles drop their backdrop-filter (a flicker
          // suspect, and a per-video-frame blur) for a solid background that
          // also fixes their contrast over the plate.
          document.body.toggleAttribute("data-hero-band", entry.isIntersecting);
        },
        { rootMargin: "10% 0px" },
      );
      io.observe(band);
    }

    /* Measure where the copy actually ends, so the emblem can be fitted
       beneath it. Re-measured on resize and once the webfonts land, because
       Arabic and Latin wrap the heading to different line counts. */
    const measureCopy = (): void => {
      const copy = heroPanel.current;
      if (copy === null) return;
      const band = bandRef.current;
      if (band === null) return;
      /* Measured RELATIVE TO THE BAND, not to the document. The band is
         `position: sticky` now, so its viewport rect stops tracking its
         document offset the moment it pins — the old `rect.bottom +
         scrollY` form would have grown without bound as the runway was
         scrolled, and clamped the emblem to its floor on any mid-scroll
         resize. The band's own height is also the right denominator: the
         fit is a fraction of the band, and the band is `100lvh`. */
      const rect = copy.getBoundingClientRect();
      const bandRect = band.getBoundingClientRect();
      heroBand.copyBottom = Math.max(
        0,
        Math.min(0.75, (rect.bottom - bandRect.top) / Math.max(1, band.offsetHeight)),
      );
    };
    measureCopy();
    void document.fonts?.ready.then(measureCopy);

    /* The runway. One passive listener + one rAF inside heroAnchor drives
       the assembly, the headline fade and the release — and crucially drives
       the plate's transform and the emblem's anchor from the SAME scroll
       read, so they cannot drift apart. */
    const track = trackRef.current;
    const detachRunway =
      track !== null && band !== null
        ? attachHeroScroll(track, band, heroPanel.current, cueRef.current)
        : undefined;

    window.addEventListener("resize", measureCopy);

    return () => {
      reveals?.();
      detach?.();
      io?.disconnect();
      detachRunway?.();
      window.removeEventListener("resize", measureCopy);
      document.body.removeAttribute("data-hero-band");
      resetHeroBand();
    };
  }, []);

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
      <section className="home-band-track" ref={trackRef}>
        <div className="home-band" ref={bandRef}>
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

          {/* Scroll invitation — parked at the band's foot. */}
          <div className="scroll-cue" ref={cueRef} aria-hidden="true">
            <span>{COPY.cue[l]}</span>
            <span className="mono">SCROLL</span>
            <span className="cue-line" />
          </div>
        </div>
      </section>

      {/* ── The band's other half: everything that needed a scrim is here
             instead, on the themed background at the page's own contrast. */}
      <section className="home-intro">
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
      </section>

      {/* ── Act 2: Kingdom network + figures (the film's landing) ──────── */}
      <section className="home-map" ref={mapSection}>
        <div className="copy-block">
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
