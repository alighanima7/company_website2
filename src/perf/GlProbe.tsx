import { useFrame, useThree } from "@react-three/fiber";
import { Color } from "three";
import type * as THREE from "three";
import { useEffect, useRef } from "react";

import { useProduct } from "../productState";
import { useRoute } from "../router";
import { installMeasureApi } from "./measure";
import { bumpDiag, diag, noteDiag, reportEnv, reportGl } from "./probe";
import { logEvent } from "./timeline";

/**
 * In-canvas half of the harness: reads the renderer's own counters and the
 * GPU identity, and hands them to the overlay's sink. Mounted by Stage
 * ONLY under ?perf=1, behind a lazy import, so it is absent from the
 * normal bundle and from the normal scene graph.
 *
 * Two details that matter for the numbers being true:
 *
 *  · `info.autoReset` is turned OFF. three resets the counters inside
 *    every `render()` call, and with an EffectComposer there are several
 *    per frame — left on, `render.calls` would report only the last pass.
 *    With it off the counters accumulate across the whole frame and this
 *    component resets them itself, once, so the figures are per-FRAME
 *    totals rather than per-pass.
 *
 *  · The read runs at useFrame's DEFAULT priority (0) and reports the
 *    counters accumulated since the previous reset — i.e. the PREVIOUS
 *    frame's totals. One frame of lag is irrelevant here, and it buys
 *    correctness: taking a positive priority would flip R3F into manual
 *    render mode and stop the canvas drawing whenever the composer is
 *    absent (?nofx=1, touch devices).
 */
export default function GlProbe(): null {
  const gl = useThree((s) => s.gl);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const store = useThree((s) => s);
  const route = useRoute();
  const product = useProduct();

  // AUDIT ONLY: expose the layout/framing measurement API (window.__measure).
  // See measure.ts - it exists so the mobile audit can project the model's
  // bounds numerically rather than eyeball them. Deletable with that file.
  useEffect(() => installMeasureApi(store), [store]);

  useEffect(() => {
    const info = gl.info;
    const previous = info.autoReset;
    info.autoReset = false;
    return () => {
      info.autoReset = previous;
    };
  }, [gl]);

  // Environment, re-reported whenever the backing store changes so the
  // pasted report always carries the size the frames were measured at.
  useEffect(() => {
    const context = gl.getContext();
    const debug = context.getExtension("WEBGL_debug_renderer_info");
    const attributes = context.getContextAttributes();
    reportEnv({
      gpu:
        debug === null
          ? "unavailable (WEBGL_debug_renderer_info blocked)"
          : String(context.getParameter(debug.UNMASKED_RENDERER_WEBGL)),
      vendor:
        debug === null ? "unavailable" : String(context.getParameter(debug.UNMASKED_VENDOR_WEBGL)),
      glVersion: String(context.getParameter(context.VERSION)),
      cssSize: `${String(size.width)}x${String(size.height)}`,
      backingStore: `${String(context.drawingBufferWidth)}x${String(context.drawingBufferHeight)}`,
      megapixelsPerFrame:
        Math.round(((context.drawingBufferWidth * context.drawingBufferHeight) / 1e6) * 100) / 100,
      rendererDpr: dpr,
      devicePixelRatio: window.devicePixelRatio,
      contextAntialias: attributes === null ? "unknown" : String(attributes.antialias === true),
      // MAX_SAMPLES is WebGL2 only; three falls back to WebGL1 on old GPUs.
      maxSamples:
        "MAX_SAMPLES" in context ? Number(context.getParameter(context.MAX_SAMPLES)) : 0,
      shadowMapEnabled: String(gl.shadowMap.enabled),
      shadowAutoUpdate: String(gl.shadowMap.autoUpdate),
    });
  }, [gl, size.width, size.height, dpr]);

  /* COMPOSITING STATE, re-read on every route change.
     `alpha` is fixed at context creation and cannot change, so it is logged
     to prove what was actually negotiated; the clear COLOUR and ALPHA are
     per-route (StudioEnvironment writes them), and a transparent clear is
     what lets anything behind the canvas show through. If the stage ever
     goes see-through when it should not, the answer is in this line. */
  useEffect(() => {
    const attributes = gl.getContext().getContextAttributes();
    const clear = gl.getClearColor(new Color());
    logEvent(
      "gl",
      "compositing",
      `route=${route} product=${product} ` +
        `ctxAlpha=${attributes === null ? "?" : String(attributes.alpha === true)} ` +
        `premultiplied=${attributes === null ? "?" : String(attributes.premultipliedAlpha === true)} ` +
        `clear=#${clear.getHexString()} clearAlpha=${gl.getClearAlpha().toFixed(3)}`,
    );
  }, [gl, route, product]);

  /* Route/product transitions on their own line, so the timeline reads as a
     narrative even when nothing about the GL state changed. */
  useEffect(() => {
    logEvent("route", "enter", `${route}${product === null ? "" : `/${product}`}`);
    return () => {
      logEvent("route", "leave", `${route}${product === null ? "" : `/${product}`}`);
    };
  }, [route, product]);

  /* Blank-canvas accounting, per rAF tick.
   *
   *  `info.render.frame` advances once per three render() call. A tick
   *  where it did NOT advance is a frame the compositor may present
   *  without a redraw — and with preserveDrawingBuffer:false that is
   *  exactly what a periodic "blank canvas" looks like. Counting the
   *  skips (and their longest run) says whether the blank is the render
   *  loop stalling or something below it in the compositor.
   *
   *  The mesh count is the Suspense tripwire: solid meshes falling to 0
   *  means the scene content itself vanished (a GLB cache eviction or a
   *  re-suspend), which is a different bug with a different fix. */
  const last = useRef({ frame: -1, t: 0, run: 0, meshes: -1 });
  /** Scene-shape sampler: throttled to 250ms AND logged only on change, so
   *  a steady stage contributes nothing to the ring buffer. */
  const sceneSample = useRef({ t: 0, signature: "" });

  useFrame((state) => {
    const info = gl.info;
    const now = performance.now();
    const L = last.current;

    if (L.frame >= 0) {
      if (info.render.frame === L.frame) {
        bumpDiag("framesSkipped");
        L.run += 1;
        if (L.run > diag.longestSkipRun) diag.longestSkipRun = L.run;
      } else {
        L.run = 0;
      }
      const dt = now - L.t;
      if (dt > 50) {
        bumpDiag("longFrames");
        if (dt > diag.maxFrameMs) diag.maxFrameMs = Math.round(dt);
      }
    }
    L.frame = info.render.frame;
    L.t = now;

    /* MOUNTED vs VISIBLE. The old single count came from traverseVisible,
       which conflates three different events: the subtree unmounting (a real
       suspend), a parent group being hidden (four scenes mount
       `<group visible={false}>` and flip it on entrance, so a healthy mount
       reads as 4 -> 0 -> 4), and a material changing type. Counting both ways
       separates them: mounted>0 with visible==0 is a VISIBILITY event and
       nothing has suspended. `hiddenBy` names the first invisible ancestor,
       which is the thing to go and look at. */
    let meshes = 0;
    let mounted = 0;
    let hiddenBy = "";
    const isSolid = (obj: THREE.Object3D): boolean => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh !== true) return false;
      const mat = mesh.material as THREE.Material | THREE.Material[];
      const type = Array.isArray(mat) ? mat[0]?.type : mat.type;
      return type === "MeshStandardMaterial" || type === "MeshPhysicalMaterial";
    };
    state.scene.traverse((obj) => {
      if (!isSolid(obj)) return;
      mounted += 1;
      let node: THREE.Object3D | null = obj;
      let blocker: THREE.Object3D | null = null;
      while (node !== null && node !== state.scene) {
        if (!node.visible) blocker = node;
        node = node.parent;
      }
      if (blocker === null) meshes += 1;
      else if (hiddenBy === "") {
        hiddenBy = blocker.name === "" ? `${blocker.type}#${String(blocker.id)}` : blocker.name;
      }
    });
    diag.meshes = meshes;
    diag.meshesMounted = mounted;
    diag.hiddenBy = hiddenBy;
    /* The label now says WHICH of the two it is. A real suspend is reported
       by SuspenseProbe from inside the boundary's own fallback; this counter
       only ever claims what it can actually see. */
    if (L.meshes > 0 && meshes === 0) {
      bumpDiag("visibleMeshDrops");
      logEvent(
        "scene",
        mounted > 0 ? "visible:hidden" : "visible:unmounted",
        mounted > 0
          ? `${String(L.meshes)} -> 0 visible, ${String(mounted)} still MOUNTED, hiddenBy=${hiddenBy}`
          : `${String(L.meshes)} -> 0, nothing mounted (subtree gone)`,
      );
    } else if (L.meshes === 0 && meshes > 0) {
      logEvent("scene", "visible:restored", `0 -> ${String(meshes)} visible`);
    }
    L.meshes = meshes;

    // The DOM side samples RENDERED frames per second off this.
    diag.renderFrame = info.render.frame;

    /* Group visibility and material opacity — the two things a scene can do
       to itself that look exactly like a compositing bug from outside. The
       signature is compared, not logged, so only transitions land. */
    if (now - sceneSample.current.t >= 250) {
      sceneSample.current.t = now;
      const hidden: string[] = [];
      let lowOpacity = 1;
      for (const child of state.scene.children) {
        if (child.type === "Group" && !child.visible) {
          hidden.push(child.name === "" ? child.type + "#" + String(child.id) : child.name);
        }
      }
      state.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh !== true || !mesh.visible) return;
        const mat = mesh.material as THREE.Material | THREE.Material[];
        const one = Array.isArray(mat) ? mat[0] : mat;
        if (one !== undefined && one.transparent && one.opacity < lowOpacity) lowOpacity = one.opacity;
      });
      const signature =
        `mounted=${String(mounted)} visible=${String(meshes)} ` +
        `minOpacity=${lowOpacity.toFixed(2)} ` +
        `hiddenBy=${hiddenBy === "" ? "-" : hiddenBy} ` +
        `hiddenGroups=${hidden.length === 0 ? "none" : hidden.join(",")}`;
      if (signature !== sceneSample.current.signature) {
        sceneSample.current.signature = signature;
        logEvent("scene", "shape", signature);
      }
    }

    const ctx = gl.getContext();
    const buf = `${String(ctx.drawingBufferWidth)}x${String(ctx.drawingBufferHeight)}`;
    if (buf !== diag.lastBuffer) {
      if (diag.lastBuffer !== "") {
        bumpDiag("bufferResizes");
        logEvent("canvas", "drawingBuffer", `${diag.lastBuffer} -> ${buf}`);
      }
      noteDiag("lastBuffer", buf);
    }

    diag.glGeometries = info.memory.geometries;
    diag.glTextures = info.memory.textures;

    reportGl(
      info.render.calls,
      info.render.triangles,
      info.memory.geometries,
      info.memory.textures,
    );
    info.reset();
  });

  return null;
}
