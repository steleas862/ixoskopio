/**
 * 3D direction from all microphones (4-channel spatial audio), placed on the camera image.
 *
 * Frames:
 *  - mic frame (what the iPhone gives): x front, y left, z up
 *  - device frame: x = screen right, y = screen up, z = out of the screen (towards you); the camera looks along −z
 *  - room frame: fixed in the room (from the gyroscope), z up
 */

export type Vec = [number, number, number];
/** 3×3 matrix, row-major. */
export type Mat3 = number[];

export type PoseVectors = {
  rx: number; ry: number; rz: number; // screen right, in the room frame
  ux: number; uy: number; uz: number; // screen up
  fx: number; fy: number; fz: number; // back camera
};

const D = Math.PI / 180;

export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = (a: Vec) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Vec): Vec => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const apply = (m: Mat3, v: Vec): Vec => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
const det = (m: Mat3) =>
  m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);

/**
 * Best guess before calibration: the microphones' "front" is where the back camera looks,
 * "left" is the left of the picture and "up" is the top of the screen.
 * device = (−left, up, −front)
 */
export const DEFAULT_MAP: Mat3 = [0, -1, 0, 0, 0, 1, -1, 0, 0];

/** Room direction → the phone's own axes (x screen right, y screen up, z towards you). */
export function roomToDevice(v: Vec, p: PoseVectors): Vec {
  const c = roomToCamera(v, p);
  return [c.right, c.up, -c.forward];
}

export function deviceToRoom(d: Vec, p: PoseVectors): Vec {
  // device z points out of the screen = minus the camera direction
  return [
    d[0] * p.rx + d[1] * p.ux - d[2] * p.fx,
    d[0] * p.ry + d[1] * p.uy - d[2] * p.fy,
    d[0] * p.rz + d[1] * p.uz - d[2] * p.fz,
  ];
}

/** Room direction → (right, up, forward) components relative to the camera. */
export function roomToCamera(v: Vec, p: PoseVectors) {
  return {
    right: v[0] * p.rx + v[1] * p.ry + v[2] * p.rz,
    up: v[0] * p.ux + v[1] * p.uy + v[2] * p.uz,
    forward: v[0] * p.fx + v[1] * p.fy + v[2] * p.fz,
  };
}

export const headingOf = (v: Vec) => {
  const h = Math.atan2(v[0], v[1]) / D;
  return h < 0 ? h + 360 : h;
};
export const elevationOf = (v: Vec) => Math.asin(Math.max(-1, Math.min(1, v[2]))) / D;

export type Placement = {
  /** On the camera image (screen points), when in view. */
  x: number;
  y: number;
  inView: boolean;
  /** Degrees between where the camera points and the source. */
  off: number;
  /** Turn needed, degrees: − left / + right, − down / + up. */
  turn: number;
  tilt: number;
  /** Direction to the source on the screen plane, for edge arrows (x right, y down). */
  dirX: number;
  dirY: number;
};

/**
 * Where a room-frame direction lands on the screen.
 * @param f focal length in screen points; cx, cy screen centre; w, h screen size
 */
export function place(t: Vec, p: PoseVectors, f: number, cx: number, cy: number, w: number, h: number): Placement {
  const c = roomToCamera(t, p);
  const off = Math.acos(Math.max(-1, Math.min(1, c.forward))) / D;
  let x = cx, y = cy, inView = false;
  if (c.forward > 0.15) {
    x = cx + (f * c.right) / c.forward;
    y = cy - (f * c.up) / c.forward;
    inView = x > 24 && x < w - 24 && y > 24 && y < h - 24;
  }
  const m = Math.hypot(c.right, c.up) || 1;
  return {
    x,
    y,
    inView,
    off,
    turn: Math.atan2(c.right, c.forward) / D,
    tilt: Math.atan2(c.up, Math.hypot(c.right, c.forward)) / D,
    dirX: c.right / m,
    dirY: -c.up / m,
  };
}

/** The point in the room found by listening from several places. */
export type Spot = { x: number; y: number; z: number; along: number; side: number; places: number; base: number; distance: number };

/** Is the point good enough to follow? Needs a few places, not all from the same spot, and a small sideways error. */
export const spotIsGood = (s: Spot | null | undefined): s is Spot =>
  !!s && s.places >= 3 && s.base >= 0.5 && s.side < 0.4 * Math.max(0.5, s.distance);

/** Sides of the phone: front = back camera, back = screen. */
export type Side = 'front' | 'back' | 'top' | 'bottom' | 'left' | 'right';
const sideOf = (p: Vec): Side => {
  const a = p.map(Math.abs);
  if (a[2] >= a[0] && a[2] >= a[1]) return p[2] < 0 ? 'front' : 'back';
  if (a[1] >= a[0]) return p[1] > 0 ? 'top' : 'bottom';
  return p[0] > 0 ? 'right' : 'left';
};

/** Which directions (seen from the phone) a source has been heard from, for teaching the app its microphones. */
export class Coverage {
  readonly points: Vec[] = Array.from({ length: 60 }, (_, i) => {
    const z = 1 - (2 * (i + 0.5)) / 60, r = Math.sqrt(1 - z * z), a = Math.PI * (3 - Math.sqrt(5)) * i;
    return [r * Math.cos(a), r * Math.sin(a), z] as Vec;
  });
  readonly heard = new Set<number>();
  now = -1;

  add(d: Vec) {
    let best = -2;
    this.points.forEach((p, i) => {
      const c = dot(p, d);
      if (c > best) {
        best = c;
        this.now = i;
      }
    });
    this.heard.add(this.now);
  }

  get share() {
    return this.heard.size / this.points.length;
  }

  private asked: Side | null = null;

  /** The side of the phone to turn towards the loudspeaker next: where most directions are missing. */
  next(): Side | null {
    const missing: Record<Side, number> = { front: 0, back: 0, top: 0, bottom: 0, left: 0, right: 0 };
    this.points.forEach((p, i) => {
      if (!this.heard.has(i)) missing[sideOf(p)]++;
    });
    // finish the side it asked for before moving to another one
    if (this.asked && missing[this.asked] > 1) return this.asked;
    const best = (Object.keys(missing) as Side[]).reduce((a, b) => (missing[b] > missing[a] ? b : a));
    this.asked = missing[best] > 0 ? best : null;
    return this.asked;
  }

  /** Flat map of a point for drawing: x −1 (left) … 1 (right) around the phone, 0 = in front of the camera; y −1 (below) … 1 (above). */
  static flat(p: Vec): [number, number] {
    return [Math.atan2(p[0], -p[2]) / Math.PI, Math.asin(Math.max(-1, Math.min(1, p[1]))) / (Math.PI / 2)];
  }
}

/** One sound source as the native side reports it. */
export type Source = {
  x: number; y: number; z: number;
  /** The real source is most likely within this many degrees. */
  spread: number;
  /** 0…1: how much of what is heard comes from here. */
  strength: number;
  /** Seconds since it was last heard. */
  age: number;
  id: number;
  /** Metres to the surface there (LiDAR), when known. */
  distance?: number;
};

/** Which source the big marker follows: sticks to the current one unless another is clearly stronger. */
export function pickMain(list: Source[], currentId: number | null): Source | null {
  const good = list.filter((q) => q.strength > 0.15 || q.age < 30);
  if (!good.length) return null;
  const top = good.reduce((a, b) => (b.strength > a.strength ? b : a));
  const cur = good.find((q) => q.id === currentId);
  return cur && top.strength < cur.strength * 1.4 + 0.05 ? cur : top;
}

/** Focal length in screen points for a picture that fills the screen (aspect fill), phone upright. */
export function focalLength(longFovDeg: number, aspect: number, w: number, h: number) {
  const longSide = Math.max(h, w * aspect);
  return longSide / 2 / Math.tan((longFovDeg / 2) * D);
}
