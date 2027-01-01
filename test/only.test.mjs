// A handle that needs some kinds only gives the same entries of them as the whole log does, whatever happens to the log, and reads nothing twice.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as P from '../lib/pharos.mjs'; import { PLACE } from '../lib/place.mjs';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-only-')), want = (k) => k === 'asks' || k === 'answers', CELL = 'INS·Figure', BOOT = new Set(['frame', 'kind', 'retract']);
const declare = (h) => { for (const k of ['asks', 'answers', 'other']) if (!P.hasKind(h, k)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${k}`, body: { name: k, cell: CELL } }); return h; };
const say = (h, kind, n, more = {}) => P.weaveUnchained(h, { cell: CELL, kind, addr: `${kind}:${n}`, body: { n }, ...more });
const same = (dir, h, note) => { const all = P.entries(P.open('t', { dir, writer: 'look', members: false })), got = P.entries(h), ids = (l) => l.map((e) => e.id).sort(), gone = (l) => [...P.takenBack(l)].sort();
  assert.deepEqual(ids(got), ids(all.filter((e) => want(e.kind) || BOOT.has(e.kind))), note); assert.deepEqual(gone(got), gone(all), note); const at = new Map(got.map((e, i) => [e.id, i])); for (const e of got) for (const o of e.of) if (at.has(o)) assert.ok(at.get(o) < at.get(e.id), `${note}: each after what it rests on`); };
const lean = (dir, writer = 'me') => P.open('t', { dir, writer, members: false, only: want });

test('the same entries, growing, taken back and taken back again, in both formats and from several writers', () => {
  const dir = tmp(), a = declare(P.open('t', { dir, writer: 'a', members: false })), b = P.open('t', { dir, writer: 'b', members: false, format: 'jsonl' }), h = lean(dir); same(dir, h, 'empty');
  for (let i = 0; i < 60; i++) { const w = i % 3 ? a : b, e = say(w, i % 2 ? 'asks' : 'other', i); if (i % 5 === 1) { const r = P.weave(a, { cell: 'NUL·Figure', kind: 'retract', addr: `r:${i}`, of: [e.id], body: null }); if (i % 10 === 1) P.weave(a, { cell: 'NUL·Figure', kind: 'retract', addr: `rr:${i}`, of: [r.id], body: null }); } if (i % 7 === 0) same(dir, h, `after ${i}`); }
  same(dir, h, 'at the end'); same(dir, lean(dir, 'new'), 'another handle');
});
test('what it writes stands after the last of its kind for whoever reads the whole log, and the same said twice is one', () => {
  const dir = tmp(), a = declare(P.open('t', { dir, writer: 'a', members: false })), h = lean(dir), made = []; for (let i = 0; i < 12; i++) { say(a, 'other', i); made.push(P.weave(h, { cell: CELL, kind: 'answers', addr: 'one', body: { i } }).id); }
  assert.equal(P.weave(h, { cell: CELL, kind: 'answers', addr: 'one', body: { i: 11 } }).id, made.at(-1)); assert.notEqual(P.weave(h, { cell: CELL, kind: 'answers', addr: 'one', body: { i: 3 } }).id, made[3]);
  const all = P.entries(a).filter((e) => e.kind === 'answers'); assert.deepEqual(all.slice(0, 12).map((e) => e.id), made); assert.equal(all.at(-1).body.i, 3);
  assert.throws(() => P.weave(h, { cell: 'DEF·Figure', kind: 'answers', addr: 'x', body: 1 }), { code: 'KIND_CELL_MISMATCH' }); same(dir, h, 'after writing');
});
test('a new process reads on from the place, and a file written anew, cut short or damaged is read for what it is', () => {
  const was = { ...PLACE }; Object.assign(PLACE, { every: 20000, window: 4096 }); try {
    const dir = tmp(), a = declare(P.open('t', { dir, writer: 'a', members: false })), f = path.join(dir, 'a.phb'); for (let i = 0; i < 80; i++) { say(a, i % 4 ? 'other' : 'asks', i); P.putBlob(a, Buffer.from(`blob ${i}`.repeat(900))); }
    const other = path.join(tmp(), 'log'); fs.mkdirSync(other); fs.linkSync(f, path.join(other, 'a.phb')); // the same file by another path: nothing of it is held in this process
    const h = lean(other); P.entries(h); assert.ok(fs.existsSync(path.join(other, '.place', 'a.phb.json'))); const third = path.join(path.dirname(other), 'third'); fs.renameSync(other, third);
    const real = fs.readSync; let read = 0; fs.readSync = (...x) => { const n = real(...x); read += n; return n; }; let n; try { n = P.entries(lean(third)).length; } finally { fs.readSync = real; } assert.ok(n > 20); assert.ok(read < fs.statSync(f).size / 2, `${read} bytes read of ${fs.statSync(f).size}`); same(third, lean(third), 'from the place');
    for (let i = 0; i < 80; i += 9) { const b = Buffer.from(`blob ${i}`.repeat(900)); assert.deepEqual(P.getBlob(lean(third), P.putBlob(lean(third), b)), b); }
    const k = lean(third); P.entries(k); const bytes = fs.readFileSync(path.join(third, 'a.phb')); fs.rmSync(path.join(third, 'a.phb')); fs.writeFileSync(path.join(third, 'a.phb'), bytes.subarray(0, bytes.length >> 1)); same(third, k, 'cut short');
    bytes[bytes.length >> 2] ^= 1; fs.writeFileSync(path.join(third, 'a.phb'), bytes); same(third, k, 'damaged');
  } finally { Object.assign(PLACE, was); }
});
