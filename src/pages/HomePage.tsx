import { useEffect, useRef } from "react";
import type { JSX } from "react";

import { BRAND, CONTACT, COPY, DOMAINS, HOME_MAP, STATS } from "../content";
import { heroBand, resetHeroBand, writePlateOpacity } from "../heroAnchor";
import { attachHomeScroll } from "../homeScroll";
import { useLocale } from "../locale";
import { phase } from "../motion";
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
  const bandRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = root.current;
    const reveals = el === null ? undefined : initReveals(el);
    const end = mapSection.current;
    let detach: (() => void) | undefined;
    if (end !== null) {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      detach = attachHomeScroll(end, (t) => {
        // DOM side of the passage, written directly on the passive
        // listener (no React churn): the hero glass yields before the
        // logo's Z-flight begins, and the cue dies on first movement.
        // Reduced motion keeps both fully opaque and readable.
        if (reduced) return;
        const panel = heroPanel.current;
        if (panel !== null) {
          const o = 1 - phase(t, 0.26, 0.46);
          panel.style.opacity = String(o);
          panel.style.pointerEvents = o < 0.4 ? "none" : "";
        }
        const cue = cueRef.current;
        if (cue !== null) cue.style.opacity = String(Math.max(0, 1 - t * 7));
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
      const rect = copy.getBoundingClientRect();
      heroBand.copyBottom = Math.max(
        0,
        Math.min(0.75, (rect.bottom + window.scrollY) / Math.max(1, window.innerHeight)),
      );
    };
    measureCopy();
    void document.fonts?.ready.then(measureCopy);

    const onPlate = (): void => {
      const height = band === null ? window.innerHeight : band.offsetHeight;
      // Fully faded a little before the band leaves, so the clear is already
      // opaque by the time anything of Act 2 can be on screen.
      const travel = Math.max(1, height * 0.85);
      writePlateOpacity(1 - Math.min(1, Math.max(0, window.scrollY / travel)));
    };
    onPlate();
    window.addEventListener("scroll", onPlate, { passive: true });
    window.addEventListener("resize", onPlate);
    window.addEventListener("resize", measureCopy);

    return () => {
      reveals?.();
      detach?.();
      io?.disconnect();
      window.removeEventListener("scroll", onPlate);
      window.removeEventListener("resize", onPlate);
      window.removeEventListener("resize", measureCopy);
      document.body.removeAttribute("data-hero-band");
      resetHeroBand();
    };
  }, []);

  return (
    <div className="page page-home" ref={root}>
      {/* ── Act 0: the cinematic band ──────────────────────────────────
          The plate itself lives in App (below the canvas); this section is
          the band's BOX — it sizes the scroll runway and carries the copy
          that sits on the plate. Only the eyebrow and the h1 are here: the
          dark ceiling they sit on measures 9.1:1 against #F0F6F4 on the
          worst frame's brightest 1%, while every other zone of the clip
          fails without a scrim. The sub and the CTAs are the section below,
          on the themed page. */}
      <section className="home-band" ref={bandRef}>
        <div className="band-copy" ref={heroPanel}>
          <p className="eyebrow reveal">
            <span className="eyebrow-dot" />
            {BRAND.licenses[0][l]}
          </p>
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
      </section>

      {/* ── The band's other half: everything that needed a scrim is here
             instead, on the themed background at the page's own contrast. */}
      <section className="home-intro">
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
