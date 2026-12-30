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

test('a saying whose asker is gone is left; a stage named in `not` is not asked for; a refused optional stage takes its fellows with it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tend-')), h = P.open('khora', { dir, writer: 'door', members: false });
  declareMarks(P, h); P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:instance.saying', body: { name: 'instance.saying', cell: 'INS·Figure' } });
  const say = (n, more) => P.weave(h, { cell: 'INS·Figure', kind: 'instance.saying', addr: `saying:${n}`, body: { by_log: true, n, ...more } });
  const gone = say(0, { asker: 2 ** 22 + 1 }), here = say(1, { asker: process.pid, not: ['a.extra'] });
  const stages = [{ stage: 'first', needs: [] }, { stage: 'extra', needs: [] }, { stage: 'x', needs: ['a.first'], optional: 'x:' }, { stage: 'y', needs: ['a.x'], optional: 'x:' }];
  P.weave(h, { cell: 'SIG·Figure', kind: 'step.stages', addr: 'stages:a', body: { part: 'a', pid: 1, stages } });
  for (const [kind, stage, cell] of [['step.done', 'first', 'SIG·Figure'], ['step.refused', 'x', 'NUL·Figure']]) P.weave(h, { cell, kind, addr: `${kind}:${stage}`, body: { saying: here.id, part: 'a', stage } });
  const R = reading(P, dir); R.refresh();
  const of = (s) => Object.fromEntries(R.stages(s).map((x) => [x.stage, x.state]));
  assert.equal(of(gone).first, 'closed'); assert.ok(R.settled(gone));
  assert.deepEqual(of(here), { first: 'done', extra: 'skipped', x: 'refused', y: 'blocked' }); assert.ok(R.settled(here));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a need the other part does not have is not waited for, whichever of the two is the older; one that has not spoken, or is gone, still is', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tend-')), h = P.open('khora', { dir, writer: 'door', members: false });
  declareMarks(P, h); P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:instance.saying', body: { name: 'instance.saying', cell: 'INS·Figure' } });
  const s = P.weave(h, { cell: 'INS·Figure', kind: 'instance.saying', addr: 'saying:0', body: { by_log: true } }), R = reading(P, dir);
  const says = (part, pid, stages) => P.weave(h, { cell: 'SIG·Figure', kind: 'step.stages', addr: `stages:${part}:${pid}:${stages.length}`, body: { part, pid, stages } });
  const of = () => { R.refresh(); return Object.fromEntries(R.stages(s).filter((x) => x.part === 'new').map((x) => [x.stage, x.state])); };
  says('new', process.pid, [{ stage: 'extra', needs: ['old.lately'], optional: 'x:' }, { stage: 'after', needs: ['new.extra'] }, { stage: 'must', needs: ['old.lately'] }]);
  assert.deepEqual(of(), { extra: 'waiting', after: 'waiting', must: 'waiting' }); // it has said nothing yet
  says('old', 2 ** 22 + 1, []);
  assert.deepEqual(of(), { extra: 'waiting', after: 'waiting', must: 'waiting' }); // that process is gone; the next may have the stage
  says('old', process.pid, [{ stage: 'first', needs: [] }]);
  assert.deepEqual(of(), { extra: 'blocked', after: 'ready', must: 'ready' });
  says('old', process.pid, [{ stage: 'first', needs: [] }, { stage: 'lately', needs: [] }]);
  assert.deepEqual(of(), { extra: 'waiting', after: 'waiting', must: 'waiting' }); // it has it: waited for as ever
  fs.rmSync(dir, { recursive: true, force: true });
});

test('every run says which version of the part, and of the log library, did it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tend-')), h = P.open('khora', { dir, writer: 'door', members: false }), version = { commit: 'c'.repeat(40), changed: false };
  declareMarks(P, h); P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:instance.saying', body: { name: 'instance.saying', cell: 'INS·Figure' } });
  P.weave(h, { cell: 'INS·Figure', kind: 'instance.saying', addr: 'saying:0', body: { by_log: true } });
  let over = false; const going = tend({ P, dir, part: 'a', stages: [{ stage: 'first', needs: [] }], version, fold: async () => {}, stop: () => over }), R = reading(P, dir);
  for (const t0 = Date.now(); Date.now() - t0 < 20000 && !(R.refresh(), R.of('step.done').length); ) await new Promise((r) => setTimeout(r, 10));
  over = true; await going; const [d] = R.of('step.done'), b = R.of('step.stages').find((e) => e.id === d.body.by_stages); assert.equal(R.of('step.began').length, 0, 'that it began is told by its being done'); fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(b.body.version, version); assert.ok(b.body.log === null || /^[0-9a-f]{40}$/.test(b.body.log.commit));
});
