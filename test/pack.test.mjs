// pack.test.mjs: a packed log file is the plain one to whoever reads or writes it, and can be made plain without pharos.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import crypto from 'node:crypto'; import { spawnSync } from 'node:child_process';
import * as P from '../lib/pharos.mjs'; import disk from '../lib/disk.mjs'; import { pack, PLAIN } from '../lib/pack.mjs'; import * as S from '../lib/scoped.mjs';
const C = 'INS·Figure', room = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('the same size and the same bytes at every place, compressible or not, and after more is added', (t) => {
  const dir = room(t), a = path.join(dir, 'a.phb'), b = path.join(dir, 'b.phb'); let want = Buffer.concat([Buffer.from('PHB1'), Buffer.alloc(1500000, 'the same again '), crypto.randomBytes(1300000), Buffer.from('end')]); fs.writeFileSync(a, want); const r = pack(a, b); assert.ok(r.here < want.length * 0.6);
  for (let round = 0; round < 3; round++) {
    assert.equal(disk.statSync(b).size, want.length); assert.ok(disk.readFileSync(b).equals(want)); const fd = disk.openSync(b, 'r');
    for (const [from, len] of [[0, 4], [1048570, 20], [want.length - 5, 50], [want.length, 9], [1499990, 1100000], [2097150, 4], ...Array.from({ length: 60 }, () => [crypto.randomInt(want.length), crypto.randomInt(1, 300000)])]) { const out = Buffer.alloc(len), n = disk.readSync(fd, out, 0, len, from); assert.ok(out.subarray(0, n).equals(want.subarray(from, from + len)), `${from}+${len}`); }
    disk.closeSync(fd); const more = crypto.randomBytes(700); disk.appendFileSync(b, more); want = Buffer.concat([want, more]);
  }
});

test('a log is written, slept, written to and read by every reader as if it were never packed; plain.mjs makes it plain with nothing but Node', (t) => {
  const dir = room(t), h = P.open('khora', { dir, writer: 'a', members: false }); P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:made', body: { name: 'made', cell: C } }); const words = (i) => ({ doc: `d${i % 5}`, i, text: 'one and the same long line of words, said again and again. '.repeat(20) }), ids = [];
  const more = (n) => { for (let i = 0; i < n; i++) ids.push(P.weave(h, { cell: C, kind: 'made', addr: `x:${ids.length % 7}`, body: words(ids.length) }).id); }; more(120); const piece = Buffer.from('a stored piece '.repeat(900)), hash = P.putBlob(h, piece);
  const told = () => JSON.stringify({ all: P.entries(h).map((e) => P.canonical(e)).filter((x) => !x.includes('pharos-sleep')).sort(), heads: [0, 1, 2, 3].map((i) => P.askHeads(h, `x:${i}`, C).heads), picked: S.pick(h, { addr: ['x:3'] }).map((e) => e.id), blob: P.getBlob(h, hash).toString('utf8') }), before = told();
  const r = P.night(dir); assert.ok(r.slept, JSON.stringify(r)); assert.ok(r.room[1] < r.room[0] / 3, JSON.stringify(r.room)); assert.equal(fs.readFileSync(path.join(dir, 'a.phb')).toString('latin1', 0, 4), 'PPK1'); assert.equal(told(), before); assert.equal(P.night(dir).why, 'nothing to let go of');
  more(40); const now = told(); P.forget(h); assert.equal(told(), now); assert.equal(P.status(h).corrupt, 0); const fresh = spawnSync(process.execPath, ['--input-type=module', '-e', `const P = await import(${JSON.stringify(new URL('../lib/pharos.mjs', import.meta.url).href)}); console.log(P.entries(P.open('khora', { dir: ${JSON.stringify(dir)}, writer: 'b', members: false })).length)`], { encoding: 'utf8' }); assert.equal(+fresh.stdout, P.entries(h).length, fresh.stderr);
  const p = spawnSync(process.execPath, [path.join(dir, '.allyo', 'plain.mjs')], { encoding: 'utf8' }); assert.match(p.stdout, /made plain/, p.stderr); assert.equal(fs.readFileSync(path.join(dir, 'a.phb')).toString('latin1', 0, 4), 'PHB1'); assert.equal(told(), now); more(3); assert.equal(P.status(h).corrupt, 0);
});

test('an instance put back to a pharos from before packing finds its logs plain', (t) => {
  const root = room(t), hub = path.join(root, 'run', 'hub', 'talk'), h = P.open('khora', { dir: hub, writer: 'a', members: false }); P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:made', body: { name: 'made', cell: C } }); for (let i = 0; i < 60; i++) P.weave(h, { cell: C, kind: 'made', addr: `x:${i}`, body: { i, text: 'the same words again '.repeat(20) } });
  assert.ok(P.night(hub).slept); const n = P.entries(h).length, first = () => fs.readFileSync(path.join(hub, 'a.phb')).toString('latin1', 0, 4); assert.equal(first(), 'PPK1');
  const put = (dir, now) => { fs.mkdirSync(path.join(dir, 'parts/pharos/lib'), { recursive: true }); if (now) fs.writeFileSync(path.join(dir, 'parts/pharos/lib/pack.mjs'), ''); fs.writeFileSync(path.join(dir, 'lock.json'), '{}'); }; put(root, true); fs.writeFileSync(path.join(root, 'instance.config.json'), '{}'); const back = () => spawnSync(process.execPath, [fileURLToPath(new URL('../instance/update.mjs', import.meta.url)), '--back'], { encoding: 'utf8', env: { ...process.env, INSTANCE_ROOT: root } });
  put(path.join(root, 'was', '1'), true); let x = back(); assert.equal(x.status, 0, x.stderr); assert.equal(first(), 'PPK1', 'a version that knows the form leaves it');
  put(path.join(root, 'was', '2'), false); x = back(); assert.equal(x.status, 0, x.stderr); assert.match(x.stdout, /made plain/); assert.equal(first(), 'PHB1'); P.forget(h); assert.equal(P.entries(h).length, n);
});
