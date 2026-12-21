/** One measurement from the stereo microphones (about 23 per second). */
export type DirectionEvent = {
  /** −90 = far left, 0 = straight ahead, +90 = far right (of the camera view, phone upright). */
  angle: number;
  /** 0…1: how far the sound is above the background noise (0 when stereo is unavailable). */
  confidence: number;
  /** Level in the chosen band, dBFS. */
  level: number;
  /** Left minus right level, dB (+ = louder on the left). */
  ild: number;
  /** Time difference, ms (+ = reached the left microphone first). */
  itdMs: number;
  /** Normalised cross-correlation of left and right, −1…1. */
  correlation: number;
  /** True when the iPhone really gave us two different channels. */
  stereo: boolean;
};

export type StartResult = {
  stereo: boolean;
  channels: number;
  sampleRate: number;
};

export type StereoDirectionModuleEvents = {
  onDirection: (event: DirectionEvent) => void;
};
