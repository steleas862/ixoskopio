import { useEffect, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia';
import { Easing, useDerivedValue, useSharedValue, withRepeat, withSequence, withSpring, withTiming } from 'react-native-reanimated';

import type { LampState } from '../lib/magnet';
import { ALARM, CREAM, DIM, FAINT, FONT, PX, rgb, type Tilt } from './room';
import { LAMP } from './surfaces';

const effect = Skia.RuntimeEffect.Make(LAMP)!;
const SIZE = 46;

/** A sign of the check: dark, lit, listening (breathing) or missing (red). */
export function Lamp({ label, value, state, color, tilt }: { label: string; value: string | null; state: LampState; color: string; tilt: Tilt }) {
  const on = useSharedValue(0);
  useEffect(() => {
    if (state === 1) on.value = withSequence(withTiming(1.5, { duration: 50 }), withSpring(1, { damping: 12, stiffness: 120 }));
    else if (state === 3) on.value = withTiming(0.95, { duration: 90 });
    else if (state === 2) on.value = withRepeat(withSequence(withTiming(0.34, { duration: 330, easing: Easing.inOut(Easing.quad) }), withTiming(0.05, { duration: 330, easing: Easing.inOut(Easing.quad) })), -1);
    else on.value = withTiming(0, { duration: 260 });
  }, [state, on]);
  const still = useMemo(() => ({ uSize: [SIZE, SIZE], uRad: 7.5, uCol: rgb(state === 3 ? ALARM : color), uPx: PX }), [state, color]);
  const uniforms = useDerivedValue(() => ({ ...still, uOn: on.value, uTilt: [tilt.x.value, tilt.y.value] }), [still]);
  return (
    <View style={s.lamp}>
      <Canvas style={{ width: SIZE, height: SIZE, margin: -10 }} pointerEvents="none">
        <Fill>
          <Shader source={effect} uniforms={uniforms} />
        </Fill>
      </Canvas>
      <View style={{ marginLeft: 8 }}>
        <Text style={[s.label, { color: state === 0 ? FAINT : state === 3 ? ALARM : CREAM }]}>{label}</Text>
        <Text style={s.value}>{state === 2 && !value ? 'ακούω' : state === 3 && !value ? 'όχι' : value ?? '–'}</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  lamp: { flexDirection: 'row', alignItems: 'center' },
  label: { fontFamily: FONT, fontSize: 11.5, fontWeight: '600', letterSpacing: 1.3 },
  value: { fontFamily: FONT, fontSize: 13, color: DIM, fontVariant: ['tabular-nums'], marginTop: 1 },
});
