import { useEffect } from "react";
import type { JSX } from "react";

import { PERF } from "./probe";
import { logEvent } from "./timeline";

/**
 * GROUND TRUTH for "did this boundary actually suspend?".
 *
 * Until now the harness inferred a suspend from the VISIBLE mesh count
 * falling to zero (GlProbe's `traverseVisible` walk, and the older
 * `diag.suspenseDrops` counter built on it). That inference cannot tell three
 * different things apart:
 *
 *   · the subtree really unmounted because the loader re-suspended;
 *   · a parent GROUP was hidden — four scenes mount `<group visible={false}>`
 *     and flip it on entrance (Tracker, Collar3D, CityScape3D, KsaMap3D), so
 *     a perfectly healthy mount reads as "4 -> 0 -> 4";
 *   · a material changed to a type the counter does not match.
 *
 * A component rendered AS the Suspense fallback is unambiguous: React mounts
 * it exactly when the boundary suspends and unmounts it exactly when the
 * boundary resolves. So this logs the real thing.
 *
 * It renders `null`, which is what every one of these fallbacks rendered
 * before — the production output is identical, and under `?perf=0` the
 * element is never even created (`fallback={PERF ? <SuspenseProbe/> : null}`),
 * so there is nothing in the tree to render.
 */
export function SuspenseProbe({ label }: { label: string }): null {
  useEffect(() => {
    logEvent("scene", "suspense:enter", label);
    return () => {
      logEvent("scene", "suspense:exit", label);
    };
  }, [label]);
  return null;
}

/** Call site helper: `fallback={suspenseFallback("fmc:fmc130")}`.
 *  Returns `null` when the harness is off, so the production tree is
 *  byte-identical to `fallback={null}`. */
export function suspenseFallback(label: string): JSX.Element | null {
  return PERF ? <SuspenseProbe label={label} /> : null;
}
