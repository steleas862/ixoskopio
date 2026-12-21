import { registerWebModule, NativeModule } from 'expo';

import { StereoDirectionModuleEvents } from './StereoDirection.types';

// The direction finder needs the iPhone's microphones and sensors; there is no web version.
class StereoDirectionModule extends NativeModule<StereoDirectionModuleEvents> {
  async start(_wantSpatial?: boolean): Promise<never> {
    throw new Error('Μόνο σε iPhone.');
  }
  async stop() {}
  setBand(_low: number, _high: number) {}
  getSetting(_key: string): string | null {
    return null;
  }
  setSetting(_key: string, _value: string | null) {}
  async snapshot(): Promise<boolean> {
    return false;
  }
}

export default registerWebModule(StereoDirectionModule, 'StereoDirectionModule');
