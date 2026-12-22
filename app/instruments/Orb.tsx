import { useEffect, useMemo } from 'react';
import { Canvas, Fill, Shader, Skia, useClock } from '@shopify/react-native-skia';
import { Easing, makeMutable, useDerivedValue, withSpring, withTiming } from 'react-native-reanimated';

import { ORB } from './orb';
import { GLASS } from './shader';
import { PX, glide, type Tilt } from './room';

const effect = Skia.RuntimeEffect.Make(ORB(GLASS))!;

/** Where the light leans, and how alive it is. */
export function makeAim() {
  return {
    x: makeMutable(0), y: makeMutable(0), ahead: makeMutable(0),
    strength: makeMutable(0), energy: makeMutable(0), listen: makeMutable(1), warm: makeMutable(0.4), spread: makeMutable(0.35),
    go: makeMutable(0), sure: makeMutable(0),
  };
}
export type Aim = ReturnType<typeof makeAim>;

const quick = { damping: 22, stiffness: 160, mass: 0.7 };
/** The sound, in units from the middle of the ring (y down); null = nothing heard. Called with every movement of the phone. */
export function pointAt(aim: Aim, to: { x: number; y: number } | null, ahead: boolean) {
  glide(aim.go, to && !ahead ? 1 : 0, { duration: to && !ahead ? 260 : 180 });
  glide(aim.listen, to ? 0 : 1, { duration: to ? 350 : 900 });
  if (!to) return;
  const far = Math.hypot(to.x, to.y);
  const k = far > 0.6 ? 0.6 / far : 1;
  aim.x.value = withSpring(to.x * k, quick);
  aim.y.value = withSpring(to.y * k, quick);
  glide(aim.ahead, ahead ? 1 : 0, { duration: ahead ? 260 : 420, easing: Easing.out(Easing.quad) });
}

export function Orb({ aim, tilt, width, height, cy, unit }: { aim: Aim; tilt: Tilt; width: number; height: number; cy: number; unit: number }) {
  const clock = useClock();
  const wake = useMemo(() => makeMutable(0), []);
  useEffect(() => {
    wake.value = withTiming(1, { duration: 1100, easing: Easing.out(Easing.cubic) });
  }, [wake]);
  const still = useMemo(() => ({ uSize: [width, height], uUnit: unit, uPx: PX, uCy: cy }), [width, height, unit, cy]);
  const uniforms = useDerivedValue(
    () => ({
      ...still, uT: (clock.value / 1000) % 3600, uWake: wake.value, uTilt: [tilt.x.value, tilt.y.value], uAim: [aim.x.value, aim.y.value],
      uStrength: aim.strength.value, uEnergy: aim.energy.value, uAhead: aim.ahead.value, uListen: aim.listen.value, uWarm: aim.warm.value, uSpread: aim.spread.value,
      uGo: aim.go.value, uSure: aim.sure.value,
    }),
    [still],
  );
  return (
    <Canvas style={{ width, height }} pointerEvents="none">
      <Fill>
        <Shader source={effect} uniforms={uniforms} />
      </Fill>
    </Canvas>
  );
}
