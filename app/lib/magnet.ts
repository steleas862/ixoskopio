/**
 * Valve / contactor check: from the readings of the native side to what the screen says.
 * The picture only shows what the phone has evidence for: the plunger moves when a click is heard, gas flows when the
 * sound of the flow changes.
 */
export type Tool = 'valve' | 'relay';

export type Reading = {
  ac: number; dc: number; limitAc: number; limitDc: number;
  state: 0 | 1 | 2 | 3;
  switches: number; last: -1 | 0 | 1;
  click: number; flow: number; since: number;
  zeroing: number;
};

/** A click this far above the noise, and a change of level this large, count. dB. */
export const CLICK_DB = 10;
export const FLOW_DB = 2.5;
/** What the native side says when the microphone delivered nothing at that moment. */
export const UNHEARD = -2;
export const UNHEARD_FLOW = 998;
/** AC field from here up is a coil right at the phone. Weaker can be a cable next to it. µT. */
export const STRONG = 10;
export const STRONG_DC = 30;
/** Field at the top of the scale, µT. */
const FULL = 400;

export type Phase =
  | 'lost' // no zero, or the readings broke off
  | 'zero'
  | 'none' // no field here
  | 'iron' // steady field only: sheet metal, a compressor, a magnet. Not a success.
  | 'weak' // alternating, but too little to be sure it is this coil
  | 'field' // coil live, switch not seen yet
  | 'wait' // switched on, listening
  | 'moved' // click, flow not judged yet
  | 'works' // valve: click and flow; contactor: click
  | 'same' // click, flow unchanged
  | 'flowonly' // flow changed, no click
  | 'stuck' // field without a click
  | 'far' // the same, but the field is too weak to blame the valve
  | 'deaf' // switched, but the microphone delivered nothing: no verdict
  | 'half' // click, and then nothing more was heard
  | 'off'; // switched off just now

/** 0 dark, 1 lit, 2 listening, 3 missing (red). */
export type LampState = 0 | 1 | 2 | 3;

export type MagnetView = {
  phase: Phase;
  title: string;
  text: string;
  /** What the last completed check said, once the field is gone. */
  memo: string | null;
  lamps: { field: LampState; click: LampState; flow: LampState };
  /** The word on the screen, and the number under it. */
  word: 'δυνατό' | 'αδύναμο' | 'κανένα' | null;
  small: string;
  /** µT, and whether it counts. */
  field: number;
  live: boolean;
  steady: boolean;
  /** 0…1 for the ring. */
  level: number;
  move: boolean;
  flow: boolean;
  warn: boolean;
  clickDb: number | null;
  flowDb: number | null;
};

type Switch = { click: number; flow: number };
const clicked = (s: Switch) => s.click >= CLICK_DB;
const flowKnown = (s: Switch) => s.flow !== 999 && s.flow !== UNHEARD_FLOW;
const flowed = (s: Switch) => flowKnown(s) && Math.abs(s.flow) >= FLOW_DB;

/** The ring: a glimmer below the limit, then logarithmic up to full. */
export function levelOf(value: number, limit: number): number {
  if (!(limit > 0) || !(value > 0)) return 0;
  if (value < limit) return 0.1 * (value / limit) ** 2;
  return Math.min(1, 0.24 + 0.76 * (Math.log(value / limit) / Math.log(Math.max(2, FULL / limit))));
}

const DONE: Partial<Record<Phase, string>> = {
  works: 'Μάλλον δουλεύει',
  same: 'Κουνήθηκε, η ροή ίδια',
  flowonly: 'Άλλαξε η ροή, χωρίς κλικ',
  stuck: 'Πεδίο χωρίς κλικ',
};

export class Judge {
  tool: Tool;
  private seen = 0;
  private on: Switch | null = null;
  private off: Switch | null = null;
  private memo: string | null = null;

  constructor(tool: Tool) {
    this.tool = tool;
  }

  reset() {
    this.seen = 0;
    this.on = this.off = null;
    this.memo = null;
  }

  add(e: Reading): MagnetView {
    if (e.zeroing !== 0) this.reset();
    if (e.switches < this.seen) this.reset();
    if (e.switches > this.seen) {
      this.seen = e.switches;
      if (e.last > 0) {
        this.on = { click: -1, flow: 999 };
        this.off = null;
        this.memo = null;
      } else if (e.last < 0) this.off = { click: -1, flow: 999 };
    }
    const cur = e.last > 0 ? this.on : e.last < 0 ? this.off : null;
    if (cur) {
      cur.click = e.click;
      cur.flow = e.flow;
    }
    const live = e.state === 1 || e.state === 3;
    // the field went without the phone being still (it was taken away): what was found stays as a note
    const phase = this.phase(e, live);
    if (DONE[phase]) this.memo = DONE[phase]!;
    if (!live && this.on && !this.off && (phase === 'none' || phase === 'iron')) this.on = null;
    const valve = this.tool === 'valve';
    const sw = this.off && !live ? this.off : live ? this.on : null;
    const lamp = (ok: boolean, known: boolean): LampState => (!sw ? 0 : ok ? 1 : known ? 3 : 2);
    const steady = e.state >= 2;
    const strong = steady ? e.dc >= STRONG_DC : e.ac >= STRONG;
    const uT = (v: number) => `${v < 9.95 ? Math.max(0, v).toFixed(1).replace('.', ',') : Math.round(v)} μT`;
    const known = phase !== 'lost' && phase !== 'zero';
    return {
      phase,
      ...this.words(phase, steady),
      word: !known ? null : !live ? 'κανένα' : strong ? 'δυνατό' : 'αδύναμο',
      small: !known ? '' : live ? `${uT(steady ? e.dc : e.ac)}${steady ? ' σταθερό' : ''}` : phase === 'iron' ? `σταθερό ${uT(e.dc)}, μάλλον όχι από ρεύμα` : uT(e.ac),
      memo: phase === 'none' || phase === 'iron' || phase === 'off' ? this.memo : null,
      lamps: {
        field: !live ? 0 : phase === 'weak' ? 2 : 1,
        // nothing heard is dark, not red: it says nothing about the valve
        click: sw && sw.click !== UNHEARD ? lamp(clicked(sw), sw.click >= 0) : 0,
        flow: valve && sw && sw.flow !== UNHEARD_FLOW ? lamp(flowed(sw), sw.flow !== 999) : 0,
      },
      field: Math.max(0, steady ? e.dc : e.ac),
      live,
      steady,
      // only a coil fills the ring
      level: phase === 'iron' ? 0 : steady ? Math.max(0.24, levelOf(e.dc, e.limitDc)) : phase === 'weak' ? Math.min(0.13, levelOf(e.ac, e.limitAc)) : levelOf(e.ac, e.limitAc),
      move: live && (phase === 'moved' || phase === 'half' || phase === 'works' || phase === 'same' || phase === 'flowonly'),
      flow: live && (phase === 'flowonly' || (valve && phase === 'works')),
      warn: phase === 'stuck',
      clickDb: sw && sw.click >= 0 ? sw.click : null,
      flowDb: valve && sw && flowKnown(sw) ? sw.flow : null,
    };
  }

  private phase(e: Reading, live: boolean): Phase {
    if (e.zeroing < 0) return 'lost';
    if (e.zeroing > 0) return 'zero';
    if (!live) return this.off && e.since < 8 ? 'off' : e.state === 2 ? 'iron' : 'none';
    const s = this.on;
    if (!s) return e.state === 1 && e.ac < STRONG ? 'weak' : 'field';
    if (s.click === -1) return 'wait';
    const silent = e.state === 1 && e.ac < STRONG ? 'far' : 'stuck';
    if (this.tool === 'relay') return s.click === UNHEARD ? 'deaf' : clicked(s) ? 'works' : silent;
    if (s.flow === 999) return clicked(s) ? 'moved' : 'wait';
    if (s.click === UNHEARD) return flowed(s) ? 'flowonly' : 'deaf';
    if (s.flow === UNHEARD_FLOW) return clicked(s) ? 'half' : 'deaf';
    if (clicked(s)) return flowed(s) ? 'works' : 'same';
    return flowed(s) ? 'flowonly' : silent;
  }

  private words(p: Phase, steady: boolean): { title: string; text: string } {
    const valve = this.tool === 'valve';
    switch (p) {
      case 'lost':
        return { title: 'Μισό μέτρο μακριά', text: 'Κράτα το κινητό μακριά από πηνία, μοτέρ και σίδερα και πάτα Μηδενισμός.' };
      case 'zero':
        return { title: 'Κράτα το ακίνητο', text: 'Μετράω το πεδίο του χώρου.' };
      case 'none':
        return valve
          ? { title: 'Δεν βλέπω πεδίο', text: 'Βάλε την πλάτη του κινητού στο πλαστικό του πηνίου, εκεί που φωτίζει. Όχι στα φις.' }
          : { title: 'Δεν βλέπω πεδίο', text: 'Φέρε την πλάτη του κινητού 2-3 cm από το πηνίο, εκεί που φωτίζει. Χωρίς να ακουμπήσει.' };
      case 'iron':
        return { title: 'Μόνο σταθερό πεδίο', text: 'Μάλλον λαμαρίνα ή συμπιεστής. Αν το πηνίο είναι DC, άναψέ το με το κινητό ακίνητο εκεί.' };
      case 'weak':
        return { title: 'Κάτι φαίνεται, όχι σίγουρο', text: 'Μπορεί να είναι καλώδιο δίπλα. Μετακίνησε λίγο το κινητό πάνω στο πηνίο, να γράψει «δυνατό».' };
      case 'field':
        return { title: steady ? 'Το πηνίο DC άναψε' : 'Το πηνίο έχει πεδίο', text: 'Κράτα το κινητό εκεί, σβήσε και άναψέ το. Θα ακούσω αν κουνιέται.' };
      case 'wait':
        return { title: 'Ακούω…', text: valve ? 'Άναψε. Μην κουνηθείς, ακούω κλικ και ροή.' : 'Άναψε. Μην κουνηθείς.' };
      case 'moved':
        return { title: 'Κλικ!', text: 'Κουνήθηκε. Ακούω αν άλλαξε η ροή.' };
      case 'works':
        return valve
          ? { title: 'Μάλλον δουλεύει', text: 'Πεδίο, κλικ και αλλαγή στη ροή, όλα μαζί.' }
          : { title: 'Όπλισε', text: 'Πεδίο και κλικ μαζί. Αν περνάνε οι επαφές ρεύμα το λέει μόνο το πολύμετρο.' };
      case 'same':
        return { title: 'Κουνήθηκε, η ροή ίδια', text: 'Με σβηστό συμπιεστή είναι φυσικό. Αλλιώς ίσως δεν ανοίγει όλη.' };
      case 'flowonly':
        return { title: 'Άλλαξε η ροή', text: 'Κλικ δεν άκουσα, ίσως από τον θόρυβο. Το πιθανότερο: άνοιξε.' };
      case 'stuck':
        return valve
          ? { title: 'Πεδίο χωρίς κλικ', text: 'Ίσως έχει κολλήσει. Ξαναδοκίμασε με το κινητό να ακουμπάει στο σώμα της.' }
          : { title: 'Πεδίο χωρίς κλικ', text: 'Ίσως δεν όπλισε. Ξαναδοκίμασε και δες τις επαφές με πολύμετρο.' };
      case 'far':
        return { title: 'Κλικ δεν άκουσα', text: 'Το πεδίο είναι αδύναμο, άρα δεν βγάζω συμπέρασμα. Πιο κοντά στο πηνίο, και ξανά.' };
      case 'deaf':
        return { title: 'Δεν άκουσα, ξανά', text: 'Το μικρόφωνο δεν έδωσε ήχο εκείνη τη στιγμή. Σβήσε και άναψέ το ξανά.' };
      case 'half':
        return { title: 'Κουνήθηκε', text: 'Άκουσα το κλικ, τη ροή όχι. Σβήσε και άναψέ το ξανά.' };
      case 'off': {
        const c = this.off!;
        return {
          title: 'Έσβησε',
          text: c.click === UNHEARD ? 'Το πεδίο έφυγε. Κλικ δεν άκουσα, ξανά.' : c.click < 0 ? 'Ακούω…' : clicked(c) ? 'Κλικ και στο σβήσιμο.' : 'Το πεδίο έφυγε, κλικ δεν άκουσα.',
        };
      }
    }
  }
}
