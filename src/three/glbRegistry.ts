import { useGLTF } from "@react-three/drei";
import type * as THREE from "three";

import { getProduct } from "../productState";
import { bumpDiag, noteDiag, PERF } from "../perf/probe";
import { logEvent, logGlb } from "../perf/timeline";

/**
 * Ownership of the GLB loader cache, in one place.
 *
 * THE RULE: a loaded GLB's geometries, source materials and textures belong to
 * the CACHE ENTRY, not to whichever component happens to be mounting it. A
 * component disposes only what that mount created — its per-theme material
 * clones, its glow textures, its label sprites. Eviction is the only thing
 * that may dispose the shared resources, and only this module evicts.
 *
 * WHY: every device component used to end its teardown effect with
 * `useGLTF.clear(url)` plus a traverse-dispose of the shared geometries and
 * textures. That effect's deps are `[gltf.scene, gltf.materials, url]`, so it
 * ran on any DEP CHANGE, not only on unmount — and a reload changes `scene`
 * and `materials`. The result was a self-sustaining loop, measured on the
 * detail runway:
 *
 *   unmount-eviction empties the cache (showroom -> detail)
 *     -> the next re-render (the runway's scroll-driven chips toggle) finds no
 *        entry and RE-SUSPENDS; React hides the subtree (R3F's hideInstance
 *        sets object.visible = false, which is the "4 mounted, 0 visible"
 *        signature) for ~0.28s
 *     -> the reload produces a NEW scene/materials
 *     -> the teardown cleanup fires on the dep change and clears AGAIN
 *     -> re-armed for the next re-render.
 *
 * Confirmed by the ledger: `teardown:armed changed=[scene, materials]` with no
 * url change, and 29 clears landing on the model that was on screen.
 *
 * Note on disposal semantics, which is why the split matters: three's
 * `Material.dispose()`, `Texture.dispose()` and `BufferGeometry.dispose()` are
 * each a one-line `dispatchEvent({type:'dispose'})` — the renderer listens and
 * frees GPU state. A disposed geometry keeps its CPU-side attribute arrays and
 * a disposed texture keeps its `image`, so three silently RE-UPLOADS both on
 * the next render. Disposing a cached scene therefore does not break it; it
 * just makes every remount pay a full texture upload and shader recompile —
 * a silent hitch, and a use-after-dispose the moment two mounts overlap.
 */

interface Entry {
  /** Product id (or a pseudo-id like "logo") — compared against the
   *  displayed product to make an on-stage eviction impossible. */
  readonly id: string;
  /** The SHARED cache scene. Components mount a clone of it, never this.
   *  NULL for a path that has been PRELOADED but never mounted: the loader
   *  holds bytes for it, but no scene graph has been handed to a component
   *  yet, so there is nothing to dispose. Tracking those is what stops the
   *  warm policy re-fetching a neighbour it already warmed. */
  scene: THREE.Object3D | null;
  materials: Record<string, THREE.Material>;
  /** True between `notePreload` and the first `registerGlb`: the loader holds
   *  bytes no component has consumed yet. Recorded for the log only.
   *
   *  It deliberately does NOT block eviction. Refusing to evict an unconsumed
   *  preload sounded right and was worse: `pending` can only be cleared by a
   *  mount, so a neighbour that is warmed and then navigated past would stay
   *  un-evictable forever — measured, the warm set grew past the keep bound
   *  (5 entries) in one session. Losing an in-flight request costs one
   *  HTTP-cache hit; losing the memory bound costs the phone. */
  pending: boolean;
  /** How many mounts currently hold this path. */
  refs: number;
}

const registry = new Map<string, Entry>();

/** Record the disposal handle for a resolved GLB. Idempotent: a remount of an
 *  already-registered path keeps the existing refcount. */
export function registerGlb(
  path: string,
  id: string,
  scene: THREE.Object3D,
  materials: Record<string, THREE.Material>,
): void {
  const existing = registry.get(path);
  if (existing !== undefined && existing.scene === scene) return;
  if (existing !== undefined) {
    // Fills in a preload placeholder, or replaces the handle after an
    // evict + reload. Either way the refcount belongs to the live mounts.
    existing.scene = scene;
    existing.materials = materials;
    existing.pending = false;
    logEvent("glb", "register", `${path} id=${id} refs=${String(existing.refs)} (filled)`);
    return;
  }
  registry.set(path, { id, scene, materials, refs: 0, pending: false });
  logEvent("glb", "register", `${path} id=${id} refs=0`);
}

/** Record that a path has been PRELOADED. Without this the warm policy cannot
 *  tell "already warmed" from "never fetched" — a preloaded neighbour is not
 *  mounted, so it would otherwise be re-preloaded on every policy run, which
 *  is exactly the clear-then-preload churn this change set removes. */
export function notePreload(path: string, id: string): void {
  if (registry.has(path)) return;
  registry.set(path, { id, scene: null, materials: {}, refs: 0, pending: true });
  logEvent("glb", "warmed", `${path} id=${id} (preloaded, not mounted)`);
}

/** Mount acquired this path. Paired with `releaseGlb` in the SAME effect, so
 *  React's development double-invoke (acquire → release → acquire) settles
 *  back to exactly one. */
export function acquireGlb(path: string): void {
  const entry = registry.get(path);
  if (entry === undefined) return;
  entry.refs += 1;
  logEvent("glb", "acquire", `${path} refs=${String(entry.refs)}`);
}

export function releaseGlb(path: string): void {
  const entry = registry.get(path);
  if (entry === undefined) return;
  entry.refs = Math.max(0, entry.refs - 1);
  logEvent("glb", "release", `${path} refs=${String(entry.refs)}`);
}

/** True while any mount holds this path. */
export function isMounted(path: string): boolean {
  return (registry.get(path)?.refs ?? 0) > 0;
}

/** Paths currently holding a cache entry — the live "warm set". */
export function warmPaths(): readonly string[] {
  return [...registry.keys()];
}

/** Product ids (and pseudo-ids) currently holding a cache entry. The
 *  diff-based warm policy compares the keep set against this. */
export function warmIds(): readonly string[] {
  return [...registry.values()].map((e) => e.id);
}

export function registryStats(): {
  warm: number;
  paths: Record<string, number>;
} {
  const paths: Record<string, number> = {};
  for (const [path, entry] of registry) paths[path] = entry.refs;
  return { warm: registry.size, paths };
}

/** Free the GPU resources the cache entry owns. Called by `evictGlb` ONLY,
 *  and only after the refusal checks have passed. */
function disposeEntry(path: string, entry: Entry): void {
  let geometries = 0;
  let textures = 0;
  if (entry.scene === null) {
    // Preloaded but never mounted: the loader holds bytes, the GPU holds
    // nothing. There is no scene graph to walk.
    logEvent("glb", "dispose", `${path} id=${entry.id} refs=0 displayed=${getProduct()} (preload-only, no GPU resources)`);
    return;
  }
  entry.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh === true) {
      mesh.geometry.dispose();
      geometries += 1;
    }
  });
  for (const material of Object.values(entry.materials)) {
    const std = material as THREE.MeshStandardMaterial;
    for (const map of [std.map, std.normalMap, std.metalnessMap, std.roughnessMap, std.aoMap, std.emissiveMap]) {
      if (map !== null && map !== undefined) {
        map.dispose();
        textures += 1;
      }
    }
    material.dispose();
  }
  logEvent(
    "glb",
    "dispose",
    `${path} id=${entry.id} refs=${String(entry.refs)} displayed=${getProduct()} ` +
      `geometries=${String(geometries)} textures=${String(textures)}`,
  );
}

/**
 * Evict one path: dispose its GPU resources, drop the loader-cache entry, and
 * forget it. Refuses — loudly — if anything still needs it.
 *
 * Order is deliberate and fixed: refusal checks, then dispose, then
 * `useGLTF.clear`, then unregister. Clearing before disposing would lose the
 * handle; unregistering before clearing would lose the path.
 */
export function evictGlb(path: string, keep: ReadonlySet<string>, by: string): boolean {
  const entry = registry.get(path);
  if (entry === undefined) {
    logEvent("glb", "evict:skip", `${path} by=${by} reason=not-registered`);
    return false;
  }
  // ── Refusal checks, all three, before anything is touched ──────────────
  if (entry.refs > 0) {
    logEvent("glb", "evict:refused", `${path} by=${by} reason=mounted refs=${String(entry.refs)}`);
    return false;
  }
  if (entry.id === getProduct()) {
    logEvent("glb", "evict:refused", `${path} by=${by} reason=displayed id=${entry.id}`);
    return false;
  }
  if (keep.has(entry.id)) {
    logEvent("glb", "evict:refused", `${path} by=${by} reason=in-keep-set id=${entry.id}`);
    return false;
  }

  disposeEntry(path, entry);
  bumpDiag("glbClears");
  noteDiag("lastClear", entry.id);
  logGlb("clear", path, entry.id, `evict:${by}`);
  useGLTF.clear(path);
  registry.delete(path);
  return true;
}

/* ── Audit hook (?perf=1 only) ─────────────────────────────────────────────
   Read-only: the harness asserts the refcount invariants from this plus the
   acquire/release/dispose lines on the timeline. Deliberately exposes no
   mutator — a test must not be able to move the counts it is checking. */
if (PERF && typeof window !== "undefined") {
  (window as unknown as { __glb?: unknown }).__glb = {
    stats: registryStats,
    warm: warmPaths,
    ids: warmIds,
    mounted: isMounted,
  };
}
