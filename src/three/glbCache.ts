import type { ProductId } from "../productState";
import { evictFmc, preloadFmc } from "./FmcDevice";
import { evictSimple, preloadSimple } from "./SimpleDevice";
import { evictTracker, preloadTracker } from "./Tracker";
import { registryStats, warmIds } from "./glbRegistry";
import { logEvent } from "../perf/timeline";

/**
 * Per-product GLB warm/evict dispatch, on the 3D side of the boundary.
 *
 * The showroom decides the POLICY (keep the selection and both of its
 * neighbours, evict the rest — see ShowroomPage); this module is only the
 * table that turns a product id into the right loader call, and
 * src/three/glbRegistry.ts owns the resources themselves. It lives here
 * because importing the device components directly from the showroom DOM
 * dragged three + drei into the main bundle, so Support and Requests
 * downloaded the whole 3D graph for nothing. ShowroomPage reaches it
 * through a dynamic import, which resolves from memory: the only caller
 * runs after the active scene has reported ready, i.e. once the 3D chunk
 * is already loaded.
 *
 * city / collar are procedural — they have no GLB to warm or evict.
 */

const PRELOAD: Partial<Record<ProductId, () => void>> = {
  tracker: preloadTracker,
  fmc130: () => {
    preloadFmc("fmc130");
  },
  fmc920: () => {
    preloadFmc("fmc920");
  },
  "fmc920-new": () => {
    preloadFmc("fmc920-new");
  },
  galileosky: () => {
    preloadFmc("galileosky");
  },
  galileosky10: () => {
    preloadSimple("galileosky10");
  },
};

/** Each entry returns whether the eviction actually happened — the registry
 *  refuses a path that is mounted, displayed or in the keep set. */
const EVICT: Partial<Record<ProductId, (keep: ReadonlySet<string>) => boolean>> = {
  tracker: evictTracker,
  fmc130: (keep) => evictFmc("fmc130", keep),
  fmc920: (keep) => evictFmc("fmc920", keep),
  "fmc920-new": (keep) => evictFmc("fmc920-new", keep),
  galileosky: (keep) => evictFmc("galileosky", keep),
  galileosky10: (keep) => evictSimple("galileosky10", keep),
};

export function preloadProduct(id: ProductId): void {
  PRELOAD[id]?.();
}

export function evictProduct(id: ProductId, keep: ReadonlySet<string>): boolean {
  return EVICT[id]?.(keep) ?? false;
}

/** Products that currently hold a cache entry — the live warm set the
 *  showroom diffs its keep set against, so nothing already warm is
 *  re-preloaded and nothing kept is evicted. */
export function warmProducts(): readonly string[] {
  return warmIds();
}

/**
 * Apply one warm/evict decision.
 *
 * ShowroomPage decides WHAT to keep (the selection and its two neighbours);
 * this executes it, and does the DIFF so nothing already warm is re-preloaded
 * and nothing kept is evicted. The old policy cleared everything outside the
 * keep set and then preloaded the neighbours, so a product could be evicted
 * and re-fetched milliseconds later.
 *
 * The diff and its logging live HERE rather than in the page because
 * ShowroomPage is in the main bundle: Support and Requests would otherwise
 * carry these strings for a policy they never run.
 */
export function applyWarmPolicy(
  run: number,
  index: number,
  selected: ProductId,
  keepList: readonly ProductId[],
  lineup: readonly ProductId[],
): void {
  const keep = new Set<string>(keepList);
  const warm = warmIds();
  const inLineup = new Set<string>(lineup);
  const toWarm = keepList.filter((id) => id !== selected && !warm.includes(id));
  // The logo's pseudo-id can also be warm; the product policy must not touch
  // it (Stage evicts it at route level), hence the lineup filter.
  const toEvict = warm.filter((id) => !keep.has(id) && inLineup.has(id));

  logEvent(
    "warm",
    "decide",
    `run=${String(run)} index=${String(index)} selected=${selected} ` +
      `keep=[${keepList.join(",")}] warm=[${warm.join(",")}] ` +
      `+[${toWarm.join(",")}] -[${toEvict.join(",")}]`,
  );

  for (const id of toWarm) preloadProduct(id);
  for (const id of toEvict) evictProduct(id as ProductId, keep);
}

export { registryStats };
