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

/** All 24 rotations that only swap and flip axes. */
export const AXIS_ROTATIONS: Mat3[] = (() => {
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const out: Mat3[] = [];
  for (const p of perms)
    for (let s = 0; s < 8; s++) {
      const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (let r = 0; r < 3; r++) m[r * 3 + p[r]] = s & (1 << r) ? -1 : 1;
      if (det(m) > 0) out.push(m);
    }
  return out;
})();

/**
 * Calibration from two claps: one straight in front of the camera, one to the right.
 * Picks the axis rotation that sends them to (0,0,−1) and (1,0,0) in the device frame.
 */
export function calibrate(front: Vec, right: Vec): Mat3 {
  let best = DEFAULT_MAP, score = -Infinity;
  for (const m of AXIS_ROTATIONS) {
    const s = -apply(m, front)[2] + apply(m, right)[0];
    if (s > score) {
      score = s;
      best = m;
    }
  }
  return best;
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

/** Keeps the source's direction in the room: follows fast when the sound is clear, holds when not. */
export class SpatialTracker {
  target: Vec | null = null;
  strength = 0;
  private lastClear = 0;

  update(v: Vec, weight: number, now: number) {
    if (weight < 0.12) {
      this.strength *= 0.97;
      if (now - this.lastClear > 4000) this.target = null;
      return;
    }
    this.lastClear = now;
    this.strength += (weight - this.strength) * 0.3;
    if (!this.target) {
      this.target = normalize(v);
      return;
    }
    const a = Math.min(0.45, 0.35 * weight);
    const t = this.target;
    this.target = normalize([t[0] * (1 - a) + v[0] * a, t[1] * (1 - a) + v[1] * a, t[2] * (1 - a) + v[2] * a]);
  }

  reset() {
    this.target = null;
    this.strength = 0;
  }
}

/** Catches a clap (short loud sound) and averages its direction, for calibration. */
export class ClapCatcher {
  private base = -70;
  private collecting: { sum: Vec; weight: number; count: number } | null = null;
  private cooldownUntil = 0;

  /** Returns the clap's direction (mic frame) when one is complete, else null. */
  feed(level: number, v: Vec, directness: number, now: number): Vec | null {
    if (this.collecting) {
      const w = Math.pow(10, level / 10) * Math.max(0.1, directness);
      const c = this.collecting;
      c.sum = [c.sum[0] + v[0] * w, c.sum[1] + v[1] * w, c.sum[2] + v[2] * w];
      c.weight += w;
      c.count++;
      if (c.count >= 5) {
        this.collecting = null;
        this.cooldownUntil = now + 800;
        return len(c.sum) > 0 ? normalize(c.sum) : null;
      }
      return null;
    }
    if (now > this.cooldownUntil && level > this.base + 12 && directness > 0.3) {
      const w = Math.pow(10, level / 10) * directness;
      this.collecting = { sum: [v[0] * w, v[1] * w, v[2] * w], weight: w, count: 1 };
      return null;
    }
    // background level: follows quiet moments, ignores loud ones
    this.base += (level - this.base) * (level < this.base + 3 ? 0.05 : 0.005);
    return null;
  }
}

export const mapToString = (m: Mat3) => m.join(',');
export function mapFromString(s: string | null): Mat3 | null {
  if (!s) return null;
  const m = s.split(',').map(Number);
  return m.length === 9 && m.every((x) => Number.isFinite(x)) ? m : null;
}
