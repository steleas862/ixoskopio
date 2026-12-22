import assert from 'node:assert/strict';
import { Judge, levelOf, type Reading } from '../lib/magnet.ts';

const base: Reading = { ac: 0.5, dc: 1, limitAc: 3, limitDc: 35, state: 0, switches: 0, last: 0, click: -1, flow: 999, since: 0, zeroing: 0 };
const on = { ac: 60, state: 1 as const, switches: 1, last: 1 as const };
const go = (tool: 'valve' | 'relay', steps: Partial<Reading>[]) => {
  const j = new Judge(tool);
  return steps.map((s) => j.add({ ...base, ...s }));
};

// zeroing and nothing around
assert.equal(go('valve', [{ zeroing: -1 }])[0].phase, 'lost');
assert.equal(go('valve', [{ zeroing: 2 }])[0].phase, 'zero');
let v = go('valve', [{}])[0];
assert.deepEqual([v.phase, v.live, v.move, v.flow, v.warn], ['none', false, false, false, false]);
assert.ok(v.level < 0.1);

// brought to a live coil: the coil glows, the plunger does not pretend to move
v = go('valve', [{}, { ac: 60, state: 1 }])[1];
assert.deepEqual([v.phase, v.live, v.move, v.lamps.field, v.lamps.click], ['field', true, false, 1, 0]);

// switched on: click then flow
let r = go('valve', [{}, on, { ...on, click: 27, since: 0.4 }, { ...on, click: 27, flow: 6, since: 3 }]);
assert.deepEqual(r.map((x) => x.phase), ['none', 'wait', 'moved', 'works']);
assert.deepEqual(r.map((x) => x.move), [false, false, true, true]);
assert.deepEqual(r.map((x) => x.flow), [false, false, false, true]);
assert.deepEqual(r[1].lamps, { field: 1, click: 2, flow: 2 });
assert.deepEqual(r[3].lamps, { field: 1, click: 1, flow: 1 });

// the same with the flow going down (a valve that closes when energised)
assert.equal(go('valve', [on, { ...on, click: 27, flow: -5 }])[1].phase, 'works');
// click only, flow only, neither
assert.equal(go('valve', [on, { ...on, click: 27, flow: 0.4 }])[1].phase, 'same');
assert.equal(go('valve', [on, { ...on, click: 3, flow: 6 }])[1].phase, 'flowonly');
r = go('valve', [on, { ...on, click: 2 }, { ...on, click: 2, flow: 0.1 }]);
assert.deepEqual(r.map((x) => x.phase), ['wait', 'wait', 'stuck']);
assert.ok(r[2].warn && !r[2].move && r[2].lamps.click === 3 && r[2].lamps.flow === 3);

// contactor: the click decides, flow is not looked at
r = go('relay', [on, { ...on, click: 25 }]);
assert.deepEqual([r[1].phase, r[1].move, r[1].flow, r[1].lamps.flow], ['works', true, false, 0]);
assert.equal(go('relay', [on, { ...on, click: 1 }])[1].phase, 'stuck');
// DC coil
v = go('relay', [{ dc: 120, state: 2, switches: 1, last: 1, click: 22 }])[0];
assert.ok(v.steady && v.field === 120 && v.phase === 'works');

// switched off, then forgotten; the finding stays as a note
r = go('valve', [
  on, { ...on, click: 27, flow: 6 },
  { switches: 2, last: -1, click: -1, since: 0.2 }, { switches: 2, last: -1, click: 20, since: 0.5 }, { switches: 2, last: -1, click: 20, flow: -6, since: 9 },
]);
assert.deepEqual(r.map((x) => x.phase), ['wait', 'works', 'off', 'off', 'none']);
assert.match(r[3].text, /Κλικ και/);
assert.equal(r[4].memo, 'Μάλλον δουλεύει');
assert.equal(r[4].move, false);
// phone taken away while live, then brought back: not a new switch, so no old verdict on the picture
r = go('valve', [on, { ...on, click: 27, flow: 6 }, { ...on, ac: 0.5, state: 0, click: 27, flow: 6 }, { ...on, click: 27, flow: 6 }]);
assert.deepEqual(r.map((x) => x.phase), ['wait', 'works', 'none', 'field']);
assert.equal(r[2].memo, 'Μάλλον δουλεύει');
// a new zero starts over
r = go('valve', [on, { ...on, click: 2, flow: 0 }, { zeroing: 3 }, {}]);
assert.deepEqual([r[3].phase, r[3].memo], ['none', null]);

// the ring grows with the field and never leaves 0…1
let prev = -1;
for (let x = 0; x < 3000; x = x * 1.3 + 0.2) {
  const l = levelOf(x, 3);
  assert.ok(l >= prev && l <= 1, `${x} ${l}`);
  prev = l;
}
assert.equal(levelOf(0, 0), 0);
console.log('magnet: ok');
