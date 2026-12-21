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

/** The 48 ways the microphones' axes can be swapped or flipped (24 plain, 24 mirrored). */
export const AXIS_CHOICES: Mat3[] = (() => {
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const out: Mat3[] = [];
  for (const p of perms)
    for (let k = 0; k < 8; k++) {
      const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (let row = 0; row < 3; row++) m[row * 3 + p[row]] = k & (1 << row) ? -1 : 1;
      out.push(m);
    }
  return out;
})();

export type Pair = { mic: Vec; phone: Vec };

const angle = (a: Vec, b: Vec) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / D;

/**
 * Microphone axes → phone axes, from readings of one source whose direction is known.
 *
 * Only picks which axis is which. A free rotation was tried in simulated rooms and came out 9–28° wrong,
 * because echoes pull every reading the same way; the axes themselves are made square by the iPhone.
 * `error`: typical leftover error in degrees. `sure`: how much better than the second best choice (0 = tie).
 */
export function solveAxes(pairs: Pair[]): { axes: Mat3; error: number; sure: number } {
  // readings far off are echoes: they count for little
  const score = (m: Mat3) => pairs.reduce((a, p) => a + 1 / (1 + (angle(apply(m, p.mic), p.phone) / 25) ** 2), 0) / pairs.length;
  const ranked = AXIS_CHOICES.map((m) => ({ m, q: score(m) })).sort((a, b) => b.q - a.q);
  const axes = ranked[0].m;
  const errs = pairs.map((p) => angle(apply(axes, p.mic), p.phone)).sort((a, b) => a - b);
  return { axes, error: errs[Math.floor(errs.length / 2)] ?? 180, sure: ranked[0].q - ranked[1].q };
}

/**
 * Calibration by aiming: point the crosshair at something that makes sound, press, then turn and tilt the phone
 * slowly while the sound plays. The source stays put in the room, so the gyroscope says where it should be heard.
 */
export class AimCalibration {
  private target: Vec;
  private pairs: Pair[] = [];

  constructor(aim: Vec) {
    this.target = normalize(aim);
  }

  add(mic: Vec, weight: number, p: PoseVectors) {
    if (weight <= 0 || len(mic) < 0.5) return;
    this.pairs.push({ mic: normalize(mic), phone: roomToDevice(this.target, p) });
  }

  /** 0…1: enough readings, and turned far enough in different directions? */
  get progress() {
    const n = this.pairs.length;
    if (!n) return 0;
    const mean = [0, 1, 2].map((i) => this.pairs.reduce((a, p) => a + p.phone[i], 0) / n) as Vec;
    const spread = 1 - dot(mean, mean); // 0 = never moved
    // both turning and tilting: the smaller of the two spreads on the screen plane
    const ex = this.pairs.reduce((a, p) => a + (p.phone[0] - mean[0]) ** 2, 0) / n;
    const ey = this.pairs.reduce((a, p) => a + (p.phone[1] - mean[1]) ** 2, 0) / n;
    return Math.min(1, n / 120, spread / 0.1, Math.min(ex, ey) / 0.03);
  }

  solve() {
    return solveAxes(this.pairs);
  }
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

export const mapToString = (m: Mat3) => m.join(',');
export function mapFromString(s: string | null): Mat3 | null {
  if (!s) return null;
  const m = s.split(',').map(Number);
  return m.length === 9 && m.every((x) => Number.isFinite(x)) ? m : null;
}
