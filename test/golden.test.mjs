// golden vectors: the entry format is frozen. If any of these change, entries written yesterday would no longer verify today:
// a change here is a NEW format version, never an edit. Values were computed once from the implementation and are now fixed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as core from '../lib/core.mjs';
import * as C from '../lib/carrier.mjs';
import * as I from '../lib/identity-node.mjs';
import * as A from '../lib/access.mjs';

const E = { v: 1, cell: 'INS·Figure', kind: 'note', addr: 'golden:1', body: { b: [1, 2, { c: 'é' }], a: null }, of: [], basis: {}, seen: [], by: 'writer', at: '2026-01-01T00:00:00.000Z' };
const ID = '27ffc2c51d5aecb835bccaa69873e7c6703142e45d2e725049cbd7cf0f43acde';
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');

test('entry id: sha-256 of the canonical JSON, with sorted keys and no id field', () => { assert.equal(P.entryId(E), ID); });
test('canonical JSON of a full entry is byte-for-byte fixed', () => {
  assert.equal(P.canonical({ ...E, id: ID }), '{"addr":"golden:1","at":"2026-01-01T00:00:00.000Z","basis":{},"body":{"a":null,"b":[1,2,{"c":"é"}]},"by":"writer","cell":"INS·Figure","id":"' + ID + '","kind":"note","of":[],"seen":[],"v":1}');
});
test('the binary record is byte-for-byte fixed (magic, length, payload, checksum)', () => {
  const rec = hex(core.recordBytes([{ ...E, id: ID }]));
  assert.ok(rec.startsWith('50485231'), 'PHR1 magic');
  assert.equal(C.hash8(core.recordBytes([{ ...E, id: ID }])), 'ff57d849');
  assert.equal(parseInt(rec.slice(8, 16), 16), 0xcd, 'the length field');
  assert.equal(rec.length / 2, 4 + 4 + 0xcd + 4, 'magic + length + payload + checksum');
});
test('Ed25519 from a fixed seed gives a fixed public key; signing is deterministic and verifies', () => {
  const k = I.keyFromSeed('00'.repeat(32));
  assert.equal(k.pub, '3b6a27bcceb6a42d62a3a8d02a6f0d73653215771de243a63ac048a18b59da29');
  const m = new TextEncoder().encode('pharos-sig/1\nlog\nid1'); const s = I.signBytes(k.priv, m);
  assert.equal(s, I.signBytes(k.priv, m)); assert.ok(I.verifyBytes(k.pub, m, s)); assert.ok(!I.verifyBytes(k.pub, new TextEncoder().encode('x'), s));
});
test('signature bytes are fixed, and the Node and browser providers produce the same ones', async () => {
  const pure = (await import('../lib/identity-pure.mjs')).provider;
  const m = new TextEncoder().encode('pharos-sig/1\nlog\nid1');
  const SIG = '99f9a6ba489124cbbecde78eff2d5728dc6f99abf9fdaa269657ee80228c975716a27b6b1b1c038ed62b8d388f32887c07d57f1b73549b94f6ecb048ff935b00';
  for (const [name, p] of [['node', I.provider], ['browser', pure]]) {
    const k = p.fromSeed('00'.repeat(32));
    assert.equal(k.pub, '3b6a27bcceb6a42d62a3a8d02a6f0d73653215771de243a63ac048a18b59da29', `${name}: public key`);
    assert.equal(p.sign(k.priv, m), SIG, `${name}: signature`);
    assert.equal(p.verify(k.pub, m, SIG), true, `${name}: verifies`);
  }
});
test('the signed message formats are frozen strings (a change breaks every existing signature)', () => {
  const h = P.open('golden-log', { writer: 'w', store: P.memoryStore() });
  const k = I.keyFromSeed('11'.repeat(32));
  const cap = A.grantCap(h, k, { subject: 'ab'.repeat(32), writer: 'w', scope: ['x/', 'a/'], rights: ['write', 'read'], from: null, until: '2030-01-01T00:00:00.000Z' });
  const expected = new TextEncoder().encode(`pharos-cap/1\ngolden-log\n${'ab'.repeat(32)}\nw\na/,x/\nread,write\n\n2030-01-01T00:00:00.000Z`);
  assert.ok(I.verifyBytes(k.pub, expected, cap.body.sig), 'capability signature covers exactly this message');
  const e = P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:q', body: { name: 'q', cell: 'INS·Figure' } });
  I.signIds(h, k, [e.id]); const sig = P.entries(h).find((x) => x.kind === 'signature');
  assert.ok(I.verifyBytes(k.pub, new TextEncoder().encode(`pharos-sig/1\ngolden-log\n${e.id}`), sig.body.sig), 'entry signature covers exactly this message');
});
test('the version field is 1 on every entry written today', () => {
  const h = P.open('v', { writer: 'w', store: P.memoryStore() });
  assert.ok(P.entries(h).every((e) => e.v === 1));
});
