/** Leak mode: how little counts as something. The meter says how much its reading wanders in this room with no leak. */
export type Sense = 0 | 1 | 2;

const LEVELS = [
  { name: 'κανονική', times: 3.5, quick: 0.8, slow: 0.6 },
  { name: 'υψηλή', times: 2.2, quick: 0.5, slow: 0.42 },
  { name: 'μέγιστη', times: 1.6, quick: 0.35, slow: 0.25 },
] as const;

export const senseName = (s: Sense): string => LEVELS[s].name;
export const nextSense = (s: Sense): Sense => ((s + 1) % 3) as Sense;
export const readSense = (v: string | null): Sense => (v === '0' ? 0 : v === '2' ? 2 : 1);

/** wander, calmWander: 90 % of the readings without a leak stay below these (dB), quick and slow. */
export function limits(s: Sense, wander: number, calmWander: number): { least: number; calmLeast: number } {
  const l = LEVELS[s];
  return {
    least: Math.min(8, Math.max(l.quick, l.times * wander)),
    calmLeast: Math.min(6, Math.max(l.slow, l.times * calmWander)),
  };
}
