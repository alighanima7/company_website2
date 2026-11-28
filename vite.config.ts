import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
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
});
