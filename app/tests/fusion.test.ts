import { BearingFusion, pickTarget, wrap180 } from '../lib/fusion.ts';

const D = Math.PI / 180;
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

function run(source: number, headings: number[], noiseDeg = 8) {
  const f = new BearingFusion();
  for (const h of headings) {
    const rel = wrap180(source - h);
    const measured = Math.asin(Math.sin(rel * D)) / D + gauss() * noiseDeg; // stereo can't tell front from back
    f.add(measured, Math.cos(h * D), -Math.sin(h * D), 0.8, h);
  }
  return f;
}
const sweep = (a: number, b: number, n: number) => Array.from({ length: n }, (_, i) => a + (b - a) * i / (n - 1));
const err = (a: number, b: number) => Math.abs(wrap180(a - b));

let ok = true;
function check(name: string, cond: boolean, info: object) {
  ok &&= cond;
  console.log(cond ? 'PASS' : 'FAIL', name, JSON.stringify(info));
}

{ // A: source right-behind, user turns 90° towards it
  const f = run(100, sweep(0, 90, 92)); const e = f.estimate()!;
  check('A στόχος 100°, στροφή 0→90°', !e.ambiguous && err(e.azimuth, 100) < 12, { az: e.azimuth.toFixed(1), amb: e.ambiguous, turned: f.turned().toFixed(0) });
}
{ // B: source straight behind, user turns 60°
  const f = run(180, sweep(0, 60, 70)); const e = f.estimate()!;
  check('B στόχος πίσω (180°), στροφή 0→60°', !e.ambiguous && err(e.azimuth, 180) < 12, { az: e.azimuth.toFixed(1), amb: e.ambiguous });
}
{ // C: no turning at all: front/back cannot be told apart, show the front one
  const f = run(30, sweep(0, 0, 40)); const e = f.estimate()!;
  const shown = pickTarget(e, 0);
  check('C χωρίς στροφή: διφορούμενο, δείχνει μπροστά (30°)', e.ambiguous && err(shown, 30) < 12, { az: e.azimuth.toFixed(1), mirror: e.mirror, amb: e.ambiguous, shown: shown.toFixed(1) });
}
{ // D: small turn of 30° is enough
  const f = run(30, sweep(0, 30, 40)); const e = f.estimate()!;
  check('D μικρή στροφή 30°', !e.ambiguous && err(e.azimuth, 30) < 12, { az: e.azimuth.toFixed(1), amb: e.ambiguous });
}
{ // E: user turns back and forth past the source
  const hs = [...sweep(-40, 40, 40), ...sweep(40, -40, 40)];
  const f = run(-10, hs); const e = f.estimate()!;
  check('E σάρωση πέρα-δώθε, στόχος −10°', !e.ambiguous && err(e.azimuth, -10) < 10, { az: e.azimuth.toFixed(1), amb: e.ambiguous });
}
{ // F: source moves (old evidence must fade): 80 readings at 0°, then 160 at 90° while turning
  const f = new BearingFusion();
  for (const h of sweep(-30, 30, 80)) { const rel = wrap180(0 - h); f.add(Math.asin(Math.sin(rel * D)) / D, Math.cos(h * D), -Math.sin(h * D), 0.8, h); }
  for (const h of sweep(30, 120, 160)) { const rel = wrap180(90 - h); f.add(Math.asin(Math.sin(rel * D)) / D, Math.cos(h * D), -Math.sin(h * D), 0.8, h); }
  const e = f.estimate()!;
  check('F η πηγή μετακινήθηκε 0°→90°', err(e.azimuth, 90) < 12, { az: e.azimuth.toFixed(1), amb: e.ambiguous });
}
process.exit(ok ? 0 : 1);
