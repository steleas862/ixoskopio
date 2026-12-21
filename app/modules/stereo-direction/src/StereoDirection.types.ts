import type { StyleProp, ViewStyle } from 'react-native';

/** Where the phone points, in a room-fixed frame (z up, heading clockwise, arbitrary zero at start). */
export type Pose = {
  /** Where the back camera points, degrees 0…360. */
  heading: number;
  /** Camera tilt, degrees (+ = up). */
  pitch: number;
  /** Horizontal part of the screen's left→right axis (stereo axis). */
  axisX: number;
  axisY: number;
  /** Screen right, screen up and the back camera direction, as room-frame vectors. */
  rx: number; ry: number; rz: number;
  ux: number; uy: number; uz: number;
  fx: number; fy: number; fz: number;
  /** False until the motion sensors have answered. */
  poseValid: boolean;
};

/** Stereo fallback: one measurement (about 23 per second). */
export type DirectionEvent = Pose & {
  /** −90 = far left, 0 = straight ahead, +90 = far right (of the camera view, phone upright). */
  angle: number;
  /** 0…1: how far the sound is above the background noise (0 when stereo is unavailable). */
  confidence: number;
  /** Level in the chosen band, dBFS. */
  level: number;
  ild: number;
  itdMs: number;
  correlation: number;
  stereo: boolean;
};

/** Spatial (all microphones, 4-channel ambisonics): one reading (about 25 per second). */
export type SpatialEvent = Pose & {
  /** Unit vector towards the source in the microphones' own frame: x front, y left, z up. */
  x: number;
  y: number;
  z: number;
  /** 0…1: one clear source (1) vs sound from everywhere (0). */
  directness: number;
  /** Level in the chosen band, dBFS. */
  level: number;
  /** 0…1: loud enough above the background and coming from one direction. */
  confidence: number;
};

/** What Apple's sound classifier hears (about twice a second). */
export type SoundEvent = {
  id: string;
  confidence: number;
};

/** Live spectrum (about 8 per second). */
export type SpectrumEvent = {
  /** 48 log-spaced bands from minHz to maxHz, dBFS. */
  bands: number[];
  peakHz: number;
  peakDb: number;
  minHz: number;
  maxHz: number;
};

export type StartResult = {
  /** True when all microphones are used (4-channel spatial audio). */
  spatial: boolean;
  stereo: boolean;
  channels: number;
  sampleRate: number;
  motion: boolean;
  recognition: boolean;
};

export type StereoDirectionModuleEvents = {
  onDirection: (event: DirectionEvent) => void;
  onSpatial: (event: SpatialEvent) => void;
  onMotion: (event: Pose) => void;
  onSound: (event: SoundEvent) => void;
  onSpectrum: (event: SpectrumEvent) => void;
};

export type ScopePreviewProps = {
  style?: StyleProp<ViewStyle>;
};
