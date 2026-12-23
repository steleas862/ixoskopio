import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { withTiming } from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';
import { useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';

import StereoDirection, { ScopePreview, type HissEvent, type Pose, type SpectrumEvent, type StartResult } from './modules/stereo-direction';
import { BearingFusion, pickTarget, wrap180 } from './lib/fusion';
import { feel, hearsUs, hush, prepareFeel, touch, tryFeel } from './lib/feel';
import { Finder, type Way } from './lib/finder';
import { Trend, heatOf, tickEvery } from './lib/leak';
import { limits, nextSense, readSense, senseName, type Sense } from './lib/sense';
import { soundName } from './lib/sounds';
import {
  Coverage, focalLength, headingOf, normalize, pickMain, place, roomToDevice, spotIsGood,
  type Placement, type Side, type Source, type Spot, type Vec,
} from './lib/spatial';
import { thingName } from './lib/things';
import { Card, CardText, CardTitle } from './instruments/Card';
import { Aperture, Key, Lines } from './instruments/Key';
import { Leak, makePointer, pointTo, type Turn } from './instruments/Leak';
import { Orb, makeAim, pointAt } from './instruments/Orb';
import { ALARM, AMBER, CREAM, DIM, FAINT, FONT, ICE, glide, useTilt } from './instruments/room';
import { Tools } from './instruments/Tools';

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
const D = Math.PI / 180;

/** Shown at the start and in the menu, so it is clear which build is on the phone. */
const VERSION = 'MK-15';
/** Leak mode: seconds of zeroing. */
const ZERO_S = 4;
/** Teaching the microphones: seconds. */
const LEARN_S = 75;
const TURN: Record<Side, string> = {
  front: 'Δείξε το ηχείο με την κάμερα',
  back: 'Γύρνα την οθόνη προς το ηχείο',
  top: 'Δείξε το ηχείο με την πάνω άκρη',
  bottom: 'Δείξε το ηχείο με την κάτω άκρη',
  left: 'Γύρνα το αριστερό πλάι στο ηχείο',
  right: 'Γύρνα το δεξί πλάι στο ηχείο',
};

const fromAngles = (h: number, e: number): Vec => [Math.sin(h * D) * Math.cos(e * D), Math.cos(h * D) * Math.cos(e * D), Math.sin(e * D)];
const pad = (n: number, w = 2) => String(Math.round(n)).padStart(w, '0');
const fmtM = (m: number) => (m < 1 ? `${Math.round(m * 20) * 5} cm` : `${m.toFixed(1).replace('.', ',')} m`);
const fmtHz = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1).replace('.', ',')} kHz` : `${Math.round(hz)} Hz`);

export default function App() {
  const [cam, requestCam] = useCameraPermissions();
  const [mic, requestMic] = useMicrophonePermissions();
  const [go, setGo] = useState(false);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    prepareFeel();
  }, []);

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
const STEPS = [
  'Κούνα αργά το κινητό δεξιά και αριστερά, για να καταλάβει το δωμάτιο.',
  'Ακολούθα τα βέλη. Γαλάζια σημαίνει ίσως: περπάτα λίγο στο πλάι. Πορτοκαλί σημαίνει ότι είναι προς τα εκεί.',
  'Στα ΕΡΓΑΛΕΙΑ είναι η διαρροή, η μαγνητική και το ρελέ.',
];
function Intro({ onStart, denied }: { onStart: () => void; denied: boolean }) {
  const { width: W, height: H } = useWindowDimensions();
  const tilt = useTilt();
  const aim = useRef(makeAim()).current;
  const orbH = Math.min(W * 1.05, H * 0.42);
  const unit = Math.min(W * 0.78, orbH * 0.74);
  return (
    <View style={s.fill}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={{ minHeight: H, paddingBottom: 34 }} bounces={false}>
        <View style={{ marginTop: H > 760 ? 22 : 4 }}>
          <Orb aim={aim} tilt={tilt} width={W} height={orbH} cy={orbH / 2} unit={unit} />
        </View>
        <View style={{ paddingHorizontal: 26, gap: 10, flex: 1 }}>
          <Text style={s.title}>Ηχοσκόπιο</Text>
          <Text style={s.lead}>Ακούει με όλα τα μικρόφωνα και δείχνει από πού έρχεται ο ήχος.</Text>
          <View style={{ gap: 10, marginTop: 6 }}>
            {STEPS.map((t, i) => (
              <View key={i} style={{ flexDirection: 'row', gap: 14 }}>
                <Text style={s.stepNo}>{i + 1}</Text>
                <Text style={s.stepText}>{t}</Text>
              </View>
            ))}
          </View>
          <View style={{ flex: 1, minHeight: 12 }} />
          <Key label="ΕΝΑΡΞΗ" onPress={onStart} tilt={tilt} width={W - 52} height={62} look="copper" />
          {denied && <Text style={s.err}>Χρειάζεται άδεια για κάμερα και μικρόφωνο: Ρυθμίσεις → Εφαρμογές → Ηχοσκόπιο.</Text>}
          <Text style={s.note}>{VERSION} · Τίποτα δεν φεύγει από το κινητό. Ήχος αποθηκεύεται μόνο με το κουμπί εγγραφής.</Text>
        </View>
      </ScrollView>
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
  hiss: { zeroing: number; over: number; least: number; faint: boolean; best: number; trend: number; turn: Turn } | null;
  heat: { id: string; x: number; y: number; r: number; heat: 0 | 1 | 2 }[]; // leak mode: dots on the picture
};

const NO_TURN: Turn = { kind: 'none', x: 1, y: 0, far: 0, cm: 0 };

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
  const [startsIn, setStartsIn] = useState(0); // counting down to a leak recording
  const [leakHigh, setLeakHigh] = useState(() => StereoDirection.getSetting('leakmic') !== 'off');
  const [sense, setSense] = useState<Sense>(() => readSense(StereoDirection.getSetting('sense')));
  const senseRef = useRef(sense);
  senseRef.current = sense;
  const [leak, setLeak] = useState(0); // 0 off, 1 instructions, 2 measuring (zeroing first)
  const [probe, setProbe] = useState<{ title: string; text: string } | null>(null); // result card
  const [tools, setTools] = useState<number | null>(null); // the tools' own screen, and the tool it opens at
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
  const hiss = useRef<(HissEvent & { least: number; calmLeast: number }) | null>(null);
  const finder = useRef(new Finder()).current;
  const leakMap = finder.map;
  const guide = useRef<Way>({ kind: 'none' });
  const turnNow = useRef<Turn>(NO_TURN);
  const pointer = useRef(makePointer()).current;
  const trend = useRef({ calc: new Trend(), now: 0 }).current;
  const lastAhead = useRef({ d: 0.25, at: 0 });
  const lastPlace = useRef({ x: 0, y: 0, z: 0, at: 0 });
  const lastTick = useRef(0);
  const startedAt = useRef(0);
  const placement = useRef<Placement | null>(null);
  const locked = useRef(false);
  const wasFixed = useRef(false);
  const flipRef = useRef(flip);
  flipRef.current = flip;
  const toolsRef = useRef(false);
  toolsRef.current = tools !== null;
  const leakRef = useRef(false);
  /** Leak mode: resolves when its microphone is ready, and how high it hears, kHz. */
  const micReady = useRef<Promise<{ on: boolean }>>(Promise.resolve({ on: false }));
  const leakTop = useRef(17);
  leakRef.current = leak > 0;
  const recording = useRef(false);
  recording.current = rec === 2;

  const tilt = useTilt();
  const aim = useRef(makeAim()).current;
  const unit = Math.min(W, H * 0.462); // the ring's own width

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
    const t = targetVec();
    if (!t) {
      placement.current = null;
      pointAt(aim, null, false);
      return;
    }
    const pl = place(t, p, f, cx, cy, W, H - 230);
    placement.current = pl;
    // on the picture: right there; outside it: to the rim, on the side to turn to (behind you: left or right)
    const side = pl.off > 100 ? { x: Math.sign(pl.turn) || 1, y: 0 } : { x: pl.dirX, y: pl.dirY };
    pointAt(aim, pl.inView ? { x: (pl.x - cx) / unit, y: (pl.y - cy) / unit } : side, pl.off < AHEAD);
  };

  /** Leak mode: the arrow, kept in place while the phone moves. */
  const turnAll = () => {
    const p = pose.current;
    const g = guide.current;
    if (!p || recording.current || !hiss.current || hiss.current.zeroing > 0) {
      turnNow.current = NO_TURN;
      pointTo(pointer, null);
      return;
    }
    if (g.kind === 'none') {
      turnNow.current = { ...NO_TURN, kind: 'scan' };
      pointTo(pointer, turnNow.current);
      return;
    }
    const v: Vec = [g.to[0] - p.px, g.to[1] - p.py, g.to[2] - p.pz];
    const o = place(normalize(v), p, f, cx, cy, W, H);
    let [x, y] = o.inView ? [o.x - cx, o.y - cy] : [o.dirX, o.dirY];
    const l = Math.hypot(x, y) || 1;
    x /= l;
    y /= l;
    const aside = 100 * Math.hypot(...v) * Math.sin(Math.min(90, o.off) * D);
    turnNow.current = g.kind === 'far'
      ? { kind: g.closer ? 'near' : 'go', why: 'far', x, y, far: o.off, cm: g.closer ? g.cm : aside }
      : { kind: g.kind, why: g.kind === 'go' ? g.why : undefined, x, y, far: o.off, cm: aside };
    pointTo(pointer, turnNow.current);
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
              say(res.ar ? 'Τα μικρόφωνα δεν απαντούν, δοκιμάζω χωρίς 3D' : 'Τα μικρόφωνα δεν απαντούν, δοκιμάζω χωρίς LiDAR');
              StereoDirection.stop().then(startAudio);
            }
          }, 7000);
      })
      .catch((e) => setError(String(e?.message ?? e)));
  };

  useEffect(() => {
    startAudio();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active')
        startAudio().then(() => {
          if (!leakRef.current) return;
          const was = leakTop.current;
          openMic().then(() => {
            if (leakTop.current !== was) setLeak(1); // another way of listening: the old zero means nothing
          });
        });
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
      if (toolsRef.current || leakRef.current) return; // its taps would be taken for the coil's
      const pl = placement.current;
      const fixedNow = spatialMode.current ? spotIsGood(spot.current) || sure(main.current) : !!stereoTarget.current && !stereoTarget.current.ambiguous;
      if (fixedNow && !wasFixed.current) touch('tick');
      wasFixed.current = fixedNow;
      const isLocked = !!pl && conf > 0.2 && pl.off < AHEAD;
      if (isLocked && !locked.current) touch('stop');
      locked.current = isLocked;
    };

    const subs = [
      StereoDirection.addListener('onMotion', (p) => {
        pose.current = p;
        const cov = coverage.current;
        if (cov && p.placed) cov.map.add(roomToDevice(normalize([cov.source[0] - p.px, cov.source[1] - p.py, cov.source[2] - p.pz]), p));
        placeAll();
        turnAll();
      }),

      // all microphones (spatial)
      StereoDirection.addListener('onSpatial', (e) => {
        lastAudio.current = now();
        level.current = e.level;
        aim.energy.value = withTiming(Math.max(0, Math.min(1, (e.level + 75) / 45)), { duration: 70 });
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
        if (e.lost) {
          if (!leakRef.current) return;
          hiss.current = null;
          leakTop.current = 17;
          guide.current = { kind: 'none' };
          pointTo(pointer, null);
          setLeak(1);
          say('Σταμάτησε το μικρόφωνο, κάνε ξανά Μηδενισμό');
          return;
        }
        const limit = limits(senseRef.current, e.wander, e.calmWander);
        hiss.current = { ...e, ...limit };
        if (e.zeroing > 0) return;
        const t = now();
        trend.now = trend.calc.add(t, e.over);
        if (e.ahead) lastAhead.current = { d: e.ahead, at: t };
        // closer than the LiDAR can measure: the surface is right in front
        const d = t - lastAhead.current.at < 400 ? lastAhead.current.d : 0.15;
        // Close to a pipe the camera sees too little and ARKit is not sure of the place; its last guess, and the direction
        // from the gyroscope, are still good enough for an arrow. Only when it jumps is the map worth nothing.
        const hop = Math.hypot(e.px - lastPlace.current.x, e.py - lastPlace.current.y, e.pz - lastPlace.current.z);
        if (lastPlace.current.at && t - lastPlace.current.at < 400 && hop > 0.4) {
          finder.clear();
          guide.current = { kind: 'none' };
        }
        lastPlace.current = { x: e.px, y: e.py, z: e.pz, at: t };
        if (!hearsUs()) {
          const at: Vec = [e.px + e.fx * d, e.py + e.fy * d, e.pz + e.fz * d];
          // the quiet places count too: they tell which sides were checked, and how the hiss falls off
          const there = e.over >= limit.least || e.calm >= limit.calmLeast;
          guide.current = finder.next([e.px, e.py, e.pz], [e.fx, e.fy, e.fz], at, e.over, limit.least, e.wander / 1.65, there, t);
        }
        const every = tickEvery(e.over, limit.least);
        if (every && !recording.current && t - lastTick.current >= every) {
          lastTick.current = t;
          touch('up');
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
    setProbe({ title: 'Αποθηκεύτηκε', text: `Εφαρμογή «Αρχεία» → Στο iPhone μου → Ηχοσκόπιο:\n${name}.wav\n${name}.json\n\nΣτείλε μου και τα δύο.` });

  const recordNow = async () => {
    setRec(2);
    recEnds.current = Date.now() + 10000;
    try {
      const name = await StereoDirection.record('test', 10, pointAhead());
      feel('good');
      saved(name);
    } catch (e: any) {
      say(String(e?.message ?? 'Δεν αποθηκεύτηκε'));
    }
    setRec(0);
  };

  /** Leak mode: ten seconds with the phone held still. */
  const recordLeak = async (label: string) => {
    // three seconds to get the other hand ready
    for (let i = 3; i > 0; i--) {
      setStartsIn(i);
      feel('tick');
      await new Promise((r) => setTimeout(r, 1000));
    }
    setStartsIn(0);
    setRec(2);
    feel('rec');
    await new Promise((r) => setTimeout(r, 350));
    hush(true);
    recEnds.current = Date.now() + 10000;
    try {
      const name = await StereoDirection.record(label, 10, pointAhead());
      hush(false);
      feel('rec');
      saved(name);
    } catch (e: any) {
      hush(false);
      say(String(e?.message ?? 'Δεν αποθηκεύτηκε'));
    }
    setRec(0);
  };

  /** Teaching the app this iPhone's microphones: a known sound from a known point, heard from every side of the phone. */
  const learnNow = async () => {
    const at = pointAhead();
    if (!at) {
      say(pose.current?.placed ? 'Δεν βλέπω απόσταση, πλησίασε λίγο' : 'Κούνα λίγο το κινητό, να βρει το δωμάτιο');
      return;
    }
    coverage.current = { map: new Coverage(), source: at };
    recEnds.current = Date.now() + LEARN_S * 1000;
    setLearn(2);
    touch('stop');
    try {
      const name = await StereoDirection.record('learn', LEARN_S, at);
      feel('good');
      saved(name);
    } catch (e: any) {
      say(String(e?.message ?? 'Δεν αποθηκεύτηκε'));
    }
    coverage.current = null;
    setLearn(0);
  };

  // ---------- leak mode ----------
  /** Opening leak mode: ask for the microphone that hears above 17 kHz. */
  const openMic = () => {
    const wanted = StereoDirection.getSetting('leakmic') !== 'off';
    micReady.current = wanted ? StereoDirection.leakMic(true).catch(() => ({ on: false })) : Promise.resolve({ on: false });
    return micReady.current.then((m) => {
      leakTop.current = m.on ? 24 : 17;
      return m.on;
    });
  };
  /** Leaving it: the 4 channels again. If they stay silent, start everything anew. */
  const closeMic = () => {
    const asked = Date.now();
    micReady.current
      .then(() => StereoDirection.leakMic(false))
      .catch(() => null)
      .then(() => {
        setTimeout(() => {
          if (lastAudio.current < asked && !leakRef.current && AppState.currentState === 'active') StereoDirection.stop().then(startAudio);
        }, 3500);
      });
  };
  const zeroNow = async () => {
    await micReady.current;
    if (!leakRef.current) return; // left meanwhile
    finder.clear();
    guide.current = { kind: 'none' };
    turnNow.current = NO_TURN;
    pointTo(pointer, null);
    hiss.current = null;
    trend.calc = new Trend();
    trend.now = 0;
    StereoDirection.hiss(ZERO_S);
    setLeak(2);
  };
  const endLeak = () => {
    if (!leakRef.current) return;
    StereoDirection.hiss(0);
    closeMic();
    hiss.current = null;
    finder.clear();
    guide.current = { kind: 'none' };
    turnNow.current = NO_TURN;
    pointTo(pointer, null);
    setLeak(0);
  };

  // ---------- what the camera sees at the source: every 2.5 seconds ----------
  useEffect(() => {
    const t = setInterval(async () => {
      const m = main.current;
      const pl = placement.current;
      if (toolsRef.current || !m || !pl?.inView || !sure(m) || m.age > 3) return;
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
      if (toolsRef.current) return; // nothing of this is visible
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
      if (hs && p && leakMap.best)
        for (const d of leakMap.top(70)) {
          if (d.over < hs.least) break; // only looked at, nothing heard
          const v: Vec = [d.p[0] - p.px, d.p[1] - p.py, d.p[2] - p.pz];
          const o = place(normalize(v), p, f, cx, cy, W, H - 230);
          if (!o.inView) continue;
          const r = Math.max(3, Math.min(13, (f * 0.0095) / Math.max(0.1, Math.hypot(...v))));
          heat.push({ id: d.p.map((q) => q.toFixed(3)).join(), x: o.x, y: o.y, r, heat: heatOf(d.over, leakMap.best.over) });
        }
      heat.reverse(); // the strongest are drawn last, on top
      const side = cov?.map.next() ?? null;
      const now = { duration: 220 };
      aim.strength.value = withTiming(spatialMode.current ? (m ? (spatialFixed ? 0.45 + 0.55 * m.strength : 0.4 * m.strength) : 0) : inst.current.conf, now);
      glide(aim.sure, spatialFixed && !(m && m.age > 1.5 && !q3) ? 1 : 0, { duration: 420 });
      aim.spread.value = withTiming(Math.max(0.16, Math.min(0.6, ((m?.spread ?? 20) * D) * 1.1)), now);
      const hz = sp?.peakHz || 1000;
      aim.warm.value = withTiming(1 - Math.max(0, Math.min(1, Math.log2(hz / 250) / 4)), { duration: 600 });
      setUi({
        turnTo: side ? TURN[side] : null,
        hiss: hs ? { zeroing: hs.zeroing, over: hs.over, least: hs.least, faint: hs.calm >= hs.calmLeast, best: leakMap.best?.over ?? 0, trend: trend.now, turn: turnNow.current } : null,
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
    touch('stop');
    say(`Ακούω μόνο τον τόνο ${fmtHz(hz)}`);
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
      lines.push(`ΣΦΥΡΙΓΜΑ 9-${leakTop.current} kHz: +${pad(Math.max(0, ui.hiss.over), 1)} dB ΤΩΡΑ · +${pad(Math.max(0, ui.hiss.best), 1)} dB ΤΟ ΜΕΓΙΣΤΟ`);
      lines.push('ΘΕΛΕΙ ΕΠΙΒΕΒΑΙΩΣΗ ΜΕ ΣΑΠΟΥΝΑΔΑ Ή ΑΝΙΧΝΕΥΤΗ');
      const q = pose.current;
      const o = b && q?.placed ? place(normalize([b.p[0] - q.px, b.p[1] - q.py, b.p[2] - q.pz]), q, f, cx, cy, W, H - 230) : null;
      try {
        await StereoDirection.snapshot(o?.inView ? o.x : null, o?.inView ? o.y : null, W, H, lines);
        say('Μπήκε στις Φωτογραφίες');
      } catch (e: any) {
        say(String(e?.message ?? 'Δεν αποθηκεύτηκε'));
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
      say('Μπήκε στις Φωτογραφίες');
    } catch (e: any) {
      say(String(e?.message ?? 'Δεν αποθηκεύτηκε'));
    }
  };

  const switchMode = () => {
    const next = info?.spatial ? 'stereo' : 'spatial';
    StereoDirection.setSetting('mode', next);
    setMenu(false);
    StereoDirection.stop().then(startAudio);
  };

  // ---------- derived ----------
  const { heard, fixed, ambiguous, off, turn, tilt: up } = ui;
  const spatial = !!info?.spatial;
  const busy = learn > 0 || rec === 1 || !!probe || leak > 0;
  const old = spatial && !ui.spot && ui.age > 1.5;
  const high = spatial && (tone ? tone > RELIABLE_HZ : BANDS[band].lo >= RELIABLE_HZ);
  const maybe = spatial && (high || (ui.tonal && !ui.spot)) && off < AHEAD; // a steady tone can fool the ear, don't promise
  const ahead = heard && off < AHEAD && !maybe;
  const behind = heard && fixed && !ambiguous && off > 100;
  const across = Math.abs(turn);
  const rise = spatial ? Math.abs(up) : 0;
  const sideways = across >= 5 && across >= rise;
  const wordX = turn < 0 ? 'αριστερά' : 'δεξιά';
  const wordY = up > 0 ? 'πάνω' : 'κάτω';
  // the big number is what to do next: how far to turn, or how far it is
  const number = !heard || maybe ? null : ahead ? (ui.distance ? fmtM(ui.distance) : null) : `${Math.round(behind || sideways ? across : Math.max(rise, across))}°`;
  const title = !heard
    ? ui.alive || !info ? 'Ακούω…' : 'Τα μικρόφωνα δεν στέλνουν ήχο'
    : ahead
      ? 'Μπροστά σου'
      : behind
        ? `Πίσω σου, στρίψε ${wordX}`
        : maybe
          ? 'Ίσως μπροστά σου'
          : sideways
            ? `Στρίψε ${wordX}${rise >= 7 ? ` · ${Math.round(rise)}° ${wordY}` : ''}`
            : rise >= 7
              ? `Πιο ${wordY}${across >= 5 ? ` · ${Math.round(across)}° ${wordX}` : ''}`
              : 'Σχεδόν μπροστά';
  const sub = !heard
    ? ''
    : spatial
      ? old
        ? `Τελευταία θέση, πριν ${Math.round(ui.age)} s`
        : high
          ? 'Ψηλός ήχος, η κατεύθυνση δεν είναι ακριβής'
          : ui.spot
            ? `Σημείο στο δωμάτιο από ${ui.places} θέσεις, ±${fmtM(ui.err)}`
            : ui.tonal
              ? info?.ar
                ? 'Συνεχής τόνος, περπάτα για να βρεθεί'
                : 'Συνεχής τόνος, δοκίμασε από άλλη θέση'
              : fixed
                ? info?.ar
                  ? 'Περπάτα 1-2 μέτρα στο πλάι για το σημείο'
                  : `Κλειδωμένο, ±${Math.round(ui.spread)}°`
                : 'Ασθενές σήμα, πλησίασε ή διάλεξε τόνο'
      : fixed && !ambiguous
        ? 'Κλειδωμένο στον χώρο'
        : 'Στρίψε λίγο, για μπροστά ή πίσω';
  const status = error
    ? 'σφάλμα μικροφώνου'
    : !info
      ? 'ξεκινάει'
      : spatial
        ? ui.alive
          ? `4 κανάλια${info.ar ? ' · 3D' : ''}${info.lidar ? ' · LiDAR' : ''}`
          : '4 κανάλια · χωρίς σήμα'
        : info.stereo
          ? 'στερεοφωνικά'
          : 'δεν υποστηρίζεται';
  const wrong = !!error || (!!info && !spatial && !info.stereo) || (spatial && !ui.alive);
  const words = cy + unit * 0.5 + 1;
  const small = H < 760;
  const keyH = small ? 46 : 54;
  const keyW = (W - 40 - keyH - 24) / 2;
  const toneX = tone ? (Math.log(tone / spMin) / Math.log(spMax / spMin)) * spW : null;
  const sheet = { position: 'absolute' as const, left: 16, right: 16, top: small ? 96 : 118 };

  return (
    <View style={s.fill}>
      <StatusBar style="light" />
      <ScopePreview style={StyleSheet.absoluteFill} />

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
                backgroundColor: d.heat === 2 ? 'rgba(255,58,20,0.62)' : d.heat === 1 ? 'rgba(255,150,40,0.42)' : 'rgba(170,205,255,0.16)',
                shadowColor: d.heat === 2 ? '#ff3a14' : '#ff962a', shadowOpacity: d.heat ? 0.9 : 0, shadowRadius: d.r * 0.8, shadowOffset: { width: 0, height: 0 },
              },
            ]}
          />
        ))}

      {/* the lens: light leaning towards the sound */}
      {!leak && tools === null && (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Orb aim={aim} tilt={tilt} width={W} height={H} cy={cy} unit={unit} />
        </View>
      )}

      {/* weaker sources */}
      {!busy && ui.others.map((o) => <View key={o.id} pointerEvents="none" style={[s.abs, s.other, { left: o.x - 7, top: o.y - 7 }]} />)}

      {/* top: menu, name, state, what the sound is */}
      {!leak && (
        <View style={s.top}>
          <Key icon={<Lines />} accessibilityLabel="Μενού" onPress={() => setMenu(true)} tilt={tilt} width={46} height={46} radius={23} />
          <View style={{ alignItems: 'center', gap: 5 }}>
            <Text style={s.brand}>ΗΧΟΣΚΟΠΙΟ</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <View style={[s.lamp, { backgroundColor: wrong ? ALARM : ui.alive ? '#7be3a2' : FAINT, shadowColor: wrong ? ALARM : '#7be3a2' }]} />
              <Text style={[s.status, wrong && { color: ALARM }]}>
                {status}
                {flip ? ' · Α↔Δ' : ''}
              </Text>
            </View>
          </View>
          <View style={{ width: 46 }} />
        </View>
      )}
      {(ui.sound || (ui.seen && ui.inView)) && !busy && !small && (
        <View style={[s.abs, { left: 20, right: 20, top: Math.max(118, cy - unit * 0.5 - 52), alignItems: 'center', gap: 5 }]} pointerEvents="none">
          {ui.sound && <Text style={s.soundTag}>{ui.sound}</Text>}
          {ui.seen && ui.inView && <Text style={s.seenTag}>ΕΚΕΙ ΒΛΕΠΩ: {ui.seen}</Text>}
        </View>
      )}

      {/* below the lens: what to do, the spectrum, the keys */}
      {!leak && (
        <View style={[s.panel, { top: words, bottom: small ? 14 : 34 }]} pointerEvents="box-none">
          <View style={{ alignItems: 'center', opacity: busy ? 0 : 1 }} pointerEvents="none">
            {number && <Text style={[s.number, small && { fontSize: 36, lineHeight: 40 }, { opacity: old ? 0.5 : 1 }]}>{number}</Text>}
            <Text style={[s.cue, !number && { marginTop: small ? 4 : 18 }]} numberOfLines={1} adjustsFontSizeToFit>{title}</Text>
            {!!sub && <Text style={s.sub} numberOfLines={1} adjustsFontSizeToFit>{sub}</Text>}
          </View>
          <View style={{ gap: small ? 8 : 11 }}>
            <Pressable
              onPress={(e) => {
                const { locationX, pageX } = e.nativeEvent;
                onSpectrumTap(Number.isFinite(locationX) ? locationX : pageX - (W - spW) / 2);
              }}
              accessibilityLabel="Φάσμα: πάτα έναν τόνο για να ακούς μόνο αυτόν"
              hitSlop={6}
              style={{ width: spW, height: small ? 24 : 30 }}
            >
              <View style={s.spec} pointerEvents="none">
                {ui.bands.map((b, i) => {
                  const t = Math.max(0, Math.min(1, (b + 100) / 75));
                  const lo = spMin * Math.pow(spMax / spMin, i / ui.bands.length);
                  const hi = spMin * Math.pow(spMax / spMin, (i + 1) / ui.bands.length);
                  const inBand = tone ? tone >= lo && tone < hi : hi > BANDS[band].lo && lo < BANDS[band].hi;
                  const c = t > 0.72 ? AMBER : t > 0.42 ? CREAM : ICE;
                  return <View key={i} style={[s.specBar, { height: `${Math.max(7, t * 100)}%`, backgroundColor: c, opacity: inBand ? 0.45 + 0.55 * t : 0.16 }]} />;
                })}
                {toneX !== null && <View style={[s.toneLine, { left: toneX - 1 }]} />}
              </View>
            </Pressable>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Key
                label={tone ? `ΤΟΝΟΣ ${fmtHz(tone)}` : `ΖΩΝΗ: ${BANDS[band].label}`}
                onPress={onBandButton} tilt={tilt} width={spatial ? keyW : 2 * keyW + 12} height={keyH} led={AMBER} lit={!!tone}
              />
              {spatial && <Key label="ΕΡΓΑΛΕΙΑ" onPress={() => setTools(1)} disabled={learn > 0 || rec > 0} tilt={tilt} width={keyW} height={keyH} look="copper" />}
              <Key icon={<Aperture />} accessibilityLabel="Φωτογραφία" onPress={() => { feel('shot'); takePhoto(); }} tilt={tilt} width={keyH} height={keyH} radius={keyH / 2} />
            </View>
            {(error || (info && !spatial && !info.stereo)) && (
              <Text style={s.err}>{error ?? 'Αυτό το iPhone δεν δίνει πολυκαναλικό ήχο, οπότε δεν βρίσκει κατεύθυνση.'}</Text>
            )}
          </View>
        </View>
      )}

      {/* teaching the microphones */}
      {learn === 1 && (
        <Card style={sheet}>
          <CardTitle>Εκμάθηση μικροφώνων</CardTitle>
          <CardText>
            Παίξε δυνατά στον υπολογιστή το αρχείο ixoskopio-chirp.wav. Στάσου ένα μέτρο από το αριστερό ηχείο, βάλε το κέντρο της
            οθόνης πάνω του και πάτα Έναρξη.
          </CardText>
          <View style={s.row}>
            <Key label="ΕΝΑΡΞΗ" onPress={learnNow} tilt={tilt} width={(W - 72 - 12) * 0.6} height={52} look="copper" />
            <Key label="ΑΚΥΡΟ" onPress={() => setLearn(0)} tilt={tilt} width={(W - 72 - 12) * 0.4} height={52} />
          </View>
        </Card>
      )}
      {learn === 2 && (
        <View style={sheet} pointerEvents="none">
          <Card>
            <CardTitle>
              {Math.round(ui.share * 100)}% · μένουν {ui.left} s
            </CardTitle>
            <CardText strong>{ui.turnTo ?? 'Γέμισαν όλες, συνέχισε να το γυρνάς'}</CardText>
            <CardText>Γύρνα το αργά γύρω από αυτή τη θέση. Κάθε τελεία πρέπει να ανάψει.</CardText>
            <View style={{ height: 130 }}>
              {ui.dots.map((d, k) => (
                <View
                  key={k}
                  style={[
                    s.cover,
                    { left: `${50 + 47 * d.x}%`, top: 60 - 58 * d.y },
                    d.on && s.coverOn,
                    d.now && { backgroundColor: AMBER, borderColor: AMBER, shadowColor: AMBER, shadowOpacity: 1, transform: [{ scale: 1.6 }] },
                  ]}
                />
              ))}
            </View>
          </Card>
        </View>
      )}

      {/* test recording */}
      {rec === 1 && (
        <Card style={sheet}>
          <CardTitle>Εγγραφή δοκιμής</CardTitle>
          <CardText>
            Βάλε το κέντρο της οθόνης εκεί που πραγματικά είναι ο ήχος και πάτα Εγγραφή. Μετά στρίβε αργά το κινητό τριγύρω για 10
            δευτερόλεπτα.
          </CardText>
          <View style={s.row}>
            <Key label="ΕΓΓΡΑΦΗ" onPress={recordNow} tilt={tilt} width={(W - 72 - 12) * 0.6} height={52} look="copper" />
            <Key label="ΑΚΥΡΟ" onPress={() => setRec(0)} tilt={tilt} width={(W - 72 - 12) * 0.4} height={52} />
          </View>
        </Card>
      )}
      {rec === 2 && !leak && (
        <View style={s.toastRow} pointerEvents="none">
          <Text style={[s.toast, { color: ALARM }]}>● Γράφει {ui.left} · στρίβε αργά</Text>
        </View>
      )}

      {leak > 0 && (
        <Leak
          width={W}
          height={H}
          cy={cy}
          zeroS={ZERO_S}
          hiss={ui.hiss}
          pointer={pointer}
          measuring={leak === 2}
          recording={rec === 2}
          startsIn={startsIn}
          left={ui.left}
          onZero={zeroNow}
          sense={sense}
          onSense={() => {
            const to = nextSense(sense);
            StereoDirection.setSetting('sense', String(to));
            setSense(to);
            say(to === 2 ? 'Ευαισθησία: μέγιστη, μόνο σε ησυχία' : `Ευαισθησία: ${senseName(to)}`);
          }}
          onPhoto={takePhoto}
          onRecord={recordLeak}
          onEnd={() => {
            endLeak();
            setTools(0);
          }}
        />
      )}

      {tools !== null && (
        <Tools
          start={tools}
          width={W}
          height={H}
          say={say}
          onSaved={saved}
          onClose={() => setTools(null)}
          onLeak={() => {
            setTools(null);
            setLeak(1);
            openMic();
          }}
        />
      )}

      {/* menu */}
      {menu && (
        <Pressable style={[StyleSheet.absoluteFill, s.menuBack]} onPress={() => setMenu(false)}>
          <Card style={{ ...sheet, gap: 0 }}>
            <CardTitle>Ρυθμίσεις · {VERSION}</CardTitle>
            <View style={{ height: 8 }} />
            {spatial && (
              <>
                <MenuItem label="Εκμάθηση μικροφώνων" value="75 s" onPress={() => { setMenu(false); endLeak(); setTone(null); setBand(0); setLearn(1); }} />
                <MenuItem label="Εγγραφή δοκιμής" value="10 s" onPress={() => { setMenu(false); setRec(1); }} />
                <MenuItem label="Θέση στο δωμάτιο (3D)" value={info?.ar ? 'ανοιχτή' : 'κλειστή'} onPress={switchAR} />
                {!info?.ar && <MenuItem label="LiDAR" value={info?.lidar ? 'ανοιχτό' : 'κλειστό'} onPress={switchLidar} />}
              </>
            )}
            {!spatial && <MenuItem label="Αριστερά και δεξιά" value={flip ? 'ανάποδα' : 'κανονικά'} onPress={() => setFlip((v) => !v)} />}
            {spatial && !!info?.ar && (
              <MenuItem
                label="Μικρόφωνο διαρροής" value={leakHigh ? 'έως 24 kHz' : 'έως 17 kHz'}
                onPress={() => {
                  StereoDirection.setSetting('leakmic', leakHigh ? 'off' : 'on');
                  setLeakHigh(!leakHigh);
                }}
              />
            )}
            <MenuItem label="Μικρόφωνα" value={spatial ? 'και τα 4' : 'στερεοφωνικά'} onPress={switchMode} />
            <MenuItem label="Δοκιμή ήχου και δόνησης" value="2 s" onPress={() => { setMenu(false); tryFeel().then((text) => setProbe({ title: 'Ήχος και δόνηση', text })).catch(() => say('Δεν απάντησε')); }} />
          </Card>
        </Pressable>
      )}

      {/* result card */}
      {probe && (
        <Card style={{ ...sheet, top: cy - 130 }}>
          <CardTitle>{probe.title}</CardTitle>
          <CardText>{probe.text}</CardText>
          <Key label="ΕΝΤΑΞΕΙ" onPress={() => setProbe(null)} tilt={tilt} width={W - 72} height={52} />
        </Card>
      )}

      {/* toast */}
      {toast && (
        <View style={s.toastRow} pointerEvents="none">
          <Text style={s.toast}>{toast}</Text>
        </View>
      )}
    </View>
  );
}

function sure(m: Source | null) {
  return !!m && m.strength > 0.45 && m.spread < 40;
}

function MenuItem({ label, value, onPress }: { label: string; value?: string; onPress: () => void }) {
  return (
    <Pressable
      onPressIn={() => feel('tick')}
      onPress={onPress}
      style={({ pressed }) => [s.menuItem, pressed && { opacity: 0.55 }]}
    >
      <Text style={s.menuText}>{label}</Text>
      <Text style={s.menuValue}>{value}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000' },
  abs: { position: 'absolute' },
  row: { flexDirection: 'row', gap: 12, marginTop: 4 },
  other: {
    width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.75)', backgroundColor: 'rgba(255,255,255,0.12)',
    shadowColor: '#9fd4ff', shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 },
  },
  top: { position: 'absolute', top: 58, left: 20, right: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { fontFamily: FONT, fontSize: 13, fontWeight: '600', letterSpacing: 3.6, color: CREAM },
  lamp: { width: 6, height: 6, borderRadius: 3, shadowOpacity: 1, shadowRadius: 5, shadowOffset: { width: 0, height: 0 } },
  status: { fontFamily: FONT, fontSize: 12, color: DIM },
  soundTag: { fontFamily: FONT, fontSize: 14, fontWeight: '600', letterSpacing: 2.4, color: CREAM, textShadowColor: 'rgba(0,0,0,0.9)', textShadowRadius: 8 },
  seenTag: { fontFamily: FONT, fontSize: 11.5, letterSpacing: 1.4, color: DIM },
  panel: { position: 'absolute', left: 20, right: 20, justifyContent: 'space-between' },
  number: { fontFamily: FONT, fontSize: 48, lineHeight: 52, fontWeight: '200', letterSpacing: -1.5, color: CREAM, fontVariant: ['tabular-nums'] },
  cue: { fontFamily: FONT, fontSize: 21, lineHeight: 26, fontWeight: '600', color: CREAM },
  sub: { fontFamily: FONT, fontSize: 14, lineHeight: 19, color: DIM },
  spec: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 2.5 },
  specBar: { flex: 1, borderRadius: 2 },
  toneLine: { position: 'absolute', top: -4, bottom: 0, width: 2, borderRadius: 1, backgroundColor: AMBER },
  err: { fontFamily: FONT, color: ALARM, fontSize: 13, textAlign: 'center' },
  cover: { position: 'absolute', width: 8, height: 8, borderRadius: 4, borderWidth: 1, borderColor: 'rgba(243,237,227,0.35)' },
  coverOn: { backgroundColor: CREAM, borderColor: CREAM, shadowColor: ICE, shadowOpacity: 1, shadowRadius: 5, shadowOffset: { width: 0, height: 0 } },
  toastRow: { position: 'absolute', left: 20, right: 20, top: 122, alignItems: 'center' },
  toast: {
    fontFamily: FONT, fontSize: 13.5, fontWeight: '600', color: CREAM, backgroundColor: 'rgba(20,20,23,0.94)', borderRadius: 19, overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth * 2, borderColor: 'rgba(255,255,255,0.12)', paddingHorizontal: 18, paddingVertical: 10, textAlign: 'center',
  },
  menuBack: { backgroundColor: 'rgba(0,0,0,0.55)' },
  menuItem: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.14)' },
  menuText: { fontFamily: FONT, fontSize: 16.5, color: CREAM },
  menuValue: { fontFamily: FONT, fontSize: 15, color: DIM },

  title: { fontFamily: FONT, fontSize: 40, fontWeight: '200', letterSpacing: -0.4, color: CREAM },
  lead: { fontFamily: FONT, fontSize: 17, lineHeight: 24, color: CREAM },
  stepNo: { fontFamily: FONT, width: 14, fontSize: 15, lineHeight: 21, fontWeight: '600', color: AMBER, fontVariant: ['tabular-nums'] },
  stepText: { flex: 1, fontFamily: FONT, fontSize: 15, lineHeight: 21, color: DIM },
  note: { fontFamily: FONT, color: FAINT, fontSize: 12, lineHeight: 17, textAlign: 'center' },
});
