import { useFrame } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type { JSX } from "react";
import * as THREE from "three";

import { getLocale } from "../locale";
import { PERF, timedFrame } from "../perf/probe";
import { dampProductScroll, pairLayout } from "../productScroll";
import { usePhoneLayout } from "../responsive";
import { FmcDevice } from "./FmcDevice";
import type { FmcId } from "./FmcDevice";
import { rigGroup } from "./ShowroomRig";

/**
 * The V2 paired-teardown stage — both explodable devices on one canvas,
 * opened by one scrub.
 *
 * On the long products page this is §4's whole stage: the section narrates
 * FMC920's three layers and then Galileosky 10's, and `pairShow.owner`
 * says which device the current step belongs to — that device stays full
 * (and ghosts its own un-narrated parts) while the other fades as a whole
 * (FmcDevice).
 *
 * DESKTOP COMPOSITION: the step card is a centered column, and each device
 * owns one of the free columns either side of it. The slots NEVER swap —
 * FMC920 always on the reading-START side (right in Arabic, left in
 * English), because it is narrated first; Galileosky 10 on the other.
 *
 * THE ONE MIRROR. The camera is centered for this section (Stage: x = 0,
 * no zoning truck), so the rig's LTR mirror (`pos.x × mx`) is a no-op here
 * and constant world offsets would land on the SAME screen side in both
 * locales. The columns are therefore fitted in SCREEN space from the
 * measured card/rail rects, and `startRight` below is the only locale
 * decision in the chain. (Gate 10's double-mirror trap came from adding a
 * locale sign ON TOP of an active camera mirror; there is none here.)
 *
 * FIT. Every frame each slot is placed where its column's centre meets the
 * z = 0 plane through the real camera, and scaled so the device's
 * WORST-CASE footprint across the whole teardown (FOOT, measured) fits the
 * column — so nothing collides at the peak of the explode, whatever the
 * viewport. The rig's drag rotation is counter-applied to the slot
 * positions, so a drag spins each device IN PLACE instead of orbiting both
 * into the card.
 *
 * On PHONES only ONE device mounts (the `own` prop); the DOM shows the
 * sibling as its baked poster. A phone never runs two exploded models.
 *
 * SYNC: `PairDriver` damps the runway scrub ONCE per frame (frame
 * callbacks run in mount order, so it lands before both children), and
 * both mounts read the already-damped value (`externallyDamped`).
 */

/** Who stands beside whom (the phone sibling note uses it). */
export const PAIR_SIBLING: Record<FmcId, FmcId> = {
  fmc920: "galileosky10",
  galileosky10: "fmc920",
};

/**
 * Each device's WORST-CASE world footprint per unit slot scale: the UNION
 * of its model box over the whole teardown (explode 0 → 1, sampled at
 * eight points, including the opening turn and the explodedScale), with
 * `cx`/`cy` that union's centre relative to the slot origin. The parts
 * rise as the device opens (box centre 0.14 → 0.81 on FMC920), so a single
 * sample would let the peak climb out of its column. x is made symmetric
 * because the opening turn mirrors in English.
 *
 * MEASURED 2026-12-04 with `__pair.boxes()` at 1366×768 (Arabic, dark):
 *   fmc920        x ±1.235  y −0.365 … 1.860
 *   galileosky10  x ±1.170  y −0.635 … 1.590
 * Re-measure if a model or its CONFIG changes.
 */
const FOOT: Record<FmcId, { w: number; h: number; cx: number; cy: number }> = {
  fmc920: { w: 2.47, h: 2.225, cx: 0, cy: 0.7475 },
  galileosky10: { w: 2.34, h: 2.225, cx: 0, cy: 0.4775 },
};

/** Never larger than today's "own" device (slot scale 1). */
const SCALE_MAX = 1;
/** Clear air between a device and the card / rail / viewport edge, px. */
const MARGIN_PX = 28;
/** Vertical band the devices fit into: below the nav pill, above the cue. */
const TOP_FR = 0.13;
const BOTTOM_FR = 0.12;
/** Assumed card width before the first measurement. */
const FALLBACK_CARD_PX = 440;

function PairDriver(): null {
  useFrame(
    timedFrame("frame:pair", (_, dt) => {
      dampProductScroll(dt);
    }),
  );
  return null;
}

const PLANE = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const RAY = new THREE.Raycaster();
const NDC = new THREE.Vector2();
const P0 = new THREE.Vector3();
const P1 = new THREE.Vector3();
const PC = new THREE.Vector3();
const INV = new THREE.Quaternion();

function toPlane(
  px: number,
  py: number,
  cam: THREE.Camera,
  w: number,
  h: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  NDC.set((px / w) * 2 - 1, -((py / h) * 2 - 1));
  RAY.setFromCamera(NDC, cam);
  if (RAY.ray.intersectPlane(PLANE, out) === null) out.set(0, 0, 0);
  return out;
}

/** The last fitted scale per device — read by the audit hook. */
const fitted: Record<FmcId, number> = { fmc920: 1, galileosky10: 1 };

function PairSlots(): JSX.Element {
  const slots = useRef<Record<FmcId, THREE.Group | null>>({ fmc920: null, galileosky10: null });

  useFrame(
    timedFrame("frame:pairfit", (state) => {
      const cam = state.camera;
      const w = state.size.width;
      const h = state.size.height;
      const L = pairLayout.ready
        ? pairLayout
        : {
            cardL: w / 2 - FALLBACK_CARD_PX / 2,
            cardR: w / 2 + FALLBACK_CARD_PX / 2,
            railL: 0,
            railR: 0,
          };
      const hasRail = L.railR > L.railL;
      const railLeft = hasRail && (L.railL + L.railR) / 2 < w / 2;
      const left: [number, number] = [(railLeft ? L.railR : 0) + MARGIN_PX, L.cardL - MARGIN_PX];
      const right: [number, number] = [
        L.cardR + MARGIN_PX,
        (hasRail && !railLeft ? L.railL : w) - MARGIN_PX,
      ];
      // THE one locale decision — see the header.
      const startRight = getLocale() === "ar";
      const top = h * TOP_FR;
      const bottom = h * (1 - BOTTOM_FR);
      const cy = (top + bottom) / 2;

      const g = rigGroup.current;
      if (g !== null) INV.copy(g.quaternion).invert();
      else INV.identity();

      for (const id of ["fmc920", "galileosky10"] as const) {
        const slot = slots.current[id];
        if (slot === null) continue;
        const col = (id === "fmc920") === startRight ? right : left;
        const cx = (col[0] + col[1]) / 2;
        const colW = toPlane(col[0], cy, cam, w, h, P0).distanceTo(toPlane(col[1], cy, cam, w, h, P1));
        const colH = toPlane(cx, top, cam, w, h, P0).distanceTo(toPlane(cx, bottom, cam, w, h, P1));
        const f = FOOT[id];
        const s = Math.max(0.05, Math.min(SCALE_MAX, colW / f.w, colH / f.h));
        fitted[id] = s;
        toPlane(cx, cy, cam, w, h, PC);
        PC.x -= s * f.cx;
        PC.y -= s * f.cy;
        // Counter the rig's drag rotation: the device spins in place.
        slot.position.copy(PC).applyQuaternion(INV);
        slot.scale.setScalar(s);
      }
    }),
  );

  /* Audit hook (?perf=1 only): each device's world AABB, its projection
     to viewport px, and the fitted scale. Read-only. */
  useEffect(() => {
    if (!PERF || typeof window === "undefined") return undefined;
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    const api = {
      boxes: (camera?: THREE.Camera) => {
        const out: Record<string, unknown> = {};
        for (const id of ["fmc920", "galileosky10"] as const) {
          const slot = slots.current[id];
          if (slot === null) continue;
          slot.updateWorldMatrix(true, true);
          /* The MODEL only: visible meshes with a lit material. The
             dark theme's stage glow (an unlit billboard plane) would
             otherwise dominate the box. Vertex-precise — audit-only cost. */
          box.makeEmpty();
          slot.traverseVisible((o) => {
            const mesh = o as THREE.Mesh;
            if (mesh.isMesh === true && !(mesh.material instanceof THREE.MeshBasicMaterial)) {
              box.expandByObject(mesh, true);
            }
          });
          const s = fitted[id];
          const origin = new THREE.Vector3().setFromMatrixPosition(slot.matrixWorld);
          const size = box.getSize(new THREE.Vector3());
          const centre = box.getCenter(new THREE.Vector3());
          let screen: { l: number; r: number; t: number; b: number } | null = null;
          const cam = camera ?? camRef.current;
          if (cam !== null && !box.isEmpty()) {
            const { width, height } = sizeRef.current;
            let l = Infinity;
            let r = -Infinity;
            let t = Infinity;
            let b = -Infinity;
            for (let i = 0; i < 8; i += 1) {
              v.set(
                i & 1 ? box.max.x : box.min.x,
                i & 2 ? box.max.y : box.min.y,
                i & 4 ? box.max.z : box.min.z,
              ).project(cam);
              const x = (v.x * 0.5 + 0.5) * width;
              const y = (-v.y * 0.5 + 0.5) * height;
              l = Math.min(l, x);
              r = Math.max(r, x);
              t = Math.min(t, y);
              b = Math.max(b, y);
            }
            screen = { l, r, t, b };
          }
          out[id] = {
            scale: s,
            screen,
            // Per unit slot scale — what FOOT holds.
            foot: {
              w: size.x / s,
              h: size.y / s,
              cx: (centre.x - origin.x) / s,
              cy: (centre.y - origin.y) / s,
            },
          };
        }
        return out;
      },
    };
    (window as unknown as { __pair?: unknown }).__pair = api;
    return () => {
      delete (window as unknown as { __pair?: unknown }).__pair;
    };
  }, []);

  const camRef = useRef<THREE.Camera | null>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  useFrame((state) => {
    if (!PERF) return;
    camRef.current = state.camera;
    sizeRef.current = state.size;
  });

  return (
    <>
      <group
        ref={(el) => {
          slots.current.fmc920 = el;
        }}
      >
        <FmcDevice id="fmc920" showChips={false} externallyDamped focusable />
      </group>
      <group
        ref={(el) => {
          slots.current.galileosky10 = el;
        }}
      >
        <FmcDevice id="galileosky10" showChips={false} externallyDamped focusable />
      </group>
    </>
  );
}

export function PairStage({ own }: { own: FmcId }): JSX.Element {
  const phone = usePhoneLayout();
  return (
    <>
      <PairDriver />
      {phone ? (
        // Phones: unchanged — one live device, centered; the DOM shows the
        // sibling as its poster.
        <group position={[0, 0, 0]}>
          <FmcDevice id={own} showChips={false} externallyDamped focusable />
        </group>
      ) : (
        <PairSlots />
      )}
    </>
  );
}
