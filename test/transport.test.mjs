// transports: any protocol as a carrier. Behaviour models only (size limits, half-delivery, corruption); no real server is contacted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as C from '../lib/carrier.mjs';
import * as T from '../lib/transport.mjs';
import * as Loc from '../lib/locator.mjs';

let n = 0;
const replica = (writer, frame = true) => {
  const h = P.open('t', { writer, store: P.memoryStore(), frame });
  if (frame) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  return h;
};
const note = (h, addr) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body: { n: n++, pad: 'x'.repeat(40) } });
const notes = (h) => new Set(P.entries(h).filter((e) => e.kind === 'note').map((e) => e.addr));
// a protocol with a hard per-object size limit, like an event or an attachment cap
const limited = (inner, max) => ({ ...inner, putNew(name, bytes) { if (bytes.length > max) { const e = new Error('too large'); e.code = 'M_TOO_LARGE'; throw e; } return inner.putNew(name, bytes); } });

test('1. a protocol with a size limit rejects a segment; the chunking wrapper splits it, hides half-delivered ones, and reassembles verified', async () => {
  const A = replica('alice'), B = replica('bob', false), mem = C.memoryCarrier();
  for (let i = 0; i < 12; i++) note(A, `x:${i}`);
  const raw = limited(mem, 120);
  await assert.rejects(C.publish(A, raw), /too large/);
  const ch = T.chunked(raw, { maxBlob: 120 });
  const { name } = await C.publish(A, ch);
  assert.ok([...mem.files.keys()].length > 3, 'stored as several parts');
  assert.deepEqual(await ch.list(), [name], 'one logical segment');
  // half delivered: drop one part, the segment disappears from view instead of arriving corrupt
  const part = [...mem.files.keys()].find((k) => /\.p0002-/.test(k)); const keep = mem.files.get(part); mem.files.delete(part);
  assert.deepEqual(await ch.list(), []); assert.deepEqual(await ch.incomplete(), [name]);
  mem.files.set(part, keep);
  const r = await C.fetch(B, ch);
  assert.equal(r.bad.length, 0); assert.equal(notes(B).size, 12);
});

test('2. a bridge copies segments between two different carriers, only verified ones, and a repeat copies nothing', async () => {
  const A = replica('alice'), B = replica('bob', false), m1 = C.memoryCarrier(), m2 = C.memoryCarrier();
  note(A, 'a:1'); note(A, 'a:2'); const { name } = await C.publish(A, m1);
  const r1 = await T.bridge(m1, m2); assert.equal(r1.copied, 1);
  assert.equal((await T.bridge(m1, m2)).copied, 0, 'idempotent');
  await C.fetch(B, m2); assert.ok(notes(B).has('a:1'));
  const bad = m1.files.get(name).slice(); bad[bad.length - 6] ^= 1;
  const m3 = C.memoryCarrier(new Map([[name, bad]])), m4 = C.memoryCarrier();
  const r2 = await T.bridge(m3, m4); assert.equal(r2.copied, 0); assert.equal(r2.bad.length, 1, 'a corrupt segment is not propagated');
});

test('3. a room spanning three protocols: members on different carriers converge through one bridge node, and loops are harmless', async () => {
  const matrix = C.memoryCarrier(), ap = C.memoryCarrier(), folder = C.memoryCarrier();
  const A = replica('alice'), B = replica('bob', false), D = replica('dana', false);
  note(A, 'a:1'); await C.publish(A, matrix);
  await T.bridge(matrix, ap); await T.bridge(ap, folder); await T.bridge(folder, matrix); // a ring: echoes everywhere
  await C.fetch(B, ap); note(B, 'b:1'); await C.publish(B, ap);
  await C.fetch(D, folder); await C.fetch(D, ap);
  for (let i = 0; i < 3; i++) { await T.bridge(ap, folder); await T.bridge(folder, matrix); await T.bridge(matrix, ap); }
  await C.fetch(A, matrix); await C.fetch(D, folder);
  assert.deepEqual([...notes(A)].sort(), ['a:1', 'b:1']); assert.deepEqual([...notes(D)].sort(), ['a:1', 'b:1']);
  const sizes = [matrix, ap, folder].map((c) => c.list().length); assert.equal(new Set(sizes).size, 1, 'every carrier holds the same set; no growth from the loop');
});

test('4. a union carrier writes to all, survives one failing, and reads past a corrupt copy', async () => {
  const A = replica('alice'), B = replica('bob', false), good = C.memoryCarrier(), dead = { list: () => { throw new Error('down'); }, get: () => { throw new Error('down'); }, putNew: () => { throw Object.assign(new Error('refused'), { status: 503 }); } };
  note(A, 'u:1');
  const u = T.union([dead, good], { minOk: 1 });
  const { name } = await C.publish(A, u);
  assert.ok(good.files.has(name));
  await assert.rejects(C.publish((note(A, 'u:2'), A), T.union([dead, dead], { minOk: 1 })), /too many carriers|failed/);
  const bad = good.files.get(name).slice(); bad[bad.length - 6] ^= 1;
  const first = C.memoryCarrier(new Map([[name, bad]]));
  const r = await C.fetch(B, T.union([first, good]));
  assert.equal(r.bad.length, 0); assert.ok(notes(B).has('u:1'));
});

test('5. locators are entries: announced, listed live, retracted, newest per uri, unknown schemes skipped by the planner', async () => {
  const h = replica('alice');
  const a = Loc.announce(h, { scope: 'room:1', uri: 'matrix:!abc:server-a.example.org', caps: {} });
  Loc.announce(h, { scope: 'room:1', uri: 'folder:/mnt/drive/pharos' });
  Loc.announce(h, { scope: 'room:1', uri: 'gopher:hole' });
  Loc.announce(h, { scope: 'room:2', uri: 'nostr:wss://relay.example' });
  assert.deepEqual(Loc.locators(h, 'room:1').map((l) => l.uri).sort(), ['folder:/mnt/drive/pharos', 'gopher:hole', 'matrix:!abc:server-a.example.org']);
  P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:loc', of: [a.id], body: { why: 'moved' } });
  assert.ok(!Loc.locators(h, 'room:1').some((l) => l.uri.startsWith('matrix:')));
  const registry = { folder: T.descriptor({ id: 'folder', durable: true }), nostr: T.descriptor({ id: 'nostr', live: true, durable: true }) };
  const p = Loc.plan(Loc.locators(h, 'room:1'), registry, {});
  assert.deepEqual(p.chosen.map((l) => l.uri), ['folder:/mnt/drive/pharos']);
  assert.ok(p.skipped.some((s) => /gopher/.test(s.uri) && /unknown/.test(s.why)));
});

test('6. the planner meets requirements or says exactly what is unmet', async () => {
  const registry = {
    matrix: T.descriptor({ id: 'matrix', live: true, durable: true, exposes: ['ip', 'membership'] }),
    folder: T.descriptor({ id: 'folder', durable: true, exposes: [] }),
    s3: T.descriptor({ id: 's3', durable: true, exposes: ['ip'] }),
  };
  const locs = [{ uri: 'matrix:!a:h' }, { uri: 'folder:/x' }, { uri: 's3:bucket' }];
  const ok = Loc.plan(locs, registry, { minDurable: 2 });
  assert.equal(ok.unmet.length, 0); assert.equal(ok.chosen.length, 3);
  const hide = Loc.plan(locs, registry, { forbidExposes: ['ip'], live: true, minDurable: 2 });
  assert.deepEqual(hide.chosen.map((l) => l.uri), ['folder:/x']);
  assert.ok(hide.unmet.some((m) => /live/.test(m)) && hide.unmet.some((m) => /durable/.test(m)));
  assert.ok(hide.skipped.some((s) => /matrix/.test(s.uri) && /ip/.test(s.why)));
});

test('7. a descriptor is validated: no silent defaults that would make a router lie', () => {
  assert.throws(() => T.descriptor({ id: '' }), /id/);
  assert.throws(() => T.descriptor({ id: 'x', maxBlob: 0 }), /maxBlob/);
  const d = T.descriptor({ id: 'x' });
  assert.deepEqual([d.live, d.durable, d.maxBlob, d.exposes], [false, true, Infinity, []]);
});
