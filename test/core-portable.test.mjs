// Stage two: lib/core.mjs is portable. It runs with no Node built-ins, no Buffer, no process, no fs, and produces the
// same ids, the same bytes and the same fold as the Node build. lib/pharos.mjs seals core.mjs so a pinned door still covers it.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as P from '../lib/pharos.mjs';
import { sha256 } from '../lib/core.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE_SRC = fs.readFileSync(path.join(ROOT, 'lib', 'core.mjs'), 'utf8');
const CELLS_JSON = fs.readFileSync(path.join(ROOT, 'cells.json'), 'utf8');
const hex = (u8) => Buffer.from(u8).toString('hex');
const nodeSha = (u8) => crypto.createHash('sha256').update(u8).digest('hex');

test('the portable sha256 matches Node on the standard vectors and on every length around the block boundaries', () => {
  assert.equal(hex(sha256(new Uint8Array(0))), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(hex(sha256(new TextEncoder().encode('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(hex(sha256(new TextEncoder().encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))), '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  assert.equal(hex(sha256(new Uint8Array(1_000_000).fill(0x61))), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0', 'one million a');
  let seed = 12345; const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) & 255;
  const lengths = [...Array(260).keys(), 511, 512, 513, 1000, 4095, 4096, 65535, 65536, 65537];
  for (const n of lengths) { const b = Uint8Array.from({ length: n }, rnd); assert.equal(hex(sha256(b)), nodeSha(b), `length ${n}`); }
});

test('core.mjs imports nothing and names no Node-only global', () => {
  const code = CORE_SRC.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.equal([...code.matchAll(/^\s*import\s/gm)].length, 0, 'no import statements');
  for (const bad of [/\bBuffer\b/, /\bprocess\b/, /\brequire\b/, /node:/, /\bfs\./, /\bos\./, /\bpath\./, /\bcrypto\./, /import\.meta/]) assert.ok(!bad.test(code), `${bad} must not appear in the core`);
});

// Run the whole core in a context that has only what a browser tab has (no Buffer, no process, no require, no fs), and return its result.
const bare = () => ({ TextEncoder, TextDecoder, btoa, atob, setTimeout, clearTimeout, __cells: CELLS_JSON });
const SCENARIO = `(function () {
  const Real = Date; let t = Date.parse('2026-01-01T00:00:00Z');
  Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(t++); } static now() { return t++; } };
  configure({ cells: JSON.parse(__cells) });
  const store = memoryStore(), mk = (w) => open('t', { store, writer: w });
  const a = mk('a'), b = mk('b');
  weave(a, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  const n = (h, addr, body) => weave(h, { cell: 'INS·Figure', kind: 'note', addr, body });
  n(a, 'x', { n: 1 }); const y = n(b, 'y', { n: 2 }); n(a, 'x', { n: 3 });
  weave(a, { cell: 'NUL·Figure', kind: 'retract', addr: 'r:1', body: { why: 't' }, of: [y.id] });
  n(b, 'z', { raw: new Uint8Array([1, 2, 3, 250]), pi: 3.14159, big: 2 ** 40, neg: -7, s: 'héllo ✓' });
  const hexs = (u) => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join('');
  const dump = {}; for (const [k, v] of store.dump()) dump[k] = hexs(v);
  return JSON.stringify({ ids: entries(a).map((e) => e.id), dump, fold: toJSON(a), status: status(b).writers });
})()`;
const runBare = () => vm.runInNewContext(CORE_SRC.replace(/^export /gm, '') + '\n' + SCENARIO, bare());
function runNode() {
  const Real = Date; let t = Date.parse('2026-01-01T00:00:00Z');
  globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(t++); } static now() { return t++; } };
  try {
    const store = P.memoryStore(), mk = (w) => P.open('t', { store, writer: w });
    const a = mk('a'), b = mk('b');
    P.weave(a, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
    const n = (h, addr, body) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body });
    n(a, 'x', { n: 1 }); const y = n(b, 'y', { n: 2 }); n(a, 'x', { n: 3 });
    P.weave(a, { cell: 'NUL·Figure', kind: 'retract', addr: 'r:1', body: { why: 't' }, of: [y.id] });
    n(b, 'z', { raw: new Uint8Array([1, 2, 3, 250]), pi: 3.14159, big: 2 ** 40, neg: -7, s: 'héllo ✓' });
    const dump = {}; for (const [k, v] of store.dump()) dump[k] = hex(v);
    return JSON.stringify({ ids: P.entries(a).map((e) => e.id), dump, fold: P.toJSON(a), status: P.status(b).writers });
  } finally { globalThis.Date = Real; }
}

test('the sandbox really is bare, and the whole core runs in it', () => {
  assert.equal(vm.runInNewContext('typeof Buffer + typeof process + typeof require + typeof fs', bare()), 'undefinedundefinedundefinedundefined');
  const out = JSON.parse(runBare());
  assert.ok(out.ids.length >= 7 && Object.keys(out.dump).sort().join() === 'a.phr,b.phr');
});

test('in a bare runtime the core gives the same ids, the same bytes and the same fold as the Node build (with its own sha256 and no Buffer)', () => {
  const bareOut = JSON.parse(runBare()), nodeOut = JSON.parse(runNode());
  assert.deepEqual(bareOut.ids, nodeOut.ids, 'same entry ids');
  assert.deepEqual(bareOut.dump, nodeOut.dump, 'byte-identical streams');
  assert.deepEqual(bareOut.fold, nodeOut.fold, 'same fold, including raw bytes and numbers');
  assert.deepEqual(bareOut.status, nodeOut.status);
});

test('the core refuses to run until it is given the cell table', () => {
  const r = vm.runInNewContext(CORE_SRC.replace(/^export /gm, '') + `\n(function () { try { open('t', { store: memoryStore(), writer: 'a' }); return 'no error'; } catch (e) { return e.code; } })()`, bare());
  assert.equal(r, 'NOT_CONFIGURED');
});

test('the sealed hash: a core that changed without re-sealing refuses to load, and re-sealing makes it load', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-seal-'));
  try {
    fs.cpSync(path.join(ROOT, 'lib'), path.join(tmp, 'lib'), { recursive: true }); fs.cpSync(path.join(ROOT, 'tools'), path.join(tmp, 'tools'), { recursive: true }); fs.copyFileSync(path.join(ROOT, 'cells.json'), path.join(tmp, 'cells.json'));
    fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');
    const load = (q) => spawnSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(pathToFileURL(path.join(tmp, 'lib', 'pharos.mjs')).href + '?' + q)}).then(() => console.log('LOADED'), (e) => console.log(e.code))`], { encoding: 'utf8' }).stdout.trim();
    assert.equal(load('a'), 'LOADED', 'a copy as it is loads');
    fs.appendFileSync(path.join(tmp, 'lib', 'core.mjs'), '\n// edited\n');
    assert.equal(load('b'), 'CORE_DRIFT', 'an edited core is refused');
    assert.match(spawnSync(process.execPath, [path.join(tmp, 'tools', 'seal-core.mjs')], { encoding: 'utf8' }).stdout, /sealed core\.mjs/);
    assert.equal(load('c'), 'LOADED', 'after re-sealing it loads');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the pinned file still covers everything: the pointer hash is of pharos.mjs, which embeds the core hash', () => {
  const lib = fs.readFileSync(path.join(ROOT, 'lib', 'pharos.mjs'), 'utf8');
  assert.ok(lib.includes(nodeSha(fs.readFileSync(path.join(ROOT, 'lib', 'core.mjs')))), 'CORE_SHA is the hash of the current core');
  assert.equal(P.libHash(), nodeSha(fs.readFileSync(path.join(ROOT, 'lib', 'pharos.mjs'))));
});

// An independent oracle: a reference encoder written with Node's Buffer, the way the log was encoded before the core was made portable.
function refEnc(v) {
  const varint = (n) => { const o = []; while (n >= 128) { o.push((n % 128) | 128); n = Math.floor(n / 128); } o.push(n); return Buffer.from(o); };
  if (v === null) return Buffer.of(0);
  if (v === false) return Buffer.of(1);
  if (v === true) return Buffer.of(2);
  if (typeof v === 'number') {
    if (Number.isSafeInteger(v)) return Buffer.concat([Buffer.of(v < 0 ? 4 : 3), varint(v < 0 ? -1 - v : v)]);
    const f = Buffer.alloc(9); f[0] = 5; f.writeDoubleBE(v, 1); return f;
  }
  if (typeof v === 'string') { const s = Buffer.from(v, 'utf8'); return Buffer.concat([Buffer.of(6), varint(s.length), s]); }
  if (v instanceof Uint8Array) return Buffer.concat([Buffer.of(7), varint(v.length), Buffer.from(v)]);
  if (Array.isArray(v)) return Buffer.concat([Buffer.of(8), varint(v.length), ...v.map(refEnc)]);
  const keys = Object.keys(v).sort();
  return Buffer.concat([Buffer.of(9), varint(keys.length), ...keys.flatMap((k) => { const kb = Buffer.from(k, 'utf8'); return [varint(kb.length), kb, refEnc(v[k])]; })]);
}
const CORPUS = [null, true, false, 0, 1, 127, 128, 16383, 16384, 2 ** 31, 2 ** 40, 2 ** 53 - 1, -1, -128, -(2 ** 40), 0.5, -1.5, 3.14159, 1e300, 5e-324, '', 'a', 'héllo ✓ 𝄞', 'x'.repeat(300),
  new Uint8Array(0), new Uint8Array([0, 255, 128]), Uint8Array.from({ length: 300 }, (_, i) => i & 255), [], [1, [2, [3]]], {}, { b: 1, a: { d: [null, 'z'], c: new Uint8Array([9]) } }];

test('encode is the reference encoding byte for byte, and decode inverts it (raw bytes come back as Buffers on Node)', () => {
  for (const v of CORPUS) {
    assert.equal(hex(P.encode(v)), hex(refEnc(v)), `encode ${JSON.stringify(v)?.slice(0, 40)}`);
    const back = P.decode(P.encode(v));
    assert.equal(P.canonical(back), P.canonical(v));
    if (v instanceof Uint8Array) assert.ok(Buffer.isBuffer(back), 'bytes decode to Buffers on Node, as before');
  }
});

test('canonical JSON writes raw bytes as the standard base64 Node writes, padding included, for every length', () => {
  for (let n = 0; n <= 40; n++) { const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255); assert.equal(P.canonical(b), `{"$bytes":"${Buffer.from(b).toString('base64')}"}`, `length ${n}`); }
});
