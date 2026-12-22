// Someone who only follows the arrow: does it end on the leak, and does it say "here" only there?
import assert from 'node:assert/strict';
import { LeakMap } from '../lib/leak.ts';
import { Pilot } from '../lib/guide.ts';
import type { Vec } from '../lib/spatial.ts';

let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

type Run = { err: number; time: number; ended: boolean; turns: number };
/** Wall at y = 0.5 m, the phone looks at it. noise: dB of each reading; hand: cm of tremble; pipe: only a strip can be measured. */
function run(noise: number, heading: number, start: [number, number], strength: number, real = 0): Run {
  const c = Math.cos(heading), n = Math.sin(heading);
  const turnV = (v: Vec): Vec => [v[0] * c + v[1] * n, -v[0] * n + v[1] * c, v[2]];
  const leak: [number, number] = [0, 0];
  const map = new LeakMap();
  const pilot = new Pilot();
  let x = start[0], z = start[1], vx = 0, vz = 0, last = '', turns = 0, sweep = 1, row = start[1];
  const fwd = turnV([0, 1, 0]);
  for (let t = 0; t < 60000; t += 85) {
    const d = Math.hypot(x - leak[0], z - leak[1]);
    // real > 0: the lighter as it was recorded (8.4 dB at 5 cm, 0.95 at 30), with the phone this far from the wall
    const over = (real ? 10 * Math.log10(1 + 5.9 * (0.05 / Math.hypot(d, real)) ** 2) : strength - 20 * Math.log10(Math.hypot(d, 0.07) / 0.07)) + gauss() * noise;
    const least = real ? 1.2 : 3;
    const aim = turnV([x + gauss() * 0.004, 0.5, 1.4 + z + gauss() * 0.004]);
    if (real || over >= 3) map.add(aim, over);
    const g = pilot.next(map, aim, fwd, least, t);
    if (g.kind === 'here') return { err: d, time: t / 1000, ended: true, turns };
    let tx = 0, tz = 0;
    if (g.kind === 'none') {
      // looking for it row by row, 15 cm apart
      tx = sweep;
      if (Math.abs(x) > 0.6 && Math.sign(x) === sweep) {
        sweep = -sweep;
        row = row > -0.35 ? row - 0.15 : 0.35;
      }
      tz = Math.max(-1, Math.min(1, (row - z) / 0.05));
    } else {
      // back into wall axes
      const w = [g.to[0] * c - g.to[1] * n, g.to[0] * n + g.to[1] * c, g.to[2]];
      const dx = w[0] - x, dz = w[2] - 1.4 - z, l = Math.hypot(dx, dz) || 1;
      tx = dx / Math.max(l, 0.06);
      tz = dz / Math.max(l, 0.06);
      const word = g.why + (Math.abs(dx) > Math.abs(dz) ? Math.sign(dx) : 2 * Math.sign(dz));
      if (word !== last) turns++;
      last = word;
    }
    // a hand: 16 cm/s, answers after a third of a second
    vx += (tx * 0.16 - vx) * 0.25;
    vz += (tz * 0.16 - vz) * 0.25;
    x += vx * 0.085;
    z += vz * 0.085;
  }
  return { err: Math.hypot(x, z), time: 60, ended: false, turns };
}

const med = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
for (const [name, noise, strength] of [['ήσυχα', 0.4, 26], ['θόρυβος', 1.3, 26], ['αδύναμη', 0.8, 12]] as const) {
  const all: Run[] = [];
  for (let i = 0; i < 60; i++) all.push(run(noise, i * 0.7, [(rnd() - 0.5) * 0.9, (rnd() - 0.5) * 0.6], strength));
  const done = all.filter((r) => r.ended);
  const err = done.map((r) => r.err * 100), time = done.map((r) => r.time);
  console.log(`${name}: τέλος ${done.length}/60, λάθος ${med(err).toFixed(1)} cm (χειρότερο ${Math.max(...err).toFixed(1)}), ${med(time).toFixed(0)} s, αλλαγές βέλους ${med(done.map((r) => r.turns))}`);
  assert.ok(done.length >= 55, name);
  assert.ok(med(err) < 8, name);
  assert.ok(Math.max(...err) < 30, name);
}

// the real gas of a lighter, 5 and 8 cm from the wall
for (const [near, enough] of [[0.05, 55], [0.08, 50]] as const) {
  const all: Run[] = [];
  for (let i = 0; i < 60; i++) all.push(run(0.2, i * 0.7, [(rnd() - 0.5) * 0.9, (rnd() - 0.5) * 0.6], 0, near));
  const done = all.filter((r) => r.ended), err = done.map((r) => r.err * 100);
  console.log(`αναπτήρας στα ${near * 100} cm: τέλος ${done.length}/60, λάθος ${med(err).toFixed(1)} cm (χειρότερο ${Math.max(...err).toFixed(1)}), ${med(done.map((r) => r.time)).toFixed(0)} s`);
  assert.ok(done.length >= enough && med(err) < 8 && Math.max(...err) < 30, String(near));
}

// nothing heard: no arrow
assert.equal(new Pilot().next(new LeakMap(), [0, 1, 0], [0, 1, 0], 3, 0).kind, 'none');
// past the peak, every side known: back to it
{
  const m = new LeakMap();
  for (const [x, z, o] of [[0, 0, 20], [0.2, 0, 10], [-0.2, 0, 10], [0, 0.2, 10], [0, -0.2, 10]]) m.add([x, 1, z], o);
  const p = new Pilot();
  const g = p.next(m, [0.3, 1, 0], [0, 1, 0], 3, 0);
  assert.ok(g.kind === 'go' && g.why === 'back' && Math.hypot(g.to[0], g.to[2]) < 0.01);
  assert.equal(p.next(m, [0.02, 1, 0], [0, 1, 0], 3, 100).kind, 'here');
}
// right and left are the person's, whichever way they face
{
  const m = new LeakMap();
  m.add([0, -1, 0], 20);
  const g = new Pilot().next(m, [0, -1, 0], [0, -1, 0], 3, 0); // facing the other way: right is −x
  assert.ok(g.kind === 'go' && g.why === 'look' && g.to[0] < -0.1);
}
console.log('guide: ok');
