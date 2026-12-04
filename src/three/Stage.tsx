import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

import { COPY, isVisibleProductId } from "../content";
import { dampFleet, fleetTour } from "../fleetTour";
import { dampHomeScroll } from "../homeScroll";
import { getLocale, useLocale } from "../locale";
import { dampK, lerp, motionState, phase } from "../motion";
import { bumpDiag, FLAGS, PERF, timedFrame } from "../perf/probe";
import { suspenseFallback } from "../perf/SuspenseProbe";
import { heroBand } from "../heroAnchor";
import { logEvent, wrapRendererCalls } from "../perf/timeline";
import { POSTER } from "../poster/flag";
import { useProduct } from "../productState";
import { bindStageVeil, sectionShow, useSectionStage } from "../productSections";
import {
  useIsCoarse,
  useIsMobile,
  useViewportTier,
  viewport,
} from "../responsive";
import type { ViewportTier } from "../responsive";
import { getRoute, routeHas3D, useRoute } from "../router";
import type { Route } from "../router";
import { showroomState } from "../showroom";
import { notifyContextRestored, useGlGeneration } from "./glRecovery";
import { getTheme, SCENE, useTheme } from "../theme";
import { CityScape3D } from "./CityScape3D";
import { Collar3D } from "./Collar3D";
import { fleetCameraPose } from "./fleetGeometry";
import { FleetVehicle3D } from "./FleetVehicle3D";
import { FmcDevice } from "./FmcDevice";
import { KsaMap3D } from "./KsaMap3D";
import { PairStage } from "./PairStage";
import { evictHeroLogo, HeroLogo3D } from "./HeroLogo3D";
import { ShowroomRig } from "./ShowroomRig";
import { SimpleDevice } from "./SimpleDevice";
import { Tracker } from "./Tracker";

/** Post stack loads on demand — touch devices never fetch its chunks. */
const Effects = lazy(() => import("./Effects"));

/** Renderer-counter probe. Lazy like Effects, and only ever rendered under
 *  ?perf=1, so it is absent from a normal visitor's bundle AND graph. */
const GlProbe = lazy(() => import("../perf/GlProbe"));

/**
 * The persistent 3D stage: ONE fixed full-viewport canvas behind the DOM
 * for the whole app session. Routes swap the scene CONTENT as React
 * subtrees — each showcase disposes its geometry, materials and loader
 * cache on unmount — while the WebGL context, the PMREM environment and
 * the lighting rig survive every navigation (no context churn, no
 * re-upload of the IBL).
 *
 *  · home      → the 3D brand logo floating over the Kingdom map
 *  · products  → the active product showcase (tracker / collar / city)
 *  · support, requests → nothing is staged, so the render loop PARKS
 *    (frameloop "demand"): one frame is painted to clear the outgoing
 *    scene and then the canvas draws nothing at all until a 3D route
 *    returns. The context, the PMREM environment and the lighting rig
 *    survive untouched, so resuming is a prop flip rather than a rebuild.
 *    On those routes the backdrop itself is CSS (.stage-flat in App) —
 *    which is also all a visitor who never opens a 3D route ever gets,
 *    since this whole module is behind a dynamic import.
 *
 * The camera glides between per-route poses on a critically-damped ease
 * (the same convergence law the old scroll rig used), with the pointer
 * parallax and the strict-zoning side truck carried over from the film.
 */

interface StagePose {
  readonly pos: readonly [number, number, number];
  readonly look: readonly [number, number, number];
  /** Strength of the 72% side truck — 1 for routes whose DOM keeps a side
   *  panel (strict zoning), 0 for centered form pages. */
  readonly side: number;
}

const POSES: Record<Route, StagePose> = {
  home: { pos: [0.4, 2.7, 12.2], look: [0, 0.3, 0], side: 1 },
  products: { pos: [2.2, 1.15, 8.6], look: [0, 0.25, 0], side: 1 },
  support: { pos: [0, 1.7, 10.5], look: [0, 0.4, 0], side: 0 },
  requests: { pos: [0, 1.7, 10.5], look: [0, 0.4, 0], side: 0 },
};

/** §4 of the products page on desktop (the teardown pair): the step card
 *  is a CENTERED column with one device either side, so the lens is
 *  centered too — x = 0, same height and the same distance to the target
 *  as the products pose (8.89), and no zoning truck. PairStage fits the
 *  devices into the free columns through this camera. */
const PAIR_POSE = { pos: [0, 1.15, 8.85], look: [0, 0.25, 0] } as const;

/** Horizontal NDC where a side-zoned route's model anchor must project:
 *  72% of the viewport from the copy column's start edge. */
const MODEL_NDC = 0.44;

/** Render-resolution ceiling on touch devices (see the dpr memo below). */
const COARSE_DPR_CAP = 1.5;

interface FrameFit {
  readonly fov: number;
  readonly dolly: number;
  readonly sideX: number;
  readonly tilt: number;
}

/** Responsive lens — the same contract the film used: ≥768px keeps strict
 *  side-by-side zoning (slim aspects dolly out as the open half's world
 *  budget shrinks); phones stack — centered composition, wide lens, and a
 *  tilt that parks the scene in the upper half above the bottom-docked
 *  copy. */
function fitFor(tier: ViewportTier, width: number, height: number): FrameFit {
  const aspect = width / Math.max(1, height);
  if (tier === "mobile") {
    const narrow = Math.min(1.6, Math.max(1, 1 + (1 - aspect) * 0.6));
    return { fov: 54, dolly: 1.02 * narrow, sideX: 0, tilt: -0.23 };
  }
  const slim = Math.min(2, Math.max(1, 1.6 / aspect));
  // Short-landscape guard (phone-landscape / split-view heights): wide
  // aspects defeat `slim`, and the widest scene (the city district) can
  // ride up under the top nav pill. Dolly out as height shrinks below
  // 520px — ordinary desktop/tablet heights multiply by exactly 1.
  const short = Math.min(1.5, Math.max(1, 560 / Math.max(1, height)));
  if (tier === "tablet") return { fov: 46, dolly: 1.04 * slim * short, sideX: 1, tilt: -0.04 };
  return { fov: 42, dolly: slim * short, sideX: 1, tilt: 0 };
}

const POS = new THREE.Vector3(0, 0.55, 7.6);
const LOOK = new THREE.Vector3(0, 0.3, 0);
const TPOS = new THREE.Vector3();
const TLOOK = new THREE.Vector3();
const F_POS = new THREE.Vector3();
const F_LOOK = new THREE.Vector3();

function CameraRig(): null {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const tier = useViewportTier();
  const fit = useMemo(() => fitFor(tier, size.width, size.height), [tier, size.width, size.height]);

  useEffect(() => {
    const persp = camera as THREE.PerspectiveCamera;
    persp.fov = fit.fov;
    persp.updateProjectionMatrix();
  }, [camera, fit.fov]);

  useFrame(timedFrame("frame:camera", (state, dt) => {
    const route = getRoute();
    const pose = POSES[route];
    // A parked route paints ONE frame, so there is no sequence of frames to
    // damp across: snap to the pose instead. That lands on exactly where
    // the continuous damp used to settle (~1s of easing into a stage with
    // no geometry on it), so the glide back into a 3D route starts from the
    // same place it always did.
    const parked = !routeHas3D(route);
    TPOS.set(pose.pos[0], pose.pos[1], pose.pos[2]);
    TLOOK.set(pose.look[0], pose.look[1], pose.look[2]);
    // Products §4 on desktop/tablet: the centered pair composition. Phones
    // (sideX 0) keep the products pose — one device, unchanged.
    const pairCentered = route === "products" && sectionShow.mode === "pair" && fit.sideX > 0;
    if (pairCentered) {
      TPOS.set(PAIR_POSE.pos[0], PAIR_POSE.pos[1], PAIR_POSE.pos[2]);
      TLOOK.set(PAIR_POSE.look[0], PAIR_POSE.look[1], PAIR_POSE.look[2]);
    }

    // Home depth film: damp the route-scoped scroll ONCE per frame here
    // (the scenes read the damped value after us — frame callbacks run in
    // mount order) and ride the lens forward along Z through the passage,
    // settling the gaze onto the low-slung map for Act 2. Z-dolly only:
    // the authored height and the zoning truck stay untouched, and the
    // other routes never enter this branch.
    if (route === "home") {
      const hp = dampHomeScroll(dt);
      TPOS.z -= 3.2 * phase(hp, 0.3, 0.85);
      TLOOK.y = lerp(pose.look[1], -0.12, phase(hp, 0.55, 0.92));
      // Act 3 (Gate 12): blend from Act 2's settled pose onto the bus
      // tour's per-stop pose by the damped entry weight. Additive to the
      // branch above — while the tour is detached or not yet entered the
      // weight is exactly 0 and Act 2's camera is byte-for-byte unchanged.
      // Authored for RTL like every pose; the mirror below applies.
      const fw = dampFleet(dt);
      if (fw > 0) {
        fleetCameraPose(fleetTour.stopC, viewport.isMobile, F_POS, F_LOOK);
        TPOS.lerp(F_POS, fw);
        TLOOK.lerp(F_LOOK, fw);
      }
    }

    // The compositions are authored for RTL (panels inline-start = right).
    // LTR mirrors the camera so every model sits OPPOSITE the text column.
    const mx = getLocale() === "en" ? -1 : 1;
    TPOS.x *= mx;
    TLOOK.x *= mx;

    // True dolly along the view axis — authored angles survive re-framing.
    // The showroom's wheel/pinch zoom divides the distance (zoom 1 means
    // the authored pose; the rig damps the factor, inactive routes read 1).
    const zoom = showroomState.active ? showroomState.zoom : 1;
    TPOS.sub(TLOOK).multiplyScalar(fit.dolly / zoom).add(TLOOK);

    // Strict-zoning truck: slide camera AND target laterally so the
    // route's model anchor projects at exactly MODEL_NDC — exact for
    // every dolly and aspect by construction.
    const side = pairCentered ? 0 : pose.side * fit.sideX;
    if (side > 0) {
      const aspect = size.width / Math.max(1, size.height);
      const tanH = Math.tan((fit.fov * Math.PI) / 360) * aspect;
      const shift = MODEL_NDC * side * TPOS.distanceTo(TLOOK) * tanH * mx;
      TPOS.x += shift;
      TLOOK.x += shift;
    }

    // A breath of pointer parallax keeps held frames alive — desktop only:
    // on touch the pointer freezes wherever the last tap landed.
    if (!viewport.coarse && !motionState.reduced) {
      TPOS.x += state.pointer.x * 0.25;
      TPOS.y -= state.pointer.y * 0.15;
    }

    if (motionState.reduced || parked) {
      POS.copy(TPOS);
      LOOK.copy(TLOOK);
    } else {
      // Critically-damped glide between route poses, dt-normalized so the
      // camera covers the same distance per second on 60Hz and 120Hz.
      const k = dampK(0.002, dt);
      POS.lerp(TPOS, k);
      LOOK.lerp(TLOOK, k);
    }

    camera.position.copy(POS);
    camera.lookAt(LOOK);
    if (fit.tilt !== 0) camera.rotateX(fit.tilt);
  }));

  return null;
}

/** Bundled-asset IBL: PMREM from RoomEnvironment — zero network, real PBR.
 *  Also owns everything atmospheric that must follow the theme: clear color,
 *  fog and environment intensity. */
function StudioEnvironment(): null {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const mode = useTheme();
  const isMobile = useIsMobile();
  // A context restore invalidates RENDER-TARGET contents. three re-uploads
  // ordinary textures by itself, but the PMREM environment lives in a
  // render target: there is nothing left to re-upload, so the IBL would
  // come back black and every PBR surface would render dead. Regenerating
  // it is keyed on the recovery generation.
  const generation = useGlGeneration();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = env.texture;
    if (generation > 0) bumpDiag("envRegens");
    return () => {
      scene.environment = null;
      env.texture.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, generation]);

  useEffect(() => {
    const p = SCENE[mode];
    // Poster capture renders the model over TRANSPARENCY — the webp keeps
    // its alpha and the poster works on either page background.
    gl.setClearColor(p.canvas, POSTER.on ? 0 : 1);
    logEvent("gl", "setClearColor", `${p.canvas} alpha=${POSTER.on ? "0" : "1"} theme=${mode}`);
    // ACES filmic keeps metals and emissives in range; daylight runs a
    // hotter exposure so the alloy stays punchy instead of washing flat.
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = p.exposure;
    scene.environmentIntensity = p.envIntensity;
    // The mobile rig dollies the camera further out — ease the exponential
    // fog so the far content (the Kingdom slab) stays as crisp as desktop.
    // ?nofog=1 isolates the transparent-overdraw cost the fog contributes.
    scene.fog = FLAGS.nofog
      ? null
      : new THREE.FogExp2(p.fog, p.fogDensity * (isMobile ? 0.72 : 1));
  }, [gl, scene, mode, isMobile]);

  return null;
}

/**
 * Clear-alpha authority for the Home hero.
 *
 * The hero composites the 3D emblem over a video plate, which means the
 * canvas has to be TRANSPARENT there — but only there, and only while the
 * plate is actually behind it. Everywhere else the clear stays the theme's
 * opaque colour, byte for byte as before.
 *
 * No context change is involved. three hardcodes `alpha: true` in its context
 * attributes (three.module.js:15185); the renderer's `alpha` parameter only
 * seeds the DEFAULT clear alpha (`clearAlpha = alpha === true ? 0 : 1`, 1307)
 * and `setClearColor` overwrites it freely at runtime. `scene.background` is
 * never set in this app, so `WebGLBackground.render` takes the
 * `setClear(clearColor, clearAlpha)` branch and the per-route alpha is
 * exactly what gets cleared with.
 *
 * SCROLL CONTINUITY. The flip back to opaque is keyed on the PLATE's own
 * fade, not on the band's IntersectionObserver, so it happens while the plate
 * is already invisible. At that moment the canvas is transparent over
 * `.stage-flat`, which is painted in the same `p.canvas` colour with the
 * CSS vignette that was measured against the post stack's — so turning the
 * clear opaque changes nothing on screen, and Act 2 renders on exactly the
 * background it always did. The alpha is written only when it CHANGES, and
 * an effect covers the parked routes where no frame runs.
 */
function HeroClear(): null {
  const gl = useThree((s) => s.gl);
  const mode = useTheme();
  const route = useRoute();
  const applied = useRef(-1);

  const apply = useCallback(
    (alpha: number) => {
      if (alpha === applied.current) return;
      applied.current = alpha;
      gl.setClearColor(SCENE[mode].canvas, alpha);
      logEvent("gl", "clearAlpha", `${String(alpha)} route=${route} theme=${mode}`);
    },
    [gl, mode, route],
  );

  /* Transparent only while the hero is actually on show. The flip happens
     when the curtain has covered the viewport, so at that instant nothing
     of the canvas is visible and the change cannot be seen. Both sides of
     the handover are `var(--bg)` anyway — the opaque sheet above and
     `.stage-flat` behind — which is the same argument that made the Gate 3
     flip invisible. */
  const wanted = useCallback(
    (): number =>
      POSTER.on ? 0 : route === "home" && !heroBand.curtained ? 0 : 1,
    [route],
  );

  // Route or theme change: apply at once. A parked route runs no frames, so
  // the frame callback below cannot be the only writer.
  useEffect(() => {
    applied.current = -1;
    apply(wanted());
  }, [apply, wanted]);

  useFrame(() => {
    apply(wanted());
  });

  return null;
}

/** Surfaces WebGL context loss to the DOM and drives recovery.
 *
 *  `preventDefault` on the lost event is what allows the browser to
 *  attempt a restore at all. On restore three re-uploads its own
 *  resources, but anything that lived in a RENDER TARGET is gone — the
 *  PMREM environment and the post stack's buffers both. Bumping the
 *  recovery generation re-creates them, and an immediate `invalidate()`
 *  paints the repaired frame now rather than leaving a blank canvas
 *  until something else happens to schedule one. */
function ContextLossGuard({ onChange }: { onChange: (lost: boolean) => void }): null {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    const el = gl.domElement;
    const onLost = (e: Event): void => {
      e.preventDefault();
      bumpDiag("ctxLost");
      logEvent("gl", "contextlost", "preventDefault - restore requested");
      onChange(true);
    };
    const onRestored = (): void => {
      bumpDiag("ctxRestored");
      logEvent("gl", "contextrestored", "rebuilding PMREM + composer");
      notifyContextRestored();
      onChange(false);
      invalidate();
      logEvent("loop", "invalidate", "ContextLossGuard:restored");
    };
    el.addEventListener("webglcontextlost", onLost);
    el.addEventListener("webglcontextrestored", onRestored);
    return () => {
      el.removeEventListener("webglcontextlost", onLost);
      el.removeEventListener("webglcontextrestored", onRestored);
    };
  }, [gl, onChange, invalidate]);

  return null;
}

/** DEV-only: exposes renderer.info so automated checks can assert that
 *  geometries/textures drop back after leaving a 3D route (leak canary). */
function DevGlInfo(): null {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (import.meta.env.DEV) {
      (window as unknown as { __glinfo?: THREE.WebGLInfo }).__glinfo = gl.info;
    }
  }, [gl]);
  return null;
}

/**
 * The parked canvas's single frame.
 *
 * With frameloop "demand" nothing renders unless something asks, so a
 * route that stages nothing would otherwise keep showing the LAST 3D frame
 * it drew — the Home logo sitting behind the Support page. This asks for
 * one frame whenever the parked picture could have changed (entering the
 * parked state, theme, locale, viewport size), and then stays quiet: zero
 * rAF callbacks, zero draw calls, until a 3D route flips the loop back on.
 *
 * Two frames, one rAF apart: the first clears whatever the outgoing route
 * left on screen, the second lands after React has finished committing the
 * scene unmount, so the empty stage is what gets painted either way.
 */
function ParkedFrames({ parked }: { parked: boolean }): null {
  const invalidate = useThree((s) => s.invalidate);
  const size = useThree((s) => s.size);
  const mode = useTheme();
  const locale = useLocale();

  useEffect(() => {
    if (!parked) return undefined;
    invalidate();
    logEvent("loop", "invalidate", "ParkedFrames:enter");
    const id = requestAnimationFrame(() => {
      invalidate();
      logEvent("timer", "parked:raf", "second clearing frame");
    });
    return () => {
      cancelAnimationFrame(id);
    };
  }, [parked, invalidate, mode, locale, size.width, size.height]);

  return null;
}

/** Route → scene content. Each branch unmounts WHOLLY on navigation; the
 *  showcases' effects dispose everything they created. */
function RouteScene(): JSX.Element | null {
  const route = useRoute();
  const product = useProduct();
  /* WHAT THE PAGE IS STAGING (Gate 11). `#/products` is one long page: a
     section's slice says which product is on the canvas and in which
     treatment. `mode` is null between 3D sections (the intro and the
     closing CTA), and the canvas parks there. */
  const mode = useSectionStage();

  if (route === "home") {
    return (
      <>
        <HeroLogo3D />
        <KsaMap3D />
        <FleetVehicle3D />
      </>
    );
  }
  if (route === "products") {
    // A hidden product's scene must never mount, even if some stale state
    // still names it. The router already refuses its URL; this is the
    // second gate, on the canvas side.
    if (mode === null || !isVisibleProductId(product)) return null;

    let scene: JSX.Element;
    if (mode === "pair" && (product === "fmc920" || product === "galileosky10")) {
      /* §4 — the V2 teardown. Desktop stages BOTH devices on one scrub;
         phones mount only this one and show the sibling as its poster
         (PairStage decides from the layout). */
      scene = <PairStage own={product} />;
    } else if (product === "collar") scene = <Collar3D key={product} />;
    else if (product === "city") scene = <CityScape3D key={product} />;
    else if (product === "tracker") scene = <Tracker key={product} />;
    else if (product === "fmc920" || product === "galileosky10") {
      // The pair's devices outside §4 (never staged today, but the type
      // allows it): the plain dual-state viewer, closed.
      scene = <FmcDevice key={product} id={product} showChips={false} explode={0} />;
    } else {
      // §3 — fmc130 | galileosky: the scrub TURNS them; nothing explodes.
      scene = <SimpleDevice key={product} id={product} stageGlow />;
    }

    /* The rig owns the user's drag on every stage band (and the stage
       halo/floor ring) — the same wrap the showroom and the phone detail
       pages used. PairStage brings its own coordinator inside it. */
    return <ShowroomRig>{scene}</ShowroomRig>;
  }
  return null;
}

export function Stage(): JSX.Element {
  const mode = useTheme();
  const p = SCENE[mode];
  const isMobile = useIsMobile();
  const locale = useLocale();
  const [glLost, setGlLost] = useState(false);

  /* Routes with no scene park the loop (see ParkedFrames). ?frameloop=demand
     still wins for the harness, which drives frames by hand.

     On the products page the park is per SECTION, not per route: the intro
     and the closing CTA stage nothing, so the loop stops there too rather
     than spinning an empty scene behind an opaque sheet. Those sheets are
     what make the park invisible — the canvas is covered at exactly the
     moments it stops drawing. */
  const route = useRoute();
  const staging = useSectionStage() !== null;
  const parked = !routeHas3D(route) || (route === "products" && !staging);
  const frameloop: "always" | "demand" = FLAGS.demand || parked ? "demand" : "always";

  /* The render loop parking on a route with nothing staged is the one
     deliberate way the canvas stops drawing, so the timeline has to be able
     to tell it apart from a stall. */
  useEffect(() => {
    logEvent("loop", "frameloop", `${frameloop} (route=${route}, parked=${String(parked)})`);
  }, [frameloop, route, parked]);

  /* ROUTE-LEVEL eviction for the brand mark. The logo is not a product, so
     the showroom's keep set does not cover it — and the ownership rule says a
     component's cleanup must never clear the loader cache. Home keeps it warm
     across home <-> products (so a round trip never refetches); it is released
     only once the session leaves the 3D routes entirely, where Logo3D is
     already unmounted and the registry's refcount is zero.

     A STATIC import on purpose. This was briefly a dynamic `import("./Logo3D")`,
     which Rollup warned about and refused to act on: Stage renders <Logo3D />
     directly, so the module is statically imported above and is in this chunk
     unconditionally — "dynamic import will not move module into another
     chunk". The dynamic form bought no code splitting and cost a promise on
     every navigation away from the 3D routes. */
  useEffect(() => {
    if (routeHas3D(route)) return;
    evictHeroLogo();
  }, [route]);

  /* Canvas element lifecycle. The ONE context is meant to outlive every
     navigation, so an unmount here that is not a page teardown is itself the
     bug (the DOM side also watches for element swaps - see observeCanvas). */
  useEffect(() => {
    logEvent("canvas", "Stage:mount", `locale=${locale} theme=${mode}`);
    return () => {
      logEvent("canvas", "Stage:unmount", "");
    };
    // Mount/unmount only: the deps are read for the message, not to re-fire.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bloom/vignette are desktop-only (pointer: fine) — on phones the composer
  // passes alone would eat the 60fps budget. LIVE media queries: a
  // convertible switching modes or an OS reduced-motion toggle takes effect
  // without a reload (and gates the lazy Effects download with it).
  const [effectsOn, setEffectsOn] = useState(false);
  useEffect(() => {
    const fine = window.matchMedia("(pointer: fine)");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = (): void => {
      setEffectsOn(fine.matches && !reduce.matches);
    };
    sync();
    fine.addEventListener("change", sync);
    reduce.addEventListener("change", sync);
    return () => {
      fine.removeEventListener("change", sync);
      reduce.removeEventListener("change", sync);
    };
  }, []);

  /* PERF: cap the render resolution on TOUCH devices at COARSE_DPR_CAP.

     Keyed on the POINTER, not the width: the old test was `isMobile`
     (<768px), so a touch tablet in landscape still rendered at its full
     2x — the device class that can least afford it. Phones run DPR 2-3,
     so the cap bounds the worst case at 44-75% fewer fragments (a DPR-3
     phone drops to a quarter of the pixel count). 1.5 rather than 1.0
     because the stage is a smooth-shaded product render carrying no fine
     text — all type is DOM and stays natively crisp — and at phone
     viewing distance 1.5x still holds the silhouette and the specular
     highlights that 1.0x visibly stairsteps. */
  const coarse = useIsCoarse();
  const dpr = useMemo<number | [number, number]>(
    () =>
      // ?dpr=1 pins 1x: isolates everything that scales with pixel count.
      FLAGS.dpr1
        ? 1
        : coarse
          ? Math.min(window.devicePixelRatio, COARSE_DPR_CAP)
          : ([1, 2] as [number, number]),
    [coarse],
  );

  /* Whether the post stack will ever mount for this context. Decided ONCE,
     because `antialias` is fixed at context creation and cannot be changed
     later without losing the context. */
  const [willUseEffects] = useState(
    () =>
      !FLAGS.nofx &&
      !POSTER.on &&
      typeof window !== "undefined" &&
      window.matchMedia("(pointer: fine)").matches &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  const onContextChange = useCallback((lost: boolean) => {
    setGlLost(lost);
  }, []);

  return (
    <>
      {/* bindStageVeil: the products page's sheet-edge veil (opacity
          only) writes to this container — see productSections.ts. */}
      <div className="stage" aria-hidden="true" ref={bindStageVeil}>
        <Canvas
          dpr={dpr}
          shadows={!FLAGS.noshadows}
          frameloop={frameloop}
          /* Coalesce resize storms: every size change reallocates the
             drawing buffer AND every post-processing render target. The
             stage is also pinned to the LARGE viewport in CSS (100lvh),
             so an iOS toolbar sliding no longer changes its box at all —
             this debounce only mops up genuine window drags. */
          resize={{ debounce: { scroll: 50, resize: 140 }, scroll: false }}
          camera={{ fov: 42, near: 0.1, far: 70, position: [0, 0.55, 7.6] }}
          gl={{
            /* Context MSAA is WASTED whenever the post stack is on: the
               composer renders the scene into its own multisampled
               targets and only blits a fullscreen triangle to the default
               framebuffer, which has no interior edges to antialias — so
               that multisampled back buffer was being allocated and
               resolved every frame for nothing. Touch devices never mount
               the composer, and there context MSAA is the only AA there
               is, so they keep it. */
            antialias: !FLAGS.noaa && !willUseEffects,
            powerPreference: "high-performance",
            // Poster capture needs a transparent drawing buffer. Normal
            // visitors keep the opaque buffer (cheaper compositing).
            ...(POSTER.on ? { alpha: true } : {}),
          }}
          onCreated={({ gl }) => {
            gl.setClearColor(SCENE[getTheme()].canvas, POSTER.on ? 0 : 1);
            /* Shader-error diagnostics OFF in the shipped build.
 
               `renderer.debug.checkShaderErrors` defaults to true and is the
               only caller of `getProgramInfoLog`/`getShaderInfoLog`. Those
               two were MEASURED at 340ms and 39ms of self time during a
               single momentum scroll on this laptop — 41% of all script time
               in the trace, and 55% on the phone profile — because the six
               programs Act 2 needs link lazily, mid-scroll. Querying the
               link status is also a synchronous stall on the driver, which
               is what defeats parallel shader compilation.
 
               It stays ON wherever shaders are actually worked on: the dev
               server, and any `?perf=1` session. `check:launch` asserts it
               is off in a production bundle. */
            gl.debug.checkShaderErrors = import.meta.env.DEV || PERF;
            // ?perf=1 only (the call is a no-op otherwise): from here on every
            // setPixelRatio/setSize — R3F's own included — lands on the timeline.
            wrapRendererCalls(gl);
          }}
        >
          <StudioEnvironment />
          <HeroClear />
          <CameraRig />
          <ParkedFrames parked={parked} />
          <DevGlInfo />

          {/* Key / rim / fill / hemisphere — per-theme. Daylight gets a crisp
              white key + silver-blue ambient dome for rich speculars; the ops
              room keeps its moody three-point rig. The key casts real shadows
              in daylight. PERF: plain PCF + 1K map, NOT "soft"/2K. */}
          <directionalLight
            position={[4, 6, 5]}
            intensity={p.keyIntensity}
            color={p.keyColor}
            castShadow={p.shadows && !FLAGS.noshadows}
            shadow-mapSize={isMobile ? [512, 512] : [1024, 1024]}
            shadow-camera-left={-10}
            shadow-camera-right={10}
            shadow-camera-top={10}
            shadow-camera-bottom={-10}
            shadow-camera-near={1}
            shadow-camera-far={40}
            shadow-bias={-0.0004}
            shadow-normalBias={0.03}
          />
          <directionalLight position={[-6, 3, -4]} intensity={p.rimIntensity} color={p.rimColor} />
          <pointLight position={[0, -2.5, 3]} intensity={p.fillIntensity} color={p.fillColor} />
          {p.hemiIntensity > 0 && (
            <hemisphereLight args={[p.hemiSky, p.hemiGround, p.hemiIntensity]} />
          )}

          {/* Daylight grounding: an invisible catcher plane that renders ONLY
              the key light's shadow. (The glow pools play this role in the
              dark theme.) */}
          {p.shadows && !FLAGS.noshadows && (
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.615, 0]} receiveShadow>
              <planeGeometry args={[36, 36]} />
              <shadowMaterial transparent opacity={p.shadowOpacity} color={p.shadowColor} />
            </mesh>
          )}

          <RouteScene />

          <ContextLossGuard onChange={onContextChange} />

          {/* Post stack: lazy chunk, desktop-only (see Effects.tsx).
              ?nofx=1 drops it (composer, 4x MSAA, half-float, bloom). */}
          {effectsOn && !FLAGS.nofx && !POSTER.on && (
            <Suspense fallback={suspenseFallback("effects")}>
              <Effects />
            </Suspense>
          )}

          {PERF && (
            <Suspense fallback={suspenseFallback("glprobe")}>
              <GlProbe />
            </Suspense>
          )}
        </Canvas>
      </div>

      {/* GPU reset mid-session: the browser usually restores the context on
          its own (the guard prevents the default teardown); this visible,
          focusable chip covers the case where it doesn't. */}
      {glLost && (
        <button
          type="button"
          className="gl-hint"
          onClick={() => {
            window.location.reload();
          }}
        >
          {COPY.glLost[locale]}
        </button>
      )}
    </>
  );
}
