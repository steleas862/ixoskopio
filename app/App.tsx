import { useEffect, useMemo, useRef, useState } from 'react';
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
import { useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';

import StereoDirection, { ScopePreview, type HissEvent, type Pose, type SpectrumEvent, type StartResult } from './modules/stereo-direction';
import { BearingFusion, pickTarget, wrap180 } from './lib/fusion';
import { LeakMap, Trend, heatOf, tickEvery } from './lib/leak';
import { soundName } from './lib/sounds';
import {
  Coverage, focalLength, headingOf, normalize, pickMain, place, roomToDevice, spotIsGood,
  type Placement, type Side, type Source, type Spot, type Vec,
} from './lib/spatial';
import { thingName } from './lib/things';

// ---------- look ----------
const HUD = '#8ef25e';
const HUD2 = 'rgba(142,242,94,0.55)';
const HUD3 = 'rgba(142,242,94,0.22)';
const AMB = '#ffb21a';
const RED = '#ff3d2e';
const BG = '#070906';
const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

// Above 1.7 kHz the iPhone's 4 channels point the wrong way (measured on an iPhone 18 Pro: a sound straight
// ahead comes out "below"). Until the app has been taught its microphones, directions use the lower part only.
const RELIABLE_HZ = 1700;
const BANDS = [
  { label: 'ΟΛΑ', lo: 300, hi: RELIABLE_HZ },
  { label: 'ΒΟΥΗΤΟ', lo: 80, hi: 500 },
  { label: 'ΨΗΛΑ', lo: RELIABLE_HZ, hi: 9000 },
];

/** Used until the camera reports its own: field of view of the long side (degrees) and picture shape. */
const LONG_FOV = 64;
const ASPECT = 16 / 9;
/** Within this many degrees the source counts as "straight ahead". */
const AHEAD = 8;
/** Compass tape: pixels per degree. */
const PPD = 3;
const D = Math.PI / 180;

/** Leak mode: seconds of zeroing. */
const ZERO_S = 4;
/** Teaching the microphones: seconds. */
const LEARN_S = 75;
const TURN: Record<Side, string> = {
  front: 'ΔΕΙΞΕ ΤΟ ΗΧΕΙΟ ΜΕ ΤΗΝ ΚΑΜΕΡΑ',
  back: 'ΓΥΡΝΑ ΤΗΝ ΟΘΟΝΗ ΠΡΟΣ ΤΟ ΗΧΕΙΟ',
  top: 'ΔΕΙΞΕ ΤΟ ΗΧΕΙΟ ΜΕ ΤΗΝ ΠΑΝΩ ΑΚΡΗ',
  bottom: 'ΔΕΙΞΕ ΤΟ ΗΧΕΙΟ ΜΕ ΤΗΝ ΚΑΤΩ ΑΚΡΗ',
  left: 'ΓΥΡΝΑ ΤΟ ΑΡΙΣΤΕΡΟ ΠΛΑΪ ΣΤΟ ΗΧΕΙΟ',
  right: 'ΓΥΡΝΑ ΤΟ ΔΕΞΙ ΠΛΑΪ ΣΤΟ ΗΧΕΙΟ',
};

const fromAngles = (h: number, e: number): Vec => [Math.sin(h * D) * Math.cos(e * D), Math.cos(h * D) * Math.cos(e * D), Math.sin(e * D)];
const pad = (n: number, w = 2) => String(Math.round(n)).padStart(w, '0');
const fmtM = (m: number) => (m < 1 ? `${Math.round(m * 20) * 5} cm` : `${m.toFixed(1)} m`);
const fmtHz = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)} kHz` : `${Math.round(hz)} Hz`);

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
      <Text style={s.cls}>// ΑΚΟΥΣΤΙΚΟΣ ΕΝΤΟΠΙΣΜΟΣ · MK-7</Text>
      <Text style={s.title} numberOfLines={1} adjustsFontSizeToFit>
        ΗΧΟΣΚΟΠΙΟ
      </Text>
      <Text style={s.lead}>
        Ακούει με όλα τα μικρόφωνα και ξέρει πού βρίσκεται το κινητό στο δωμάτιο. Περπατάς λίγο, και βρίσκει το σημείο
        από όπου έρχεται ο ήχος.
      </Text>
      <View style={s.proc}>
        <Text style={s.procHead}>ΔΙΑΔΙΚΑΣΙΑ</Text>
        {[
          'Κούνα αργά το κινητό δεξιά-αριστερά στην αρχή, για να καταλάβει το δωμάτιο.',
          'Περπάτα 1 με 2 μέτρα στο πλάι όσο ακούγεται ο ήχος. Το κόκκινο σημάδι καρφώνεται στο σημείο. Ο κύκλος δείχνει πόσο σίγουρο είναι.',
          'Για έναν συγκεκριμένο ήχο πάτα πάνω στο φάσμα, στον τόνο του: θα ακούει μόνο αυτόν. Με το ΦΩΤΟ κρατάς το εύρημα.',
          'Για διαρροή σε σωλήνα πάτα ΔΙΑΡΡΟΗ: μετράει το σφύριγμα που δεν ακούς και βάφει την εικόνα εκεί που δυναμώνει.',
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
        <Text style={s.err}>Χρειάζεται άδεια για κάμερα και μικρόφωνο: Ρυθμίσεις → Εφαρμογές → Ηχοσκόπιο.</Text>
      )}
      <Text style={s.note}>
        Τίποτα δεν φεύγει από το κινητό. Ήχος αποθηκεύεται μόνο αν πατήσεις εσύ ΕΓΓΡΑΦΗ ΔΟΚΙΜΗΣ. Οι φωτογραφίες
        ευρημάτων μπαίνουν στις Φωτογραφίες σου.
      </Text>
    </View>
  );
}

// ---------- scope ----------
type Ui = {
  heard: boolean;
  fixed: boolean; // target pinned in the room
  ambiguous: boolean; // stereo only: front/back not settled yet
  inView: boolean;
  off: number;
  turn: number;
  tilt: number;
  dirX: number;
  dirY: number;
  strength: number;
  level: number;
  heading: number; // relative to start
  sound: string | null;
  bands: number[];
  peakHz: number;
  alive: boolean; // microphones sending
  tonal: boolean; // one endless tone: direction not reliable from one spot
  distance: number | null; // metres to the surface at the source (LiDAR)
  spread: number; // degrees
  age: number; // seconds since last heard
  seen: string | null; // what the camera sees there
  others: { id: number; x: number; y: number }[]; // weaker sources in the picture
  spot: boolean; // the point in the room is known
  places: number; // places listened from
  err: number; // metres, uncertainty of the distance
  share: number; // learning: directions covered, 0..1
  left: number; // recording: seconds left
  dots: { x: number; y: number; on: boolean; now: boolean }[];
  turnTo: string | null; // learning: which side of the phone is missing
  hiss: { zeroing: number; over: number; least: number; best: number; trend: number } | null;
  heat: { id: string; x: number; y: number; r: number; heat: 0 | 1 | 2 }[]; // leak mode: dots on the picture
};

const EMPTY_UI: Ui = {
  heard: false, fixed: false, ambiguous: true, inView: false, off: 0, turn: 0, tilt: 0, dirX: 1, dirY: 0, strength: 0,
  level: -90, heading: 0, sound: null, bands: [], peakHz: 0, alive: false, tonal: false,
  distance: null, spread: 20, age: 0, seen: null, others: [], spot: false, places: 0, err: 0, share: 0, left: 0, dots: [],
  turnTo: null, hiss: null, heat: [],
};

function Scope() {
  useKeepAwake();
  const { width: W, height: H } = useWindowDimensions();
  const [info, setInfo] = useState<StartResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [band, setBand] = useState(0);
  const [tone, setTone] = useState<number | null>(null);
  const [flip, setFlip] = useState(false);
  const [menu, setMenu] = useState(false);
  const [learn, setLearn] = useState(0); // 0 off, 1 aim at the loudspeaker, 2 recording
  const [rec, setRec] = useState(0); // 0 off, 1 aim, 2 recording
  const [leak, setLeak] = useState(0); // 0 off, 1 instructions, 2 measuring (zeroing first)
  const [probe, setProbe] = useState<string | null>(null); // result card
  const [toast, setToast] = useState<string | null>(null);
  const [ui, setUi] = useState<Ui>(EMPTY_UI);

  const cx = W / 2;
  const cy = H / 2;
  const f = focalLength(info?.fov || LONG_FOV, info?.aspect || ASPECT, W, H);

  // live values (no re-render)
  const pose = useRef<Pose | null>(null);
  const h0 = useRef<number | null>(null);
  const spatialMode = useRef(false);
  const spot = useRef<Spot | null>(null);
  const sources = useRef<Source[]>([]);
  const main = useRef<Source | null>(null);
  const tonal = useRef(0);
  const seen = useRef<{ name: string; id: number; at: number } | null>(null);
  const fusion = useRef(new BearingFusion()).current;
  const inst = useRef({ angle: 0, conf: 0 });
  const stereoTarget = useRef<{ az: number; ambiguous: boolean } | null>(null);
  const level = useRef(-90);
  const lastAudio = useRef(0);
  const sound = useRef<{ id: string; at: number } | null>(null);
  const spectrum = useRef<SpectrumEvent | null>(null);
  const coverage = useRef<{ map: Coverage; source: Vec } | null>(null);
  const recEnds = useRef(0);
  const hiss = useRef<HissEvent | null>(null);
  const leakMap = useRef(new LeakMap()).current;
  const trend = useRef({ calc: new Trend(), now: 0 }).current;
  const lastAhead = useRef({ d: 0.25, at: 0 });
  const lastTick = useRef(0);
  const startedAt = useRef(0);
  const placement = useRef<Placement | null>(null);
  const locked = useRef(false);
  const wasFixed = useRef(false);
  const flipRef = useRef(flip);
  flipRef.current = flip;

  const tgt = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const tapeX = useRef(new Animated.Value(0)).current;
  const markX = useRef(new Animated.Value(0)).current;

  const say = (t: string) => {
    setToast(t);
    setTimeout(() => setToast((cur) => (cur === t ? null : cur)), 2600);
  };

  /** The source's direction in the room, or null. */
  const targetVec = (): Vec | null => {
    const p = pose.current;
    if (spatialMode.current) {
      const q = spot.current;
      if (p?.placed && spotIsGood(q)) return normalize([q.x - p.px, q.y - p.py, q.z - p.pz]);
      return main.current ? [main.current.x, main.current.y, main.current.z] : null;
    }
    if (!p) return null;
    // stereo: no height information, keep it on the camera's horizon line
    if (stereoTarget.current) return fromAngles(stereoTarget.current.az, p.pitch);
    if (inst.current.conf > 0.15) return fromAngles(p.heading + inst.current.angle, p.pitch);
    return null;
  };

  const placeAll = () => {
    const p = pose.current;
    if (!p) return;
    if (h0.current === null) h0.current = p.heading;
    tapeX.setValue(-(wrap180(p.heading - h0.current) + 360) * PPD);
    const t = targetVec();
    if (!t) {
      placement.current = null;
      return;
    }
    const pl = place(t, p, f, cx, cy, W, H - 230);
    placement.current = pl;
    if (pl.inView) tgt.setValue({ x: pl.x - cx, y: pl.y - cy });
    markX.setValue(Math.max(-cx + 10, Math.min(cx - 10, wrap180(headingOf(t) - p.heading) * PPD)));
  };

  // ---------- start / stop ----------
  const startAudio = () => {
    startedAt.current = Date.now();
    const wantLidar = StereoDirection.getSetting('lidar') !== 'off';
    const wantAR = StereoDirection.getSetting('ar') !== 'off';
    return StereoDirection.start(StereoDirection.getSetting('mode') !== 'stereo', wantLidar, wantAR)
      .then((res) => {
        setInfo(res);
        setError(null);
        spatialMode.current = res.spatial;
        spot.current = null;
        main.current = null;
        // If the microphones stay silent, drop the extras one by one and try again.
        if (res.spatial && (res.ar || res.lidar))
          setTimeout(() => {
            if (lastAudio.current < startedAt.current && Date.now() - startedAt.current < 9000 && AppState.currentState === 'active') {
              StereoDirection.setSetting(res.ar ? 'ar' : 'lidar', 'off');
              say(res.ar ? 'ΤΑ ΜΙΚΡΟΦΩΝΑ ΔΕΝ ΑΠΑΝΤΟΥΝ · ΔΟΚΙΜΑΖΩ ΧΩΡΙΣ 3D' : 'ΤΑ ΜΙΚΡΟΦΩΝΑ ΔΕΝ ΑΠΑΝΤΟΥΝ · ΔΟΚΙΜΑΖΩ ΧΩΡΙΣ LiDAR');
              StereoDirection.stop().then(startAudio);
            }
          }, 7000);
      })
      .catch((e) => setError(String(e?.message ?? e)));
  };

  useEffect(() => {
    startAudio();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') startAudio();
      else StereoDirection.stop();
    });
    return () => {
      sub.remove();
      StereoDirection.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (tone) StereoDirection.setBand(tone / 1.12, tone * 1.12);
    else StereoDirection.setBand(BANDS[band].lo, BANDS[band].hi);
    fusion.reset();
    sources.current = [];
    main.current = null;
    spot.current = null;
    stereoTarget.current = null;
  }, [band, tone, fusion]);

  // ---------- events ----------
  useEffect(() => {
    const now = () => Date.now();
    const afterReading = (conf: number) => {
      const pl = placement.current;
      const fixedNow = spatialMode.current ? spotIsGood(spot.current) || sure(main.current) : !!stereoTarget.current && !stereoTarget.current.ambiguous;
      if (fixedNow && !wasFixed.current) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      wasFixed.current = fixedNow;
      const isLocked = !!pl && conf > 0.2 && pl.off < AHEAD;
      if (isLocked && !locked.current) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      locked.current = isLocked;
    };

    const subs = [
      StereoDirection.addListener('onMotion', (p) => {
        pose.current = p;
        const cov = coverage.current;
        if (cov && p.placed) cov.map.add(roomToDevice(normalize([cov.source[0] - p.px, cov.source[1] - p.py, cov.source[2] - p.pz]), p));
        placeAll();
      }),

      // all microphones (spatial)
      StereoDirection.addListener('onSpatial', (e) => {
        lastAudio.current = now();
        level.current = e.level;
        if (e.poseValid && !pose.current) pose.current = e; // this pose is as old as the sound; onMotion has the newest
        tonal.current = e.tonal;
        sources.current = e.sources;
        spot.current = e.spot ?? null;
        main.current = pickMain(e.sources, main.current?.id ?? null);
        placeAll();
        afterReading(main.current && main.current.age < 1 ? main.current.strength : 0);
      }),

      // stereo fallback
      StereoDirection.addListener('onDirection', (e) => {
        lastAudio.current = now();
        level.current = e.level;
        const a = flipRef.current ? -e.angle : e.angle;
        const m = inst.current;
        m.angle += (a - m.angle) * (0.12 + 0.5 * e.confidence);
        m.conf += (e.confidence - m.conf) * 0.3;
        if (e.poseValid) {
          pose.current = e;
          fusion.add(a, e.axisX, e.axisY, e.confidence, e.heading);
          const est = fusion.estimate();
          stereoTarget.current = est && est.strength > 0.25 ? { az: pickTarget(est, e.heading), ambiguous: est.ambiguous } : null;
        }
        placeAll();
        afterReading(m.conf);
      }),

      StereoDirection.addListener('onSound', (e) => {
        if (e.confidence >= 0.5 && e.id !== 'silence') sound.current = { id: e.id, at: now() };
      }),
      StereoDirection.addListener('onSpectrum', (e) => {
        spectrum.current = e;
      }),

      // leak mode
      StereoDirection.addListener('onHiss', (e) => {
        hiss.current = e;
        if (e.zeroing > 0) return;
        const t = now();
        trend.now = trend.calc.add(t, e.over);
        if (e.ahead) lastAhead.current = { d: e.ahead, at: t };
        // closer than the LiDAR can measure: the surface is right in front
        const d = t - lastAhead.current.at < 400 ? lastAhead.current.d : 0.15;
        if (e.placed && e.over >= e.least) leakMap.add([e.px + e.fx * d, e.py + e.fy * d, e.pz + e.fz * d], e.over);
        const every = tickEvery(e.over, e.least);
        if (every && t - lastTick.current >= every) {
          lastTick.current = t;
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        }
      }),
    ];
    return () => subs.forEach((x) => x.remove());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [W, H, f]);

  // ---------- recordings ----------
  /** The point of the room under the crosshair, from the LiDAR. */
  const pointAhead = (): Vec | null => {
    const p = pose.current;
    const d = StereoDirection.distanceAhead();
    return p?.placed && d ? [p.px + p.fx * d, p.py + p.fy * d, p.pz + p.fz * d] : null;
  };
  const saved = (name: string) =>
    setProbe(`ΑΠΟΘΗΚΕΥΤΗΚΕ.\n\nΕφαρμογή «Αρχεία» → Στο iPhone μου → Ηχοσκόπιο:\n${name}.wav\n${name}.json\n\nΣτείλε μου και τα δύο.`);

  const recordNow = async () => {
    setRec(2);
    recEnds.current = Date.now() + 10000;
    try {
      const name = await StereoDirection.record(leak ? 'leak' : 'test', 10, pointAhead());
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      saved(name);
    } catch (e: any) {
      say(String(e?.message ?? 'ΔΕΝ ΑΠΟΘΗΚΕΥΤΗΚΕ'));
    }
    setRec(0);
  };

  /** Teaching the app this iPhone's microphones: a known sound from a known point, heard from every side of the phone. */
  const learnNow = async () => {
    const at = pointAhead();
    if (!at) {
      say(pose.current?.placed ? 'ΔΕΝ ΒΛΕΠΩ ΑΠΟΣΤΑΣΗ · ΠΛΗΣΙΑΣΕ ΛΙΓΟ' : 'ΚΟΥΝΑ ΛΙΓΟ ΤΟ ΚΙΝΗΤΟ ΝΑ ΒΡΕΙ ΤΟ ΔΩΜΑΤΙΟ');
      return;
    }
    coverage.current = { map: new Coverage(), source: at };
    recEnds.current = Date.now() + LEARN_S * 1000;
    setLearn(2);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const name = await StereoDirection.record('learn', LEARN_S, at);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      saved(name);
    } catch (e: any) {
      say(String(e?.message ?? 'ΔΕΝ ΑΠΟΘΗΚΕΥΤΗΚΕ'));
    }
    coverage.current = null;
    setLearn(0);
  };

  // ---------- leak mode ----------
  const zeroNow = () => {
    leakMap.clear();
    hiss.current = null;
    trend.calc = new Trend();
    trend.now = 0;
    StereoDirection.hiss(ZERO_S);
    setLeak(2);
  };
  const endLeak = () => {
    StereoDirection.hiss(0);
    hiss.current = null;
    leakMap.clear();
    setLeak(0);
  };

  // ---------- what the camera sees at the source: every 2.5 seconds ----------
  useEffect(() => {
    const t = setInterval(async () => {
      const m = main.current;
      const pl = placement.current;
      if (!m || !pl?.inView || !sure(m) || m.age > 3) return;
      try {
        const name = thingName(await StereoDirection.look(pl.x, pl.y, W, H));
        if (name) seen.current = { name, id: m.id, at: Date.now() };
      } catch {
        // no picture this time
      }
    }, 2500);
    return () => clearInterval(t);
  }, [W, H]);

  const switchAR = () => {
    StereoDirection.setSetting('ar', info?.ar ? 'off' : 'on');
    setMenu(false);
    StereoDirection.stop().then(startAudio);
  };

  const switchLidar = () => {
    StereoDirection.setSetting('lidar', info?.lidar ? 'off' : 'on');
    setMenu(false);
    StereoDirection.stop().then(startAudio);
  };

  // ---------- text on screen: 10 times a second ----------
  useEffect(() => {
    const t = setInterval(() => {
      const pl = placement.current;
      const p = pose.current;
      const sp = spectrum.current;
      const snd = sound.current && Date.now() - sound.current.at < 3000 ? soundName(sound.current.id) : null;
      const m = spatialMode.current ? main.current : null;
      const q3 = spotIsGood(spot.current) && p?.placed ? spot.current : null;
      const isTone = tonal.current > 0.5;
      const spatialFixed = !!q3 || (sure(m) && !isTone);
      const cov = coverage.current;
      const others: Ui['others'] = [];
      if (p && m)
        for (const q of sources.current) {
          if (q.id === m.id || q.strength < 0.25 || q.age > 2) continue;
          const o = place([q.x, q.y, q.z], p, f, cx, cy, W, H - 230);
          if (o.inView) others.push({ id: q.id, x: o.x, y: o.y });
        }
      const hs = hiss.current;
      const heat: Ui['heat'] = [];
      if (hs && p?.placed && leakMap.best)
        for (const d of leakMap.top(70)) {
          const v: Vec = [d.p[0] - p.px, d.p[1] - p.py, d.p[2] - p.pz];
          const o = place(normalize(v), p, f, cx, cy, W, H - 230);
          if (!o.inView) continue;
          const r = Math.max(4, Math.min(22, (f * 0.016) / Math.max(0.1, Math.hypot(...v))));
          heat.push({ id: d.p.map((q) => q.toFixed(3)).join(), x: o.x, y: o.y, r, heat: heatOf(d.over, leakMap.best.over) });
        }
      heat.reverse(); // the strongest are drawn last, on top
      const side = cov?.map.next() ?? null;
      setUi({
        turnTo: side ? TURN[side] : null,
        hiss: hs ? { zeroing: hs.zeroing, over: hs.over, least: hs.least, best: leakMap.best?.over ?? 0, trend: trend.now } : null,
        heat,
        heard: !!pl,
        fixed: spatialMode.current ? spatialFixed : !!stereoTarget.current,
        ambiguous: spatialMode.current ? false : stereoTarget.current ? stereoTarget.current.ambiguous : true,
        inView: !!pl && pl.inView,
        off: pl?.off ?? 0,
        turn: pl?.turn ?? 0,
        tilt: pl?.tilt ?? 0,
        // behind you: point left/right (the way to turn), not up/down
        dirX: pl ? (pl.off > 100 ? Math.sign(pl.turn) || 1 : pl.dirX) : 1,
        dirY: pl ? (pl.off > 100 ? 0 : pl.dirY) : 0,
        strength: spatialMode.current ? (m?.strength ?? 0) : inst.current.conf,
        level: level.current,
        heading: p && h0.current !== null ? wrap180(p.heading - h0.current) : 0,
        sound: snd,
        bands: sp?.bands ?? [],
        peakHz: sp?.peakHz ?? 0,
        alive: Date.now() - lastAudio.current < 3000,
        tonal: isTone,
        distance: q3 && p ? Math.hypot(q3.x - p.px, q3.y - p.py, q3.z - p.pz) : m?.distance ?? null,
        spread: q3 ? Math.max(4, Math.atan2(q3.side, Math.max(0.3, q3.distance)) / D) : m?.spread ?? 20,
        age: m?.age ?? 0,
        seen: m && seen.current && seen.current.id === m.id && Date.now() - seen.current.at < 9000 ? seen.current.name : null,
        others,
        spot: !!q3,
        places: spot.current?.places ?? 0,
        err: q3?.along ?? 0,
        share: cov?.map.share ?? 0,
        left: Math.max(0, Math.ceil((recEnds.current - Date.now()) / 1000)),
        dots: cov
          ? cov.map.points.map((d, k) => {
              const [x, y] = Coverage.flat(d);
              return { x, y, on: cov.map.heard.has(k), now: cov.map.now === k };
            })
          : [],
      });
    }, 100);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, W, H]);

  // ---------- actions ----------
  const spMin = spectrum.current?.minHz ?? 40;
  const spMax = spectrum.current?.maxHz ?? 16000;
  const spW = W - 40;
  const onSpectrumTap = (x: number) => {
    const bands = spectrum.current?.bands;
    if (leak || !bands || !bands.length || !Number.isFinite(x)) return;
    const n = bands.length;
    const i = Math.max(0, Math.min(n - 1, Math.floor((x / spW) * n)));
    // snap to the loudest band nearby
    let bi = i;
    for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) if (bands[j] > bands[bi]) bi = j;
    let hz = spMin * Math.pow(spMax / spMin, (bi + 0.5) / n);
    const peak = spectrum.current?.peakHz ?? 0;
    if (peak > 0 && Math.abs(Math.log2(peak / hz)) < 0.35) hz = peak;
    setTone(hz);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    say(`ΚΛΕΙΔΩΜΑ ΣΤΟΝ ΤΟΝΟ ${fmtHz(hz)}`);
  };

  const onBandButton = () => {
    if (tone) setTone(null);
    else setBand((b) => (b + 1) % BANDS.length);
  };

  const takePhoto = async () => {
    const pl = placement.current;
    const d = new Date();
    const stamp = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const lines = [`ΗΧΟΣΚΟΠΙΟ · ${stamp}`];
    if (leak && ui.hiss) {
      const b = leakMap.best;
      lines.push(`ΣΦΥΡΙΓΜΑ 7-17 kHz: +${pad(Math.max(0, ui.hiss.over), 1)} dB ΤΩΡΑ · +${pad(Math.max(0, ui.hiss.best), 1)} dB ΤΟ ΜΕΓΙΣΤΟ`);
      lines.push('ΘΕΛΕΙ ΕΠΙΒΕΒΑΙΩΣΗ ΜΕ ΣΑΠΟΥΝΑΔΑ Ή ΑΝΙΧΝΕΥΤΗ');
      const q = pose.current;
      const o = b && q?.placed ? place(normalize([b.p[0] - q.px, b.p[1] - q.py, b.p[2] - q.pz]), q, f, cx, cy, W, H - 230) : null;
      try {
        await StereoDirection.snapshot(o?.inView ? o.x : null, o?.inView ? o.y : null, W, H, lines);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        say('ΑΠΟΘΗΚΕΥΤΗΚΕ ΣΤΙΣ ΦΩΤΟΓΡΑΦΙΕΣ');
      } catch (e: any) {
        say(String(e?.message ?? 'ΔΕΝ ΑΠΟΘΗΚΕΥΤΗΚΕ'));
      }
      return;
    }
    if (pl) {
      const az = ((Math.round(ui.heading + pl.turn) % 360) + 360) % 360;
      lines.push(`ΣΤΟΧΟΣ: ΑΖ ${pad(az, 3)}° · ΥΨ ${pl.tilt >= 0 ? '+' : '−'}${pad(Math.abs(pl.tilt))}°${pl.off < AHEAD ? ' · ΣΤΟ ΚΕΝΤΡΟ' : ''}`);
    } else lines.push('ΣΤΟΧΟΣ: —');
    if (ui.distance || ui.seen)
      lines.push([ui.distance ? `ΑΠΟΣΤΑΣΗ ${fmtM(ui.distance)}` : null, ui.seen ? `ΕΚΕΙ: ${ui.seen}` : null].filter(Boolean).join(' · '));
    const extra = [ui.sound ? `ΗΧΟΣ: ${ui.sound}` : null, ui.peakHz ? `ΤΟΝΟΣ ${fmtHz(tone ?? ui.peakHz)}` : null, `ΣΤΑΘΜΗ ${pad(Math.max(0, ui.level + 120), 3)}`]
      .filter(Boolean)
      .join(' · ');
    lines.push(extra);
    try {
      await StereoDirection.snapshot(pl?.inView ? pl.x : null, pl?.inView ? pl.y : null, W, H, lines);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      say('ΑΠΟΘΗΚΕΥΤΗΚΕ ΣΤΙΣ ΦΩΤΟΓΡΑΦΙΕΣ');
    } catch (e: any) {
      say(String(e?.message ?? 'ΔΕΝ ΑΠΟΘΗΚΕΥΤΗΚΕ'));
    }
  };

  const switchMode = () => {
    const next = info?.spatial ? 'stereo' : 'spatial';
    StereoDirection.setSetting('mode', next);
    setMenu(false);
    StereoDirection.stop().then(startAudio);
  };

  // ---------- derived ----------
  const { heard, fixed, ambiguous, off, turn, tilt } = ui;
  const spatial = !!info?.spatial;
  const busy = learn > 0 || rec === 1 || !!probe || leak > 0;
  const old = spatial && !ui.spot && ui.age > 1.5;
  const high = spatial && (tone ? tone > RELIABLE_HZ : BANDS[band].lo >= RELIABLE_HZ);
  const maybe = spatial && (high || (ui.tonal && !ui.spot)) && off < AHEAD; // a steady tone can fool the ear, don't promise
  const ahead = heard && off < AHEAD && !maybe;
  const behind = heard && fixed && !ambiguous && off > 100;
  const parts: string[] = [];
  if (Math.abs(turn) >= 5) parts.push(turn < 0 ? `◀ ΑΡΙΣΤΕΡΑ ${pad(Math.abs(turn), 1)}°` : `ΔΕΞΙΑ ${pad(Math.abs(turn), 1)}° ▶`);
  if (spatial && Math.abs(tilt) >= 7) parts.push(tilt > 0 ? `▲ ΠΑΝΩ ${pad(Math.abs(tilt), 1)}°` : `▼ ΚΑΤΩ ${pad(Math.abs(tilt), 1)}°`);
  const cue = !heard
    ? 'ΑΝΑΜΟΝΗ ΗΧΟΥ'
    : ahead
      ? `● ΜΠΡΟΣΤΑ ΣΟΥ${ui.distance ? ` · ${fmtM(ui.distance)}` : ''}`
      : behind
        ? `ΠΙΣΩ ΣΟΥ · ΣΤΡΙΨΕ ${pad(Math.abs(turn), 1)}° ${turn < 0 ? '◀' : '▶'}`
        : maybe
          ? 'ΙΣΩΣ ΜΠΡΟΣΤΑ ΣΟΥ'
          : parts.join(' · ') || '● ΣΧΕΔΟΝ ΜΠΡΟΣΤΑ';
  const cueColor = !heard ? HUD2 : ahead ? RED : AMB;
  const sub = !heard
    ? ''
    : spatial
      ? old
        ? `ΤΕΛΕΥΤΑΙΑ ΘΕΣΗ · ΠΡΙΝ ${Math.round(ui.age)} s`
        : high
          ? 'ΨΗΛΟΣ ΗΧΟΣ · Η ΚΑΤΕΥΘΥΝΣΗ ΔΕΝ ΕΙΝΑΙ ΑΚΡΙΒΗΣ'
          : ui.spot
            ? `ΣΗΜΕΙΟ ΣΤΟ ΔΩΜΑΤΙΟ · ${ui.places} ΘΕΣΕΙΣ · ±${fmtM(ui.err)}`
            : ui.tonal
              ? info?.ar
                ? 'ΣΥΝΕΧΗΣ ΤΟΝΟΣ · ΠΕΡΠΑΤΑ ΓΙΑ ΝΑ ΒΡΕΘΕΙ'
                : 'ΣΥΝΕΧΗΣ ΤΟΝΟΣ · ΔΟΚΙΜΑΣΕ ΑΠΟ ΑΛΛΗ ΘΕΣΗ'
              : fixed
                ? info?.ar
                  ? 'ΠΕΡΠΑΤΑ 1-2 ΜΕΤΡΑ ΣΤΟ ΠΛΑΪ ΓΙΑ ΤΟ ΣΗΜΕΙΟ'
                  : `ΣΤΟΧΟΣ ΚΛΕΙΔΩΜΕΝΟΣ · ±${Math.round(ui.spread)}°`
                : 'ΑΣΘΕΝΕΣ ΣΗΜΑ · ΠΛΗΣΙΑΣΕ Ή ΔΙΑΛΕΞΕ ΤΟΝΟ'
      : fixed && !ambiguous
        ? 'ΣΤΟΧΟΣ ΚΛΕΙΔΩΜΕΝΟΣ ΣΤΟ ΧΩΡΟ'
        : 'ΣΤΡΙΨΕ ΛΙΓΟ ΓΙΑ ΜΠΡΟΣ / ΠΙΣΩ';
  const status = error
    ? 'ΣΦΑΛΜΑ ΜΙΚΡΟΦΩΝΟΥ'
    : !info
      ? 'ΕΚΚΙΝΗΣΗ'
      : spatial
        ? ui.alive
          ? `4 ΚΑΝΑΛΙΑ${info.ar ? ' · 3D' : ''}${info.lidar ? ' · LiDAR' : ''} ●`
          : '4 ΚΑΝΑΛΙΑ · ΧΩΡΙΣ ΣΗΜΑ'
        : info.stereo
          ? 'ΣΤΕΡΕΟ ●'
          : 'ΜΟΝΟ · ΔΕΝ ΥΠΟΣΤΗΡΙΖΕΤΑΙ';
  const statusWarn = !!error || (info && !spatial && !info.stereo) || (spatial && !ui.alive);
  const levelPct = Math.max(0, Math.min(1, (ui.level + 90) / 70));
  const frameTop = 110;
  const frameBottom = H - 240;

  // edge arrow position for a source outside the picture
  const arrowR = Math.min(cx - 50, (frameBottom - frameTop) / 2 - 50);
  const arrowX = cx + ui.dirX * arrowR;
  const arrowY = cy + ui.dirY * arrowR;
  const arrowAngle = Math.atan2(ui.dirY, ui.dirX);
  // circle around the target: the source is most likely inside it
  const sureR = Math.max(40, Math.min(W * 0.46, f * Math.tan(Math.min(40, ui.spread) * D)));

  const ticks = useMemo(
    () =>
      Array.from({ length: 73 }, (_, i) => {
        const d = -360 + i * 10;
        const n = ((d % 360) + 360) % 360;
        const major = n % 30 === 0;
        return (
          <View key={d} style={[s.tickWrap, { left: (d + 360) * PPD - 20 }]}>
            <View style={[s.tick, { height: major ? 14 : 8, opacity: major ? 1 : 0.55 }]} />
            {major && <Text style={s.tickLabel}>{String(n).padStart(3, '0')}</Text>}
          </View>
        );
      }),
    [],
  );

  const toneX = tone ? (Math.log(tone / spMin) / Math.log(spMax / spMin)) * spW : null;

  return (
    <View style={s.fill}>
      <StatusBar style="light" />
      <ScopePreview style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, s.tint]} pointerEvents="none" />

      <Corners x0={14} y0={frameTop} x1={W - 14} y1={frameBottom} />

      {/* reticle */}
      <View pointerEvents="none" style={[s.abs, { left: cx - 60, top: cy - 60, width: 120, height: 120 }]}>
        <View style={[s.line, { left: 0, top: 59, width: 44, height: 2 }]} />
        <View style={[s.line, { right: 0, top: 59, width: 44, height: 2 }]} />
        <View style={[s.line, { left: 59, top: 0, width: 2, height: 44 }]} />
        <View style={[s.line, { left: 59, bottom: 0, width: 2, height: 44 }]} />
        <View style={[s.dot, { backgroundColor: ahead ? RED : HUD }]} />
      </View>

      {/* leak mode: where the hiss was how strong */}
      {leak === 2 &&
        ui.heat.map((d) => (
          <View
            key={d.id}
            pointerEvents="none"
            style={[
              s.abs,
              {
                left: d.x - d.r, top: d.y - d.r, width: 2 * d.r, height: 2 * d.r, borderRadius: d.r,
                backgroundColor: d.heat === 2 ? 'rgba(255,61,46,0.75)' : d.heat === 1 ? 'rgba(255,178,26,0.55)' : 'rgba(142,242,94,0.3)',
              },
            ]}
          />
        ))}

      {/* weaker sources */}
      {!busy &&
        ui.others.map((o) => (
          <View key={o.id} pointerEvents="none" style={[s.abs, s.other, { left: o.x - 9, top: o.y - 9 }]} />
        ))}

      {/* target on the picture */}
      {heard && ui.inView && !busy && (
        <Animated.View
          pointerEvents="none"
          style={[s.abs, { left: cx - 34, top: cy - 34, width: 68, height: 68, opacity: old ? 0.45 : 0.5 + 0.5 * Math.min(1, ui.strength + 0.3) }, { transform: tgt.getTranslateTransform() }]}
        >
          {spatial && (
            <View style={[s.abs, s.sure, { left: 34 - sureR, top: 34 - sureR, width: 2 * sureR, height: 2 * sureR, borderRadius: sureR, borderStyle: fixed ? 'solid' : 'dashed' }]} />
          )}
          {!ahead && ui.distance !== null && (
            <View style={[s.abs, { left: -40, right: -40, top: 72, alignItems: 'center' }]}>
              <Text style={s.arrowDeg}>{fmtM(ui.distance)}</Text>
            </View>
          )}
          {!spatial && <View style={[s.beam, { top: frameTop - cy + 34, height: frameBottom - frameTop, borderStyle: fixed && !ambiguous ? 'solid' : 'dashed' }]} />}
          <Brackets size={68} color={RED} />
        </Animated.View>
      )}

      {/* arrow towards a source outside the picture */}
      {heard && !ui.inView && !busy && (
        <>
          <View pointerEvents="none" style={[s.abs, { left: arrowX - 22, top: arrowY - 22, width: 44, height: 44, transform: [{ rotate: `${arrowAngle}rad` }] }]}>
            <Text style={s.arrow}>➤</Text>
          </View>
          <View pointerEvents="none" style={[s.abs, { left: arrowX - 40, top: arrowY + (ui.dirY > 0.3 ? -54 : 26), width: 80, alignItems: 'center' }]}>
            <Text style={s.arrowDeg}>{pad(off, 1)}°</Text>
          </View>
        </>
      )}

      {/* top bar */}
      <View style={s.top}>
        <Text style={s.brand}>ΗΧΟΣΚΟΠΙΟ</Text>
        <Pressable onLongPress={() => setMenu(true)} onPress={() => setMenu(true)} hitSlop={10}>
          <Text style={[s.status, { color: statusWarn ? AMB : HUD }]}>
            {status}
            {flip ? ' · Α↔Δ' : ''}
          </Text>
        </Pressable>
      </View>

      {/* what the sound is */}
      {(ui.sound || (ui.seen && ui.inView)) && !busy && (
        <View style={[s.abs, { left: 0, right: 0, top: frameTop + 14, alignItems: 'center', gap: 6 }]} pointerEvents="none">
          {ui.sound && <Text style={s.soundTag}>ΗΧΟΣ: {ui.sound}</Text>}
          {ui.seen && ui.inView && <Text style={s.seenTag}>ΕΚΕΙ ΒΛΕΠΩ: {ui.seen}</Text>}
        </View>
      )}

      {/* big cue */}
      {!busy && (
        <View style={[s.abs, { left: 12, right: 12, top: cy + 76, alignItems: 'center', gap: 6 }]} pointerEvents="none">
          <Text style={[s.cue, { color: cueColor, borderColor: cueColor }]} numberOfLines={1} adjustsFontSizeToFit>
            {cue}
          </Text>
          {!!sub && <Text style={[s.subCue, { color: fixed ? HUD : AMB }]}>{sub}</Text>}
        </View>
      )}

      {/* leak mode */}
      {leak === 1 && (
        <View style={[s.abs, s.card, { left: 14, right: 14, top: frameTop - 6 }]}>
          <Text style={s.cardHead}>ΔΙΑΡΡΟΗ · 1. ΜΗΔΕΝΙΣΜΟΣ</Text>
          <Text style={s.cardText}>
            Στάσου ένα μέτρο μακριά από τις σωλήνες, με ό,τι δουλεύει γύρω να συνεχίσει να δουλεύει. Πάτα ΜΗΔΕΝΙΣΜΟΣ και
            κράτα το κινητό ακίνητο {ZERO_S} δευτερόλεπτα.
          </Text>
          <Text style={s.cardText}>
            Μετά πέρνα το αργά κατά μήκος της σωλήνας, 5 με 10 πόντους μακριά. Όσο δυναμώνει το σφύριγμα, τόσο πιο γρήγορα δονείται.
          </Text>
          <View style={s.cardRow}>
            <Pressable onPress={zeroNow} style={({ pressed }) => [s.cardBtn, s.cardMain, pressed && { opacity: 0.7 }]}>
              <Text style={[s.cardBtnText, { color: BG }]}>ΜΗΔΕΝΙΣΜΟΣ</Text>
            </Pressable>
            <Pressable onPress={endLeak} style={({ pressed }) => [s.cardBtn, pressed && { opacity: 0.7 }]}>
              <Text style={s.cardBtnText}>ΑΚΥΡΟ</Text>
            </Pressable>
          </View>
        </View>
      )}
      {leak === 2 && !menu && rec !== 1 && !probe && (
        <View style={[s.abs, s.card, { left: 14, right: 14, top: frameTop - 6, gap: 8, paddingVertical: 12 }]}>
          {!ui.hiss || ui.hiss.zeroing > 0 ? (
            <>
              <Text style={s.cardHead}>ΜΗΔΕΝΙΖΩ · {Math.ceil(ui.hiss?.zeroing || ZERO_S)} s</Text>
              <Text style={s.cardText}>Κράτα το ακίνητο, μακριά από τις σωλήνες.</Text>
            </>
          ) : (
            <Hiss h={ui.hiss} width={W - 62} />
          )}
          <View style={s.cardRow}>
            <Pressable onPress={zeroNow} style={({ pressed }) => [s.cardBtn, pressed && { opacity: 0.7 }]}>
              <Text style={s.cardBtnText}>ΞΑΝΑ ΜΗΔΕΝΙΣΜΟΣ</Text>
            </Pressable>
            <Pressable onPress={endLeak} style={({ pressed }) => [s.cardBtn, pressed && { opacity: 0.7 }]}>
              <Text style={s.cardBtnText}>ΤΕΛΟΣ</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* teaching the microphones */}
      {learn === 1 && (
        <View style={[s.abs, s.card, { left: 14, right: 14, top: frameTop - 6 }]}>
          <Text style={s.cardHead}>ΕΚΜΑΘΗΣΗ ΜΙΚΡΟΦΩΝΩΝ</Text>
          <Text style={s.cardText}>
            Παίξε δυνατά στον υπολογιστή το αρχείο ixoskopio-chirp.wav. Στάσου 1 μέτρο από το ΑΡΙΣΤΕΡΟ ηχείο, βάλε το
            σταυρόνημα πάνω του και πάτα ΕΝΑΡΞΗ.
          </Text>
          <View style={s.cardRow}>
            <Pressable onPress={learnNow} style={({ pressed }) => [s.cardBtn, s.cardMain, pressed && { opacity: 0.7 }]}>
              <Text style={[s.cardBtnText, { color: BG }]}>ΕΝΑΡΞΗ</Text>
            </Pressable>
            <Pressable onPress={() => setLearn(0)} style={({ pressed }) => [s.cardBtn, pressed && { opacity: 0.7 }]}>
              <Text style={s.cardBtnText}>ΑΚΥΡΟ</Text>
            </Pressable>
          </View>
        </View>
      )}
      {learn === 2 && (
        <View style={[s.abs, s.card, { left: 14, right: 14, top: frameTop - 6 }]} pointerEvents="none">
          <Text style={s.cardHead}>
            {Math.round(ui.share * 100)}% · ΜΕΝΟΥΝ {ui.left} s
          </Text>
          <Text style={[s.cardText, { fontWeight: '800' }]}>{ui.turnTo ?? 'ΓΕΜΙΣΑΝ ΟΛΕΣ · ΣΥΝΕΧΙΣΕ ΝΑ ΤΟ ΓΥΡΝΑΣ'}</Text>
          <Text style={s.cardText}>Γύρνα το αργά γύρω από αυτή τη θέση. Κάθε τελεία πρέπει να ανάψει.</Text>
          <View style={{ height: 130 }}>
            {ui.dots.map((d, k) => (
              <View
                key={k}
                style={[
                  s.cover,
                  { left: `${50 + 47 * d.x}%`, top: 60 - 58 * d.y },
                  d.on && { backgroundColor: HUD },
                  d.now && { backgroundColor: RED, borderColor: RED, transform: [{ scale: 1.5 }] },
                ]}
              />
            ))}
          </View>
        </View>
      )}

      {/* test recording */}
      {rec === 1 && (
        <View style={[s.abs, s.card, { left: 14, right: 14, top: frameTop - 6 }]}>
          <Text style={s.cardHead}>ΕΓΓΡΑΦΗ ΔΟΚΙΜΗΣ</Text>
          <Text style={s.cardText}>
            Βάλε το σταυρόνημα εκεί που ΠΡΑΓΜΑΤΙΚΑ είναι ο ήχος και πάτα ΕΓΓΡΑΦΗ. Μετά στρίβε αργά το κινητό τριγύρω για 10 δευτερόλεπτα.
          </Text>
          <View style={s.cardRow}>
            <Pressable onPress={recordNow} style={({ pressed }) => [s.cardBtn, s.cardMain, pressed && { opacity: 0.7 }]}>
              <Text style={[s.cardBtnText, { color: BG }]}>ΕΓΓΡΑΦΗ</Text>
            </Pressable>
            <Pressable onPress={() => setRec(0)} style={({ pressed }) => [s.cardBtn, pressed && { opacity: 0.7 }]}>
              <Text style={s.cardBtnText}>ΑΚΥΡΟ</Text>
            </Pressable>
          </View>
        </View>
      )}
      {rec === 2 && (
        <View style={[s.abs, { left: 0, right: 0, top: frameTop + 96, alignItems: 'center' }]} pointerEvents="none">
          <Text style={[s.toast, { backgroundColor: RED, color: '#fff' }]}>● ΓΡΑΦΕΙ {ui.left} · ΣΤΡΙΒΕ ΑΡΓΑ</Text>
        </View>
      )}

      {/* result card */}
      {probe && (
        <View style={[s.abs, s.card, { left: 20, right: 20, top: cy - 120 }]}>
          <Text style={s.cardText}>{probe}</Text>
          <Pressable onPress={() => setProbe(null)} style={({ pressed }) => [s.cardBtn, pressed && { opacity: 0.7 }]}>
            <Text style={s.cardBtnText}>ΚΛΕΙΣΙΜΟ</Text>
          </Pressable>
        </View>
      )}

      {/* menu */}
      {menu && (
        <Pressable style={[StyleSheet.absoluteFill, s.menuBack]} onPress={() => setMenu(false)}>
          <View style={[s.card, { marginHorizontal: 20, marginTop: 120 }]}>
            <Text style={s.cardHead}>ΡΥΘΜΙΣΕΙΣ</Text>
            {spatial && (
              <>
                <MenuItem label="ΕΚΜΑΘΗΣΗ ΜΙΚΡΟΦΩΝΩΝ (75 s)" onPress={() => { setMenu(false); endLeak(); setTone(null); setBand(0); setLearn(1); }} />
                <MenuItem label="ΕΓΓΡΑΦΗ ΔΟΚΙΜΗΣ (10 s)" onPress={() => { setMenu(false); setRec(1); }} />
                <MenuItem label={info?.ar ? 'ΘΕΣΗ ΣΤΟ ΔΩΜΑΤΙΟ (3D): ΑΝΟΙΧΤΗ' : 'ΘΕΣΗ ΣΤΟ ΔΩΜΑΤΙΟ (3D): ΚΛΕΙΣΤΗ'} onPress={switchAR} />
                {!info?.ar && <MenuItem label={info?.lidar ? 'LiDAR: ΑΝΟΙΧΤΟ' : 'LiDAR: ΚΛΕΙΣΤΟ'} onPress={switchLidar} />}
              </>
            )}
            {!spatial && <MenuItem label={flip ? 'ΑΡΙΣΤΕΡΑ ↔ ΔΕΞΙΑ: ΑΝΤΙΣΤΡΑΜΜΕΝΟ' : 'ΑΡΙΣΤΕΡΑ ↔ ΔΕΞΙΑ: ΚΑΝΟΝΙΚΟ'} onPress={() => setFlip((v) => !v)} />}
            <MenuItem label={spatial ? 'ΛΕΙΤΟΥΡΓΙΑ: ΧΩΡΙΚΗ → ΣΤΕΡΕΟ' : 'ΛΕΙΤΟΥΡΓΙΑ: ΣΤΕΡΕΟ → ΧΩΡΙΚΗ'} onPress={switchMode} />
            <MenuItem label="ΚΛΕΙΣΙΜΟ" onPress={() => setMenu(false)} />
          </View>
        </Pressable>
      )}

      {/* toast */}
      {toast && (
        <View style={[s.abs, { left: 0, right: 0, top: frameTop + 96, alignItems: 'center' }]} pointerEvents="none">
          <Text style={s.toast}>{toast}</Text>
        </View>
      )}

      {/* bottom: compass tape, spectrum, level, band, photo */}
      <View style={s.bottom}>
        <View style={{ width: W, height: 46, overflow: 'hidden' }}>
          <Animated.View style={[s.tape, { left: cx, width: 720 * PPD }, { transform: [{ translateX: tapeX }] }]}>{ticks}</Animated.View>
          <View style={[s.pointer, { left: cx - 7 }]} />
          {heard && !leak && (
            <Animated.View style={[s.marker, { left: cx - 8, borderTopColor: fixed && !ambiguous ? RED : AMB }, { transform: [{ translateX: markX }] }]} />
          )}
          <Text style={[s.az, { left: 12 }]}>ΑΖ {pad(((ui.heading % 360) + 360) % 360, 3)}°</Text>
        </View>

        <Pressable
          onPress={(e) => {
            const { locationX, pageX } = e.nativeEvent;
            onSpectrumTap(Number.isFinite(locationX) ? locationX : pageX - (W - spW) / 2);
          }}
          style={{ width: spW, height: 44 }}
        >
          <View style={s.spec} pointerEvents="none">
            {ui.bands.map((b, i) => {
              const t = Math.max(0, Math.min(1, (b + 100) / 75));
              const lo = spMin * Math.pow(spMax / spMin, i / ui.bands.length);
              const hi = spMin * Math.pow(spMax / spMin, (i + 1) / ui.bands.length);
              const inBand = leak ? hi > 7000 : tone ? tone >= lo && tone < hi : hi > BANDS[band].lo && lo < BANDS[band].hi;
              return <View key={i} style={[s.specBar, { height: Math.max(2, t * 44), opacity: inBand ? 0.55 + 0.45 * t : 0.22 }]} />;
            })}
            {toneX !== null && <View style={[s.toneLine, { left: toneX }]} />}
          </View>
          {!ui.bands.length && <Text style={s.specHint}>ΦΑΣΜΑ</Text>}
          {!!ui.bands.length && !tone && <Text style={s.specHint}>{leak ? 'ΑΚΟΥΕΙ ΜΟΝΟ ΤΑ ΨΗΛΑ: 7-17 kHz' : 'ΠΑΤΑ ΣΕ ΕΝΑΝ ΤΟΝΟ ΓΙΑ ΚΛΕΙΔΩΜΑ'}</Text>}
        </Pressable>

        <View style={s.levelRow}>
          <View style={s.levelTrack}>
            <View style={[s.levelFill, { width: `${levelPct * 100}%` }]} />
          </View>
          <Pressable onPress={onBandButton} style={({ pressed }) => [s.bandBtn, tone ? { borderColor: RED } : null, pressed && { opacity: 0.7 }]}>
            <Text style={[s.bandText, tone ? { color: RED } : null]}>{tone ? `ΤΟΝΟΣ ${fmtHz(tone)} ✕` : `ΖΩΝΗ: ${BANDS[band].label}`}</Text>
          </Pressable>
          {spatial && (
            <Pressable
              onPress={() => (leak ? endLeak() : setLeak(1))}
              disabled={learn > 0 || rec > 0}
              style={({ pressed }) => [s.bandBtn, leak ? { borderColor: RED } : null, pressed && { opacity: 0.7 }]}
            >
              <Text style={[s.bandText, leak ? { color: RED } : null]}>{leak ? 'ΔΙΑΡΡΟΗ ✕' : 'ΔΙΑΡΡΟΗ'}</Text>
            </Pressable>
          )}
          <Pressable onPress={takePhoto} style={({ pressed }) => [s.bandBtn, pressed && { opacity: 0.7 }]}>
            <Text style={s.bandText}>ΦΩΤΟ</Text>
          </Pressable>
        </View>
        {error && <Text style={s.err}>{error}</Text>}
        {info && !spatial && !info.stereo && (
          <Text style={s.err}>Αυτό το iPhone δεν δίνει πολυκαναλικό ήχο από τα μικρόφωνά του, οπότε δεν μπορεί να βρει κατεύθυνση.</Text>
        )}
      </View>
    </View>
  );
}

/** Leak mode: the reading. */
function Hiss({ h, width }: { h: NonNullable<Ui['hiss']>; width: number }) {
  const FULL = 45; // dB at the right end
  const x = (db: number) => Math.max(0, Math.min(1, db / FULL)) * width;
  const heard = h.over >= h.least;
  const top = heard && h.best > h.least + 4 && h.over >= h.best - 2;
  const color = !heard ? HUD : top ? RED : AMB;
  const text = !heard
    ? h.best > h.least
      ? 'ΕΔΩ ΟΧΙ · ΓΥΡΝΑ ΣΤΙΣ ΚΟΚΚΙΝΕΣ ΚΟΥΚΙΔΕΣ'
      : 'ΗΣΥΧΑ · ΠΕΡΝΑ ΑΡΓΑ ΠΑΝΩ ΑΠΟ ΤΗ ΣΩΛΗΝΑ'
    : top
      ? '● ΤΟ ΠΙΟ ΔΥΝΑΤΟ ΣΗΜΕΙΟ ΩΣ ΤΩΡΑ'
      : h.trend > 0
        ? '▲ ΔΥΝΑΜΩΝΕΙ'
        : h.trend < 0
          ? '▼ ΑΔΥΝΑΤΙΖΕΙ'
          : 'ΑΚΟΥΓΕΤΑΙ ΣΦΥΡΙΓΜΑ';
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text style={[s.hissNum, { color }]}>+{Math.max(0, Math.round(h.over))} dB</Text>
        <Text style={s.hissBest}>ΜΕΓΙΣΤΟ +{Math.max(0, Math.round(h.best))}</Text>
      </View>
      <View style={{ width, height: 14, backgroundColor: HUD3 }}>
        <View style={{ width: x(h.over), height: 14, backgroundColor: color }} />
        <View style={[s.abs, { left: x(h.least), top: -3, width: 2, height: 20, backgroundColor: HUD }]} />
        {h.best > h.least && <View style={[s.abs, { left: x(h.best) - 2, top: -3, width: 3, height: 20, backgroundColor: RED }]} />}
      </View>
      <Text style={[s.hissText, { color }]} numberOfLines={1} adjustsFontSizeToFit>
        {text}
      </Text>
      {top && <Text style={s.hissNote}>Επιβεβαίωσε με σαπουνάδα ή ανιχνευτή.</Text>}
    </>
  );
}

/** Clear enough to call it a target? */
function sure(m: Source | null) {
  return !!m && m.strength > 0.45 && m.spread < 40;
}

function MenuItem({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.menuItem, pressed && { opacity: 0.7 }]}>
      <Text style={s.menuText}>{label}</Text>
    </Pressable>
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
  sure: { borderWidth: 1.5, borderColor: 'rgba(255,61,46,0.75)', backgroundColor: 'rgba(255,61,46,0.07)' },
  cover: { position: 'absolute', width: 9, height: 9, borderRadius: 5, borderWidth: 1, borderColor: HUD2 },
  other: { width: 18, height: 18, borderWidth: 2, borderColor: AMB, transform: [{ rotate: '45deg' }] },
  line: { position: 'absolute', backgroundColor: HUD },
  dot: { position: 'absolute', left: 56, top: 56, width: 8, height: 8, borderRadius: 4 },
  beam: { position: 'absolute', left: 33, width: 0, borderLeftWidth: 2, borderColor: RED, opacity: 0.7 },
  arrow: { color: RED, fontSize: 38, lineHeight: 44, textAlign: 'center', fontWeight: '900' },
  arrowDeg: { color: RED, fontFamily: MONO, fontSize: 15, fontWeight: '800', backgroundColor: 'rgba(5,8,4,0.8)', paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' },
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
  status: { fontFamily: MONO, fontSize: 12, fontWeight: '700', letterSpacing: 1, paddingVertical: 6 },
  seenTag: { color: HUD, backgroundColor: 'rgba(5,8,4,0.8)', fontFamily: MONO, fontSize: 13, fontWeight: '700', letterSpacing: 1, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden' },
  soundTag: { color: '#071005', backgroundColor: HUD, fontFamily: MONO, fontSize: 15, fontWeight: '800', letterSpacing: 1, paddingHorizontal: 12, paddingVertical: 6, overflow: 'hidden' },
  toast: { color: '#071005', backgroundColor: AMB, fontFamily: MONO, fontSize: 13, fontWeight: '800', letterSpacing: 1, paddingHorizontal: 12, paddingVertical: 6, overflow: 'hidden' },
  cue: { fontFamily: MONO, fontSize: 21, fontWeight: '800', letterSpacing: 1, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, backgroundColor: 'rgba(5,8,4,0.82)', overflow: 'hidden' },
  subCue: { fontFamily: MONO, fontSize: 11, fontWeight: '700', letterSpacing: 1.5, backgroundColor: 'rgba(5,8,4,0.7)', paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  hissNum: { fontFamily: MONO, fontSize: 40, fontWeight: '800' },
  hissBest: { color: HUD, fontFamily: MONO, fontSize: 14, fontWeight: '700', letterSpacing: 1 },
  hissText: { fontFamily: MONO, fontSize: 16, fontWeight: '800', letterSpacing: 1 },
  hissNote: { color: '#e8eee2', fontSize: 14 },
  card: { backgroundColor: 'rgba(6,9,5,0.95)', borderWidth: 1, borderColor: HUD2, padding: 16, gap: 12 },
  cardHead: { color: AMB, fontFamily: MONO, fontSize: 12, fontWeight: '800', letterSpacing: 2 },
  cardText: { color: '#e8eee2', fontSize: 16, lineHeight: 22 },
  cardBtn: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1, borderColor: HUD2 },
  cardRow: { flexDirection: 'row', gap: 10 },
  cardMain: { backgroundColor: HUD, borderColor: HUD },
  cardBtnText: { color: HUD, fontFamily: MONO, fontSize: 13, fontWeight: '700', letterSpacing: 1 },
  menuBack: { backgroundColor: 'rgba(0,0,0,0.55)' },
  menuItem: { minHeight: 48, justifyContent: 'center', borderTopWidth: 1, borderTopColor: HUD3 },
  menuText: { color: HUD, fontFamily: MONO, fontSize: 14, fontWeight: '700', letterSpacing: 1 },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 10,
    paddingBottom: 34,
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(6,9,5,0.92)',
    borderTopWidth: 1,
    borderTopColor: HUD2,
  },
  tape: { position: 'absolute', top: 14, height: 34 },
  tickWrap: { position: 'absolute', top: 0, width: 40, alignItems: 'center' },
  tick: { width: 2, backgroundColor: HUD },
  tickLabel: { color: HUD2, fontFamily: MONO, fontSize: 10, marginTop: 3 },
  pointer: { position: 'absolute', top: 0, width: 0, height: 0, borderLeftWidth: 7, borderRightWidth: 7, borderTopWidth: 10, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: HUD },
  marker: { position: 'absolute', top: 0, width: 0, height: 0, borderLeftWidth: 8, borderRightWidth: 8, borderTopWidth: 14, borderLeftColor: 'transparent', borderRightColor: 'transparent' },
  az: { position: 'absolute', top: 0, color: HUD, fontFamily: MONO, fontSize: 11, fontWeight: '700' },
  spec: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 2, borderBottomWidth: 1, borderBottomColor: HUD3 },
  specBar: { flex: 1, backgroundColor: HUD },
  toneLine: { position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: RED },
  specHint: { position: 'absolute', top: 2, left: 0, color: HUD2, fontFamily: MONO, fontSize: 9, letterSpacing: 1 },
  levelRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, width: '100%' },
  levelTrack: { flex: 1, height: 8, backgroundColor: HUD3 },
  levelFill: { height: 8, backgroundColor: HUD },
  bandBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, borderColor: HUD2 },
  bandText: { color: HUD, fontFamily: MONO, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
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
