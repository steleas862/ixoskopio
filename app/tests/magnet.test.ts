import assert from 'node:assert/strict';
import { Judge, levelOf, type Reading } from '../lib/magnet.ts';

const base: Reading = { ac: 0.5, dc: 1, limitAc: 1.5, limitDc: 35, state: 0, switches: 0, last: 0, click: -1, flow: 999, since: 0, zeroing: 0 };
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
v = go('relay', [{ dc: 120, state: 3, switches: 1, last: 1, click: 22 }])[0];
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

// 23/12/2026, a real valve: "click! 136 dB" out of digital silence. Now the meter says "not heard" and so does the screen.
r = go('valve', [on, { ...on, click: -2, flow: 998 }]);
assert.deepEqual([r[1].phase, r[1].title, r[1].move, r[1].flow, r[1].warn, r[1].clickDb, r[1].flowDb], ['deaf', 'Δεν άκουσα, ξανά', false, false, false, null, null]);
assert.deepEqual(r[1].lamps, { field: 1, click: 0, flow: 0 });
assert.equal(go('relay', [on, { ...on, click: -2 }])[1].phase, 'deaf');
// click missed but the flow changed; click heard but not the flow; no click and no flow heard: no blame on the valve
assert.equal(go('valve', [on, { ...on, click: -2, flow: 6 }])[1].phase, 'flowonly');
r = go('valve', [on, { ...on, click: 25, flow: 998 }]);
assert.deepEqual([r[1].phase, r[1].move, r[1].flow], ['half', true, false]);
assert.equal(go('valve', [on, { ...on, click: 2, flow: 998 }])[1].phase, 'deaf');
r = go('valve', [on, { switches: 2, last: -1, click: -2, flow: 998, since: 1 }]);
assert.match(r[1].text, /ξανά/);

// steady field of 34-51 µT, limit 35: sheet metal or a compressor. Nothing on the screen may look like a success.
for (const tool of ['valve', 'relay'] as const)
  for (const dc of [36, 42, 51, 120]) {
    v = go(tool, [{}, { dc, state: 2 }])[1];
    assert.deepEqual([v.phase, v.live, v.word, v.move, v.flow, v.lamps.field], ['iron', false, 'κανένα', false, false, 0], `${tool} ${dc}`);
    assert.ok(v.level <= 0.1);
    assert.match(v.small, /όχι από ρεύμα/);
  }

// the word: 5 µT, as on the real valve, is weak and not called the coil's field
v = go('valve', [{}, { ac: 5, state: 1 }])[1];
assert.deepEqual([v.phase, v.word, v.small, v.lamps.field], ['weak', 'αδύναμο', '5,0 μT', 2]);
v = go('valve', [{}, { ac: 62, state: 1 }])[1];
assert.deepEqual([v.phase, v.word, v.small, v.lamps.field], ['field', 'δυνατό', '62 μT', 1]);
v = go('valve', [{}])[0];
assert.equal(v.word, 'κανένα');
// weak field, switch seen, no click: too far away to call it stuck
v = go('valve', [{ ...on, ac: 5, click: 2, flow: 0 }])[0];
assert.deepEqual([v.phase, v.warn], ['far', false]);

// the ring grows with the field and never leaves 0…1
let prev = -1;
for (let x = 0; x < 3000; x = x * 1.3 + 0.2) {
  const l = levelOf(x, 3);
  assert.ok(l >= prev && l <= 1, `${x} ${l}`);
  prev = l;
}
assert.equal(levelOf(0, 0), 0);
console.log('magnet: ok');
