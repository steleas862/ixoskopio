/**
 * Leak mode: which way to turn the phone.
 * It climbs with you: while the hiss grows it says "go on", past the peak it says "back", and at the peak it asks for the
 * sides that were not looked at yet. Only when all four are weaker does it say "here".
 */
import type { LeakMap } from './leak';
import type { Vec } from './spatial';

export type Guide =
  | { kind: 'none' }
  /** to: the point of the room to aim at. back: the loudest spot so far; look: a side of it nobody checked. */
  | { kind: 'go'; why: 'back' | 'look'; to: Vec }
  | { kind: 'here'; to: Vec };

type Side = 0 | 1 | 2 | 3; // right, left, up, down as seen from the phone
const ALL: Side[] = [0, 1, 2, 3];
/** Aiming within this many metres of the loudest spot counts as being on it. */
const ON = 0.075;
/** "Here" is said this close to it, and holds until twice as far. */
const LOCK = 0.045;
/** A side is known once something was measured this far out. */
const FROM = 0.08;
const TO = 0.5;
/** Where the arrow sends you to check a side. */
const LOOK = 0.2;
/** The hiss must stand this far above the smallest meaningful value, dB. */
const SURE = 2;

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec, b: Vec, k: number): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

export class Pilot {
  private right: Vec = [1, 0, 0];
  private up: Vec = [0, 0, 1];
  private looking: { side: Side; since: number; at: string } | null = null;
  private skipped = new Map<string, Set<Side>>();
  private on = false;
  private locked = false;

  reset() {
    this.looking = null;
    this.skipped.clear();
    this.on = this.locked = false;
  }

  /** aim: the point of the room under the crosshair; forward: where the camera looks; t in ms. */
  next(map: LeakMap, aim: Vec, forward: Vec, least: number, t: number): Guide {
    const best = map.best;
    if (!best || best.over < least + SURE) return { kind: 'none' };
    // level axes as the person sees them; looking straight up or down the last ones stay
    const h = Math.hypot(forward[0], forward[1]);
    if (h > 0.25) {
      this.right = [forward[1] / h, -forward[0] / h, 0];
      const r = this.right;
      this.up = [r[1] * forward[2] - r[2] * forward[1], r[2] * forward[0] - r[0] * forward[2], r[0] * forward[1] - r[1] * forward[0]];
    }
    const way = (s: Side): Vec => {
      const v = s < 2 ? this.right : this.up;
      return s % 2 ? [-v[0], -v[1], -v[2]] : v;
    };
    // depth does not matter: a wall behind the pipe is still "to the left"
    const off = sub(aim, best.p);
    const x = dot(off, this.right);
    const y = dot(off, this.up);
    const away = Math.hypot(x, y);
    this.on = away < (this.on ? ON * 1.5 : ON);

    const known = new Set<Side>();
    for (const c of map.all()) {
      const v = sub(c.p, best.p);
      for (const s of ALL) {
        const along = dot(v, way(s));
        const across = Math.abs(dot(v, s < 2 ? this.up : this.right));
        // straight out from the spot, and clearly weaker there
        if (along > FROM && along < TO && across < Math.min(0.11, along * 0.6) && c.over < best.over - 1.2) known.add(s);
      }
    }
    const key = best.p.map((v) => v.toFixed(2)).join();
    const skipped = this.skipped.get(key);
    const open = ALL.filter((s) => !known.has(s) && !skipped?.has(s));

    // on the way to a side: keep pointing there until it is known, the peak moved, or nothing comes of it
    if (this.looking) {
      const l = this.looking;
      if (l.at === key && open.includes(l.side)) {
        if (t - l.since < 5000) return { kind: 'go', why: 'look', to: add(best.p, way(l.side), LOOK) };
        // no surface there, or out of reach
        if (!skipped) this.skipped.set(key, new Set([l.side]));
        else skipped.add(l.side);
        open.splice(open.indexOf(l.side), 1);
      }
      this.looking = null;
    }
    if (open.length) {
      // the side the hand is already moving to comes first
      const pull = (s: Side) => (s < 2 ? x : y) * (s % 2 ? -1 : 1);
      const side = open.reduce((a, b) => (pull(b) > pull(a) + 0.01 ? b : a));
      if (this.on || pull(side) > 0.03) {
        this.looking = { side, since: t, at: key };
        return { kind: 'go', why: 'look', to: add(best.p, way(side), LOOK) };
      }
    }
    this.locked = !open.length && away < (this.locked ? LOCK * 2 : LOCK);
    return this.locked ? { kind: 'here', to: best.p } : { kind: 'go', why: 'back', to: best.p };
  }
}
