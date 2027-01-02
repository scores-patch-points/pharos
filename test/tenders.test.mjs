// What a door was started with goes on to its parts, except a script of its own and how it keeps its room, which the instance says for every part.
import test from 'node:test'; import assert from 'node:assert/strict'; import { passedOn } from '../instance/tenders.mjs';
test('a door started with a memory setting of its own does not hand it to the parts', () => {
  for (const f of ['--optimize-for-size', '--optimize_for_size', '--max-semi-space-size=64', '--max-old-space-size=512', '--initial-heap-size=9', '--lite-mode']) assert.deepEqual(passedOn([f]), [], f);
});
test('its other flags go on, and a script of its own does not', () => {
  const kept = ['--import', './x.mjs', '--no-warnings', '--inspect=0', '--max-http-header-size=99999']; assert.deepEqual(passedOn([...kept.slice(0, 2), '--optimize-for-size', ...kept.slice(2)]), kept); assert.deepEqual(passedOn(['-e', 'run()', '--no-warnings', '--input-type=module']), ['--no-warnings']);
});
