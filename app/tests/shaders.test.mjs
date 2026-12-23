// Every shader must compile, and every uniform it wants must be one the component sends.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const bin = require.resolve('canvaskit-wasm/bin/full/canvaskit.js').replace('canvaskit.js', '');
const CK = await require('canvaskit-wasm/bin/full/canvaskit.js')({ locateFile: (f) => bin + f });
const { INSTRUMENT, LENS, GLASS } = await import('../instruments/shader.ts');
const { KEY, LAMP, DIAL, TARGET } = await import('../instruments/surfaces.ts');
const { ORB: orb } = await import('../instruments/orb.ts');
const ORB = orb(GLASS);
const senders = { INSTRUMENT: 'Instrument.tsx', LENS: 'Leak.tsx', KEY: 'Key.tsx', LAMP: 'Lamp.tsx', DIAL: 'Dial.tsx', TARGET: 'TouchSpot.tsx', ORB: 'Orb.tsx' };
for (const [name, code] of Object.entries({ INSTRUMENT, LENS, KEY, LAMP, DIAL, TARGET, ORB })) {
  let why = '';
  const e = CK.RuntimeEffect.Make(code, (m) => (why = m));
  assert.ok(e, `${name}: ${why}`);
  const sent = readFileSync(new URL(`../instruments/${senders[name]}`, import.meta.url), 'utf8');
  for (let i = 0; i < e.getUniformCount(); i++) assert.ok(sent.includes(`${e.getUniformName(i)}:`), `${name}: ${e.getUniformName(i)} is never sent`);
}
console.log('shaders: ok');
