import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { Canvas, Fill, Shader, Skia, useClock } from '@shopify/react-native-skia';
import { useDerivedValue, useSharedValue, type SharedValue } from 'react-native-reanimated';

import { PX, glide } from './room';
import { SIDE } from './surfaces';

const effect = Skia.RuntimeEffect.Make(SIDE)!;
/** How far in from the side the light reaches, points. */
const WIDE = 96;

/** A place on the phone's back, up its middle line. */
export type Spot = 0 | 1 | 2;
export const SPOTS = ['πάνω', 'στη μέση', 'κάτω'] as const;
/** The stretch of the side that is lit, as parts of the height. The middle one is as Steleas drew it. */
const FROM = [0.03, 0.2, 0.62];
const TO = [0.36, 0.72, 0.97];
/**
 * Where the magnetometer of the iPhone 18 Pro sits, as far as is known: Steleas found it on a real valve (23/12/2026), and the
 * recording from there fits the middle better than the top edge. Not measured to the millimetre yet.
 */
export const USUAL: Spot = 1;
export const readSpot = (v: string | null): Spot | null => (v === '0' ? 0 : v === '1' ? 1 : v === '2' ? 2 : null);

/** Lights up both sides of the phone at the height of the sensor: that part of the back goes to the coil. */
export function TouchSpot({ width: W, height: H, spot, on }: { width: number; height: number; spot: Spot; on: boolean }) {
  const lit = useSharedValue(0);
  const from = useSharedValue(H * FROM[spot]);
  const to = useSharedValue(H * TO[spot]);
  const clock = useClock();
  useEffect(() => {
    glide(lit, on ? 1 : 0, { duration: 360 });
    glide(from, H * FROM[spot], { duration: 420 });
    glide(to, H * TO[spot], { duration: 420 });
  }, [on, spot, H, lit, from, to]);
  const time = useDerivedValue(() => (lit.value > 0.01 ? (clock.value / 1000) % 600 : 0));
  return (
    // it lies over keys and instrument: touches must go through
    <View style={{ position: 'absolute', left: 0, top: 0, width: W, height: H }} pointerEvents="none">
      <Side flip={0} height={H} lit={lit} from={from} to={to} time={time} />
      <Side flip={1} height={H} lit={lit} from={from} to={to} time={time} />
    </View>
  );
}

type Shared = SharedValue<number>;
function Side({ flip, height: H, lit, from, to, time }: { flip: 0 | 1; height: number; lit: Shared; from: Shared; to: Shared; time: Shared }) {
  const still = useMemo(() => ({ uSize: [WIDE, H], uFlip: flip, uTilt: [0, 0], uPx: PX }), [H, flip]);
  const uniforms = useDerivedValue(() => ({ ...still, uFrom: from.value, uTo: to.value, uOn: lit.value, uTime: time.value }), [still]);
  return (
    <Canvas style={{ position: 'absolute', top: 0, width: WIDE, height: H, ...(flip ? { right: 0 } : { left: 0 }) }} pointerEvents="none">
      <Fill>
        <Shader source={effect} uniforms={uniforms} />
      </Fill>
    </Canvas>
  );
}
