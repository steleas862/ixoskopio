/** Touch and sound together: every event has one shape, drawn once here. */
import { Asset } from 'expo-asset';
import * as Haptics from 'expo-haptics';

import StereoDirection from '../modules/stereo-direction';

/** [when s, strength 0…1, sharpness 0…1, length s (0 = a single tap)] */
type Beat = [number, number, number, number];
type Shape = { sound?: number; touch: Beat[]; plain?: () => void };

const light = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
const medium = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
const heavy = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);

const SHAPES = {
  // a key with travel: it gives, then lands; and springs back
  down: { sound: require('../assets/sfx/down.wav'), touch: [[0, 0.28, 0.9, 0], [0.012, 0.85, 0.42, 0]], plain: medium },
  up: { sound: require('../assets/sfx/up.wav'), touch: [[0, 0.42, 0.75, 0]], plain: light },
  // the dial
  tick: { sound: require('../assets/sfx/tick.wav'), touch: [[0, 0.3, 1, 0]], plain: light },
  stop: { sound: require('../assets/sfx/stop.wav'), touch: [[0, 0.95, 0.65, 0], [0.013, 0.4, 0.4, 0]], plain: medium },
  // lights up
  wake: { sound: require('../assets/sfx/wake.wav'), touch: [[0, 0.12, 0.05, 0.16], [0.16, 0.26, 0.15, 0.16], [0.32, 0.42, 0.25, 0.1], [0.42, 0.55, 0.6, 0]], plain: light },
  ready: { sound: require('../assets/sfx/ready.wav'), touch: [[0, 0.45, 0.8, 0], [0.095, 0.75, 0.9, 0]], plain: medium },
  // the coil: a buzz at the edge of the fingers
  live: { sound: require('../assets/sfx/live.wav'), touch: [[0, 0.5, 0.5, 0], [0.01, 0.4, 0.1, 0.1], [0.11, 0.2, 0.1, 0.08]], plain: light },
  off: { sound: require('../assets/sfx/off.wav'), touch: [[0, 0.35, 0.15, 0.12], [0.12, 0.3, 0.3, 0]], plain: light },
  // steel on steel
  clack: { sound: require('../assets/sfx/clack.wav'), touch: [[0, 0.4, 0.9, 0], [0.017, 1, 0.7, 0], [0.045, 0.3, 0.3, 0]], plain: heavy },
  contact: { sound: require('../assets/sfx/contact.wav'), touch: [[0, 1, 0.45, 0], [0.011, 0.9, 0.8, 0], [0.032, 0.4, 0.5, 0]], plain: heavy },
  flow: { sound: require('../assets/sfx/flow.wav'), touch: [[0, 0.16, 0.6, 0.12], [0.12, 0.34, 0.75, 0.2], [0.32, 0.16, 0.6, 0.25]], plain: light },
  good: { sound: require('../assets/sfx/good.wav'), touch: [[0, 0.45, 0.7, 0], [0.09, 0.6, 0.8, 0], [0.18, 0.9, 0.9, 0]], plain: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success) },
  stuck: { sound: require('../assets/sfx/stuck.wav'), touch: [[0, 0.9, 0.05, 0.07], [0.15, 1, 0.02, 0.11]], plain: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error) },
  // found it: closing in, then home
  lock: { sound: require('../assets/sfx/lock.wav'), touch: [[0, 0.35, 0.5, 0], [0.07, 0.5, 0.6, 0], [0.14, 0.7, 0.75, 0], [0.24, 1, 0.55, 0], [0.255, 0.5, 0.15, 0.09]], plain: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success) },
  shot: { sound: require('../assets/sfx/shot.wav'), touch: [[0, 0.8, 0.9, 0], [0.064, 0.45, 0.8, 0]], plain: medium },
  rec: { sound: require('../assets/sfx/rec.wav'), touch: [[0, 0.7, 0.6, 0]], plain: medium },
} satisfies Record<string, Shape>;

export type FeelName = keyof typeof SHAPES;

let quiet = false;
/** No taps and no sounds: while a recording or a zeroing runs they would be recorded too. */
export const hush = (on: boolean) => {
  quiet = on;
};

let asked = false;
/** Loads the sounds and wakes the haptic engine. */
export async function prepareFeel() {
  StereoDirection.feelReady(true);
  if (asked) return;
  asked = true;
  await Promise.all(
    Object.entries(SHAPES).map(async ([name, s]) => {
      try {
        const a = await Asset.fromModule(s.sound).downloadAsync();
        if (a.localUri) StereoDirection.feelSound(name, a.localUri);
      } catch {
        // stays silent, the touch still works
      }
    }),
  );
}

/** Until when a sound of ours is in the air, ms: what the microphones hear before that is not the room. */
let loudUntil = 0;
export const hearsUs = () => Date.now() < loudUntil;

export function feel(name: FeelName, evenIfQuiet = false) {
  if (quiet && !evenIfQuiet) return;
  loudUntil = Date.now() + 1100;
  const s: Shape = SHAPES[name];
  if (!StereoDirection.feel(name, s.touch.flat())) s.plain?.();
}

/** Only the touch: where a sound of ours would end up in what is being measured. */
export function touch(name: FeelName) {
  if (quiet) return;
  const s: Shape = SHAPES[name];
  if (!StereoDirection.feel('', s.touch.flat())) s.plain?.();
}

/** Plays one shape and says in plain words what it should have been like, and what is in the way. */
export async function tryFeel(): Promise<string> {
  const t = await StereoDirection.feelTest('good', SHAPES.good.touch.flat() as number[]);
  const felt = !t.able
    ? 'Δόνηση: αυτό το κινητό δεν έχει μηχανισμό δόνησης.'
    : t.running && t.allowed
      ? 'Δόνηση: έπρεπε να νιώσεις τρεις χτύπους στη σειρά.'
      : 'Δόνηση: το iPhone δεν την αφήνει όσο ακούνε τα μικρόφωνα.';
  const heard = !t.sounds
    ? 'Ήχος: δεν φορτώθηκαν τα αρχεία των ήχων.'
    : t.lasted >= 0 && t.lasted < 0.3
      ? 'Ήχος: το κινητό είναι στο αθόρυβο, γι\' αυτό δεν ακούς τίποτα. Βγάλ\' το και δοκίμασε ξανά.'
      : 'Ήχος: έπρεπε να ακούσεις τρεις νότες. Αν όχι, ανέβασε την ένταση κουδουνίσματος στις Ρυθμίσεις → Ήχοι.';
  const code = [t.able, t.running, t.allowed].map((b) => (b ? 1 : 0)).join('') + ` · ${t.sounds} · ${t.lasted.toFixed(2)} · ${t.category.replace('AVAudioSessionCategory', '')} · ${t.output} · ${t.volume.toFixed(2)}`;
  return `${felt}\n\n${heard}\n\n${code}`;
}
