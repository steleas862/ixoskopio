import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming } from 'react-native-reanimated';

import StereoDirection, { type MagnetEvent } from '../modules/stereo-direction';
import { feel, hush } from '../lib/feel';
import { Judge, type MagnetView, type Phase } from '../lib/magnet';
import { Dial } from './Dial';
import { Instrument, makeGauge, useAllPictures, type Kind } from './Instrument';
import { Aperture, Back, Cross, Dot, Key } from './Key';
import { Lamp } from './Lamp';
import { ALARM, AMBER, CREAM, DIM, FAINT, FONT, ICE, glide, useTilt } from './room';

const TOOLS: { id: Kind; name: string; title: string; text: string }[] = [
  { id: 'leak', name: 'ΔΙΑΡΡΟΗ', title: 'Διαρροή', text: 'Ακούει το σφύριγμα που δεν ακούς και βάφει την εικόνα εκεί που δυναμώνει.' },
  { id: 'valve', name: 'ΜΑΓΝΗΤΙΚΗ', title: 'Μαγνητική', text: 'Πεδίο, κλικ και ροή μαζί. Στα split είναι της τετράοδης, με ρεύμα συνήθως στη θέρμανση.' },
  { id: 'relay', name: 'ΡΕΛΕ', title: 'Ρελέ ισχύος', text: 'Πεδίο και κλικ μαζί: όπλισε ή όχι.' },
];
/** Seconds of zeroing. */
const ZERO_S = 4;
const REC_S = 10;

/** The full screen of the tools: the dial to choose one, and the instrument itself. */
export function Tools({ width: W, height: H, start = 1, onLeak, onClose, onSaved, say }: {
  width: number;
  height: number;
  /** The tool under the needle at first: 0 leak, 1 valve, 2 contactor. */
  start?: number;
  onLeak: () => void;
  onClose: () => void;
  onSaved: (name: string) => void;
  say: (t: string) => void;
}) {
  const [at, setAt] = useState(start);
  const [shown, setShown] = useState<Kind>(TOOLS[start].id);
  const shownNow = useRef(shown);
  shownNow.current = shown;
  const [open, setOpen] = useState<'valve' | 'relay' | null>(null);
  const pictures = useAllPictures();
  const tilt = useTilt();
  const g = useRef(makeGauge()).current;
  const dial = useSharedValue(start);
  const wake = useSharedValue(0);
  const panel = useSharedValue(0); // 0 dial, 1 readings

  const top = 58;
  const unit = Math.min(W, H * 0.462);
  const face = unit * 1.17; // the instrument with a little air
  const canvasH = unit * 1.42; // and with room for its light to die out
  const middle = top + 34 + face; // where the words start
  const dialH = Math.min(196, H * 0.224);

  // the lights come up once the pictures are there
  const ready = !!pictures[shown];
  const first = useRef(true);
  useEffect(() => {
    return () => {
      if (swap.current) clearTimeout(swap.current);
      hush(false);
      StereoDirection.magnet(0);
    };
  }, []);

  /** A tube that catches: two flickers, then full. On the dial every object shows what it is about. */
  const light = (kind: Kind) => {
    g.wake.value = withSequence(withTiming(0.35, { duration: 60 }), withTiming(0.12, { duration: 70 }), withTiming(1, { duration: 620, easing: Easing.out(Easing.cubic) }));
    g.jet.value = kind === 'leak' ? withDelay(260, withTiming(1, { duration: 500 })) : 0;
    glide(g.dc, kind === 'leak' ? 1 : 0, { duration: 1 });
    glide(g.ac, kind === 'leak' ? 0 : 1, { duration: 1 });
    g.level.value = withDelay(180, withTiming(0.3, { duration: 900, easing: Easing.out(Easing.quad) }));
  };
  useEffect(() => {
    if (!ready) return;
    if (first.current) {
      feel('wake');
      wake.value = withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) });
    }
    first.current = false;
    light(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, ready]);

  const swap = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pick = (i: number) => {
    setAt(i);
    g.wake.value = withTiming(0, { duration: 130 });
    g.level.value = withTiming(0, { duration: 130 });
    g.jet.value = withTiming(0, { duration: 130 });
    if (swap.current) clearTimeout(swap.current);
    swap.current = setTimeout(() => {
      const id = TOOLS[i].id;
      // turned away and back: the same object, nothing to load
      if (id === shownNow.current) light(id);
      else setShown(id);
    }, 140);
  };

  const enter = () => {
    const id = TOOLS[at].id;
    if (id === 'leak') {
      onLeak();
      return;
    }
    g.level.value = withTiming(0, { duration: 420 });
    panel.value = withTiming(1, { duration: 460, easing: Easing.inOut(Easing.cubic) });
    setOpen(id);
  };
  const leave = () => {
    StereoDirection.magnet(0);
    hush(false);
    g.zero.value = -1;
    glide(g.move, 0, { duration: 160 });
    glide(g.flow, 0, { duration: 200 });
    glide(g.warn, 0, { duration: 200 });
    glide(g.ac, 1, { duration: 1 });
    glide(g.dc, 0, { duration: 1 });
    g.level.value = withTiming(0.3, { duration: 700 });
    panel.value = withTiming(0, { duration: 420, easing: Easing.inOut(Easing.cubic) });
    setOpen(null);
  };

  const dialStyle = useAnimatedStyle(() => ({ transform: [{ translateY: panel.value * (dialH + 40) }], opacity: 1 - panel.value }));
  const wordStyle = useAnimatedStyle(() => ({ opacity: wake.value * (1 - panel.value) * (0.25 + 0.75 * g.wake.value), transform: [{ translateY: -18 * panel.value + 6 * (1 - g.wake.value) }] }));
  const topStyle = useAnimatedStyle(() => ({ opacity: wake.value }));
  const tool = TOOLS[at];
  const keyW = 70;

  return (
    <View style={[StyleSheet.absoluteFill, s.black]}>
      <View style={{ position: 'absolute', left: 0, top: top + 34 - (canvasH - face) / 2 }} pointerEvents="none">
        <Instrument kind={shown} pictures={pictures[shown]} gauge={g} tilt={tilt} width={W} height={canvasH} unit={unit} />
      </View>

      <Animated.View style={[s.top, { top }, topStyle]}>
        <Key icon={open ? <Back /> : <Cross />} accessibilityLabel={open ? 'Πίσω' : 'Κλείσιμο'} onPress={open ? leave : onClose} tilt={tilt} width={46} height={46} radius={23} />
        <Text style={s.topText}>{open ? tool.name : 'ΕΡΓΑΛΕΙΑ'}</Text>
        <View style={{ width: 46 }} />
      </Animated.View>

      {/* choosing */}
      <Animated.View style={[s.words, { top: middle - 14 }, wordStyle]} pointerEvents="none">
        <Text style={s.toolName}>{tool.title}</Text>
        <Text style={s.text}>{tool.text}</Text>
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', left: 0, bottom: 0 }, dialStyle]} pointerEvents={open ? 'none' : 'auto'}>
        <Dial names={TOOLS.map((t) => t.name)} start={start} at={dial} onPick={pick} tilt={tilt} wake={wake} width={W} height={dialH + 30} />
        <Animated.View style={[{ position: 'absolute', left: W / 2 - keyW, bottom: 40 }, topStyle]}>
          <Key label="ΑΝΟΙΓΜΑ" onPress={enter} tilt={tilt} width={keyW * 2} height={58} radius={29} look="copper" />
        </Animated.View>
      </Animated.View>

      {/* measuring */}
      {open && <Readings key={open} tool={open} gauge={g} tilt={tilt} top={middle - 44} width={W} height={H} say={say} onSaved={onSaved} />}
    </View>
  );
}

function Readings({ tool, gauge: g, tilt, top, width: W, height: H, say, onSaved }: {
  tool: 'valve' | 'relay';
  gauge: ReturnType<typeof makeGauge>;
  tilt: ReturnType<typeof useTilt>;
  top: number;
  width: number;
  height: number;
  say: (t: string) => void;
  onSaved: (name: string) => void;
}) {
  const judge = useMemo(() => new Judge(tool), [tool]);
  const [v, setV] = useState<MagnetView>(() => judge.add({ ac: 0, dc: 0, limitAc: 0, limitDc: 0, state: 0, switches: 0, last: 0, click: -1, flow: 999, since: 0, zeroing: -1 }));
  const [left, setLeft] = useState(ZERO_S);
  const [rec, setRec] = useState(false);
  const was = useRef<Phase>('lost');
  const liveAt = useRef(0);
  const zeroing = useRef(false);
  const last = useRef<MagnetEvent | null>(null);
  const shown = useSharedValue(0);

  useEffect(() => {
    shown.value = withDelay(180, withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }));
    const sub = StereoDirection.addListener('onMagnet', (e) => {
      last.current = e;
      const n = judge.add(e);
      const before = was.current;
      was.current = n.phase;
      setV(n);

      // the ring: marks light one by one while zeroing
      if (n.phase === 'zero') {
        setLeft(Math.max(1, Math.ceil(e.zeroing)));
        g.zero.value = withTiming(1 - e.zeroing / ZERO_S, { duration: 130, easing: Easing.linear });
      } else if (zeroing.current) {
        zeroing.current = false;
        hush(false);
        if (n.phase === 'lost') g.zero.value = withTiming(-1, { duration: 1 });
        else {
          g.zero.value = withSequence(withTiming(1, { duration: 60 }), withDelay(260, withTiming(-1, { duration: 1 })));
          g.click.value = withSequence(withTiming(1, { duration: 1 }), withTiming(0, { duration: 700, easing: Easing.out(Easing.quad) }));
          feel('ready');
        }
      }
      if (n.phase === 'zero' || n.phase === 'lost') {
        g.level.value = withTiming(0, { duration: 200 });
        return;
      }

      g.level.value = withSpring(n.level, n.level > g.level.value ? { damping: 15, stiffness: 190 } : { damping: 24, stiffness: 120 });
      glide(g.ac, n.steady ? 0 : 1, { duration: 160 });
      glide(g.dc, n.steady ? 1 : 0, { duration: 160 });
      glide(g.flow, n.flow ? 1 : 0, { duration: n.flow ? 700 : 250 });
      glide(g.warn, n.warn ? 1 : 0, { duration: 260 });
      glide(g.move, n.move ? 1 : 0, { duration: n.move ? 110 : 130, easing: Easing.in(Easing.quad) });

      // Sound and touch only where they cannot be taken for the valve's own: after its click has been judged and
      // before the flow is listened to (0.7 s), or once everything is over.
      if (n.phase === before) {
        if (n.phase === 'field' && liveAt.current && Date.now() - liveAt.current > 500) {
          liveAt.current = 0;
          feel('live');
        }
        return;
      }
      liveAt.current = n.phase === 'field' ? Date.now() : 0;
      if (n.move && (before === 'wait' || before === 'field')) {
        g.click.value = withSequence(withTiming(1, { duration: 1 }), withTiming(0, { duration: 620, easing: Easing.out(Easing.quad) }));
        if (e.since < 0.6 || tool === 'relay' || n.phase !== 'moved') feel(tool === 'relay' ? 'contact' : 'clack');
      }
      if (n.phase === 'works' && tool === 'valve') setTimeout(() => feel('flow'), before === 'moved' ? 0 : 220);
      if (n.phase === 'works') setTimeout(() => feel('good'), tool === 'valve' ? 650 : 420);
      if (n.phase === 'stuck') feel('stuck');
      if (n.phase === 'off') setTimeout(() => feel('off'), 900);
    });
    return () => sub.remove();
  }, [g, judge, shown, tool]);

  const zero = () => {
    judge.reset();
    zeroing.current = true;
    was.current = 'zero';
    setLeft(ZERO_S);
    setV(judge.add({ ac: 0, dc: 0, limitAc: 0, limitDc: 0, state: 0, switches: 0, last: 0, click: -1, flow: 999, since: 0, zeroing: ZERO_S }));
    g.zero.value = 0;
    g.level.value = withTiming(0, { duration: 160 });
    glide(g.move, 0, { duration: 160 });
    glide(g.flow, 0, { duration: 160 });
    glide(g.warn, 0, { duration: 160 });
    // let the key come back up first: its own tap would be in the zero
    setTimeout(() => {
      hush(true);
      StereoDirection.magnet(ZERO_S);
    }, 260);
  };

  const record = async () => {
    if (rec) return;
    setRec(true);
    feel('rec');
    await new Promise((r) => setTimeout(r, 350));
    hush(true);
    try {
      const name = await StereoDirection.record(tool, REC_S, null);
      hush(false);
      feel('rec');
      onSaved(name);
    } catch (e: any) {
      hush(false);
      say(String(e?.message ?? 'Δεν αποθηκεύτηκε'));
    }
    setRec(false);
  };

  const photo = async () => {
    feel('shot');
    const d = new Date();
    const two = (n: number) => String(n).padStart(2, '0');
    const head = `${tool === 'valve' ? 'ΜΑΓΝΗΤΙΚΗ' : 'ΡΕΛΕ'} · ${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;
    const lines = [head, v.memo && !v.live ? v.memo : v.title];
    const signs = [`ΠΕΔΙΟ ${Math.round(v.field)} µT${v.steady ? ' (ΣΤΑΘΕΡΟ)' : ''}`];
    if (v.clickDb !== null) signs.push(`ΚΛΙΚ ${Math.round(v.clickDb)} dB`);
    if (v.flowDb !== null) signs.push(`ΡΟΗ ${v.flowDb > 0 ? '+' : '−'}${Math.abs(Math.round(v.flowDb))} dB`);
    lines.push(signs.join(' · '), 'ΕΝΔΕΙΞΗ, ΟΧΙ ΔΟΚΙΜΗ ΤΑΣΗΣ');
    try {
      await StereoDirection.snapshot(null, null, W, H, lines);
      say('Μπήκε στις Φωτογραφίες');
    } catch (e: any) {
      say(String(e?.message ?? 'Δεν αποθηκεύτηκε'));
    }
  };

  const style = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ translateY: 22 * (1 - shown.value) }] }));
  const lost = v.phase === 'lost';
  const zeroNow = v.phase === 'zero';
  const color = v.warn ? ALARM : v.live ? (v.steady ? ICE : AMBER) : CREAM;
  const small = H < 760;
  const side = 60;
  const gap = 12;

  return (
    <Animated.View style={[s.readings, { top, bottom: small ? 16 : 36 }, style]}>
      <View style={{ alignItems: 'center' }}>
        {lost ? (
          <View style={{ height: small ? 16 : 30 }} />
        ) : (
          <View style={s.numberRow}>
            <Text style={[s.number, small && { fontSize: 54, lineHeight: 58 }, { color: v.live || zeroNow ? CREAM : FAINT }]}>
              {zeroNow ? left : Math.round(v.field)}
            </Text>
            <Text style={[s.unit, { color: v.live ? color : FAINT }]}>{zeroNow ? 's' : 'µT'}</Text>
          </View>
        )}
        <Text style={[s.title, { color: v.warn ? ALARM : CREAM }]} numberOfLines={1} adjustsFontSizeToFit>{v.title}</Text>
        <Text style={[s.text, { minHeight: 42 }]}>{v.memo && v.phase === 'none' ? `Πριν λίγο: ${v.memo.toLowerCase()}. ${v.text}` : v.text}</Text>
      </View>

      <View style={s.lamps}>
        <Lamp label="ΠΕΔΙΟ" value={v.live ? `${Math.round(v.field)} µT` : null} state={v.lamps.field} color={v.steady ? ICE : AMBER} tilt={tilt} />
        <Lamp label="ΚΛΙΚ" value={v.clickDb !== null ? `${Math.round(v.clickDb)} dB` : null} state={v.lamps.click} color="#fff1d6" tilt={tilt} />
        {tool === 'valve' && (
          <Lamp label="ΡΟΗ" value={v.flowDb !== null ? `${v.flowDb >= 0 ? '+' : '−'}${Math.abs(v.flowDb).toFixed(0)} dB` : null} state={v.lamps.flow} color={ICE} tilt={tilt} />
        )}
      </View>

      <View style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', gap, justifyContent: 'center' }}>
          <Key label={lost ? 'ΜΗΔΕΝΙΣΜΟΣ' : zeroNow ? 'ΜΕΤΡΑΕΙ' : 'ΞΑΝΑ ΜΗΔΕΝΙΣΜΟΣ'} onPress={zero} tilt={tilt} width={W - 40 - 2 * side - 2 * gap} height={side} look={lost ? 'copper' : 'dark'} led={lost ? undefined : AMBER} lit={zeroNow} disabled={zeroNow || rec} />
          <Key icon={<Aperture />} accessibilityLabel="Φωτογραφία" onPress={photo} tilt={tilt} width={side} height={side} radius={side / 2} disabled={lost || zeroNow} />
          <Key icon={<Dot color={rec ? '#ff3b2e' : '#8f2a22'} />} accessibilityLabel="Εγγραφή δοκιμής" onPress={record} tilt={tilt} width={side} height={side} radius={side / 2} disabled={lost || zeroNow || rec} />
        </View>
        <Text style={s.fine}>{rec ? `Γράφει ${REC_S} δευτερόλεπτα. Σβήσε και άναψέ το τώρα.` : 'Ένδειξη πεδίου, όχι δοκιμή τάσης.'}</Text>
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  black: { backgroundColor: '#000' },
  top: { position: 'absolute', left: 20, right: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topText: { fontFamily: FONT, fontSize: 13, fontWeight: '600', letterSpacing: 3.2, color: DIM },
  words: { position: 'absolute', left: 30, right: 30, alignItems: 'center', gap: 6 },
  toolName: { fontFamily: FONT, fontSize: 32, fontWeight: '300', letterSpacing: 0.2, color: CREAM },
  text: { fontFamily: FONT, fontSize: 15, lineHeight: 21, color: DIM, textAlign: 'center' },
  readings: { position: 'absolute', left: 20, right: 20, justifyContent: 'space-between' },
  numberRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  number: { fontFamily: FONT, fontSize: 68, lineHeight: 72, fontWeight: '200', letterSpacing: -2, fontVariant: ['tabular-nums'] },
  unit: { fontFamily: FONT, fontSize: 19, fontWeight: '400' },
  title: { fontFamily: FONT, fontSize: 23, fontWeight: '600', letterSpacing: 0.1, marginTop: 2, marginBottom: 5 },
  lamps: { flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 6, marginBottom: 6 },
  fine: { fontFamily: FONT, fontSize: 12, color: FAINT, textAlign: 'center' },
});
