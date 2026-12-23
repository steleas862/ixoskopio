import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Canvas, Fill, Shader, Skia, useClock } from '@shopify/react-native-skia';
import Animated, { Easing, makeMutable, useAnimatedStyle, useDerivedValue, useSharedValue, withDelay, withSequence, withSpring, withTiming } from 'react-native-reanimated';

import { feel, hush, touch } from '../lib/feel';
import { senseName, type Sense } from '../lib/sense';
import { Card, CardText, CardTitle } from './Card';
import { Aperture, Back, Bars, Dot, Key } from './Key';
import { ALARM, AMBER, CREAM, DIM, FAINT, FONT, PX, glide, useTilt } from './room';
import { LENS } from './shader';

const effect = Skia.RuntimeEffect.Make(LENS)!;
/** dB above zero with the ring full. */
const FULL = 30;

/** go: which way to turn, on the screen; far: degrees still to go; cm: along the surface. */
/** near: it is ahead, cm = how far. */
export type Turn = { kind: 'none' | 'scan' | 'go' | 'near' | 'here'; why?: 'back' | 'look' | 'far'; x: number; y: number; far: number; cm: number };
export type HissView = { zeroing: number; over: number; least: number;
  /** Too weak to draw, but there: heard over a second and a half. */
  faint: boolean; best: number; trend: number; turn: Turn };
/** Where the arrows point; written with every movement of the phone, without drawing the screen again. */
export function makePointer() {
  return { x: makeMutable(1), y: makeMutable(0), go: makeMutable(0), scan: makeMutable(0), far: makeMutable(0), lock: makeMutable(0) };
}
export type Pointer = ReturnType<typeof makePointer>;
const swing = { damping: 20, stiffness: 190, mass: 0.7 };
export function pointTo(p: Pointer, t: Turn | null) {
  glide(p.go, t?.kind === 'go' ? 1 : 0, { duration: 240 });
  glide(p.scan, t?.kind === 'scan' ? 1 : 0, { duration: 320 });
  if (t?.kind === 'go') {
    p.x.value = withSpring(t.x, swing);
    p.y.value = withSpring(t.y, swing);
    p.far.value = withSpring(Math.min(1, t.far / 40), swing);
  }
  if (t?.kind === 'near') glide(p.lock, 0.5, { duration: 420, easing: Easing.out(Easing.cubic) });
  else if (t?.kind !== 'here') glide(p.lock, 0, { duration: 260 });
  else glide(p.lock, 1, { duration: 520, easing: Easing.out(Easing.back(1.4)) });
}

/** Leak mode: the instrument's ring as a lens over the camera. The coloured dots on the picture are drawn below it. */
export function Leak({ width: W, height: H, cy, zeroS, hiss, pointer, measuring, recording, startsIn, left, sense, onSense, onZero, onPhoto, onRecord, onEnd }: {
  width: number;
  height: number;
  /** Height of the crosshair on the screen. */
  cy: number;
  zeroS: number;
  hiss: HissView | null;
  pointer: Pointer;
  /** False until the first zero. */
  measuring: boolean;
  recording: boolean;
  /** Counting down to a recording, 0 = not. */
  startsIn: number;
  /** Recording: seconds left. */
  left: number;
  /** How little counts as something; the key at the top changes it. */
  sense: Sense;
  onSense: () => void;
  onZero: () => void;
  onPhoto: () => void;
  /** label: what is being recorded, for the file's name. */
  onRecord: (label: string) => void;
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
  const [ask, setAsk] = useState(false);
  const [what, setWhat] = useState(0);
  const [far, setFar] = useState(1);

  const zeroing = measuring && (!hiss || hiss.zeroing > 0);
  const heard = !!hiss && !zeroing && hiss.over >= hiss.least;
  const faint = !!hiss && !zeroing && !heard && hiss.faint;
  const turn = hiss && !zeroing ? hiss.turn : null;
  const here = turn?.kind === 'here';
  const pointed = heard || turn?.kind === 'near' || turn?.kind === 'go';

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
    const v = heard ? 0.12 + 0.88 * Math.sqrt(Math.min(1, hiss.over / FULL)) : 0.09 * Math.max(0, hiss.over / hiss.least) ** 2;
    level.value = withSpring(v, { damping: 20, stiffness: 170 });
    glide(peak, here ? 1 : 0, { duration: 160 });
  }, [hiss, heard, here, zeroing, level, peak]);

  // found: a flash, and a touch that cannot be missed
  const found = useRef(false);
  useEffect(() => {
    if (here && !found.current) {
      click.value = withSequence(withTiming(1, { duration: 1 }), withTiming(0, { duration: 760, easing: Easing.out(Easing.quad) }));
      feel('lock');
    }
    found.current = here;
  }, [here, click]);
  // how long nothing has been heard, seconds
  const quietSince = useRef(0);
  if (!measuring || zeroing || heard || faint || (hiss && hiss.best > 1.6 * hiss.least)) quietSince.current = 0;
  else if (!quietSince.current) quietSince.current = Date.now();
  const quietFor = quietSince.current ? (Date.now() - quietSince.current) / 1000 : 0;

  // a new direction: one small knock
  const word = turn?.kind === 'go' ? wordOf(turn) : null;
  const said = useRef<string | null>(null);
  useEffect(() => {
    if (word && word !== said.current && !recording) touch('tick');
    said.current = word;
  }, [word, recording]);

  const still = useMemo(() => ({ uSize: [W, H], uUnit: unit, uPx: PX, uCy: cy, uAC: 1, uDC: 0, uWarn: 0 }), [W, H, unit, cy]);
  const t = useDerivedValue(() => (level.value > 0.01 || pointer.go.value > 0.01 || pointer.scan.value > 0.01 || pointer.lock.value > 0.01 ? (clock.value / 1000) % 600 : 0));
  const uniforms = useDerivedValue(
    () => ({
      ...still, uT: t.value, uLevel: level.value, uZero: zero.value, uWake: wake.value, uPeak: peak.value, uClick: click.value,
      uDir: [pointer.x.value, pointer.y.value], uGo: pointer.go.value, uScan: pointer.scan.value, uFar: pointer.far.value, uLock: pointer.lock.value,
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

  const [title, text] = startsIn > 0
    ? [`Ξεκινάει σε ${startsIn}`, what === 0 ? 'Πάτα τον αναπτήρα τώρα, χωρίς φλόγα.' : 'Κράτα το κινητό ακίνητο.']
    : recording
    ? [`Γράφει · ${left}`, 'Κράτα το κινητό ακίνητο μέχρι να τελειώσει.']
    : !measuring
      ? ['Ένα μέτρο μακριά', 'Μακριά από τις σωλήνες, με ό,τι δουλεύει γύρω να συνεχίσει. Πάτα Μηδενισμός και κράτα το ακίνητο.']
      : zeroing
        ? ['Κράτα το ακίνητο', 'Ακούω τον θόρυβο του χώρου.']
        : here
          ? ['Εδώ είναι', 'Βάλε σαπουνάδα εδώ για να σιγουρευτείς.']
          : turn?.kind === 'near'
            ? ['Πλησίασε', `Είναι μπροστά σου, περίπου ${Math.max(5, Math.round(turn.cm / 5) * 5)} cm.`]
          : word
            ? turn!.why === 'far'
              ? [`Πήγαινε ${word}`, 'Από εκεί έρχεται.']
            : turn!.why === 'back'
              ? [`Γύρνα ${word}`, turn!.cm >= 3 ? `Το δυνατό σημείο είναι ${Math.round(turn!.cm)} cm ${word}.` : 'Σχεδόν εκεί.']
              : hiss!.trend > 0
                ? [`Συνέχισε ${word}`, 'Δυναμώνει.']
                : [`Δες και ${word}`, 'Μήπως εκεί είναι πιο δυνατό.']
            : heard
              ? ['Ακούγεται σφύριγμα', 'Πέρνα αργά γύρω από εδώ.']
              : faint
                ? ['Κάτι ακούγεται αχνά', 'Κούνα το αργά στο πλάι και πάνω-κάτω.']
              : quietFor > 12
                ? ['Δεν ακούω σφύριγμα', 'Μήπως έπαιζε ήδη στον μηδενισμό; Ξανακάν\' τον.']
                : ['Ψάξε αργά', 'Πέρνα το κινητό μπροστά από τις σωλήνες, 10-20 cm μακριά.'];
  const color = here ? ALARM : pointed || faint ? AMBER : FAINT;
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
        <View style={{ alignItems: 'center', gap: 3 }}>
          <Text style={s.topText}>ΔΙΑΡΡΟΗ</Text>
          <Text style={s.topSmall}>Ευαισθησία: {senseName(sense)}</Text>
        </View>
        <Key icon={<Bars on={sense + 1} />} accessibilityLabel={`Ευαισθησία: ${senseName(sense)}`} onPress={onSense} tilt={tilt} width={46} height={46} radius={23} />
      </Animated.View>

      <Animated.View style={[s.panel, { top: words, bottom: small ? 14 : 34 }, style]} pointerEvents="box-none">
        <View style={{ alignItems: 'center' }} pointerEvents="none">
          {measuring && (
            <View style={s.numberRow}>
              <Text style={[s.number, small && { fontSize: 44, lineHeight: 48 }, { color: pointed || faint || zeroing ? CREAM : FAINT }]}>
                {zeroing ? Math.max(1, Math.ceil(hiss?.zeroing || zeroS)) : `+${dB(hiss!.over)}`}
              </Text>
              <Text style={[s.unit, { color }]}>{zeroing ? 's' : 'dB'}</Text>
              {!zeroing && hiss!.best > hiss!.least && <Text style={s.best}>μέγιστο +{dB(hiss!.best)}</Text>}
            </View>
          )}
          <Text style={[s.title, { color: here ? ALARM : CREAM }]} numberOfLines={1} adjustsFontSizeToFit>{title}</Text>
          <Text style={s.text} numberOfLines={3}>{text}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'center' }}>
          <Key
            label={!measuring ? 'ΜΗΔΕΝΙΣΜΟΣ' : zeroing ? 'ΜΕΤΡΑΕΙ' : 'ΞΑΝΑ ΜΗΔΕΝΙΣΜΟΣ'}
            onPress={press} tilt={tilt} width={W - 40 - 2 * side - 24} height={side}
            look={measuring ? 'dark' : 'copper'} led={measuring ? AMBER : undefined} lit={zeroing} disabled={zeroing || recording || startsIn > 0}
          />
          <Key icon={<Aperture />} accessibilityLabel="Φωτογραφία" onPress={() => { feel('shot'); onPhoto(); }} tilt={tilt} width={side} height={side} radius={side / 2} disabled={!measuring || zeroing} />
          <Key
            icon={<Dot color={recording ? '#ff3b2e' : '#8f2a22'} />} accessibilityLabel="Εγγραφή δοκιμής" onPress={() => setAsk(true)}
            tilt={tilt} width={side} height={side} radius={side / 2} disabled={!measuring || zeroing || recording || startsIn > 0}
          />
        </View>
      </Animated.View>

      {ask && (
        <View style={s.askBack}>
          <Card style={{ marginHorizontal: 16, marginBottom: small ? 14 : 30 }}>
            <CardTitle>Τι γράφουμε;</CardTitle>
            <View style={s.row}>
              {SOURCES.map((o, i) => (
                <Key key={o.id} label={o.name} onPress={() => setWhat(i)} tilt={tilt} width={(W - 72 - 20) * (i === 0 ? 0.42 : 0.29)} height={50} led={AMBER} lit={what === i} />
              ))}
            </View>
            {what < 2 && (
              <>
                <CardText>Πόσο μακριά είναι από την πάνω άκρη του κινητού;</CardText>
                <View style={s.row}>
                  {DISTANCES.map((o, i) => (
                    <Key key={o} label={o} onPress={() => setFar(i)} tilt={tilt} width={(W - 72 - 20) / 3} height={50} led={AMBER} lit={far === i} />
                  ))}
                </View>
              </>
            )}
            <CardText>
              {what === 0
                ? 'Το αέριο του αναπτήρα παίρνει φωτιά: άνοιξε παράθυρο, και καμία φλόγα, τσιγάρο ή σπίθα κοντά. Κράτα το πατημένο 10 δευτερόλεπτα, όχι παραπάνω.'
                : what === 1
                  ? 'Μόνο άζωτο, ποτέ ψυκτικό επίτηδες. Κράτα το κινητό ακίνητο.'
                  : 'Ο χώρος όπως είναι, χωρίς σφύριγμα. Χρειάζεται για σύγκριση.'}
            </CardText>
            <View style={s.row}>
              <Key
                label="ΕΓΓΡΑΦΗ" tilt={tilt} width={(W - 72 - 10) * 0.62} height={54} look="copper"
                onPress={() => {
                  setAsk(false);
                  onRecord(what === 2 ? 'leak-none' : `leak-${SOURCES[what].id}-${DISTANCES[far].replace(' ', '')}`);
                }}
              />
              <Key label="ΑΚΥΡΟ" onPress={() => setAsk(false)} tilt={tilt} width={(W - 72 - 10) * 0.38} height={54} />
            </View>
          </Card>
        </View>
      )}
    </View>
  );
}

const SOURCES = [
  { id: 'lighter', name: 'ΑΝΑΠΤΗΡΑΣ' },
  { id: 'nitrogen', name: 'ΑΖΩΤΟ' },
  { id: 'none', name: 'ΤΙΠΟΤΑ' },
];
const DISTANCES = ['5 cm', '30 cm', '1 m'];

/** One decimal while it is small: that is where it matters. */
const dB = (v: number) => (v < 9.95 ? Math.max(0, v).toFixed(1).replace('.', ',') : String(Math.round(v)));

function wordOf(t: Turn) {
  return Math.abs(t.x) >= Math.abs(t.y) ? (t.x > 0 ? 'δεξιά' : 'αριστερά') : t.y > 0 ? 'κάτω' : 'πάνω';
}

const s = StyleSheet.create({
  askBack: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  row: { flexDirection: 'row', gap: 10 },
  top: { position: 'absolute', top: 58, left: 20, right: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topSmall: { fontFamily: FONT, fontSize: 11.5, color: FAINT },
  topText: { fontFamily: FONT, fontSize: 13, fontWeight: '600', letterSpacing: 3.2, color: DIM },
  panel: { position: 'absolute', left: 20, right: 20, justifyContent: 'space-between' },
  numberRow: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  number: { fontFamily: FONT, fontSize: 58, lineHeight: 62, fontWeight: '200', letterSpacing: -2, fontVariant: ['tabular-nums'] },
  unit: { fontFamily: FONT, fontSize: 18 },
  best: { fontFamily: FONT, fontSize: 14, color: DIM, marginLeft: 10, fontVariant: ['tabular-nums'] },
  title: { fontFamily: FONT, fontSize: 22, fontWeight: '600', marginBottom: 4 },
  text: { fontFamily: FONT, fontSize: 15, lineHeight: 20.5, color: DIM, textAlign: 'center' },
});
