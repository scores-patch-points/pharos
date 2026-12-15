// The storage seam: a pharos lives in a store of named append-only byte streams. The folder store is the default and
// is covered by pharos.test.mjs unchanged; these tests hold the memory store to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { open, weave, fold, merge, entries, status, watch, exportAll, migrate, canonical, fsStore, memoryStore, PharosError } from '../lib/pharos.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-seam-'));
const plain = (x) => JSON.parse(JSON.stringify(x));
const note = (h, addr, body) => weave(h, { cell: 'INS·Figure', kind: 'note', addr, body });
const decl = (h) => { weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } }); return h; };

// Deterministic `at`: every new Date() is the next millisecond, so two runs of the same scenario can be byte-identical.
function withClock(fn) {
  const Real = Date; let t = Date.parse('2026-01-01T00:00:00Z');
  globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(t++); } static now() { return t++; } };
  try { return fn(); } finally { globalThis.Date = Real; }
}
// A scenario with two writers, an update, a retraction and a merge-visible causal chain.
function scenario(mk) {
  const a = decl(mk('a')), b = mk('b');
  note(a, 'x', { n: 1 }); const y = note(b, 'y', { n: 2 }); note(a, 'x', { n: 3 });
  weave(a, { cell: 'NUL·Figure', kind: 'retract', addr: 'r:1', body: { why: 'test' }, of: [y.id] });
  note(b, 'z', { n: 4 });
  return { a, b };
}

test('memory store is the folder store: same entries, same ids, same fold, and byte-identical streams', () => {
  const dir = tmp(), mem = memoryStore();
  const f = withClock(() => scenario((w) => open('t', { dir, writer: w })));
  const m = withClock(() => scenario((w) => open('t', { store: mem, writer: w })));
  assert.deepEqual(entries(m.a).map(canonical), entries(f.a).map(canonical));
  assert.deepEqual(plain(fold(m.a)), plain(fold(f.a)));
  assert.deepEqual(status(m.a).writers, status(f.a).writers, 'the same writers in the same (sorted) order');
  const disk = fsStore(dir), dumped = mem.dump();
  assert.deepEqual([...dumped.keys()].sort(), disk.list());
  for (const name of disk.list()) assert.ok(disk.read(name, 0, disk.stat(name).size).equals(dumped.get(name)), `stream ${name} is byte-identical`);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a host can persist a memory pharos from onAppend and rebuild it from those bytes: the same fold, and it keeps growing causally', () => {
  const log = [], m1 = memoryStore({ onAppend: (name, bytes) => log.push([name, bytes]) });
  const { a } = withClock(() => scenario((w) => open('t', { store: m1, writer: w })));
  assert.ok(log.length > 0);
  const fired = []; const m2 = memoryStore({ onAppend: (name) => fired.push(name) });
  for (const [name, bytes] of log) m2.restore(name, bytes);
  assert.deepEqual(fired, [], 'restoring persisted bytes does not fire the hook: they are already persisted');
  const back = open('t', { store: m2, writer: 'a' });
  assert.deepEqual(entries(back).map((e) => e.id), entries(a).map((e) => e.id));
  assert.deepEqual(plain(fold(back)), plain(fold(a)));
  const frontier = status(back).frontier, e = note(back, 'later', { n: 9 });
  assert.deepEqual(e.seen, frontier, 'a weave after a restore sees exactly the restored frontier');
  assert.equal(fired.length, 1, 'and a new weave does fire the hook, once, with the new record');
});

test('a torn tail is reported and later records still read, on the memory store as on disk', () => {
  const m = memoryStore(), h = decl(open('t', { store: m, writer: 'a' }));
  note(h, 'ok', { n: 1 });
  m.append('a.phr', Buffer.from('PHR1\x00\x00\x01\x00abc'));            // a record that claims 256 bytes and stops
  assert.equal(status(h).corrupt, 1, 'the torn tail is reported');
  note(h, 'after', { n: 2 });                                           // the next record lands after the torn bytes
  const addrs = entries(h).filter((e) => e.kind === 'note').map((e) => e.addr).sort();
  assert.deepEqual(addrs, ['after', 'ok']); assert.equal(status(h).corrupt, 1, 'one damaged stretch, reported once, never hiding what follows');
});

test('merge across two memory stores is idempotent and commutative on the set of entries', () => {
  const A = decl(open('t', { store: memoryStore(), writer: 'a' })), B = decl(open('t', { store: memoryStore(), writer: 'b' }));
  note(A, 'p', { n: 1 }); note(B, 'q', { n: 2 }); note(B, 'r', { n: 3 });
  const ab = merge(A, B), ba = merge(B, A);
  assert.ok(ab.added > 0 && ba.added > 0);
  assert.deepEqual(new Set(entries(A).map((e) => e.id)), new Set(entries(B).map((e) => e.id)));
  assert.equal(merge(A, B).added, 0); assert.equal(merge(B, A).added, 0);
});

test('two memory stores with the same stream name never share cached parses', () => {
  const x = decl(open('t', { store: memoryStore(), writer: 'a' })), y = decl(open('t', { store: memoryStore(), writer: 'a' }));
  note(x, 'only-x', { n: 1 }); note(y, 'only-y', { n: 2 });
  assert.deepEqual(entries(x).filter((e) => e.kind === 'note').map((e) => e.addr), ['only-x']);
  assert.deepEqual(entries(y).filter((e) => e.kind === 'note').map((e) => e.addr), ['only-y']);
});

test('a stream that is listed but gone is skipped, not fatal', () => {
  const m = memoryStore(), h = decl(open('t', { store: m, writer: 'a' })); note(h, 'ok', { n: 1 });
  const ghosty = { ...m, list: () => [...m.list(), 'ghost.phr'] };
  const g = open('t', { store: ghosty, writer: 'reader', frame: false });
  assert.ok(entries(g).some((e) => e.addr === 'ok'));
});

test('what needs a folder says so: a memory pharos has no dir, exportAll without an out folder works, migrate is a typed refusal', () => {
  const h = decl(open('t', { store: memoryStore(), writer: 'a' })); note(h, 'ok', { n: 1 });
  assert.equal(h.dir, null); assert.equal(status(h).dir, null);
  assert.equal(exportAll(h).trim().split('\n').length, entries(h).length);
  assert.throws(() => migrate(h), (e) => e instanceof PharosError && e.code === 'NEEDS_DIR');
});

test('watch polls a memory pharos (there is no folder to watch)', () => {
  const h = decl(open('t', { store: memoryStore(), writer: 'a' })), seen = [];
  const w = watch(h, { since: 'beginning' }, (e) => seen.push(e.id));
  assert.equal(w.poll(), entries(h).length);
  note(h, 'new', { n: 1 }); assert.equal(w.poll(), 1); assert.equal(w.poll(), 0); w.stop();
});

test('the default is unchanged: opening with a dir gives a folder store, a file per writer, and the same handle fields', () => {
  const dir = tmp(), h = open('t', { dir, writer: 'w' });
  assert.equal(h.dir, path.resolve(dir)); assert.equal(h.file, path.join(path.resolve(dir), 'w.phr')); assert.ok(fs.existsSync(h.file));
  fs.rmSync(dir, { recursive: true, force: true });
});
