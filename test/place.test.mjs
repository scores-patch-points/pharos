// A large log opened by its place: the same answers as reading it whole, less read, and nothing believed that does not belong to this very file.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { spawnSync, spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import disk from '../lib/disk.mjs'; import { PLACE } from '../lib/place.mjs';
process.env.PHAROS_MEMBERS ??= 'none';
let n = 0; const again = () => import(`../lib/pharos.mjs?again=${++n}`), tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-place-')), LIB = fileURLToPath(new URL('../lib/', import.meta.url));
const rnd = (seed) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const small = async (every, window, f) => { const was = { ...PLACE }; Object.assign(PLACE, { every, window }); try { return await f(); } finally { Object.assign(PLACE, was); } };
const read = async (f) => { let bytes = 0; const was = disk.readSync; disk.readSync = (...a) => { const k = was(...a); bytes += k; return k; }; try { return [await f(), bytes]; } finally { disk.readSync = was; } };
async function make(dir, { blobs = 60, seed = 5, size = 3000 } = {}) {
  const P = await again(), r = rnd(seed), h = P.open('t', { dir, writer: 'w', members: false }), kept = []; P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Ground' } });
  for (let i = 0; i < blobs; i++) { const b = crypto.createHash('shake256', { outputLength: 1 + Math.floor(r() * size) }).update(`${seed}:${i}`).digest(), k = P.putBlob(h, b); kept.push([k, b]); if (i % 3 === 0) P.weave(h, { cell: 'INS·Ground', kind: 'note', addr: `n:${i % 7}`, body: { blob: k, i, key: `key ${i % 5}` } }); }
  return { P, h, kept };
}
const answers = (P, dir, kept) => { const h = P.open('t', { dir, writer: 'w', members: false }); return { log: P.exportJsonl(h), heads: P.heads(h, 'n:3', 'INS·Ground'), corrupt: P.status(h).corrupt, blobs: kept.map(([k]) => P.getBlob(h, k)?.toString('hex') ?? null), none: P.getBlob(h, 'ab'.repeat(32)) }; };
const slim = (recs) => recs.map((r) => [r.kind, r.offset, r.end, Buffer.from(r.payload).toString('hex'), Buffer.from(r.prevChain).toString('hex')]);

test('read by windows of any size, whole, torn or damaged anywhere: the records and the damage phbRecords finds', async () => {
  const dir = tmp(), { P, h } = await make(dir, { blobs: 24, size: 400 }), whole = fs.readFileSync(h.file), r = rnd(11), f = path.join(tmp(), 'w.phb'), t = [whole];
  for (let i = 0; i < 40; i++) { const b = Buffer.from(whole); b[Math.floor(r() * b.length)] ^= 1 + Math.floor(r() * 255); t.push(b); t.push(whole.subarray(0, Math.floor(r() * whole.length))); }
  { const g = path.join(tmp(), 'w.phb'); fs.writeFileSync(g, whole.subarray(0, whole.length - 5)); const h2 = P.open('t', { dir: path.dirname(g), writer: 'w', members: false }); P.weave(h2, { cell: 'INS·Ground', kind: 'note', addr: 'after', body: { x: 1 } }); const b = fs.readFileSync(g); t.push(b); const c = Buffer.from(b); c[Math.floor(b.length / 3)] ^= 9; t.push(c); } // a resync mark, and damage before it
  for (const b of t) { fs.writeFileSync(f, b); const want = P.phbRecords(b, { file: 'w.phb' });
    for (const window of [40, 61, 256, 4096, 1 << 22]) await small(PLACE.every, window, () => { const got = P.phbFrom(f, b.length); assert.deepEqual(slim(got.records), slim(want.records)); assert.deepEqual(got.corrupt, want.corrupt); assert.equal(got.end, want.end); assert.deepEqual(got.last && { at: got.last.at, chain: got.last.chain.toString('hex') }, want.last && { at: want.last.at, chain: want.last.chain.toString('hex') }); }); }
});

test('opened by its place: the same answers, a small part read, and what came since is seen', () => small(20000, 4096, async () => {
  const dir = tmp(), { kept } = await make(dir, { blobs: 400, size: 30000 }); assert.ok(fs.existsSync(path.join(dir, '.place', 'w.phb.json')));
  const size = fs.statSync(path.join(dir, 'w.phb')).size, one = kept[77];
  const look = async () => { const P = await again(), h = P.open('t', { dir, writer: 'w', members: false }); return P.entries(h).length + P.getBlob(h, one[0]).length; };
  const [a, less] = await read(look); fs.renameSync(path.join(dir, '.place'), path.join(dir, 'away')); const every = PLACE.every; PLACE.every = 1e12; const [b, more] = await read(look); PLACE.every = every; fs.renameSync(path.join(dir, 'away'), path.join(dir, '.place'));
  assert.equal(a, b); assert.ok(more >= size, `${more} of ${size}`); assert.ok(less < size / 10, `${less} of ${size}`);
  const by = answers(await again(), dir, kept); PLACE.every = 1e12; const plain = answers(await again(), dir, kept); PLACE.every = every; assert.deepEqual(by, plain); assert.deepEqual(by.blobs, kept.map(([, x]) => x.toString('hex'))); assert.equal(by.none, null);
  const P = await again(), h = P.open('t', { dir, writer: 'w', members: false }), k = P.putBlob(h, 'something new'); P.weave(h, { cell: 'INS·Ground', kind: 'note', addr: 'n:3', body: { blob: k, key: 'key 2' } }); P.putBlob(h, kept[5][1]); // the last is held already
  const got = answers(await again(), dir, [...kept, [k]]); PLACE.every = 1e12; assert.deepEqual(got, answers(await again(), dir, [...kept, [k]])); assert.equal(P.checkFile(h.file).corrupt.length, 0); assert.equal(P.checkFile(h.file).blobs, 401);
}));

test('a place that is damaged, lacking, or of another file is not believed: the log is read', () => small(20000, 4096, async () => {
  const dir = tmp(), { kept } = await make(dir, { blobs: 300 }), pl = path.join(dir, '.place'), want = answers(await again(), dir, kept), names = () => fs.readdirSync(pl), ends = (e) => path.join(pl, names().find((f) => f.endsWith(e)));
  const spoil = { 'its page is not JSON': () => fs.writeFileSync(ends('.json'), '{'), 'a number in its page changed': () => fs.writeFileSync(ends('.json'), fs.readFileSync(ends('.json'), 'utf8').replace(/"n":(\d)/, (m, d) => `"n":${(+d + 1) % 10}`)), 'an entry left out of its page': () => { const j = JSON.parse(fs.readFileSync(ends('.json'))); j.ents.pop(); fs.writeFileSync(ends('.json'), JSON.stringify(j)); },
    'a byte of its table': () => { const f = ends('.blobs'), b = fs.readFileSync(f); for (let i = 40; i < b.length; i += 4096) b[i] ^= 1; fs.writeFileSync(f, b); }, 'its table gone': () => fs.unlinkSync(ends('.blobs')), 'its first hashes gone': () => fs.unlinkSync(ends('.first')), 'all of it gone': () => fs.rmSync(pl, { recursive: true }) };
  for (const [why, f] of Object.entries(spoil)) { f(); assert.deepEqual(answers(await again(), dir, kept), want, why); assert.deepEqual(answers(await again(), dir, kept), want, `${why}, then again`); if (!fs.existsSync(pl) || !names().some((x) => x.endsWith('.blobs'))) { fs.rmSync(pl, { recursive: true, force: true }); answers(await again(), dir, kept); } }
  // a copy of a log, with the place that came along: another file
  const copy = tmp(), other = await make(tmp(), { blobs: 300, seed: 6 }); fs.cpSync(dir, copy, { recursive: true }); assert.deepEqual(answers(await again(), copy, kept), want);
  fs.copyFileSync(other.h.file, path.join(copy, 'w.phb')); const b = answers(await again(), copy, other.kept); assert.deepEqual(b.blobs, other.kept.map(([, x]) => x.toString('hex')));
}));

test('its table taken away by another process while it is held: read again, not answered as nothing there', () => small(20000, 4096, async () => {
  const dir = tmp(), { kept } = await make(dir, { blobs: 300 }), P = await again(), h = P.open('t', { dir, writer: 'w', members: false }); P.entries(h);
  for (const f of fs.readdirSync(path.join(dir, '.place'))) fs.unlinkSync(path.join(dir, '.place', f));
  assert.deepEqual(kept.map(([k]) => P.getBlob(h, k)?.toString('hex')), kept.map(([, x]) => x.toString('hex')));
}));

test('damage to old bytes: never handed out, and checkFile finds it', () => small(20000, 4096, async () => {
  const dir = tmp(), { h, kept, P } = await make(dir, { blobs: 200 }), buf = fs.readFileSync(h.file), rec = P.phbRecords(buf).records.filter((r) => r.kind === 2)[20], hash = crypto.createHash('sha256').update(rec.payload).digest('hex'), fd = fs.openSync(h.file, 'r+'); fs.writeSync(fd, Buffer.from([rec.payload[0] ^ 1]), 0, 1, rec.end - 12 - rec.payload.length); fs.closeSync(fd);
  const Q = await again(), g = Q.open('t', { dir, writer: 'w', members: false }); assert.equal(Q.getBlob(g, hash), null); assert.ok(kept.filter(([k]) => k !== hash).every(([k, b]) => Q.getBlob(g, k)?.equals(b))); assert.equal(Q.checkFile(h.file).corrupt.length, 1);
}));

test('a merge and a conversion carry every blob, a sealed log and a small one are given no place', () => small(20000, 4096, async () => {
  const dir = tmp(), { kept } = await make(dir, { blobs: 200 }), P = await again(), h = P.open('t', { dir, writer: 'w', members: false }), to = P.open('to', { dir: tmp(), writer: 'x', members: false }); P.merge(to, h); assert.ok(kept.every(([k, b]) => P.getBlob(to, k).equals(b)));
  const out = path.join(tmp(), 'w.phb'); assert.equal(P.convertFile(h.file, out).blobs, 200); assert.equal(P.checkFile(out).blobs, 200);
  process.env.PHAROS_KEY_DIR = tmp(); const s = tmp(), q = P.open('s', { dir: s, writer: 'w', members: false, sealed: true }); for (const [, b] of kept) P.putBlob(q, b); assert.ok(!fs.existsSync(path.join(s, '.place'))); assert.ok(kept.every(([k, b]) => P.getBlob(q, k).equals(b)));
  PLACE.every = 1e12; const t = tmp(); await make(t, { blobs: 20 }); assert.ok(!fs.existsSync(path.join(t, '.place')));
}));

test('several processes write one file at once while places are made: nothing lost', async () => {
  const dir = tmp(), code = `import { PLACE } from ${JSON.stringify(`file://${LIB}place.mjs`)}; import * as P from ${JSON.stringify(`file://${LIB}pharos.mjs`)}; Object.assign(PLACE, { every: 9000, window: 4096 }); const h = P.open('t', { dir: ${JSON.stringify(dir)}, writer: 'w', members: false }); for (let i = 0; i < 40; i++) { P.putBlob(h, process.argv[1] + ':' + i + 'x'.repeat(500)); P.getBlob(h, '00'.repeat(32)); }`;
  const done = await Promise.all(['a', 'b', 'c'].map((w) => new Promise((ok) => { const c = spawn(process.execPath, ['--input-type=module', '-e', code, w], { stdio: ['ignore', 'ignore', 'pipe'] }); let e = ''; c.stderr.on('data', (d) => { e += d; }); c.on('close', (x) => ok([x, e])); }))); assert.ok(done.every(([x]) => x === 0), JSON.stringify(done));
  await small(9000, 4096, async () => { const P = await again(), h = P.open('t', { dir, writer: 'w', members: false }); for (const w of 'abc') for (let i = 0; i < 40; i++) assert.ok(P.getBlob(h, crypto.createHash('sha256').update(`${w}:${i}${'x'.repeat(500)}`).digest('hex')), `${w}:${i}`); assert.equal(P.checkFile(h.file).corrupt.length, 0); });
});

test('a log with a place is put to sleep: packed, the same answers, a new place for the new file; a second night and going back too', () => small(20000, 4096, async () => {
  const dir = tmp(), { kept } = await make(dir, { blobs: 150 }), want = answers(await again(), dir, kept), less = (a) => ({ ...a, log: undefined }), ids = (a) => a.log.trim().split('\n').map((l) => JSON.parse(l)).filter((e) => !e.by.startsWith('pharos-')).map((e) => e.id).sort();
  const was = JSON.parse(fs.readFileSync(path.join(dir, '.place', 'w.phb.json'))).ino, P = await import('../lib/pharos.mjs'), r = P.night(dir); assert.ok(r.slept, JSON.stringify(r)); assert.equal(fs.readFileSync(path.join(dir, 'w.phb')).toString('latin1', 0, 4), 'PPK1');
  for (let i = 0; i < 2; i++) { const got = answers(await again(), dir, kept); assert.deepEqual(less(got), less(want)); assert.deepEqual(ids(got), ids(want)); }
  assert.notEqual(JSON.parse(fs.readFileSync(path.join(dir, '.place', 'w.phb.json'))).ino, was); const Q = await again(), h = Q.open('t', { dir, writer: 'w', members: false }), more = Array.from({ length: 320 }, (_, i) => { const b = crypto.randomBytes(900 + i); return [Q.putBlob(h, b), b]; });
  const all = [...kept, ...more], two = answers(await again(), dir, all); assert.deepEqual(two.blobs, all.map(([, b]) => b.toString('hex'))); { const r2 = P.night(dir); assert.ok(r2.slept, JSON.stringify(r2)); } assert.deepEqual(answers(await again(), dir, all).blobs, two.blobs);
  P.back(dir); assert.deepEqual(answers(await again(), dir, all).blobs, two.blobs); assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.body')));
}));
