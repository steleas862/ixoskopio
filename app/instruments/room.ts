/** What the instruments share: colours, type, the lights' position. */
import { useEffect } from 'react';
import { PixelRatio, Platform } from 'react-native';
import { useSharedValue, withSpring, withTiming, type SharedValue, type WithTimingConfig } from 'react-native-reanimated';

import StereoDirection from '../modules/stereo-direction';

export const CREAM = '#f3ede3';
export const DIM = 'rgba(243,237,227,0.56)';
export const FAINT = 'rgba(243,237,227,0.32)';
export const AMBER = '#ff9a3d';
export const ALARM = '#ff4a3a';
export const ICE = '#9fd4ff';
export const rgb = (hex: string): [number, number, number] => {
  const v = parseInt(hex.slice(1), 16);
  // linear light, as the shaders count
  return [v >> 16, (v >> 8) & 255, v & 255].map((c) => (c / 255) ** 2.2) as [number, number, number];
};
export const FONT = Platform.select({ ios: 'System', default: 'Inter, system-ui, sans-serif' });
export const PX = 1 / PixelRatio.get();

const goals = new WeakMap<object, number>();
/**
 * Moves a value to a goal, once. Readings come many times a second with the same goal; starting the movement again each
 * time would keep it at its slow beginning.
 */
export function glide(v: SharedValue<number>, to: number, how?: WithTimingConfig) {
  if (goals.get(v) === to) return;
  goals.set(v, to);
  v.value = withTiming(to, how);
}

export type Tilt = { x: SharedValue<number>; y: SharedValue<number> };

/**
 * How far the phone is turned away from how it was held a moment ago, −1…1. The lamps of the room stay where they are,
 * so the reflections slide over the metal; holding still brings them slowly back to rest.
 */
export function useTilt(): Tilt {
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  useEffect(() => {
    let last: { h: number; r: number; p: number; t: number } | null = null;
    let a = 0;
    let b = 0;
    const sub = StereoDirection.addListener('onMotion', (e) => {
      if (!e.poseValid) return;
      const t = Date.now();
      const now = { h: e.heading, r: e.rz, p: e.fz, t };
      if (last) {
        const dt = Math.min(0.2, (t - last.t) / 1000);
        const back = Math.exp(-dt / 2.2);
        const dh = ((now.h - last.h + 540) % 360) - 180;
        // lying flat the heading jumps about: use it less
        const upright = Math.min(1, Math.hypot(e.fx, e.fy) * 1.4);
        a = a * back + (dh / 34) * upright + (now.r - last.r) * 1.5;
        b = b * back + (now.p - last.p) * 1.7;
        a = Math.max(-1.3, Math.min(1.3, a));
        b = Math.max(-1, Math.min(1, b));
        x.value = withSpring(Math.tanh(a), { damping: 26, stiffness: 190, mass: 0.6 });
        y.value = withSpring(Math.tanh(b), { damping: 26, stiffness: 190, mass: 0.6 });
      }
      last = now;
    });
    return () => sub.remove();
  }, [x, y]);
  return { x, y };
}
