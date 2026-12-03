import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as base from '../lib/pharos.mjs';

const scoped = await import('../lib/scoped.mjs').catch(() => null); // node:sqlite is not in every Node
const skip = !scoped && 'this Node has no node:sqlite';

function world(format) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-scoped-')), h = base.open('t', { dir, writer: 'w', format });
  for (const [kind, cell] of [['observation', 'INS·Figure'], ['clause', 'SEG·Figure'], ['note', 'SEG·Figure']]) base.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } });
  const say = (doc, key) => { const o = base.weave(h, { cell: 'INS·Figure', kind: 'observation', addr: `sha256:${doc}`, body: { doc } }); return base.weave(h, { cell: 'SEG·Figure', kind: 'clause', addr: `clause:${o.id}:0`, of: [o.id], body: { observation: o.id, key } }); };
  return { dir, h, mine: say('aa', 'rain'), shared: say('bb', 'rain'), other: say('cc', 'snow') };
}

for (const format of ['jsonl', 'phb']) {
test(`${format}: a document sees its own entries and the claims it shares, and no others`, { skip }, () => {
  const w = world(format); process.env.PHAROS_SCOPE = 'aa';
  const ids = new Set(scoped.entries(w.h).map((e) => e.id));
  assert.ok(ids.has(w.mine.id) && ids.has(w.shared.id));
  assert.ok(!ids.has(w.other.id));
});

test(`${format}: what is woven through the index descends from the whole log, and the whole log reads it`, { skip }, () => {
  const w = world(format); process.env.PHAROS_SCOPE = 'aa';
  const before = base.fold(w.h).frontier;
  const e = scoped.weave(w.h, { cell: 'SEG·Figure', kind: 'note', addr: 'n:1', of: [w.mine.id], body: { doc: 'aa' } });
  assert.deepEqual(e.seen, before);
  assert.equal(base.entries(w.h).at(-1).id, e.id);
  assert.deepEqual(base.fold(w.h).frontier, [e.id]);
  assert.equal(base.fold(w.h).corrupt.length, 0);
  assert.equal(scoped.weave(w.h, { cell: 'SEG·Figure', kind: 'note', addr: 'n:1', of: [w.mine.id], body: { doc: 'aa' } }).id, e.id);
});

test(`${format}: what was appended elsewhere is picked up, and an unknown of is refused`, { skip }, () => {
  const w = world(format); process.env.PHAROS_SCOPE = 'aa'; scoped.entries(w.h);
  const late = base.weave(w.h, { cell: 'SEG·Figure', kind: 'note', addr: 'n:2', of: [w.mine.id], body: { doc: 'aa' } });
  assert.ok(scoped.entries(w.h).some((e) => e.id === late.id));
  assert.throws(() => scoped.weave(w.h, { cell: 'SEG·Figure', kind: 'note', addr: 'n:3', of: ['0'.repeat(64)], body: {} }), /unknown entry/);
});

test(`${format}: a claim key is read back through the index, and one written through it is read by the whole log`, { skip }, () => {
  const w = world(format); process.env.PHAROS_SCOPE = 'aa';
  const long = JSON.stringify(['Past', 'rain "heavily"', w.mine.id]);
  const a = scoped.weave(w.h, { cell: 'SEG·Figure', kind: 'note', addr: `claim:${long}`, of: [w.mine.id], body: { doc: 'aa', key: long } });
  scoped.refresh(w.dir);
  const b = scoped.weave(w.h, { cell: 'SEG·Figure', kind: 'note', addr: `claim:${long}`, of: [a.id], body: { doc: 'aa', key: long, again: { key: long } } });
  assert.deepEqual(scoped.entries(w.h).filter((e) => e.kind === 'note').map((e) => base.canonical(e)), [a, b].map((e) => base.canonical(e)));
  assert.deepEqual(base.entries(w.h).filter((e) => e.kind === 'note').map((e) => base.canonical(e)), [a, b].map((e) => base.canonical(e)));
  assert.equal(base.fold(w.h).corrupt.length, 0);
  if (format === 'phb') assert.equal(base.phbRecords(fs.readFileSync(w.h.file)).records.filter((r) => r.kind === 3).length, 3, 'rain, snow and the long key: each once');
});

test(`${format}: a torn end does not shut the index, and what is written after it is read`, { skip }, () => {
  const w = world(format); process.env.PHAROS_SCOPE = 'aa'; scoped.entries(w.h);
  fs.appendFileSync(w.h.file, format === 'phb' ? Buffer.from([1, 99, 3]) : '{"half');
  assert.ok(scoped.entries(w.h).some((e) => e.id === w.mine.id));
  const e = scoped.weave(w.h, { cell: 'SEG·Figure', kind: 'note', addr: 'n:4', of: [w.mine.id], body: { doc: 'aa', key: 'rain' } });
  assert.ok(scoped.entries(w.h).some((x) => x.id === e.id));
  assert.ok(base.entries(w.h).some((x) => x.id === e.id));
});
}
