import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as P from '../lib/pharos.mjs';

// one kind at each grain: what is normal, one case, what holds across cases
const log = () => {
  const h = P.open('t', { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'grain-')), writer: 'w' });
  for (const [name, cell] of [['usual', 'EVA·Ground'], ['case', 'EVA·Figure'], ['rule', 'EVA·Pattern']]) {
    P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell } });
    P.weave(h, { cell, kind: name, addr: `${name}-1`, body: { name } });
  }
  return h;
};

test('a fold can ask for one grain, and only that grain answers', () => {
  const h = log();
  const at = (grain) => P.fold(h, { grain }).entries.filter((e) => ['usual', 'case', 'rule'].includes(e.kind)).map((e) => e.kind);
  assert.deepEqual(at('Ground'), ['usual']);
  assert.deepEqual(at('Figure'), ['case']);
  assert.deepEqual(at('Pattern'), ['rule']);
  assert.equal(P.grainOf('EVA·Pattern'), 'Pattern');
});

test('a grain that does not exist is refused, not answered with nothing', () => {
  assert.throws(() => P.fold(log(), { grain: 'Patern' }), /unknown grain/);
});

test('recent and current take a grain, with or without a kind', () => {
  const h = log();
  assert.deepEqual(P.recent(h, { grain: 'Pattern' }).map((e) => e.kind), ['rule']);
  assert.deepEqual(P.current(h, { grain: 'Pattern' }).map((e) => e.addr), ['rule-1']);
  assert.equal(P.recent(h, { kinds: 'case', grain: 'Ground' }).length, 0);
});

test('watch can wait on one grain', () => {
  const h = log(), seen = [];
  const w = P.watch(h, { grain: 'Pattern' }, (e) => seen.push(e.addr));
  P.weave(h, { cell: 'EVA·Figure', kind: 'case', addr: 'case-2', body: {} });
  P.weave(h, { cell: 'EVA·Pattern', kind: 'rule', addr: 'rule-2', body: {} });
  w.poll(); w.stop();
  assert.deepEqual(seen, ['rule-2']);
});
