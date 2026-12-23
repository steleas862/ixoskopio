import { useEffect, useMemo } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Canvas, Fill, Shader, Skia, useClock } from '@shopify/react-native-skia';
import Animated, { useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated';

import { FONT, PX, glide } from './room';
import { TARGET } from './surfaces';

const effect = Skia.RuntimeEffect.Make(TARGET)!;
const BOX = 190;
const RING = 36;

/** A place on the phone's back, up its middle line. */
export type Spot = 0 | 1 | 2;
export const SPOTS = ['πάνω', 'στη μέση', 'κάτω'] as const;
const HEIGHT = [0.17, 0.5, 0.82];
/**
 * Where the magnetometer of the iPhone 18 Pro sits, as far as is known: Steleas found it on a real valve (23/12/2026), and the
 * recording from there fits the middle better than the top edge. Not measured to the millimetre yet.
 */
export const USUAL: Spot = 1;
export const readSpot = (v: string | null): Spot | null => (v === '0' ? 0 : v === '1' ? 1 : v === '2' ? 2 : null);

/** Lights up the very point of the screen that has the sensor behind it, so there is nothing to translate. */
export function TouchSpot({ width: W, height: H, spot, on, label }: { width: number; height: number; spot: Spot; on: boolean; label: string }) {
  const lit = useSharedValue(0);
  const y = useSharedValue(H * HEIGHT[spot]);
  const clock = useClock();
  useEffect(() => {
    glide(lit, on ? 1 : 0, { duration: 360 });
    glide(y, H * HEIGHT[spot], { duration: 420 });
  }, [on, spot, H, lit, y]);
  const still = useMemo(() => ({ uSize: [BOX, BOX], uR: RING, uTilt: [0, 0], uPx: PX }), []);
  const uniforms = useDerivedValue(() => ({ ...still, uOn: lit.value, uTime: lit.value > 0.01 ? (clock.value / 1000) % 600 : 0 }), [still]);
  const place = useAnimatedStyle(() => ({ opacity: lit.value, transform: [{ translateY: y.value - BOX / 2 }] }));
  return (
    // it lies over keys and instrument: touches must go through
    <Animated.View style={[{ position: 'absolute', left: (W - BOX) / 2, top: 0, width: BOX, height: BOX, alignItems: 'center' }, place]} pointerEvents="none">
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        <Fill>
          <Shader source={effect} uniforms={uniforms} />
        </Fill>
      </Canvas>
      <Text style={s.label}>{label}</Text>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  label: {
    position: 'absolute', top: BOX / 2 + RING + 14, fontFamily: FONT, fontSize: 13, fontWeight: '700', letterSpacing: 0.4, color: '#ffc68a', textAlign: 'center',
    backgroundColor: 'rgba(0,0,0,0.62)', paddingHorizontal: 9, paddingVertical: 3, borderRadius: 9, overflow: 'hidden',
  },
});
