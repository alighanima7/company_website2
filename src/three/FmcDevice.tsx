import { Html, useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import * as THREE from "three";

import { FMC920_CALLOUTS, GALILEOSKY10_CALLOUTS } from "../content";
import type { PartCallout } from "../content";
import { getLocale, useLocale } from "../locale";
import { dampK, lerp, motionState, phase } from "../motion";
import { bumpDiag, FLAGS, PERF, timedFrame } from "../perf/probe";
import { dampProductScroll, pairShow, productScroll } from "../productScroll";
import { markStageLoading, markStageReady, showroomState } from "../showroom";
import { suspenseFallback } from "../perf/SuspenseProbe";
import { logEvent, logGlb } from "../perf/timeline";
import {
  acquireGlb,
  evictGlb,
  isMounted,
  notePreload,
  registerGlb,
  releaseGlb,
  warmPaths,
} from "./glbRegistry";
import { useIsMobile, useViewportTier } from "../responsive";
import { SCENE, useTheme } from "../theme";

/**
 * THE TEARDOWN PAIR (Gate 10): exactly two products explode — FMC920 and
 * Galileosky 10 — and both are DUAL-STATE assets (a closed `assembled`
 * proxy + real authored teardown parts, merged by
 * scripts/optimize-models.mjs). Nothing else on the site explodes; the
 * no-teardown devices live in SimpleDevice.
 *
 * One input drives everything: the explode value, 0 assembled → 1 fully
 * exploded. In DETAIL views it is productScroll (the runway scrub) —
 * damped here once per frame, or read ALREADY-DAMPED when a coordinating
 * parent (PairStage) damps it once for two synced mounts. In the SHOWROOM
 * it is the controlled `explode` prop (the text toggle), damped locally
 * to the same feel. Part positions are authored-home + offset·phase(t),
 * so returning to 0 restores the EXACT original assembly. Reduced motion
 * pins the pose assembled in detail and jumps instantly in the showroom.
 *
 * FOCUS (the V2 step narration): the pair page can single out one part —
 * `focusable` mounts clone materials PER MESH, and `focusKey` ghosts every
 * other part to a low opacity while the narrated one stays full. The
 * sibling device on that page mounts without focus and simply explodes in
 * sync.
 */

/** The V2 teardown pair — the ONLY products that explode. Everything
 *  else renders through SimpleDevice; this component never fakes a
 *  teardown. */
export type FmcId = "fmc920" | "galileosky10";

/** Engine axis the parts separate along (the devices' front/back). */
const EXPLODE_AXIS: "x" | "y" | "z" = "z";
/** Travel of the outermost parts at full explosion, in multiples of the
 *  model's depth along EXPLODE_AXIS (per-part trims in CONFIGS scale it). */
const EXPLODE_DISTANCE = 0.9;
/** Minimum separation every part gets — keeps near-center parts from
 *  reading as glued to their neighbors. Same units as EXPLODE_DISTANCE. */
const EXPLODE_MIN_SEP = 0.18;
/** Per-part stagger: each part's travel window starts this much later
 *  than the previous one's (outermost first), so the opening feels
 *  layered instead of rigid. */
const EXPLODE_STAGGER = 0.07;

interface FmcPartSpec {
  /** Callout id (FMC*_CALLOUTS) whose chip anchors on this part. */
  readonly callout?: string;
  /** Chip anchor offset from the part's exploded center (normalized units). */
  readonly labelAt?: readonly [number, number, number];
  /** Per-part travel trim on the shared explode distance. */
  readonly travel?: number;
  /** Explicit explode travel VECTOR (source units), overriding the axis
   *  formula entirely. Dual-state models use it: their parts return to an
   *  authored teardown arrangement (the FMC920 merge's vectors are the exact
   *  negations of the pipeline's collapse offsets — see the model's entry
   *  in scripts/optimize-models.mjs), not a spread along one axis. */
  readonly offsetVec?: readonly [number, number, number];
}

interface FmcConfig {
  readonly url: string;
  /** Normalized footprint: largest bbox dimension → this many world units. */
  readonly span: number;
  /** Extra trim on the explode travel — the FMC920 normalizes much larger
   *  (its source is tiny), so its spread needs reining in. */
  readonly explodeScale: number;
  /** Group scale at full explosion keeps the widened spread in frame. */
  readonly explodedScale: number;
  /** Presentation yaw at full explosion — enough to read the Z-spread as
   *  depth, small enough that the label faces keep talking to the camera. */
  readonly openYaw: number;
  /** Constant yaw that turns the model's large face toward the camera at
   *  rest. The FMC exports already face +Z so they leave this at 0; the
   *  Galileosky export is thin along X instead and needs a quarter turn.
   *  Deliberately applied OUTSIDE the locale mirror — the camera moves to
   *  the other side horizontally but stays on +Z, so the same face must
   *  front the viewer in both locales. */
  readonly baseYaw?: number;
  /** DUAL-STATE mode: node key (partKey convention) of the ASSEMBLED
   *  proxy mesh. The source ships the closed unit and the teardown as
   *  SEPARATE geometry (translating the parts measurably cannot rebuild
   *  the closed shell), so at explode 0 the proxy alone is visible and a
   *  short cross-fade swaps it for the parts as the teardown opens. */
  readonly assembledKey?: string;
  /** Axis the axis-formula parts separate along (default EXPLODE_AXIS).
   *  the FMC920 teardown is authored as a vertical stack — "y". */
  readonly explodeAxis?: "x" | "y" | "z";
  readonly callouts: readonly PartCallout[];
  /** Node name (sanitized: lowercase alphanumerics — three.js strips the
   *  dots from "root.0.refined") → part behavior. */
  readonly parts: Readonly<Record<string, FmcPartSpec>>;
}

const CONFIGS: Record<FmcId, FmcConfig> = {
  // FMC920 — the dual-state asset (Gate 10 promoted it over the deleted
  // original): `assembled` is the closed unit the resting view shows;
  // root0/1/2 are the real teardown layers (front housing / circuit board /
  // back tray + harness), parked by the pipeline at their registered
  // positions INSIDE the unit. Each offsetVec is the exact negation of that
  // collapse offset, so full explode reproduces the artist's authored stack
  // byte-for-byte (verified by render).
  fmc920: {
    url: "/models/fmc920.glb",
    span: 2.2,
    explodeScale: 1, // unused: every part carries an explicit offsetVec
    explodedScale: 0.9,
    openYaw: -0.5,
    assembledKey: "assembled",
    explodeAxis: "y",
    callouts: FMC920_CALLOUTS,
    parts: {
      root0: { callout: "f920-board", labelAt: [1.4, 0, 0.2], offsetVec: [-0.513, 0.583, 0.103] },
      root1: { callout: "f920-front", labelAt: [-0.3, 1.1, 0.3], offsetVec: [-0.32, 0.998, -0.064] },
      root2: { callout: "f920-back", labelAt: [-1.3, -0.9, 0.1], offsetVec: [-0.013, 0.02, 0.03] },
    },
  },
  // Galileosky 10 — Gate 10's NEW dual-state asset: assembled `model`
  // proxy + a four-part teardown authored as an opened vertical stack
  // (base tray, mid deck, two top layers). offsetVec values are the exact
  // negations of the pipeline's collapse offsets; values marked [tune]
  // carry render-pass starting guesses.
  galileosky10: {
    url: "/models/galileosky10.glb",
    span: 2.3, // [tune] framed on the assembled proxy
    explodeScale: 1, // unused: every part carries an explicit offsetVec
    explodedScale: 0.78, // [tune] the vertical stack reads tall
    openYaw: -0.5, // [tune]
    assembledKey: "assembled",
    explodeAxis: "y",
    callouts: GALILEOSKY10_CALLOUTS,
    parts: {
      root0: { callout: "gsky10-base", labelAt: [1.5, -0.4, 0.3], offsetVec: [0, 0, 0] },
      root1: { callout: "gsky10-mid", labelAt: [-1.5, 0.3, 0.3], offsetVec: [0, 0.3, 0] },
      root2: { callout: "gsky10-top", labelAt: [1.4, 1.2, 0.3], offsetVec: [0, 0.8, 0] },
      root3: { offsetVec: [0, 0.78, 0] }, // second top piece — travels unnarrated
    },
  },
};

/** Warm ONE GLB — the showroom calls this for the selection's neighbours, so
 *  the multi-megabyte fetches are spread across browsing instead of landing
 *  together on entry. Draco OFF (CDN decoder), meshopt ON (bundled).
 *
 *  Skips a path that already holds a cache entry: the old policy cleared
 *  everything outside the keep set and then re-preloaded, so a product could
 *  be evicted and re-fetched milliseconds later. */
export function preloadFmc(id: FmcId): void {
  const url = CONFIGS[id].url;
  if (isMounted(url) || warmPaths().includes(url)) {
    logGlb("preload", url, id, "preloadFmc:skipped-already-warm");
    return;
  }
  bumpDiag("glbLoads");
  logGlb("preload", url, id, "preloadFmc");
  useGLTF.preload(url, false, true);
  notePreload(url, id);
}

/** Evict one GLB — disposes the cache entry's GPU resources and drops the
 *  loader entry, refusing if the path is mounted, displayed or kept. The
 *  registry owns the decision; this is only the id → path hop. */
export function evictFmc(id: FmcId, keep: ReadonlySet<string>): boolean {
  return evictGlb(CONFIGS[id].url, keep, "warm-policy");
}

/** Node-name key: three's GLTFLoader sanitizes "root.0.refined" into
 *  "root0refined" — normalize the same way so the config map matches. */
function partKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

interface PartState {
  readonly node: THREE.Object3D;
  /** Authored local position — the assembled pose this part returns to. */
  readonly home: THREE.Vector3;
  /** Full-explosion travel along the config's explode axis, source units. */
  readonly offset: number;
  /** Explicit travel vector (source units) — overrides `offset` entirely. */
  readonly vec?: THREE.Vector3;
  /** Stagger window [start, end] on the 0..1 explode progress. */
  readonly window: readonly [number, number];
  /** Chip content + anchor (normalized space), when this part narrates. */
  readonly chip?: { readonly callout: PartCallout; readonly at: readonly [number, number, number] };
}

/** The parts memo's result: the travelling parts, the dual-state assembled
 *  proxy (null outside dual-state mode) and the resolved explode axis. */
interface PartTable {
  readonly list: readonly PartState[];
  readonly assembled: THREE.Object3D | null;
  readonly axis: "x" | "y" | "z";
}

/** Soft radial backdrop behind the device — SCENE.stageGlow decides per
 *  theme (dark: a mid-teal halo so the black units silhouette instead of
 *  melting into the night canvas — chosen over the flat variant by A/B
 *  renders; light: null, the paper canvas separates on its own). */
export function StageGlow({
  color,
  position = [0, 0.3, -1.8],
  scale = 4.4,
  opacity = 1,
  meshRef,
}: {
  color: string;
  position?: readonly [number, number, number];
  scale?: number;
  opacity?: number;
  /** For callers that re-orient the quad per frame (the rig billboards it). */
  meshRef?: (el: THREE.Mesh | null) => void;
}): JSX.Element {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (ctx !== null) {
      // Parse the hex directly — THREE.Color would convert to linear
      // components (color management) and paint the gradient near-black.
      const hex = color.replace("#", "");
      const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ");
      const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
      g.addColorStop(0, `rgba(${rgb}, 1)`);
      g.addColorStop(0.55, `rgba(${rgb}, 0.6)`);
      g.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 256);
    }
    // Deliberately left in linear interpretation: the halo reads a stop
    // brighter than the literal hex, which is the A/B-approved look —
    // tagging it sRGB dims it into the canvas.
    return new THREE.CanvasTexture(canvas);
  }, [color]);

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  return (
    <mesh position={[position[0], position[1], position[2]]} scale={scale} ref={meshRef}>
      <circleGeometry args={[1, 48]} />
      <meshBasicMaterial map={texture} transparent opacity={opacity} fog={false} depthWrite={false} />
    </mesh>
  );
}

interface FmcDeviceProps {
  readonly id: FmcId;
  readonly showChips?: boolean;
  /** Controlled explode target (showroom's text toggle). When defined the
   *  scene damps toward it; when absent the detail runway scrub drives. */
  readonly explode?: number;
  /** Mount the in-scene glow disc (detail pages). The SHOWROOM passes
   *  false: viewed obliquely from its trucked camera — and rotating with
   *  the rig — the disc projects as a hard diagonal beam across the
   *  model; the rig renders its own camera-facing halo instead. */
  readonly stageGlow?: boolean;
  /** The runway scrub has ALREADY been damped this frame by a coordinating
   *  parent (PairStage damps once for two synced mounts) — read
   *  productScroll.current instead of damping again. */
  readonly externallyDamped?: boolean;
  /** V2 step focus: mount with PER-MESH material clones so one part can
   *  be singled out. The narrated key itself is read PER FRAME from
   *  `pairShow.focus` (src/productScroll.ts) — the step card writes that
   *  store on band crossings, and no re-render is involved. */
  readonly focusable?: boolean;
}

/** Suspense shell: the GLB decodes off the critical path — the stage's
 *  lights and the page DOM never wait on it. */
/** Opacity every non-narrated part drops to while a focusKey is set. */
const FOCUS_GHOST = 0.22;

/* The pair member the current step does NOT narrate (§4 desktop) fades to
   SCENE[theme].pairGhost — light 0.10, dark 0.08 (how they were set: see
   the token) — BELOW FOCUS_GHOST, so the visual order is unambiguous in
   both themes:

     narrated part 1.0  >  narrated device's context parts 0.22
                        >  the other device 0.10 / 0.08

   Its stage glow stays on: in dark it is what keeps the ghost readable as
   a device (the body silhouettes against the halo).

   (It was a flat 0.28 — above the context parts — which made the device
   not being talked about read stronger than the narrated device's own
   shell. Owner decision 2026-12-04: the other device must be clearly the
   dimmest thing on the stage.) Opacity only, so no program changes. */

export function FmcDevice({
  id,
  showChips = true,
  explode,
  stageGlow = true,
  externallyDamped = false,
  focusable = false,
}: FmcDeviceProps): JSX.Element {
  const mode = useTheme();
  const glow = SCENE[mode].stageGlow;
  return (
    <Suspense fallback={suspenseFallback(`fmc:${id}`)}>
      {stageGlow && glow !== null && <StageGlow color={glow} />}
      <FmcModel
        id={id}
        showChips={showChips}
        externallyDamped={externallyDamped}
        focusable={focusable}
        {...(explode !== undefined ? { explode } : {})}
      />
    </Suspense>
  );
}

function FmcModel({
  id,
  showChips,
  explode: explodeProp,
  externallyDamped,
  focusable,
}: {
  id: FmcId;
  showChips: boolean;
  explode?: number;
  externallyDamped: boolean;
  focusable: boolean;
}): JSX.Element {
  const cfg = CONFIGS[id];
  const group = useRef<THREE.Group>(null);
  const chipRefs = useRef<Array<HTMLDivElement | null>>([]);
  const entrance = useRef(motionState.reduced ? 1 : 0);
  /** Damped copy of the controlled explode prop (showroom toggle). */
  const expCurrent = useRef(0);
  /** Damped whole-device ghost (1 = full) — see SCENE[theme].pairGhost. */
  const ghostK = useRef(1);
  /** Whether this mount's meshes currently cast (see the ghost block). */
  const casting = useRef(true);
  // Chip <Html> portals recompute a screen-space transform EVERY frame
  // while mounted — they mount only once the teardown is well open (and
  // never under reduced motion; the DOM spec table carries the content).
  const [chipsLive, setChipsLive] = useState(false);
  const chipsLiveRef = useRef(false);
  const mode = useTheme();
  const locale = useLocale();
  const isMobile = useIsMobile();
  const tier = useViewportTier();

  const gltf = useGLTF(cfg.url, false, true);

  /* PER-MOUNT CLONE. `useGLTF` hands back the SAME scene object to every
     mount, and an Object3D has exactly one parent — so two overlapping
     mounts of one path (a showroom -> detail transition under Suspense)
     would reparent it and blank one of them. Until now that was impossible
     only because the teardown cleared the cache and forced a fresh parse
     every time; removing that clear removes the accidental protection.

     `Object3D.clone()` SHARES geometry and material references, so this
     costs a node-tree walk (six nodes at most) and zero extra GPU memory.
     The per-theme material cloning below then clones from the shared
     originals onto this tree's meshes, leaving the cache's own materials
     untouched. None of these GLBs are skinned or animated, so a plain
     clone() is sufficient — no SkeletonUtils. */
  const scene = useMemo(() => gltf.scene.clone(), [gltf.scene]);

  /* ── ?perf=1 forensics (no behaviour change) ───────────────────────────
     Three facts the flicker investigation needs and could not get: whether
     this component instance actually unmounted, which of the teardown
     effect's deps moved, and which prop/identity change triggered a given
     re-render. All three are refs + log lines; nothing here affects what is
     rendered. */
  const propSig = useRef("");

  useEffect(() => {
    logEvent("scene", "FmcModel:mount", `id=${id} url=${cfg.url}`);
    return () => {
      logEvent("scene", "FmcModel:unmount", `id=${id} url=${cfg.url}`);
    };
  }, [id, cfg.url]);

  const sig =
    `id=${id} theme=${mode} locale=${locale} mobile=${String(isMobile)} ` +
    `tier=${tier} explode=${String(explodeProp)} chips=${String(chipsLive)}`;
  if (PERF && sig !== propSig.current) {
    const before = propSig.current;
    propSig.current = sig;
    if (before !== "") logEvent("props", "FmcModel", sig);
  }

  // Showroom poster crossfade: this component mounting MEANS the GLB is
  // decoded and the first real frame is imminent. No-op outside showroom.
  useEffect(() => {
    markStageReady();
    return () => {
      markStageLoading();
    };
  }, [id]);

  // ── Auto-centering + scale normalization (Box3 on mount) ──────────────
  const norm = useMemo(() => {
    // Dual-state models frame on the ASSEMBLED proxy alone. Box3 ignores
    // visibility, so the whole-scene box would include the teardown parts
    // parked (hidden) inside the unit — their slight overhang inflated the
    // box ~6% and pulled its center sideways, which rendered the resting
    // unit small and off-center. Products without assembledKey keep the
    // whole-scene box, byte-identically.
    let target: THREE.Object3D = scene;
    if (cfg.assembledKey !== undefined) {
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh === true && partKey(obj.name) === cfg.assembledKey) {
          target = obj;
        }
      });
    }
    const box = new THREE.Box3().setFromObject(target);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const scale = cfg.span / Math.max(size.x, size.y, size.z, 1e-4);
    return {
      scale,
      size,
      center,
      offset: [-center.x, -center.y, -center.z] as const,
    };
  }, [scene, cfg]);

  /* Part table: each mesh node's assembled home, its explode travel along
     EXPLODE_AXIS (proportional to where it sits relative to the model
     center — front parts fly front, back parts fly back — plus a minimum
     separation), a stagger window ranked outermost-first, and its chip
     anchor at the exploded position. Computed ONCE per load: the loader
     cache is cleared on unmount, so the scene always arrives assembled. */
  const { list: parts, assembled, axis } = useMemo<PartTable>(() => {
    const axis = cfg.explodeAxis ?? EXPLODE_AXIS;
    const half = Math.max((axis === "x" ? norm.size.x : axis === "y" ? norm.size.y : norm.size.z) / 2, 1e-4);
    const depth = half * 2;
    const meshes: THREE.Object3D[] = [];
    let assembledNode: THREE.Object3D | null = null;
    scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh !== true) return;
      // Dual-state: the assembled proxy never travels — it is the thing
      // the parts cross-fade against, so it stays out of the part table.
      if (cfg.assembledKey !== undefined && partKey(obj.name) === cfg.assembledKey) {
        assembledNode = obj;
        return;
      }
      meshes.push(obj);
    });

    const raw = meshes.map((node) => {
      const box = new THREE.Box3().setFromObject(node);
      const center = box.getCenter(new THREE.Vector3());
      const rel = center[axis] - norm.center[axis];
      const spec = cfg.parts[partKey(node.name)];
      const sign = rel === 0 ? 1 : Math.sign(rel);
      const travel = spec?.travel ?? 1;
      const vec = spec?.offsetVec;
      const offset =
        vec !== undefined
          ? 0
          : (rel / half) * EXPLODE_DISTANCE * depth * cfg.explodeScale * travel +
            sign * EXPLODE_MIN_SEP * depth * cfg.explodeScale * travel;
      return { node, center, spec, offset, vec };
    });

    // Outermost parts open first; inner ones follow — layered, not rigid.
    const magnitude = (r: (typeof raw)[number]): number =>
      r.vec !== undefined ? Math.hypot(r.vec[0], r.vec[1], r.vec[2]) : Math.abs(r.offset);
    const order = [...raw].sort((a, b) => magnitude(b) - magnitude(a));
    const list = raw.map((r) => {
      const rank = order.indexOf(r);
      const start = 0.04 + rank * EXPLODE_STAGGER;
      const callout =
        r.spec?.callout !== undefined ? cfg.callouts.find((c) => c.id === r.spec?.callout) : undefined;
      const exploded = new THREE.Vector3()
        .copy(r.center)
        .sub(norm.center)
        .multiplyScalar(norm.scale);
      if (r.vec !== undefined) {
        exploded.x += r.vec[0] * norm.scale;
        exploded.y += r.vec[1] * norm.scale;
        exploded.z += r.vec[2] * norm.scale;
      } else {
        exploded[axis] += r.offset * norm.scale;
      }
      return {
        node: r.node,
        home: r.node.position.clone(),
        offset: r.offset,
        ...(r.vec !== undefined ? { vec: new THREE.Vector3(r.vec[0], r.vec[1], r.vec[2]) } : {}),
        window: [start, Math.min(start + 0.72, 0.98)] as const,
        ...(callout !== undefined && r.spec?.labelAt !== undefined
          ? {
              chip: {
                callout,
                at: [
                  exploded.x + r.spec.labelAt[0],
                  exploded.y + r.spec.labelAt[1],
                  exploded.z + r.spec.labelAt[2],
                ] as const,
              },
            }
          : {}),
      };
    });
    return { list, assembled: assembledNode, axis };
  }, [scene, cfg, norm]);

  // Every mesh casts onto the daylight shadow catcher AND self-receives
  // the key light — normalBias at the light kills acne.
  useEffect(() => {
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh === true) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    casting.current = true;
  }, [scene]);

  /* Material harmony: keep the authored PBR set and re-grade it per theme
     via cloned materials — same contract as the Tracker (daylight runs the
     texture untouched, the night room pulls it toward the navy alloy).
     Clones per theme; the loader's originals stay pristine clone sources. */
  const originals = useMemo(() => {
    const map = new Map<THREE.Mesh, THREE.Material>();
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh === true && !Array.isArray(mesh.material)) map.set(mesh, mesh.material);
    });
    return map;
  }, [scene]);

  /* Themed clones, keyed BY MESH. Outside focus mode meshes that share a
     source material share one clone (byte-identical to the old per-material
     map); `focusable` mounts clone per mesh instead, so the V2 narration
     can ghost one part without dimming its material-sharing siblings. */
  const themed = useMemo(() => {
    const P = SCENE[mode];
    const shared = new Map<THREE.Material, THREE.Material>();
    const byMesh = new Map<THREE.Mesh, THREE.Material>();
    originals.forEach((source, mesh) => {
      let clone: THREE.Material | undefined = focusable ? undefined : shared.get(source);
      if (clone === undefined) {
        clone = source.clone();
        if (clone instanceof THREE.MeshStandardMaterial) clone.color.set(P.deviceTint);
        /* TRANSPARENT FOR LIFE, not toggled mid-teardown.
           `transparent` is part of three's program cache key, so flipping
           it as the cross-fade opens and closes asks the renderer for a
           DIFFERENT program — and the first time each variant is needed it
           LINKS, mid-scroll, which is exactly the stall this project
           spent Gate 6 removing (measured here: 250ms of
           getProgramParameter inside one fling into §4).
           HeroLogo3D made the same call for the same reason. The cost is
           transparency sorting on these meshes at rest; the benefit is
           that no program is ever linked while the page is moving. */
        clone.transparent = true;
        if (!focusable) shared.set(source, clone);
      }
      byMesh.set(mesh, clone);
    });
    return byMesh;
  }, [originals, mode, focusable]);

  useEffect(() => {
    const unique = new Set(themed.values());
    themed.forEach((clone, mesh) => {
      mesh.material = clone;
    });
    return () => {
      unique.forEach((clone) => {
        clone.dispose();
      });
    };
  }, [themed]);

  /* Dual-state only: the themed clones split into the assembled proxy's
     materials and the parts' (disjoint by construction — the two states
     ship separate material sets), so the frame loop can cross-fade their
     opacity without touching any other product's path. */
  const fadeMats = useMemo(() => {
    if (assembled === null) return null;
    const under = new Set<THREE.Object3D>();
    assembled.traverse((o) => {
      under.add(o);
    });
    const assembledMats = new Set<THREE.Material>();
    const partMats = new Set<THREE.Material>();
    themed.forEach((clone, mesh) => {
      (under.has(mesh) ? assembledMats : partMats).add(clone);
    });
    return { assembled: [...assembledMats], parts: [...partMats] };
  }, [assembled, themed]);

  /* ── Cache registration, NOT teardown ────────────────────────────────
     The GLB's geometries, source materials and textures belong to the CACHE
     ENTRY (see src/three/glbRegistry.ts), so this mount disposes none of
     them and never calls useGLTF.clear. It registers the disposal handle and
     holds a reference while mounted; the warm/evict policy is the only thing
     that frees them, and it refuses to touch a path that is mounted,
     displayed or in the keep set.

     This effect used to end with a traverse-dispose plus useGLTF.clear, and
     because its deps include `scene`/`gltf.materials` it ran on every
     RELOAD too — clearing the entry the component was about to read again
     and re-arming a re-suspend loop on the detail runway.

     acquire/release are paired in ONE effect so React's development
     double-invoke (acquire -> release -> acquire) settles back to exactly
     one reference. */
  useEffect(() => {
    const url = cfg.url;
    registerGlb(url, id, gltf.scene, gltf.materials);
    acquireGlb(url);
    return () => {
      releaseGlb(url);
    };
  }, [gltf.scene, gltf.materials, cfg.url, id]);

  useFrame(timedFrame("frame:fmc", (state, dt) => {
    const t = state.clock.elapsedTime;
    const reduced = motionState.reduced;

    entrance.current = Math.min(1, entrance.current + dt * 0.55);
    const inE = 1 - Math.pow(1 - entrance.current, 3);

    // The one explode input. Controlled (showroom toggle): damp the prop
    // locally — reduced motion jumps instantly so the toggle still works.
    // Uncontrolled (detail runway): the scroll scrub, damped in its store;
    // reduced motion pins the device assembled there (no runway renders).
    let explode: number;
    if (explodeProp !== undefined) {
      if (reduced) expCurrent.current = explodeProp;
      else expCurrent.current += (explodeProp - expCurrent.current) * dampK(0.0008, dt);
      explode = expCurrent.current;
    } else if (externallyDamped) {
      // A coordinating parent (PairStage) damped the scrub once this frame
      // for every synced mount — damping again here would double-step it.
      explode = reduced ? 0 : productScroll.current;
    } else {
      explode = reduced ? 0 : dampProductScroll(dt);
    }

    // Chips are the DETAIL pages' part labels (the showroom renders its
    // own borderless system and always passes showChips=false).
    const live = showChips && !reduced && entrance.current >= 1 && explode > 0.5;
    if (live !== chipsLiveRef.current) {
      chipsLiveRef.current = live;
      setChipsLive(live);
    }

    // Parts: authored home + travel·phase — exact reassembly at 0 by
    // construction, whatever path the scroll took. Vector parts travel
    // their authored offsetVec; the rest spread along the config's axis.
    for (const p of parts) {
      const k = phase(explode, p.window[0], p.window[1]);
      p.node.position.copy(p.home);
      if (p.vec !== undefined) p.node.position.addScaledVector(p.vec, k);
      else p.node.position[axis] += p.offset * k;
    }

    // Dual-state cross-fade: the closed proxy dissolves as the teardown
    // opens, and returns on the way down. The visibility gates keep BOTH
    // resting states fully opaque — `transparent` is only on mid-blend,
    // so neither end state pays transparency sorting. Reduced motion
    // arrives here with a jumped `explode`, making this an instant swap.
    if (assembled !== null && fadeMats !== null) {
      const openK = phase(explode, 0.04, 0.3);
      assembled.visible = openK < 0.998;
      for (const p of parts) p.node.visible = openK > 0.002;
      // Opacity only — `transparent` is set once at clone time (above).
      for (const m of fadeMats.assembled) m.opacity = 1 - openK;
      for (const m of fadeMats.parts) m.opacity = openK;

      /* V2 step focus: the narrated part stays full, the rest ghost. Only
         focusable mounts have per-mesh clones, so this can never dim a
         material-sharing sibling; the ghost multiplies the dual-state
         opacity so closing the device still fades everything together. */
      /* Ghost only when THIS device owns the current narration step: §4
         walks fmc920's layers and then galileosky10's, and the device that
         is not being narrated must stand open rather than dim. */
      if (focusable && (pairShow.owner === null || pairShow.owner === id)) {
        const key = pairShow.focus;
        if (key !== null) {
          for (const p of parts) {
            const m = themed.get(p.node as THREE.Mesh);
            if (m === undefined) continue;
            if (partKey(p.node.name) !== key) m.opacity = openK * FOCUS_GHOST;
          }
        }
      }

      /* The device the current step does NOT narrate fades as a whole, so
         the eye goes to the narrated one (§4 desktop, where both stand
         side by side). Damped, so the hand-over from FMC920 to Galileosky
         10 is a cross-fade; opacity only — `transparent` is already set
         for life above, so no program is ever asked for. At the intro
         step (owner null) both stay full. */
      const wantGhost =
        focusable && pairShow.owner !== null && pairShow.owner !== id ? SCENE[mode].pairGhost : 1;
      if (reduced) ghostK.current = wantGhost;
      else ghostK.current += (wantGhost - ghostK.current) * dampK(0.004, dt);
      if (ghostK.current < 0.999) {
        for (const m of fadeMats.assembled) m.opacity *= ghostK.current;
        for (const m of fadeMats.parts) m.opacity *= ghostK.current;
      }

      /* Shadows ignore opacity: ghosted, the device would still throw its
         full key-light shadow onto the daylight catcher — a dark streak
         with almost nothing above it, the strongest mark the quiet device
         leaves. The shadow map is all-or-nothing per caster, so the ghost
         stops casting halfway through its fade: at the midpoint of the two
         ends, which the incoming device crosses on the SAME frame (both damp
         with the same law), so the shadow hands over with the narration.
         castShadow only decides who enters the shadow pass — the depth
         program the narrated device keeps using — so no program is asked
         for. Dark theme has no shadow pass; this is then a no-op. */
      if (focusable) {
        const cast = ghostK.current > (1 + SCENE[mode].pairGhost) / 2;
        if (cast !== casting.current) {
          casting.current = cast;
          scene.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh === true) obj.castShadow = cast;
          });
        }
      }
    }

    const g = group.current;
    if (g !== null) {
      // Presentation turn: assembled faces the viewer dead-on; as the
      // chassis opens, a three-quarter swing + slight pitch turns the
      // Z-spread across the screen so the separation reads as depth
      // instead of scale. Idle float keeps held frames alive.
      const open = phase(explode, 0.04, 0.78);
      // While the DETAIL runway scrub drives, the clock idles damp right
      // down (the scroll already supplies deliberate motion); untethered
      // they run at full amplitude. In the SHOWROOM the rig parent owns
      // yaw entirely (user drag + gated sway), so the scene contributes
      // no clock yaw of its own there — only the vertical float.
      const idle = productScroll.driven ? 0.35 : 1;
      const float = reduced ? 0 : Math.sin(t * 0.9) * 0.05 * idle;
      const sway =
        reduced || productScroll.driven || showroomState.active
          ? 0
          : Math.sin(t * 0.4) * 0.05 * (1 - open);
      g.scale.setScalar(
        Math.max(
          0.001,
          lerp(0.6, 1, inE) * lerp(1, cfg.explodedScale, phase(explode, 0.2, 0.9)),
        ),
      );
      g.position.set(0, 0.15 + 0.12 * open + float - (1 - inE) * 1.6, 0);
      // The camera rig mirrors its pose for LTR — mirror the opening turn
      // with it, so the Z-spread swings ACROSS the screen in both locales
      // instead of stacking into the view axis on one of them.
      const mx = getLocale() === "en" ? -1 : 1;
      g.rotation.y = (cfg.baseYaw ?? 0) + mx * (cfg.openYaw * open + (1 - inE) * 0.9) + sway;
      g.rotation.x = (reduced ? 0 : Math.sin(t * 0.5) * 0.03 * idle) + 0.15 * open;
    }

    // Chips fade in across the last stretch of the opening, one after
    // another, and back out in reverse on the way down.
    let chipIndex = 0;
    for (const p of parts) {
      if (p.chip === undefined) continue;
      const el = chipRefs.current[chipIndex];
      if (el !== null && el !== undefined) {
        const o = phase(explode, 0.74 + chipIndex * 0.05, 0.88 + chipIndex * 0.05);
        el.style.opacity = String(o);
        el.style.transform = `translateY(${String((1 - o) * 8)}px)`;
      }
      chipIndex += 1;
    }
  }));

  // Narrow frames pull the chip ring in — every chip must stay inside its
  // zone (phone stack / tablet half); mobile also renders compact.
  const squeeze = isMobile ? 0.72 : tier === "tablet" ? 0.86 : 1;
  let chipIndex = -1;

  return (
    <group ref={group}>
      {/* Normalization wrapper: uniform fit scale, then the pivot shift
          that parks the bbox center exactly on the group origin. */}
      <group scale={norm.scale}>
        <group position={norm.offset}>
          <primitive object={scene} />
        </group>
      </group>

      {chipsLive && !FLAGS.nohtml &&
        parts.map((p) => {
          if (p.chip === undefined) return null;
          chipIndex += 1;
          const refIndex = chipIndex;
          const { callout, at } = p.chip;
          return (
            <Html
              key={callout.id}
              center
              distanceFactor={isMobile ? 4.5 : 5.5}
              position={[at[0] * squeeze, at[1] * squeeze, at[2] * squeeze]}
              zIndexRange={[20, 11]}
            >
              <div
                className="callout"
                ref={(el) => {
                  chipRefs.current[refIndex] = el;
                }}
              >
                <span className="callout-en">{callout.tag}</span>
                <span className="callout-ar">{callout.desc[locale]}</span>
                <span className="callout-spec">{callout.spec}</span>
              </div>
            </Html>
          );
        })}
    </group>
  );
}
