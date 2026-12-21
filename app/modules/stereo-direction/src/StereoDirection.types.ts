/** Where the phone points, in a room-fixed frame (z up, heading clockwise, arbitrary zero at start). */
export type Pose = {
  /** Where the back camera points, degrees 0…360. */
  heading: number;
  /** Camera tilt, degrees (+ = up). */
  pitch: number;
  /** Horizontal part of the microphones' left→right axis. */
  axisX: number;
  axisY: number;
};

/** One measurement from the stereo microphones (about 23 per second). */
export type DirectionEvent = Pose & {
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
  /** False until the motion sensors have answered. */
  poseValid: boolean;
};

/** What Apple's sound classifier hears (about twice a second). */
export type SoundEvent = {
  /** Classifier id, e.g. "dog_bark", "siren", "speech". */
  id: string;
  /** 0…1 */
  confidence: number;
};

export type StartResult = {
  stereo: boolean;
  channels: number;
  sampleRate: number;
  motion: boolean;
  recognition: boolean;
};

export type StereoDirectionModuleEvents = {
  onDirection: (event: DirectionEvent) => void;
  onMotion: (event: Pose) => void;
  onSound: (event: SoundEvent) => void;
};
