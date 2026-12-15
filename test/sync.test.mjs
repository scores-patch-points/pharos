// sync: backward, scoped pull and range reconciliation (lib/sync.mjs), over in-memory replicas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as S from '../lib/sync.mjs';

let n = 0;
const replica = (writer) => {
  const h = P.open('sync', { writer, store: P.memoryStore() });
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  return h;
};
const note = (h, addr, body = {}) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body: { ...body, n: n++ } });
const ids = (h) => new Set(P.entries(h).map((e) => e.id));
const retract = (h, id) => P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:' + id.slice(0, 8), of: [id], body: { why: 'test' } });

test('newest first, with a budget: you get the newest, and are told what is left', async () => {
  const A = replica('a'), B = replica('b');
  for (let i = 0; i < 30; i++) note(A, `item:${i}`);
  const r = await S.pull(B, S.serve(A), { q: { kind: 'note' }, budget: { entries: 5 } });
  assert.equal(r.added, 5); assert.equal(r.more, true); assert.equal(r.complete, false);
  const got = P.entries(B).filter((e) => e.kind === 'note').map((e) => e.addr).sort();
  assert.deepEqual(got, ['item:25', 'item:26', 'item:27', 'item:28', 'item:29']); // the 5 newest, not the 5 oldest
});

test('only what is relevant: a scoped pull does not move the rest, and costs less', async () => {
  const A = replica('a'), B = replica('b'), C = replica('c');
  for (let i = 0; i < 40; i++) note(A, i % 4 === 0 ? `clip:${i}` : `other:${i}`);
  const rb = S.serve(A), rc = S.serve(A);
  const scoped = await S.pull(B, rb, { q: { addr: 'clip:' } });
  const all = await S.pull(C, rc);
  assert.equal(P.entries(B).filter((e) => e.addr.startsWith('other:')).length, 0);
  assert.equal(P.entries(B).filter((e) => e.addr.startsWith('clip:')).length, 10);
  assert.ok(scoped.wire < all.wire / 2, `scoped ${scoped.wire} vs full ${all.wire}`);
});

test('a retraction of something you hold reaches you, though it is outside your filter', async () => {
  const A = replica('a'), B = replica('b');
  const old = note(A, 'clip:1');
  await S.pull(B, S.serve(A), { q: { addr: 'clip:' } });
  retract(A, old.id); // addr "retract:..." does not match the filter
  const r = await S.pull(B, S.serve(A), { q: { addr: 'clip:' } });
  assert.ok(r.added >= 1);
  assert.ok(!P.fold(B).entries.some((e) => e.id === old.id), 'the held entry is retracted in the partial replica');
});

test('a repeat pull is cheap: it costs the new entries, not the history', async () => {
  const A = replica('a'), B = replica('b');
  for (let i = 0; i < 100; i++) note(A, `item:${i}`);
  const first = await S.pull(B, S.serve(A), { q: { kind: 'note' } });
  note(A, 'item:new');
  const ra = S.serve(A), second = await S.pull(B, ra, { q: { kind: 'note' } });
  assert.equal(second.added, 1);
  assert.ok(second.wire < first.wire / 5, `second ${second.wire} vs first ${first.wire}`);
});

test('what an entry is about (of) is fetched with it; what the writer had seen is not chased', async () => {
  const A = replica('a'), B = replica('b');
  const target = note(A, 'thing:old');
  for (let i = 0; i < 20; i++) note(A, `pad:${i}`);
  const reply = P.weave(A, { cell: 'INS·Figure', kind: 'note', addr: 'reply:1', of: [target.id], body: { r: 1 } });
  const r = await S.pull(B, S.serve(A), { q: { addr: 'reply:' } });
  assert.ok(ids(B).has(reply.id) && ids(B).has(target.id), 'reply and its subject');
  assert.ok(!P.entries(B).some((e) => e.addr.startsWith('pad:')), 'the intervening history stays on the other side');
  assert.equal(r.missing.length, 0);
  assert.ok(S.gaps(B, { of: false, seen: true }).length > 0, 'the horizon is visible as seen-gaps');
});

test('a forged or altered entry is rejected, never stored', async () => {
  const A = replica('a'), B = replica('b');
  note(A, 'clip:1');
  const remote = S.serve(A), get = remote.get;
  remote.get = (want) => get(want).map((e) => (e.addr === 'clip:1' ? { ...e, body: { forged: true } } : e));
  const r = await S.pull(B, remote, { q: { addr: 'clip:' } });
  assert.equal(r.rejected, 1);
  assert.ok(!P.entries(B).some((e) => e.addr === 'clip:1'));
});

test('range reconciliation converges both ways, and cost follows the difference, not the log', async () => {
  const cost = async (common) => {
    const A = replica('a'), B = replica('b');
    for (let i = 0; i < common; i++) note(A, `c:${i}`);
    await S.reconcile(B, S.serve(A)); await S.reconcile(A, S.serve(B)); // both hold the common set
    for (let i = 0; i < 3; i++) { note(A, `a:${i}`); note(B, `b:${i}`); }
    const ra = S.serve(A), rb = S.serve(B);
    await S.reconcile(B, ra); await S.reconcile(A, rb);
    assert.deepEqual([...ids(A)].sort(), [...ids(B)].sort(), 'converged');
    return ra.wire + rb.wire;
  };
  const small = await cost(40), large = await cost(300);
  assert.ok(large < small * 2.5, `bytes for 3+3 differing entries: ${small} at 40 common, ${large} at 300 common`);
  const A = replica('a'), B = replica('b');
  for (let i = 0; i < 300; i++) note(A, `c:${i}`);
  const full = S.serve(A); await S.reconcile(B, full);
  assert.ok(full.wire > large * 5, 'and a first sync of the whole set genuinely costs more');
});

test('interrupting and repeating loses nothing and duplicates nothing', async () => {
  const A = replica('a'), B = replica('b');
  for (let i = 0; i < 40; i++) note(A, `item:${i}`);
  await S.pull(B, S.serve(A), { budget: { entries: 7 } });
  await S.pull(B, S.serve(A), { budget: { entries: 7 } });
  await S.reconcile(B, S.serve(A)); await S.reconcile(B, S.serve(A));
  for (const id of ids(A)) assert.ok(ids(B).has(id), 'B holds everything A holds'); // B also holds its own frame, so it is a superset
  assert.equal(P.entries(B).length, new Set(P.entries(B).map((e) => e.id)).size);
});
