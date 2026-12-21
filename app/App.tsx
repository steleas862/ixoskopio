import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';

import StereoDirection, { type StartResult } from './modules/stereo-direction';

// ---------- look ----------
const HUD = '#8ef25e';
const HUD2 = 'rgba(142,242,94,0.55)';
const HUD3 = 'rgba(142,242,94,0.22)';
const AMB = '#ffb21a';
const RED = '#ff3d2e';
const BG = '#070906';
const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

const BANDS = [
  { label: 'ΟΛΑ', lo: 80, hi: 12000 },
  { label: 'ΒΟΥΗΤΟ', lo: 40, hi: 400 },
  { label: 'ΦΩΝΗ', lo: 400, hi: 2500 },
  { label: 'ΣΦΥΡΙΓΜΑ', lo: 2500, hi: 14000 },
];

/** Field of view of the camera's long side, degrees (iPhone main camera, approx.). */
const LONG_FOV = 64;
/** Within this many degrees the source counts as "straight ahead". */
const AHEAD = 6;

export default function App() {
  const [cam, requestCam] = useCameraPermissions();
  const [mic, requestMic] = useMicrophonePermissions();
  const [go, setGo] = useState(false);
  const [denied, setDenied] = useState(false);

  if (go && cam?.granted && mic?.granted) return <Scope />;

  const start = async () => {
    const c = cam?.granted ? cam : await requestCam();
    const m = mic?.granted ? mic : await requestMic();
    if (c.granted && m.granted) setGo(true);
    else setDenied(true);
  };
  return <Intro onStart={start} denied={denied} />;
}

// ---------- intro ----------
function Intro({ onStart, denied }: { onStart: () => void; denied: boolean }) {
  return (
    <View style={s.intro}>
      <StatusBar style="light" />
      <View style={s.hazard}>
        {Array.from({ length: 24 }, (_, i) => (
          <View key={i} style={[s.hazardBar, { left: i * 22 - 10 }]} />
        ))}
      </View>
      <Text style={s.cls}>// ΑΚΟΥΣΤΙΚΟΣ ΕΝΤΟΠΙΣΜΟΣ · MK-2</Text>
      <Text style={s.title} numberOfLines={1} adjustsFontSizeToFit>
        ΗΧΟΣΚΟΠΙΟ
      </Text>
      <Text style={s.lead}>
        Στρέψε την κάμερα και θα σου δείξει αμέσως αν ο ήχος έρχεται από αριστερά, δεξιά ή μπροστά σου.
      </Text>
      <View style={s.proc}>
        <Text style={s.procHead}>ΔΙΑΔΙΚΑΣΙΑ</Text>
        {[
          'Κράτα το κινητό όρθιο, με την κάμερα προς τα έξω.',
          'Γύρνα προς τη μεριά που δείχνει το κόκκινο σημάδι.',
          'Όταν γράψει ΜΠΡΟΣΤΑ ΣΟΥ και νιώσεις δόνηση, η πηγή είναι στο κέντρο.',
        ].map((t, i) => (
          <View key={i} style={s.step}>
            <Text style={s.stepNo}>0{i + 1}</Text>
            <Text style={s.stepText}>{t}</Text>
          </View>
        ))}
      </View>
      <Pressable onPress={onStart} style={({ pressed }) => [s.go, pressed && { opacity: 0.8 }]}>
        <Text style={s.goText}>ΕΝΑΡΞΗ</Text>
      </Pressable>
      {denied && (
        <Text style={s.err}>
          Χρειάζεται άδεια για κάμερα και μικρόφωνο: Ρυθμίσεις → Εφαρμογές → Ηχοσκόπιο.
        </Text>
      )}
      <Text style={s.note}>
        Ακούει από τα στερεοφωνικά μικρόφωνα του iPhone. Δεν ξεχωρίζει μπροστά από πίσω: αν δεν βλέπεις την πηγή,
        γύρνα ανάποδα. Τίποτα δεν ηχογραφείται και τίποτα δεν φεύγει από το κινητό.
      </Text>
    </View>
  );
}

// ---------- scope ----------
type Reading = { angle: number; conf: number; level: number };

function Scope() {
  useKeepAwake();
  const { width: W, height: H } = useWindowDimensions();
  const [info, setInfo] = useState<StartResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [band, setBand] = useState(0);
  const [flip, setFlip] = useState(false);
  const [r, setR] = useState<Reading>({ angle: 0, conf: 0, level: -90 });

  const angleAnim = useRef(new Animated.Value(0)).current;
  const smooth = useRef({ angle: 0, conf: 0, locked: false });
  const flipRef = useRef(flip);
  flipRef.current = flip;

  // Microphones on while the app is in front.
  useEffect(() => {
    let alive = true;
    const start = () =>
      StereoDirection.start()
        .then((res) => alive && (setInfo(res), setError(null)))
        .catch((e) => alive && setError(String(e?.message ?? e)));
    start();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') start();
      else StereoDirection.stop();
    });
    return () => {
      alive = false;
      sub.remove();
      StereoDirection.stop();
    };
  }, []);

  useEffect(() => {
    StereoDirection.setBand(BANDS[band].lo, BANDS[band].hi);
  }, [band]);

  useEffect(() => {
    const sub = StereoDirection.addListener('onDirection', (e) => {
      const m = smooth.current;
      const a = flipRef.current ? -e.angle : e.angle;
      // Follow quickly when the sound is clear, hold still when it is not.
      m.angle += (a - m.angle) * (0.12 + 0.5 * e.confidence);
      m.conf += (e.confidence - m.conf) * 0.3;
      Animated.timing(angleAnim, { toValue: m.angle, duration: 70, useNativeDriver: true }).start();
      const locked = m.conf > 0.35 && Math.abs(m.angle) < AHEAD;
      if (locked && !m.locked) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      m.locked = locked;
      setR({ angle: m.angle, conf: m.conf, level: e.level });
    });
    return () => sub.remove();
  }, [angleAnim]);

  // Camera geometry: where an angle lands on screen.
  const cx = W / 2;
  const f = H / 2 / Math.tan(((LONG_FOV / 2) * Math.PI) / 180);
  const halfFov = (Math.atan(cx / f) * 180) / Math.PI;
  const steps = [-89, -75, -60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60, 75, 89];
  const imgX = angleAnim.interpolate({
    inputRange: steps,
    outputRange: steps.map((d) => Math.max(-cx - 80, Math.min(cx + 80, f * Math.tan((d * Math.PI) / 180)))),
    extrapolate: 'clamp',
  });
  const stripW = W - 40;
  const stripX = angleAnim.interpolate({ inputRange: [-90, 90], outputRange: [-stripW / 2, stripW / 2], extrapolate: 'clamp' });

  const heard = r.conf > 0.15;
  const ahead = heard && Math.abs(r.angle) < AHEAD;
  const onImage = heard && Math.abs(r.angle) < halfFov - 2;
  const deg = Math.round(Math.abs(r.angle));
  const cue = !heard
    ? 'ΑΝΑΜΟΝΗ ΗΧΟΥ'
    : ahead
      ? '● ΜΠΡΟΣΤΑ ΣΟΥ'
      : r.angle < 0
        ? `◀ ΑΡΙΣΤΕΡΑ ${deg}°`
        : `ΔΕΞΙΑ ${deg}° ▶`;
  const cueColor = !heard ? HUD2 : ahead ? RED : AMB;
  const status = error
    ? 'ΣΦΑΛΜΑ ΜΙΚΡΟΦΩΝΟΥ'
    : !info
      ? 'ΕΚΚΙΝΗΣΗ'
      : info.stereo
        ? 'ΣΤΕΡΕΟ ●'
        : 'ΜΟΝΟ · ΔΕΝ ΥΠΟΣΤΗΡΙΖΕΤΑΙ';
  const levelPct = Math.max(0, Math.min(1, (r.level + 90) / 70));

  return (
    <View style={s.fill}>
      <StatusBar style="light" />
      <CameraView style={StyleSheet.absoluteFill} facing="back" mode="picture" mute />
      <View style={[StyleSheet.absoluteFill, s.tint]} pointerEvents="none" />

      {/* frame corners */}
      <Corners x0={14} y0={110} x1={W - 14} y1={H - 190} />

      {/* reticle */}
      <View pointerEvents="none" style={[s.abs, { left: cx - 60, top: H / 2 - 60, width: 120, height: 120 }]}>
        <View style={[s.line, { left: 0, top: 59, width: 44, height: 2 }]} />
        <View style={[s.line, { right: 0, top: 59, width: 44, height: 2 }]} />
        <View style={[s.line, { left: 59, top: 0, width: 2, height: 44 }]} />
        <View style={[s.line, { left: 59, bottom: 0, width: 2, height: 44 }]} />
        <View style={[s.dot, { backgroundColor: ahead ? RED : HUD }]} />
      </View>

      {/* target brackets on the image */}
      {onImage && (
        <Animated.View
          pointerEvents="none"
          style={[
            s.abs,
            { left: cx - 34, top: H / 2 - 34, width: 68, height: 68, opacity: 0.4 + 0.6 * r.conf },
            { transform: [{ translateX: imgX }] },
          ]}
        >
          <Brackets size={68} color={RED} />
        </Animated.View>
      )}

      {/* off-screen arrow */}
      {heard && !onImage && (
        <View style={[s.abs, s.edge, r.angle < 0 ? { left: 18 } : { right: 18 }, { top: H / 2 - 30 }]}>
          <Text style={s.edgeArrow}>{r.angle < 0 ? '◀◀' : '▶▶'}</Text>
          <Text style={s.edgeDeg}>{deg}°</Text>
        </View>
      )}

      {/* top bar */}
      <View style={s.top}>
        <Text style={s.brand}>ΗΧΟΣΚΟΠΙΟ</Text>
        <Pressable onLongPress={() => setFlip((v) => !v)} hitSlop={10}>
          <Text style={[s.status, { color: error || (info && !info.stereo) ? AMB : HUD }]}>
            {status}
            {flip ? ' · Α↔Δ' : ''}
          </Text>
        </Pressable>
      </View>

      {/* big cue */}
      <View style={[s.abs, { left: 0, right: 0, top: H / 2 + 76, alignItems: 'center' }]} pointerEvents="none">
        <Text style={[s.cue, { color: cueColor, borderColor: cueColor }]}>{cue}</Text>
      </View>

      {/* bottom: bearing strip, level, band */}
      <View style={s.bottom}>
        <View style={{ width: stripW, height: 46 }}>
          {Array.from({ length: 13 }, (_, i) => {
            const d = -90 + i * 15;
            const major = d % 45 === 0;
            return (
              <View key={d} style={[s.tickWrap, { left: ((d + 90) / 180) * stripW - 20 }]}>
                <View style={[s.tick, { height: major ? 14 : 8, opacity: major ? 1 : 0.6 }]} />
                {major && <Text style={s.tickLabel}>{d === 0 ? '0' : d < 0 ? `Α${-d}` : `Δ${d}`}</Text>}
              </View>
            );
          })}
          <Animated.View
            style={[s.marker, { left: stripW / 2 - 8, opacity: heard ? 1 : 0.25 }, { transform: [{ translateX: stripX }] }]}
          />
        </View>
        <View style={s.levelRow}>
          <View style={s.levelTrack}>
            <View style={[s.levelFill, { width: `${levelPct * 100}%` }]} />
          </View>
          <Pressable
            onPress={() => setBand((b) => (b + 1) % BANDS.length)}
            style={({ pressed }) => [s.bandBtn, pressed && { opacity: 0.7 }]}
          >
            <Text style={s.bandText}>ΖΩΝΗ: {BANDS[band].label}</Text>
          </Pressable>
        </View>
        {error && <Text style={s.err}>{error}</Text>}
        {info && !info.stereo && (
          <Text style={s.err}>Αυτό το iPhone δεν δίνει στερεοφωνικό ήχο από τα μικρόφωνά του, οπότε δεν μπορεί να βρει κατεύθυνση.</Text>
        )}
      </View>
    </View>
  );
}

function Corners({ x0, y0, x1, y1 }: { x0: number; y0: number; x1: number; y1: number }) {
  const L = 22;
  const c = (style: object) => <View pointerEvents="none" style={[s.abs, s.corner, style]} />;
  return (
    <>
      {c({ left: x0, top: y0, width: L, height: L, borderLeftWidth: 2, borderTopWidth: 2 })}
      {c({ left: x1 - L, top: y0, width: L, height: L, borderRightWidth: 2, borderTopWidth: 2 })}
      {c({ left: x0, top: y1 - L, width: L, height: L, borderLeftWidth: 2, borderBottomWidth: 2 })}
      {c({ left: x1 - L, top: y1 - L, width: L, height: L, borderRightWidth: 2, borderBottomWidth: 2 })}
    </>
  );
}

function Brackets({ size, color }: { size: number; color: string }) {
  const L = 16;
  const b = { position: 'absolute' as const, width: L, height: L, borderColor: color };
  return (
    <View style={{ width: size, height: size }}>
      <View style={[b, { left: 0, top: 0, borderLeftWidth: 3, borderTopWidth: 3 }]} />
      <View style={[b, { right: 0, top: 0, borderRightWidth: 3, borderTopWidth: 3 }]} />
      <View style={[b, { left: 0, bottom: 0, borderLeftWidth: 3, borderBottomWidth: 3 }]} />
      <View style={[b, { right: 0, bottom: 0, borderRightWidth: 3, borderBottomWidth: 3 }]} />
      <View style={{ position: 'absolute', left: size / 2 - 1, top: size / 2 - 7, width: 2, height: 14, backgroundColor: color }} />
      <View style={{ position: 'absolute', left: size / 2 - 7, top: size / 2 - 1, width: 14, height: 2, backgroundColor: color }} />
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: BG },
  abs: { position: 'absolute' },
  tint: { backgroundColor: 'rgba(4,12,3,0.28)' },
  corner: { borderColor: HUD2 },
  line: { position: 'absolute', backgroundColor: HUD },
  dot: { position: 'absolute', left: 56, top: 56, width: 8, height: 8, borderRadius: 4 },
  edge: { alignItems: 'center', backgroundColor: 'rgba(5,8,4,0.8)', borderWidth: 1, borderColor: RED, paddingHorizontal: 10, paddingVertical: 6 },
  edgeArrow: { color: RED, fontFamily: MONO, fontSize: 26, fontWeight: '700' },
  edgeDeg: { color: RED, fontFamily: MONO, fontSize: 14, fontWeight: '700' },
  top: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    paddingTop: 58,
    paddingHorizontal: 16,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(4,6,3,0.75)',
    borderBottomWidth: 1,
    borderBottomColor: HUD3,
  },
  brand: { color: HUD, fontFamily: MONO, fontSize: 20, fontWeight: '800', letterSpacing: 2 },
  status: { fontFamily: MONO, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  cue: {
    fontFamily: MONO,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
    backgroundColor: 'rgba(5,8,4,0.82)',
    overflow: 'hidden',
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 14,
    paddingBottom: 38,
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(6,9,5,0.92)',
    borderTopWidth: 1,
    borderTopColor: HUD2,
  },
  tickWrap: { position: 'absolute', top: 0, width: 40, alignItems: 'center' },
  tick: { width: 2, backgroundColor: HUD },
  tickLabel: { color: HUD2, fontFamily: MONO, fontSize: 11, marginTop: 4 },
  marker: {
    position: 'absolute',
    top: 0,
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderTopWidth: 14,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: RED,
  },
  levelRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, width: '100%' },
  levelTrack: { flex: 1, height: 8, backgroundColor: HUD3 },
  levelFill: { height: 8, backgroundColor: HUD },
  bandBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1, borderColor: HUD2 },
  bandText: { color: HUD, fontFamily: MONO, fontSize: 13, fontWeight: '700', letterSpacing: 1 },
  err: { color: AMB, fontSize: 13, paddingHorizontal: 20, textAlign: 'center' },

  intro: { flex: 1, backgroundColor: BG, paddingHorizontal: 22, paddingTop: 70, gap: 16 },
  hazard: { position: 'absolute', top: 0, left: 0, right: 0, height: 10, overflow: 'hidden', backgroundColor: '#111' },
  hazardBar: { position: 'absolute', top: -4, width: 11, height: 20, backgroundColor: AMB, transform: [{ skewX: '-40deg' }] },
  cls: { color: HUD2, fontFamily: MONO, fontSize: 11, letterSpacing: 2, fontWeight: '700' },
  title: { color: HUD, fontSize: 48, fontWeight: '900', letterSpacing: 1, marginTop: -6 },
  lead: { color: '#d4dccd', fontSize: 16, lineHeight: 23 },
  proc: { borderWidth: 1, borderColor: HUD3, padding: 14, gap: 12 },
  procHead: { color: AMB, fontFamily: MONO, fontSize: 11, letterSpacing: 2, fontWeight: '700' },
  step: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  stepNo: { color: HUD, fontFamily: MONO, fontSize: 12, fontWeight: '700', borderWidth: 1, borderColor: HUD2, paddingHorizontal: 6, paddingVertical: 3 },
  stepText: { flex: 1, color: '#e8eee2', fontSize: 15, lineHeight: 21 },
  go: { backgroundColor: HUD, minHeight: 58, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  goText: { color: '#071005', fontSize: 22, fontWeight: '900', letterSpacing: 4 },
  note: { color: '#97a38e', fontSize: 12.5, lineHeight: 18 },
});
