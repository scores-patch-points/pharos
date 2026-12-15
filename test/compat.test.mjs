import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as P from '../lib/pharos.mjs';

const fresh = () => {
  const h = P.open('t', { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'compat-')), writer: 'w' });
  assert.equal(P.hasKind(h, 'note'), false);
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'EVA·Figure' } });
  return h;
};
const note = (addr, n) => ({ cell: 'EVA·Figure', kind: 'note', addr, body: { n } });

test('hasKind, missingKinds and schema see a declaration', () => {
  const h = fresh();
  assert.equal(P.hasKind(h, 'note'), true);
  assert.deepEqual(P.missingKinds(h, ['note', 'other']), ['other']);
  assert.equal(P.schema(h).kinds.get('note').cell, 'EVA·Figure');
});

test('weaveMany writes the batch and weaveUnchained returns its entry', () => {
  const h = fresh();
  assert.equal(P.weaveMany(h, [note('a', 1), note('b', 2)]), 2);
  const e = P.weaveUnchained(h, note('c', 3));
  assert.deepEqual(e.seen, []);
  assert.equal(P.fold(h, { kind: 'note' }).entries.length, 3);
});

test('recent is newest first and skips what was retracted; current is one per address', async () => {
  const h = fresh();
  const first = P.weave(h, note('a', 1));
  await new Promise((r) => setTimeout(r, 5));
  P.weave(h, note('a', 2));
  await new Promise((r) => setTimeout(r, 5));
  const b = P.weave(h, note('b', 3));
  assert.deepEqual(P.recent(h, { kinds: ['note'] }).map((e) => e.body.n), [3, 2, 1]);
  assert.deepEqual(P.current(h, { kind: 'note' }).map((e) => e.body.n), [3, 2]);
  assert.equal(P.current(h, { kind: 'note', addr: 'a' })[0].body.n, 2);
  P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'b', body: null, of: [b.id] });
  assert.deepEqual(P.recent(h, { kinds: 'note', limit: 2 }).map((e) => e.body.n), [2, first.body.n]);
});

test('blobs come back byte for byte, and a damaged one does not', () => {
  const h = fresh();
  const hash = P.putBlob(h, Buffer.from('some bytes'));
  assert.equal(P.getBlob(h, hash).toString(), 'some bytes');
  assert.equal(P.getBlob(h, '0'.repeat(64)), null);
  fs.writeFileSync(path.join(h.dir, 'blobs', hash), 'other bytes');
  assert.equal(P.getBlob(h, hash), null);
});

test('latestOf follows the rule the kind declares, and names the gap when there is none', async () => {
  const h = fresh();
  assert.equal(P.latestOf(h, { kind: 'note', addr: 'a' }).gap, 'no_latest_rule');
  for (const [name, latest] of [['d', 'descent'], ['t', 'at'], ['l', 'all']])
    P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell: 'EVA·Figure', schema: { latest } } });
  for (const kind of ['d', 't', 'l']) for (const n of [1, 2]) {
    P.weave(h, { cell: 'EVA·Figure', kind, addr: `${kind}-x`, body: { n } });
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.deepEqual(P.latestOf(h, { kind: 'd', addr: 'd-x' }).entries.map((e) => e.body.n), [2]);
  assert.deepEqual(P.latestOf(h, { kind: 't', addr: 't-x' }).entries.map((e) => e.body.n), [2]);
  assert.deepEqual(P.latestOf(h, { kind: 'l', addr: 'l-x' }).entries.map((e) => e.body.n), [2, 1]);
  assert.equal(P.latestOf(h, { kind: 'never', addr: 'a' }).gap, 'kind_undeclared');
});

test('a string that starts with U+FEFF comes back as written', () => {
  const h = fresh();
  P.weave(h, { cell: 'EVA·Figure', kind: 'note', addr: 'bom', body: { n: '﻿', s: '﻿word' } });
  const again = P.open('t', { dir: h.dir, writer: 'other', frame: false });
  assert.equal(P.fold(again).corrupt.length, 0);
  assert.deepEqual(P.fold(again, { addr: 'bom' }).entries.map((e) => e.body), [{ n: '﻿', s: '﻿word' }]);
});
