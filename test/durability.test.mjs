// durability: the lessons of the AB app as tests (docs/LESSONS-AB.md). Written before lib/durability.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as C from '../lib/carrier.mjs';
import * as S from '../lib/sync.mjs';
import * as D from '../lib/durability.mjs';

let n = 0;
const replica = (writer, store = P.memoryStore(), frame = true) => {
  const h = P.open('d', { writer, store, frame });
  if (frame && !P.entries(h).some((e) => e.kind === 'kind' && e.body?.name === 'note')) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  return h;
};
const note = (h, addr) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body: { n: n++ } });
// a carrier that refuses like a rate-limited server: the first `fail` puts throw
const refusing = (inner, fail, code = 429) => ({ ...inner, putNew(name, bytes) { if (fail-- > 0) { const e = new Error('too many requests; slow down'); e.status = code; throw e; } return inner.putNew(name, bytes); } });

test('1. a refused publish loses nothing: entries stay pending, survive a restart, and go out when the carrier accepts', async () => {
  const store = P.memoryStore(), mem = C.memoryCarrier();
  let A = replica('alice', store);
  note(A, 'ans:1'); note(A, 'ans:2');
  const r1 = await D.publishAll(A, [refusing(mem, 99)]);
  assert.equal(r1.carriers[0].ok, false); assert.equal(r1.carriers[0].error.status, 429);
  assert.equal(mem.list().length, 0, 'nothing reached the carrier');
  // "reload the page": a brand-new handle over the same local store; no in-memory queue exists to lose
  A = replica('alice', store, false);
  const before = await D.replication(A, [mem]);
  assert.ok(before.unreplicated > 0, 'still known to be unreplicated');
  const r2 = await D.publishAll(A, [mem]);
  assert.equal(r2.carriers[0].ok, true);
  assert.equal((await D.replication(A, [mem])).unreplicated, 0);
});

test('2. a refusal is reported with its reason, not swallowed, and retries happen inside one call', async () => {
  const mem = C.memoryCarrier(); const A = replica('alice');
  note(A, 'ans:1');
  const flaky = refusing(mem, 2); // two 429s, then fine
  const r = await D.publishAll(A, [flaky], { retries: 3, wait: 0 });
  assert.equal(r.carriers[0].ok, true); assert.equal(r.carriers[0].attempts, 3);
  const B = replica('bob'); note(B, 'ans:x');
  const hard = await D.publishAll(B, [refusing(C.memoryCarrier(), 99, 413)], { retries: 2, wait: 0 });
  assert.equal(hard.carriers[0].ok, false); assert.equal(hard.carriers[0].error.status, 413); assert.equal(hard.carriers[0].attempts, 3);
});

test('3. durable means held at enough replicas: local alone is not durable', async () => {
  const A = replica('alice'), c1 = C.memoryCarrier(), c2 = C.memoryCarrier();
  note(A, 'ans:1');
  const a = await D.replication(A, [c1, c2]);
  assert.equal(a.durable, 0); assert.equal(a.replicas.local, a.total);
  await D.publishAll(A, [c1]);
  assert.equal((await D.replication(A, [c1, c2], { minReplicas: 2 })).durable, (await D.replication(A, [c1, c2])).total, 'local + one carrier = 2');
  assert.equal((await D.replication(A, [c1, c2], { minReplicas: 3 })).durable, 0, 'but not 3');
  await D.publishAll(A, [c2]);
  assert.equal((await D.replication(A, [c1, c2], { minReplicas: 3 })).durable, (await D.replication(A, [c1, c2])).total);
});

test('4. wipe is refused while any entry exists only on this device, and says how many', async () => {
  const A = replica('alice'), c = C.memoryCarrier();
  note(A, 'ans:1'); note(A, 'ans:2');
  const w = await D.canWipe(A, [c]);
  assert.equal(w.ok, false); assert.ok(w.atRisk >= 2); assert.match(w.reason, /only copy|only on this device/);
  await D.publishAll(A, [c]);
  assert.equal((await D.canWipe(A, [c])).ok, true);
  const down = refusing(c, 99);
  note(A, 'ans:3'); await D.publishAll(A, [down]);
  assert.equal((await D.canWipe(A, [c])).ok, false, 'a new unreplicated entry blocks it again');
});

test('5. required addresses are fetched in full, outside the budget, even when they are the oldest', async () => {
  const A = replica('alice'), B = replica('bob', P.memoryStore(), false);
  note(A, 'sub:7/name'); note(A, 'sub:7/child');            // the earliest answers
  for (let i = 0; i < 30; i++) note(A, `chat:${i}`);         // lots of newer, unrelated activity
  await C.publish(A, (globalThis.__m = C.memoryCarrier()));
  const r = await S.pull(B, S.serve(A), { q: { kind: 'note' }, budget: { entries: 1 }, required: { addr: 'sub:7/' } });
  const have = new Set(P.entries(B).map((e) => e.addr));
  assert.ok(have.has('sub:7/name') && have.has('sub:7/child'), 'the oldest, required entries arrived');
  assert.ok(have.has('chat:29'), 'the budget is still spent on the newest, not eaten by the required entries');
  assert.equal(r.more, true, 'and the pull still says the rest is not here');
});

test('6. "here but unreadable" is not "nothing here": counts say which', async () => {
  const A = replica('alice'), B = replica('bob', P.memoryStore(), false), mem = C.memoryCarrier();
  note(A, 'ans:1'); const { name } = await C.publish(A, mem);
  const bytes = mem.files.get(name).slice(); bytes[bytes.length - 6] ^= 1; mem.files.set(name, bytes);
  const r = await C.fetch(B, mem);
  assert.equal(r.entries, 0); assert.equal(r.bad.length, 1, 'reported, so the UI can say "1 item cannot be read yet" instead of drawing an empty table');
});

test('7. duplicate copies of one\'s own entries in the stream (a restore, an echo) change neither the counts nor what is republished', async () => {
  const A = replica('alice'), mem = C.memoryCarrier();
  note(A, 'ans:1'); await D.publishAll(A, [mem]);
  const before = await D.replication(A, [mem]);
  P.appendTo(A, 'alice.phr', P.entries(A).filter((e) => e.by === 'alice')); // the same entries again, as an echo would add them
  const after = await D.replication(A, [mem]);
  assert.equal(after.total, before.total); assert.equal(after.unreplicated, 0);
  assert.equal((await D.publishAll(A, [mem])).carriers[0].published, 0, 'nothing is republished');
});
