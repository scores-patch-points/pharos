// pairing: add a device you are holding, with a code both screens show; and the safe-copy choice with no server baked in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as P from '../lib/pharos.mjs';
import * as I from '../lib/identity-node.mjs';
import * as A from '../lib/access.mjs';
import * as J from '../lib/pairing.mjs';
import * as Loc from '../lib/locator.mjs';
import * as T from '../lib/transport.mjs';
import * as SC from '../lib/safecopy.mjs';

const F = P.open('space', { writer: 'founder', store: P.memoryStore() });
P.weave(F, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
I.ensureKinds(F); A.ensureKinds(F); SC.ensureKinds(F); Loc.announce(F, { scope: '__probe__', uri: 'folder:/x' });
const SCHEMA = P.entries(F);
const blank = (writer) => { const h = P.open('space', { writer, store: P.memoryStore(), frame: false }); P.appendTo(h, `${writer}.phr`, SCHEMA); return h; };
const ROOT = () => { const k = I.generateKey(); return { k, roots: { [k.pub]: true } }; };
const NOW = Date.parse('2026-11-20T12:00:00Z');

// ---- one honest pairing, message by message: request -> challenge -> reveal -------------------------------------------
const body = (msg) => JSON.parse(Buffer.from(msg.split(':')[2], 'base64url').toString('utf8'));
const forge = (msg, changes) => `${msg.split(':')[0]}:2:${Buffer.from(JSON.stringify({ ...body(msg), ...changes })).toString('base64url')}`;
const digits = (c) => c.replace(/\D/g, '');
function pairUp(approverKey, { now = NOW } = {}) {
  const j = J.startJoin({ now }), s = J.startApproval(approverKey);
  const challenge = s.receive(j.payload, { now });
  const { reveal, code, approver } = j.answer(challenge);
  const seen = s.open(reveal, { now });
  return { j, s, challenge, reveal, code, approver, seen };
}
const grants = (h) => P.entries(h).filter((e) => e.kind === 'capability');

test('1. the request carries the public key and a commitment, no code and not the secret; after the challenge both sides show the same code', () => {
  const { k: root } = ROOT();
  const { j, challenge, reveal, code, approver, seen } = pairUp(root);
  assert.match(j.payload, /^pharos-join:2:/); assert.match(challenge, /^pharos-join-challenge:2:/); assert.match(reveal, /^pharos-join-reveal:2:/);
  assert.deepEqual(Object.keys(body(j.payload)).sort(), ['at', 'commit', 'pub']);
  assert.match(body(reveal).secret, /^[0-9a-f]{32}$/, '128 bits: it cannot be guessed from the commitment');
  assert.ok(!JSON.stringify(body(j.payload)).includes(body(reveal).secret));
  assert.equal(j.code, undefined, 'there is no code before the approver has answered');
  assert.match(code, /^\d{3} \d{3}$/); assert.equal(seen.code, code); assert.equal(seen.pub, j.key.pub);
  assert.equal(approver, root.pub, 'the new device learns whose approval this code covers');
  assert.notEqual(pairUp(root).code, code);
});

test('2. approving admits the device: its entries count, within what the approver allowed', () => {
  const { k: root, roots } = ROOT(), me = blank('me'), w = blank('me.phone');
  const { j, s, code } = pairUp(root);
  const r = J.approve(me, s, { writer: 'me.phone', scope: 'space/', rights: ['read', 'write'], confirmCode: code, now: NOW, roots });
  assert.ok(r.entry);
  P.appendTo(w, 'me.phone.phn.phr', P.entries(me));
  const ok = P.weave(w, { cell: 'INS·Figure', kind: 'note', addr: 'space/a', body: {} }), bad = P.weave(w, { cell: 'INS·Figure', kind: 'note', addr: 'other/a', body: {} });
  I.signNew(w, j.key); P.appendTo(me, 'x.phr', P.entries(w));
  const v = A.verifyAccess(me, { roots }); assert.ok(v.counted.has(ok.id)); assert.ok(!v.counted.has(bad.id));
});

test('3. THE MIDDLEMAN keeps generating keys until the two codes match, and still cannot get in: it had to commit first', () => {
  const { k: root, roots } = ROOT(), me = blank('me');
  const real = J.startJoin({ now: NOW });                    // the honest new device
  const session = J.startApproval(root);                     // the honest approver; mallory sits between the two
  // mallory commits to the approver first, because without a commitment there is no challenge
  const mine = J.startJoin({ now: NOW });
  const toMallory = session.receive(mine.payload, { now: NOW });
  const { by, nonce } = body(toMallory);
  // mallory challenges the real device with its own number and so learns the code that device now shows
  const shown = real.answer(`pharos-join-challenge:2:${Buffer.from(JSON.stringify({ v: 2, commit: body(real.payload).commit, by, nonce: '00'.repeat(16) })).toString('base64url')}`);
  // now it knows both halves: it tries keys it holds until the approver's screen would show the same six digits
  const keys = Array.from({ length: 64 }, () => I.generateKey()), at = body(mine.payload).at;
  let found = null, tries = 0;
  for (let i = 0; !found && i < 12e6; i++) {
    const key = keys[i % keys.length], secret = i.toString(16).padStart(32, '0'); tries++;
    if (J._codeFor({ pub: key.pub, at, secret, by, nonce }) === shown.code) found = { key, secret };
  }
  assert.ok(found, `a matching key was found (tried ${tries}): six digits alone are no protection`);
  // ... but the key it found is not the one it committed to
  const commit = body(mine.payload).commit;
  assert.throws(() => session.open(`pharos-join-reveal:2:${Buffer.from(JSON.stringify({ v: 2, commit, secret: found.secret })).toString('base64url')}`, { now: NOW }), /committed to/i);
  // nor can it swap in a new request carrying that key: this approval already has its one request
  const swapped = forge(mine.payload, { pub: found.key.pub });
  assert.throws(() => session.receive(swapped, { now: NOW }), /already has a request/i);
  assert.throws(() => J.approve(me, session, { writer: 'me.x', confirmCode: shown.code, now: NOW, roots }), /not revealed/i);
  // playing by the rules, its code is a one-in-a-million guess, and the person sees the miss
  session.open(mine.answer(toMallory).reveal, { now: NOW });
  assert.throws(() => J.approve(me, session, { writer: 'me.x', confirmCode: shown.code, now: NOW, roots }), /code does not match/i);
  assert.equal(grants(me).length, 0, 'nothing was granted');
});

test('4. a request whose key was swapped on the way is caught when the secret is opened, and a replaced request is not answered', () => {
  const { k: root, roots } = ROOT(), me = blank('me'), real = J.startJoin({ now: NOW }), mallory = I.generateKey();
  const s = J.startApproval(root);
  const challenge = s.receive(forge(real.payload, { pub: mallory.pub }), { now: NOW });
  assert.throws(() => s.open(real.answer(challenge).reveal, { now: NOW }), /committed to/i);
  const s2 = J.startApproval(root), other = J.startJoin({ now: NOW });
  assert.throws(() => J.startJoin({ now: NOW }).answer(s2.receive(other.payload, { now: NOW })), /different request/i);
  assert.equal(grants(me).length, 0);
});

test('5. each side takes ONE partner: a second challenge is not answered and a second request is not taken (or the numbers could be ground to match)', () => {
  const { k: root } = ROOT(), j = J.startJoin({ now: NOW }), s = J.startApproval(root);
  const challenge = s.receive(j.payload, { now: NOW });
  const first = j.answer(challenge);
  assert.deepEqual(j.answer(challenge), first, 'the same challenge delivered twice gets the same answer');
  assert.throws(() => j.answer(forge(challenge, { nonce: 'ab'.repeat(16) })), /already answered/i);
  assert.throws(() => j.answer(forge(challenge, { by: 'cd'.repeat(32) })), /already answered/i);
  assert.equal(s.receive(j.payload, { now: NOW }), challenge, 'the same request delivered twice gets the same challenge');
  assert.throws(() => s.receive(J.startJoin({ now: NOW }).payload, { now: NOW }), /already has a request/i);
});

test('6. a changed approver key or challenge shows up as two different codes', () => {
  const { k: root, roots } = ROOT(), me = blank('me');
  for (const change of [{ by: I.generateKey().pub }, { nonce: 'ef'.repeat(16) }]) {
    const j = J.startJoin({ now: NOW }), s = J.startApproval(root);
    const { reveal, code } = j.answer(forge(s.receive(j.payload, { now: NOW }), change));
    assert.notEqual(s.open(reveal, { now: NOW }).code, code);
    assert.throws(() => J.approve(me, s, { writer: 'me.x', confirmCode: code, now: NOW, roots }), /code does not match/i);
  }
  assert.equal(grants(me).length, 0);
});

test('6b. the six digits depend on every input: leave the secret out, say, and the middleman could work the new device\'s code out in advance', () => {
  const base = { pub: 'a1'.repeat(32), at: new Date(NOW).toISOString(), secret: 'b2'.repeat(16), by: 'c3'.repeat(32), nonce: 'd4'.repeat(16) };
  for (const field of Object.keys(base)) {
    const codes = new Set(Array.from({ length: 12 }, (_, i) => J._codeFor({ ...base, [field]: `${base[field]}${i}` })));
    assert.ok(codes.size >= 11, `changing ${field} must change the code`);
  }
});

test('7. a stale or future-dated request is refused, when it arrives and again at approval; its time cannot be rewritten', () => {
  const { k: root, roots } = ROOT(), me = blank('me');
  for (const t of [NOW - 3600000, NOW + 3600000]) assert.throws(() => J.startApproval(root).receive(J.startJoin({ now: t }).payload, { now: NOW }), /expired|not valid now/i);
  const { s, code } = pairUp(root);
  assert.throws(() => J.approve(me, s, { writer: 'me.x', confirmCode: code, now: NOW + 3600000, roots }), /expired|not valid now/i);
  const old = J.startJoin({ now: NOW - 3600000 }), s2 = J.startApproval(root);
  const ch = s2.receive(forge(old.payload, { at: new Date(NOW).toISOString() }), { now: NOW });
  assert.throws(() => s2.open(old.answer(ch).reveal, { now: NOW }), /committed to/i);
});

test('8. a device that may not grant cannot approve, and nothing is written', () => {
  const { k: root, roots } = ROOT(), me = blank('me'), limited = I.generateKey();
  A.grantCap(me, root, { subject: limited.pub, writer: 'me.*', scope: 'space/small/', rights: ['read', 'write', 'grant'] });
  const before = P.entries(me).length, { s, code } = pairUp(limited);
  assert.throws(() => J.approve(me, s, { writer: 'me.tablet', scope: 'space/', rights: ['write'], confirmCode: code, now: NOW, roots }), /not allowed|may not grant/i);
  assert.equal(P.entries(me).length, before);
  assert.ok(J.approve(me, s, { writer: 'me.tablet', scope: 'space/small/x/', rights: ['write'], confirmCode: code, now: NOW, roots }).entry, 'but within its own limits it can');
});

test('9. malformed messages, the old one-message request, and skipping a step are all refused', () => {
  const { k: root, roots } = ROOT(), me = blank('me'), { j, s, challenge, reveal, code } = pairUp(root);
  assert.throws(() => J.approve(me, s, { writer: 'me.x', now: NOW, roots }), /confirm the code/i);
  assert.throws(() => J.approve(me, root, { writer: 'me.x', confirmCode: code, now: NOW, roots }), /startApproval/i, 'a key is not an approval');
  const idle = J.startApproval(root);
  assert.throws(() => idle.open(reveal, { now: NOW }), /no request/i);
  idle.receive(J.startJoin({ now: NOW }).payload, { now: NOW });
  assert.throws(() => J.approve(me, idle, { writer: 'me.x', confirmCode: code, now: NOW, roots }), /not revealed/i);
  for (const bad of [{ pub: 'xyz' }, { commit: 'zz' }, { at: 'never' }]) assert.throws(() => J.inspectJoin(forge(j.payload, bad)), /malformed/i);
  for (const bad of [{ by: 'x' }, { nonce: '00' }, { commit: 5 }]) assert.throws(() => J.startJoin({ now: NOW }).answer(forge(challenge, bad)), /malformed/i);
  assert.throws(() => s.open(forge(reveal, { secret: 'short' }), { now: NOW }), /malformed/i);
  assert.throws(() => J.inspectJoin('not-a-join'), /not a join request/i);
  assert.throws(() => J.inspectJoin('pharos-join:2:@@@'), /not a join request|malformed/i);
  const v1 = `pharos-join:1:${Buffer.from(JSON.stringify({ v: 1, pub: j.key.pub, nonce: '00'.repeat(8), at: new Date(NOW).toISOString() })).toString('base64url')}`;
  assert.throws(() => J.startApproval(root).receive(v1, { now: NOW }), /older version/i);
});

test('10. pairing runs without Node\'s Buffer, so a browser can do it', async () => {
  const pure = await import('../lib/identity-pure.mjs'), saved = globalThis.Buffer;
  let granted;
  try {
    pure.usePure(); globalThis.Buffer = undefined;
    const root = I.generateKey(), me = blank('me'), { s, code } = pairUp(root);
    granted = J.approve(me, s, { writer: 'me.x', scope: 'space/', confirmCode: code, now: NOW, roots: { [root.pub]: true } }).entry;
  } finally { globalThis.Buffer = saved; I.useNode(); }
  assert.ok(granted);
});

// ---- safe copy: three choices, no server baked in -------------------------------------------------------------------
const registry = {
  relay: T.descriptor({ id: 'relay', durable: true, live: true, exposes: ['ip', 'timing', 'size'] }),
  node: T.descriptor({ id: 'node', durable: true, exposes: ['timing'] }),
  folder: T.descriptor({ id: 'folder', durable: true, exposes: [] }),
};

test('11. with nothing configured, "We keep it" is unavailable and says why: no default server exists anywhere', () => {
  const h = blank('me'); const cards = SC.options(h, 'space', registry);
  assert.deepEqual(cards.map((c) => c.id), ['we', 'device', 'own']);
  const we = cards.find((c) => c.id === 'we'); assert.equal(we.available, false); assert.match(we.why, /no default keeper has been configured/i);
  assert.ok(cards.every((c) => !c.locator));
});

test('12. each card resolves to a locator announced in the space, and says what that keeper can see', () => {
  const h = blank('me');
  Loc.announce(h, { scope: 'space', uri: 'relay:wss://relay.example.org', caps: { role: 'default' } });
  Loc.announce(h, { scope: 'space', uri: 'node:home-box', caps: { role: 'device' } });
  Loc.announce(h, { scope: 'space', uri: 'folder:/mnt/mine', caps: { role: 'own' } });
  const cards = SC.options(h, 'space', registry), by = Object.fromEntries(cards.map((c) => [c.id, c]));
  assert.equal(by.we.locator.uri, 'relay:wss://relay.example.org'); assert.equal(by.device.locator.uri, 'node:home-box');
  assert.match(by.we.sees, /when you sync/i); assert.match(by.we.sees, /how big your space is/i); assert.match(by.we.sees, /cannot see what is inside/i);
  assert.match(by.own.sees, /nothing about you/i);
  assert.ok(cards.every((c) => c.available));
});

test('13. choosing an unavailable option is refused; the latest choice wins; an unknown transport is reported, not guessed', () => {
  const h = blank('me');
  assert.throws(() => SC.choose(h, 'space', 'we', registry), /not available/i);
  Loc.announce(h, { scope: 'space', uri: 'folder:/mnt/mine', caps: { role: 'own' } });
  Loc.announce(h, { scope: 'space', uri: 'gopher:hole', caps: { role: 'device' } });
  SC.choose(h, 'space', 'own', registry); assert.equal(SC.chosen(h, 'space').uri, 'folder:/mnt/mine');
  const dev = SC.options(h, 'space', registry).find((c) => c.id === 'device'); assert.equal(dev.available, false); assert.match(dev.why, /unknown transport/i);
});

test('14. no named server, host or operator appears in the library code (a guard for "no server is special")', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib');
  const banned = /hyphae|matrix\.org|nostr\.band|mastodon\.social|synapse/i;
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.mjs')) assert.ok(!banned.test(fs.readFileSync(path.join(dir, f), 'utf8')), `${f} names a specific server`);
});
