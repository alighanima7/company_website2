import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef } from "react";
import type { JSX } from "react";
import * as THREE from "three";

import { ANCHOR_RX, bandToCamera, heroBand, platformAt } from "../heroAnchor";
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
  desktop: { h: 0.42, w: 0.3 },
  tablet: { h: 0.46, w: 0.4 },
  mobile: { h: 0.4, w: 0.76 },
};

/** Clear air between the copy's last line and the top of the mark, as a
 *  fraction of the viewport.
 *
 *  0.065, not 0.045: at 390x844 in English the heading runs to three lines
 *  and the dolly grows the mark ~9% by the end of the pass, which closed the
 *  gap to within 8px of the headline (measured against the emblem's bounding
 *  box, which is itself conservative — the box is world-axis-aligned and the
 *  mark faces the lens, so it reads taller than the mark actually is). The
 *  extra margin keeps even that pessimistic measure clear. */
const COPY_GAP = 0.065;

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
      bbox: () => {
        const g = group.current;
        const cam = cameraRef.current;
        if (g === null || cam === null || !g.visible) return null;
        const box = new THREE.Box3().setFromObject(g);
        if (box.isEmpty()) return null;
        const { width, height } = sizeRef.current;
        let left = Infinity;
        let right = -Infinity;
        let top = Infinity;
        let bottom = -Infinity;
        const v = new THREE.Vector3();
        for (const xi of [box.min.x, box.max.x]) {
          for (const yi of [box.min.y, box.max.y]) {
            for (const zi of [box.min.z, box.max.z]) {
              v.set(xi, yi, zi).project(cam);
              const px = ((v.x + 1) / 2) * width;
              const py = ((1 - v.y) / 2) * height;
              if (px < left) left = px;
              if (px > right) right = px;
              if (py < top) top = py;
              if (py > bottom) bottom = py;
            }
          }
        }
        /* The AABB is world-axis-aligned and the group is turned to face the
           lens, so its bottom corner projects BELOW the emblem's real base.
           The group's ORIGIN is the base centre by construction (the mesh is
           re-pivoted to box.min.y), so project that for the anchor and keep
           the AABB only for the conservative disjointness check. */
        const origin = g.getWorldPosition(new THREE.Vector3()).project(cam);
        return {
          left,
          right,
          top,
          bottom,
          midX: (left + right) / 2,
          baseX: ((origin.x + 1) / 2) * width,
          baseY: ((1 - origin.y) / 2) * height,
        };
      },
      band: () => ({ ...heroBand }),
    };
    (window as unknown as { __hero?: unknown }).__hero = api;
    return () => {
      delete (window as unknown as { __hero?: unknown }).__hero;
    };
  }, []);

  useFrame(
    timedFrame("frame:hero-logo", (state) => {
      if (PERF) {
        cameraRef.current = state.camera;
        sizeRef.current = { width: state.size.width, height: state.size.height };
      }
      const g = group.current;
      if (g === null) return;

      /* Gate: the plate has faded, or the band is off screen. Hide once and
         do nothing further — Act 2 must not pay for a logo nobody can see. */
      const fade = heroBand.visible ? heroBand.plateOpacity : 0;
      if (fade <= FADE_FLOOR) {
        if (g.visible) {
          g.visible = false;
          for (const m of fadeMats.current) m.opacity = 0;
        }
        return;
      }
      g.visible = true;

      const camera = state.camera as THREE.PerspectiveCamera;
      const aspect = state.size.width / Math.max(1, state.size.height);
      const platform = platformAt(heroBand.phase);

      // Band fraction → camera basis. Screen-space, so the rig's truck and
      // parallax cancel and the mark stays over the platform.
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
      // Face the lens squarely: the plate is flat, so any yaw of its own
      // would read as the emblem detaching from the scene behind it.
      g.quaternion.copy(q);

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
      const gapFraction = Math.max(MIN_HEIGHT, baseY - (heroBand.copyBottom + COPY_GAP));
      const heightFraction = Math.min(gapFraction, fit.h * dolly);
      const worldH = Math.min(heightFraction * bandH, (fit.w * bandW) / norm.aspect);
      g.scale.setScalar(Math.max(0.001, worldH / norm.height));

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
