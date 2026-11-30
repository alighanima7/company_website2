/// <reference types="vite/client" />

/**
 * Build-time switches substituted by vite.config.ts `define`.
 *
 * Declared (not imported) on purpose: `define` performs a literal TEXT
 * substitution before bundling, so the identifier must exist for TypeScript
 * while resolving to a constant — `false` in every committed build — for the
 * bundler. That literal is what lets esbuild/Rollup drop the whole guarded
 * branch, which is the entire point of the flag.
 */

/** Hero media switch — see "HERO MEDIA SWITCH" in vite.config.ts.
 *  OFF (the default, and every build from a clean clone): the Home hero
 *  renders its CSS plate and the bundle contains no /media/ reference. */
declare const __HERO_MEDIA__: boolean;

/** Short git SHA of the tree this bundle was built from, `-dirty` if the
 *  working tree had uncommitted changes. Timeline log header only. */
declare const __GIT_COMMIT__: string;

/** "on" | "off" - the HERO_MEDIA state this bundle was built with, as a
 *  string for the log header (the boolean above drives the dead-code path). */
declare const __HERO_MEDIA_LABEL__: string;
