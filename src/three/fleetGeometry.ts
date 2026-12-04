import * as THREE from "three";

/**
 * The Act 3 bus — drawn in code, as line segments. Our own drawing: a
 * generic single-deck coach, nothing traced from any reference.
 *
 * Bus-local frame: ground centre at the origin, +X = the FRONT, +Y up,
 * +Z = the curb (door) side — the kerb is on the right in the Kingdom, and
 * forward × up = +Z, so the doors face the camera. The driver therefore
 * sits on −Z. The composition is authored for RTL like every Stage pose;
 * FleetVehicle3D mirrors the bus with the camera for LTR.
 *
 * Everything here is pure data + builders (no materials, no React), so
 * the static SVG fallback reads the same dimensions and anchors.
 */

export type V3 = readonly [number, number, number];

export const BUS = {
  x0: -3, // rear face
  x1: 3, // front face
  z: 0.7, // half width
  yb: 0.35, // body bottom (ground clearance)
  yt: 1.78, // side top
  yr: 1.85, // roof
  zr: 0.6, // roof half width (chamfer)
  winLo: 1.02,
  winHi: 1.62,
  wheelR: 0.32,
  axleF: 2.0,
  axleR: -1.9,
  archR: 0.42,
  door: { x0: 2.18, x1: 2.78, y0: 0.4, y1: 1.7 },
  doorRear: { x0: -0.62, x1: -0.06 },
} as const;

/** World position of the bus's ground centre. Map Act 2 sits at y −1.62
 *  and recedes into the deep as this act enters; the floor grid is here. */
export const BUS_ORIGIN: V3 = [0, -1.0, 0];

/* ── Segment builder ──────────────────────────────────────────────── */

class Segs {
  readonly a: number[] = [];
  seg(p: V3, q: V3): void {
    this.a.push(p[0], p[1], p[2], q[0], q[1], q[2]);
  }
  poly(points: readonly V3[], closed = false): void {
    for (let i = 0; i < points.length - 1; i += 1) {
      const p = points[i];
      const q = points[i + 1];
      if (p !== undefined && q !== undefined) this.seg(p, q);
    }
    const first = points[0];
    const last = points[points.length - 1];
    if (closed && first !== undefined && last !== undefined) this.seg(last, first);
  }
  /** Circle (or arc) about `c` in a principal plane. */
  arc(c: V3, r: number, plane: "xy" | "yz" | "xz", a0 = 0, a1 = Math.PI * 2, n = 24, rx = r): void {
    const pts: V3[] = [];
    for (let i = 0; i <= n; i += 1) {
      const t = a0 + ((a1 - a0) * i) / n;
      const u = Math.cos(t) * rx;
      const v = Math.sin(t) * r;
      if (plane === "xy") pts.push([c[0] + u, c[1] + v, c[2]]);
      else if (plane === "yz") pts.push([c[0], c[1] + v, c[2] + u]);
      else pts.push([c[0] + u, c[1], c[2] + v]);
    }
    this.poly(pts);
  }
  box(min: V3, max: V3): void {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    this.poly([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], true);
    this.poly([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], true);
    this.seg([x0, y0, z0], [x0, y1, z0]);
    this.seg([x1, y0, z0], [x1, y1, z0]);
    this.seg([x1, y0, z1], [x1, y1, z1]);
    this.seg([x0, y0, z1], [x0, y1, z1]);
  }
  /** Rectangle in the YZ plane at x. */
  rectYZ(x: number, y0: number, y1: number, z0: number, z1: number): void {
    this.poly([[x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0]], true);
  }
  /** Rectangle in the XY plane at z. */
  rectXY(z: number, x0: number, x1: number, y0: number, y1: number): void {
    this.poly([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], true);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.a, 3));
    return g;
  }
}

/** The body, ordered for the draw-in: chassis → sides → roof → faces →
 *  wheels → interior. `setDrawRange` reveals it in that order. */
export function buildBody(): THREE.BufferGeometry {
  const B = BUS;
  const s = new Segs();
  for (const side of [-1, 1] as const) {
    const z = B.z * side;
    // Bottom rail with the two wheel arches.
    const rail: V3[] = [[B.x0, B.yb, z]];
    for (const ax of [B.axleR, B.axleF]) {
      rail.push([ax - B.archR, B.yb, z]);
      for (let i = 1; i < 12; i += 1) {
        const t = Math.PI - (Math.PI * i) / 12;
        rail.push([ax + Math.cos(t) * B.archR, B.yb + Math.sin(t) * B.archR, z]);
      }
      rail.push([ax + B.archR, B.yb, z]);
    }
    rail.push([B.x1, B.yb, z]);
    s.poly(rail);
  }
  for (const side of [-1, 1] as const) {
    const z = B.z * side;
    s.seg([B.x0, B.yt, z], [B.x1, B.yt, z]); // side top
    s.seg([B.x0, B.yb, z], [B.x0, B.yt, z]); // rear corner
    s.seg([B.x1, B.yb, z], [B.x1, B.yt, z]); // front corner
    // Window band; the curb side breaks for the front door.
    const winEnd = side === 1 ? B.door.x0 : 2.95;
    s.seg([-2.85, B.winLo, z], [winEnd, B.winLo, z]);
    s.seg([-2.85, B.winHi, z], [winEnd, B.winHi, z]);
    for (let x = -2.85; x < winEnd - 0.1; x += 0.58) s.seg([x, B.winLo, z], [x, B.winHi, z]);
    s.seg([winEnd, B.winLo, z], [winEnd, B.winHi, z]);
    // A waist line under the windows.
    s.seg([B.x0, 0.62, z], [B.x1, 0.62, z]);
  }
  // Curb-side doors (front door frame stays in the body; the part
  // highlight draws over it).
  s.rectXY(B.z, B.door.x0, B.door.x1, B.door.y0, B.door.y1);
  s.seg([(B.door.x0 + B.door.x1) / 2, B.door.y0, B.z], [(B.door.x0 + B.door.x1) / 2, B.door.y1, B.z]);
  s.rectXY(B.z, B.doorRear.x0, B.doorRear.x1, B.door.y0, B.door.y1);
  // Roof: chamfer rails + ribs.
  s.seg([B.x0 + 0.05, B.yr, -B.zr], [B.x1 - 0.05, B.yr, -B.zr]);
  s.seg([B.x0 + 0.05, B.yr, B.zr], [B.x1 - 0.05, B.yr, B.zr]);
  for (let x = B.x0 + 0.05; x <= B.x1 - 0.04; x += 0.98) {
    s.poly([[x, B.yt, -B.z], [x, B.yr, -B.zr], [x, B.yr, B.zr], [x, B.yt, B.z]]);
  }
  s.poly([[B.x1 - 0.05, B.yt, -B.z], [B.x1 - 0.05, B.yr, -B.zr], [B.x1 - 0.05, B.yr, B.zr], [B.x1 - 0.05, B.yt, B.z]]);
  // Front face: bottom edge, windshield (split), bumper, lamps, grille.
  s.seg([B.x1, B.yb, -B.z], [B.x1, B.yb, B.z]);
  s.rectYZ(B.x1, 1.0, 1.72, -0.62, 0.62);
  s.seg([B.x1, 1.0, 0], [B.x1, 1.72, 0]);
  s.seg([B.x1, 0.5, -B.z], [B.x1, 0.5, B.z]);
  s.rectYZ(B.x1, 0.58, 0.7, -0.62, -0.42);
  s.rectYZ(B.x1, 0.58, 0.7, 0.42, 0.62);
  s.seg([B.x1, 0.8, -0.3], [B.x1, 0.8, 0.3]);
  s.seg([B.x1, 0.88, -0.3], [B.x1, 0.88, 0.3]);
  // Rear face.
  s.seg([B.x0, B.yb, -B.z], [B.x0, B.yb, B.z]);
  s.rectYZ(B.x0, 1.15, 1.62, -0.55, 0.55);
  s.seg([B.x0, 0.5, -B.z], [B.x0, 0.5, B.z]);
  s.rectYZ(B.x0, 0.6, 0.9, -0.66, -0.58);
  s.rectYZ(B.x0, 0.6, 0.9, 0.58, 0.66);
  // Wheels: outer + inner rim, hub, four tread ties.
  for (const ax of [B.axleF, B.axleR]) {
    for (const side of [-1, 1] as const) {
      const zo = side * (B.z + 0.02);
      const zi = side * (B.z - 0.2);
      s.arc([ax, B.wheelR, zo], B.wheelR, "xy");
      s.arc([ax, B.wheelR, zi], B.wheelR, "xy", 0, Math.PI * 2, 18);
      s.arc([ax, B.wheelR, zo], 0.13, "xy", 0, Math.PI * 2, 12);
      for (let k = 0; k < 4; k += 1) {
        const t = (k * Math.PI) / 2 + Math.PI / 4;
        const px = ax + Math.cos(t) * B.wheelR;
        const py = B.wheelR + Math.sin(t) * B.wheelR;
        s.seg([px, py, zo], [px, py, zi]);
      }
    }
  }
  // Interior: dashboard, steering wheel, driver seat, passenger rows.
  s.box([2.6, 0.85, -0.62], [2.95, 1.0, 0.62]);
  s.arc([2.45, 1.15, -0.35], 0.16, "yz", 0, Math.PI * 2, 18);
  s.seg([2.45, 1.15, -0.35], [2.6, 0.95, -0.35]);
  s.rectYZ(2.05, 0.55, 1.25, -0.55, -0.15);
  s.poly([[2.05, 0.55, -0.55], [2.4, 0.55, -0.55], [2.4, 0.55, -0.15], [2.05, 0.55, -0.15]]);
  for (let x = 1.5; x > -2.7; x -= 0.5) {
    for (const [z0, z1] of [[-0.62, -0.12], [0.12, 0.62]] as const) {
      s.rectYZ(x, 0.5, 1.1, z0, z1);
      s.seg([x, 0.62, z0], [x + 0.3, 0.62, z0]);
      s.seg([x, 0.62, z1], [x + 0.3, 0.62, z1]);
    }
  }
  return s.geometry();
}

/** Floor grid under the bus — the same LineBasicMaterial program. */
export function buildGrid(half = 14, step = 0.7): THREE.BufferGeometry {
  const s = new Segs();
  for (let v = -half; v <= half + 1e-6; v += step) {
    s.seg([v, 0, -half], [v, 0, half]);
    s.seg([-half, 0, v], [half, 0, v]);
  }
  return s.geometry();
}

/* ── Parts ─────────────────────────────────────────────────────────────
   One id per FLEET_TOUR callout `part`. Each part is its own accent
   geometry (the device, a marker ring, and the leader up to its label),
   plus the anchor the leader starts from and the label's lift. */

export interface PartDef {
  readonly anchor: V3;
  /** Leader height above the anchor; the label's foot sits there. */
  readonly lift: number;
  readonly draw: (s: Segs) => void;
}

const B = BUS;

export const PARTS: Record<string, PartDef> = {
  "roof-antenna": {
    anchor: [2.42, B.yr + 0.1, 0],
    lift: 0.55,
    draw: (s) => {
      s.box([2.25, B.yr, -0.15], [2.6, B.yr + 0.07, 0.15]);
      s.seg([2.42, B.yr + 0.07, 0], [2.42, B.yr + 0.32, 0]);
      s.arc([2.42, B.yr + 0.36, 0], 0.08, "xy", Math.PI * 0.15, Math.PI * 0.85, 8);
      s.arc([2.42, B.yr + 0.36, 0], 0.15, "xy", Math.PI * 0.15, Math.PI * 0.85, 10);
    },
  },
  "dash-unit": {
    anchor: [2.78, 1.03, 0.08],
    lift: 0.55,
    draw: (s) => {
      s.box([2.7, 1.0, 0.0], [2.86, 1.06, 0.16]);
    },
  },
  "can-port": {
    anchor: [2.85, 0.66, -0.24],
    lift: 0.5,
    draw: (s) => {
      s.box([2.8, 0.62, -0.3], [2.9, 0.7, -0.18]);
      s.poly([[2.85, 0.7, -0.24], [2.8, 0.85, -0.1], [2.78, 1.0, 0.05]]);
    },
  },
  "cabin-camera": {
    anchor: [2.92, 1.66, -0.185],
    lift: 0.45,
    draw: (s) => {
      s.box([2.88, 1.62, -0.25], [2.96, 1.7, -0.12]);
      const eye: V3 = [2.88, 1.66, -0.185];
      const c: V3 = [2.15, 1.35, -0.35];
      const corners: V3[] = [
        [c[0], c[1] - 0.18, c[2] - 0.18],
        [c[0], c[1] - 0.18, c[2] + 0.18],
        [c[0], c[1] + 0.18, c[2] + 0.18],
        [c[0], c[1] + 0.18, c[2] - 0.18],
      ];
      for (const k of corners) s.seg(eye, k);
      s.poly(corners, true);
    },
  },
  "road-camera": {
    anchor: [2.94, 1.66, 0.14],
    lift: 0.45,
    draw: (s) => {
      s.box([2.9, 1.62, 0.08], [2.98, 1.7, 0.2]);
      const eye: V3 = [2.98, 1.66, 0.14];
      const corners: V3[] = [
        [4.6, 1.0, -0.6],
        [4.6, 1.0, 0.9],
        [4.6, 1.9, 0.9],
        [4.6, 1.9, -0.6],
      ];
      for (const k of corners) s.seg(eye, k);
      s.poly(corners, true);
    },
  },
  "rfid-reader": {
    anchor: [2.67, 1.06, -0.56],
    lift: 0.5,
    draw: (s) => {
      s.box([2.62, 1.0, -0.62], [2.72, 1.12, -0.5]);
      s.arc([2.67, 1.16, -0.56], 0.06, "xz", 0, Math.PI * 2, 12);
      s.arc([2.67, 1.2, -0.56], 0.1, "xz", 0, Math.PI * 2, 14);
    },
  },
  "door-front": {
    anchor: [2.48, 1.73, B.z],
    lift: 0.5,
    draw: (s) => {
      s.rectXY(B.z + 0.005, B.door.x0, B.door.x1, B.door.y0, B.door.y1);
      s.seg([2.48, B.door.y0, B.z + 0.005], [2.48, B.door.y1, B.z + 0.005]);
      s.box([2.42, 1.7, B.z], [2.54, 1.76, B.z + 0.03]);
    },
  },
  "seat-row": {
    anchor: [0.5, 1.1, 0.37],
    lift: 0.95,
    draw: (s) => {
      for (const [z0, z1] of [[-0.62, -0.12], [0.12, 0.62]] as const) {
        s.rectYZ(0.5, 0.5, 1.1, z0, z1);
        s.seg([0.5, 1.05, z0 + 0.04], [0.5, 0.62, z1 - 0.04]);
      }
    },
  },
  "panic-button": {
    anchor: [2.55, 0.8, -0.58],
    lift: 0.75,
    draw: (s) => {
      s.box([2.5, 0.74, -0.62], [2.6, 0.86, -0.56]);
      s.arc([2.55, 0.8, -0.555], 0.035, "xy", 0, Math.PI * 2, 10);
    },
  },
  immobilizer: {
    anchor: [2.67, 0.46, 0.27],
    lift: 0.55,
    draw: (s) => {
      s.box([2.55, 0.4, 0.15], [2.8, 0.52, 0.4]);
      s.poly([[2.67, 0.52, 0.27], [2.7, 0.75, 0.18], [2.78, 1.0, 0.08]]);
    },
  },
  "whole-bus": {
    anchor: [0, B.yr + 0.25, 0],
    lift: 0.6,
    draw: (s) => {
      s.arc([0, 0.01, 0], 1.35, "xz", 0, Math.PI * 2, 64, 3.7);
      for (const r of [0.25, 0.45, 0.65]) {
        s.arc([0, B.yr + 0.2, 0], r, "xy", Math.PI / 6, (Math.PI * 5) / 6, 14);
      }
    },
  },
};

/** One part's accent geometry: the device, a marker ring at the anchor
 *  (facing the lens side, +Z) and the leader up to the label's foot. */
export function buildPart(id: string): THREE.BufferGeometry | null {
  const def = PARTS[id];
  if (def === undefined) return null;
  const s = new Segs();
  def.draw(s);
  const [ax, ay, az] = def.anchor;
  if (id !== "whole-bus") s.arc([ax, ay, az], 0.1, "xy", 0, Math.PI * 2, 16);
  s.seg([ax, ay, az], [ax, ay + def.lift, az]);
  return s.geometry();
}

/* ── Camera poses ──────────────────────────────────────────────────────
   One per stop, bus-local, authored for RTL (Stage mirrors X for LTR,
   and the bus mirrors with it). `look` is what Stage's strict-zoning
   truck lands at the model slot, so it is aimed at the narrated part. */

export interface FleetPose {
  readonly pos: V3;
  readonly look: V3;
}

export const FLEET_POSES: readonly FleetPose[] = [
  { pos: [3.4, 3.4, 7.4], look: [1.4, 1.4, 0] }, // gps — front half + roof
  { pos: [4.9, 1.7, 4.6], look: [2.8, 0.85, 0] }, // canbus — under the dash
  { pos: [5.4, 2.5, 4.9], look: [2.6, 1.4, -0.2] }, // dms — cab, camera ↔ driver
  { pos: [6.0, 2.2, 4.8], look: [3.5, 1.5, 0.1] }, // adas — windshield, road ahead
  { pos: [4.3, 2.1, 3.9], look: [2.6, 1.0, -0.4] }, // driver id — dash, driver side
  { pos: [2.2, 2.0, 6.4], look: [1.5, 1.1, 0.4] }, // doors — curb side
  { pos: [4.6, 1.6, 4.3], look: [2.65, 0.75, -0.1] }, // safety — dash + engine bay
  { pos: [1.0, 4.6, 10.0], look: [0, 1.0, 0] }, // app — whole bus
];

/** Phones frame wider: the same aim, pulled back along the view line. */
const PHONE_PULL = 1.3;

function smooth(a: number, b: number, t: number): number {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

/** Stop-space position → the camera pose (WORLD, RTL-authored). Holds on
 *  each stop's centre and travels only across the middle of each
 *  boundary, so the card swap and the camera move coincide. */
export function fleetCameraPose(stop: number, phone: boolean, pos: THREE.Vector3, look: THREE.Vector3): void {
  const f = Math.min(FLEET_POSES.length - 1, Math.max(0, stop - 0.5));
  const i0 = Math.floor(f);
  const i1 = Math.min(FLEET_POSES.length - 1, i0 + 1);
  const b = smooth(0.3, 0.7, f - i0);
  const p0 = FLEET_POSES[i0];
  const p1 = FLEET_POSES[i1];
  if (p0 === undefined || p1 === undefined) return;
  look.set(
    p0.look[0] + (p1.look[0] - p0.look[0]) * b,
    p0.look[1] + (p1.look[1] - p0.look[1]) * b,
    p0.look[2] + (p1.look[2] - p0.look[2]) * b,
  );
  pos.set(
    p0.pos[0] + (p1.pos[0] - p0.pos[0]) * b,
    p0.pos[1] + (p1.pos[1] - p0.pos[1]) * b,
    p0.pos[2] + (p1.pos[2] - p0.pos[2]) * b,
  );
  if (phone) pos.sub(look).multiplyScalar(PHONE_PULL).add(look);
  pos.x += BUS_ORIGIN[0];
  pos.y += BUS_ORIGIN[1];
  pos.z += BUS_ORIGIN[2];
  look.x += BUS_ORIGIN[0];
  look.y += BUS_ORIGIN[1];
  look.z += BUS_ORIGIN[2];
}

/** Weight of stop `i` at stop-space position `s`: 1 across the middle of
 *  the stop, crossfading over ±0.2 around each boundary. The first and
 *  last stops hold through the runway's ends. */
export function stopWeight(s: number, i: number): number {
  const c = Math.min(FLEET_POSES.length - 0.5, Math.max(0.5, s));
  const d = Math.abs(c - (i + 0.5));
  return Math.min(1, Math.max(0, 1 - (d - 0.3) / 0.2));
}
