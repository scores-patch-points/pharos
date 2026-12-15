// recovery: a recovery key you save, and helpers who can rebuild it together (N of M); nothing secret ever enters the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as I from '../lib/identity-node.mjs';
import * as A from '../lib/access.mjs';
import * as R from '../lib/recovery.mjs';
import * as core from '../lib/core.mjs';

const F = P.open('space', { writer: 'founder', store: P.memoryStore() });
P.weave(F, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
I.ensureKinds(F); A.ensureKinds(F); R.ensureKinds(F);
const SCHEMA = P.entries(F);
const blank = (writer) => { const h = P.open('space', { writer, store: P.memoryStore(), frame: false }); P.appendTo(h, `${writer}.phr`, SCHEMA); return h; };
const say = (h, addr) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body: { a: addr } });

test('1. a recovery key round-trips, tolerates case and look-alike characters, and rejects typos and wrong lengths', () => {
  const k = I.generateKey(), seed = k.priv.slice(0, 64), s = R.formatRecoveryKey(seed);
  assert.match(s, /^[0-9A-Z]{4}(-[0-9A-Z]{4})+$/);
  assert.equal(R.parseRecoveryKey(s), seed);
  assert.equal(R.parseRecoveryKey(s.toLowerCase().replace(/-/g, ' ')), seed, 'case and separators do not matter');
  const confusable = s.replace(/0/g, 'O').replace(/1/g, 'I'); assert.equal(R.parseRecoveryKey(confusable), seed, 'O for 0 and I for 1 read as intended');
  const typo = s.slice(0, 6) + (s[6] === 'A' ? 'B' : 'A') + s.slice(7); assert.throws(() => R.parseRecoveryKey(typo), /typo|checksum/i);
  assert.throws(() => R.parseRecoveryKey(s.slice(0, -5)), /length|checksum|incomplete/i);
});

test('2. N-of-M shares: any N rebuild the secret, fewer do not, mixed or tampered sets are refused', () => {
  const seed = I.generateKey().priv.slice(0, 64), shares = R.split(seed, { threshold: 2, shares: 4 });
  assert.equal(shares.length, 4);
  for (const pair of [[0, 1], [1, 3], [0, 3], [2, 3]]) assert.equal(R.combine(pair.map((i) => shares[i])), seed);
  assert.equal(R.combine([shares[0], shares[1], shares[2]]), seed, 'extra shares are fine');
  assert.throws(() => R.combine([shares[0]]), /need 2|not enough/i);
  const other = R.split(I.generateKey().priv.slice(0, 64), { threshold: 2, shares: 4 });
  assert.throws(() => R.combine([shares[0], other[1]]), /different|mixed|do not belong/i);
  const bad = shares[1].replace(/:[0-9a-f]{2}([0-9a-f]*):/, (m, rest) => `:${(parseInt(m.slice(1, 3), 16) ^ 1).toString(16).padStart(2, '0')}${rest}:`);
  assert.throws(() => R.combine([shares[0], bad]), /checksum/i, 'a mistyped share is caught by its own checksum');
  // a deliberate forgery recomputes the checksum (it is not authentication): the rebuilt key's id still gives it away
  const parts = shares[1].split(':'); parts[4] = parts[4].replace(/^../, (x) => (parseInt(x, 16) ^ 1).toString(16).padStart(2, '0'));
  const body = parts.slice(0, 6).join(':'); const sum = [...core.sha256(new TextEncoder().encode(body)).slice(0, 2)].map((b) => b.toString(16).padStart(2, '0')).join('');
  assert.throws(() => R.combine([shares[0], `${body}:${sum}`]), /do not rebuild a matching key/i);
  assert.throws(() => R.combine([shares[0], shares[0]]), /duplicate|need 2|not enough/i);
});

test('3. one share alone tells nothing: it differs from the secret and from the next split of the same secret', () => {
  const seed = I.generateKey().priv.slice(0, 64), a = R.split(seed, { threshold: 2, shares: 3 }), b = R.split(seed, { threshold: 2, shares: 3 });
  assert.ok(!a[0].includes(seed)); assert.notEqual(a[0], b[0], 'fresh randomness each time');
});

test('4. lost every device: the recovery key restores the root, the new device is admitted, the lost devices are revoked', () => {
  const root = I.generateKey(), roots = { [root.pub]: true }, oldDev = I.generateKey(), h = blank('me');
  const cap = A.grantCap(h, root, { subject: oldDev.pub, writer: 'me', scope: '*', rights: ['read', 'write'] });
  const setup = R.setup(h, root, { threshold: 2, helpers: ['ann', 'ben', 'cy'] });
  const before = say(h, 'n:before'); I.signNew(h, oldDev);
  // ... every device is lost; only the saved key remains
  const fresh = I.generateKey(), restored = R.recover(h, { recoveryKey: setup.recoveryKey });
  assert.equal(restored.pub, root.pub);
  const grant = R.admitNewDevice(h, restored, { subject: fresh.pub, writer: 'me2' });
  R.revokeDevices(h, restored, [oldDev.pub]);
  const after = say(h, 'n:after'); I.signNew(h, oldDev);
  const nowAfter = P.open('space', { writer: 'me2', store: P.memoryStore(), frame: false }); P.appendTo(nowAfter, 'me2.phr', P.entries(h));
  const mine = P.weave(nowAfter, { cell: 'INS·Figure', kind: 'note', addr: 'n:new', body: {} }); I.signNew(nowAfter, fresh); P.appendTo(h, 'me2.phr', P.entries(nowAfter));
  const r = A.verifyAccess(h, { roots });
  assert.ok(r.counted.has(mine.id), 'the new device counts'); assert.ok(!r.counted.has(after.id), 'the lost device no longer counts');
  assert.ok(grant && cap && before);
});

test('5. helpers can do it too, and a wrong key or too few helpers is refused with a clear message', () => {
  const root = I.generateKey(), h = blank('me'), setup = R.setup(h, root, { threshold: 2, helpers: ['ann', 'ben', 'cy'] });
  assert.equal(R.recover(h, { shares: [setup.shares.ann, setup.shares.cy] }).pub, root.pub);
  assert.throws(() => R.recover(h, { shares: [setup.shares.ann] }), /need 2|not enough/i);
  const stranger = R.formatRecoveryKey(I.generateKey().priv.slice(0, 64));
  assert.throws(() => R.recover(h, { recoveryKey: stranger }), /not this space|does not match/i);
});

test('6. nothing secret is ever written to the log: the recovery entry holds the threshold, helper names and key ids only', () => {
  const root = I.generateKey(), h = blank('me'), setup = R.setup(h, root, { threshold: 2, helpers: ['ann', 'ben'] });
  const e = P.entries(h).find((x) => x.kind === 'recovery'); const blob = JSON.stringify(P.entries(h));
  assert.deepEqual([e.body.threshold, e.body.helpers, e.body.root], [2, ['ann', 'ben'], root.pub]);
  for (const secret of [root.priv.slice(0, 64), setup.recoveryKey, ...Object.values(setup.shares)]) assert.ok(!blob.includes(secret), 'secret absent from every entry');
  assert.throws(() => R.setup(h, root, { threshold: 3, helpers: ['a', 'b'] }), /threshold/i);
});

test('7. without any recovery set up, recovery says so plainly: nobody can reset it', () => {
  const h = blank('me');
  assert.throws(() => R.recover(h, { recoveryKey: R.formatRecoveryKey(I.generateKey().priv.slice(0, 64)) }), /no recovery|cannot be recovered|not set up/i);
});

test('revoking lost devices keeps out what they had revoked, unless they are said to have been misused', () => {
  for (const [how, back] of [[undefined, false], [{ undo: true }, true]]) {
    const root = I.generateKey(), roots = { [root.pub]: true }, lost = I.generateKey(), gone = I.generateKey(), h = blank('me');
    A.grantCap(h, root, { subject: lost.pub, writer: 'me', scope: '*', rights: ['read', 'write', 'grant'] });
    const g = A.grantCap(h, root, { subject: gone.pub, writer: 'me', scope: '*', rights: ['read', 'write'] });
    A.revoke(h, lost, g.id, 'removed from the lost device', { roots });
    R.revokeDevices(h, root, [lost.pub], how);
    assert.equal(A.canRead(h, gone.pub, 'n:a', { roots }), back, how ? 'undone' : 'kept out');
    assert.equal(A.canRead(h, lost.pub, 'n:a', { roots }), false);
  }
});
