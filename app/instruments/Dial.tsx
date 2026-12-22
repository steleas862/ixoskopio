import { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia';
import Animated, { interpolate, useAnimatedStyle, useDerivedValue, withSpring, type SharedValue } from 'react-native-reanimated';

import { feel } from '../lib/feel';
import { AMBER, CREAM, FONT, PX, type Tilt } from './room';
import { DIAL } from './surfaces';

const effect = Skia.RuntimeEffect.Make(DIAL)!;
const D = Math.PI / 180;
/** Between two tools, and between two marks. */
const STOP = 20 * D;
const MARK = 2 * D;

/**
 * Turns to choose a tool. `at` is the tool under the needle, with fractions while turning.
 * Every mark that passes the needle ticks; a tool falls into its stop.
 */
export function Dial({ names, start, at, onPick, tilt, wake, width: W, height: H, top = 48 }: {
  names: string[];
  /** The tool it opens at. */
  start: number;
  at: SharedValue<number>;
  onPick: (i: number) => void;
  tilt: Tilt;
  wake: SharedValue<number>;
  width: number;
  height: number;
  /** From the top of the canvas to the rim. */
  top?: number;
}) {
  const disc = W * 1.25;
  const live = useRef({ from: start, mark: Math.round((start * STOP) / MARK), stop: start, now: start }).current;
  const pick = useRef(onPick);
  pick.current = onPick;

  const go = (v: number, clicks: boolean) => {
    const x = Math.max(-0.35, Math.min(names.length - 0.65, v));
    // past the ends it resists
    live.now = x < 0 ? x * 0.55 : x > names.length - 1 ? names.length - 1 + (x - names.length + 1) * 0.55 : x;
    at.value = live.now;
    const mark = Math.round((live.now * STOP) / MARK);
    const stop = Math.round(live.now);
    if (clicks && stop !== live.stop) feel('stop');
    else if (clicks && mark !== live.mark) feel('tick');
    if (stop !== live.stop) pick.current(stop);
    live.mark = mark;
    live.stop = stop;
  };
  const settle = (v: number, speed: number) => {
    const to = Math.max(0, Math.min(names.length - 1, Math.round(v + Math.max(-0.6, Math.min(0.6, speed * 0.25)))));
    if (to !== live.stop) {
      feel('stop');
      pick.current(to);
    }
    live.stop = to;
    live.now = to;
    live.mark = Math.round((to * STOP) / MARK);
    at.value = withSpring(to, { damping: 17, stiffness: 210, mass: 0.8 });
  };

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          live.from = live.now;
        },
        onPanResponderMove: (_, g) => go(live.from - g.dx / (disc * STOP), true),
        onPanResponderRelease: (_, g) => {
          // a tap beside the needle goes to that tool
          if (Math.abs(g.dx) < 6 && Math.abs(g.dy) < 10) {
            const side = g.x0 - W / 2;
            if (Math.abs(side) > 70) settle(live.now + Math.sign(side), 0);
            else settle(live.now, 0);
          } else settle(live.now, (-g.vx * 1000) / (disc * STOP));
        },
        onPanResponderTerminate: () => settle(live.now, 0),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [disc, W, names.length],
  );

  const still = useMemo(() => ({ uSize: [W, H], uDisc: disc, uTop: top, uStep: MARK, uPx: PX }), [W, H, disc, top]);
  const uniforms = useDerivedValue(() => ({ ...still, uTurn: -at.value * STOP, uWake: wake.value, uTilt: [tilt.x.value, tilt.y.value] }), [still]);

  return (
    <View style={{ width: W, height: H }} {...pan.panHandlers} accessibilityRole="adjustable" accessibilityLabel="Επιλογή εργαλείου">
      <Canvas style={{ width: W, height: H }} pointerEvents="none">
        <Fill>
          <Shader source={effect} uniforms={uniforms} />
        </Fill>
      </Canvas>
      {names.map((n, i) => (
        <Name key={n} text={n} index={i} at={at} wake={wake} disc={disc} cx={W / 2} cy={top + disc} />
      ))}
      <View pointerEvents="none" style={[s.needle, { left: W / 2 - 1.25, top: top - 44 }]} />
    </View>
  );
}

/** A name engraved on the disc, turning with it. */
function Name({ text, index, at, wake, disc, cx, cy }: { text: string; index: number; at: SharedValue<number>; wake: SharedValue<number>; disc: number; cx: number; cy: number }) {
  const style = useAnimatedStyle(() => {
    const off = index - at.value;
    const a = off * STOP;
    const r = disc - 36;
    return {
      opacity: interpolate(Math.abs(off), [0, 0.5, 1.15], [1, 0.45, 0.28], 'clamp') * wake.value,
      transform: [{ translateX: cx + Math.sin(a) * r - 80 }, { translateY: cy - Math.cos(a) * r - 12 }, { rotate: `${a}rad` }],
    };
  });
  return (
    <Animated.View pointerEvents="none" style={[s.name, style]}>
      <Text style={s.nameText} numberOfLines={1}>{text}</Text>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  needle: {
    position: 'absolute', width: 2.5, height: 44, borderRadius: 2, backgroundColor: AMBER,
    shadowColor: '#ff6a1a', shadowOpacity: 1, shadowRadius: 7, shadowOffset: { width: 0, height: 0 },
  },
  name: { position: 'absolute', left: 0, top: 0, width: 160, height: 24, alignItems: 'center', justifyContent: 'center' },
  nameText: { fontFamily: FONT, fontSize: 13.5, fontWeight: '600', letterSpacing: 2.2, color: CREAM },
});
