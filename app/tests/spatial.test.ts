import {
  AXIS_ROTATIONS, ClapCatcher, DEFAULT_MAP, SpatialTracker, apply, calibrate, deviceToRoom, elevationOf, headingOf, normalize, place,
  type Mat3, type PoseVectors, type Vec,
} from '../lib/spatial.ts';

const D = Math.PI / 180;
let seed = 3;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const near = (a: Vec, b: Vec, tol = 1e-6) => Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) < tol && Math.abs(a[2] - b[2]) < tol;
const angleBetween = (a: Vec, b: Vec) => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2])))) / D;
const transpose = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];

/** Phone held upright, camera at heading h (deg, clockwise from room +y), tilted up by p (deg). */
function pose(h: number, p = 0): PoseVectors {
  const ch = Math.cos(h * D), sh = Math.sin(h * D), cp = Math.cos(p * D), sp = Math.sin(p * D);
  const f: Vec = [sh * cp, ch * cp, sp];
  const r: Vec = [ch, -sh, 0];
  const u: Vec = [-sh * sp, -ch * sp, cp]; // r × f
  return { rx: r[0], ry: r[1], rz: r[2], ux: u[0], uy: u[1], uz: u[2], fx: f[0], fy: f[1], fz: f[2] };
}
const fromAngles = (h: number, e: number): Vec => [Math.sin(h * D) * Math.cos(e * D), Math.cos(h * D) * Math.cos(e * D), Math.sin(e * D)];
function roomToDevice(v: Vec, p: PoseVectors): Vec {
  return [v[0] * p.rx + v[1] * p.ry + v[2] * p.rz, v[0] * p.ux + v[1] * p.uy + v[2] * p.uz, -(v[0] * p.fx + v[1] * p.fy + v[2] * p.fz)];
}

let ok = true;
const check = (name: string, cond: boolean, info: object = {}) => {
  ok &&= cond;
  console.log(cond ? 'PASS' : 'FAIL', name, JSON.stringify(info));
};

// 1. default mapping: mic front → camera direction, mic left → screen left, mic up → screen up
check('προεπιλογή: μπροστά μικροφώνων = κατεύθυνση κάμερας', near(apply(DEFAULT_MAP, [1, 0, 0]), [0, 0, -1]));
check('προεπιλογή: αριστερά μικροφώνων = αριστερά οθόνης', near(apply(DEFAULT_MAP, [0, 1, 0]), [-1, 0, 0]));
check('προεπιλογή: πάνω μικροφώνων = πάνω οθόνης', near(apply(DEFAULT_MAP, [0, 0, 1]), [0, 1, 0]));
check('24 περιστροφές αξόνων', AXIS_ROTATIONS.length === 24);

// 2. calibration recovers any axis rotation from two noisy claps
let recovered = 0;
for (const truth of AXIS_ROTATIONS) {
  const inv = transpose(truth); // device → mic
  const noisy = (v: Vec): Vec => normalize([v[0] + 0.15 * gauss(), v[1] + 0.15 * gauss(), v[2] + 0.15 * gauss()]);
  const front = noisy(apply(inv, [0, 0, -1]));
  const right = noisy(apply(inv, [1, 0, 0]));
  const m = calibrate(front, right);
  if (m.every((x, i) => x === truth[i])) recovered++;
}
check('βαθμονόμηση: βρίσκει όλους τους 24 προσανατολισμούς με θόρυβο', recovered === 24, { recovered });

// 3. placement on screen
{
  const W = 390, H = 844, f = H / 2 / Math.tan(32 * D);
  const p = pose(0, 0);
  const src = fromAngles(10, 5); // 10° right, 5° up
  const pl = place(src, p, f, W / 2, H / 2, W, H);
  check('θέση: 10° δεξιά & 5° πάνω → δεξιά και πάνω από το κέντρο', pl.inView && pl.x > W / 2 + 50 && pl.y < H / 2 - 20, { x: pl.x.toFixed(0), y: pl.y.toFixed(0), turn: pl.turn.toFixed(1), tilt: pl.tilt.toFixed(1) });
  const behind = place(fromAngles(170, 0), p, f, W / 2, H / 2, W, H);
  check('θέση: πηγή πίσω → εκτός εικόνας, στροφή ~170° δεξιά', !behind.inView && Math.abs(behind.turn - 170) < 1 && behind.off > 160, { turn: behind.turn.toFixed(1), off: behind.off.toFixed(1) });
  const up = place(fromAngles(0, 60), pose(0, 0), f, W / 2, H / 2, W, H);
  check('θέση: πηγή ψηλά (60°) → βέλος προς τα πάνω', !up.inView && up.dirY < -0.9 && Math.abs(up.tilt - 60) < 1, { dirY: up.dirY.toFixed(2), tilt: up.tilt.toFixed(1) });
  const tilted = place(fromAngles(0, 30), pose(0, 30), f, W / 2, H / 2, W, H);
  check('θέση: κινητό γερμένο 30° πάνω, πηγή 30° πάνω → κέντρο', tilted.inView && Math.abs(tilted.x - W / 2) < 1 && Math.abs(tilted.y - H / 2) < 1);
}

// 4. full chain: room source → device → mic (via unknown true mapping) → calibrated map → room
{
  const truth = AXIS_ROTATIONS[7];
  const inv = transpose(truth);
  const m = calibrate(apply(inv, [0, 0, -1]), apply(inv, [1, 0, 0]));
  const src = fromAngles(135, 20);
  let worst = 0;
  for (const h of [0, 45, 100, 200, 300]) {
    const p = pose(h, 10);
    const mic = apply(inv, roomToDevice(src, p));
    const back = deviceToRoom(apply(m, mic), p);
    worst = Math.max(worst, angleBetween(back, src));
  }
  check('αλυσίδα δωμάτιο→μικρόφωνα→δωμάτιο, 5 προσανατολισμοί', worst < 1e-6, { worstDeg: worst });
}

// 5. tracker follows a noisy source and lets go when it goes quiet
{
  const tr = new SpatialTracker();
  const src = fromAngles(250, -10);
  for (let i = 0; i < 60; i++) {
    const v = normalize([src[0] + 0.3 * gauss(), src[1] + 0.3 * gauss(), src[2] + 0.3 * gauss()]);
    tr.update(v, 0.7, i * 40);
  }
  const err = angleBetween(tr.target!, src);
  check('παρακολούθηση: πηγή με θόρυβο → σφάλμα < 8°', err < 8, { errDeg: err.toFixed(1), heading: headingOf(tr.target!).toFixed(0), elev: elevationOf(tr.target!).toFixed(0) });
  for (let i = 0; i < 150; i++) tr.update([1, 0, 0], 0, 2400 + i * 40);
  check('παρακολούθηση: ησυχία 6″ → ο στόχος σβήνει', tr.target === null);
}

// 6. clap catcher
{
  const cc = new ClapCatcher();
  const dir = normalize([0.9, -0.3, 0.1]);
  let got: Vec | null = null;
  let t = 0;
  for (let i = 0; i < 100; i++) cc.feed(-65 + gauss(), normalize([gauss(), gauss(), gauss()]), 0.1, (t += 40));
  for (const lvl of [-30, -33, -36, -40, -45]) got = cc.feed(lvl, normalize([dir[0] + 0.1 * gauss(), dir[1] + 0.1 * gauss(), dir[2] + 0.1 * gauss()]), 0.8, (t += 40)) ?? got;
  check('παλαμάκι: πιάνει την κατεύθυνση', !!got && angleBetween(got, dir) < 8, { errDeg: got ? angleBetween(got, dir).toFixed(1) : null });
}

process.exit(ok ? 0 : 1);
