import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { JSX } from "react";

import {
  ANCHOR_X,
  ANCHOR_Y,
  heroBand,
  heroWantsVideo,
  loopPhase,
  setPlateSink,
} from "../heroAnchor";
import type { PlateMode } from "../heroAnchor";
import { setPlateState } from "../perf/timeline";
import { useIsCoarse } from "../responsive";

/**
 * The Home hero's plate — everything BEHIND the canvas.
 *
 * It is rendered by App, not by HomePage, because `main` is
 * `position: relative; z-index: 10` and therefore a stacking context: a
 * fixed, z-0 layer declared inside it could never sit under the canvas. This
 * mounts next to `.stage-flat`, in the same fixed z-0 stack, so the painting
 * order is:
 *
 *     .stage-flat  (themed colour + the measured CSS vignette)
 *     .hero-plate  (this: CSS gradients -> poster -> video)
 *     .hero-scrim  (a plain gradient for the headline's contrast)
 *     .stage       (the canvas, transparent while the plate is up)
 *     main         (the copy)
 *
 * THREE LAYERS, one direction. The CSS plate is always painted; the poster
 * covers it when it loads; the video covers the poster when it plays. The
 * state only ever ADVANCES on success and collapses straight back to "css" on
 * any error, so a failure can never flicker between layers — and because the
 * plate is a painted layer rather than an empty box, a 404 at any level shows
 * a finished composition rather than a hole.
 *
 * With HERO_MEDIA off (every committed build) the whole media branch is
 * dead-code-eliminated and this is the CSS plate alone.
 */

/** The anchor, as CSS percentages. Pinning `object-position` to the platform
 *  itself is what makes the anchor aspect-free: under `object-fit: cover` the
 *  point at fraction f of the image lands at fraction f of the box on the
 *  cropped axis exactly when object-position is f. */
const OBJECT_POSITION = `${String(ANCHOR_X * 100)}% ${String(ANCHOR_Y * 100)}%`;

export function HeroPlate(): JSX.Element {
  const coarse = useIsCoarse();
  const wantsVideo = __HERO_MEDIA__ && heroWantsVideo(coarse);
  const [mode, setMode] = useState<PlateMode>("css");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const advance = (next: PlateMode): void => {
    setMode(next);
    heroBand.mode = next;
    setPlateState(next);
  };
  const collapse = (why: string): void => {
    setMode("css");
    heroBand.mode = "css";
    setPlateState("css");
    // The one deliberate console call here, matching SceneBoundary's: a
    // degraded-but-working hero should still leave a trace.
    console.error(`hero plate: falling back to the CSS plate (${why})`);
  };

  /* ── The curtain, and its ORDERING ─────────────────────────────────
     The plate NEVER MOVES. It is fixed and static, and the page scrolls
     over it. All this sink carries is whether the curtain has covered it.

     Gate 4 pushed a transform through here so the plate could slide away
     under the scroll, from the same rAF read as the emblem's anchor. The
     two stayed glued to each other and both came adrift of the page, which
     the compositor was scrolling: measured 83 dropped frames and a 826ms
     frame on one fling, with a blank strip opening at the plate's edge.
     There is no transform here any more, and nothing to keep in sync.

     Hiding is still ordered: paint the hidden state first, THEN pause the
     decoder a frame later, so a reveal that arrives immediately after
     (a flick back up) never catches the video mid-pause.

     A LAYOUT effect, and that matters. HomePage decides the curtain in its
     own layout effect, so if this sink were registered passively it would
     not exist yet: `writePlate` would publish into a null sink, the plate
     would paint VISIBLE for one frame, and only the catch-up below would
     fix it — after the flash. Measured exactly one such frame when loading
     already scrolled past the curtain. This component is declared before
     <main> in App, so its layout effect runs first and the sink is in
     place before HomePage asks for anything. */
  useLayoutEffect(() => {
    let hidden = false;
    let raf = 0;
    const sink = (next: boolean): void => {
      const el = rootRef.current;
      if (el === null) return;
      if (next) {
        if (hidden) return;
        hidden = true;
        el.style.visibility = "hidden";
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          videoRef.current?.pause();
        });
        return;
      }
      if (!hidden) return;
      hidden = false;
      cancelAnimationFrame(raf);
      el.style.visibility = "";
      heroBand.syncVideo?.();
    };
    setPlateSink(sink);
    // Catch-up, in case the curtain was already decided before this mounted
    // (a reload landing mid-page restores the scroll before React runs).
    sink(heroBand.curtained);
    return () => {
      setPlateSink(null);
      cancelAnimationFrame(raf);
    };
  }, []);

  /* ── Video lifecycle ─────────────────────────────────────────────────── */
  useEffect(() => {
    if (!__HERO_MEDIA__ || !wantsVideo) return undefined;
    const video = videoRef.current;
    if (video === null) return undefined;

    const connection = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    const thrifty =
      connection?.saveData === true ||
      /^(slow-2g|2g|3g)$/.test(connection?.effectiveType ?? "") ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (thrifty) {
      // preload="none" means not a byte has been fetched, and none will be.
      return undefined;
    }

    let cancelled = false;
    const tryPlay = (): void => {
      if (cancelled || !heroBand.visible) return;
      // iOS needs muted + playsinline (both set); a rejection is still
      // possible (Low Power Mode) and must degrade silently.
      video.play().then(
        () => {
          if (!cancelled) advance("video");
        },
        () => {
          /* stay on the poster */
        },
      );
    };

    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idle = 0;
    let timer = 0;
    const start = (): void => {
      if (typeof w.requestIdleCallback === "function") {
        idle = w.requestIdleCallback(tryPlay, { timeout: 2000 });
      } else {
        timer = window.setTimeout(tryPlay, 800);
      }
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });

    // Pause off screen and in a hidden tab. currentTime is NEVER reset, so
    // resuming continues the pass and the logo's anchor does not snap.
    const sync = (): void => {
      if (document.visibilityState !== "visible" || !heroBand.visible) video.pause();
      else if (video.paused && heroBand.mode === "video") void video.play().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", sync);

    const onTime = (): void => {
      heroBand.phase = loopPhase(video.currentTime);
    };
    const onError = (): void => {
      collapse(`video error code ${String(video.error?.code ?? "?")}`);
    };
    video.addEventListener("timeupdate", onTime);
    // A seek while PAUSED fires `seeked` but not necessarily `timeupdate`,
    // and the anchor must follow the frame that is actually on screen.
    video.addEventListener("seeked", onTime);
    video.addEventListener("loadedmetadata", onTime);
    video.addEventListener("error", onError);

    heroBand.syncVideo = sync;
    return () => {
      cancelled = true;
      heroBand.syncVideo = null;
      if (idle !== 0) w.cancelIdleCallback?.(idle);
      if (timer !== 0) window.clearTimeout(timer);
      window.removeEventListener("load", start);
      document.removeEventListener("visibilitychange", sync);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("seeked", onTime);
      video.removeEventListener("loadedmetadata", onTime);
      video.removeEventListener("error", onError);
      video.pause();
    };
    // `wantsVideo` is fixed for the life of this mount (the pointer class does
    // not change mid-session in practice, and a change remounts via App).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsVideo]);

  return (
    <div className="hero-plate" ref={rootRef} aria-hidden="true" data-mode={mode}>
      {/* Base layer: always painted, so nothing below can ever show through. */}
      <div className="hero-plate-css" />

      {__HERO_MEDIA__ && wantsVideo && (
        <>
          {/* An <img>, not <video poster>: a failed poster attribute fires no
              event and silently leaves the element's own background showing,
              whereas onError both tells us and lets the node go — so a broken
              image glyph is not reachable. */}
          <img
            className="hero-plate-poster"
            src="/media/hero-poster.webp"
            alt=""
            aria-hidden="true"
            decoding="async"
            style={{ objectPosition: OBJECT_POSITION }}
            onLoad={() => {
              if (heroBand.mode === "css") advance("poster");
            }}
            onError={() => {
              collapse("poster 404");
            }}
          />
          <video
            className="hero-plate-video"
            ref={videoRef}
            muted
            playsInline
            loop
            preload="none"
            aria-hidden="true"
            tabIndex={-1}
            src="/media/hero-854.mp4"
            style={{ objectPosition: OBJECT_POSITION }}
          />
        </>
      )}

      {/* Headline scrim, above the plate and below the canvas: it darkens the
          plate for the copy's contrast without touching the 3D emblem. */}
      <div className="hero-plate-scrim" />
    </div>
  );
}
