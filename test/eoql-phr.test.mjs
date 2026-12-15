// EOQL reads and writes pharos's binary core (<writer>.phr), not only legacy .jsonl.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as P from '../lib/pharos.mjs';
import * as E from '../eoql/src/index.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'eoql-phr-'));
const seed = (dir, writer = 'w1', n = 3) => {
  const h = P.open('t', { dir, writer });
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  const ids = [];
  for (let i = 0; i < n; i++) ids.push(P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: `n:${i}`, body: { i } }).id);
  return { h, ids };
};
const rows = (dir, q = 'SIG()', opts) => { const h = E.open('lib:' + dir, opts); try { return E.run(h, q); } finally { E.close(h); } };
const ids = (r) => r.rows.map((x) => x._id);

test('a lib: folder holding only .phr is read (it used to look empty)', () => {
  const dir = tmp(); const { ids: made } = seed(dir);
  assert.deepEqual(fs.readdirSync(dir), ['w1.phr']);
  const got = ids(rows(dir));
  for (const id of made) assert.ok(got.includes(id), 'entry visible to EOQL');
  assert.equal(rows(dir).rows.filter((x) => x._kind === 'note').length, 3);
});

test('EOQL sees exactly the entries pharos itself folds', () => {
  const dir = tmp(); seed(dir); seed(dir, 'w2', 2);
  const mine = new Set(P.entries(P.open('t', { dir, writer: 'reader', frame: false })).map((e) => e.id));
  assert.deepEqual(new Set(ids(rows(dir))), mine);
});

test('mixed .phr and legacy .jsonl: both read, duplicates counted once', () => {
  const dir = tmp(); const { h, ids: made } = seed(dir);
  const e = P.entries(h).find((x) => x.id === made[0]);
  fs.writeFileSync(path.join(dir, 'old.jsonl'), P.canonical(e) + '\n'); // same entry in a legacy file
  const extra = { ...e, addr: 'n:legacy', body: { legacy: true } }; extra.id = P.entryId(extra);
  fs.appendFileSync(path.join(dir, 'old.jsonl'), P.canonical(extra) + '\n');
  const got = ids(rows(dir));
  assert.equal(got.filter((i) => i === made[0]).length, 1);
  assert.ok(got.includes(extra.id));
});

test('a torn tail and a corrupt record are reported as health, with a byte offset, not hidden or fatal', () => {
  const dir = tmp(); const { ids: made } = seed(dir);
  const f = path.join(dir, 'w1.phr');
  fs.appendFileSync(f, Buffer.from('PHR1\x00\x00\x00\x40partial')); // a record header promising more bytes than exist
  const r = rows(dir);
  for (const id of made) assert.ok(ids(r).includes(id), 'complete records still read');
  assert.ok(JSON.stringify(r).includes('torn-line') && JSON.stringify(r).includes('@'), 'torn tail surfaces with an @offset');
  fs.writeFileSync(f, Buffer.concat([fs.readFileSync(f).subarray(0, 20), Buffer.from('garbage'), fs.readFileSync(f).subarray(20)]));
  assert.doesNotThrow(() => rows(dir));
});

test('the cache follows the file: an entry woven after a first read shows up on the next', () => {
  const dir = tmp(); const { h } = seed(dir);
  const src = E.open('lib:' + dir);
  const n1 = E.run(src, 'SIG()').rows.length;
  P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'n:late', body: { late: 1 } });
  const n2 = E.run(src, 'SIG()').rows.length; E.close(src);
  assert.equal(n2, n1 + 1);
});

test('WRITE through EOQL lands in <writer>.phr and pharos reads it back', () => {
  const dir = tmp(); seed(dir);
  const h = E.open('lib:' + dir, { mode: 'write', writer: 'eq' });
  E.run(h, 'WRITE INS("n:eoql"; kind: "note"; body: {"via": "eoql"})', { write: true }); E.close(h);
  assert.ok(fs.existsSync(path.join(dir, 'eq.phr')), 'a .phr lane');
  assert.ok(!fs.existsSync(path.join(dir, 'eq.jsonl')), 'no jsonl lane');
  const seen = P.entries(P.open('t', { dir, writer: 'chk', frame: false })).find((e) => e.addr === 'n:eoql');
  assert.deepEqual(seen.body, { via: 'eoql' }); assert.equal(seen.by, 'eq');
  assert.ok(ids(rows(dir)).includes(seen.id));
});

test('a writer name differing only in case from an existing .phr lane is refused', () => {
  const dir = tmp(); seed(dir, 'Alice');
  assert.throws(() => E.open('lib:' + dir, { mode: 'write', writer: 'alice' }), (e) => e.code === 'E_WRITER_NAME');
});

test('verbatim merge appends the entries unchanged as .phr, idempotently', () => {
  const src = tmp(), dst = tmp(); const { h } = seed(src);
  const ents = P.entries(h);
  const imp = () => { const x = E.open('lib:' + dst, { mode: 'write', writer: 'mg' }); try { return E.importFrom('lib:' + src, x, { acceptLoss: true }); } finally { E.close(x); } };
  const first = imp(), second = imp();
  const lanes = fs.readdirSync(dst); assert.ok(lanes.length > 0 && lanes.every((f) => f.endsWith('.phr')), 'merged into .phr lanes: ' + lanes);
    assert.deepEqual(new Set(P.entries(P.open('t', { dir: dst, writer: 'chk', frame: false })).map((e) => e.id)), new Set(ents.map((e) => e.id)));
  const total = () => fs.readdirSync(dst).reduce((n, f) => n + fs.statSync(path.join(dst, f)).size, 0); const size = total(); imp();
  assert.equal(total(), size, 'a repeat merge appends nothing');
  assert.notDeepEqual(first, second);
});
