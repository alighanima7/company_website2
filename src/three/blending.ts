import * as THREE from "three";

import type { GlowBlending } from "../theme";

/**
 * The palette's `glowBlending` carried as a THREE constant, resolved HERE
 * rather than in theme.ts.
 *
 * theme.ts is reachable from the DOM shell (ThemeToggle → theme store), so
 * a runtime `import * as THREE` there put the entire three chunk in the
 * main bundle — it downloaded on Support and Requests, which stage nothing.
 * This module lives inside the 3D graph, so the two constants cost nothing
 * on a route with no canvas.
 */
export function blendingOf(mode: GlowBlending): THREE.Blending {
  return mode === "additive" ? THREE.AdditiveBlending : THREE.NormalBlending;
}
