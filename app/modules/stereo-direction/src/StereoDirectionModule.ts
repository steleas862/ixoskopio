import { NativeModule, requireNativeModule } from 'expo';

import { StartResult, StereoDirectionModuleEvents } from './StereoDirection.types';

declare class StereoDirectionModule extends NativeModule<StereoDirectionModuleEvents> {
  /** Configures stereo capture and starts sending `onDirection` events. */
  start(): Promise<StartResult>;
  /** Stops the microphones. */
  stop(): Promise<void>;
  /** Frequency band (Hz) to listen to, e.g. 2500–14000 for hiss. */
  setBand(low: number, high: number): void;
}

export default requireNativeModule<StereoDirectionModule>('StereoDirection');
