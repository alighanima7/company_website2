import { Html, useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import * as THREE from "three";

import { FMC130_CALLOUTS, FMC920_CALLOUTS, FMC920NEW_CALLOUTS, GALILEOSKY_CALLOUTS } from "../content";
import type { PartCallout } from "../content";
import { getLocale, useLocale } from "../locale";
import { dampK, lerp, motionState, phase } from "../motion";
import { bumpDiag, FLAGS, PERF, timedFrame } from "../perf/probe";
import { dampProductScroll, productScroll } from "../productScroll";
import {
  clearShowroomLabels,
  markStageLoading,
  markStageReady,
  registerShowroomLabels,
  showroomState,
} from "../showroom";
import type { ShowroomLabel } from "../showroom";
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
 * The FMC teardown pair: Teltonika-style vehicle units whose GLBs ship
 * four REAL part nodes each (3d_model/FMC{130,920} → public/models via
 * scripts/optimize-models.mjs), so this showcase runs a true scroll-driven
 * exploded view — no faked slicing:
 *
 *  · FMC130 — front housing (label plate), sealed back housing, side
 *    connector port, bottom mounting rail. The housings part along the
 *    device's thickness like an opened chassis.
 *  · FMC920 — the sealed unit, its vehicle power harness (the coiled
 *    wiring loop behind it) and the quick-release connector pieces: the
 *    explosion reads as the unit unplugging from its install harness.
 *
 * One input drives everything: the explode value, 0 assembled → 1 fully
 * exploded. In DETAIL views it is productScroll (the runway scrub),
 * damped here once per frame. In the SHOWROOM it is the controlled
 * `explode` prop (the text toggle), damped locally to the same feel.
 * Part positions are authored-home + offset·phase(t), so returning to 0
 * restores the EXACT original assembly. Reduced motion pins the pose
 * assembled in detail and jumps instantly in the showroom.
 *
 * Axis note: both GLBs are authored label-face toward +Z (verified by
 * test renders) — the devices' front/back axis ("Y" in the Blender-style
 * source convention) lands on engine Z after the exporter's Y-up
 * conversion, so the parts separate along Z and a presentation turn
 * swings the spread across the screen as it opens.
 */

/** Every device driven by this viewer. The name is historical — it now
 *  carries any product whose GLB ships a real part split, not just the
 *  FMC pair. Products with a single merged mesh use SimpleDevice instead;
 *  this component never fakes a teardown. */
export type FmcId = "fmc130" | "fmc920" | "fmc920-new" | "galileosky";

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
   *  authored teardown arrangement (fmc920-new's vectors are the exact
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
   *  fmc920-new's teardown is authored as a vertical stack — "y". */
  readonly explodeAxis?: "x" | "y" | "z";
  readonly callouts: readonly PartCallout[];
  /** Node name (sanitized: lowercase alphanumerics — three.js strips the
   *  dots from "root.0.refined") → part behavior. */
  readonly parts: Readonly<Record<string, FmcPartSpec>>;
}

const CONFIGS: Record<FmcId, FmcConfig> = {
  fmc130: {
    // fmc130-lite.glb (512px textures) exists as the aggressive option,
    // but its label face visibly degrades for only ~12% size — the mesh
    // itself is simplification-locked (AI seam topology), so textures are
    // the whole saving. Standard stays live; swap the URL to trade.
    url: "/models/fmc130.glb",
    span: 2.55,
    explodeScale: 1,
    explodedScale: 0.88,
    openYaw: -0.6,
    callouts: FMC130_CALLOUTS,
    parts: {
      root1: { callout: "f130-front", labelAt: [-0.8, 1.3, 0.45] },
      root0refined: { callout: "f130-back", labelAt: [1.5, -1.2, -0.4] },
      root2: { callout: "f130-port", labelAt: [-1.25, -0.4, 0], travel: 1.6 },
      root3: { callout: "f130-rail", labelAt: [1.5, -0.6, 0.2], travel: 1.4 },
    },
  },
  // Galileosky: a chunky box (1.58 long × 1.20 tall × 0.68 deep in source
  // units) whose six nodes are three real things — the housing (root.0,
  // 72% of the verts), four identical fittings at the corners of the -Z
  // end face, and one fitting on the +Z end. All six separate; only the
  // three TYPES carry a chip, so the view never claims four different
  // parts where there is one part repeated. Parts already lie along Z, so
  // EXPLODE_AXIS needs no change — only baseYaw, because this export is
  // thin along X where the FMC pair is thin along Z.
  galileosky: {
    url: "/models/galileosky.glb",
    span: 2.4,
    // The source depth along Z IS its longest axis here (unlike the FMCs,
    // where Z is the thin one), so the shared travel formula overshoots
    // badly without this trim.
    explodeScale: 0.55,
    explodedScale: 0.84,
    openYaw: -0.5,
    // -90°, chosen by A/B render: it fronts the connector end panel (four
    // corner fittings + terminal strip). +90° shows the opposite, plain
    // slab face and reads as a featureless block.
    baseYaw: -Math.PI / 2,
    callouts: GALILEOSKY_CALLOUTS,
    // labelAt is a LOCAL-space offset applied before the group's baseYaw,
    // so local -Z lands on screen-right and +Z on screen-left. Values are
    // tuned by render (as the FMC pairs' are) rather than derived — the
    // chip anchor and the part's drawn position do not share a frame.
    parts: {
      root0: { callout: "gsky-housing", labelAt: [0, 1.7, 0] },
      // One chip for the four — the other three travel unnarrated.
      root1: { callout: "gsky-fitting", labelAt: [0, 0.9, -4.0], travel: 1.25 },
      root2: { travel: 1.25 },
      root3: { travel: 1.25 },
      root4: { travel: 1.25 },
      root5: { callout: "gsky-connector", labelAt: [0, -1.1, 1.6], travel: 1.4 },
    },
  },
  fmc920: {
    url: "/models/fmc920.glb",
    span: 2.2,
    explodeScale: 0.33,
    explodedScale: 0.86,
    openYaw: -0.48,
    callouts: FMC920_CALLOUTS,
    parts: {
      root0: { callout: "f920-unit", labelAt: [-0.3, 1.05, 0.35], travel: 0.8 },
      root1: { callout: "f920-harness", labelAt: [1.35, -0.85, -0.4], travel: 1.7 },
      root2: { callout: "f920-plug", labelAt: [-1.6, 0.05, 0.1], travel: 0.45 },
      root3: { travel: 0.45 },
    },
  },
  // FMC920 (redesigned) — the first DUAL-STATE model: `assembled` is the
  // closed unit the resting view shows; root0/1/2 are the real teardown
  // layers (front housing / circuit board / back tray + harness), parked by
  // the pipeline at their registered positions INSIDE the unit. Each
  // offsetVec is the exact negation of that collapse offset, so full
  // explode reproduces the artist's authored stack byte-for-byte (verified
  // by render). Values below marked [tune] carry step-3 starting guesses.
  "fmc920-new": {
    url: "/models/fmc920-new.glb",
    span: 2.2, // [tune] framed on the assembled proxy; matches fmc920's footprint
    explodeScale: 1, // unused: every part carries an explicit offsetVec
    explodedScale: 0.9, // [tune] the vertical stack reads small at 0.8
    openYaw: -0.5, // [tune]
    assembledKey: "assembled",
    explodeAxis: "y",
    callouts: FMC920NEW_CALLOUTS,
    parts: {
      root0: { callout: "f920n-board", labelAt: [1.4, 0, 0.2], offsetVec: [-0.513, 0.583, 0.103] },
      root1: { callout: "f920n-front", labelAt: [-0.3, 1.1, 0.3], offsetVec: [-0.32, 0.998, -0.064] },
      root2: { callout: "f920n-back", labelAt: [-1.3, -0.9, 0.1], offsetVec: [-0.013, 0.02, 0.03] },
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
}

/** Suspense shell: the GLB decodes off the critical path — the stage's
 *  lights and the page DOM never wait on it. */
export function FmcDevice({
  id,
  showChips = true,
  explode,
  stageGlow = true,
}: FmcDeviceProps): JSX.Element {
  const mode = useTheme();
  const glow = SCENE[mode].stageGlow;
  return (
    <Suspense fallback={suspenseFallback(`fmc:${id}`)}>
      {stageGlow && glow !== null && <StageGlow color={glow} />}
      <FmcModel id={id} showChips={showChips} {...(explode !== undefined ? { explode } : {})} />
    </Suspense>
  );
}

function FmcModel({
  id,
  showChips,
  explode: explodeProp,
}: {
  id: FmcId;
  showChips: boolean;
  explode?: number;
}): JSX.Element {
  const cfg = CONFIGS[id];
  const group = useRef<THREE.Group>(null);
  const chipRefs = useRef<Array<HTMLDivElement | null>>([]);
  const entrance = useRef(motionState.reduced ? 1 : 0);
  /** Damped copy of the controlled explode prop (showroom toggle). */
  const expCurrent = useRef(0);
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

  // Showroom label registry (controlled mode only): DATA-DRIVEN anchors —
  // each narrated part's own geometry bbox center in PART-LOCAL space, so
  // the rig's projector can track the explode offset and the user's
  // rotation every frame via localToWorld. No hand-tuned coordinates:
  // replacing a GLB re-derives everything from the new meshes.
  useEffect(() => {
    if (explodeProp === undefined) return undefined;
    const regs: ShowroomLabel[] = [];
    for (const part of parts) {
      if (part.chip === undefined) continue; // only narrated parts
      const mesh = part.node as THREE.Mesh;
      if (mesh.geometry.boundingBox === null) mesh.geometry.computeBoundingBox();
      const bb = mesh.geometry.boundingBox;
      if (bb === null) continue;
      regs.push({
        id: part.chip.callout.id,
        tag: part.chip.callout.tag,
        desc: part.chip.callout.desc,
        node: part.node,
        center: bb.getCenter(new THREE.Vector3()),
        halfExtents: bb.getSize(new THREE.Vector3()).multiplyScalar(0.5),
        sign: part.offset >= 0 ? 1 : -1,
        els: { root: null, line: null, text: null },
        fade: 0,
      });
    }
    registerShowroomLabels(regs);
    return () => {
      clearShowroomLabels();
    };
  }, [parts, explodeProp !== undefined]);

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
    originals.forEach((source, mesh) => {
      const clone = themed.get(source);
      if (clone === undefined) return;
      (under.has(mesh) ? assembledMats : partMats).add(clone);
    });
    return { assembled: [...assembledMats], parts: [...partMats] };
  }, [assembled, originals, themed]);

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
      // The rig's label projector gates its fades on the value the parts
      // ACTUALLY moved by this frame.
      showroomState.explodeCurrent = explode;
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
      const blending = openK > 0.002 && openK < 0.998;
      assembled.visible = openK < 0.998;
      for (const p of parts) p.node.visible = openK > 0.002;
      for (const m of fadeMats.assembled) {
        m.opacity = 1 - openK;
        m.transparent = blending;
      }
      for (const m of fadeMats.parts) {
        m.opacity = openK;
        m.transparent = blending;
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
