import { execSync } from "node:child_process";

import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import type { Plugin } from "vite";

/* ══════════════════════════════════════════════════════════════════════════
   DEPLOYMENT SWITCHES — see the "Deployment and launch" section in README.md
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * PRE-LAUNCH SEARCH BLOCK.
 *
 * While true, the build stamps `<meta name="robots" content="noindex,
 * nofollow">` into index.html and emits a `robots.txt` that disallows
 * everything. Flip to false at launch.
 *
 * This flag only drives the two HOST-INDEPENDENT pieces, because they are
 * produced by this build. The matching `X-Robots-Tag` HTTP header lives in
 * two static config files the build never reads — `public/_headers`
 * (Cloudflare Pages, the real host) and `vercel.json` (the phone-test
 * preview) — so launching means editing those too.
 *
 * `npm run check:launch` verifies all four agree and fails if they do not.
 */
const PRELAUNCH_NOINDEX = true;

/**
 * Canonical public origin, no trailing slash. ONE place: substituted into
 * `__SITE_ORIGIN__` in index.html (canonical, og:url, og:image,
 * twitter:image) at build AND dev time. Change this single line when the
 * custom domain goes live.
 */
const SITE_ORIGIN = "https://companywebsite2-sage.vercel.app";

/**
 * HERO MEDIA SWITCH — production safety for the watermarked hero clip.
 *
 * The Home hero can play a looping control-room video (public/media/, built by
 * `npm run video`). While the source clip carries a third-party generator
 * watermark it is NOT for public release, so TWO independent locks keep it out
 * of production, either of which is sufficient on its own:
 *
 *   1. public/media/ is gitignored, so the bytes never reach the repo — and a
 *      Cloudflare Pages build from a clean clone has nothing to copy.
 *   2. This flag, read from .env.local (also gitignored), defaults to OFF, so
 *      the committed build does not even REFERENCE /media/.
 *
 * It is exposed as a `define` rather than through `import.meta.env` on purpose:
 * a literal `false` lets esbuild/Rollup dead-code-eliminate the whole media
 * branch, so the shipped JS carries no /media/ string at all. `npm run
 * check:launch` fails if that ever stops being true — a build that references
 * /media/ without shipping dist/media/ would 404 in production.
 *
 * With the flag off the hero renders its CSS plate instead: a complete,
 * shippable composition with the 3D logo on the identical anchor.
 *
 * Turn it on locally with a one-line .env.local:   HERO_MEDIA=1
 */

/** Build-time metadata: origin substitution + the pre-launch robots block. */
function deploymentMeta(): Plugin {
  return {
    name: "nns-deployment-meta",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return {
          html: html.replaceAll("__SITE_ORIGIN__", SITE_ORIGIN),
          tags: PRELAUNCH_NOINDEX
            ? [
                {
                  tag: "meta",
                  attrs: { name: "robots", content: "noindex, nofollow" },
                  injectTo: "head-prepend" as const,
                },
              ]
            : [],
        };
      },
    },
    /* robots.txt is GENERATED from the flag above rather than kept in
       public/, so the crawl policy has exactly one source of truth.
       (Consequence: /robots.txt is absent under `npm run dev` — it is a
       build artifact. Documented in README.) */
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        source: PRELAUNCH_NOINDEX
          ? "# Pre-launch: the site is not ready to be indexed.\n# Flip PRELAUNCH_NOINDEX in vite.config.ts at launch.\nUser-agent: *\nDisallow: /\n"
          : "User-agent: *\nAllow: /\n",
      });
    },
  };
}

/**
 * Build identity stamped into the ?perf=1 timeline log's first line, so logs
 * captured from different builds (laptop vs phone, dev vs production, before
 * vs after a fix) can never be confused for one another. `-dirty` marks a
 * build made from a working tree with uncommitted changes - which is most of
 * them during an investigation, and exactly the thing you need to know.
 */
function gitCommit(): string {
  try {
    const sha = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
    const dirty = execSync("git status --porcelain", { encoding: "utf8" }).trim() !== "";
    return `${sha}${dirty ? "-dirty" : ""}`;
  } catch {
    return "unknown";
  }
}

export default defineConfig(({ mode }) => {
  // Empty prefix: HERO_MEDIA is a BUILD switch, not a client env var, so it
  // deliberately carries no VITE_ prefix and reaches the app only through the
  // `define` below.
  const env = loadEnv(mode, process.cwd(), "");
  const heroMedia = env["HERO_MEDIA"] === "1";
  console.log(
    heroMedia
      ? "  HERO_MEDIA ON  - the hero plays public/media/ (LOCAL ONLY, never commit)"
      : "  HERO_MEDIA OFF - the hero renders its CSS plate (the deployable default)",
  );

  return {
    define: {
      /* A literal boolean, so the dead branch is ELIMINATED, not just skipped. */
      __HERO_MEDIA__: JSON.stringify(heroMedia),
      /* Read by the ?perf=1 timeline log header only. */
      __GIT_COMMIT__: JSON.stringify(gitCommit()),
      __HERO_MEDIA_LABEL__: JSON.stringify(heroMedia ? "on" : "off"),
    },
    plugins: [react(), deploymentMeta()],
    build: {
      target: "es2022",
      // three + postprocessing are legitimately large; split them so the app
      // shell streams first and the heavy vendor chunk caches independently.
      rollupOptions: {
        output: {
          /* Matched on PATH, not on bare specifier. The object form
             (`{ three: ["three", …] }`) silently failed to place React: it
             is not listed under `three`, but it is a dependency of
             @react-three/fiber, and Rollup's own grouping then folded it
             INTO the three chunk. That made the whole ~341 kB gzip chunk a
             static import of the app shell — the index chunk literally
             opened with `import {…} from "./three-*.js"` to get React's
             runtime, and index.html carried a modulepreload for it, so
             Support and Requests downloaded the entire 3D stack to render
             nothing. Pinning React by path fixes the root cause; the three
             groups below are otherwise the same ones as before. */
          manualChunks(id) {
            /* Vite's own `__vitePreload` helper. It must be pinned to a
               chunk the shell already loads: left to Rollup it landed in the
               `three` chunk, and that single ~1 kB helper was enough to make
               the index chunk statically import 271 kB gzip of three.js —
               `import {_ as se} from "./three-*.js"` was the whole reason
               the 3D stack still shipped to every route after the lazy
               boundary was in place. */
            if (id.includes("vite/preload-helper")) return "react";
            // Trailing separator on purpose: react-reconciler and react-is
            // belong WITH the 3D renderer, not with the DOM shell's React.
            if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return "react";
            if (/node_modules[\\/](three)[\\/]/.test(id)) return "three";
            if (/node_modules[\\/]@react-three[\\/](fiber|drei)[\\/]/.test(id)) return "three";
            // ONLY the vanilla postprocessing lib here (it depends on three
            // alone). Its react wrapper must stay out of this chunk: pinning
            // it here makes fx↔index circular (wrapper needs react, index
            // needs the wrapper) and the init order breaks with a TDZ
            // ReferenceError on load.
            if (/node_modules[\\/]postprocessing[\\/]/.test(id)) return "fx";
            return undefined;
          },
        },
      },
      // three + GLTFLoader/meshopt (the tracker GLB's local decode stack).
      chunkSizeWarningLimit: 1280,
    },
  };
});
