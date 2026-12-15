// gate: a bridge copies a segment into a scope only if every entry in it would count there (falsifier 8 of the design memo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as C from '../lib/carrier.mjs';
import * as T from '../lib/transport.mjs';
import * as I from '../lib/identity-node.mjs';
import * as A from '../lib/access.mjs';
import { gate } from '../lib/bridge-gate.mjs';

// the founder writes the schema once (frame and kinds); members hold a copy so they can weave, but never publish it: declaring kinds is not a member's right
const F = P.open('space', { writer: 'founder', store: P.memoryStore() });
P.weave(F, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
I.ensureKinds(F); A.ensureKinds(F); // the infrastructure kinds are part of the founder's schema too, so members never declare kinds
const SCHEMA = P.entries(F);
const blank = (writer) => { const h = P.open('space', { writer, store: P.memoryStore(), frame: false }); P.appendTo(h, `${writer}.phr`, SCHEMA); return h; };
const mk = (writer) => P.open('space', { writer, store: P.memoryStore() }); // only for the bridge node's own context replica
const say = (h, addr) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body: { a: addr } });
const ROOT = () => { const k = I.generateKey(); return { k, roots: { [k.pub]: true } }; };
// a member publishes: grant, entries, signatures, in one go
async function member(root, writer, scope, rights, addrs, car, { signKey } = {}) {
  const h = blank(writer), dev = I.generateKey();
  A.grantCap(h, root, { subject: dev.pub, writer, scope, rights });
  for (const a of addrs) say(h, a);
  I.signNew(h, signKey || dev);
  await C.publish(h, car); return { h, dev };
}
const notesOf = async (car) => { const B = P.open('space', { writer: 'reader', store: P.memoryStore(), frame: false }); await C.fetch(B, car, { writers: (await car.list()).map((n) => C.parseName(n).writer) }); return new Set(P.entries(B).filter((e) => e.kind === 'note').map((e) => e.addr)); };

test('1. legit segments cross the bridge; an injected entry (signed by a key nobody authorised) does not, and is reported with the reason', async () => {
  const { k: root, roots } = ROOT(), from = C.memoryCarrier(), to = C.memoryCarrier(), ctx = mk('bridge');
  await member(root, 'alice', 'space/', ['read', 'write'], ['space/a1', 'space/a2'], from);
  await member(root, 'mallory', 'space/', ['read', 'write'], ['space/evil'], from, { signKey: I.generateKey() }); // vouched by a stranger's key
  const r = await T.bridge(from, to, { admit: gate(ctx, { roots }) });
  assert.equal(r.copied, 1); assert.equal(r.rejected.length, 1); assert.match(r.rejected[0].why, /signer not authorized/);
  const got = await notesOf(to); assert.ok(got.has('space/a1') && !got.has('space/evil'));
});

test('2. an authorised key writing OUTSIDE its scope is refused', async () => {
  const { k: root, roots } = ROOT(), from = C.memoryCarrier(), to = C.memoryCarrier(), ctx = mk('bridge');
  await member(root, 'bob', 'space/bob/', ['read', 'write'], ['space/bob/ok', 'space/alice/hijack'], from);
  const r = await T.bridge(from, to, { admit: gate(ctx, { roots }) });
  assert.equal(r.copied, 0); assert.match(r.rejected[0].why, /outside the key's scope/);
});

test('3. signatures arriving in a later segment than their entries still resolve in one call (the bridge retries until nothing more moves)', async () => {
  const { k: root, roots } = ROOT(), from = C.memoryCarrier(), to = C.memoryCarrier(), ctx = mk('bridge');
  const h = blank('carol'), dev = I.generateKey();
  A.grantCap(h, root, { subject: dev.pub, writer: 'carol', scope: 'space/', rights: ['write'] }); say(h, 'space/c1');
  await C.publish(h, from);            // segment 1: entries, no signatures yet
  I.signNew(h, dev); await C.publish(h, from); // segment 2: the signatures
  const r = await T.bridge(from, to, { admit: gate(ctx, { roots }) });
  assert.equal(r.copied, 2); assert.equal(r.rejected.length, 0);
  assert.ok((await notesOf(to)).has('space/c1'));
});

test('4. a segment that can never be admitted stays out on every repeat, and nothing legitimate is dropped or looped', async () => {
  const { k: root, roots } = ROOT(), a = C.memoryCarrier(), b = C.memoryCarrier(), c = C.memoryCarrier(), ctx = mk('bridge');
  await member(root, 'alice', 'space/', ['write'], ['space/a1'], a);
  await member(root, 'mallory', 'space/', ['write'], ['space/evil'], a, { signKey: I.generateKey() });
  const g = gate(ctx, { roots });
  for (let i = 0; i < 3; i++) { await T.bridge(a, b, { admit: g }); await T.bridge(b, c, { admit: g }); await T.bridge(c, a, { admit: g }); }
  for (const car of [b, c]) { const n = await notesOf(car); assert.ok(n.has('space/a1') && !n.has('space/evil')); }
  assert.equal(b.list().length, c.list().length, 'no growth from the ring');
});

test('5. control: without a gate the same bridge copies the injection (so the gate is what stops it)', async () => {
  const { k: root } = ROOT(), from = C.memoryCarrier(), to = C.memoryCarrier();
  await member(root, 'mallory', 'space/', ['write'], ['space/evil'], from, { signKey: I.generateKey() });
  await T.bridge(from, to); assert.ok((await notesOf(to)).has('space/evil'));
});

test('6. after a key is revoked, its later segments are refused', async () => {
  const { k: root, roots } = ROOT(), from = C.memoryCarrier(), to = C.memoryCarrier(), ctx = mk('bridge'), g = gate(ctx, { roots });
  const h = blank('dan'), dev = I.generateKey();
  const cap = A.grantCap(h, root, { subject: dev.pub, writer: 'dan', scope: 'space/', rights: ['write'] });
  say(h, 'space/d1'); I.signNew(h, dev); await C.publish(h, from);
  await T.bridge(from, to, { admit: g });
  assert.ok((await notesOf(to)).has('space/d1'), 'fine before the revocation');
  A.revoke(h, root, cap.id); say(h, 'space/after'); I.signNew(h, dev); await C.publish(h, from);
  const r = await T.bridge(from, to, { admit: g });
  assert.ok(!(await notesOf(to)).has('space/after'), 'the revoked key\'s new entry did not cross');
  assert.ok(r.rejected.length >= 1);
});

test('7. a retraction of a capability written by nobody with authority cannot sneak through and disable a key', async () => {
  const { k: root, roots } = ROOT(), from = C.memoryCarrier(), to = C.memoryCarrier(), ctx = mk('bridge');
  const { h } = await member(root, 'erin', 'space/', ['write'], ['space/e1'], from);
  const cap = P.entries(h).find((e) => e.kind === 'capability');
  const evil = blank('mallory'); P.appendTo(evil, 'mallory.phr', [cap]); P.weave(evil, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:x', of: [cap.id], body: { why: 'attack' } }); I.signNew(evil, I.generateKey());
  await C.publish(evil, from);
  const r = await T.bridge(from, to, { admit: gate(ctx, { roots }) });
  assert.ok(r.rejected.some((x) => /signer not authorized|unsigned/.test(x.why)), 'the forged retraction is refused at the door');
});

test('8. what the gate admitted in one call still counts in the next: a later segment relies on the grant admitted earlier', async () => {
  const { k: root, roots } = ROOT(), from = C.memoryCarrier(), to = C.memoryCarrier(), ctx = mk('bridge'), g = gate(ctx, { roots });
  const h = blank('fay'), dev = I.generateKey();
  A.grantCap(h, root, { subject: dev.pub, writer: 'fay', scope: 'space/', rights: ['write'] }); I.signNew(h, dev); await C.publish(h, from); // segment 1: the grant
  await T.bridge(from, to, { admit: g });
  say(h, 'space/later'); I.signNew(h, dev); await C.publish(h, from);                                                                           // segment 2: depends on segment 1's grant
  const r = await T.bridge(from, to, { admit: g });
  assert.equal(r.rejected.length, 0); assert.ok((await notesOf(to)).has('space/later'));
});
