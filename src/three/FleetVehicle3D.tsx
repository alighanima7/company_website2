import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import * as THREE from "three";

import { FLEET_TOUR } from "../content";
import { fleetTour } from "../fleetTour";
import { getLocale } from "../locale";
import { motionState, phase } from "../motion";
import { PERF, timedFrame } from "../perf/probe";
import { SCENE, useTheme } from "../theme";
import { buildBody, buildGrid, buildPart, BUS_ORIGIN, PARTS, stopWeight } from "./fleetGeometry";

/**
 * Home Act 3 — the connected bus (Gate 12). A procedural wireframe on a
 * grid floor; the tour's stops light the narrated parts, and Stage's
 * camera rig flies between per-stop poses (fleetCameraPose). Every bit of
 * motion is inside the canvas, driven by the damped fleetTour signals.
 *
 * PROGRAM BUDGET: zero new shader programs. Only two material recipes are
 * used, both already linked on Home:
 *   · LineBasicMaterial, default fog/tone mapping, no vertex colours —
 *     the KSA slab's edge lines (body, grid, parts);
 *   · MeshBasicMaterial { map: sRGB CanvasTexture, transparent,
 *     depthTest/depthWrite off, fog off, toneMapped off } — the hero
 *     chips' exact recipe (the in-canvas labels).
 * And even if a visitor arrives with neither linked (a reload straight
 * into Act 2 or 3), the PREWARM frames below draw everything once at
 * opacity 0 when the scene mounts at idle — so any link happens at load,
 * never at the act's entry mid-scroll. check-fleet asserts the program
 * count is flat across the entry.
 *
 * Draw calls at a stop: grid + body + ≤2 parts + ≤2 labels. Geometry:
 * ~3.4k line segments, built once. Labels: ONE atlas texture.
 */

/** Label row height, logical px (the atlas bakes at BAKE×). */
const LABEL_H = 30;
const BAKE = 2;
const ATLAS_W = 360; // logical px — widest tag + padding fits

interface Slot {
  /** Logical width of this label's pill. */
  readonly w: number;
  readonly row: number;
}

interface Atlas {
  readonly tex: THREE.CanvasTexture;
  readonly slots: readonly Slot[];
  readonly rows: number;
}

/** Bake every label (mono instrument tags, LTR in both locales) into one
 *  texture: the chips' dark-glass plate, a signal dot, the tag. Theme-
 *  invariant like the chips — a dark pill reads on paper and on night. */
function bakeAtlas(tags: readonly string[]): Atlas {
  const FONT = `600 12px "IBM Plex Mono", ui-monospace, monospace`;
  const PADX = 12;
  const DOT = 4;
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS_W * BAKE;
  canvas.height = tags.length * LABEL_H * BAKE;
  const ctx = canvas.getContext("2d");
  const slots: Slot[] = [];
  tags.forEach((tag, row) => {
    let w = 160;
    if (ctx !== null) {
      ctx.font = FONT.replace("12px", `${String(12 * BAKE)}px`);
      w = Math.min(ATLAS_W - 2, Math.ceil(ctx.measureText(tag).width / BAKE) + PADX * 2 + DOT * 2 + 8);
    }
    slots.push({ w, row });
    if (ctx === null) return;
    ctx.save();
    ctx.scale(BAKE, BAKE);
    ctx.translate(0, row * LABEL_H);
    const h = LABEL_H - 4;
    ctx.beginPath();
    ctx.roundRect(0.5, 2.5, w - 1, h - 1, h / 2);
    ctx.fillStyle = "rgba(6, 16, 19, 0.92)";
    ctx.fill();
    ctx.strokeStyle = "rgba(63, 217, 127, 0.45)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#3fd97f";
    ctx.beginPath();
    ctx.arc(PADX + DOT - 1, 2 + h / 2, DOT - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = FONT;
    ctx.fillStyle = "#e6f4ee";
    ctx.textBaseline = "middle";
    ctx.direction = "ltr";
    ctx.textAlign = "left";
    ctx.fillText(tag, PADX + DOT * 2 + 6, 2 + h / 2 + 0.5);
    ctx.restore();
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace; // the chips' call: exact text colour
  tex.anisotropy = 4;
  return { tex, slots, rows: tags.length };
}

/** Plane with its origin at the bottom-centre (the leader's top) and its
 *  UVs cropped to one atlas slot. */
function labelGeometry(slot: Slot, rows: number): THREE.PlaneGeometry {
  const g = new THREE.PlaneGeometry(1, 1);
  g.translate(0, 0.5, 0);
  applySlot(g, slot, rows);
  return g;
}

function applySlot(g: THREE.BufferGeometry, slot: Slot, rows: number): void {
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  // PlaneGeometry vertex order: (0,1) (1,1) (0,0) (1,0).
  const u1 = slot.w / ATLAS_W;
  const vTop = 1 - slot.row / rows;
  const vBot = 1 - (slot.row + 1) / rows;
  uv.setXY(0, 0, vTop);
  uv.setXY(1, u1, vTop);
  uv.setXY(2, 0, vBot);
  uv.setXY(3, u1, vBot);
  uv.needsUpdate = true;
}

/** Which stop narrates which part, and the label tags, from FLEET_TOUR. */
const PART_LIST: ReadonlyArray<{ id: string; stop: number; tag: string }> = FLEET_TOUR.stops.flatMap(
  (stop, i) => stop.callouts.map((c) => ({ id: c.part, stop: i, tag: c.tag })),
);

interface PartRt {
  readonly id: string;
  readonly stop: number;
  readonly line: THREE.LineSegments;
  readonly mat: THREE.LineBasicMaterial;
  readonly label: THREE.Mesh;
  readonly labelMat: THREE.MeshBasicMaterial;
  readonly labelGeo: THREE.PlaneGeometry;
  readonly anchor: THREE.Vector3;
  wPx: number;
}

/** Idle-deferred like the map: the build never competes with first paint. */
export function FleetVehicle3D(): JSX.Element | null {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === "function") {
      const id = w.requestIdleCallback(() => {
        setReady(true);
      }, { timeout: 600 });
      return () => {
        w.cancelIdleCallback?.(id);
      };
    }
    const id = window.setTimeout(() => {
      setReady(true);
    }, 80);
    return () => {
      window.clearTimeout(id);
    };
  }, []);
  // Reduced motion gets the static DOM tour; nothing to stage here.
  if (motionState.reduced) return null;
  return ready ? <FleetScene /> : null;
}

const PREWARM_FRAMES = 4;

function FleetScene(): JSX.Element {
  const mode = useTheme();
  const P = SCENE[mode];
  const gl = useThree((s) => s.gl);
  const prewarm = useRef(PREWARM_FRAMES);
  const [fontsIn, setFontsIn] = useState(false);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) setFontsIn(true);
    });
    return () => {
      live = false;
    };
  }, []);

  /* ── The graph, built imperatively once ─────────────────────────── */
  const built = useMemo(() => {
    const root = new THREE.Group();
    root.visible = false;
    root.name = "fleet";

    const gridGeo = buildGrid();
    const gridMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0 });
    const grid = new THREE.LineSegments(gridGeo, gridMat);
    grid.position.set(BUS_ORIGIN[0], BUS_ORIGIN[1], BUS_ORIGIN[2]);
    root.add(grid);

    const bus = new THREE.Group();
    bus.position.set(BUS_ORIGIN[0], BUS_ORIGIN[1], BUS_ORIGIN[2]);
    root.add(bus);

    const bodyGeo = buildBody();
    const bodyMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0 });
    const body = new THREE.LineSegments(bodyGeo, bodyMat);
    bus.add(body);
    const bodyCount = bodyGeo.getAttribute("position").count;

    const parts: PartRt[] = [];
    for (const p of PART_LIST) {
      const geo = buildPart(p.id);
      const def = PARTS[p.id];
      if (geo === null || def === undefined) continue;
      const mat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0 });
      const line = new THREE.LineSegments(geo, mat);
      line.visible = false;
      bus.add(line);
      const labelMat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthTest: false,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      });
      const labelGeo = labelGeometry({ w: 160, row: 0 }, 1);
      const label = new THREE.Mesh(labelGeo, labelMat);
      label.renderOrder = 30;
      label.visible = false;
      root.add(label);
      parts.push({
        id: p.id,
        stop: p.stop,
        line,
        mat,
        label,
        labelMat,
        labelGeo,
        anchor: new THREE.Vector3(def.anchor[0], def.anchor[1] + def.lift, def.anchor[2]),
        wPx: 160,
      });
    }
    return { root, grid, gridGeo, gridMat, bus, body, bodyGeo, bodyMat, bodyCount, parts };
  }, []);

  useEffect(() => {
    const b = built;
    return () => {
      b.gridGeo.dispose();
      b.gridMat.dispose();
      b.bodyGeo.dispose();
      b.bodyMat.dispose();
      for (const p of b.parts) {
        p.line.geometry.dispose();
        p.mat.dispose();
        p.labelGeo.dispose();
        p.labelMat.dispose();
      }
    };
  }, [built]);

  /* The label atlas: baked once, re-baked when the mono webfont lands
     (glyph advances change). Each re-bake re-arms the prewarm so the new
     texture uploads now, not at the act's entry. */
  useEffect(() => {
    const atlas = bakeAtlas(PART_LIST.map((p) => p.tag));
    built.parts.forEach((p, i) => {
      const slot = atlas.slots[i];
      if (slot === undefined) return;
      applySlot(p.labelGeo, slot, atlas.rows);
      p.wPx = slot.w;
      p.labelMat.map = atlas.tex;
      p.labelMat.needsUpdate = true;
    });
    prewarm.current = PREWARM_FRAMES;
    return () => {
      atlas.tex.dispose();
    };
  }, [built, fontsIn]);

  /* Theme: recolour in place — same materials, same programs. */
  useEffect(() => {
    built.bodyMat.color.set(P.fleetLine);
    built.gridMat.color.set(P.fleetGrid);
    for (const p of built.parts) p.mat.color.set(P.fleetAccent);
  }, [built, P]);

  /* Test hook (?perf=1 only): the harness reads the live signals and the
     labels' state without reaching into the scene graph. */
  useEffect(() => {
    if (!PERF) return undefined;
    const api = {
      state: () => ({ ...fleetTour }),
      visible: () => built.root.visible,
      parts: () =>
        built.parts.map((p) => ({
          id: p.id,
          stop: p.stop,
          visible: p.line.visible,
          opacity: p.mat.opacity,
          label: p.labelMat.opacity,
        })),
      drawn: () => built.bodyGeo.drawRange.count,
      bodyCount: built.bodyCount,
      /** Linked shader programs — the "flat across the entry" check. */
      programs: () => gl.info.programs?.length ?? -1,
      programNames: () => (gl.info.programs ?? []).map((p) => p.name),
    };
    (window as unknown as { __fleet?: unknown }).__fleet = api;
    return () => {
      delete (window as unknown as { __fleet?: unknown }).__fleet;
    };
  }, [built, gl]);

  useFrame(
    timedFrame("frame:fleet", (state) => {
      const s = fleetTour;
      const b = built;
      const warm = prewarm.current > 0;
      if (warm) prewarm.current -= 1;
      const show = s.attached ? s.enterC * (1 - s.exitC) : 0;
      b.root.visible = warm || show > 0.002;
      if (!b.root.visible) return;

      const mx = getLocale() === "en" ? -1 : 1;
      b.bus.scale.x = mx;

      // Draw-in: the body reveals in build order across the entry.
      const drawn = warm ? 1 : phase(s.enterC, 0.35, 0.95);
      b.bodyGeo.setDrawRange(0, Math.floor((drawn * b.bodyCount) / 2) * 2);
      b.bodyMat.opacity = warm ? 0 : P.fleetLineOpacity * phase(s.enterC, 0.3, 0.5) * (1 - s.exitC);
      b.gridMat.opacity = warm ? 0 : P.fleetGridOpacity * phase(s.enterC, 0.3, 0.7) * (1 - s.exitC);
      // Labels and part highlights wait for the pin to dock.
      const parts = phase(s.enterC, 0.8, 1) * (1 - s.exitC);

      const cam = state.camera as THREE.PerspectiveCamera;
      const tanH = Math.tan((cam.fov * Math.PI) / 360);
      const H = Math.max(1, state.size.height);
      const pulse = motionState.reduced ? 1 : 0.84 + 0.16 * Math.sin(state.clock.elapsedTime * 2.4);
      for (const p of b.parts) {
        const w = warm ? 0 : stopWeight(s.stopC, p.stop) * parts;
        const on = warm || w > 0.004;
        p.line.visible = on;
        p.label.visible = on;
        if (!on) continue;
        p.mat.opacity = w * pulse;
        p.labelMat.opacity = w;
        // Labels live outside the mirrored bus group (text must never
        // mirror): place the foot at the mirrored anchor, face the lens,
        // and hold a constant on-screen size (1 atlas px = 1 CSS px).
        p.label.position.set(BUS_ORIGIN[0] + p.anchor.x * mx, BUS_ORIGIN[1] + p.anchor.y, BUS_ORIGIN[2] + p.anchor.z);
        p.label.quaternion.copy(cam.quaternion);
        const d = cam.position.distanceTo(p.label.position);
        const wpp = (2 * d * tanH) / H;
        p.label.scale.set(p.wPx * wpp, LABEL_H * wpp, 1);
      }
    }),
  );

  return <primitive object={built.root} />;
}
