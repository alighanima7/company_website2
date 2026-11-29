import type { ProductId } from "../productState";
import { clearFmc, preloadFmc } from "./FmcDevice";
import { clearSimple, preloadSimple } from "./SimpleDevice";
import { clearTracker, preloadTracker } from "./Tracker";

/**
 * Per-product GLB warm/evict dispatch, on the 3D side of the boundary.
 *
 * The showroom decides the POLICY (keep the selection and both of its
 * neighbours, evict the rest — see ShowroomPage); this module is only the
 * table that turns a product id into the right loader call. It lives here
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

const CLEAR: Partial<Record<ProductId, () => void>> = {
  tracker: clearTracker,
  fmc130: () => {
    clearFmc("fmc130");
  },
  fmc920: () => {
    clearFmc("fmc920");
  },
  "fmc920-new": () => {
    clearFmc("fmc920-new");
  },
  galileosky: () => {
    clearFmc("galileosky");
  },
  galileosky10: () => {
    clearSimple("galileosky10");
  },
};

export function preloadProduct(id: ProductId): void {
  PRELOAD[id]?.();
}

export function clearProduct(id: ProductId): void {
  CLEAR[id]?.();
}
