import { useSyncExternalStore } from "react";

import { resolveProductId } from "./content";
import type { ProductId } from "./productState";

/**
 * Hash router — the same contract as the theme and locale stores: a tiny
 * module-level singleton with useSyncExternalStore. It depends on content
 * for the set of VISIBLE product segments; content's own imports are all
 * type-only and vanish at build, so the runtime graph stays acyclic and
 * content is fully evaluated before this module parses the first hash.
 *
 *  · Hash-based (`#/products`) so the SPA deep-links and refreshes work on
 *    any static host with no rewrite rules, and navigation never reloads
 *    the document — theme, locale and the WebGL context all survive.
 *  · Products is ONE long scrolling page (Gate 11). The product a visitor
 *    is looking at travels as a query inside the hash
 *    (`#/products?p=fmc130`), so a position in the page is shareable and
 *    survives a reload. Crossing a section rewrites it with
 *    history.replaceState — scrolling past six products must not bury the
 *    Back button under six entries — with a manual store commit, because
 *    replaceState fires no hashchange. commit() is the ONE writer.
 *  · The old per-product DETAIL routes (`#/products/fmc130`) are gone.
 *    Their URLs are not: the parser resolves the segment (through the
 *    retired-id aliases) to the same `?p=` selection and CANONICALISES the
 *    address bar, so every link ever minted still lands on that product's
 *    section.
 *  · The hash's QUERY is part of the committed location, so a change that
 *    touches only the query (`?product=a` → `?product=b` on the requests
 *    form) still notifies subscribers. Pages read it through
 *    useHashQuery() instead of snapshotting window.location on mount.
 *  · Unknown or empty hashes resolve to home rather than a 404 view (the
 *    app is a brochure, never a dead end); an unknown PRODUCT segment
 *    resolves to the products page's top rather than throwing the visitor
 *    out to home, and an unknown/hidden `?p=` simply selects nothing.
 */

export type Route = "home" | "products" | "support" | "requests";

export const ROUTE_PATHS: Record<Route, string> = {
  home: "/",
  products: "/products",
  support: "/support",
  requests: "/requests-about",
};

/**
 * Which routes actually stage something in 3D. The others are pure DOM:
 * the 3D chunk is never fetched for them, and a canvas that is already on
 * screen parks its render loop instead of drawing an empty scene.
 *
 * `products` is one long page whose sections stage models as the visitor
 * scrolls; the canvas parks between them (RouteScene stages nothing).
 * Lives in the router
 * (next to ROUTE_PATHS) because both the DOM shell and the canvas need it
 * and this module imports nothing from three.
 */
export function routeHas3D(route: Route): boolean {
  return route === "home" || route === "products";
}

/** The parsed hash: a route plus, for products only, the selected
 *  product. */
interface Location {
  readonly route: Route;
  /** `?p=` inside the hash — which product's section the page is on. null
   *  means "no explicit selection" (the page opens at the top). */
  readonly showroom: ProductId | null;
  /** The hash's RAW query string (no leading "?"), for routes that read
   *  their own parameters — e.g. `?product=` on the requests form. It is
   *  part of the committed state on purpose: without it a hash-only change
   *  that touches nothing but the query (…?product=a → …?product=b) was
   *  identical to the previous Location, commit() bailed out, and no
   *  subscriber ever heard about it. */
  readonly query: string;
}

function parse(hash: string): Location {
  const raw = hash.replace(/^#/, "");
  // The hash carries its own query (`#/products?p=x`) — split before any
  // path matching, or every parameterized URL would fall through to home.
  const qIndex = raw.indexOf("?");
  const query = qIndex === -1 ? "" : raw.slice(qIndex + 1);
  const path = (qIndex === -1 ? raw : raw.slice(0, qIndex)).replace(/\/+$/, "") || "/";

  if (path === ROUTE_PATHS.products) {
    // resolveProductId applies the retired-id alias map (the old
    // "fmc920-new" links) before validating against the visible lineup.
    const p = resolveProductId(new URLSearchParams(query).get("p"));
    return { route: "products", showroom: p, query };
  }
  if (path.startsWith(`${ROUTE_PATHS.products}/`)) {
    /* A retired DETAIL url. Resolve the segment the same way (aliases
       first, then the visible lineup) and return it as the page's `?p=`
       selection — the page scrolls to that product's section. The address
       bar is canonicalised below, outside this pure function. */
    const segment = path.slice(ROUTE_PATHS.products.length + 1);
    const p = resolveProductId(segment);
    return {
      route: "products",
      showroom: p,
      query: p === null ? "" : `p=${p}`,
    };
  }
  if (path === ROUTE_PATHS.support) {
    return { route: "support", showroom: null, query };
  }
  if (path === ROUTE_PATHS.requests) {
    return { route: "requests", showroom: null, query };
  }
  return { route: "home", showroom: null, query };
}

const listeners = new Set<() => void>();

let location: Location =
  typeof window !== "undefined"
    ? parse(window.location.hash)
    : { route: "home", showroom: null, query: "" };

/** Rewrite a retired detail URL to its canonical form, in place. Called
 *  for the first hash and on every hashchange, so an old link that is
 *  followed mid-session is tidied too. replaceState leaves no history
 *  entry, so Back still goes where the visitor expects. */
function canonicalise(): void {
  if (typeof window === "undefined") return;
  const raw = window.location.hash.replace(/^#/, "");
  const path = (raw.split("?")[0] ?? "").replace(/\/+$/, "");
  if (!path.startsWith(`${ROUTE_PATHS.products}/`)) return;
  const resolved = resolveProductId(path.slice(ROUTE_PATHS.products.length + 1));
  const next =
    resolved === null ? `#${ROUTE_PATHS.products}` : `#${ROUTE_PATHS.products}?p=${resolved}`;
  window.history.replaceState(null, "", next);
}

/** The single store writer — hashchange and setShowroomProduct both land
 *  here, so the two can never disagree about what the URL means. */
function commit(next: Location): void {
  if (
    next.route === location.route &&
    next.showroom === location.showroom &&
    next.query === location.query
  ) {
    return;
  }
  location = next;
  listeners.forEach((listener) => {
    listener();
  });
}

if (typeof window !== "undefined") {
  canonicalise();
  window.addEventListener("hashchange", () => {
    const next = parse(window.location.hash);
    canonicalise();
    commit(next);
  });
}

export function getRoute(): Route {
  return location.route;
}

/** The page's `?p=` selection: null means no explicit selection. */
export function getShowroomProduct(): ProductId | null {
  return location.showroom;
}

/** The hash's raw query string — the one way a page reads its own
 *  parameters, so it re-renders when they change instead of snapshotting
 *  window.location once on mount. */
export function getHashQuery(): string {
  return location.query;
}

/** Imperative navigation (nav bar, in-page CTAs). The hashchange listener
 *  does the store update, so programmatic and browser navigation share one
 *  code path. */
export function navigate(next: Route): void {
  const target = `#${ROUTE_PATHS[next]}`;
  if (window.location.hash === target || (next === "home" && window.location.hash === "")) {
    return;
  }
  window.location.hash = target;
}

/**
 * Select a product in the showroom. replaceState, not a hash assignment:
 * flipping through the lineup must not create a history entry per product
 * (Back always leaves the page), while the URL stays shareable and Back
 * from a detail view re-parses the same selection. replaceState fires no
 * hashchange, so the store is committed manually through the same writer.
 */
export function setShowroomProduct(id: ProductId): void {
  const target = showroomHref(id);
  if (window.location.hash !== target) {
    history.replaceState(null, "", target);
  }
  // Re-parse rather than hand-building the Location: parse() is then the
  // only thing that decides what a URL means, so this path and the
  // hashchange path cannot drift (they used to agree by hand, and the
  // hand-built object had no query field to keep in sync).
  commit(parse(window.location.hash));
}

/** href for real <a> elements — middle-click, copy-link and a11y all work. */
export function hrefFor(routeName: Route): string {
  return `#${ROUTE_PATHS[routeName]}`;
}

/** href for one product's detail view. Real links mean the browser's Back
 *  button, middle-click and "copy link address" all work with no JS. */
export function hrefForProduct(id: ProductId): string {
  // Gate 11: every "go to this product" link is a SECTION link on the one
  // long page. Repointed rather than deleted so every existing caller
  // (cards, V3 pills, sibling links) keeps working untouched.
  return showroomHref(id);
}

/** href for the showroom parked on one product — the detail pages' way
 *  back, and the shareable form of a showroom selection. */
export function showroomHref(id: ProductId): string {
  return `#${ROUTE_PATHS.products}?p=${id}`;
}

export function subscribeRoute(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribeRoute, getRoute);
}

export function useShowroomProduct(): ProductId | null {
  return useSyncExternalStore(subscribeRoute, getShowroomProduct);
}

export function useHashQuery(): string {
  return useSyncExternalStore(subscribeRoute, getHashQuery);
}
