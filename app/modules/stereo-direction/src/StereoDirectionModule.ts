import { NativeModule, requireNativeModule } from 'expo';

import { ArkitProbeResult, StartResult, StereoDirectionModuleEvents } from './StereoDirection.types';

declare class StereoDirectionModule extends NativeModule<StereoDirectionModuleEvents> {
  /** Starts camera, LiDAR, microphones and sensors. Both default to true: used when the iPhone has them. */
  start(wantSpatial?: boolean, wantLidar?: boolean): Promise<StartResult>;
  stop(): Promise<boolean>;
  /** Microphone axes → phone axes, 9 numbers row by row. */
  setAxes(m: number[]): void;
  /** Raw test recording; point the phone at the real source when it starts. Resolves with the file name. */
  record(seconds: number): Promise<string>;
  /** Can ARKit run together with the 4-channel microphones? Call stop() first. */
  probeArkit(): Promise<ArkitProbeResult>;
  /** What the camera sees around a screen point: Vision's names with their confidence. */
  look(x: number, y: number, viewWidth: number, viewHeight: number): Promise<{ id: string; confidence: number }[]>;
  /** Frequency band (Hz) to listen to, e.g. 2500–14000 for hiss. */
  setBand(low: number, high: number): void;
  /** Small settings kept on the phone. */
  getSetting(key: string): string | null;
  setSetting(key: string, value: string | null): void;
  /** Saves the current camera frame with the target and the given text lines to Photos. */
  snapshot(targetX: number | null, targetY: number | null, viewWidth: number, viewHeight: number, lines: string[]): Promise<boolean>;
}

export default requireNativeModule<StereoDirectionModule>('StereoDirection');
