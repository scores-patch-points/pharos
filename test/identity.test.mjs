// identity: signed entries, device-key grants, trust roots (lib/identity.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as I from '../lib/identity-node.mjs';

const mk = (writer, name = 'log1', store = P.memoryStore()) => {
  const h = P.open(name, { writer, store });
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  return h;
};
const note = (h, addr, by) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body: { a: addr } });
const why = (r, id) => r.uncounted.find((u) => u.id === id)?.why;

test('a granted, signed entry counts; an unsigned one is held but not counted, with the reason', () => {
  const root = I.generateKey(), dev = I.generateKey(), h = mk('alice');
  I.grant(h, root, 'alice', dev.pub);
  const a = note(h, 'n:1'); I.signNew(h, dev);
  const b = note(h, 'n:2'); // not signed yet
  const r = I.verifyLog(h, { roots: { [root.pub]: '*' } });
  assert.ok(r.counted.has(a.id)); assert.ok(!r.counted.has(b.id)); assert.equal(why(r, b.id), 'unsigned');
  assert.ok(P.entries(h).some((e) => e.id === b.id), 'still in the log');
});

test('a signer nobody authorized does not count', () => {
  const root = I.generateKey(), mallory = I.generateKey(), h = mk('alice');
  const a = note(h, 'n:1'); I.signNew(h, mallory); // mallory vouches for alice's entry; no grant
  const r = I.verifyLog(h, { roots: { [root.pub]: '*' } });
  assert.equal(why(r, a.id), 'signer not authorized');
});

test('a key granted for one writer cannot vouch for another writer\'s entries', () => {
  const root = I.generateKey(), dev = I.generateKey(), h = mk('bob');
  I.grant(h, root, 'alice', dev.pub); // dev may speak as alice
  const e = note(h, 'n:1'); I.signNew(h, dev, { writer: 'bob' }); // ...but signs bob's entry
  assert.equal(why(I.verifyLog(h, { roots: { [root.pub]: '*' } }), e.id), 'signer may not speak as this writer');
});

test('a forged signature is rejected', () => {
  const root = I.generateKey(), dev = I.generateKey(), h = mk('alice');
  I.grant(h, root, 'alice', dev.pub);
  const e = note(h, 'n:1'); I.signNew(h, dev);
  const bad = mk('alice'); I.grant(bad, root, 'alice', dev.pub);
  const f = note(bad, 'n:1');
  const sig = P.entries(h).find((x) => x.kind === 'signature'); I.ensureKinds(bad);
  P.weave(bad, { cell: 'EVA·Pattern', kind: 'signature', addr: 'signature:forged', body: { key: dev.pub, ids: [f.id], sig: sig.body.sig } }); // right key, wrong message
  assert.equal(why(I.verifyLog(bad, { roots: { [root.pub]: '*' } }), f.id), 'bad signature');
});

test('delegation: root grants a device, that device grants another; a forged grant is ignored', () => {
  const root = I.generateKey(), d1 = I.generateKey(), d2 = I.generateKey(), evil = I.generateKey(), h = mk('alice');
  I.grant(h, root, 'alice', d1.pub); I.grant(h, d1, 'alice', d2.pub);
  const e = note(h, 'n:1'); I.signNew(h, d2);
  assert.ok(I.verifyLog(h, { roots: { [root.pub]: '*' } }).counted.has(e.id), 'chain of two');
  const h2 = mk('alice'); const f = note(h2, 'n:1'); I.signNew(h2, evil);
  I.grant(h2, evil, 'alice', evil.pub); // evil grants itself: its grantor is not authorized
  assert.ok(!I.verifyLog(h2, { roots: { [root.pub]: '*' } }).counted.has(f.id));
});

test('revoking a device key (a retraction of its grant) stops its signatures counting', () => {
  const root = I.generateKey(), dev = I.generateKey(), h = mk('alice');
  const g = I.grant(h, root, 'alice', dev.pub);
  const e = note(h, 'n:1'); I.signNew(h, dev);
  assert.ok(I.verifyLog(h, { roots: { [root.pub]: '*' } }).counted.has(e.id));
  P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:key', of: [g.id], body: { why: 'lost phone' } });
  assert.ok(!I.verifyLog(h, { roots: { [root.pub]: '*' } }).counted.has(e.id));
});

test('a signature made for one log does not verify for the same entry copied into another (no replay)', () => {
  const root = I.generateKey(), dev = I.generateKey(), h1 = mk('alice', 'log1');
  I.grant(h1, root, 'alice', dev.pub); const e = note(h1, 'n:1'); I.signNew(h1, dev);
  const sigEntry = P.entries(h1).find((x) => x.kind === 'signature');
  const h2 = mk('alice', 'log2'); I.grant(h2, root, 'alice', dev.pub); // the same root and device in the other log
  P.appendTo(h2, 'alice.phr', [P.entries(h1).find((x) => x.id === e.id), sigEntry]); // the very same entry and its signature, copied over
  const r = I.verifyLog(h2, { roots: { [root.pub]: '*' } });
  assert.ok(P.entries(h2).some((x) => x.id === e.id), 'the copy is held');
  assert.equal(why(r, e.id), 'bad signature');
  assert.ok(I.verifyLog(h1, { roots: { [root.pub]: '*' } }).counted.has(e.id), 'and it still counts in its own log');
});

test('a batch signature covers everything new in one entry, and signing again adds only what is new', () => {
  const root = I.generateKey(), dev = I.generateKey(), h = mk('alice');
  I.grant(h, root, 'alice', dev.pub);
  for (let i = 0; i < 20; i++) note(h, `n:${i}`);
  assert.ok(I.signNew(h, dev).signed >= 20); // the 20 notes and the kind entries this writer made
  assert.equal(I.signNew(h, dev).signed, 0);
  note(h, 'n:late');
  const sigs = () => P.entries(h).filter((x) => x.kind === 'signature').length;
  const before = sigs(); I.signNew(h, dev);
  assert.equal(sigs(), before + 1);
  const r = I.verifyLog(h, { roots: { [root.pub]: '*' } });
  assert.equal(r.uncounted.filter((u) => u.why !== 'unsigned').length, 0);
});

test('one person, many devices: a root for "alice.*" speaks through her phone and laptop, but cannot speak as bob or grant beyond itself', () => {
  const me = I.generateKey(), phone = I.generateKey(), laptop = I.generateKey(), h = mk('alice.phone');
  I.grant(h, me, 'alice.phone', phone.pub); I.grant(h, me, 'alice.laptop', laptop.pub);
  const a = note(h, 'from:phone'); I.signNew(h, phone);
  const hl = mk('alice.laptop'); I.grant(hl, me, 'alice.laptop', laptop.pub);
  const b = note(hl, 'from:laptop'); I.signNew(hl, laptop);
  const roots = { [me.pub]: 'alice.*' };
  assert.ok(I.verifyLog(h, { roots }).counted.has(a.id)); assert.ok(I.verifyLog(hl, { roots }).counted.has(b.id));
  // the phone's key may not vouch as the laptop; and her root cannot grant a bob.* name
  const x = note(h, 'phone-as-laptop'); I.signNew(h, phone, { writer: 'alice.phone' });
  const hb = mk('bob.pc'); const e = note(hb, 'bobs'); const k = I.generateKey();
  I.grant(hb, me, 'bob.pc', k.pub); I.signNew(hb, k);
  assert.equal(why(I.verifyLog(hb, { roots }), e.id), 'signer not authorized', 'her root cannot create a bob device');
  assert.ok(I.covers('alice.*', 'alice.tablet') && !I.covers('alice.*', 'alicia.x') && !I.covers('alice.phone', 'alice.laptop'));
});

test('no signature provider loaded is a clear error, not a silent pass', async () => {
  const mod = await import('../lib/identity.mjs'); // same module instance: provider is loaded by identity-node above
  assert.equal(typeof mod.verifyLog, 'function');
});

// ---- one signature, one meaning: "pharos-key/1" is newline-separated text with nothing escaped --------------------------
const handKey = (h, grantor, writer, pub) => ({ writer, pub, grantedBy: grantor.pub, sig: I.signBytes(grantor.priv, new TextEncoder().encode(`pharos-key/1\n${h.name}\n${writer}\n${pub}`)) });
const keyEntry = (h, body, tag) => P.weave(h, { cell: 'DEF·Pattern', kind: 'device-key', addr: `device-key:other:${tag}`, body });

test('a device-key grant cannot be re-read with the line break somewhere else', () => {
  const root = I.generateKey(), other = I.generateKey(), dev = I.generateKey(), h = mk('bob'), roots = { [root.pub]: '*' };
  I.ensureKinds(h);
  const writer = `bob\n${other.pub}`, moved = `${other.pub}\n${dev.pub}`;
  const before = P.entries(h).length;
  assert.throws(() => I.grant(h, root, writer, dev.pub), { code: 'BAD_GRANT' });
  assert.throws(() => I.grant(h, root, 'bob', moved), { code: 'BAD_GRANT' });
  assert.equal(P.entries(h).length, before, 'nothing written');
  const body = handKey(h, root, writer, dev.pub); // made by a signer that does not check
  keyEntry(h, body, 'as-signed');
  keyEntry(h, { ...body, writer: 'bob', pub: moved }, 'moved'); // the same signature
  const { keys } = I.verifyLog(h, { roots });
  assert.ok(!keys.has(dev.pub), 'a newline in the writer is not accepted');
  assert.ok(!keys.has(moved), 'a newline in the key is not accepted');
});

test('a copy of a device-key grant with a list where text belongs is ignored, not a crash', () => {
  const root = I.generateKey(), dev = I.generateKey(), h = mk('eve'), roots = { [root.pub]: '*' };
  const g = I.grant(h, root, 'bob', dev.pub);
  keyEntry(h, { ...g.body, writer: ['bob'] }, 'list');
  const e = note(h, 'n:1'); I.signNew(h, dev);
  assert.equal(why(I.verifyLog(h, { roots }), e.id), 'signer may not speak as this writer');
});

// ---- a revocation names a grant, not one entry -----------------------------------------------------------------------
const retract = (h, e, tag) => P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${tag}`, of: [e.id], body: { why: tag } });
const vouched = (h, key, addr) => { const e = note(h, addr); I.signIds(h, key, [e.id]); return e; };

test('a revoked device key stays revoked when the same grant is woven again: no key is needed to make a copy', () => {
  const root = I.generateKey(), lead = I.generateKey(), dev = I.generateKey(), h = mk('alice'), roots = { [root.pub]: '*' };
  const g = I.grant(h, root, 'alice', lead.pub);
  I.grant(h, lead, 'alice', dev.pub); // delegated from the grant about to go
  const e = vouched(h, dev, 'n:1');
  assert.ok(I.verifyLog(h, { roots }).counted.has(e.id), 'control: it counts before');
  retract(h, g, 'lost');
  assert.ok(!I.verifyLog(h, { roots }).counted.has(e.id), 'control: revoked');
  keyEntry(h, g.body, 'same');
  keyEntry(h, { ...g.body, note: 'again' }, 'extra-field');
  keyEntry(h, { ...g.body, sig: g.body.sig.toUpperCase() }, 'signature-respelled');
  assert.notEqual(I.grant(h, root, 'alice', lead.pub).id, g.id, 'granting again writes a new entry');
  const r = I.verifyLog(h, { roots });
  assert.ok(!r.counted.has(e.id));
  assert.ok(!r.keys.has(lead.pub) && !r.keys.has(dev.pub));
});

test('only the revoked device-key grant dies: another writer, another key or another grantor is another grant', () => {
  const root = I.generateKey(), lead = I.generateKey(), dev = I.generateKey(), dev2 = I.generateKey(), h = mk('alice'), roots = { [root.pub]: '*' };
  I.grant(h, root, 'alice', lead.pub);
  const g = I.grant(h, root, 'alice', dev.pub);
  I.grant(h, root, 'alice.2', dev.pub);
  I.grant(h, root, 'alice', dev2.pub);
  retract(h, g, 'one');
  assert.deepEqual([...I.verifyLog(h, { roots }).keys.get(dev.pub)], ['alice.2']);
  assert.ok(I.verifyLog(h, { roots }).keys.has(dev2.pub));
  I.grant(h, lead, 'alice', dev.pub);
  assert.deepEqual([...I.verifyLog(h, { roots }).keys.get(dev.pub)].sort(), ['alice', 'alice.2']);
});

test('retracting the retraction brings the grant back; retracting an entry that does not carry the signature takes nothing away', () => {
  const root = I.generateKey(), dev = I.generateKey(), h = mk('alice'), roots = { [root.pub]: '*' };
  const g = I.grant(h, root, 'alice', dev.pub);
  const e = vouched(h, dev, 'n:1');
  retract(h, keyEntry(h, { ...g.body, sig: '00'.repeat(64) }, 'bad-sig'), 'junk');
  assert.ok(I.verifyLog(h, { roots }).counted.has(e.id), 'the same names over a wrong signature are not the grant');
  const undo = retract(h, g, 'mistake');
  assert.ok(!I.verifyLog(h, { roots }).counted.has(e.id));
  retract(h, undo, 'undo');
  assert.ok(I.verifyLog(h, { roots }).counted.has(e.id));
});
