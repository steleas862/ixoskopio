import { registerWebModule, NativeModule } from 'expo';

import { StereoDirectionModuleEvents } from './StereoDirection.types';

// The stereo direction finder needs the iPhone's built-in stereo microphones; there is no web version.
class StereoDirectionModule extends NativeModule<StereoDirectionModuleEvents> {
  async start() {
    throw new Error('Μόνο σε iPhone.');
  }
  async stop() {}
  setBand(_low: number, _high: number) {}
}

export default registerWebModule(StereoDirectionModule, 'StereoDirectionModule');
