import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef } from "react";
import type { JSX } from "react";
import * as THREE from "three";

import { getLocale } from "../locale";
import { motionState } from "../motion";
import { bumpDiag, timedFrame } from "../perf/probe";
import { dampProductScroll, productScroll } from "../productScroll";
import { markStageLoading, markStageReady, showroomState } from "../showroom";
import { suspenseFallback } from "../perf/SuspenseProbe";
import { logGlb } from "../perf/timeline";
import { SCENE, useTheme } from "../theme";
import { StageGlow } from "./FmcDevice";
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
 * The NO-TEARDOWN showcase — the honest counterpart to FmcDevice, and
 * since Gate 10 the home of every device that never explodes (FMC130 and
 * the Galileosky terminal, per the V3 presentation). It centers and
 * scale-normalizes the whole scene — single-mesh or multi-node alike —
 * and never pretends a part structure exists.
 *
 * V3's one motion: on a DETAIL page the runway scrub turns the device
 * (`yaw = baseYaw + turn · scrub`, damped, reversible, locale-mirrored) —
 * motion lives entirely in the canvas, per the Gate 5/7 rule. When the
 * scrub is not driving: the slow idle turn. In the SHOWROOM the rig
 * parent owns all user yaw, so the scene contributes only the scroll turn
 * (never active there — the showroom attaches no runway).
 *
 * Normalization, theme tinting and unmount disposal mirror FmcDevice's
 * contracts exactly, so switching between the two viewers leaves no GPU
 * resources behind.
 */

export type SimpleDeviceId = "fmc130" | "galileosky";

interface SimpleConfig {
  readonly url: string;
  /** Normalized footprint: largest bbox dimension → this many world units. */
  readonly span: number;
  /** Constant yaw bringing the model's large face to the camera. Applied
   *  outside any locale mirror — the camera trucks sideways but stays on
   *  +Z, so the same face must front the viewer in both locales. */
  readonly baseYaw: number;
  /** Radians per second of idle turn (0 under reduced motion). */
  readonly spin: number;
}

/** Full scroll travel of the V3 turn, radians. A touch over a half-turn:
 *  enough to show the far side and come back, never a dizzying spin. */
const SCROLL_TURN = Math.PI * 1.15;

const CONFIGS: Record<SimpleDeviceId, SimpleConfig> = {
  // FMC130 — span/pose carried over from its old FmcDevice config (the
  // exploded view was retired in Gate 10; the GLB's four nodes simply
  // render in place).
  fmc130: {
    url: "/models/fmc130.glb",
    span: 2.55,
    baseYaw: 0,
    spin: 0.16,
  },
  // Galileosky terminal — thin along X where the FMC is thin along Z, so
  // it takes the quarter turn to front the connector end (A/B verified in
  // its old FmcDevice config; carried over unchanged).
  galileosky: {
    url: "/models/galileosky.glb",
    span: 2.4,
    baseYaw: -Math.PI / 2,
    spin: 0.16,
  },
};

/** Warm one GLB ahead of selection, same contract as preloadFmc. Skips a
 *  path that is already warm — the old policy evicted and re-preloaded. */
export function preloadSimple(id: SimpleDeviceId): void {
  const url = CONFIGS[id].url;
  if (isMounted(url) || warmPaths().includes(url)) {
    logGlb("preload", url, id, "preloadSimple:skipped-already-warm");
    return;
  }
  bumpDiag("glbLoads");
  logGlb("preload", url, id, "preloadSimple");
  useGLTF.preload(url, false, true);
  notePreload(url, id);
}

/** Evict one GLB — the registry disposes and refuses mounted/displayed/kept. */
export function evictSimple(id: SimpleDeviceId, keep: ReadonlySet<string>): boolean {
  return evictGlb(CONFIGS[id].url, keep, "warm-policy");
}

export function SimpleDevice({
  id,
  stageGlow = true,
}: {
  id: SimpleDeviceId;
  /** Detail keeps the in-scene glow; the SHOWROOM passes false (oblique
   *  view + rig rotation turn the disc into a diagonal beam — the rig
   *  owns a camera-facing halo instead). */
  stageGlow?: boolean;
}): JSX.Element {
  const mode = useTheme();
  const glow = SCENE[mode].stageGlow;
  return (
    <Suspense fallback={suspenseFallback(`simple:${id}`)}>
      {stageGlow && glow !== null && <StageGlow color={glow} />}
      <SimpleModel id={id} />
    </Suspense>
  );
}

function SimpleModel({ id }: { id: SimpleDeviceId }): JSX.Element {
  const cfg = CONFIGS[id];
  const group = useRef<THREE.Group>(null);
  const entrance = useRef(motionState.reduced ? 1 : 0);
  const mode = useTheme();

  const gltf = useGLTF(cfg.url, false, true);
  /* PER-MOUNT CLONE — `useGLTF` hands the SAME scene object to every mount and
     an Object3D has one parent, so overlapping mounts would reparent it.
     clone() shares geometry and material references: a node-tree walk, zero
     extra GPU memory. See src/three/glbRegistry.ts for the ownership rule. */
  const scene = useMemo(() => gltf.scene.clone(), [gltf.scene]);

  // Showroom poster crossfade: mounting here means the GLB is decoded.
  useEffect(() => {
    markStageReady();
    return () => {
      markStageLoading();
    };
  }, [id]);

  // ── Auto-centering + scale normalization (Box3 on mount) ──────────────
  const norm = useMemo(() => {
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    return {
      scale: cfg.span / Math.max(size.x, size.y, size.z, 1e-4),
      offset: [-center.x, -center.y, -center.z] as const,
    };
  }, [scene, cfg]);

  // Theme tint on CLONES — the cached source materials are shared with the
  // loader cache and must not be mutated in place.
  const originals = useMemo(() => {
    const map = new Map<THREE.Mesh, THREE.Material>();
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh === true && !Array.isArray(mesh.material)) map.set(mesh, mesh.material);
    });
    return map;
  }, [scene]);

  const themed = useMemo(() => {
    const P = SCENE[mode];
    const clones = new Map<THREE.Material, THREE.Material>();
    originals.forEach((source) => {
      if (clones.has(source)) return;
      const clone = source.clone();
      if (clone instanceof THREE.MeshStandardMaterial) clone.color.set(P.deviceTint);
      clones.set(source, clone);
    });
    return clones;
  }, [originals, mode]);

  useEffect(() => {
    originals.forEach((source, mesh) => {
      const clone = themed.get(source);
      if (clone !== undefined) mesh.material = clone;
    });
    return () => {
      themed.forEach((clone) => {
        clone.dispose();
      });
    };
  }, [originals, themed]);

  /* Cache registration, NOT teardown: the GLB's geometries, source materials
     and textures belong to the cache entry (src/three/glbRegistry.ts). This
     mount disposes none of them and never calls useGLTF.clear — the warm/evict
     policy is the only thing that frees them, and it refuses any path that is
     mounted, displayed or kept. acquire/release are paired in ONE effect so a
     development double-invoke settles back to exactly one reference. */
  useEffect(() => {
    registerGlb(cfg.url, id, gltf.scene, gltf.materials);
    acquireGlb(cfg.url);
    return () => {
      releaseGlb(cfg.url);
    };
  }, [gltf.scene, gltf.materials, cfg.url, id]);

  useFrame(timedFrame("frame:simple", (state, dt) => {
    const t = state.clock.elapsedTime;
    const reduced = motionState.reduced;

    entrance.current = Math.min(1, entrance.current + dt * 0.55);
    const inE = 1 - Math.pow(1 - entrance.current, 3);

    const g = group.current;
    if (g === null) return;

    /* V3: the detail runway turns the device. Damped once per frame in
       the scrub's own store; reduced motion never attaches the runway, so
       `driven` is false there and the pose holds still. The turn mirrors
       with the locale, as every presentation turn does — the camera
       trucks to the other side for LTR. */
    const scrub = productScroll.driven && !reduced ? dampProductScroll(dt) : 0;
    const mx = getLocale() === "en" ? -1 : 1;
    const scrollYaw = mx * SCROLL_TURN * scrub;
    // While the scrub drives, the idle motions damp down — the scroll is
    // the deliberate motion (FmcDevice's `idle` rule, same constant).
    const idle = productScroll.driven ? 0.35 : 1;
    const float = reduced ? 0 : Math.sin(t * 0.9) * 0.05 * idle;
    // In the SHOWROOM the rig parent owns yaw (user drag + gated sway) —
    // a clock turn would spin under the user's finger. Elsewhere: the
    // slow idle turn, paused while the scrub drives. Reduced motion holds
    // still.
    const clockYaw =
      showroomState.active || reduced || productScroll.driven ? 0 : t * cfg.spin;
    g.scale.setScalar(Math.max(0.001, lerpIn(inE)));
    g.position.set(0, 0.15 + float - (1 - inE) * 1.6, 0);
    g.rotation.y = cfg.baseYaw + clockYaw + scrollYaw + (1 - inE) * 0.9;
    g.rotation.x = (reduced ? 0 : Math.sin(t * 0.5) * 0.04 * idle) + 0.1 * scrub;
  }));

  return (
    <group ref={group}>
      {/* Normalization wrapper: uniform fit scale, then the pivot shift
          that puts the model's own center on the group origin. */}
      <group scale={norm.scale}>
        <group position={norm.offset}>
          <primitive object={scene} />
        </group>
      </group>
    </group>
  );
}

/** Entrance scale ramp — matches FmcDevice's 0.6 → 1 settle. */
function lerpIn(inE: number): number {
  return 0.6 + (1 - 0.6) * inE;
}
