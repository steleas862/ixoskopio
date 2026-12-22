import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Canvas, Fill, Shader, Skia, useClock } from '@shopify/react-native-skia';
import Animated, { Easing, useAnimatedStyle, useDerivedValue, useSharedValue, withDelay, withSequence, withSpring, withTiming } from 'react-native-reanimated';

import { feel, hush } from '../lib/feel';
import { Aperture, Back, Dot, Key } from './Key';
import { ALARM, AMBER, CREAM, DIM, FAINT, FONT, PX, useTilt } from './room';
import { LENS } from './shader';

const effect = Skia.RuntimeEffect.Make(LENS)!;
/** dB above zero with the ring full. */
const FULL = 45;

export type HissView = { zeroing: number; over: number; least: number; best: number; trend: number };

/** Leak mode: the instrument's ring as a lens over the camera. The coloured dots on the picture are drawn below it. */
export function Leak({ width: W, height: H, cy, zeroS, hiss, measuring, recording, left, onZero, onPhoto, onRecord, onEnd }: {
  width: number;
  height: number;
  /** Height of the crosshair on the screen. */
  cy: number;
  zeroS: number;
  hiss: HissView | null;
  /** False until the first zero. */
  measuring: boolean;
  recording: boolean;
  /** Recording: seconds left. */
  left: number;
  onZero: () => void;
  onPhoto: () => void;
  onRecord: () => void;
  onEnd: () => void;
}) {
  const tilt = useTilt();
  const clock = useClock();
  const level = useSharedValue(0);
  const zero = useSharedValue(-1);
  const wake = useSharedValue(0);
  const peak = useSharedValue(0);
  const click = useSharedValue(0);
  const [asked, setAsked] = useState(false); // key pressed, native side about to start
  const unit = Math.min(W, H * 0.462);

  const zeroing = measuring && (!hiss || hiss.zeroing > 0);
  const heard = !!hiss && !zeroing && hiss.over >= hiss.least;
  const top = heard && hiss!.best > hiss!.least + 4 && hiss!.over >= hiss!.best - 2;

  useEffect(() => {
    wake.value = withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) });
    return () => {
      hush(false);
    };
  }, [wake]);

  const was = useRef(false);
  useEffect(() => {
    if (zeroing) {
      zero.value = withTiming(1 - (hiss?.zeroing ?? zeroS) / zeroS, { duration: 140, easing: Easing.linear });
      level.value = withTiming(0, { duration: 160 });
    } else if (was.current && measuring) {
      hush(false);
      zero.value = withSequence(withTiming(1, { duration: 60 }), withDelay(240, withTiming(-1, { duration: 1 })));
      click.value = withSequence(withTiming(1, { duration: 1 }), withTiming(0, { duration: 700, easing: Easing.out(Easing.quad) }));
      feel('ready');
    }
    if (zeroing) setAsked(false);
    was.current = zeroing;
  }, [zeroing, hiss?.zeroing, measuring, zeroS, zero, level, click]);

  useEffect(() => {
    if (!hiss || zeroing) return;
    const v = heard ? 0.14 + 0.86 * Math.min(1, hiss.over / FULL) : 0.09 * Math.max(0, hiss.over / Math.max(1, hiss.least)) ** 2;
    level.value = withSpring(v, { damping: 20, stiffness: 170 });
    peak.value = withTiming(top ? 1 : 0, { duration: 160 });
  }, [hiss, heard, top, zeroing, level, peak]);

  const still = useMemo(() => ({ uSize: [W, H], uUnit: unit, uPx: PX, uCy: cy, uAC: 1, uDC: 0, uWarn: 0 }), [W, H, unit, cy]);
  const t = useDerivedValue(() => (level.value > 0.01 ? (clock.value / 1000) % 600 : 0));
  const uniforms = useDerivedValue(
    () => ({
      ...still, uT: t.value, uLevel: level.value, uZero: zero.value, uWake: wake.value, uPeak: peak.value, uClick: click.value,
      uTilt: [tilt.x.value, tilt.y.value],
    }),
    [still],
  );
  const style = useAnimatedStyle(() => ({ opacity: wake.value, transform: [{ translateY: 16 * (1 - wake.value) }] }));

  const press = () => {
    if (asked) return;
    setAsked(true);
    // the key's own sound must not end up in the zero
    setTimeout(() => {
      hush(true);
      onZero();
    }, 260);
  };

  const [title, text] = recording
    ? [`Γράφει · ${left}`, 'Κράτα το κινητό ακίνητο μέχρι να τελειώσει.']
    : !measuring
      ? ['Ένα μέτρο μακριά', 'Μακριά από τις σωλήνες, με ό,τι δουλεύει γύρω να συνεχίσει. Πάτα Μηδενισμός και κράτα το ακίνητο.']
      : zeroing
        ? ['Κράτα το ακίνητο', 'Ακούω τον θόρυβο του χώρου.']
        : !heard
          ? hiss!.best > hiss!.least
            ? ['Εδώ όχι', 'Γύρνα εκεί που βάφτηκε κόκκινο.']
            : ['Ησυχία', 'Πέρνα αργά πάνω από τη σωλήνα, 5 με 10 πόντους μακριά.']
          : top
            ? ['Το πιο δυνατό σημείο', 'Βάλε σαπουνάδα εδώ για να σιγουρευτείς.']
            : hiss!.trend > 0
              ? ['Δυναμώνει', 'Συνέχισε προς τα εκεί.']
              : hiss!.trend < 0
                ? ['Αδυνατίζει', 'Γύρνα λίγο πίσω.']
                : ['Ακούγεται σφύριγμα', 'Πέρνα αργά γύρω από εδώ.'];
  const color = top ? ALARM : heard ? AMBER : FAINT;
  const words = cy + unit * 0.5 + 8;
  const small = H < 760;
  const side = small ? 48 : 60;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        <Fill>
          <Shader source={effect} uniforms={uniforms} />
        </Fill>
      </Canvas>

      <Animated.View style={[s.top, style]}>
        <Key icon={<Back />} accessibilityLabel="Τέλος" onPress={onEnd} tilt={tilt} width={46} height={46} radius={23} />
        <Text style={s.topText}>ΔΙΑΡΡΟΗ</Text>
        <View style={{ width: 46 }} />
      </Animated.View>

      <Animated.View style={[s.panel, { top: words, bottom: small ? 14 : 34 }, style]} pointerEvents="box-none">
        <View style={{ alignItems: 'center' }} pointerEvents="none">
          {measuring && (
            <View style={s.numberRow}>
              <Text style={[s.number, small && { fontSize: 44, lineHeight: 48 }, { color: heard || zeroing ? CREAM : FAINT }]}>
                {zeroing ? Math.max(1, Math.ceil(hiss?.zeroing || zeroS)) : `+${Math.max(0, Math.round(hiss!.over))}`}
              </Text>
              <Text style={[s.unit, { color }]}>{zeroing ? 's' : 'dB'}</Text>
              {!zeroing && hiss!.best > hiss!.least && <Text style={s.best}>μέγιστο +{Math.round(hiss!.best)}</Text>}
            </View>
          )}
          <Text style={[s.title, { color: top ? ALARM : CREAM }]} numberOfLines={1} adjustsFontSizeToFit>{title}</Text>
          <Text style={s.text} numberOfLines={3}>{text}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'center' }}>
          <Key
            label={!measuring ? 'ΜΗΔΕΝΙΣΜΟΣ' : zeroing ? 'ΜΕΤΡΑΕΙ' : 'ΞΑΝΑ ΜΗΔΕΝΙΣΜΟΣ'}
            onPress={press} tilt={tilt} width={W - 40 - 2 * side - 24} height={side}
            look={measuring ? 'dark' : 'copper'} led={measuring ? AMBER : undefined} lit={zeroing} disabled={zeroing || recording}
          />
          <Key icon={<Aperture />} accessibilityLabel="Φωτογραφία" onPress={() => { feel('shot'); onPhoto(); }} tilt={tilt} width={side} height={side} radius={side / 2} disabled={!measuring || zeroing} />
          <Key
            icon={<Dot color={recording ? '#ff3b2e' : '#8f2a22'} />} accessibilityLabel="Εγγραφή δοκιμής" onPress={onRecord}
            tilt={tilt} width={side} height={side} radius={side / 2} disabled={!measuring || zeroing || recording}
          />
        </View>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  top: { position: 'absolute', top: 58, left: 20, right: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topText: { fontFamily: FONT, fontSize: 13, fontWeight: '600', letterSpacing: 3.2, color: DIM },
  panel: { position: 'absolute', left: 20, right: 20, justifyContent: 'space-between' },
  numberRow: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  number: { fontFamily: FONT, fontSize: 58, lineHeight: 62, fontWeight: '200', letterSpacing: -2, fontVariant: ['tabular-nums'] },
  unit: { fontFamily: FONT, fontSize: 18 },
  best: { fontFamily: FONT, fontSize: 14, color: DIM, marginLeft: 10, fontVariant: ['tabular-nums'] },
  title: { fontFamily: FONT, fontSize: 22, fontWeight: '600', marginBottom: 4 },
  text: { fontFamily: FONT, fontSize: 15, lineHeight: 20.5, color: DIM, textAlign: 'center' },
});
