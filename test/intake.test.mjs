// Receive-time enforcement: an entry from outside enters the log only if it COUNTS there (lib/access.mjs); until it does, it waits in a quarantine
// with the reason, and is admitted automatically when the authority it was missing (a signature, a grant) arrives. Own writes are never quarantined.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as C from '../lib/carrier.mjs';
import * as S from '../lib/sync.mjs';
import * as L from '../lib/live.mjs';
import * as I from '../lib/identity-node.mjs';
import * as A from '../lib/access.mjs';
import { gate } from '../lib/bridge-gate.mjs';
import { quarantined, intake } from '../lib/intake.mjs';

const F = P.open('space', { writer: 'founder', store: P.memoryStore() });
P.weave(F, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
P.weave(F, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:chat', body: { name: 'chat', cell: 'INS·Figure' } });
I.ensureKinds(F); A.ensureKinds(F);
const SCHEMA = P.entries(F);
const blank = (writer) => { const h = P.open('space', { writer, store: P.memoryStore(), frame: false }); P.appendTo(h, `${writer}.phr`, SCHEMA); return h; };
const say = (h, addr, kind = 'note') => P.weave(h, { cell: 'INS·Figure', kind, addr, body: { a: addr } });
const addrs = (h) => new Set(P.entries(h).filter((e) => e.kind === 'note' || e.kind === 'chat').map((e) => e.addr));
const ROOT = () => { const k = I.generateKey(); return { k, roots: { [k.pub]: true } }; };
const flush = () => new Promise((r) => setTimeout(r, 5));
const pair = () => { const a = { onmessage: null }, b = { onmessage: null }; a.send = (f) => queueMicrotask(() => b.onmessage && b.onmessage(JSON.parse(JSON.stringify(f)))); b.send = (f) => queueMicrotask(() => a.onmessage && a.onmessage(JSON.parse(JSON.stringify(f)))); return { a, b }; };
// a member publishes a signed batch to a carrier
async function member(root, writer, scope, addrList, car, { signWith } = {}) {
  const h = blank(writer), dev = I.generateKey(); A.grantCap(h, root, { subject: dev.pub, writer, scope, rights: ['write'] });
  for (const a of addrList) say(h, a); I.signNew(h, signWith || dev); await C.publish(h, car); return { h, dev };
}

test('1. fetch with a policy: legitimate entries are admitted; an injected one never enters the log and waits in quarantine with its reason', async () => {
  const { k: root, roots } = ROOT(), car = C.memoryCarrier(), me = blank('me');
  await member(root, 'alice', 'space/', ['space/a1'], car);
  await member(root, 'mallory', 'space/', ['space/evil'], car, { signWith: I.generateKey() });
  const r = await C.fetch(me, car, { writers: ['alice', 'mallory'], policy: gate(me, { roots }) });
  assert.ok(addrs(me).has('space/a1')); assert.ok(!addrs(me).has('space/evil'), 'the injected entry is not in the log');
  const q = quarantined(me); assert.equal(q.length >= 1, true); assert.ok(q.some((x) => /signer not authorized/.test(x.why)));
  assert.ok(r.quarantined >= 1);
});

test('2. an entry that arrives before its signature waits, then is admitted by itself when the signature arrives', async () => {
  const { k: root, roots } = ROOT(), car = C.memoryCarrier(), me = blank('me'), h = blank('carol'), dev = I.generateKey();
  A.grantCap(h, root, { subject: dev.pub, writer: 'carol', scope: 'space/', rights: ['write'] }); say(h, 'space/c1');
  await C.publish(h, car);                                         // segment 1: the grant and the entry, no signature yet
  const policy = gate(me, { roots });
  await C.fetch(me, car, { writers: ['carol'], policy });
  assert.ok(!addrs(me).has('space/c1'), 'unsigned: waiting'); assert.ok(quarantined(me).some((x) => /unsigned/.test(x.why)));
  I.signNew(h, dev); await C.publish(h, car);                      // segment 2: the signature
  await C.fetch(me, car, { writers: ['carol'], policy });
  assert.ok(addrs(me).has('space/c1'), 'released once its signature arrived'); assert.equal(quarantined(me).filter((x) => x.addr === 'space/c1').length, 0);
});

test('3. a revoked key\'s later entries are quarantined, not admitted', async () => {
  const { k: root, roots } = ROOT(), car = C.memoryCarrier(), me = blank('me'), h = blank('dan'), dev = I.generateKey(), policy = gate(me, { roots });
  const cap = A.grantCap(h, root, { subject: dev.pub, writer: 'dan', scope: 'space/', rights: ['write'] }); say(h, 'space/d1'); I.signNew(h, dev); await C.publish(h, car);
  await C.fetch(me, car, { writers: ['dan'], policy }); assert.ok(addrs(me).has('space/d1'));
  A.revoke(h, root, cap.id); say(h, 'space/after'); I.signNew(h, dev); await C.publish(h, car);
  await C.fetch(me, car, { writers: ['dan'], policy });
  assert.ok(!addrs(me).has('space/after')); assert.ok(quarantined(me).some((x) => x.addr === 'space/after'));
});

test('4. pull with a policy fetches the authority (signatures, grants) itself, even though the filter excludes them', async () => {
  const { k: root, roots } = ROOT(), car = C.memoryCarrier(), me = blank('me');
  const { h } = await member(root, 'erin', 'space/', ['space/e1', 'space/e2'], car);
  const forger = blank('mallory'); say(forger, 'space/evil'); I.signNew(forger, I.generateKey());
  P.appendTo(h, 'x.phr', P.entries(forger).filter((e) => e.by === 'mallory'));              // the remote holds a forged entry too
  const r = await S.pull(me, S.serve(h), { q: { addr: 'space/' }, policy: gate(me, { roots }) });
  assert.ok(addrs(me).has('space/e1') && addrs(me).has('space/e2'), 'legitimate entries arrived');
  assert.ok(!addrs(me).has('space/evil')); assert.ok(r.quarantined >= 1);
});

test('5. reconcile with a policy: the same enforcement on full sync', async () => {
  const { k: root, roots } = ROOT(), car = C.memoryCarrier(), me = blank('me');
  const { h } = await member(root, 'fay', 'space/', ['space/f1'], car);
  const evil = blank('mallory'); say(evil, 'space/evil'); I.signNew(evil, I.generateKey()); P.appendTo(h, 'm.phr', P.entries(evil).filter((e) => e.by === 'mallory'));
  await S.reconcile(me, S.serve(h), { policy: gate(me, { roots }) });
  assert.ok(addrs(me).has('space/f1')); assert.ok(!addrs(me).has('space/evil'));
});

test('6. live: a signed message arrives and is accepted at once; an unsigned one waits until its signature frame arrives; a forged one never enters', async () => {
  const { k: root, roots } = ROOT(), alice = blank('alice'), bob = blank('bob'), dev = I.generateKey(), ch = pair();
  A.grantCap(alice, root, { subject: dev.pub, writer: 'alice', scope: 'room/', rights: ['write'] });
  const la = L.attach(alice, ch.a, { sign: dev }), lb = L.attach(bob, ch.b, { policy: gate(bob, { roots }) });
  await la.resync(); await flush();
  la.weave({ cell: 'INS·Figure', kind: 'chat', addr: 'room/1', body: { a: 'room/1' } }); await flush();
  assert.ok(addrs(bob).has('room/1'), 'signed with the message, accepted at once');
  const bare = P.weave(alice, { cell: 'INS·Figure', kind: 'chat', addr: 'room/2', body: { a: 'room/2' } });   // woven without the lane: no signature sent
  ch.a.send({ t: 'entries', ents: [bare] }); await flush();
  assert.ok(!addrs(bob).has('room/2'), 'unsigned: waiting');
  const s = I.signIds(alice, dev, [bare.id]); ch.a.send({ t: 'entries', ents: [P.entries(alice).find((e) => e.kind === 'signature' && e.body.ids.includes(bare.id))] }); await flush();
  assert.ok(addrs(bob).has('room/2'), 'admitted when the signature frame arrived'); assert.ok(s);
  const forged = { ...bare, body: { a: 'FORGED' } }; ch.a.send({ t: 'entries', ents: [forged] }); await flush();
  assert.ok(![...P.entries(bob)].some((e) => e.body && e.body.a === 'FORGED'));
});

test('7. a replica\'s OWN writes are never quarantined: enforcement is for what arrives, not for what you write', async () => {
  const { roots } = ROOT(), me = blank('me'); gate(me, { roots });
  say(me, 'space/mine'); assert.ok(addrs(me).has('space/mine')); assert.equal(quarantined(me).length, 0);
});

test('8. the quarantine is bounded, and a restart loses nothing (quarantined entries are simply fetched again)', async () => {
  const { k: root, roots } = ROOT(), car = C.memoryCarrier();
  await member(root, 'gus', 'space/', ['space/g1', 'space/g2', 'space/g3'], car, { signWith: I.generateKey() });
  let me = blank('me'); await C.fetch(me, car, { writers: ['gus'], policy: gate(me, { roots }), quarantineCap: 1 });
  assert.equal(quarantined(me).length, 1, 'three were waiting; the cap of 1 kept one');
  me = blank('me2');                                                             // "restart": a new handle, empty quarantine
  const r = await C.fetch(me, car, { writers: ['gus'], policy: gate(me, { roots }) });
  assert.ok(r.quarantined >= 1, 'refetched and quarantined again; nothing was ever lost from the carrier');
});

test('9. without a policy nothing changes: unsigned entries are held as before (the default is the existing behaviour)', async () => {
  const car = C.memoryCarrier(), me = blank('me'), h = blank('hal'); say(h, 'space/h1'); await C.publish(h, car);
  await C.fetch(me, car, { writers: ['hal'] }); assert.ok(addrs(me).has('space/h1'));
});

test('10. an entry whose body does not match its id is rejected at the door and counted, with or without a policy', () => {
  const { roots } = ROOT(), me = blank('me'), real = blank('zed'); const e = say(real, 'space/z1'); const forged = { ...e, body: { a: 'FORGED' } };
  for (const policy of [null, gate(me, { roots })]) { const r = intake(me, [forged], { policy }); assert.equal(r.rejected, 1); assert.equal(r.accepted.length, 0); }
  assert.equal(quarantined(me).length, 0, 'a forgery is not even worth waiting for');
});

test('11. one pass is enough for related candidates: an entry, its signature and its grant arriving together are all judged together', () => {
  const { k: root, roots } = ROOT(), me = blank('me'), h = blank('ivy'), dev = I.generateKey();
  A.grantCap(h, root, { subject: dev.pub, writer: 'ivy', scope: 'space/', rights: ['write'] }); say(h, 'space/i1'); I.signNew(h, dev);
  const all = P.entries(h).filter((x) => x.by === 'ivy');
  const r = intake(me, all, { policy: gate(me, { roots }) }); assert.ok(addrs(me).has('space/i1')); assert.equal(r.quarantined, 0);
});
