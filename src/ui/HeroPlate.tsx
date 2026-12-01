import { useEffect, useRef, useState } from "react";
import type { JSX } from "react";

import {
  ANCHOR_X,
  ANCHOR_Y,
  heroBand,
  heroWantsVideo,
  loopPhase,
  setPlateSink,
} from "../heroAnchor";
import type { PlateMode, PlatePose } from "../heroAnchor";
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

  /* ── The release, and its ORDERING ─────────────────────────────────
     The runway publishes a pose; this is the only thing that touches the DOM
     for it, so the sequence lives in one place.

     The plate SLIDES off the top rather than cross-fading — a cross-fade is
     what made the Gate 3 exit feel abrupt. The transform comes from the same
     rAF read as the emblem's anchor, so the two move together and the emblem
     stays on the platform throughout. `opacity` is still honoured so the
     reduced-motion and fallback paths work unchanged.

     Collapsing the box while it is still on screen is the one way this
     flickers, so: reach the gone state FIRST and only then hide and pause;
     on the way back, show BEFORE the pose leaves the gone state. */
  useEffect(() => {
    let hidden = false;
    let raf = 0;
    const sink = (pose: PlatePose): void => {
      const el = rootRef.current;
      if (el === null) return;
      const gone = pose.opacity <= 0 || pose.translateY <= -el.offsetHeight + 0.5;
      if (gone) {
        el.style.opacity = String(pose.opacity);
        el.style.transform = `translate3d(0, ${String(pose.translateY)}px, 0)`;
        if (hidden) return;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          hidden = true;
          el.style.visibility = "hidden";
          videoRef.current?.pause();
        });
        return;
      }
      if (hidden) {
        hidden = false;
        cancelAnimationFrame(raf);
        el.style.visibility = "";
        // Read back so the un-hide cannot be coalesced with the pose write
        // into one frame that paints at the wrong place.
        void el.offsetHeight;
      }
      el.style.opacity = String(pose.opacity);
      el.style.transform = `translate3d(0, ${String(pose.translateY)}px, 0)`;
    };
    setPlateSink(sink);
    /* Catch-up write, in case a pose was published before this sink
       existed. The band height comes from the PLATE's own box, never
       from `window.innerHeight`: the plate is `100lvh`, and with an
       iOS toolbar expanded `innerHeight` is ~90px smaller than that.
       Using it here would place the plate at a different offset from
       the one the runway's rAF computes for the emblem's anchor, and
       the emblem would sit off the platform until the next scroll
       event corrected it. */
    const el0 = rootRef.current;
    sink({
      opacity: heroBand.plateOpacity,
      translateY: -heroBand.release * (el0 === null ? 0 : el0.offsetHeight),
    });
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
