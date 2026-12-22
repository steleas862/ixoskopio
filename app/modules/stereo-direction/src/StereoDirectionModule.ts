import { NativeModule, requireNativeModule } from 'expo';

import { FeelTest, LeakMic, StartResult, StereoDirectionModuleEvents } from './StereoDirection.types';

declare class StereoDirectionModule extends NativeModule<StereoDirectionModuleEvents> {
  /** Starts camera, LiDAR, microphones, ARKit and sensors. All default to true: used when the iPhone has them. */
  start(wantSpatial?: boolean, wantLidar?: boolean, wantAR?: boolean): Promise<StartResult>;
  stop(): Promise<boolean>;
  /** Metres to the surface under the crosshair (LiDAR), or null. */
  distanceAhead(): number | null;
  /** Raw recording ("test" or "learn"). truth: the real source's position in the room when known. Resolves with the file name. */
  record(kind: string, seconds: number, truth: number[] | null): Promise<string>;
  /** What the camera sees around a screen point: Vision's names with their confidence. */
  look(x: number, y: number, viewWidth: number, viewHeight: number): Promise<{ id: string; confidence: number }[]>;
  /** Frequency band (Hz) to listen to, e.g. 2500–14000 for hiss. */
  setBand(low: number, high: number): void;
  /** Leak mode: zero the hiss meter for this many seconds and start "onHiss"; 0 turns it off. */
  hiss(zeroSeconds: number): void;
  /** Leak mode takes one microphone for itself, to hear above 17 kHz (true), or gives it back (false). */
  leakMic(on: boolean): Promise<LeakMic>;
  /** Valve / contactor check: zero for this many seconds and start "onMagnet"; 0 turns it off. */
  magnet(zeroSeconds: number): void;
  /** Keeps the haptic engine awake while a tool is open. */
  feelReady(on: boolean): void;
  /** Loads a sound for "feel" from a file address. */
  feelSound(name: string, uri: string): void;
  /** Plays the sound of that name with taps: when, strength, sharpness, length (0 = a tap), repeated. False = no haptic engine. */
  feel(name: string, beats: number[]): boolean;
  /** Plays one shape and tells what happened, to find out why nothing is heard or felt. */
  feelTest(name: string, beats: number[]): Promise<FeelTest>;
  /** Small settings kept on the phone. */
  getSetting(key: string): string | null;
  setSetting(key: string, value: string | null): void;
  /** Saves the current camera frame with the target and the given text lines to Photos. */
  snapshot(targetX: number | null, targetY: number | null, viewWidth: number, viewHeight: number, lines: string[]): Promise<boolean>;
}

export default requireNativeModule<StereoDirectionModule>('StereoDirection');
