import { useMemo } from 'react';
import { Canvas, Fill, FilterMode, ImageShader, MipmapMode, Shader, Skia, useClock, useImage, type SkImage } from '@shopify/react-native-skia';
import { makeMutable, useDerivedValue, type SharedValue } from 'react-native-reanimated';

import { PX, type Tilt } from './room';
import { INSTRUMENT } from './shader';
import leakShape from '../assets/leak/shape.json';
import relayShape from '../assets/relay/shape.json';
import valveShape from '../assets/valve/shape.json';

export type Kind = 'leak' | 'valve' | 'relay';

const effect = Skia.RuntimeEffect.Make(INSTRUMENT)!;
const sampling = { filter: FilterMode.Linear, mipmap: MipmapMode.None };

const LOOK = {
  leak: { shape: leakShape, coil: [0.5, 0.534], // the gap under the nut
    obj: 0.94, flow: [0.42, 0.8, 1], lines: 0, tall: 1 },
  valve: { shape: valveShape, coil: [0.5, 0.565], obj: 0.9, flow: [0.42, 0.8, 1], lines: 1, tall: 0 },
  relay: { shape: relayShape, coil: [0.5, 0.6], obj: 0.9, flow: [1, 0.55, 0.2], lines: 1, tall: 0 },
} as const;

/** Everything on the instrument that moves. */
export function makeGauge() {
  return {
    level: makeMutable(0), ac: makeMutable(1), dc: makeMutable(0),
    move: makeMutable(0), flow: makeMutable(0), jet: makeMutable(0),
    click: makeMutable(0), warn: makeMutable(0), zero: makeMutable(-1), wake: makeMutable(0),
  };
}
export type Gauge = ReturnType<typeof makeGauge>;

/** The ten pictures of one object: six lights, glow, mask, the moving part, depth. Kept while the tools are open. */
function usePictures(kind: Kind) {
  const P = {
    leak: [
      require('../assets/leak/k0.jpg'), require('../assets/leak/k1.jpg'), require('../assets/leak/k2.jpg'), require('../assets/leak/k3.jpg'), require('../assets/leak/k4.jpg'),
      require('../assets/leak/k5.jpg'), require('../assets/leak/glow.jpg'), require('../assets/leak/mask.jpg'), require('../assets/leak/moved.jpg'), require('../assets/leak/depth.jpg'),
    ],
    valve: [
      require('../assets/valve/k0.jpg'), require('../assets/valve/k1.jpg'), require('../assets/valve/k2.jpg'), require('../assets/valve/k3.jpg'), require('../assets/valve/k4.jpg'),
      require('../assets/valve/k5.jpg'), require('../assets/valve/glow.jpg'), require('../assets/valve/mask.jpg'), require('../assets/valve/moved.jpg'), require('../assets/valve/depth.jpg'),
    ],
    relay: [
      require('../assets/relay/k0.jpg'), require('../assets/relay/k1.jpg'), require('../assets/relay/k2.jpg'), require('../assets/relay/k3.jpg'), require('../assets/relay/k4.jpg'),
      require('../assets/relay/k5.jpg'), require('../assets/relay/glow.jpg'), require('../assets/relay/mask.jpg'), require('../assets/relay/moved.jpg'), require('../assets/relay/depth.jpg'),
    ],
  }[kind];
  // the number of pictures never changes, so these hooks always run in the same order
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const all = P.map((p) => useImage(p));
  return all.every(Boolean) ? (all as SkImage[]) : null;
}
export function useAllPictures(): Record<Kind, SkImage[] | null> {
  return { leak: usePictures('leak'), valve: usePictures('valve'), relay: usePictures('relay') };
}

export function Instrument({ kind, pictures, gauge: g, tilt, width, height, unit }: {
  kind: Kind;
  pictures: SkImage[] | null;
  gauge: Gauge;
  tilt: Tilt;
  width: number;
  height: number;
  /** The instrument's own width; the canvas around it only catches its light. */
  unit: number;
}) {
  const clock = useClock();
  const look = LOOK[kind];
  const still = useMemo(
    () => ({
      uSize: [width, height], uUnit: unit, uPx: PX, uImg: look.shape.size, uCrop: look.shape.crop, uCoil: [...look.coil], uObj: look.obj,
      uFlowCol: [...look.flow], uLines: look.lines, uTall: look.tall,
    }),
    [look, width, height, unit],
  );
  // time only runs while something on the instrument is alive: a dark one costs nothing
  const t = useDerivedValue(() => {
    const alive = g.level.value > 0.01 || g.flow.value > 0.01 || g.jet.value > 0.01 || g.warn.value > 0.01;
    return alive ? (clock.value / 1000) % 600 : 0;
  });
  const uniforms = useDerivedValue(
    () => ({
      ...still,
      uT: t.value, uLevel: g.level.value, uAC: g.ac.value, uDC: g.dc.value, uMove: g.move.value, uFlow: g.flow.value, uPhase: t.value,
      uJet: g.jet.value, uClick: g.click.value, uWarn: g.warn.value, uZero: g.zero.value, uWake: g.wake.value,
      uTilt: [tilt.x.value, tilt.y.value],
    }),
    [still],
  );
  return (
    <Canvas style={{ width, height }} pointerEvents="none">
      {pictures && (
        <Fill>
          <Shader source={effect} uniforms={uniforms as SharedValue<any>}>
            {pictures.map((p, i) => (
              <ImageShader key={i} image={p} fit="none" tx="clamp" ty="clamp" sampling={sampling} />
            ))}
          </Shader>
        </Fill>
      )}
    </Canvas>
  );
}
