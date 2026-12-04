import { useSyncExternalStore } from "react";

import type { ProductId } from "./productState";

/**
 * Stage interaction state — the bridge between the page's drag surface and
 * the canvas (ShowroomRig, CameraRig, the scenes' idle gates).
 *
 * The name is historical: the non-scrolling showroom it was written for is
 * gone (Gate 11), but the long products page keeps exactly the same
 * contract on its pinned stage bands — a drag surface writes here, the rig
 * damps, clamps and eases home, and the scenes hand over their clock yaw
 * while `active` is true.
 *
 * Two tiers, same pattern as the scroll stores:
 *  · Plain mutable fields for PER-FRAME readers (yaw/pitch/zoom targets,
 *    velocities, interaction timestamps). No React in the hot path.
 *  · A tiny subscribe/notify store for the one REACT consumer left: model
 *    readiness, which drives the poster crossfade.
 */

export interface ShowroomState {
  /** True while a stage band is pinned and its drag surface is live —
   *  scenes hand their clock yaw to the rig then (nothing spins under the
   *  user's finger). */
  active: boolean;
  /** User rotation, radians. Written by the gesture layer, damped+applied
   *  by the rig. */
  yaw: number;
  pitch: number;
  /** Release velocities (rad/s) — the rig integrates them as inertia. */
  yawV: number;
  pitchV: number;
  /** True only while a pointer is actually down on the stage. */
  dragging: boolean;
  /** performance.now() of the last pointer/wheel activity — idle sway and
   *  the return-to-default wait on this. */
  lastInteract: number;
  /** Dolly factor target, clamped [ZOOM_MIN, ZOOM_MAX]; rig damps `zoom`
   *  toward it and CameraRig divides the pose distance by `zoom`. */
  zoom: number;
  zoomTarget: number;
  /** Rolling-FPS gate maintained by the rig: false under sustained low
   *  frame rate — idle sway stops costing frames the device doesn't have. */
  fpsOk: boolean;
  /** Active product's yaw limit (radians, ± symmetric); null = free 360°. */
  maxYaw: number | null;
  /** Safe-area rects the label projector must keep clear of, published by
   *  ShowroomPage outside the frame loop (mount, selection, resize) so
   *  the per-frame code never reads DOM layout. */
  safe: {
    text: { x: number; y: number; w: number; h: number } | null;
    stripTop: number;
    topInset: number;
  } | null;
}

export const showroomState: ShowroomState = {
  active: false,
  yaw: 0,
  pitch: 0,
  yawV: 0,
  pitchV: 0,
  dragging: false,
  lastInteract: 0,
  zoom: 1,
  zoomTarget: 1,
  fpsOk: true,
  maxYaw: null,
  safe: null,
};

export const ZOOM_MIN = 0.75;
export const ZOOM_MAX = 1.6;
/** Pitch clamp, radians (≈ −10°…+60° — under the model a little, over it a lot). */
export const PITCH_MIN = -0.1745;
export const PITCH_MAX = 1.0472;
/** Seconds of stillness before the view eases home and the sway resumes. */
export const IDLE_RETURN_AFTER_S = 4;

/** Per-product yaw limit (radians, symmetric ±). Absent = free 360°.
 *  Kept for models whose replacement assets are pending clean backs. */
export const MAX_YAW: Partial<Record<ProductId, number>> = {};

/** Reset every gesture value — product switches and unmount both land
 *  here so no rotation/zoom/explode leaks across products or routes. */
export function resetShowroomView(): void {
  showroomState.yaw = 0;
  showroomState.pitch = 0;
  showroomState.yawV = 0;
  showroomState.pitchV = 0;
  showroomState.dragging = false;
  showroomState.zoom = 1;
  showroomState.zoomTarget = 1;
}

/** One-finger rotate for a stage surface — the products page's pinned
 *  stage bands. Writes straight into showroomState; ShowroomRig damps,
 *  clamps and eases it home. */
export function dragRotate(dx: number, dy: number): void {
  showroomState.yaw += dx * 0.0075;
  showroomState.pitch += dy * 0.006;
  showroomState.lastInteract = performance.now();
}

export function beginDrag(): void {
  showroomState.dragging = true;
  showroomState.yawV = 0;
  showroomState.pitchV = 0;
  showroomState.lastInteract = performance.now();
}

export function endDrag(yawVelocity: number): void {
  showroomState.dragging = false;
  showroomState.yawV = yawVelocity;
  showroomState.lastInteract = performance.now();
}

/* ── React-visible slice: model readiness ─────────────────────────────────
   Gate 11 removed the other two consumers of this store. The explode
   TOGGLE went with the showroom (the long page's §4 explodes by scroll),
   and the 3D part-label registry went with it (the V2 step card narrates
   instead — see the Gate 11 plan). What is left is the poster channel:
   one boolean saying whether the staged model is actually on screen yet,
   which both the poster <img> and the pre-React poster boot subscribe
   to. */

const listeners = new Set<() => void>();
let modelReady = false;

function notify(): void {
  listeners.forEach((listener) => {
    listener();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function markStageReady(): void {
  if (!showroomState.active || modelReady) return;
  modelReady = true;
  notify();
}

/** Scene unmount / product switch: the poster must cover again. */
export function markStageLoading(): void {
  if (!modelReady) return;
  modelReady = false;
  notify();
}

export function getModelReady(): boolean {
  return modelReady;
}

/** Hookless subscription — the poster boot (no React of its own) listens
 *  for scene readiness through the same store the poster <img> uses. */
export function subscribeModelReady(listener: () => void): () => void {
  return subscribe(listener);
}

export function useModelReady(): boolean {
  return useSyncExternalStore(subscribe, getModelReady);
}
