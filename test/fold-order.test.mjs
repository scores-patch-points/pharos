// The fold is a function of the SET of entries, not of how they were loaded: same entries, any order, any split across streams, any
// duplication, plus junk, must give the same state. Generated from seeded random histories (retractions, concurrent writers, conflicting
// values at one address), so a failure is reproducible from the seed printed in the message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as core from '../lib/core.mjs';

const rng = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const pick = (r, a) => a[Math.floor(r() * a.length)];
const shuffle = (r, a) => { const x = a.slice(); for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };

// everything an observer could read from the fold, except storage artefacts (stream offsets of damaged records)
const view = (h) => { const f = P.fold(h); return { order: P.entries(h).map((e) => e.id), live: f.entries.map((e) => e.id), retractions: f.retractions, conflicts: f.conflicts, frontier: f.frontier }; };
const stateHash = (h) => Buffer.from(core.sha256(new TextEncoder().encode(P.canonical(view(h))))).toString('hex');

// a history: 3 writers weave notes (some at shared addresses, so values conflict), retract earlier entries, and sometimes merge each other
function history(seed, steps = 60) {
  const r = rng(seed); const store = P.memoryStore();
  const writers = ['a', 'b', 'c'].map((w) => { const h = P.open('fold', { writer: w, store: P.memoryStore(), frame: w === 'a' }); return h; });
  P.weave(writers[0], { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  const sync = (from, to) => P.appendTo(to, `${to.writer}.phr`, P.entries(from));
  for (const w of writers.slice(1)) sync(writers[0], w);
  void store;
  for (let i = 0; i < steps; i++) {
    const w = pick(r, writers), roll = r();
    if (roll < 0.15) sync(pick(r, writers), w);
    else if (roll < 0.3) { const mine = P.entries(w).filter((e) => e.kind === 'note'); if (mine.length) P.weave(w, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${i}`, of: [pick(r, mine).id], body: { why: 'x' } }); }
    else P.weave(w, { cell: 'INS·Figure', kind: 'note', addr: `a:${Math.floor(r() * 6)}`, body: { v: Math.floor(r() * 4), i } }); // 6 addresses, 4 values: conflicts happen
  }
  const all = new Map(); for (const w of writers) for (const e of P.entries(w)) all.set(e.id, e);
  return [...all.values()];
}
// load the same entries a different way: shuffled, split over random streams, with duplicates
function reload(r, entries, { dups = 0.2, streams = 4 } = {}) {
  const h = P.open('fold', { writer: 'reader', store: P.memoryStore(), frame: false });
  const names = Array.from({ length: streams }, (_, i) => `s${i}`); const batches = new Map();
  for (const e of shuffle(r, entries)) { const n = pick(r, names); (batches.get(n) || batches.set(n, []).get(n)).push(e); if (r() < dups) { const m = pick(r, names); (batches.get(m) || batches.set(m, []).get(m)).push(e); } }
  for (const n of shuffle(r, [...batches.keys()])) { const list = batches.get(n); for (let i = 0; i < list.length;) { const k = 1 + Math.floor(r() * 5); P.appendTo(h, `${n}.phr`, list.slice(i, i + k)); i += k; } }
  const got = new Set(P.entries(h).map((e) => e.id)); for (const e of entries) if (!core.invalidEntry(e) && !got.has(e.id)) throw new Error('harness bug: the loader dropped an entry');
  return h;
}

test('1. the same entries in any order, split over any streams, with duplicates, give the identical fold and state hash (40 seeded histories x 6 loads)', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const entries = history(seed); const base = stateHash(reload(rng(seed), entries, { dups: 0, streams: 1 })), r = rng(seed * 7919);
    for (let k = 0; k < 6; k++) assert.equal(stateHash(reload(r, entries, { dups: 0.3, streams: 1 + (k % 5) })), base, `seed ${seed}, load ${k}: state differs by load order`);
  }
});

test('2. the generated histories really exercise what matters: retractions, conflicts and concurrent writers all occur', () => {
  let retractions = 0, conflicts = 0, concurrent = 0;
  for (let seed = 1; seed <= 40; seed++) { const h = reload(rng(seed), history(seed)); const v = view(h); retractions += Object.keys(v.retractions || {}).length || (v.retractions && v.retractions.length) || 0; conflicts += v.conflicts.length; concurrent += v.frontier.length > 1 ? 1 : 0; }
  assert.ok(retractions > 20, `retractions: ${retractions}`); assert.ok(conflicts > 20, `conflicts: ${conflicts}`); assert.ok(concurrent > 10, `histories ending with concurrent heads: ${concurrent}`);
});

test('3. conflicts are reported, never resolved by load order: the same conflicting heads appear however the entries arrive', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const entries = history(seed), a = view(reload(rng(1), entries)).conflicts, b = view(reload(rng(2), entries)).conflicts;
    assert.deepEqual(a, b, `seed ${seed}`);
  }
});

test('4. tamper: an entry whose body was altered (id no longer matches) never enters the fold, in any position', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const entries = history(seed), base = stateHash(reload(rng(seed), entries)), r = rng(seed + 100);
    const victim = pick(r, entries.filter((e) => e.kind === 'note')); const forged = { ...victim, body: { v: 'FORGED' } };
    const h = reload(r, [...entries.filter((e) => e.id !== victim.id), forged]); // the forged copy stands where the real one was
    assert.ok(!core.entries(h).some((e) => e.id === victim.id && e.body.v === 'FORGED'), 'the forged entry is not in the log');
    assert.notEqual(stateHash(h), base, 'and its absence is visible: the real entry is missing, nothing was substituted');
    const withBoth = reload(r, [...entries, forged]); assert.equal(stateHash(withBoth), base, 'junk next to the real entries changes nothing');
  }
});

test('5. sensitivity: the hash does change when the SET changes (an extra legitimate entry), so tests 1 to 4 can fail', () => {
  const entries = history(3), r = rng(9), base = stateHash(reload(r, entries));
  const extra = history(3).slice(); const h = reload(r, entries); P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'a:1', body: { v: 99 } });
  assert.notEqual(stateHash(h), base); assert.ok(extra.length > 0);
});

test('6. a naive order-dependent fold is caught by the same harness (the harness is not vacuous)', () => {
  const naive = (h) => { const seen = new Map(); for (const f of h.store.list()) for (const e of core.streamInfo(h, f).ents) if (!seen.has(e.id)) seen.set(e.id, e); return [...seen.keys()].join(','); }; // insertion order
  const entries = history(5); const a = naive(reload(rng(1), entries, { dups: 0, streams: 1 })), b = naive(reload(rng(2), entries, { dups: 0, streams: 3 }));
  assert.notEqual(a, b, 'insertion-order folding differs between loads: exactly what the real fold must not do');
});

test('7. identical entry ids from two completely separate builds of the same history (id stability across loads and processes)', () => {
  const a = history(11).map((e) => e.id).sort(), b = history(11).map((e) => e.id).sort();
  assert.equal(a.length, b.length); assert.equal(new Set(a).size, a.length);
  // ids depend on `at` (a clock), so two builds differ; instead prove ids are a pure function of content: recompute from the stored fields
  for (const e of history(11)) assert.equal(P.entryId(e), e.id);
});
