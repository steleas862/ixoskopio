import { LeakMap, Trend, heatOf, tickEvery } from '../lib/leak.ts';
import { Coverage, type Vec } from '../lib/spatial.ts';

let ok = true;
const check = (name: string, pass: boolean, extra: object = {}) => {
  if (!pass) ok = false;
  console.log(pass ? 'PASS' : 'FAIL', name, Object.keys(extra).length ? JSON.stringify(extra) : '');
};

// sweep along a pipe with a leak at x = 0.7: the hottest dot must be there
{
  const m = new LeakMap();
  for (let i = 0; i <= 200; i++) {
    const x = i / 100;
    m.add([x, 1, 0], 30 - 20 * Math.log10(Math.hypot(x - 0.7, 0.1) / 0.1) + Math.sin(i * 1.7) * 0.8);
  }
  check('διαρροή: η πιο ζεστή κουκίδα πάνω στη διαρροή', Math.abs(m.best!.p[0] - 0.7) < 0.05, { x: m.best!.p[0] });
  check('διαρροή: κουκίδες ανά 6 cm', m.size >= 30 && m.size <= 36, { n: m.size });
  const red = m.top(60).filter((d) => heatOf(d.over, m.best!.over) === 2);
  check('διαρροή: κόκκινες μόνο γύρω της', red.length > 0 && red.every((d) => Math.abs(d.p[0] - 0.7) < 0.15), { n: red.length });
  m.add([NaN, 0, 0], 99);
  m.add([0, 0, 0], NaN);
  check('διαρροή: άκυρες τιμές αγνοούνται', m.best!.over < 40);
  for (let i = 0; i < 2000; i++) m.add([i, 5, 5], i / 1000);
  check('διαρροή: η μνήμη δεν φουσκώνει και κρατά την καλύτερη', m.size <= 600 && Math.abs(m.best!.p[0] - 0.7) < 0.05 && m.top(1)[0] === m.best);
  m.clear();
  check('διαρροή: καθάρισμα', m.size === 0 && m.best === null);
}
{
  const t = new Trend();
  let up = 0, flat = 0, down = 0;
  for (let i = 0; i < 30; i++) up = t.add(i * 80, i * 0.4);
  for (let i = 30; i < 60; i++) flat = t.add(i * 80, 12);
  for (let i = 60; i < 90; i++) down = t.add(i * 80, 12 - (i - 60) * 0.4);
  check('τάση: δυναμώνει, σταθερό, αδυνατίζει', up === 1 && flat === 0 && down === -1, { up, flat, down });
  check('δόνηση: καμία κάτω από το όριο, πιο γρήγορη όσο δυναμώνει', tickEvery(2, 3) === null && tickEvery(4, 3)! > tickEvery(15, 3)! && tickEvery(60, 3)! >= 300);
}
// learning: it asks for the side with the most missing directions
{
  const c = new Coverage();
  for (const p of c.points) if (p[2] < 0.3) c.add(p as Vec);
  check('εκμάθηση: ζητάει την πλευρά που λείπει (οθόνη)', c.next() === 'back', { next: c.next() });
  for (const p of c.points) c.add(p as Vec);
  check('εκμάθηση: τίποτα όταν γέμισαν όλες', c.next() === null && c.share === 1);
}
process.exit(ok ? 0 : 1);
