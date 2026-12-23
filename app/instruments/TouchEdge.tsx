import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { Canvas, Fill, Shader, Skia, useClock } from '@shopify/react-native-skia';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';

import { PX, glide } from './room';
import { EDGE } from './surfaces';

const effect = Skia.RuntimeEffect.Make(EDGE)!;
const HIGH = 120;

/** Part of the phone's top edge, as seen from the screen's side. null: the whole edge, the place of the sensor isn't known yet. */
export type Spot = 0 | 1 | 2 | null;
export const SPOTS = ['πάνω αριστερά', 'πάνω στη μέση', 'πάνω δεξιά'] as const;
export const readSpot = (v: string | null): Spot => (v === '0' ? 0 : v === '1' ? 1 : v === '2' ? 2 : null);

/** Lights up the edge of the phone that goes to the coil: the very edge of the screen, so there is nothing to translate. */
export function TouchEdge({ width: W, spot, on }: { width: number; spot: Spot; on: boolean }) {
  const lit = useSharedValue(0);
  const from = useSharedValue(spot === null ? 0 : (W * spot) / 3);
  const to = useSharedValue(spot === null ? W : (W * (spot + 1)) / 3);
  const clock = useClock();
  useEffect(() => {
    glide(lit, on ? 1 : 0, { duration: 360 });
    glide(from, spot === null ? 0 : (W * spot) / 3, { duration: 320 });
    glide(to, spot === null ? W : (W * (spot + 1)) / 3, { duration: 320 });
  }, [on, spot, W, lit, from, to]);
  const still = useMemo(() => ({ uSize: [W, HIGH], uCorner: 55, uTilt: [0, 0], uPx: PX }), [W]);
  const uniforms = useDerivedValue(() => ({ ...still, uFrom: from.value, uTo: to.value, uOn: lit.value, uTime: lit.value > 0.01 ? (clock.value / 1000) % 600 : 0 }), [still]);
  return (
    // it lies over the keys at the top: touches must go through
    <View style={{ position: 'absolute', left: 0, top: 0, width: W, height: HIGH }} pointerEvents="none">
      <Canvas style={{ width: W, height: HIGH }} pointerEvents="none">
        <Fill>
          <Shader source={effect} uniforms={uniforms} />
        </Fill>
      </Canvas>
    </View>
  );
}
