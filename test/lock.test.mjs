// lock.test.mjs — what a killed writer leaves behind. A lock is taken over only when its holder is PROVED gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { open, weave, weaveMany, putBlob, getBlob, fold, convertFile } from '../lib/pharos.mjs';
import { withLock, identity } from '../lib/lock.mjs';

const LOCK = new URL('../lib/lock.mjs', import.meta.url).href;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-lock-'));
const locks = (dir) => fs.readdirSync(dir).filter((f) => f.includes('.lock')).map((f) => [f, fs.readlinkSync(path.join(dir, f))]);
const plant = (file, who) => { fs.symlinkSync(JSON.stringify(who), `${file}.lock`); };
const holdAndDie = (file) => spawnSync(process.execPath, ['--input-type=module', '-e', `import { withLock } from ${JSON.stringify(LOCK)}; withLock(${JSON.stringify(file)}, () => process.kill(process.pid, 'SIGKILL'));`]);
const note = (addr) => ({ cell: 'INS·Figure', kind: 'note', addr, body: addr });
const fresh = (format) => { const h = open('t', { dir: tmp(), writer: 'w', format }); weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } }); return h; };

for (const format of ['phb', 'jsonl']) {
  test(`${format}: a lock left by a killed process is taken over at once`, () => {
    const h = fresh(format);
    assert.equal(holdAndDie(h.file).signal, 'SIGKILL');
    assert.deepEqual(locks(h.dir).map(([f]) => f), [`${path.basename(h.file)}.lock`], 'the dead process still holds it');
    weave(h, note('after'));
    weaveMany(h, [note('bulk')]);
    assert.equal(fold(h, { kind: 'note' }).entries.length, 2);
    assert.deepEqual(locks(h.dir), [], 'nothing is left behind');
  });
}

test('writers killed in the middle of writing, again and again: the next writer carries on and loses nothing of its own', async () => {
  const h = fresh('phb'); const child = fileURLToPath(new URL('./fixtures/race-writer.mjs', import.meta.url));
  fs.writeFileSync(path.join(h.dir, 'go'), '');
  const mine = [];
  for (let n = 0; n < 6; n++) {
    const k = spawn(process.execPath, [child, h.dir, 'phb', 'bulk', `k${n}`, '100000'], { stdio: 'ignore' });
    const gone = new Promise((r) => k.on('exit', r));
    while (!fs.existsSync(path.join(h.dir, `k${n}.ready`))) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 40 + n * 13));
    k.kill('SIGKILL');
    // written at once, with the child possibly not yet reaped (a zombie is dead too)
    mine.push(putBlob(h, Buffer.from(`survivor ${n}`)));
    await gone;
  }
  assert.equal(mine.filter((x) => !getBlob(h, x)).length, 0);
});

test('a live pid that started at another time is a reused pid: the lock is taken over', () => {
  const file = path.join(tmp(), 'w.phb'); const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try { plant(file, { ...identity(), pid: sleeper.pid, start: 'another time' }); assert.equal(withLock(file, () => 'in'), 'in'); }
  finally { sleeper.kill('SIGKILL'); }
});

test('a waiter killed while removing a dead lock is removed the same way', () => {
  const dir = tmp(), file = path.join(dir, 'w.phb'), gone = { ...identity(), space: 'an earlier boot/x' };
  plant(file, gone);
  fs.symlinkSync(JSON.stringify({ ...gone, take: 'the remover' }), `${file}.lock.break-${crypto.createHash('sha256').update(JSON.stringify(gone)).digest('hex').slice(0, 16)}`);
  assert.equal(withLock(file, () => 'in'), 'in');
  assert.deepEqual(locks(dir), []);
});

test('a holder from an earlier boot of this machine is gone', () => {
  const file = path.join(tmp(), 'w.phb'); plant(file, { ...identity(), space: 'an earlier boot/x' });
  assert.equal(withLock(file, () => 'in'), 'in');
});

test('a holder on another machine cannot be checked: a typed refusal that names the lock, and nothing is written', () => {
  const dir = tmp(), file = path.join(dir, 'w.phb'); plant(file, { ...identity(), space: 'elsewhere/x', host: 'another-host' });
  assert.throws(() => withLock(file, () => assert.fail('must not run')), (e) => e.code === 'LOCK_FOREIGN' && e.message.includes('w.phb.lock'));
  assert.equal(fs.existsSync(file), false);
});

test('a live holder is waited for, and the wait ends when it lets go', async () => {
  const dir = tmp(), file = path.join(dir, 'w.phb');
  const k = spawn(process.execPath, ['--input-type=module', '-e', `import fs from 'node:fs'; import { withLock } from ${JSON.stringify(LOCK)}; withLock(${JSON.stringify(file)}, () => { fs.writeFileSync(${JSON.stringify(file + '.in')}, ''); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400); fs.writeFileSync(${JSON.stringify(file + '.done')}, ''); });`], { stdio: 'inherit' });
  const gone = new Promise((r) => k.on('exit', r));
  while (!fs.existsSync(file + '.in')) await new Promise((r) => setTimeout(r, 5));
  withLock(file, () => assert.ok(fs.existsSync(file + '.done'), 'the other writer had finished'));
  await gone;
});

test('re-entrant within a process; released when the work throws; convertFile takes the lock of its destination', () => {
  const h = fresh('jsonl');
  assert.throws(() => withLock(h.file, () => withLock(h.file, () => { throw new Error('boom'); })), /boom/);
  assert.deepEqual(locks(h.dir), []);
  const dst = path.join(tmp(), 'w.phb'); convertFile(h.file, dst);
  assert.deepEqual(locks(path.dirname(dst)), []);
  assert.throws(() => convertFile(h.file, dst), (e) => e.code === 'EXISTS');
});

test('several writers arriving together at a dead lock: one at a time still', async () => {
  const h = fresh('phb'); const child = fileURLToPath(new URL('./fixtures/race-writer.mjs', import.meta.url));
  for (let n = 0; n < 4; n++) {
    assert.equal(holdAndDie(h.file).signal, 'SIGKILL');
    const dir = h.dir; fs.rmSync(path.join(dir, 'go'), { force: true });
    const tags = ['a', 'b', 'c', 'd'].map((t) => t + n);
    const done = tags.map((t) => new Promise((r) => spawn(process.execPath, [child, dir, 'phb', 'bulk', t, '3'], { stdio: 'inherit' }).on('exit', r)));
    while (tags.some((t) => !fs.existsSync(path.join(dir, `${t}.ready`)))) await new Promise((r) => setTimeout(r, 5));
    fs.writeFileSync(path.join(dir, 'go'), '');
    assert.deepEqual(await Promise.all(done), [0, 0, 0, 0]);
    assert.deepEqual(locks(dir), []);
  }
  assert.deepEqual(fold(h).corrupt, []);
  assert.equal(fold(h, { kind: 'note' }).entries.length, 48);
});
