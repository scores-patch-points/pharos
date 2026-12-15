// status: "Everyone is up to date" and "Has not opened the invite", from acknowledgement entries (docs/ONBOARDING.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as I from '../lib/identity-node.mjs';
import * as A from '../lib/access.mjs';
import * as S from '../lib/status.mjs';
import * as C from '../lib/carrier.mjs';

const F = P.open('space', { writer: 'founder', store: P.memoryStore() });
P.weave(F, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
I.ensureKinds(F); A.ensureKinds(F); S.ensureKinds(F);
const SCHEMA = P.entries(F);
const blank = (writer) => { const h = P.open('space', { writer, store: P.memoryStore(), frame: false }); P.appendTo(h, `${writer}.phr`, SCHEMA); return h; };
const say = (h, addr) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body: { a: addr } });
const ROOT = () => { const k = I.generateKey(); return { k, roots: { [k.pub]: true } }; };
// move everything h1 holds into h2 (a perfect sync)
const sync = (from, to) => P.appendTo(to, `${to.writer}.phr`, P.entries(from));
const who = (list, w) => list.find((m) => m.writer === w);

test('1. a member who acknowledges the newest entry is up to date; one new entry makes them behind by exactly that many', () => {
  const me = blank('me'), bob = blank('bob');
  say(me, 'n:1'); say(me, 'n:2');
  sync(me, bob); S.ack(bob);
  sync(bob, me);
  let st = S.status(me, { members: [{ writer: 'bob' }] });
  assert.equal(who(st.members, 'bob').state, 'up to date');
  say(me, 'n:3');
  st = S.status(me, { members: [{ writer: 'bob' }] });
  assert.equal(who(st.members, 'bob').state, 'behind'); assert.equal(who(st.members, 'bob').behindBy, 1);
  sync(me, bob); S.ack(bob); sync(bob, me);
  assert.equal(who(S.status(me, { members: [{ writer: 'bob' }] }).members, 'bob').state, 'up to date');
});

test('2. an acknowledgement covers everything before what it names, not just the named heads', () => {
  const me = blank('me'), bob = blank('bob');
  for (let i = 0; i < 20; i++) say(me, `n:${i}`);
  sync(me, bob); S.ack(bob); sync(bob, me);
  assert.equal(S.status(me, { members: [{ writer: 'bob' }] }).members[0].behindBy, 0);
});

test('3. an unsigned or unauthorised acknowledgement does not mark anyone up to date', () => {
  const { k: root, roots } = ROOT(), dev = I.generateKey(), me = blank('me'), bob = blank('bob');
  A.grantCap(me, root, { subject: dev.pub, writer: 'bob', scope: '*', rights: ['write'] });
  say(me, 'n:1'); sync(me, bob); S.ack(bob); sync(bob, me); // bob's ack carries no signature at all
  assert.notEqual(who(S.status(me, { members: [{ writer: 'bob' }], roots }).members, 'bob').state, 'up to date');
  I.signNew(bob, dev); sync(bob, me); // now signed by the key granted for bob
  assert.equal(who(S.status(me, { members: [{ writer: 'bob' }], roots }).members, 'bob').state, 'up to date');
  const eve = blank('eve'); sync(me, eve); S.ack(eve); I.signNew(eve, I.generateKey()); sync(eve, me); // a stranger's key
  assert.notEqual(who(S.status(me, { members: [{ writer: 'eve' }], roots }).members, 'eve').state, 'up to date');
});

test('4. someone who has written but never acknowledged is "not confirmed", and someone never heard from is "not heard from"', () => {
  const me = blank('me'), ann = blank('ann');
  say(ann, 'a:1'); sync(ann, me); say(me, 'n:1');
  const st = S.status(me, { members: [{ writer: 'ann' }, { writer: 'zed' }] });
  assert.equal(who(st.members, 'ann').state, 'not confirmed'); assert.equal(who(st.members, 'zed').state, 'not heard from');
});

test('5. invitations: listed as not opened until someone redeems, then as joined with their name', () => {
  const { k: root, roots } = ROOT(), me = blank('me');
  const inv = A.createInvite(me, root, { scope: 'space/', rights: ['read', 'write'], writer: 'friends.*' });
  let list = S.invitations(me, { roots });
  assert.equal(list.length, 1); assert.equal(list[0].state, 'not opened'); assert.deepEqual(list[0].joined, []);
  A.redeem(me, inv.link, { name: 'dana', device: I.generateKey().pub });
  list = S.invitations(me, { roots });
  assert.equal(list[0].state, 'joined'); assert.deepEqual(list[0].joined, ['friends.dana']);
});

test('6. the headline says the true thing: only on this device, someone is behind, or everyone is up to date', async () => {
  const me = blank('me'), bob = blank('bob'), car = C.memoryCarrier();
  say(me, 'n:1');
  let s = await S.summary(me, { members: [{ writer: 'bob' }], carriers: [] });
  assert.equal(s.headline, 'Only on this device so far');
  await C.publish(me, car); sync(me, bob);
  s = await S.summary(me, { members: [{ writer: 'bob' }], carriers: [car] });
  assert.equal(s.headline, '1 person is not up to date');
  S.ack(bob); sync(bob, me);
  s = await S.summary(me, { members: [{ writer: 'bob' }], carriers: [car] });
  assert.equal(s.headline, 'Everyone is up to date'); assert.equal(s.safeCopyCount, 1);
});

test('7. acknowledgements do not count as news: acking does not make everyone "behind" again', () => {
  const me = blank('me'), bob = blank('bob');
  say(me, 'n:1'); sync(me, bob); S.ack(bob); sync(bob, me); S.ack(me); sync(me, bob);
  assert.equal(S.status(me, { members: [{ writer: 'bob' }] }).members[0].state, 'up to date');
  assert.equal(S.status(bob, { members: [{ writer: 'me' }] }).members[0].state, 'up to date');
});
