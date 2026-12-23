/**
 * Leak mode's arrows, near and far. Far away, or with a faint leak, LeakField works out the place from all readings
 * together and the arrow says "that way" and then "closer". Close up, Pilot climbs to the loudest spot and checks its sides.
 */
import { LeakField, sigma, type Estimate } from './field.ts';
import { Pilot, type Guide } from './guide.ts';
import { LeakMap } from './leak.ts';
import type { Vec } from './spatial';

export type Way =
  | Guide
  /** The leak is about there; closer: the phone points at it already, `cm` still to go. */
  | { kind: 'far'; to: Vec; closer: boolean; cm: number };

/** Below this the finder stays silent. In simulation, a quiet room never reached it without a leak and drifting noise hardly ever. */
const PROOF = 24;
/** Less certain than this along one line: that line is looked at before going closer, metres. */
const UNSURE = 0.1;
/** This close the climbing takes over, metres. */
const NEAR = 0.14;

/** Further than this from the surface, "here" is never said, metres. */
const REACH = 0.22;

const len = (v: Vec) => Math.hypot(v[0], v[1], v[2]);

export class Finder {
  readonly map = new LeakMap();
  private field = new LeakField();
  private pilot = new Pilot();
  private est: Estimate | null = null;
  private at = -Infinity;
  private closer = false;
  private climbing = false;
  /** Looking along the least certain line: one way, then the other. */
  private probe: { to: Vec; side: 1 | -1; since: number; turns: number } | null = null;
  private probed = -Infinity;

  clear() {
    this.map.clear();
    this.field.clear();
    this.pilot.reset();
    this.est = null;
    this.at = -Infinity;
    this.closer = this.climbing = false;
    this.probe = null;
    this.probed = -Infinity;
  }

  /**
   * p: where the phone is, f: where the camera looks, aim: the point of the room under the crosshair, over: dB above zero,
   * least: smallest that means something, noise: how far one reading wanders, dB; heard: something is there, faint or not.
   */
  next(p: Vec, f: Vec, aim: Vec, over: number, least: number, noise: number, heard: boolean, t: number): Way {
    this.map.add(aim, over);
    this.field.add(p, f, over, t);
    if (t - this.at > 450) {
      this.at = t;
      const e = this.field.find(noise, t);
      this.est = e && e.proof > (this.est ? 0.6 * PROOF : PROOF) ? e : null;
    }
    const best = this.map.best?.over ?? 0;
    const e = this.est;
    const v: Vec | null = e && [e.at[0] - p[0], e.at[1] - p[1], e.at[2] - p[2]];
    const away = v ? len(v) : Infinity;
    // climbing needs a hiss that clearly stands out; once it has begun it goes on until the phone is well away again
    const loud = best >= Math.max(least + 1, 2.5);
    this.climbing = loud && (!e || away < (this.climbing ? 2.2 * NEAR : NEAR));
    if (this.climbing || !e || !v) {
      if (!loud) return { kind: 'none' };
      const g = this.pilot.next(this.map, aim, f, least, t);
      // from half a metre the loudest spot is only roughly known: go there before calling it found
      const gap = len([aim[0] - p[0], aim[1] - p[1], aim[2] - p[2]]);
      return g.kind === 'here' && gap > REACH ? { kind: 'far', to: g.to, closer: true, cm: Math.round(100 * gap) } : g;
    }
    if (!heard && best < least) return { kind: 'none' };
    const along = (v[0] * f[0] + v[1] * f[1] + v[2] * f[2]) / (len(f) || 1);
    const side: Vec = [v[0] - along * f[0], v[1] - along * f[1], v[2] - along * f[2]];
    const aside = len(side);
    // the place itself may be vague while the way there is not: far off to the right is "right", whatever the height
    const clear = aside > 1.5 * sigma(e, [side[0] / (aside || 1), side[1] / (aside || 1), side[2] / (aside || 1)]);
    this.closer = along > 0 && aside < (this.closer ? 0.09 : 0.06) + 0.12 * Math.max(0, along - 0.1);
    // Straight ahead, but it could as well be further up or down (or left or right): going closer would not tell. Look there.
    if (this.probe && (e.along < 0.6 * UNSURE || this.probe.turns > 1)) {
      this.probe = null;
      this.probed = t;
    }
    if (!this.probe && (this.closer || !clear) && e.along > UNSURE && t - this.probed > 6000) {
      const side = e.axis[2] < -0.3 ? -1 : 1; // up first
      this.probe = { to: this.beside(e, side), side, since: t, turns: 0 };
    }
    if (this.probe) {
      const q = this.probe;
      const gone = [p[0] - e.at[0], p[1] - e.at[1], p[2] - e.at[2]].reduce((a, d, i) => a + d * e.axis[i], 0) * q.side;
      if (gone > 0.17 || t - q.since > 3500) {
        q.side = q.side === 1 ? -1 : 1;
        q.since = t;
        q.turns++;
      }
      q.to = this.beside(e, q.side);
      return { kind: 'go', why: 'look', to: q.to };
    }
    return { kind: 'far', to: e.at, closer: this.closer, cm: Math.round(100 * away) };
  }

  private beside(e: Estimate, side: 1 | -1): Vec {
    return [e.at[0] + e.axis[0] * 0.25 * side, e.at[1] + e.axis[1] * 0.25 * side, e.at[2] + e.axis[2] * 0.25 * side];
  }
}
