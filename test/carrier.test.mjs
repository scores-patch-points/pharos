// carrier: a pharos moved through a plain folder, the way a cloud-drive sync tool would move it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as P from '../lib/pharos.mjs';
import * as C from '../lib/carrier.mjs';
import { folderCarrier } from '../lib/carrier-fs.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'carrier-'));
let n = 0;
const replica = (writer, { frame = true } = {}) => {
  const h = P.open('c', { writer, store: P.memoryStore(), frame });
  if (frame) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  return h;
};
const note = (h, addr) => P.weave(h, { cell: 'INS·Figure', kind: 'note', addr, body: { n: n++ } });
const notes = (h) => new Set(P.entries(h).filter((e) => e.kind === 'note').map((e) => e.addr));
// a dumb sync tool: copies every file the other side lacks, in a shuffled order, sometimes twice, never merging anything
const rng = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
function syncTool(a, b, seed = 1) {
  const r = rng(seed);
  const files = (d) => { const out = []; for (const w of fs.existsSync(d) ? fs.readdirSync(d) : []) for (const f of fs.readdirSync(path.join(d, w))) out.push(`${w}/${f}`); return out; };
  const copy = (from, to) => {
    const todo = files(from).filter((f) => !fs.existsSync(path.join(to, f))).sort(() => r() - 0.5);
    for (const f of todo) { fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true }); fs.copyFileSync(path.join(from, f), path.join(to, f)); if (r() < 0.3) fs.copyFileSync(path.join(from, f), path.join(to, f)); }
  };
  copy(a, b); copy(b, a);
}

test('two replicas converge through two plain folders and a copy tool, with reordered and repeated copies', async () => {
  const dirA = tmp(), dirB = tmp();
  const A = replica('alice'), B = replica('bob', { frame: false });
  const cA = folderCarrier(dirA), cB = folderCarrier(dirB);
  for (let i = 0; i < 5; i++) note(A, `a:${i}`);
  await C.publish(A, cA); note(A, 'a:later'); await C.publish(A, cA);
  syncTool(dirA, dirB, 7);
  const f1 = await C.fetch(B, cB);
  assert.equal(f1.bad.length, 0); assert.equal(f1.gaps.length, 0);
  for (let i = 0; i < 5; i++) note(B, `b:${i}`);
  await C.publish(B, cB); syncTool(dirA, dirB, 9); await C.fetch(A, cA);
  assert.deepEqual([...notes(A)].sort(), [...notes(B)].sort(), 'same notes on both sides');
  assert.equal(notes(A).size, 11);
  await C.fetch(A, cA); await C.fetch(B, cB); // a repeat changes nothing
  assert.equal(P.entries(A).length, new Set(P.entries(A).map((e) => e.id)).size, 'no duplicates');
});

test('a half-synced file is skipped and reported, then taken once it is whole', async () => {
  const dir = tmp(), A = replica('alice'), B = replica('bob', { frame: false }), c = folderCarrier(dir);
  note(A, 'x:1'); note(A, 'x:2');
  const { name } = await C.publish(A, c);
  const full = fs.readFileSync(path.join(dir, name));
  fs.writeFileSync(path.join(dir, name), full.subarray(0, Math.floor(full.length / 2))); // the sync tool is mid-copy
  const r1 = await C.fetch(B, c);
  assert.equal(r1.bad.length, 1); assert.ok(!notes(B).has('x:1'), 'nothing from the partial file was kept');
  fs.writeFileSync(path.join(dir, name), full);
  const r2 = await C.fetch(B, c);
  assert.equal(r2.bad.length, 0); assert.ok(notes(B).has('x:1') && notes(B).has('x:2'));
});

test('altered bytes under a valid name are rejected', async () => {
  const dir = tmp(), A = replica('alice'), B = replica('bob', { frame: false }), c = folderCarrier(dir);
  note(A, 'x:1'); const { name } = await C.publish(A, c);
  const b = fs.readFileSync(path.join(dir, name)); b[b.length - 6] ^= 0xff; fs.writeFileSync(path.join(dir, name), b);
  const r = await C.fetch(B, c);
  assert.equal(r.bad.length, 1); assert.equal(r.entries, 0);
});

test('a forger who also fixes the name hash is still caught by the per-entry id check', async () => {
  const A = replica('alice'), B = replica('bob', { frame: false }), mem = C.memoryCarrier();
  note(A, 'x:1');
  const e = P.entries(A).find((x) => x.addr === 'x:1');
  const bytes = (await import('../lib/core.mjs')).recordBytes([{ ...e, body: { forged: true } }]); // id no longer matches content
  mem.putNew(`mallory/000001-1-${C.hash8(bytes)}.seg`, bytes);
  const r = await C.fetch(B, mem, { writers: ['mallory'] });
  assert.equal(r.entries, 0); assert.ok(r.bad.length >= 1, 'reported, whichever layer caught it (record scan or id check)');
  assert.ok(!notes(B).has('x:1'));
});

test('a missing segment is reported as a gap, naming the number', async () => {
  const dir = tmp(), A = replica('alice'), B = replica('bob', { frame: false }), c = folderCarrier(dir);
  const names = [];
  for (let i = 0; i < 3; i++) { note(A, `s:${i}`); names.push((await C.publish(A, c)).name); }
  fs.rmSync(path.join(dir, names[1]));
  const r = await C.fetch(B, c);
  assert.deepEqual(r.gaps, [{ writer: 'alice', missing: [2] }]);
  assert.ok(notes(B).has('s:0') && notes(B).has('s:2') && !notes(B).has('s:1'), 'the rest still arrives');
});

test('publish is incremental and survives a restart: the cursor is in the names, not in a state file', async () => {
  const dir = tmp(), c = folderCarrier(dir); const store = P.memoryStore();
  let A = P.open('c', { writer: 'alice', store });
  P.weave(A, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  note(A, 'p:1'); const first = await C.publish(A, c);
  assert.equal((await C.publish(A, c)).published, 0, 'nothing new, nothing written');
  note(A, 'p:2');
  A = P.open('c', { writer: 'alice', store, frame: false }); // "restart": a new handle over the same stream
  const second = await C.publish(A, c);
  assert.equal(second.published, 1, 'only the new entry');
  assert.equal(C.parseName(second.name).seq, 2);
  assert.notEqual(first.name, second.name);
});

test('a budget takes the newest segments first and says what is left', async () => {
  const A = replica('alice'), B = replica('bob', { frame: false }), mem = C.memoryCarrier();
  for (let i = 0; i < 4; i++) { note(A, `seg:${i}`); await C.publish(A, mem); }
  const r = await C.fetch(B, mem, { budget: { segments: 1 } });
  assert.equal(r.segments, 1); assert.equal(r.left, 3);
  assert.ok(notes(B).has('seg:3') && !notes(B).has('seg:0'), 'newest, not oldest');
  const rest = await C.fetch(B, mem);
  assert.equal(rest.left, 0); assert.equal(notes(B).size, 4);
});

test('carriers never overwrite: the same bytes are a no-op, different bytes under a name are refused', async () => {
  const mem = C.memoryCarrier(), c = folderCarrier(tmp());
  for (const car of [mem, c]) {
    await car.putNew('w/000001-1-aaaaaaaa.seg', new Uint8Array([1, 2, 3]));
    await car.putNew('w/000001-1-aaaaaaaa.seg', new Uint8Array([1, 2, 3]));
    await assert.rejects(async () => car.putNew('w/000001-1-aaaaaaaa.seg', new Uint8Array([9])), /never overwrite/);
  }
});

test('temp files and conflict copies from a sync tool are ignored, never parsed', async () => {
  const dir = tmp(), A = replica('alice'), B = replica('bob', { frame: false }), c = folderCarrier(dir);
  note(A, 'x:1'); const { name } = await C.publish(A, c);
  fs.writeFileSync(path.join(dir, 'alice', '.tmp-deadbeef'), 'junk');
  fs.copyFileSync(path.join(dir, name), path.join(dir, 'alice', 'copy (conflicted) 2.seg'));
  const r = await C.fetch(B, c);
  assert.equal(r.bad.length, 0); assert.ok(notes(B).has('x:1'));
});

test('two writers into one shared folder never collide', async () => {
  const dir = tmp(), A = replica('alice'), B = replica('bob', { frame: false }), c = folderCarrier(dir);
  note(A, 'a:0'); await C.publish(A, c); await C.fetch(B, c); // bob learns the schema first
  note(B, 'b:0'); await C.publish(B, c);
  for (let i = 1; i < 3; i++) { note(A, `a:${i}`); note(B, `b:${i}`); await C.publish(A, c); await C.publish(B, c); }
  await C.fetch(A, c); await C.fetch(B, c);
  assert.equal([...notes(A)].filter((x) => x.startsWith('b:')).length, 3);
  assert.equal([...notes(B)].filter((x) => x.startsWith('a:')).length, 3);
});
