// end to end: lose everything, get the space back from nothing but a carrier and the recovery key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as C from '../lib/carrier.mjs';
import * as T from '../lib/transport.mjs';
import * as I from '../lib/identity-node.mjs';
import * as A from '../lib/access.mjs';
import * as R from '../lib/recovery.mjs';
import * as D from '../lib/durability.mjs';
import { gate } from '../lib/bridge-gate.mjs';

const note = (h, addr) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body: { a: addr } });

test('a space survives losing every device: carriers + recovery key restore it, the lost device is shut out, a bridge with a gate stays correct', async () => {
  const root = I.generateKey(), dev = I.generateKey(), roots = { [root.pub]: true };
  const carA = C.memoryCarrier(), carB = C.memoryCarrier();
  // --- life: one owner, one device, some work, two safe copies, recovery set up
  const me = P.open('space', { writer: 'me', store: P.memoryStore() });
  P.weave(me, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  I.ensureKinds(me); A.ensureKinds(me); R.ensureKinds(me);
  A.grantCap(me, root, { subject: dev.pub, writer: 'me', scope: '*', rights: ['read', 'write', 'grant'] });
  const made = ['n:1', 'n:2', 'n:3'].map((a) => note(me, a));
  const setup = R.setup(me, root, { threshold: 2, helpers: ['ann', 'ben'] });
  I.signNew(me, dev); I.signIds(me, root, P.entries(me).filter((e) => e.kind === 'recovery').map((e) => e.id));
  await D.publishAll(me, [carA, carB]);
  assert.equal((await D.canWipe(me, [carA, carB])).ok, true, 'safe to lose this device: everything is on two other places');
  // --- disaster: every device gone. A fresh replica, nothing local.
  const fresh = P.open('space', { writer: 'me2', store: P.memoryStore(), frame: false });
  const r = await C.fetch(fresh, T.union([carA, carB]), { writers: ['me'] });
  assert.equal(r.bad.length, 0); assert.deepEqual(r.gaps, []);
  assert.equal(P.entries(fresh).filter((e) => e.kind === 'note').length, 3, 'all the work came back');
  // --- recovery: the saved key restores the root, which admits a new device and shuts out the lost one
  const restored = R.recover(fresh, { recoveryKey: setup.recoveryKey });
  assert.equal(restored.pub, root.pub);
  const dev2 = I.generateKey();
  R.admitNewDevice(fresh, restored, { subject: dev2.pub, writer: 'me2' });
  R.revokeDevices(fresh, restored, [dev.pub]);
  const v = A.verifyAccess(fresh, { roots });
  // revocation here is strict (no time cut yet): the old work was signed by the now-revoked device key, so it stops counting until the owner re-vouches
  for (const m of made) assert.ok(!v.counted.has(m.id), 'old work signed only by a revoked key does not count by itself');
  // re-vouching with the restored root is the owner's decision
  I.signIds(fresh, restored, made.map((m) => m.id));
  const v2 = A.verifyAccess(fresh, { roots });
  for (const m of made) assert.ok(v2.counted.has(m.id), 'the owner re-vouched for the old work with the restored root');
  const later = note(fresh, 'n:after-recovery'); I.signNew(fresh, dev2);
  assert.ok(A.verifyAccess(fresh, { roots }).counted.has(later.id), 'the new device works');
  // --- the lost device, found by a thief, writes something: it does not count
  const thief = P.open('space', { writer: 'me', store: P.memoryStore(), frame: false }); P.appendTo(thief, 'me.phr', P.entries(fresh));
  const evil = note(thief, 'n:evil'); I.signNew(thief, dev);
  P.appendTo(fresh, 'thief.phr', P.entries(thief));
  assert.ok(!A.verifyAccess(fresh, { roots }).counted.has(evil.id));
  // --- a gated bridge from the recovered replica's carrier does not carry the thief's entry across
  const out = C.memoryCarrier(), ctx = P.open('space', { writer: 'bridge', store: P.memoryStore() });
  const back = C.memoryCarrier(); await C.publish(thief, back);
  const g = await T.bridge(back, out, { admit: gate(fresh, { roots }) });
  assert.equal(g.copied, 0); assert.equal(g.rejected.length, 1, 'the revoked device\'s segment is refused');
  assert.equal(out.list().length, 0); void ctx;
});
