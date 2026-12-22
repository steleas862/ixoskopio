import { registerWebModule, NativeModule } from 'expo';

import { StereoDirectionModuleEvents } from './StereoDirection.types';

// The direction finder needs the iPhone's microphones and sensors; there is no web version.
class StereoDirectionModule extends NativeModule<StereoDirectionModuleEvents> {
  async start(_wantSpatial?: boolean, _wantLidar?: boolean, _wantAR?: boolean): Promise<never> {
    throw new Error('Μόνο σε iPhone.');
  }
  async stop() {
    return true;
  }
  distanceAhead(): number | null {
    return null;
  }
  async record(_kind: string, _seconds: number, _truth: number[] | null): Promise<string> {
    return '';
  }
  async look(): Promise<{ id: string; confidence: number }[]> {
    return [];
  }
  setBand(_low: number, _high: number) {}
  hiss(_zeroSeconds: number) {}
  getSetting(_key: string): string | null {
    return null;
  }
  setSetting(_key: string, _value: string | null) {}
  async snapshot(): Promise<boolean> {
    return false;
  }
}

export default registerWebModule(StereoDirectionModule, 'StereoDirectionModule');
