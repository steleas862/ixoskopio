import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming } from 'react-native-reanimated';

import StereoDirection, { type MagnetEvent } from '../modules/stereo-direction';
import { feel, hush } from '../lib/feel';
import { Judge, type MagnetView, type Phase } from '../lib/magnet';
import { Dial } from './Dial';
import { Instrument, makeGauge, useAllPictures, type Kind } from './Instrument';
import { Card, CardText, CardTitle } from './Card';
import { Aperture, Back, Cross, Dot, Key, Touch } from './Key';
import { Lamp } from './Lamp';
import { ALARM, AMBER, CREAM, DIM, FAINT, FONT, ICE, glide, useTilt } from './room';
import { SPOTS, TouchSpot, USUAL, readSpot, type Spot } from './TouchSpot';

const TOOLS: { id: Kind; name: string; title: string; text: string }[] = [
  { id: 'leak', name: 'ΔΙΑΡΡΟΗ', title: 'Διαρροή', text: 'Ακούει το σφύριγμα που δεν ακούς και βάφει την εικόνα εκεί που δυναμώνει.' },
  { id: 'valve', name: 'ΜΑΓΝΗΤΙΚΗ', title: 'Μαγνητική', text: 'Πεδίο, κλικ και ροή μαζί. Στα split είναι της τετράοδης, με ρεύμα συνήθως στη θέρμανση.' },
  { id: 'relay', name: 'ΡΕΛΕ', title: 'Ρελέ ισχύος', text: 'Πεδίο και κλικ μαζί: όπλισε ή όχι. Πλησίασε, μην ακουμπάς: έχει 230 V.' },
];
/** Seconds of zeroing. */
const ZERO_S = 4;
const REC_S = 10;
/** What a test recording shows, for the file's name. */
const STATES = [{ id: 'live', name: 'ΜΕ ΡΕΥΜΑ' }, { id: 'dead', name: 'ΧΩΡΙΣ' }, { id: 'switch', name: 'ΑΝΑΒΩ' }] as const;
/** Finding the sensor: seconds to move the phone to the next place, and to measure there. */
const MOVE_S = 2;
const HERE_S = 4;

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
  /** Which part of the phone's back feels most; null while it was never tried on this phone. */
  const [spot, setSpot] = useState<Spot | null>(() => readSpot(StereoDirection.getSetting('back')));
  const [mark, setMark] = useState<{ spot: Spot; on: boolean }>({ spot: spot ?? USUAL, on: false });
  const [asking, setAsking] = useState(false); // the card about finding it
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
        <View style={{ alignItems: 'center', gap: 3, flex: 1 }}>
          <Text style={s.topText}>{open ? tool.name : 'ΕΡΓΑΛΕΙΑ'}</Text>
          {open && <Text style={s.topSmall}>{open === 'valve' ? `Η πλάτη, ${SPOTS[spot ?? USUAL]}, στο πηνίο` : `Η πλάτη, ${SPOTS[spot ?? USUAL]}, 2-3 cm από το πηνίο`}</Text>}
        </View>
        {open === 'valve' ? (
          <Key icon={<Touch />} accessibilityLabel="Βρες το σημείο" onPress={() => setAsking(true)} tilt={tilt} width={46} height={46} radius={23} />
        ) : (
          <View style={{ width: 46 }} />
        )}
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
      {open && (
        <Readings
          key={open} tool={open} gauge={g} tilt={tilt} top={middle - 44} width={W} height={H} say={say} onSaved={onSaved}
          spot={spot} onMark={setMark} asking={asking} onAsked={() => setAsking(false)}
          onSpot={(to) => {
            StereoDirection.setSetting('back', to === null ? null : String(to));
            setSpot(to);
          }}
        />
      )}
      {open && <TouchSpot width={W} height={H} spot={mark.spot} on={mark.on} label={open === 'relay' ? 'ΑΠΟ ΠΙΣΩ, 2-3 cm' : 'ΑΠΟ ΠΙΣΩ ΤΟ ΠΗΝΙΟ'} />}
    </View>
  );
}

function Readings({ tool, gauge: g, tilt, top, width: W, height: H, say, onSaved, spot, onMark, asking, onAsked, onSpot }: {
  tool: 'valve' | 'relay';
  gauge: ReturnType<typeof makeGauge>;
  tilt: ReturnType<typeof useTilt>;
  top: number;
  width: number;
  height: number;
  say: (t: string) => void;
  onSaved: (name: string) => void;
  spot: Spot | null;
  /** Which point of the back to light. */
  onMark: (e: { spot: Spot; on: boolean }) => void;
  asking: boolean;
  onAsked: () => void;
  onSpot: (s: Spot | null) => void;
}) {
  const judge = useMemo(() => new Judge(tool), [tool]);
  const [v, setV] = useState<MagnetView>(() => judge.add({ ac: 0, dc: 0, limitAc: 0, limitDc: 0, state: 0, switches: 0, last: 0, click: -1, flow: 999, since: 0, zeroing: -1 }));
  const [left, setLeft] = useState(ZERO_S);
  const [rec, setRec] = useState(false);
  const [ask, setAsk] = useState(false);
  const [what, setWhat] = useState(0);
  /** Finding the sensor: the place being tried and the seconds left there. */
  const [find, setFind] = useState<{ at: 0 | 1 | 2; left: number; moving: boolean } | null>(null);
  const finding = useRef<{ from: number; best: [number, number, number] } | null>(null);
  const was = useRef<Phase>('lost');
  const liveAt = useRef(0);
  const zeroing = useRef(false);
  const last = useRef<MagnetEvent | null>(null);
  const shown = useSharedValue(0);

  useEffect(() => {
    shown.value = withDelay(180, withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }));
    const sub = StereoDirection.addListener('onMagnet', (e) => {
      last.current = e;
      if (finding.current) {
        search(e);
        return;
      }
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

  /** Three places up the back, one after the other, on a coil that is on: the strongest is where the sensor sits. */
  const search = (e: MagnetEvent) => {
    const q = finding.current!;
    const t = (Date.now() - q.from) / 1000;
    const at = Math.floor(t / (MOVE_S + HERE_S));
    if (e.zeroing !== 0 || at > 2) {
      finding.current = null;
      setFind(null);
      judge.reset();
      if (e.zeroing !== 0) return;
      const order = [0, 1, 2].sort((a, b) => q.best[b] - q.best[a]);
      const [top1, second] = [q.best[order[0]], q.best[order[1]]];
      if (top1 < 2) say('Δεν βρήκα πεδίο. Είναι σίγουρα αναμμένη;');
      else if (top1 < 1.25 * second) {
        onSpot(null);
        say('Και τα τρία πιάνουν περίπου το ίδιο');
      } else {
        onSpot(order[0] as Spot);
        say(`Το σημείο: πλάτη, ${SPOTS[order[0]]}. ${Math.round(top1)} μT έναντι ${Math.round(second)}`);
      }
      feel(top1 < 2 ? 'stuck' : 'good');
      return;
    }
    const into = t - at * (MOVE_S + HERE_S);
    const moving = into < MOVE_S;
    // the wave needs a moment to be measured after the phone came to rest
    if (into > MOVE_S + 1.2) q.best[at] = Math.max(q.best[at], e.ac);
    g.level.value = withTiming(moving ? 0 : Math.min(1, e.ac / 60), { duration: 120 });
    setFind((f) => {
      const next = { at: at as 0 | 1 | 2, left: Math.max(1, Math.ceil(moving ? MOVE_S - into : MOVE_S + HERE_S - into)), moving };
      if (f && f.at !== next.at) feel('tick');
      return f && f.at === next.at && f.left === next.left && f.moving === next.moving ? f : next;
    });
  };
  useEffect(() => () => void (finding.current = null), []);

  // which point to light: the one being tried, else the known one while the phone still has to be placed
  const place = v.phase === 'none' || v.phase === 'iron' || v.phase === 'weak' || v.phase === 'far';
  const litSpot: Spot = find ? find.at : (spot ?? USUAL);
  useEffect(() => {
    onMark({ spot: litSpot, on: !!find || place });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [litSpot, place, !!find]);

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

  const record = async (kind: string) => {
    if (rec) return;
    setRec(true);
    feel('rec');
    await new Promise((r) => setTimeout(r, 350));
    hush(true);
    try {
      const name = await StereoDirection.record(kind, REC_S, null);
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
    const signs = [`ΠΕΔΙΟ ${v.word ?? '-'} (${v.small})`];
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
  const wordColor = v.word === 'δυνατό' ? (v.steady ? ICE : AMBER) : v.word === 'αδύναμο' ? CREAM : DIM;
  const small = H < 760;
  const side = 60;
  const gap = 12;

  return (
    <Animated.View style={[s.readings, { top, bottom: small ? 16 : 36 }, style]}>
      <View style={{ alignItems: 'center' }}>
        {lost ? (
          <View style={{ height: small ? 16 : 30 }} />
        ) : (
          <View style={{ alignItems: 'center', height: small ? 58 : 66 }}>
            {find || zeroNow ? (
              <Text style={[s.number, small && { fontSize: 50, lineHeight: 54 }]}>{find ? find.left : left}</Text>
            ) : (
              <>
                <Text style={[s.word, small && { fontSize: 32, lineHeight: 38 }]} numberOfLines={1} adjustsFontSizeToFit>
                  <Text style={{ color: DIM }}>Πεδίο: </Text>
                  <Text style={{ color: wordColor, fontWeight: '500' }}>{v.word}</Text>
                </Text>
                <Text style={s.small}>{v.small}</Text>
              </>
            )}
          </View>
        )}
        <Text style={[s.title, { color: v.warn ? ALARM : CREAM }]} numberOfLines={1} adjustsFontSizeToFit>{find ? (find.moving ? `Ακούμπα την πλάτη, ${SPOTS[find.at]}` : 'Κράτα το εκεί') : v.title}</Text>
        <Text style={[s.text, { minHeight: 42 }]}>
          {find ? 'Το σημείο που φωτίζει, στο ίδιο μέρος του πηνίου κάθε φορά.' : v.memo && v.phase === 'none' ? `Πριν λίγο: ${v.memo.toLowerCase()}. ${v.text}` : v.text}
        </Text>
      </View>

      <View style={s.lamps}>
        <Lamp label="ΠΕΔΙΟ" value={v.live ? v.word : null} state={v.lamps.field} color={v.steady ? ICE : AMBER} tilt={tilt} />
        <Lamp label="ΚΛΙΚ" value={v.clickDb !== null ? `${Math.round(v.clickDb)} dB` : null} state={v.lamps.click} color="#fff1d6" tilt={tilt} />
        {tool === 'valve' && (
          <Lamp label="ΡΟΗ" value={v.flowDb !== null ? `${v.flowDb >= 0 ? '+' : '−'}${Math.abs(v.flowDb).toFixed(0)} dB` : null} state={v.lamps.flow} color={ICE} tilt={tilt} />
        )}
      </View>

      <View style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', gap, justifyContent: 'center' }}>
          <Key label={lost ? 'ΜΗΔΕΝΙΣΜΟΣ' : zeroNow ? 'ΜΕΤΡΑΕΙ' : 'ΞΑΝΑ ΜΗΔΕΝΙΣΜΟΣ'} onPress={zero} tilt={tilt} width={W - 40 - 2 * side - 2 * gap} height={side} look={lost ? 'copper' : 'dark'} led={lost ? undefined : AMBER} lit={zeroNow} disabled={zeroNow || rec} />
          <Key icon={<Aperture />} accessibilityLabel="Φωτογραφία" onPress={photo} tilt={tilt} width={side} height={side} radius={side / 2} disabled={lost || zeroNow} />
          <Key icon={<Dot color={rec ? '#ff3b2e' : '#8f2a22'} />} accessibilityLabel="Εγγραφή δοκιμής" onPress={() => setAsk(true)} tilt={tilt} width={side} height={side} radius={side / 2} disabled={lost || zeroNow || rec} />
        </View>
        <View style={{ gap: 2 }}>
          {rec ? (
            <Text style={s.warn}>{`Γράφει ${REC_S} δευτερόλεπτα. ${what === 2 ? 'Άναψε και σβήσε το τώρα.' : 'Κράτα το ακίνητο.'}`}</Text>
          ) : (
            <>
              {tool === 'relay' && <Text style={[s.warn, { color: '#ff7a5c' }]}>⚠ Έχει 230 V. Πλησίασε, μην ακουμπάς.</Text>}
              <Text style={s.warn}>Ένδειξη πεδίου, όχι δοκιμή τάσης.</Text>
            </>
          )}
        </View>
      </View>

      {(ask || asking) && (
        <View style={{ position: 'absolute', left: -20, right: -20, top: -top, bottom: -(small ? 16 : 36), justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' }}>
          <Card style={{ marginHorizontal: 16, marginBottom: small ? 14 : 30 }}>
            {asking ? (
              <>
                <CardTitle>Ποιο σημείο της πλάτης πιάνει;</CardTitle>
                <CardText>Στο iPhone 18 Pro φαίνεται να είναι στη μέση. Σε άλλο κινητό, ή για σιγουριά, έλεγξέ το μία φορά με μια μαγνητική που έχει ρεύμα.</CardText>
                <CardText>Θα φωτίσουν τρία σημεία, 6 δευτερόλεπτα το καθένα. Βάλε κάθε φορά το φωτισμένο, από την πλάτη, στο ίδιο μέρος του πηνίου. Μόνο στο πλαστικό.</CardText>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Key
                    label="ΞΕΚΙΝΑ" tilt={tilt} width={(W - 72 - 10) * 0.62} height={54} look="copper"
                    onPress={() => {
                      onAsked();
                      if (lost || zeroNow) {
                        say('Πρώτα Μηδενισμός');
                        return;
                      }
                      finding.current = { from: Date.now(), best: [0, 0, 0] };
                      setFind({ at: 0, left: MOVE_S, moving: true });
                    }}
                  />
                  <Key label="ΑΚΥΡΟ" onPress={onAsked} tilt={tilt} width={(W - 72 - 10) * 0.38} height={54} />
                </View>
              </>
            ) : (
              <>
                <CardTitle>Τι γράφουμε;</CardTitle>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  {STATES.map((o, i) => (
                    <Key key={o.id} label={o.name} onPress={() => setWhat(i)} tilt={tilt} width={((W - 72 - 20) * [0.42, 0.29, 0.29][i])} height={50} led={AMBER} lit={what === i} />
                  ))}
                </View>
                <CardText>
                  {what === 0
                    ? 'Το πηνίο έχει ρεύμα όλη την ώρα. Κράτα το κινητό ακίνητο στη θέση του.'
                    : what === 1
                      ? 'Το ίδιο πηνίο χωρίς ρεύμα, με το κινητό στην ίδια ακριβώς θέση.'
                      : 'Άναψε και σβήσε το μία φορά μέσα στα 10 δευτερόλεπτα, με το κινητό ακίνητο.'}
                </CardText>
                {tool === 'relay' && <CardText strong>Έχει 230 V: πλησίασε, μην ακουμπάς.</CardText>}
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Key
                    label="ΕΓΓΡΑΦΗ" tilt={tilt} width={(W - 72 - 10) * 0.62} height={54} look="copper"
                    onPress={() => {
                      setAsk(false);
                      record(`${tool}-${STATES[what].id}${tool === 'valve' && spot !== null ? `-${['top', 'middle', 'bottom'][spot]}` : ''}`);
                    }}
                  />
                  <Key label="ΑΚΥΡΟ" onPress={() => setAsk(false)} tilt={tilt} width={(W - 72 - 10) * 0.38} height={54} />
                </View>
              </>
            )}
          </Card>
        </View>
      )}
    </Animated.View>
  );
}

const s = StyleSheet.create({
  black: { backgroundColor: '#000' },
  top: { position: 'absolute', left: 20, right: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topSmall: { fontFamily: FONT, fontSize: 12.5, fontWeight: '500', color: '#ffb871' },
  topText: { fontFamily: FONT, fontSize: 13, fontWeight: '600', letterSpacing: 3.2, color: DIM },
  words: { position: 'absolute', left: 30, right: 30, alignItems: 'center', gap: 6 },
  toolName: { fontFamily: FONT, fontSize: 32, fontWeight: '300', letterSpacing: 0.2, color: CREAM },
  text: { fontFamily: FONT, fontSize: 15, lineHeight: 21, color: DIM, textAlign: 'center' },
  readings: { position: 'absolute', left: 20, right: 20, justifyContent: 'space-between' },
  number: { fontFamily: FONT, fontSize: 60, lineHeight: 64, fontWeight: '200', letterSpacing: -2, fontVariant: ['tabular-nums'], color: CREAM },
  word: { fontFamily: FONT, fontSize: 38, lineHeight: 44, fontWeight: '300', letterSpacing: -0.4 },
  small: { fontFamily: FONT, fontSize: 14, lineHeight: 18, color: DIM, fontVariant: ['tabular-nums'] },
  title: { fontFamily: FONT, fontSize: 23, fontWeight: '600', letterSpacing: 0.1, marginTop: 2, marginBottom: 5 },
  lamps: { flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 6, marginBottom: 6 },
  warn: { fontFamily: FONT, fontSize: 15.5, lineHeight: 20, fontWeight: '600', color: '#ffd9a6', textAlign: 'center' },
});
