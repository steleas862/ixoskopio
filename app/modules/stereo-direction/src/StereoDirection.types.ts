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
  /** Where the phone is, metres, same room frame (ARKit only; `placed` says whether it is known). */
  px: number; py: number; pz: number;
  placed: boolean;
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

/** Spatial (all microphones, 4-channel ambisonics): one result (about 25 per second). */
export type SpatialEvent = Pose & {
  /** Up to 3 sources, strongest first, as directions in the room. */
  sources: {
    x: number; y: number; z: number;
    /** Uncertainty, degrees. */
    spread: number;
    strength: number;
    /** Seconds since last heard. */
    age: number;
    id: number;
    /** Metres to the surface there, from the LiDAR. */
    distance?: number;
  }[];
  /** The point of the room the sound comes from, once you have listened from a few places. */
  spot?: {
    x: number; y: number; z: number;
    /** Uncertainty in metres: towards/away from the phone, and sideways. */
    along: number;
    side: number;
    /** Places listened from and the largest distance between them, metres. */
    places: number;
    base: number;
    /** From the phone, metres. */
    distance: number;
  };
  /** Level in the chosen band, dBFS. */
  level: number;
  /** 0…1: how much came straight from one place, not from echoes. */
  clarity: number;
  /** 0…1: a steady single tone, whose direction can't be trusted from one spot. */
  tonal: number;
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

/** Leak mode: steady noise above 9 kHz, the higher the more it counts, compared with the zero (about 12 per second). */
export type HissEvent = Pose & {
  /** Seconds of zeroing left, 0 when zeroed. */
  zeroing: number;
  /** dB above zero over the last 0.3 s, and what 90 % of the readings stayed below while zeroing. */
  over: number;
  wander: number;
  /** The same over the last 1.4 s: hears a fainter leak, but too slow to draw with. */
  calm: number;
  calmWander: number;
  /** The frequency that rose most, Hz. */
  topHz: number;
  /** The leak microphone stopped: the 4 channels took over and the zero is gone. Nothing else is filled in. */
  lost?: boolean;
  /** Metres to the surface under the crosshair (LiDAR), when known. */
  ahead?: number;
};

/** Leak mode's own microphone. on = false: the 4 channels do the work, which end at 17 kHz. */
export type LeakMic = { on: boolean; why?: string; rate?: number; mic?: string };

/** Valve / contactor check: a coil's magnetic field and what followed when it was switched (about 10 per second). */
export type MagnetEvent = {
  /** Field that alternates with the mains, and steady field above the zero, µT; the smallest that means something. */
  ac: number;
  dc: number;
  limitAc: number;
  limitDc: number;
  /** 0 = no field here, 1 = AC, 2 = steady field nobody saw switch (iron, a magnet, perhaps a DC coil), 3 = steady field that came with a switch. */
  state: 0 | 1 | 2 | 3;
  /** Times the field was seen to switch with the phone at rest; the last one: +1 on, −1 off, 0 none. */
  switches: number;
  last: -1 | 0 | 1;
  /** Click at that moment, dB over the noise (−1 = not judged yet, −2 = the microphone delivered nothing). */
  click: number;
  /** Sound level after it against before, dB (999 = not judged yet, 998 = the microphone delivered nothing). */
  flow: number;
  /** Seconds since it. */
  since: number;
  /** Magnetometer readings per second. */
  rate: number;
  calibrated: boolean;
  /** The phone is at rest. */
  still: boolean;
  /** Seconds of zeroing left, 0 = zeroed, −1 = zero lost. */
  zeroing: number;
};

export type FeelTest = {
  /** This phone has a haptic engine, it runs, and iOS lets it play while recording. */
  able: boolean;
  running: boolean;
  allowed: boolean;
  /** Sounds loaded. */
  sounds: number;
  /** Seconds the sound took: next to nothing = the phone is on silent, −1 = no answer. */
  lasted: number;
  category: string;
  mode: string;
  output: string;
  volume: number;
};

export type StartResult = {
  /** True when all microphones are used (4-channel spatial audio). */
  spatial: boolean;
  stereo: boolean;
  channels: number;
  sampleRate: number;
  motion: boolean;
  recognition: boolean;
  /** Distance from the LiDAR scanner is available. */
  lidar: boolean;
  /** ARKit runs: the phone's position in the room is known. */
  ar: boolean;
  /** Field of view of the picture's long side, degrees, and its long/short ratio. */
  fov: number;
  aspect: number;
};

export type StereoDirectionModuleEvents = {
  onDirection: (event: DirectionEvent) => void;
  onSpatial: (event: SpatialEvent) => void;
  onMotion: (event: Pose) => void;
  onSound: (event: SoundEvent) => void;
  onSpectrum: (event: SpectrumEvent) => void;
  onHiss: (event: HissEvent) => void;
  onMagnet: (event: MagnetEvent) => void;
};

export type ScopePreviewProps = {
  style?: StyleProp<ViewStyle>;
};
