import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import * as THREE from "three";

import { HERO_CHIPS } from "../content";
import type { HeroChip } from "../content";
import {
  ANCHOR_RX,
  bandToCamera,
  heroBand,
  HERO_IDLE_RETURN_S,
  HERO_MAX_PITCH,
  HERO_MAX_YAW,
  HERO_SHOW,
  heroScroll,
  heroView,
  platformAt,
} from "../heroAnchor";
import { getLocale, useLocale } from "../locale";
import { dampK, lerp, motionState, phase } from "../motion";
import { suspenseFallback } from "../perf/SuspenseProbe";
import { PERF, timedFrame } from "../perf/probe";
import { useViewportTier, viewport } from "../responsive";
import type { ViewportTier } from "../responsive";
import {
  acquireGlb,
  evictGlb,
  isMounted,
  notePreload,
  registerGlb,
  releaseGlb,
  warmPaths,
} from "./glbRegistry";

/**
 * The Home hero's brand mark — the new 3D emblem standing on the control
 * room's holographic platform.
 *
 * ANCHORING. The plate behind it is a flat video (or the CSS stand-in), so the
 * logo is placed in SCREEN space: each frame it projects a band fraction onto
 * the camera's own basis (see `bandToCamera`). Three consequences, all wanted:
 * the rig's 72% lateral truck and its pointer parallax both cancel, so the
 * logo cannot slide off the platform; resize needs no handler, because fov,
 * aspect and distance are read live; and `POSES.home` is untouched, so Act 2's
 * map zoning is exactly as it was.
 *
 * The platform is not static in the clip — the camera dollies in, moving the
 * disc down 4.4% of frame height and growing it 21% over each pass — so the
 * anchor tracks `heroBand.phase`, which the video publishes from its own
 * clock and freezes when paused.
 *
 * STATIC for now: assembled, no explode, no idle motion. The emblem ships as
 * four concentric nested ribbons and the teardown animation is the next gate.
 * What it does do is fade with the plate and then stop rendering entirely —
 * once the band is scrolled away there is nothing to anchor to, and Act 2
 * must not pay for a logo nobody can see.
 *
 * Cache ownership follows every other model: register + acquire/release
 * through glbRegistry, never `useGLTF.clear` in a component, and a per-mount
 * clone so two overlapping mounts cannot reparent one scene.
 */

export const HERO_LOGO_URL = "/models/nns-logo.glb";

/** Below this the group is hidden and the frame callback returns early. */
const FADE_FLOOR = 0.02;

/** CAPS, per tier: the most of the band's height the emblem may span, and the
 *  most of its width. These are ceilings only — the actual height is fitted
 *  into the gap between the copy and the platform (see the frame callback),
 *  so the headline and the mark cannot overlap at any viewport or in either
 *  locale. Without that the two locales fight: the English heading wraps to
 *  three lines on a phone where the Arabic takes two. */
const FIT: Record<ViewportTier, { h: number; w: number }> = {
  desktop: { h: 0.48, w: 0.3 },
  tablet: { h: 0.5, w: 0.4 },
  mobile: { h: 0.54, w: 0.76 },
};

/**
 * How wide the silhouette gets, relative to head-on, across the yaw sweep.
 *
 * The mark is a layered slab (1.520 units wide by 0.762 deep on the source
 * export), so turning it does not narrow the silhouette monotonically — it
 * widens first. A solid box of those dimensions would peak at 112% near
 * 27°; the mark is four open arcs rather than a box, and MEASURED it peaks
 * at +4.3% near 30° and falls to −11% at the ±60° limit. This is the
 * measured peak plus a little, so the rotate surface is never narrower
 * than the emblem underneath it.
 */
const YAW_WIDTH_PEAK = 1.06;

/**
 * How TALL the silhouette gets, relative to the fitted head-on height, at
 * the ±60° drag limit — the height twin of YAW_WIDTH_PEAK.
 *
 * Turning the slab brings its near top edge toward the lens, and
 * perspective lifts it on screen. The fit below sizes the mark by its
 * head-on height, so without this allowance a visitor's drag could carry
 * the top over the headline: measured at 1366×768 Arabic (the tightest
 * cell), the projected box rose from 175 to 143 against a headline bottom
 * of 150. MEASURED as (base − rotated box top) / fitted height: worst
 * 1.122 (1366×768, loop end), 1.121 at 1440×900; this is that plus a
 * little. The box is the check's conservative measure — the rendered
 * pixels sit ~20px lower — so this errs toward clear air.
 */
const YAW_HEIGHT_PEAK = 1.125;

/** Clear air between the headline and the mark's ROTATED top, as a band
 *  fraction. Much smaller than COPY_GAP on purpose: COPY_GAP is the resting
 *  composition's breathing room; this only has to guarantee that a drag to
 *  the limit never crosses the text. Sized so the allowance costs ≤ 4% at
 *  1366×768 AR and ≤ 1% at 1440×900 AR, and nothing on larger screens. */
const ROTATED_COPY_GAP = 0.005;

/** Clear air between the copy's last line and the top of the mark, as a
 *  fraction of the viewport. Back down to 0.04 now that the headline lives in
 *  the top 16% of the band: the gap is no longer the binding constraint, the
 *  tier ceiling is. */
const COPY_GAP = 0.04;

/** Clear air below the page chrome, as a band fraction. Smaller than
 *  COPY_GAP: the nav pill is a hard-edged object the mark only has to miss,
 *  not a block of text it has to breathe under. */
const CHROME_GAP = 0.02;

/** Never shrink below this, however cramped — better to let a pathological
 *  layout clip than to render a mark too small to read. */
const MIN_HEIGHT = 0.16;

/** Depth plane in front of the lens. Constant, so the emblem's apparent size
 *  is governed by FIT alone and not by the camera's scroll dolly. */
const DEPTH = 7;

/** How far above the disc centre the base floats, as a band fraction — it is
 *  a hologram over the platform, not a statue on it. */
const FLOAT = 0.035;

/** Night grade, pinned in BOTH themes: the plate is a dark room whichever
 *  theme the rest of the page is in, and the light theme's logoEmissive (0.3)
 *  reads dead against it. SCENE is not edited — only this mount overrides. */
const HERO_EMISSIVE = 1.15;

/* ── The showcase chips (Gate 9) ──────────────────────────────────────────
   Three pill labels anchored to the emblem's parts, rendered INSIDE the
   canvas (owner condition): camera-facing planes carrying 2D-canvas-baked
   textures, so the chips and the emblem share one clock by construction —
   no DOM node exists whose transform could race the compositor.

   The pills ride the emblem's group (they rotate with a drag and grow with
   the sequence, exactly like the reference's labels ride the device) but
   are counter-rotated each frame so the text always faces the lens. */

/** Damping for the scrub — the productScroll feel, copied not re-tuned. */
const SHOW_DAMP_POINTER = 0.0001;
const SHOW_DAMP_TOUCH = 0.000001;

/** Pill-centre anchors in the emblem's SOURCE units (origin = base centre;
 *  the mark is 1.52 wide, parts at cy 0.64/0.75/1.56). Deliberately beside
 *  the silhouette, never above its top — the grown-top ceiling protects
 *  the EMBLEM from the nav, and the chips must not undo that. Order
 *  matches HERO_CHIPS: CST → shield, TGA → middle ring, coverage → crown. */
const CHIP_ANCHORS: ReadonlyArray<readonly [number, number, number]> = [
  [-1.62, 0.52, 0.4],
  [1.62, 1.05, 0.35],
  [-1.52, 1.62, 0.3],
];

/** Phone anchors. A portrait band has no clear air beside a 76%-wide
 *  mark, so the pills sit ON its edges (they draw over it — depth-test
 *  off, renderOrder above) with a stronger vertical stagger so they never
 *  overlap each other. Tuned against 390×844 renders. */
const CHIP_ANCHORS_PHONE: ReadonlyArray<readonly [number, number, number]> = [
  [-0.26, 0.3, 0.45],
  [0.42, 1.08, 0.4],
  [-0.27, 1.78, 0.35],
];

/** World width per LOGICAL texture pixel — one factor for every chip, so
 *  the type size is uniform whatever each pill's measured width is. */
const CHIP_WORLD_PER_PX = 0.0044;
/** Supersample factor for the bake (the plane is ~1:1 logical px on a
 *  900px band, so 3× keeps Arabic crisp on DPR-2 screens). */
const CHIP_BAKE_SCALE = 3;
/** Widest a pill may bake, logical px — longer desc lines wrap. */
const CHIP_MAX_W = 290;

interface BakedChip {
  readonly tex: THREE.CanvasTexture;
  /** Plane size in source units. */
  readonly w: number;
  readonly h: number;
}

/** Greedy word-wrap against a measuring context. */
function wrapLine(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  if (ctx.measureText(text).width <= maxW) return [text];
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line === "" ? word : `${line} ${word}`;
    if (line !== "" && ctx.measureText(next).width > maxW) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line !== "") lines.push(line);
  return lines;
}

/**
 * Bake one chip to a texture. Colors are the band's own (the plate is a
 * dark room in BOTH themes, so the pills are theme-invariant): the
 * .hero-hint glass recipe for the plate, the brand greens for the dot and
 * the mono lines. `fonts` is the computed body font stack — the browser
 * shapes Arabic in `fillText` natively.
 */
function bakeChip(chip: HeroChip, locale: "ar" | "en", fonts: string): BakedChip {
  const S = CHIP_BAKE_SCALE;
  const measure = document.createElement("canvas").getContext("2d");
  const PADX = 14;
  const PADY = 10;
  const DOT = 5;
  const TAG_F = `600 12px "IBM Plex Mono", ui-monospace, monospace`;
  const DESC_F = `13.5px ${fonts}`;
  const SPEC_F = `10.5px "IBM Plex Mono", ui-monospace, monospace`;
  /* Measure AT THE SUPERSAMPLED SIZE and divide back: glyph advances at
     40.5px are not exactly 3× the 13.5px advances (hinting), and the ~2%
     difference was enough to clip the last word of a wrapped line that
     measured as fitting. Measuring what will actually be drawn removes
     the class of bug; the +4 pad below absorbs rounding. */
  const atS = (f: string): string => f.replace(/(\d+(?:\.\d+)?)px/, (_, n) => `${String(Number(n) * S)}px`);
  let descLines: string[] = [chip.desc[locale]];
  let width = 220;
  if (measure !== null) {
    measure.font = atS(DESC_F);
    descLines = wrapLine(measure, chip.desc[locale], (CHIP_MAX_W - PADX * 2) * S);
    let max = 0;
    for (const l of descLines) max = Math.max(max, measure.measureText(l).width / S);
    measure.font = atS(TAG_F);
    max = Math.max(max, measure.measureText(chip.tag).width / S + DOT * 2 + 8);
    measure.font = atS(SPEC_F);
    max = Math.max(max, measure.measureText(chip.spec).width / S);
    width = Math.min(CHIP_MAX_W, Math.ceil(max) + PADX * 2 + 4);
  }
  const height = PADY * 2 + 17 + descLines.length * 18 + 15;

  const canvas = document.createElement("canvas");
  canvas.width = width * S;
  canvas.height = height * S;
  const ctx = canvas.getContext("2d");
  if (ctx !== null) {
    ctx.scale(S, S);
    const rtl = locale === "ar";
    // Plate: the .hero-hint recipe (solid dark glass + hairline edge).
    ctx.beginPath();
    ctx.roundRect(0.5, 0.5, width - 1, height - 1, 10);
    ctx.fillStyle = "rgba(6, 16, 19, 0.9)";
    ctx.fill();
    ctx.strokeStyle = "rgba(63, 217, 127, 0.38)";
    ctx.lineWidth = 1;
    ctx.stroke();
    // All runs drawn from the inline-start edge; the tag and spec are
    // instrument text and stay LTR in both locales (drawn as their own
    // runs, so the bidi of the desc line cannot reorder them).
    const startX = rtl ? width - PADX : PADX;
    ctx.textAlign = rtl ? "right" : "left";
    ctx.textBaseline = "alphabetic";
    let y = PADY + 12;
    // Dot + tag.
    ctx.fillStyle = "#3fd97f";
    ctx.beginPath();
    ctx.arc(rtl ? width - PADX - DOT + 1 : PADX + DOT - 1, y - 4, DOT - 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = TAG_F;
    ctx.fillStyle = "#7fe3ac";
    ctx.direction = "ltr";
    ctx.fillText(chip.tag, rtl ? startX - DOT * 2 - 4 : startX + DOT * 2 + 4, y);
    y += 18;
    // Localized description (wrapped).
    ctx.font = DESC_F;
    ctx.fillStyle = "#f0f6f4";
    ctx.direction = rtl ? "rtl" : "ltr";
    for (const line of descLines) {
      ctx.fillText(line, startX, y);
      y += 18;
    }
    // Spec microline.
    ctx.font = SPEC_F;
    ctx.fillStyle = "#93b3a9";
    ctx.direction = "ltr";
    ctx.fillText(chip.spec, startX, y - 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  // Text wants exact colors: sRGB-tagged so the renderer does not treat
  // the bytes as linear and wash the greens (the StageGlow halo leaves
  // this off on purpose; text is the opposite call).
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, w: width * CHIP_WORLD_PER_PX, h: height * CHIP_WORLD_PER_PX };
}

/** Per-chip runtime handles the frame callback writes into. */
interface ChipRuntime {
  mesh: THREE.Mesh | null;
  mat: THREE.MeshBasicMaterial | null;
}

export function preloadHeroLogo(): void {
  if (isMounted(HERO_LOGO_URL) || warmPaths().includes(HERO_LOGO_URL)) return;
  useGLTF.preload(HERO_LOGO_URL, false, true);
  notePreload(HERO_LOGO_URL, "hero-logo");
}

/** Route-level eviction, like the old brand mark: a component cleanup must
 *  never clear the loader cache, so Stage releases this when the session
 *  leaves the 3D routes. */
export function evictHeroLogo(): boolean {
  return evictGlb(HERO_LOGO_URL, new Set<string>(), "route:left-3d");
}

export function HeroLogo3D(): JSX.Element {
  return (
    <Suspense fallback={suspenseFallback("hero-logo")}>
      <HeroLogoModel />
    </Suspense>
  );
}

function HeroLogoModel(): JSX.Element {
  const group = useRef<THREE.Group>(null);
  const tier = useViewportTier();
  const gltf = useGLTF(HERO_LOGO_URL, false, true);

  // Per-mount clone: `useGLTF` hands back one shared scene and an Object3D has
  // a single parent. Geometry and materials are shared by reference, so this
  // is a node-tree walk and no extra GPU memory.
  const scene = useMemo(() => gltf.scene.clone(), [gltf.scene]);

  useEffect(() => {
    registerGlb(HERO_LOGO_URL, "hero-logo", gltf.scene, gltf.materials);
    acquireGlb(HERO_LOGO_URL);
    return () => {
      releaseGlb(HERO_LOGO_URL);
    };
  }, [gltf.scene, gltf.materials]);

  /* Re-pivot so the group's ORIGIN is the emblem's base centre, not its
     bounding-box centre: the anchor positions where the mark meets the
     platform, so that is the point the maths must move. The export already
     stands on y=0 in its own units; this keeps that true after normalising. */
  const norm = useMemo(() => {
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    return {
      height: Math.max(size.y, 1e-4),
      aspect: Math.max(size.x, 1e-4) / Math.max(size.y, 1e-4),
      offset: [-center.x, -box.min.y, -center.z] as const,
    };
  }, [scene]);

  /* ── Showcase chips: bake + runtime ─────────────────────────────────
     Textures are theme-invariant (the plate is dark in both themes) and
     re-bake only when the locale changes or the webfonts land — never per
     frame. Planes mount from the very first paint and stay RENDERED for a
     few prewarm frames at opacity 0, so the one-time program link and the
     texture uploads happen alongside Home's first frame instead of
     mid-scroll (the Gate 6 rule). */
  const locale = useLocale();
  const [fontsIn, setFontsIn] = useState(false);
  useEffect(() => {
    let on = true;
    void document.fonts?.ready.then(() => {
      if (on) setFontsIn(true);
    });
    return () => {
      on = false;
    };
  }, []);
  const chipsBaked = useMemo(() => {
    const fonts = getComputedStyle(document.body).fontFamily || "sans-serif";
    return HERO_CHIPS.map((chip) => bakeChip(chip, locale, fonts));
    // fontsIn re-bakes once the real faces are in — the glyphs change, the
    // deps' VALUES are what the bake reads from the live document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale, fontsIn]);
  const chipRt = useRef<ChipRuntime[]>(HERO_CHIPS.map(() => ({ mesh: null, mat: null })));
  /** Frames left in which the chips draw at opacity 0 to pre-link/upload. */
  const chipPrewarm = useRef(4);
  useEffect(() => {
    // A re-bake (locale, webfonts) swaps the textures — prewarm again so
    // the new uploads also land outside any scroll.
    chipPrewarm.current = 4;
    return () => {
      for (const b of chipsBaked) b.tex.dispose();
    };
  }, [chipsBaked]);

  /* Per-mount material clones — the mount owns these and disposes them; the
     cache owns the originals and their textures (glbRegistry). */
  const originals = useMemo(() => {
    const map = new Map<THREE.Mesh, THREE.Material>();
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh === true && !Array.isArray(mesh.material)) map.set(mesh, mesh.material);
    });
    return map;
  }, [scene]);

  const themed = useMemo(() => {
    const clones = new Map<THREE.Material, THREE.Material>();
    originals.forEach((source) => {
      if (clones.has(source)) return;
      const clone = source.clone();
      if (clone instanceof THREE.MeshStandardMaterial) {
        clone.emissive.set("#ffffff");
        clone.emissiveIntensity = HERO_EMISSIVE;
      }
      // The band fade drives opacity, so these are transparent for their
      // whole life rather than toggling the flag mid-scroll.
      clone.transparent = true;
      clones.set(source, clone);
    });
    return clones;
  }, [originals]);

  const fadeMats = useRef<THREE.Material[]>([]);

  useEffect(() => {
    originals.forEach((source, mesh) => {
      const clone = themed.get(source);
      if (clone !== undefined) mesh.material = clone;
    });
    fadeMats.current = [...themed.values()];
    return () => {
      fadeMats.current = [];
      // ONLY the clones. Material.dispose() dispatches a 'dispose' event and
      // touches no textures, so the cache's maps are untouched.
      themed.forEach((clone) => {
        clone.dispose();
      });
    };
  }, [originals, themed]);

  useEffect(() => {
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh === true) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
  }, [scene]);

  /* AUDIT HOOK (?perf=1 only). Projects the emblem's world bounding box
     through the live camera and reports it in CSS pixels.
     
     This exists because measuring the mark from a SCREENSHOT does not work:
     Puppeteer's element capture of a WebGL canvas comes back fully opaque
     under SwiftShader even with omitBackground, so the silhouette cannot be
     recovered from the alpha channel. Projecting inside the scene is exact,
     costs nothing until called, and is the same number the anchor maths is
     supposed to produce — so a drift shows up as a disagreement rather than
     as a blurry screenshot. */
  const cameraRef = useRef<THREE.Camera | null>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  useEffect(() => {
    if (!PERF || typeof window === "undefined") return undefined;
    const api = {
      /* TRUE silhouette. Gate 3 used Box3.setFromObject, a WORLD-axis-aligned
         box around a slab that is turned to face the lens — inflated by the
         emblem's own depth, which over-read its size by ~8% and put the
         "top" above the real mark. This projects each mesh's LOCAL box
         through its own matrixWorld instead (an OBB) and unions the result,
         so what comes back is what you can actually see. */
      bbox: () => {
        const g = group.current;
        const cam = cameraRef.current;
        if (g === null || cam === null || !g.visible) return null;
        const { width, height } = sizeRef.current;
        let left = Infinity;
        let right = -Infinity;
        let top = Infinity;
        let bottom = -Infinity;
        const v = new THREE.Vector3();
        g.updateWorldMatrix(true, true);
        g.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh !== true) return;
          const geo = mesh.geometry;
          if (geo.boundingBox === null) geo.computeBoundingBox();
          const box = geo.boundingBox;
          if (box === null) return;
          for (const xi of [box.min.x, box.max.x]) {
            for (const yi of [box.min.y, box.max.y]) {
              for (const zi of [box.min.z, box.max.z]) {
                v.set(xi, yi, zi).applyMatrix4(mesh.matrixWorld).project(cam);
                const px = ((v.x + 1) / 2) * width;
                const py = ((1 - v.y) / 2) * height;
                if (px < left) left = px;
                if (px > right) right = px;
                if (py < top) top = py;
                if (py > bottom) bottom = py;
              }
            }
          }
        });
        if (left === Infinity) return null;
        const origin = g.getWorldPosition(new THREE.Vector3()).project(cam);
        return {
          left,
          right,
          top,
          bottom,
          width: right - left,
          height: bottom - top,
          midX: (left + right) / 2,
          baseX: ((origin.x + 1) / 2) * width,
          baseY: ((1 - origin.y) / 2) * height,
        };
      },
      band: () => ({ ...heroBand }),
      view: () => ({ ...heroView }),
      /** Showcase chips: each pill's projected rect (CSS px) + its live
       *  opacity, so the harness can assert they stay inside the viewport
       *  and fade on schedule. Null entries = not mounted. */
      chips: () => {
        const cam = cameraRef.current;
        const { width, height } = sizeRef.current;
        if (cam === null) return null;
        const v = new THREE.Vector3();
        return chipRt.current.map((rt) => {
          if (rt.mesh === null || rt.mat === null) return null;
          rt.mesh.updateWorldMatrix(true, false);
          let left = Infinity;
          let right = -Infinity;
          let top = Infinity;
          let bottom = -Infinity;
          for (const [cx, cy] of [
            [-0.5, -0.5],
            [0.5, -0.5],
            [-0.5, 0.5],
            [0.5, 0.5],
          ]) {
            v.set(cx ?? 0, cy ?? 0, 0).applyMatrix4(rt.mesh.matrixWorld).project(cam);
            const px = ((v.x + 1) / 2) * width;
            const py = ((1 - v.y) / 2) * height;
            if (px < left) left = px;
            if (px > right) right = px;
            if (py < top) top = py;
            if (py > bottom) bottom = py;
          }
          return { left, right, top, bottom, opacity: rt.mat.opacity, visible: rt.mesh.visible };
        });
      },
      /** Test-only: park the view at an angle so the harness can measure a
       *  rotated pose without synthesising a drag. Stamps `lastInteract`
       *  so the idle return does not quietly unwind it mid-measurement. */
      setView: (yawDeg: number, pitchDeg: number) => {
        heroView.yaw = (yawDeg * Math.PI) / 180;
        heroView.pitch = (pitchDeg * Math.PI) / 180;
        heroView.yawV = 0;
        heroView.pitchV = 0;
        heroView.lastInteract = performance.now();
      },
    };
    (window as unknown as { __hero?: unknown }).__hero = api;
    return () => {
      delete (window as unknown as { __hero?: unknown }).__hero;
    };
  }, []);

  useFrame(
    timedFrame("frame:hero-logo", (state, dt) => {
      if (PERF) {
        cameraRef.current = state.camera;
        sizeRef.current = { width: state.size.width, height: state.size.height };
      }
      const g = group.current;
      if (g === null) return;

      /* Gate: the curtain has covered the hero, or the band is off screen.
         Hide once and do nothing further — Act 2 must not pay for a mark
         nobody can see. `curtained` is a boolean set by two sentinels, not
         a per-frame scroll read: the mark never moves with the scroll any
         more, so there is nothing to track. */
      const fade = heroBand.visible && !heroBand.curtained ? heroBand.plateOpacity : 0;
      if (fade <= FADE_FLOOR) {
        if (g.visible) {
          g.visible = false;
          for (const m of fadeMats.current) m.opacity = 0;
        }
        heroBand.cardOpacity = 0;
        return;
      }
      g.visible = true;

      /* ── The showcase scrub ─────────────────────────────────────────
         Damped HERE, once per frame, and every consumer in this callback
         reads the SAME value — emblem pose, chip opacities and the card
         signal cannot disagree about where the sequence is. Not driven
         (reduced motion, failed GL, other routes) ⇒ rest pose, exactly
         the pre-Gate-9 hero. */
      let s = 0;
      if (heroScroll.driven) {
        if (motionState.reduced) heroScroll.current = heroScroll.target;
        else
          heroScroll.current +=
            (heroScroll.target - heroScroll.current) *
            dampK(viewport.coarse ? SHOW_DAMP_TOUCH : SHOW_DAMP_POINTER, dt);
        s = heroScroll.current;
      }
      heroBand.show = s;
      const PH = HERO_SHOW.phases;
      const openK = phase(s, PH.yawIn[0], PH.yawIn[1]);
      const growK = phase(s, PH.growIn[0], PH.growIn[1]);
      const settleK = phase(s, PH.settle[0], PH.settle[1]);
      // The camera mirrors for LTR (CameraRig) — mirror the presentation
      // turn with it, as FmcDevice does, so the sweep reads the same way
      // in both locales.
      const mx = getLocale() === "en" ? -1 : 1;
      const showYaw = mx * lerp(HERO_SHOW.yawOpen * openK, HERO_SHOW.yawRest, settleK);
      const showPitch = HERO_SHOW.pitchOpen * openK * (1 - settleK);

      /* ── The view the visitor controls ─────────────────────────────
         The showroom does this in ShowroomRig; the hero has no rig, so it
         happens here. Same law as the products, so the two feel identical:
         inertia integrates only after release and decays exponentially,
         the view eases home the short way after a spell of stillness, and
         a gentle sway resumes once it is home.

         Under reduced motion there is no inertia and no sway, and the
         return home is immediate — but dragging still rotates. */
      const v = heroView;
      if (!v.dragging) {
        v.yaw += v.yawV * dt;
        v.pitch += v.pitchV * dt;
        const decay = Math.exp(-3.2 * dt);
        v.yawV *= decay;
        v.pitchV *= decay;
      }
      v.yaw = THREE.MathUtils.clamp(v.yaw, -HERO_MAX_YAW, HERO_MAX_YAW);
      v.pitch = THREE.MathUtils.clamp(v.pitch, -HERO_MAX_PITCH, HERO_MAX_PITCH);

      const idleFor = (performance.now() - v.lastInteract) / 1000;
      const resting = !v.dragging && idleFor > HERO_IDLE_RETURN_S;
      if (resting) {
        if (motionState.reduced) {
          v.yaw = 0;
          v.pitch = 0;
          v.yawV = 0;
          v.pitchV = 0;
        } else {
          /* No shortest-way wrap needed here, unlike the showroom: the yaw
             is clamped to ±60°, so home is always the direct way. */
          const k = dampK(0.02, dt);
          v.yaw *= 1 - k;
          v.pitch *= 1 - k;
        }
      }
      /* The sway also stops once the curtain is down: there is no reason
         to keep the loop busy animating something nobody can see. During
         the sequence it fades out as the presentation takes over and
         returns once the pose has settled — the scrub is the deliberate
         motion there, and two idle motions at once read as wobble. */
      const swayGate = Math.max(1 - phase(s, 0.02, 0.12), phase(s, 0.9, 0.98));
      const sway =
        resting && !motionState.reduced && !document.hidden && !heroBand.curtained
          ? Math.sin(state.clock.elapsedTime * 0.3) * 0.045 * swayGate
          : 0;

      const camera = state.camera as THREE.PerspectiveCamera;
      const aspect = state.size.width / Math.max(1, state.size.height);
      const platform = platformAt(heroBand.phase);

      /* Band fraction → camera basis. Screen-space, so the rig's truck and
         parallax cancel and the mark stays over the platform.

         The anchor is a pure function of the video's loop clock now. It
         used to be shifted by the scroll as well, which moved the mark
         along the camera's UP axis at a fixed DEPTH while its orientation
         stayed `camera.quaternion` — so it was never re-aimed at the lens
         and the view angle swung 39° on desktop and 50° on a phone,
         measured. That is what read as the mark tilting and stacking. */
      const { right, up } = bandToCamera(
        platform.x,
        platform.y - FLOAT,
        camera.fov,
        aspect,
        DEPTH,
      );
      const q = camera.quaternion;
      FORWARD.set(0, 0, -1).applyQuaternion(q);
      RIGHT.set(1, 0, 0).applyQuaternion(q);
      UP.set(0, 1, 0).applyQuaternion(q);
      g.position
        .copy(camera.position)
        .addScaledVector(FORWARD, DEPTH)
        .addScaledVector(RIGHT, right)
        .addScaledVector(UP, up);
      /* Face the lens, then apply the view the VISITOR has dragged to.
         The group's origin was re-pivoted to the mark's base centre (see
         `norm` above) precisely so the anchor could place where the mark
         meets the platform — which means yaw and pitch here turn the mark
         about that same point, and the base cannot wander off the disc no
         matter how far it is rotated. */
      /* The user's view and the sequence's presentation COMPOSE — the drag
         keeps working through the whole runway. Both turn about the base
         pivot, so neither can move the anchor point. */
      const totalYaw = v.yaw + sway + showYaw;
      const totalPitch = v.pitch + showPitch;
      g.quaternion.copy(q);
      g.rotateY(totalYaw);
      g.rotateX(totalPitch);

      /* Size: a fraction of the band, capped on width. The platform's own
         radius grows with the dolly, so the mark grows with it — otherwise it
         would appear to shrink as the camera pushes in. */
      const halfH = Math.tan((camera.fov * Math.PI) / 360) * DEPTH;
      const bandH = 2 * halfH;
      const bandW = bandH * aspect;
      /* FIT. The emblem's base sits just above the platform; its top may not
         pass the measured bottom of the copy. That gap is the real budget, so
         the height is the smallest of: the gap, the tier's height cap, and
         the tier's width cap. Disjointness is therefore structural — nothing
         here depends on a guess about how the heading wraps.

         The dolly factor tracks the platform's own growth, so the mark does
         not appear to shrink as the camera pushes in. */
      const fit = FIT[tier];
      const dolly = platform.rx / ANCHOR_RX;
      const baseY = platform.y - FLOAT;
      /* The ceiling is whichever reaches lower: the copy, or the page
         chrome. Using the copy alone was wrong in short landscape, where
         the heading is `display: none` (so `copyBottom` is 0) but the nav
         pill still comes down to 32% of a 390px band — the mark was fitted
         into the whole band and sat BEHIND the pill. */
      const ceiling = Math.max(
        heroBand.copyBottom + COPY_GAP,
        heroBand.chromeBottom + CHROME_GAP,
      );
      /* Second limit: the mark turned to the drag limit (YAW_HEIGHT_PEAK
         taller on screen) must still clear the headline. Copy only — the
         chrome bound is unchanged, and where there is no heading
         (copyBottom 0, short landscape) this never binds. */
      const rotatedFraction = Math.max(
        MIN_HEIGHT,
        (baseY - (heroBand.copyBottom + ROTATED_COPY_GAP)) / YAW_HEIGHT_PEAK,
      );
      const gapFraction = Math.max(MIN_HEIGHT, Math.min(baseY - ceiling, rotatedFraction));
      const heightFraction = Math.min(gapFraction, fit.h * dolly);
      const worldH0 = Math.min(heightFraction * bandH, (fit.w * bandW) / norm.aspect);

      /* ── The sequence's growth, clamped by REST-STATE measurements ──
         `copyBottom`/`chromeBottom` are captured at rest (mount, fonts,
         resize — HomePage's measureCopy) and expressed in band space,
         where they are scroll-invariant; nothing here reads the scrolling
         copy's live position (owner condition 1). Growth multiplies the
         fitted size ABOUT THE BASE pivot, and three caps bound the wish:
         the grown top may not pass the measured ceiling, the grown width
         may not pass 95% of the band, and a layout whose fit is already
         gap-bound gets no growth at all. The base therefore never moves
         and the mark never climbs into the nav — Gate 7's STATIC
         assertion stays green through the whole runway. */
      const growBase = tier === "mobile" ? HERO_SHOW.growPhone : HERO_SHOW.grow;
      const growWish = lerp(1 + (growBase - 1) * growK, 1, settleK);
      // gapFraction already carries the rotated-top limit, so growth obeys it too.
      const growCapH = (gapFraction * bandH) / Math.max(worldH0, 1e-4);
      const growCapW = (0.95 * bandW) / Math.max(worldH0 * norm.aspect, 1e-4);
      const growFactor = Math.min(growWish, growCapH, growCapW);
      const worldH = worldH0 * growFactor;
      g.scale.setScalar(Math.max(0.001, worldH / norm.height));

      /* Publish the mark's projected box, so the DOM rotate surface can
         cover exactly the emblem and nothing else. Derived from the values
         the fit just produced rather than from a mesh traversal, so it
         costs nothing per frame.

         The width carries YAW_WIDTH_PEAK because the silhouette is widest
         part-way through the sweep rather than head-on — see that
         constant for the measurement. */
      const hitH = worldH * (state.size.height / bandH);
      const hitW = hitH * norm.aspect * YAW_WIDTH_PEAK;
      const baseScreenY = (platform.y - FLOAT) * state.size.height;
      heroBand.hit.w = hitW;
      heroBand.hit.h = hitH;
      heroBand.hit.x = platform.x * state.size.width - hitW / 2;
      heroBand.hit.y = baseScreenY - hitH;

      /* The feature card's one signal: OPACITY, written to the DOM by
         HomePage's existing rAF. Gated on the same fade as the emblem, so
         the curtain hides both through one mechanism. */
      heroBand.cardOpacity = phase(s, PH.card[0], PH.card[1]) * fade;

      /* ── Chips ──────────────────────────────────────────────────────
         Positions ride the group (set declaratively, per tier); here each
         frame writes only opacity, visibility and the counter-rotation
         that keeps the text facing the lens whatever the drag and the
         sweep have done. Stagger: first in is first out, the reference's
         rhythm. Prewarm: the first few frames draw all three at opacity 0
         so the program links and the textures upload at first paint. */
      Q_YAW.setFromAxisAngle(AXIS_Y, totalYaw);
      Q_PITCH.setFromAxisAngle(AXIS_X, totalPitch);
      Q_CHIP.multiplyQuaternions(Q_YAW, Q_PITCH).invert();
      const warm = chipPrewarm.current > 0;
      if (warm) chipPrewarm.current -= 1;
      const chipCount = chipRt.current.length;
      for (let i = 0; i < chipCount; i += 1) {
        const rt = chipRt.current[i];
        if (rt === undefined || rt.mesh === null || rt.mat === null) continue;
        const inStart = PH.chips[0] + i * PH.chipStagger;
        const outEnd = PH.chips[1] - (chipCount - 1 - i) * PH.chipStagger;
        const o =
          phase(s, inStart, inStart + PH.chipFade) *
          (1 - phase(s, outEnd - PH.chipFade, outEnd)) *
          fade;
        rt.mat.opacity = o;
        rt.mesh.visible = warm || o > 0.004;
        rt.mesh.quaternion.copy(Q_CHIP);
      }

      for (const m of fadeMats.current) m.opacity = fade;
    }),
  );

  /* Narrow frames pull the pills in, as FmcDevice does — phones swap to
     their own anchor set entirely (no clear air beside the mark there)
     and shrink the pills; tablets squeeze the desktop ring. */
  const phoneTier = tier === "mobile";
  const squeeze = phoneTier ? 0.66 : tier === "tablet" ? 0.86 : 1;
  const anchors = phoneTier ? CHIP_ANCHORS_PHONE : CHIP_ANCHORS;

  return (
    <group ref={group} visible={false}>
      <group position={norm.offset}>
        <primitive object={scene} />
      </group>
      {HERO_CHIPS.map((chip, i) => {
        const baked = chipsBaked[i];
        const at = anchors[i];
        if (baked === undefined || at === undefined) return null;
        return (
          <mesh
            key={`${chip.id}-${locale}`}
            position={[at[0] * (phoneTier ? 1 : squeeze), at[1] * (phoneTier ? 1 : squeeze), at[2]]}
            scale={[baked.w * squeeze, baked.h * squeeze, 1]}
            renderOrder={30}
            visible={false}
            ref={(el) => {
              const rt = chipRt.current[i];
              if (rt !== undefined) rt.mesh = el;
            }}
          >
            <planeGeometry args={[1, 1]} />
            <meshBasicMaterial
              map={baked.tex}
              transparent
              opacity={0}
              depthTest={false}
              depthWrite={false}
              fog={false}
              toneMapped={false}
              ref={(el) => {
                const rt = chipRt.current[i];
                if (rt !== undefined) rt.mat = el;
              }}
            />
          </mesh>
        );
      })}
    </group>
  );
}

/* Scratch vectors — the frame callback must not allocate. */
const FORWARD = new THREE.Vector3();
const RIGHT = new THREE.Vector3();
const UP = new THREE.Vector3();
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const Q_YAW = new THREE.Quaternion();
const Q_PITCH = new THREE.Quaternion();
const Q_CHIP = new THREE.Quaternion();
