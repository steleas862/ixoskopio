import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia';
import Animated, { useAnimatedStyle, useDerivedValue, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { feel } from '../lib/feel';
import { AMBER, CREAM, FONT, PX, rgb, type Tilt } from './room';
import { KEY, KEY_ROOM } from './surfaces';

const effect = Skia.RuntimeEffect.Make(KEY)!;

/** Bodies: black anodised, copper, and nothing around it (for corners). */
const BODY = {
  dark: { body: [0.034, 0.035, 0.039], metal: 0, ink: CREAM },
  copper: { body: [0.86, 0.36, 0.16], metal: 1, ink: '#1c0b03' },
} as const;

/** A key with travel: it sinks under the finger, clicks when it lands and when it comes back. */
export function Key({ label, icon, onPress, tilt, width, height = 60, radius, look = 'dark', led, lit = false, disabled = false, style, accessibilityLabel }: {
  label?: string;
  icon?: ReactNode;
  onPress: () => void;
  tilt: Tilt;
  width: number;
  height?: number;
  radius?: number;
  look?: keyof typeof BODY;
  /** Colour of the light on the key; none = no light. */
  led?: string;
  lit?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
  accessibilityLabel?: string;
}) {
  const press = useSharedValue(0);
  const light = useSharedValue(led ? 0 : -1);
  useEffect(() => {
    light.value = led ? withTiming(lit ? 1 : 0, { duration: 180 }) : -1;
  }, [led, lit, light]);
  const down = useRef(false);
  const b = BODY[look];
  const w = width + 2 * KEY_ROOM;
  const h = height + 2 * KEY_ROOM;
  const still = useMemo(
    () => ({ uSize: [w, h], uR: radius ?? Math.min(18, height / 2), uBody: [...b.body], uMetal: b.metal, uLed: rgb(led ?? AMBER), uPx: PX, uWell: 1 }),
    [w, h, radius, height, b, led],
  );
  const uniforms = useDerivedValue(() => ({ ...still, uPress: press.value, uLit: light.value, uTilt: [tilt.x.value, tilt.y.value] }), [still]);
  const ink = useAnimatedStyle(() => ({ transform: [{ translateY: press.value * 1.1 }, { scale: 1 - press.value * 0.022 }], opacity: 1 - press.value * 0.22 }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      disabled={disabled}
      hitSlop={6}
      onPressIn={() => {
        down.current = true;
        press.value = withTiming(1, { duration: 45 });
        feel('down');
      }}
      onPressOut={() => {
        if (down.current) feel('up');
        down.current = false;
        press.value = withSpring(0, { damping: 13, stiffness: 420, mass: 0.7 });
      }}
      onPress={onPress}
      style={[{ width, height, opacity: disabled ? 0.45 : 1 }, style]}
    >
      <Canvas style={{ position: 'absolute', left: -KEY_ROOM, top: -KEY_ROOM, width: w, height: h }} pointerEvents="none">
        <Fill>
          <Shader source={effect} uniforms={uniforms} />
        </Fill>
      </Canvas>
      <Animated.View style={[StyleSheet.absoluteFill, s.ink, led ? { paddingTop: 7 } : null, ink]} pointerEvents="none">
        {icon}
        {!!label && (
          <Text style={[s.label, { color: b.ink }]} numberOfLines={1} adjustsFontSizeToFit>
            {label}
          </Text>
        )}
      </Animated.View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  ink: { alignItems: 'center', justifyContent: 'center', gap: 3, paddingHorizontal: 10 },
  label: { fontFamily: FONT, fontSize: 13.5, fontWeight: '600', letterSpacing: 1.1 },
});

/** Small drawn signs, so no icon font is needed. */
export function Cross({ color = CREAM, size = 15 }: { color?: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {[45, -45].map((r) => (
        <View key={r} style={{ position: 'absolute', width: size * 1.15, height: 1.8, borderRadius: 1, backgroundColor: color, transform: [{ rotate: `${r}deg` }] }} />
      ))}
    </View>
  );
}
export function Back({ color = CREAM, size = 11 }: { color?: string; size?: number }) {
  return <View style={{ width: size, height: size, marginLeft: size * 0.4, borderLeftWidth: 2.2, borderBottomWidth: 2.2, borderColor: color, transform: [{ rotate: '45deg' }] }} />;
}
export function Aperture({ color = CREAM, size = 23 }: { color?: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size, borderWidth: 2, borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size * 0.4, height: size * 0.4, borderRadius: size, borderWidth: 2, borderColor: color }} />
    </View>
  );
}
export function Dot({ color, size = 15 }: { color: string; size?: number }) {
  return (
    <View style={{ width: size + 6, height: size + 6, borderRadius: size, borderWidth: 2, borderColor: CREAM, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size - 4, height: size - 4, borderRadius: size, backgroundColor: color }} />
    </View>
  );
}
/** A point on an edge: where to touch. */
export function Touch({ color = CREAM }: { color?: string }) {
  return (
    <View style={{ width: 20, height: 20, alignItems: 'center' }}>
      <View style={{ width: 20, height: 2.2, borderRadius: 1, backgroundColor: color }} />
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#ffa64a', marginTop: 2.5 }} />
      <View style={{ width: 2, height: 7, borderRadius: 1, backgroundColor: color, marginTop: 2 }} />
    </View>
  );
}
/** Three rising bars, `on` of them lit. */
export function Bars({ on }: { on: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}>
      {[7, 11, 15].map((h, i) => (
        <View key={h} style={{ width: 3.4, height: h, borderRadius: 1.2, backgroundColor: i < on ? '#ffa64a' : 'rgba(255,255,255,0.22)' }} />
      ))}
    </View>
  );
}
export function Lines({ color = CREAM }: { color?: string }) {
  return (
    <View style={{ gap: 4.5 }}>
      {[16, 11, 16].map((w, i) => (
        <View key={i} style={{ width: w, height: 2, borderRadius: 1, backgroundColor: color }} />
      ))}
    </View>
  );
}
