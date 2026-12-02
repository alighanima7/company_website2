import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef } from "react";
import type { JSX } from "react";
import * as THREE from "three";

import {
  ANCHOR_RX,
  bandToCamera,
  heroBand,
  HERO_IDLE_RETURN_S,
  HERO_MAX_PITCH,
  HERO_MAX_YAW,
  heroView,
  platformAt,
} from "../heroAnchor";
import { dampK, motionState } from "../motion";
import { suspenseFallback } from "../perf/SuspenseProbe";
import { PERF, timedFrame } from "../perf/probe";
import { useViewportTier } from "../responsive";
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
        return;
      }
      g.visible = true;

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
         to keep the loop busy animating something nobody can see. */
      const sway =
        resting && !motionState.reduced && !document.hidden && !heroBand.curtained
          ? Math.sin(state.clock.elapsedTime * 0.3) * 0.045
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
      g.quaternion.copy(q);
      g.rotateY(v.yaw + sway);
      g.rotateX(v.pitch);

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
      const gapFraction = Math.max(MIN_HEIGHT, baseY - ceiling);
      const heightFraction = Math.min(gapFraction, fit.h * dolly);
      const worldH = Math.min(heightFraction * bandH, (fit.w * bandW) / norm.aspect);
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

      for (const m of fadeMats.current) m.opacity = fade;
    }),
  );

  return (
    <group ref={group} visible={false}>
      <group position={norm.offset}>
        <primitive object={scene} />
      </group>
    </group>
  );
}

/* Scratch vectors — the frame callback must not allocate. */
const FORWARD = new THREE.Vector3();
const RIGHT = new THREE.Vector3();
const UP = new THREE.Vector3();
