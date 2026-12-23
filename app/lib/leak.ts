/**
 * Leak mode: how strong the hiss is at every spot the phone has pointed at, as coloured dots in the room.
 * The hiss level itself comes from IxHiss.c (dB above the zero taken away from the pipes).
 */
import type { Vec } from './spatial';

export type HeatDot = { p: Vec; over: number };

/** Room cell size, metres. */
const CELL = 0.06;
const MAX_CELLS = 600;

export class LeakMap {
  private cells = new Map<string, HeatDot>();
  best: HeatDot | null = null;

  clear() {
    this.cells.clear();
    this.best = null;
  }

  get size() {
    return this.cells.size;
  }

  /** The phone pointed at p and heard `over` dB above zero. The loudest reading per cell is kept. */
  add(p: Vec, over: number) {
    if (!p.every(Number.isFinite) || !Number.isFinite(over)) return;
    const key = p.map((v) => Math.round(v / CELL)).join(',');
    const had = this.cells.get(key);
    if (had && had.over >= over) return;
    const dot = { p, over };
    this.cells.set(key, dot);
    if (!this.best || over > this.best.over) this.best = dot;
    if (this.cells.size > MAX_CELLS) {
      let low = '', least = Infinity;
      for (const [k, d] of this.cells)
        if (d.over < least) {
          least = d.over;
          low = k;
        }
      this.cells.delete(low);
    }
  }

  all(): IterableIterator<HeatDot> {
    return this.cells.values();
  }

  /** Strongest first. */
  top(n: number): HeatDot[] {
    return [...this.cells.values()].sort((a, b) => b.over - a.over).slice(0, n);
  }
}

/** 2 = among the loudest, 1 = close to it, 0 = weaker. A faint leak has less between loud and quiet, so the steps shrink with it. */
export const heatOf = (over: number, best: number): 0 | 1 | 2 => (over >= best - Math.min(2, 0.3 * best) ? 2 : over >= best - Math.min(6, 0.6 * best) ? 1 : 0);

/** Is the hiss growing (+1), fading (−1) or steady (0)? Compares now with about a second ago. */
export class Trend {
  private past: { t: number; v: number }[] = [];
  add(t: number, v: number): -1 | 0 | 1 {
    this.past.push({ t, v });
    while (this.past.length && t - this.past[0].t > 1200) this.past.shift();
    const old = this.past.filter((q) => t - q.t > 600);
    if (!old.length) return 0;
    const d = v - old.reduce((a, q) => a + q.v, 0) / old.length;
    const step = Math.max(0.35, Math.min(1.5, 0.3 * Math.max(v, 0)));
    return d > step ? 1 : d < -step ? -1 : 0;
  }
}

/** Milliseconds between vibration ticks: faster when stronger, none below the limit. */
export const tickEvery = (over: number, least: number): number | null =>
  over < least ? null : Math.round(1000 - 650 * Math.sqrt(Math.min(1, (over - least) / 25)));
