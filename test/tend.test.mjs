// tend: stages are taken up from what stands on the log, a later saying waits for the earlier, and a refusal is left as a mark that blocks only what needs it. Toy parts; no one's code.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as P from '../lib/pharos.mjs'; import { tend, reading, declareMarks } from '../lib/tend.mjs';

test('two parts carry each saying to its end with nobody telling them when, and a refusal blocks only what needs it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tend-')), h = P.open('khora', { dir, writer: 'door', members: false });
  declareMarks(P, h); P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:instance.saying', body: { name: 'instance.saying', cell: 'INS·Figure' } });
  const say = (n, more = {}) => P.weave(h, { cell: 'INS·Figure', kind: 'instance.saying', addr: `saying:${n}`, body: { by_log: true, n, ...more } });
  const sayings = [say(0), say(1, { bad: true })], ran = [];
  const part = (name, stages) => tend({ P, dir, part: name, stages, fold: async ({ stage, saying }) => { const n = sayings.findIndex((s) => s.id === saying); if (name === 'b' && stage === 'last' && n === 1) throw new Error('no'); ran.push(`${n}.${name}.${stage}`); }, stop: () => over });
  let over = false;
  const both = [part('b', [{ stage: 'last', needs: ['a.first'] }, { stage: 'side', needs: ['b.last'] }, { stage: 'maybe', needs: [], only: { flag: 'bad' } }]), part('a', [{ stage: 'first', needs: [] }])];
  const R = reading(P, dir);
  for (const t0 = Date.now(); Date.now() - t0 < 20000; ) { R.refresh(); if (R.decls.size === 2 && sayings.every((s) => R.settled(s))) break; await new Promise((r) => setTimeout(r, 10)); }
  over = true; await Promise.all(both); fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(ran.slice(0, 3), ['0.a.first', '0.b.last', '0.b.side']); // the earlier saying first, each stage after what it needs
  assert.deepEqual(ran.slice(3).sort(), ['1.a.first', '1.b.maybe']); // two that need nothing of each other: either may be first
  assert.deepEqual([...R.refused.keys()], [`${sayings[1].id}|b.last`]);
});
