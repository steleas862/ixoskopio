import {
  AXIS_CHOICES, AimCalibration, DEFAULT_MAP, apply, deviceToRoom, focalLength, normalize, pickMain, place, roomToDevice,
  type Mat3, type PoseVectors, type Source, type Vec,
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
let ok = true;
const check = (name: string, cond: boolean, info: object = {}) => {
  ok &&= cond;
  console.log(cond ? 'PASS' : 'FAIL', name, JSON.stringify(info));
};

// 1. default mapping: mic front → camera direction, mic left → screen left, mic up → screen up
check('προεπιλογή: μπροστά μικροφώνων = κατεύθυνση κάμερας', near(apply(DEFAULT_MAP, [1, 0, 0]), [0, 0, -1]));
check('προεπιλογή: αριστερά μικροφώνων = αριστερά οθόνης', near(apply(DEFAULT_MAP, [0, 1, 0]), [-1, 0, 0]));
check('προεπιλογή: πάνω μικροφώνων = πάνω οθόνης', near(apply(DEFAULT_MAP, [0, 0, 1]), [0, 1, 0]));

/** Random rotation, anywhere. */
function randomRotation(): Mat3 {
  const q = [gauss(), gauss(), gauss(), gauss()];
  const l = Math.hypot(...q);
  const [w, x, y, z] = q.map((v) => v / l);
  return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
}

/** Aim at a source, then sweep the phone; the microphones sit at an unknown rotation, 1 in 4 readings is an echo. */
function calibrateOnce(truth: Mat3) {
  const src = fromAngles(70, -5);
  const cal = new AimCalibration(src);
  const inv = transpose(truth);
  let i = 0;
  for (; cal.progress < 1 && i < 1500; i++) {
    const p = pose(70 + 40 * Math.sin(i / 25), -5 + 25 * Math.sin(i / 41));
    const clean = apply(inv, roomToDevice(src, p));
    const v = rnd() < 0.25 ? ([gauss(), gauss(), gauss()] as Vec) : ([0, 1, 2].map((k) => clean[k] + 0.25 * gauss()) as Vec);
    cal.add(normalize(v), 1, p);
  }
  return { ...cal.solve(), readings: i };
}
{
  let right = 0, seconds = 0;
  for (const truth of AXIS_CHOICES) {
    const r = calibrateOnce(truth);
    if (r.axes.every((x, i) => x === truth[i])) right++;
    seconds = Math.max(seconds, r.readings * 0.04);
  }
  check('βαθμονόμηση: βρίσκει και τους 48 προσανατολισμούς, με θόρυβο και αντηχήσεις', right === 48, { right, seconds: seconds.toFixed(0) });
  const still = new AimCalibration(fromAngles(0, 0));
  for (let i = 0; i < 400; i++) still.add([1, 0, 0], 1, pose(0, 0));
  check('βαθμονόμηση: δεν τελειώνει αν δεν κουνηθεί το κινητό', still.progress < 0.1);
}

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

// 4. full chain: room source → phone → mic (unknown true axes) → calibrated axes → room
{
  const truth = randomRotation();
  const inv = transpose(truth);
  const src = fromAngles(135, 20);
  let worst = 0;
  for (const h of [0, 45, 100, 200, 300]) {
    const p = pose(h, 10);
    worst = Math.max(worst, angleBetween(deviceToRoom(apply(truth, apply(inv, roomToDevice(src, p))), p), src));
  }
  check('αλυσίδα δωμάτιο→μικρόφωνα→δωμάτιο, 5 προσανατολισμοί', worst < 1e-5, { worstDeg: worst });
}

// 5. choosing the main source
{
  const q = (id: number, strength: number, age = 0): Source => ({ x: 1, y: 0, z: 0, spread: 12, strength, age, id });
  check('κύρια πηγή: μένει στην ίδια όταν η άλλη είναι λίγο δυνατότερη', pickMain([q(2, 0.55), q(1, 0.45)], 1)?.id === 1);
  check('κύρια πηγή: αλλάζει όταν η άλλη είναι καθαρά δυνατότερη', pickMain([q(2, 0.9), q(1, 0.3)], 1)?.id === 2);
  check('κύρια πηγή: θυμάται ένα μπιπ που σώπασε', pickMain([q(1, 0.1, 12)], 1)?.id === 1);
  check('κύρια πηγή: τίποτα όταν δεν ακούγεται τίποτα', pickMain([], 1) === null);
}

// 6. lens: a point at half the field of view lands on the picture's edge
{
  const f = focalLength(74, 4 / 3, 390, 844);
  check('φακός: μισή γωνία = άκρη εικόνας', Math.abs(f * Math.tan(37 * D) - 422) < 1e-6);
}

process.exit(ok ? 0 : 1);
