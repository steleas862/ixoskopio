/**
 * Valve / contactor check: from the readings of the native side to what the screen says.
 * The picture only shows what the phone has evidence for: the plunger moves when a click is heard, gas flows when the
 * sound of the flow changes.
 */
export type Tool = 'valve' | 'relay';

export type Reading = {
  ac: number; dc: number; limitAc: number; limitDc: number;
  state: 0 | 1 | 2;
  switches: number; last: -1 | 0 | 1;
  click: number; flow: number; since: number;
  zeroing: number;
};

/** A click this far above the noise, and a change of level this large, count. dB. */
export const CLICK_DB = 10;
export const FLOW_DB = 2.5;
/** Field at the top of the scale, µT. */
const FULL = 400;

export type Phase =
  | 'lost' // no zero, or the readings broke off
  | 'zero'
  | 'none' // no field here
  | 'field' // coil live, switch not seen yet
  | 'wait' // switched on, listening
  | 'moved' // click, flow not judged yet
  | 'works' // valve: click and flow; contactor: click
  | 'same' // click, flow unchanged
  | 'flowonly' // flow changed, no click
  | 'stuck' // field without a click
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
  /** µT to show, and whether it counts. */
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
const flowed = (s: Switch) => s.flow !== 999 && Math.abs(s.flow) >= FLOW_DB;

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
    const live = e.state > 0;
    // the field went without the phone being still (it was taken away): what was found stays as a note
    const phase = this.phase(e, live);
    if (DONE[phase]) this.memo = DONE[phase]!;
    if (!live && this.on && !this.off && phase === 'none') this.on = null;
    const valve = this.tool === 'valve';
    const sw = this.off && !live ? this.off : live ? this.on : null;
    const lamp = (ok: boolean, known: boolean): LampState => (!sw ? 0 : ok ? 1 : known ? 3 : 2);
    const steady = e.state === 2;
    return {
      phase,
      ...this.words(phase, steady),
      memo: phase === 'none' || phase === 'off' ? this.memo : null,
      lamps: {
        field: live ? 1 : 0,
        click: sw ? lamp(clicked(sw), sw.click >= 0) : 0,
        flow: valve && sw ? lamp(flowed(sw), sw.flow !== 999) : 0,
      },
      field: Math.max(0, steady ? e.dc : e.ac),
      live,
      steady,
      level: steady ? levelOf(e.dc, e.limitDc) : levelOf(e.ac, e.limitAc),
      move: live && (phase === 'moved' || phase === 'works' || phase === 'same' || phase === 'flowonly'),
      flow: live && (phase === 'flowonly' || (valve && phase === 'works')),
      warn: phase === 'stuck',
      clickDb: sw && sw.click >= 0 ? sw.click : null,
      flowDb: valve && sw && sw.flow !== 999 ? sw.flow : null,
    };
  }

  private phase(e: Reading, live: boolean): Phase {
    if (e.zeroing < 0) return 'lost';
    if (e.zeroing > 0) return 'zero';
    if (!live) return this.off && e.since < 8 ? 'off' : 'none';
    const s = this.on;
    if (!s) return 'field';
    if (s.click < 0) return 'wait';
    if (this.tool === 'relay') return clicked(s) ? 'works' : 'stuck';
    if (s.flow === 999) return clicked(s) ? 'moved' : 'wait';
    if (clicked(s)) return flowed(s) ? 'works' : 'same';
    return flowed(s) ? 'flowonly' : 'stuck';
  }

  private words(p: Phase, steady: boolean): { title: string; text: string } {
    const valve = this.tool === 'valve';
    switch (p) {
      case 'lost':
        return { title: 'Μισό μέτρο μακριά', text: 'Κράτα το κινητό μακριά από πηνία, μοτέρ και σίδερα και πάτα Μηδενισμός.' };
      case 'zero':
        return { title: 'Κράτα το ακίνητο', text: 'Μετράω το πεδίο του χώρου.' };
      case 'none':
        return { title: 'Δεν βλέπω πεδίο', text: 'Ακούμπησε την πάνω άκρη του κινητού στο πλαστικό του πηνίου.' };
      case 'field':
        return steady
          ? { title: 'Σταθερό πεδίο', text: 'Πηνίο DC, μαγνήτης ή σίδερο. Σβήσε και άναψέ το: αν αλλάζει, είναι το πηνίο.' }
          : { title: 'Το πηνίο έχει πεδίο', text: 'Κράτα το κινητό εκεί, σβήσε και άναψέ το. Θα ακούσω αν κουνιέται.' };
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
      case 'off': {
        const c = this.off!;
        return {
          title: 'Έσβησε',
          text: c.click < 0 ? 'Ακούω…' : clicked(c) ? 'Κλικ και στο σβήσιμο.' : 'Το πεδίο έφυγε, κλικ δεν άκουσα.',
        };
      }
    }
  }
}
