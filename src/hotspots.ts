import type { Bi } from "./locale";
import type { ProductId } from "./productState";

/**
 * PHASE B DATA MODEL — borderless hotspots (NOT implemented in Phase A).
 *
 * Small dots anchored to 3D points on the model, projected to screen each
 * frame; selecting one shows a single plain-text line with a thin leader —
 * no box. This file fixes the data contract now so Phase A's architecture
 * (ShowroomRig exposes `rigGroup`, the world transform projections must
 * compose with; perf/measure.ts already proves the Vector3.project math)
 * cannot block it.
 *
 * Authoring space: the scene's NORMALIZED space — after the Box3 re-pivot
 * and span scale every viewer applies — i.e. exactly the space the chips'
 * `labelAt` anchors already use, so existing tuning workflows carry over.
 *
 * Runtime rules (Phase B):
 *  · hidden while `backface`: dot(world-space `normal`, toCamera) < 0.15,
 *    fading in/out smoothly rather than popping;
 *  · hidden while the explode animation is in motion (damped value not at
 *    rest) so leaders never swim;
 *  · with `partKey` set, the anchor rides that part's explode offset —
 *    home + offset·k along the explode axis, as the chips do today;
 *  · selecting a dot gently nudges the camera toward that part.
 */

export interface Hotspot {
  readonly id: string;
  /** Anchor in the scene's normalized space. */
  readonly anchor: readonly [number, number, number];
  /** Outward facing direction (normalized space). Omitted = always faces. */
  readonly normal?: readonly [number, number, number];
  /** Sanitized node name (FmcDevice's partKey convention) — the anchor
   *  follows that part when exploded. */
  readonly partKey?: string;
  /** When the hotspot is offered. Default: "always". */
  readonly show?: "assembled" | "exploded" | "always";
  readonly text: Bi;
}

/** Per-product hotspot sets. All text is [TODO] until real copy lands —
 *  never invent specs or claims. Anchors are placeholders to be tuned
 *  against renders in Phase B.
 *
 *  Emptied in Gate 10: the placeholder entries belonged to the deleted
 *  original FMC920 and to FMC130's retired exploded view. When Phase B
 *  lands, author fresh sets against the CURRENT models. */
export const HOTSPOTS: Partial<Record<ProductId, readonly Hotspot[]>> = {};
