/**
 * Leak mode from further away. A faint leak is the same everywhere you point from one spot; what changes is how loud it is
 * from place to place: twice as far, a quarter of the power. So every reading is kept with the place it was heard at, and
 * the spot in the room that explains all of them best is where the arrow points. Many weak readings together say what no
 * single one can.
 */
import type { Vec } from './spatial';

type Cell = { n: number; e: number; p: Vec; f: Vec; t: number };
export type Estimate = {
  at: Vec;
  /** Metres: how far around `at` the leak could just as well be, sideways as seen from the phone. */
  spread: number;
  /** The direction in which that is least certain, and by how much. */
  axis: Vec;
  along: number;
  /** Uncertainty as a matrix (xx xy xz yy yz zz), m². */
  cov: number[];
  /** How much better this explains the readings than "no leak, just a bit more noise everywhere". Above 6 it means something. */
  proof: number;
};

/** Places closer together than this are one, metres. */
const CELL = 0.04;
const MAX = 70;
/** Readings older than this no longer count, ms. */
const OLD = 45000;
/** Readings that overlap in time: about this many in a row are worth one. */
const SAME = 3.5;
/** Echoes and pipes in the way: the sound field is this uneven. */
const UNEVEN = 0.3;
/** How far beside the camera's line the leak usually is, metres. */
const AIMED = 0.15;

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** How uncertain the place is in direction n (length 1), metres. */
export const sigma = (e: Estimate, n: Vec): number =>
  Math.sqrt(Math.max(0, e.cov[0] * n[0] ** 2 + e.cov[3] * n[1] ** 2 + e.cov[5] * n[2] ** 2 + 2 * (e.cov[1] * n[0] * n[1] + e.cov[2] * n[0] * n[2] + e.cov[4] * n[1] * n[2])));

export class LeakField {
  private cells = new Map<string, Cell>();

  clear() {
    this.cells.clear();
  }

  get size() {
    return this.cells.size;
  }

  /** p: where the phone was, f: where the camera looked, over: dB above zero, t: ms. */
  add(p: Vec, f: Vec, over: number, t: number) {
    if (!p.every(Number.isFinite) || !f.every(Number.isFinite) || !Number.isFinite(over)) return;
    const e = 10 ** (Math.min(over, 60) / 10) - 1;
    const key = p.map((v) => Math.round(v / CELL)).join();
    const c = this.cells.get(key);
    if (!c) this.cells.set(key, { n: 1, e, p: [...p], f: [...f], t });
    else {
      // about the last 4 seconds spent there
      c.n = Math.min(c.n + 1, 50);
      const k = 1 / c.n;
      // a sleeve or a finger on the phone only ever adds noise: what sticks out upwards counts little
      const room = 0.08 * (1 + Math.max(0, c.e));
      c.e += (e - c.e > room ? room : e - c.e) * k;
      for (let i = 0; i < 3; i++) {
        c.p[i] += (p[i] - c.p[i]) * k;
        c.f[i] += (f[i] - c.f[i]) * k;
      }
      c.t = t;
    }
    if (this.cells.size > MAX) {
      let old = '', when = Infinity;
      for (const [k, d] of this.cells)
        if (d.t < when) {
          when = d.t;
          old = k;
        }
      this.cells.delete(old);
    }
  }

  /** noise: how much one reading wanders, dB. */
  find(noise: number, t: number): Estimate | null {
    const cs: Cell[] = [];
    let top: Cell | null = null;
    for (const [k, c] of this.cells) {
      if (t - c.t > OLD) this.cells.delete(k);
      else {
        cs.push(c);
        if (c.n >= 3 && (!top || c.e > top.e)) top = c;
      }
    }
    if (!top || cs.length < 5) return null;
    const one = 0.23 * noise;
    // certainty of each place: random wander, slow drift, and that the inverse square law is only roughly true indoors
    const w = cs.map((c) => 1 / ((one * (1 + Math.max(0, c.e))) ** 2 / Math.max(1, c.n / SAME) + 0.012 ** 2 + (UNEVEN * Math.max(0, c.e)) ** 2));
    const N = cs.length;
    let S = 0, Sy = 0, Syy = 0;
    for (let i = 0; i < N; i++) {
      S += w[i];
      Sy += w[i] * cs[i].e;
      Syy += w[i] * cs[i].e * cs[i].e;
    }
    // the zero itself may be off by a little everywhere: ±4 % power
    const loose = 1 / 0.04 ** 2;
    const none = Syy - (Sy * Sy) / (S + loose);

    // how badly a leak at (x, y, z) fits; its strength and the offset are worked out exactly
    const fit = (x: number, y: number, z: number): number => {
      let Sm = 0, Smm = 0, Smy = 0;
      for (let i = 0; i < N; i++) {
        const c = cs[i];
        const dx = x - c.p[0], dy = y - c.p[1], dz = z - c.p[2];
        const rr = dx * dx + dy * dy + dz * dz + 0.0004;
        const ahead = (dx * c.f[0] + dy * c.f[1] + dz * c.f[2]) / Math.sqrt(rr);
        // the microphone sits next to the cameras: a little deafer to the sides, a lot to the back
        const m = (ahead > 0 ? 0.8 + 0.2 * ahead : 0.8 + 0.5 * ahead) / rr;
        Sm += w[i] * m;
        Smm += w[i] * m * m;
        Smy += w[i] * m * cs[i].e;
      }
      const a = S + loose;
      const det = Smm * a - Sm * Sm;
      const gain = det > 0 ? (Smy * a - Sm * Sy) / det : 0;
      if (!(gain > 0)) return none;
      const b = (Sy - gain * Sm) / a;
      return Syy - gain * Smy - b * Sy;
    };

    // coarse to fine around the loudest place, only in front of it
    const f0 = top.f, l0 = Math.hypot(...f0) || 1;
    const c0: Vec = [top.p[0] + (f0[0] / l0) * 0.12, top.p[1] + (f0[1] / l0) * 0.12, top.p[2] + (f0[2] / l0) * 0.12];
    // People point the phone at the pipes. Going along a pipe in one line says nothing about above or below, so by
    // itself, and only weakly, the leak is taken to be about where the camera looked when it was loudest.
    const usual = (p: Vec): number => {
      const d: Vec = [p[0] - top!.p[0], p[1] - top!.p[1], p[2] - top!.p[2]];
      const along = dot(d, f0) / l0;
      return along < 0 ? Infinity : (dot(d, d) - along * along) / AIMED ** 2;
    };
    const seen: { p: Vec; v: number; u: number }[] = [];
    let least = Infinity;
    for (let i = -4; i <= 4; i++)
      for (let j = -4; j <= 4; j++)
        for (let k = -4; k <= 4; k++) {
          const p: Vec = [c0[0] + i * 0.1, c0[1] + j * 0.1, c0[2] + k * 0.1];
          const u = usual(p);
          if (u === Infinity) continue;
          const v = fit(p[0], p[1], p[2]);
          seen.push({ p, v, u });
          if (v < least) least = v;
        }
    // when even the best explanation leaves more than chance does, everything is that much less certain
    let doubt = Math.max(1, least / Math.max(1, N - 4));
    let best = Infinity, at: Vec = c0;
    for (const q of seen) {
      const v = q.v / doubt + q.u;
      if (v < best) {
        best = v;
        at = q.p;
      }
    }
    for (const step of [0.05, 0.02]) {
      const mid = at;
      for (let i = -2; i <= 2; i++)
        for (let j = -2; j <= 2; j++)
          for (let k = -2; k <= 2; k++) {
            const p: Vec = [mid[0] + i * step, mid[1] + j * step, mid[2] + k * step];
            const u = usual(p);
            if (u === Infinity) continue;
            const w0 = fit(p[0], p[1], p[2]);
            if (w0 < least) least = w0;
            const v = w0 / doubt + u;
            if (v < best) {
              best = v;
              at = p;
            }
          }
    }
    doubt = Math.max(1, least / Math.max(1, N - 4));
    // the middle of everything that fits about as well
    let sum = 0;
    const mean: Vec = [0, 0, 0];
    for (const q of seen) {
      const k = Math.exp(-0.5 * (q.v / doubt + q.u - best));
      sum += k;
      for (let i = 0; i < 3; i++) mean[i] += k * q.p[i];
    }
    let spread = 0, axis: Vec = [0, 0, 1], along1 = 0, cov = [0, 0, 0, 0, 0, 0];
    if (sum > 0.05) {
      for (let i = 0; i < 3; i++) mean[i] /= sum;
      const C = [0, 0, 0, 0, 0, 0]; // xx xy xz yy yz zz, sideways only
      for (const q of seen) {
        const d: Vec = [q.p[0] - mean[0], q.p[1] - mean[1], q.p[2] - mean[2]];
        const along = dot(d, f0) / l0;
        for (let i = 0; i < 3; i++) d[i] -= (along * f0[i]) / l0;
        const k = Math.exp(-0.5 * (q.v / doubt + q.u - best)) / sum;
        C[0] += k * d[0] * d[0];
        C[1] += k * d[0] * d[1];
        C[2] += k * d[0] * d[2];
        C[3] += k * d[1] * d[1];
        C[4] += k * d[1] * d[2];
        C[5] += k * d[2] * d[2];
      }
      cov = C;
      spread = Math.sqrt(C[0] + C[3] + C[5]);
      let a: Vec = [0.31, 0.52, 0.8];
      for (let n = 0; n < 12; n++) {
        const b: Vec = [C[0] * a[0] + C[1] * a[1] + C[2] * a[2], C[1] * a[0] + C[3] * a[1] + C[4] * a[2], C[2] * a[0] + C[4] * a[1] + C[5] * a[2]];
        const l = Math.hypot(...b);
        if (!(l > 1e-9)) break;
        a = [b[0] / l, b[1] / l, b[2] / l];
        along1 = l;
      }
      axis = a;
      along1 = Math.sqrt(along1);
      if (spread > 0.08) at = mean;
    }
    return { at, spread: Math.max(spread, 0.03), axis, along: along1, cov, proof: (none - least) / doubt };
  }
}
