// browser store: a pharos store encrypted at rest, over any persistence backend (IndexedDB in a browser; memory here, with faults).
// Everything defaults to encrypted: there is no plaintext mode to test, only proof that none leaks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import * as B from '../lib/browser-store.mjs';

const enc = new TextEncoder();
const SECRET = 'the-secret-answer-42';
let n = 0;
const open = async (backend, opts = {}) => B.openBrowserStore({ name: 'space', backend, ...opts });
const mkLog = (store, writer) => { const h = P.open('space', { writer, store }); if (!P.entries(h).some((e) => e.kind === 'kind' && e.body?.name === 'note')) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } }); return h; };
const say = (h, t) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: `n:${n++}`, body: { t } });
const texts = (h) => P.entries(h).filter((e) => e.kind === 'note').map((e) => e.body.t);
const allBytes = (b) => { const parts = []; for (const s of b.streamsSync()) for (const c of b.chunksSync(s)) parts.push(c.record.ct, c.record.iv); return Buffer.concat(parts.map((x) => Buffer.from(x))); };

test('1. data survives a reload: open, write, flush, reopen on the same backend, and the log is identical', async () => {
  const backend = B.memoryBackend();
  let s = await open(backend); let h = mkLog(s, 'me.t1'); say(h, 'one'); say(h, 'two'); await s.flush();
  const before = P.entries(h).map((e) => e.id);
  s = await open(backend); h = P.open('space', { writer: 'me.t1', store: s, frame: false });
  assert.deepEqual(P.entries(h).map((e) => e.id), before); assert.deepEqual(texts(h), ['one', 'two']);
});

test('2. encrypted by default, with no setup: nothing readable is in the backend, not the text, not the structure', async () => {
  const backend = B.memoryBackend(); const s = await open(backend); const h = mkLog(s, 'me.t1'); say(h, SECRET); await s.flush();
  const raw = allBytes(backend).toString('latin1') + JSON.stringify(backend.metaSync(), (k, v) => (v instanceof Uint8Array ? '' : v));
  for (const needle of [SECRET, 'note', 'PHR1', 'frame', 'me.t1', 'kind']) assert.ok(!raw.includes(needle), `"${needle}" must not appear in what is persisted`);
  assert.ok(backend.streamsSync().every((x) => /^[0-9a-f]{32}$/.test(x)), 'stream names are opaque ids, so even writer names are not stored in the clear');
});

test('3. a wrong passphrase is refused; the right one opens; a passphrase store will not open without one', async () => {
  const backend = B.memoryBackend(); let s = await open(backend, { passphrase: 'correct horse', iterations: 1000 });
  const h = mkLog(s, 'me.t1'); say(h, SECRET); await s.flush();
  await assert.rejects(open(backend), /needs a passphrase/i);
  await assert.rejects(open(backend, { passphrase: 'wrong', iterations: 1000 }), /wrong passphrase/i);
  s = await open(backend, { passphrase: 'correct horse', iterations: 1000 });
  assert.deepEqual(texts(P.open('space', { writer: 'me.t1', store: s, frame: false })), [SECRET]);
});

test('4. a tampered chunk is skipped and reported, never trusted, and never crashes the open', async () => {
  const backend = B.memoryBackend(); let s = await open(backend); const h = mkLog(s, 'me.t1'); say(h, 'keep'); await s.flush(); say(h, 'victim'); await s.flush();
  const chunk = backend.chunksSync(backend.streamsSync()[0]).at(-1); chunk.record.ct[3] ^= 1;
  s = await open(backend); const r = s.report();
  assert.equal(r.damaged.length, 1); assert.match(r.damaged[0].why, /decrypt|tamper/i);
  const h2 = P.open('space', { writer: 'me.t1', store: s, frame: false });
  assert.ok(texts(h2).includes('keep') && !texts(h2).includes('victim'));
});

test('5. chunks cannot be swapped between positions or streams: each is bound to its stream and sequence number', async () => {
  const backend = B.memoryBackend(); let s = await open(backend); const a = mkLog(s, 'me.a'); say(a, 'A1'); await s.flush(); say(a, 'A2'); await s.flush();
  const [first, second] = backend.chunksSync(backend.streamsSync()[0]);
  const keep = second.record; second.record = first.record; // move chunk 1's bytes to position 2
  s = await open(backend); assert.ok(s.report().damaged.length >= 1, 'a chunk moved to another position fails to decrypt');
  second.record = keep;
});

test('6. a failed write is never silent: it stays counted as unpersisted with the real error, stays in memory, and a later flush saves it', async () => {
  const backend = B.memoryBackend(); const s = await open(backend); const h = mkLog(s, 'me.t1'); await s.flush();
  backend.failNextPut(new Error('quota exceeded'), 100);       // a persistent failure
  say(h, 'important');
  await new Promise((r) => setTimeout(r, 30));                 // the background saves run and fail
  assert.ok(s.report().unpersisted > 0, 'the page can tell the person it is NOT saved yet');
  assert.match(s.report().lastError, /quota exceeded/);
  assert.deepEqual(texts(h), ['important'], 'still in memory, not lost');
  backend.failNextPut(null, 0);                                // the problem clears
  await s.flush(); assert.equal(s.report().unpersisted, 0); assert.equal(s.report().lastError, null); s.close();
  const s2 = await open(backend); assert.deepEqual(texts(P.open('space', { writer: 'me.t1', store: s2, frame: false })), ['important']);
});

test('6b. an explicit flush rejects with the real error when saving fails', async () => {
  const backend = B.memoryBackend(); const s = await open(backend); const h = mkLog(s, 'me.t1'); await s.flush();
  backend.failNextPut(new Error('disk full'), 2); say(h, 'x');
  await assert.rejects(s.flush(), /disk full/); assert.ok(s.report().unpersisted > 0);
  await s.flush(); assert.equal(s.report().unpersisted, 0);
});

test('7. a crash before flush loses at most what was reported as unpersisted, and what was flushed is intact', async () => {
  const backend = B.memoryBackend(); let s = await open(backend); const h = mkLog(s, 'me.t1'); say(h, 'saved'); await s.flush();
  say(h, 'unsaved'); assert.ok(s.report().unpersisted > 0); // ...the tab dies here
  s = await open(backend); assert.deepEqual(texts(P.open('space', { writer: 'me.t1', store: s, frame: false })), ['saved']);
});

test('8. two tabs on one backend (separate writers) neither lose nor duplicate entries, and each sees the other after refresh', async () => {
  const backend = B.memoryBackend(); const s1 = await open(backend), s2 = await open(backend);
  const h1 = mkLog(s1, 'me.t1'); await s1.flush(); await s2.refresh();
  const h2 = P.open('space', { writer: 'me.t2', store: s2, frame: false });
  say(h1, 'from-1'); say(h2, 'from-2'); await Promise.all([s1.flush(), s2.flush()]);
  await s1.refresh(); await s2.refresh();
  assert.deepEqual(texts(h1).sort(), ['from-1', 'from-2']); assert.deepEqual(texts(h2).sort(), ['from-1', 'from-2']);
  const s3 = await open(backend); const h3 = P.open('space', { writer: 'me.t3', store: s3, frame: false });
  assert.deepEqual(texts(h3).sort(), ['from-1', 'from-2']); assert.equal(P.entries(h3).length, new Set(P.entries(h3).map((e) => e.id)).size);
});

test('9. two stores writing the SAME stream is refused instead of silently overwriting', async () => {
  const backend = B.memoryBackend(); const s1 = await open(backend), s2 = await open(backend);
  const h1 = mkLog(s1, 'me.same'); await s1.flush(); await s2.refresh();
  const h2 = P.open('space', { writer: 'me.same', store: s2, frame: false }); // the same writer name in a second tab
  say(h1, 'a'); await s1.flush();                                           // tab 1 takes the next chunk number
  say(h2, 'b');                                                             // tab 2 still thinks it is free
  await assert.rejects(s2.flush(), /another writer already owns this stream/i);
  assert.ok(s2.report().unpersisted > 0, 'and tab 2 knows it is not saved');
});

test('10. a gap in the chunk sequence (a lost chunk) is reported, and later chunks are still read', async () => {
  const backend = B.memoryBackend(); let s = await open(backend); const h = mkLog(s, 'me.t1'); say(h, 'a'); await s.flush(); say(h, 'b'); await s.flush(); say(h, 'c'); await s.flush();
  const stream = backend.streamsSync()[0]; backend.dropChunk(stream, 2);
  s = await open(backend); const r = s.report();
  assert.deepEqual(r.gaps, [{ stream, missing: [2] }]);
  const t = texts(P.open('space', { writer: 'me.t1', store: s, frame: false })); assert.ok(t.includes('a') && t.includes('c') && !t.includes('b'));
});

test('11. the seam contract holds: list, stat, read and append behave like any pharos store', async () => {
  const s = await open(B.memoryBackend());
  s.append('x.phr', new Uint8Array([1, 2, 3])); s.append('x.phr', new Uint8Array([4]));
  assert.deepEqual(s.list(), ['x.phr']); assert.equal(s.stat('x.phr').size, 4);
  assert.deepEqual([...s.read('x.phr', 1, 4)], [2, 3, 4]);
});

test('12. defaults are encrypted: opening with no options yields a device-key vault, and there is no plaintext option', async () => {
  const backend = B.memoryBackend(); const s = await open(backend);
  assert.equal(backend.metaSync().keymode, 'device'); assert.equal(s.report().encrypted, true);
  await assert.rejects(open(B.memoryBackend(), { encrypt: false }), /no plaintext|cannot be turned off|always encrypted/i);
  await assert.rejects(open(B.memoryBackend(), { unsafePlaintext: true }), /no plaintext|always encrypted/i);
});

test('13. a chunk moved from one stream into another at the same position fails to decrypt', async () => {
  const backend = B.memoryBackend(); let s = await open(backend); const a = mkLog(s, 'me.a'); say(a, 'A1'); await s.flush();
  const b = P.open('space', { writer: 'me.b', store: s, frame: false }); say(b, 'B1'); await s.flush();
  const [sa, sb] = backend.streamsSync(); const ca = backend.chunksSync(sa)[0], cb = backend.chunksSync(sb)[0];
  const keep = cb.record; cb.record = ca.record; // stream A's chunk 1 placed in stream B's chunk 1
  s = await open(backend); assert.ok(s.report().damaged.length >= 1); cb.record = keep;
});

test('14. an append made while a save is in flight is not lost', async () => {
  const backend = B.memoryBackend(); const s = await open(backend); const h = mkLog(s, 'me.t1'); await s.flush();
  const real = backend.putChunk; let slowOnce = true;
  backend.putChunk = async (...a) => { if (slowOnce) { slowOnce = false; await new Promise((r) => setTimeout(r, 20)); } return real(...a); };
  say(h, 'first'); const f = s.flush();                      // first save starts and is slow
  await new Promise((r) => setTimeout(r, 5)); say(h, 'during');  // written while that save is in flight
  await f; await s.flush();
  const s2 = await open(backend); assert.deepEqual(texts(P.open('space', { writer: 'me.t1', store: s2, frame: false })), ['first', 'during']);
});

test('15. every chunk gets a fresh random IV (a repeated IV under one key breaks AES-GCM)', async () => {
  const backend = B.memoryBackend(); const s = await open(backend); const h = mkLog(s, 'me.t1');
  for (let i = 0; i < 12; i++) { say(h, `m${i}`); await s.flush(); }
  const ivs = backend.streamsSync().flatMap((st) => backend.chunksSync(st).map((c) => Buffer.from(c.record.iv).toString('hex')));
  assert.ok(ivs.length >= 12); assert.equal(new Set(ivs).size, ivs.length);
});

test('16. a torn leftover chunk (unreadable) is replaced by the next save, while a REAL chunk by another writer is never overwritten', async () => {
  const backend = B.memoryBackend(); let s = await open(backend); const h = mkLog(s, 'me.t1'); say(h, 'one'); await s.flush();
  const stream = backend.streamsSync()[0];
  const next = backend.chunksSync(stream).length + 1;
  await backend.putChunk(stream, next, { iv: new Uint8Array(12), ct: new Uint8Array(20) }); // a torn write left garbage at the next position
  say(h, 'two'); await s.flush();                                                           // replaced, not blocked
  s = await open(backend); const r = s.report();
  assert.deepEqual(texts(P.open('space', { writer: 'me.t1', store: s, frame: false })), ['one', 'two']); assert.equal(r.damaged.length, 0);
});

test('17. the report says which backend is in use', async () => { assert.equal((await open(B.memoryBackend())).report().backend, 'memory'); });

test('18. secrets: small values kept encrypted beside the data, readable after a reload, bound to their name, and gone from plain sight', async () => {
  const backend = B.memoryBackend(); let s = await open(backend);
  await s.putSecret('account-seed', enc.encode('root-seed-material-XYZ'));
  assert.equal(new TextDecoder().decode(await s.getSecret('account-seed')), 'root-seed-material-XYZ');
  assert.equal(await s.getSecret('nothing-here'), null);
  const raw = JSON.stringify(backend.metaSync(), (k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v));
  assert.ok(!raw.includes('root-seed-material-XYZ'), 'not stored in the clear');
  s = await open(backend); assert.equal(new TextDecoder().decode(await s.getSecret('account-seed')), 'root-seed-material-XYZ', 'survives a reload');
  const meta = backend.metaSync(); meta['secret:other'] = meta['secret:account-seed']; // a secret copied under another name must not decrypt
  s = await open(backend); await assert.rejects(s.getSecret('other'), /decrypt|tamper|bound/i);
});

test('19. a secret in a passphrase store needs the passphrase, and the wrong one cannot read it', async () => {
  const backend = B.memoryBackend(); let s = await open(backend, { passphrase: 'pw', iterations: 1000 });
  await s.putSecret('k', enc.encode('v'));
  await assert.rejects(open(backend, { passphrase: 'nope', iterations: 1000 }), /wrong passphrase/i);
  s = await open(backend, { passphrase: 'pw', iterations: 1000 }); assert.equal(new TextDecoder().decode(await s.getSecret('k')), 'v');
});

// ---- which backend a device gets -----------------------------------------------------------------------------------------
// autoBackend looks at two browser globals; each test puts a stand-in device in their place and puts the real ones back.
async function onDevice({ indexedDB, navigator = {} }, fn) {
  const was = ['indexedDB', 'navigator'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  if (indexedDB) Object.defineProperty(globalThis, 'indexedDB', { ...indexedDB, configurable: true }); else delete globalThis.indexedDB;
  Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true });
  try { return await fn(); } finally { for (const [k, d] of was) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
}
const HAS_IDB = { value: {} };   // enough to be there: choosing a backend opens nothing
const worksOpfs = () => {
  let kept;
  const file = { createWritable: async () => ({ write: async (b) => { kept = b; }, close: async () => {} }), getFile: async () => ({ arrayBuffer: async () => kept.buffer }) };
  const dir = { getFileHandle: async () => file, removeEntry: async () => {} };
  return { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => dir }) } };
};
const chosen = async (device) => onDevice(device, async () => { const { backend, kind } = await B.autoBackend('space'); assert.equal(backend.kind, kind); return kind; });

test('20. autoBackend takes OPFS when a real write works and IndexedDB is there for its keys', async () => {
  assert.equal(await chosen({ indexedDB: HAS_IDB, navigator: worksOpfs() }), 'opfs');
});

test('21. autoBackend takes IndexedDB when OPFS is absent or will not write', async () => {
  assert.equal(await chosen({ indexedDB: HAS_IDB }), 'idb');
  assert.equal(await chosen({ indexedDB: HAS_IDB, navigator: { storage: { getDirectory: async () => { throw new Error('refused'); } } } }), 'idb');
});

test('22. autoBackend keeps the store in memory when there is no IndexedDB, even where OPFS would write, and says so', async () => {
  assert.equal(await chosen({}), 'memory');
  assert.equal(await chosen({ navigator: worksOpfs() }), 'memory', 'OPFS keeps its keys in IndexedDB, so it needs it too');
  assert.equal(await chosen({ indexedDB: { get() { throw new Error('SecurityError'); } }, navigator: worksOpfs() }), 'memory', 'a browser that throws on access has none');
});

test('23. the memory fallback is encrypted like any other, is reported as memory, and keeps nothing for next time', async () => {
  await onDevice({}, async () => {
    const { backend } = await B.autoBackend('space');
    const s = await open(backend); const h = mkLog(s, 'me.t1'); say(h, SECRET); await s.flush();
    assert.ok(backend.streamsSync().length, 'something was saved to it');
    assert.ok(!allBytes(backend).toString('latin1').includes(SECRET), 'and not in the clear');
    assert.equal(s.report().encrypted, true);
    assert.equal(s.report().backend, 'memory', 'the one sign a caller has: unpersisted is 0 here although nothing will survive');
    assert.equal(s.report().unpersisted, 0);
    const next = await open((await B.autoBackend('space')).backend);
    assert.deepEqual(next.list(), [], 'the next visit starts empty');
  });
});

test('24. without IndexedDB the IndexedDB backend refuses by name instead of failing on a missing global', async () => {
  await onDevice({}, async () => { await assert.rejects(B.idbBackend('space').getMeta('keymode'), (e) => e.code === 'NO_IDB'); });
});
