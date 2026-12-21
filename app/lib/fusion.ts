/**
 * Pins a sound source to a fixed direction in the room while the phone turns.
 *
 * The stereo microphones only measure sin(angle) along their left–right axis, so a sound
 * straight ahead and one straight behind look the same. But as the phone turns, the real
 * direction stays put and its mirror image moves. We keep a score for every direction around
 * the room (2° steps): each reading adds evidence to the directions that would explain it.
 * After a turn, the real direction stands out and the mirror fades.
 */

export const BIN_DEG = 2;
const N = 360 / BIN_DEG;
const D = Math.PI / 180;

export const wrap180 = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
export const wrap360 = (a: number) => ((a % 360) + 360) % 360;

export type FusionEstimate = {
  /** Best direction in the room (degrees, same frame as the motion heading). */
  azimuth: number;
  /** Second-best direction, at least 30° away (usually the front/back mirror). */
  mirror: number;
  /** 0…1: how much the best direction stands out from the rest. */
  strength: number;
  /** True while front and back still score about the same (turn a little to settle it). */
  ambiguous: boolean;
};

export class BearingFusion {
  private ev = new Float64Array(N);
  private sinA = new Float64Array(N);
  private cosA = new Float64Array(N);
  private headings: number[] = [];
  samples = 0;

  /**
   * @param sigma how loose a reading is, in sin(angle) units (0.22 ≈ ±13° straight ahead)
   * @param decay per reading (~23/s); 0.993 keeps about the last 4 seconds
   */
  constructor(private sigma = 0.22, private decay = 0.993) {
    for (let i = 0; i < N; i++) {
      this.sinA[i] = Math.sin(i * BIN_DEG * D);
      this.cosA[i] = Math.cos(i * BIN_DEG * D);
    }
  }

  reset() {
    this.ev.fill(0);
    this.samples = 0;
    this.headings = [];
  }

  /**
   * @param angleDeg stereo reading: −90 left … +90 right
   * @param axisX,axisY horizontal part of the microphones' left→right axis in the room frame
   * @param weight 0…1 (confidence of the reading)
   * @param headingDeg where the camera points (only used to know how much the phone has turned)
   */
  add(angleDeg: number, axisX: number, axisY: number, weight: number, headingDeg: number) {
    if (weight <= 0.05 || Math.hypot(axisX, axisY) < 0.5) {
      return;
    }
    const m = Math.sin(Math.max(-90, Math.min(90, angleDeg)) * D);
    const k = 1 / (2 * this.sigma * this.sigma);
    for (let i = 0; i < N; i++) {
      // what this reading would be if the sound came from direction i (on the horizon)
      const pred = this.sinA[i] * axisX + this.cosA[i] * axisY;
      const d = pred - m;
      this.ev[i] = this.ev[i] * this.decay + weight * Math.exp(-d * d * k);
    }
    this.samples++;
    this.headings.push(headingDeg);
    if (this.headings.length > 120) this.headings.shift();
  }

  /** How many degrees the phone has swept over the recent readings. */
  turned(): number {
    const h = this.headings;
    if (h.length < 2) return 0;
    let lo = 0, hi = 0, acc = 0;
    for (let i = 1; i < h.length; i++) {
      acc += wrap180(h[i] - h[i - 1]);
      lo = Math.min(lo, acc);
      hi = Math.max(hi, acc);
    }
    return hi - lo;
  }

  estimate(): FusionEstimate | null {
    if (this.samples < 8) return null;
    // circular smoothing over ±2 bins
    const sm = new Float64Array(N);
    let mean = 0;
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let j = -2; j <= 2; j++) s += this.ev[(i + j + N) % N] * (j === 0 ? 1 : Math.abs(j) === 1 ? 0.6 : 0.25);
      sm[i] = s / 2.7;
      mean += sm[i];
    }
    mean /= N;
    let bi = 0;
    for (let i = 1; i < N; i++) if (sm[i] > sm[bi]) bi = i;
    const top = sm[bi];
    if (top <= 0) return null;

    // second peak at least 30° away
    let si = -1;
    for (let i = 0; i < N; i++) {
      if (Math.abs(wrap180((i - bi) * BIN_DEG)) < 30) continue;
      if (si < 0 || sm[i] > sm[si]) si = i;
    }

    // refine the top with a weighted centre over ±3 bins
    let wx = 0, wy = 0;
    for (let j = -3; j <= 3; j++) {
      const i = (bi + j + N) % N;
      const w = Math.max(0, sm[i] - mean);
      wx += this.sinA[i] * w;
      wy += this.cosA[i] * w;
    }
    const azimuth = wx || wy ? wrap360(Math.atan2(wx, wy) / D) : bi * BIN_DEG;
    const second = si >= 0 ? sm[si] : 0;
    return {
      azimuth,
      mirror: si >= 0 ? si * BIN_DEG : wrap360(azimuth + 180),
      strength: Math.max(0, Math.min(1, (top - mean) / top)),
      ambiguous: second > 0.85 * top,
    };
  }
}

/**
 * Which of the two candidates to show: once settled, the best one; while ambiguous, the one
 * in front of the camera (the user can't see behind them anyway).
 */
export function pickTarget(est: FusionEstimate, headingDeg: number): number {
  if (!est.ambiguous) return est.azimuth;
  const a = Math.abs(wrap180(est.azimuth - headingDeg));
  const b = Math.abs(wrap180(est.mirror - headingDeg));
  return a <= b ? est.azimuth : est.mirror;
}
