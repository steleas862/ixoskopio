import { NativeModule, requireNativeModule } from 'expo';

import { StartResult, StereoDirectionModuleEvents } from './StereoDirection.types';

declare class StereoDirectionModule extends NativeModule<StereoDirectionModuleEvents> {
  /** Starts camera, microphones and sensors. wantSpatial (default true): use all microphones if supported. */
  start(wantSpatial?: boolean): Promise<StartResult>;
  stop(): Promise<void>;
  /** Frequency band (Hz) to listen to, e.g. 2500–14000 for hiss. */
  setBand(low: number, high: number): void;
  /** Small settings kept on the phone. */
  getSetting(key: string): string | null;
  setSetting(key: string, value: string | null): void;
  /** Saves the current camera frame with the target and the given text lines to Photos. */
  snapshot(targetX: number | null, targetY: number | null, viewWidth: number, viewHeight: number, lines: string[]): Promise<boolean>;
}

export default requireNativeModule<StereoDirectionModule>('StereoDirection');
