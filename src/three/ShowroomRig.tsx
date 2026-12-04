import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type { JSX, ReactNode } from "react";
import * as THREE from "three";

import { dampK, motionState } from "../motion";
import { timedFrame } from "../perf/probe";
import { sectionShow } from "../productSections";
import { viewport } from "../responsive";
import {
  IDLE_RETURN_AFTER_S,
  PITCH_MAX,
  PITCH_MIN,
  showroomState,
  ZOOM_MAX,
  ZOOM_MIN,
} from "../showroom";
import { SCENE, useTheme } from "../theme";
import { StageGlow } from "./FmcDevice";

/**
 * The showroom's interaction rig — a PARENT group over the active product
 * scene, so the user's rotation composes with whatever the scene does to
 * its own transforms and nothing fights over rotation.y.
 *
 * Per frame it:
 *  · integrates release inertia (yawV/pitchV decay exponentially),
 *  · clamps pitch (and yaw, for products with a declared maxYaw),
 *  · after IDLE_RETURN_AFTER_S of stillness eases the view back to the
 *    default pose (yaw/pitch → 0 the SHORT way around, zoom → 1),
 *  · adds the gentle idle sway — gated OFF while dragging, within the
 *    idle-return delay, under prefers-reduced-motion, while the tab is
 *    hidden, and on devices that cannot hold ~45fps (rolling sample;
 *    sticky for the session once tripped — weak GPUs don't flap),
 *  · damps the zoom factor the DOM wheel/pinch handlers target
 *    (CameraRig divides its pose distance by the damped value),
 *  · billboards the stage halo and positions the exploded-part labels
 *    (the exploded-part label projector that used to live here went with
 *    the showroom in Gate 11 — the V2 step card narrates instead).
 *
 * The faint floor ring and the halo sit OUTSIDE the rotating group: the
 * stage doesn't tip or swing when the model does. (The old in-scene glow
 * disc DID ride the rig and faced +Z — from the trucked camera it
 * projected as a hard diagonal beam; billboarding is the fix.)
 *
 * Phase B (hotspots) hook: `rigGroup` is the world transform any
 * screen-space projection must compose with.
 */

/** The rig's group — exposed for Phase B's hotspot projection. */
export const rigGroup: { current: THREE.Group | null } = { current: null };

/** Rolling frame-time window for the sway's FPS gate. */
const FPS_WINDOW = 90;
const FPS_TRIP_MS = 22; // sustained mean above this (~<45fps) trips the gate

const frameTimes: number[] = [];
let frameSum = 0;

function FloorRing(): JSX.Element {
  const mode = useTheme();
  const P = SCENE[mode];
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: P.edge,
        transparent: true,
        opacity: mode === "dark" ? 0.22 : 0.3,
        depthWrite: false,
      }),
    [P.edge, mode],
  );
  useEffect(() => {
    return () => {
      material.dispose();
    };
  }, [material]);
  /* §4 on desktop is a CENTERED composition (card in the middle, one
     device either side): a single ring at the origin would sit alone
     under the card, so it hides there. Visibility only — no new object,
     no new program; phones (one centered device) keep it. */
  const ring = useRef<THREE.Mesh | null>(null);
  useFrame(() => {
    const m = ring.current;
    if (m !== null) m.visible = !(sectionShow.mode === "pair" && !viewport.isMobile);
  });
  return (
    <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.45, 0]} material={material}>
      <ringGeometry args={[1.56, 1.6, 72]} />
    </mesh>
  );
}

/** Wrap an angle into (-π, π] so the idle return unwinds the short way. */
function shortestWrap(angle: number): number {
  const tau = Math.PI * 2;
  let a = angle % tau;
  if (a > Math.PI) a -= tau;
  if (a < -Math.PI) a += tau;
  return a;
}

/** Camera-facing halo (dark theme): replaces the scenes' in-scene glow
 *  disc on this route. Billboarded every frame and parked OUTSIDE the
 *  rotating group, so it can never smear into a beam or ride a drag. */
function Halo(): JSX.Element | null {
  const mode = useTheme();
  const glow = SCENE[mode].stageGlow;
  const mesh = useRef<THREE.Mesh | null>(null);
  useFrame((state) => {
    mesh.current?.quaternion.copy(state.camera.quaternion);
  });
  if (glow === null) return null;
  return (
    <StageGlow
      color={glow}
      position={[0, 0.2, -2.4]}
      scale={3.1}
      opacity={0.62}
      meshRef={(el) => {
        mesh.current = el;
      }}
    />
  );
}

export function ShowroomRig({ children }: { children: ReactNode }): JSX.Element {
  useFrame(
    timedFrame("frame:rig", (state, dt) => {
      const s = showroomState;
      const g = rigGroup.current;
      if (g === null) return;
      const t = state.clock.elapsedTime;

      // FPS gate: a rolling mean over the last FPS_WINDOW frames; trips
      // once and stays off for the session.
      if (s.fpsOk && dt > 0 && dt < 0.5) {
        const ms = dt * 1000;
        frameTimes.push(ms);
        frameSum += ms;
        if (frameTimes.length > FPS_WINDOW) frameSum -= frameTimes.shift() ?? 0;
        if (frameTimes.length === FPS_WINDOW && frameSum / FPS_WINDOW > FPS_TRIP_MS) {
          s.fpsOk = false;
        }
      }

      // Release inertia — the gesture layer writes positions directly
      // while dragging, so integration only runs after release.
      if (!s.dragging) {
        s.yaw += s.yawV * dt;
        s.pitch += s.pitchV * dt;
        const decay = Math.exp(-3.2 * dt);
        s.yawV *= decay;
        s.pitchV *= decay;
      }
      s.pitch = THREE.MathUtils.clamp(s.pitch, PITCH_MIN, PITCH_MAX);
      if (s.maxYaw !== null) s.yaw = THREE.MathUtils.clamp(s.yaw, -s.maxYaw, s.maxYaw);

      const idleFor = (performance.now() - s.lastInteract) / 1000;
      const resting = !s.dragging && idleFor > IDLE_RETURN_AFTER_S;

      // Idle return: ease home the short way around, and bring the zoom
      // back with it. Under reduced motion the return is immediate.
      if (resting) {
        if (motionState.reduced) {
          s.yaw = 0;
          s.pitch = 0;
          s.zoomTarget = 1;
          s.yawV = 0;
          s.pitchV = 0;
        } else {
          const k = dampK(0.02, dt);
          s.yaw = shortestWrap(s.yaw) * (1 - k);
          s.pitch *= 1 - k;
          s.zoomTarget += (1 - s.zoomTarget) * k;
        }
      }

      // Gentle sway — only while resting, and only when every gate allows.
      const sway =
        resting && !motionState.reduced && !document.hidden && s.fpsOk
          ? Math.sin(t * 0.3) * 0.045
          : 0;

      g.rotation.y = s.yaw + sway;
      g.rotation.x = s.pitch;

      // Damped zoom for CameraRig (which divides pose distance by it).
      s.zoomTarget = THREE.MathUtils.clamp(s.zoomTarget, ZOOM_MIN, ZOOM_MAX);
      if (motionState.reduced) s.zoom = s.zoomTarget;
      else s.zoom += (s.zoomTarget - s.zoom) * dampK(0.002, dt);
    }),
  );

  return (
    <>
      <Halo />
      <FloorRing />
      <group
        ref={(el) => {
          rigGroup.current = el;
        }}
      >
        {children}
      </group>
    </>
  );
}
