import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { JSX } from "react";

import { COPY, PAGE_TITLES } from "./content";
import { useLocale } from "./locale";
import { FLAGS } from "./perf/probe";
import { HomePage } from "./pages/HomePage";
import { ProductsPage } from "./pages/ProductsPage";
import { RequestsPage } from "./pages/RequestsPage";
import { SupportPage } from "./pages/SupportPage";
import { POSTER } from "./poster/flag";
import { routeHas3D, useRoute } from "./router";
import { HeroPlate } from "./ui/HeroPlate";
import { SceneBoundary } from "./three/SceneBoundary";
import { LangToggle } from "./ui/LangToggle";
import { PageFooter } from "./ui/PageFooter";
import { ThemeToggle } from "./ui/ThemeToggle";
import { TopNav } from "./ui/TopNav";

/**
 * The 3D stage — the whole three/fiber/drei graph — behind a dynamic
 * import, so a route with no 3D never downloads it (that chunk is ~341 kB
 * gzip, and Support/Requests were paying it to render an empty scene).
 */
const Stage = lazy(() => import("./three/Stage").then((m) => ({ default: m.Stage })));

/**
 * App shell: the persistent 3D stage behind everything (fail-soft via
 * SceneBoundary — without WebGL, or if the 3D chunk itself fails to load,
 * the pages still render completely on the themed body), the fixed chrome
 * (nav + toggles), and the routed page. Theme, locale and route are three
 * independent singleton stores; a navigation never touches the other two,
 * so they stay in sync by construction — no reload, no re-mount of the
 * canvas.
 *
 * The stage mounts on the first 3D route of the session and then STAYS
 * mounted: one WebGL context, one PMREM environment and one lighting rig
 * for the whole session, exactly as before. On a route with no 3D it parks
 * its render loop instead (see Stage.tsx) — nothing to draw, nothing
 * drawn, and returning is a prop flip rather than a new context.
 */
export function App(): JSX.Element {
  const route = useRoute();
  const locale = useLocale();
  const firstRoute = useRef(true);

  /* Sticky: true from the first 3D route onward, so Home ⇄ Products ⇄
     detail never remount the canvas. Seeded from the CURRENT route, so a
     direct load of a 3D route mounts the stage on the first render with no
     extra tick. Unconditional hooks — a conditional one here is what the
     old React #310 crash was made of. */
  const needs3D = routeHas3D(route);
  const [stageLoaded, setStageLoaded] = useState(needs3D);
  useEffect(() => {
    if (needs3D) setStageLoaded(true);
  }, [needs3D]);
  const showStage = !FLAGS.nocanvas && stageLoaded;

  useEffect(() => {
    document.title = PAGE_TITLES[route][locale];
  }, [route, locale]);

  // Route change = new document: scroll to top and hand focus to the main
  // landmark so keyboard/screen-reader users land on the new page's start.
  // (Skipped on first paint — stealing initial focus is hostile.)
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false;
      return;
    }
    window.scrollTo(0, 0);
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [route]);

  return (
    <>
      {/* Skip link — first in the DOM, so it is the first stop in every
          route's tab ring. A BUTTON, not an anchor: every route here is a
          hash fragment, so an href="#main" would be parsed as a route and
          navigate the app. Moving focus to the <main> landmark directly
          skips the chrome without touching location.hash. */}
      <button
        type="button"
        className="skip-link"
        onClick={() => {
          document.getElementById("main")?.focus();
        }}
      >
        {COPY.skipToContent[locale]}
      </button>
      {/* The themed backdrop in CSS: the canvas colour plus the post
          stack's vignette. It is what a route with no 3D shows, and what
          covers the window while the 3D chunk streams in — so there is no
          flicker on the way into a 3D route. Declared BEFORE the canvas at
          the same z-index: the live canvas is opaque and simply paints
          over it. Skipped in poster capture, where the canvas is
          transparent on purpose and anything behind it would bake into
          the poster's alpha. */}
      {!POSTER.on && <div className="stage stage-flat" aria-hidden="true" />}

      {/* The Home hero's plate — CSS gradients, then poster, then video.
          Mounted HERE rather than in HomePage because `main` is
          `position: relative; z-index: 10` and therefore a stacking context:
          a fixed z-0 layer declared inside it could never sit under the
          canvas. Between .stage-flat and .stage, so the canvas (transparent
          while the plate is up) composites over it. */}
      {route === "home" && !POSTER.on && <HeroPlate />}

      {/* ?nocanvas=1 drops the whole 3D layer - the harness baseline. */}
      {showStage && (
        <SceneBoundary>
          <Suspense fallback={null}>
            <Stage />
          </Suspense>
        </SceneBoundary>
      )}
      <TopNav />
      <main id="main" tabIndex={-1}>
        {route === "home" && <HomePage />}
        {route === "products" && <ProductsPage />}
        {route === "support" && <SupportPage />}
        {route === "requests" && <RequestsPage />}
        <PageFooter />
      </main>
      <ThemeToggle />
      <LangToggle />
    </>
  );
}
