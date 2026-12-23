// Someone scans a wall from further away and follows the arrows: a lighter's gas, as strong as it was recorded.
import assert from 'node:assert/strict';
import { Finder } from '../lib/finder.ts';
import { Pilot } from '../lib/guide.ts';
import { LeakMap } from '../lib/leak.ts';
type Vec = [number, number, number];
let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const med = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
type Opt = { mode: 'old' | 'pilot' | 'finder'; h: number; gain: number; uneven?: number; rub?: number; walk?: number; floor?: number;
  /** Goes along the pipe in one line, this far above or below the leak at most. */
  line?: number };
function run({ mode, h: h0, gain, uneven = 0, rub = 0, walk = 0.004, floor = 0, line = 0 }: Opt) {
  const F = new Finder(), map = new LeakMap(), pilot = new Pilot(), least = mode === 'old' ? 1.2 : 0.53, noise = mode === 'old' ? 0.2 : 0.14; const q: number[] = [], slow: number[] = []; let off = gauss() * 0.06, burst = 0, first = 0;
  const ph = Array.from({ length: 12 }, () => [gauss() * 10, gauss() * 10, gauss() * 10, rnd() * 6.28]), patch = (p: Vec) => uneven * Math.sqrt(2 / 12) * ph.reduce((a, k) => a + Math.cos(k[0] * p[0] + k[1] * p[1] + k[2] * p[2] + k[3]), 0);
  let x = (rnd() - 0.5) * 0.9, z = (rnd() - 0.5) * (line ? 2 * line : 0.6), h = h0, vx = 0, vz = 0, vh = 0, sweep = 1, row = z; const fwd: Vec = [0, 1, 0];
  for (let t = 0; t < 60000; t += 85) {
    q.push(gauss()); if (q.length > 3) q.shift(); off += gauss() * walk; if (rnd() < rub * 0.085) burst = 0.5 + 2.5 * rnd(); burst *= 0.6;
    const p: Vec = [x, -h, z], over = 10 * Math.log10(Math.max(0.1, 1 + gain * 0.0025 / (x * x + h * h + z * z) * 10 ** (patch(p) / 10) + gain * floor)) + noise * q.reduce((a, b) => a + b, 0) / Math.sqrt(q.length) + off + burst;
    slow.push(over); if (slow.length > 16) slow.shift(); const aim: Vec = [x + gauss() * 0.004, h > 0.2 ? 0 : -h + 0.15, z + gauss() * 0.004];
    let g: any; if (mode === 'finder') g = F.next(p, fwd, aim, over, least, noise, med(slow) > 0.42, t); else { map.add(aim, over); g = pilot.next(map, aim, fwd, least, t); }
    if (g.kind !== 'none') first ||= t / 1000;
    if (g.kind === 'here') return { err: Math.hypot(x, z), time: t / 1000, ended: true, first };
    let tx = 0, tz = 0, th = 0;
    if (g.kind === 'none') { tx = sweep; if (Math.abs(x) > 0.6 && Math.sign(x) === sweep) { sweep = -sweep; row = line ? row : row > -0.35 ? row - 0.15 : 0.35; } tz = Math.max(-1, Math.min(1, (row - z) / 0.05)); th = h < h0 ? 0.3 : 0; }
    else { const dx = g.to[0] - x, dz = g.to[2] - z, l = Math.hypot(dx, dz) || 1; tx = dx / Math.max(l, 0.06); tz = dz / Math.max(l, 0.06); if (g.kind === 'far' && g.closer) th = h > 0.06 ? -0.4 : 0; }
    vx += (tx * 0.16 - vx) * 0.25; vz += (tz * 0.16 - vz) * 0.25; vh += (th * 0.16 - vh) * 0.25; x += vx * 0.085; z += vz * 0.085; h = Math.max(0.05, h + vh * 0.085);
  }
  return { err: Math.hypot(x, z), time: 60, ended: false, first };
}
type Want = { arrow?: number; here?: number; off?: number; none?: number };
const go = (name: string, o: Omit<Opt, 'mode'>, w: Want) => {
  const r = Array.from({ length: 60 }, () => run({ mode: 'finder', ...o })), ok = r.filter((a) => a.ended), e = ok.map((a) => 100 * a.err), f = r.filter((a) => a.first);
  console.log(`${name}: βέλος ${f.length}/60${f.length ? ` μετά από ${med(f.map((a) => a.first)).toFixed(0)} s` : ''}, «εδώ» ${ok.length}/60${ok.length ? `, λάθος ${med(e).toFixed(0)} cm, ${med(ok.map((a) => a.time)).toFixed(0)} s` : ''}`);
  if (w.arrow) assert.ok(f.length >= w.arrow, name);
  if (w.here) assert.ok(ok.length >= w.here, name);
  if (w.off) assert.ok(med(e) <= w.off, name);
  if (w.none !== undefined) assert.ok(ok.length <= w.none, name);
};
go('αναπτήρας από 8 cm', { h: 0.08, gain: 5.9 }, { arrow: 58, here: 57, off: 8 });
go('αναπτήρας από 15 cm', { h: 0.15, gain: 5.9 }, { arrow: 58, here: 55, off: 9 });
go('αναπτήρας από 25 cm', { h: 0.25, gain: 5.9 }, { arrow: 57, here: 52, off: 10 });
go('αναπτήρας από 25 cm, ανομοιόμορφος ήχος', { h: 0.25, gain: 5.9, uneven: 2, floor: 0.004 }, { arrow: 55, here: 40, off: 13 });
go('κατά μήκος της σωλήνας, από 15 cm', { h: 0.15, gain: 5.9, line: 0.06 }, { arrow: 57, here: 52, off: 9 });
go('κατά μήκος της σωλήνας, από 25 cm', { h: 0.25, gain: 5.9, line: 0.06 }, { arrow: 54, here: 48, off: 10 });
go('αναπτήρας από 35 cm', { h: 0.35, gain: 5.9 }, { arrow: 54, here: 48, off: 12 });
go('χωρίς διαρροή', { h: 0.15, gain: 0 }, { none: 0 });
go('χωρίς διαρροή, το χέρι τρίβεται, ο θόρυβος αλλάζει', { h: 0.15, gain: 0, rub: 0.5, walk: 0.012 }, { none: 4 });
console.log('finder: ok');
