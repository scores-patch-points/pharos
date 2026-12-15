// Reading as of a cursor: the past is the log as it stood then. Nothing woven later may change it.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';

const open = (writer, store = P.memoryStore()) => P.open('t', { store, writer });
const declare = (h) => P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
const note = (h, addr, body) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body });
const take = (h, addr, id) => P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr, body: {}, of: [id] });
const view = (f) => ({ entries: f.entries.map((e) => e.id), frontier: f.frontier, retractions: f.retractions.map((r) => r.id), conflicts: f.conflicts });
const stand = (g) => ({ frame: g.frame, kinds: g.kinds, holons: g.holons, frontier: g.frontier });
const has = (f, e) => f.entries.some((x) => x.id === e.id);

test('as of any entry, fold and ground are exactly what the live log showed when it was woven', () => {
  const h = open('w');
  const seen = [];
  const keep = (e) => { seen.push({ e, fold: view(P.fold(h)), ground: stand(P.ground(h)) }); return e; };
  keep(declare(h));
  const a = keep(note(h, 'hello', { n: 1 }));
  keep(note(h, 'world', { n: 2 }));
  const later = keep(P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:later', body: { name: 'later', cell: 'INS·Figure' } }));
  const r1 = keep(take(h, 'r:1', a.id)); // a is taken back
  keep(note(h, 'hello', { n: 10 }));
  keep(take(h, 'r:2', r1.id)); // and comes back
  keep(take(h, 'r:3', later.id)); // a kind declaration is taken back
  for (const { e, fold, ground } of seen) {
    assert.deepEqual(view(P.fold(h, { asof: e.id })), fold, `fold as of ${e.kind} ${e.addr}`);
    assert.deepEqual(stand(P.ground(h, { asof: e.id })), ground, `ground as of ${e.kind} ${e.addr}`);
    assert.equal(P.fold(h, { asof: e.id }).asof, e.id);
  }
});

test('filters apply inside the past, and the live fold is unchanged in shape', () => {
  const h = open('w');
  declare(h);
  const a = note(h, 'hello', { n: 1 });
  const b = note(h, 'world', { n: 2 });
  take(h, 'r:1', a.id);
  assert.deepEqual(P.fold(h, { asof: b.id, addr: 'hello' }).entries.map((e) => e.id), [a.id]);
  assert.deepEqual(P.fold(h, { addr: 'hello' }).entries, []);
  assert.ok(!('asof' in P.fold(h)) && !('asof' in P.ground(h)));
  assert.ok(P.toJSONL(h, { asof: b.id }).includes(a.id), 'the JSONL view reads the past too');
});

test('the past is causal: concurrent work is not in it, and a disagreement shows only once both sides are seen', () => {
  const ha = open('a');
  declare(ha);
  const hb = open('b');
  P.merge(hb, ha);
  const x = note(ha, 'x', { who: 'a' });
  const y = note(hb, 'x', { who: 'b' });
  P.merge(ha, hb);
  const fromA = P.fold(ha, { asof: x.id });
  assert.ok(has(fromA, x) && !has(fromA, y));
  assert.deepEqual(fromA.conflicts, []);
  const both = note(ha, 'after', { n: 1 });
  assert.equal(P.fold(ha, { asof: both.id }).conflicts.length, 1);
  take(ha, 'r:1', y.id);
  assert.equal(P.fold(ha).conflicts.length, 0, 'settled now');
  assert.equal(P.fold(ha, { asof: both.id }).conflicts.length, 1, 'still open as of then');
});

test('a cursor is one entry: a unique prefix works, anything else is refused by name', () => {
  const h = open('w');
  declare(h);
  const ids = Array.from({ length: 20 }, (_, i) => note(h, `n${i}`, { i }).id);
  assert.equal(P.fold(h, { asof: ids[3].slice(0, 16) }).asof, ids[3]);
  const shared = ids.map((i) => i[0]).find((c, i, all) => all.indexOf(c) !== i);
  assert.throws(() => P.fold(h, { asof: shared }), { code: 'UNKNOWN_CURSOR' });
  assert.throws(() => P.fold(h, { asof: 'nope' }), { code: 'UNKNOWN_CURSOR' });
  assert.throws(() => P.fold(h, { asof: '' }), { code: 'BAD_CURSOR' });
  assert.throws(() => P.ground(h, { asof: 'nope' }), { code: 'UNKNOWN_CURSOR' });
});

test('a past with entries this copy does not hold names them; a whole past names none', () => {
  const ha = open('a');
  declare(ha);
  const hb = open('b');
  P.merge(hb, ha);
  const theirs = note(hb, 'plan', { n: 1 });
  P.merge(ha, hb);
  const mine = note(ha, 'report', { n: 2 });
  assert.deepEqual(P.fold(ha, { asof: mine.id }).missing, []);
  const copy = P.open('t', { store: P.memoryStore(), writer: 'c', frame: false }); // b's file never reached this one
  P.appendTo(copy, 'a.phr', P.entries(ha).filter((e) => e.by === 'a'));
  const f = P.fold(copy, { asof: mine.id });
  assert.ok(f.missing.includes(theirs.id));
  assert.deepEqual(P.ground(copy, { asof: mine.id }).missing, f.missing);
  assert.ok(!('missing' in P.fold(copy)) && !('missing' in P.ground(copy)), 'the live view is unchanged in shape');
});
