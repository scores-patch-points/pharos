// sealed.test.mjs — a sealed folder reads back exactly as a plain one; nothing written is readable on disk; no key or a changed byte reads nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as P from '../lib/pharos.mjs';

const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), n));
process.env.PHAROS_KEY_DIR = tmp('keys-'); delete process.env.PHAROS_KEY_CMD;
const files = (d) => fs.readdirSync(d, { recursive: true }).map((f) => path.join(d, String(f))).filter((f) => fs.statSync(f).isFile());
const readable = (d, word) => files(d).filter((f) => fs.readFileSync(f).includes(word));
const child = (dir, env, code) => execFileSync(process.execPath, ['--input-type=module', '-e', `const P=await import(${JSON.stringify(new URL('../lib/pharos.mjs', import.meta.url).href)});const h=P.open('t',{dir:${JSON.stringify(dir)},writer:'w'});${code}`], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const WORD = 'zebrafish-secret';
const fill = (h) => { P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } }); for (let i = 0; i < 30; i++) P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: `n:${i}`, body: { text: `${WORD} ${i} ${'x'.repeat(i * 40)}` } }); };
const notes = (h) => P.fold(h, {}).entries.filter((e) => e.kind === 'note').map((e) => e.body.text);

for (const format of ['phb', 'jsonl']) {
  test(`sealed ${format}: same answers, nothing readable, a new process reads it, a subfolder is sealed too`, () => {
    const plain = tmp('plain-'), shut = tmp('shut-');
    const a = P.open('t', { dir: plain, writer: 'w', format }), b = P.open('t', { dir: shut, writer: 'w', format, sealed: true });
    fill(a); fill(b); P.putBlob(b, Buffer.from(WORD));
    assert.deepEqual(notes(b), notes(a)); assert.equal(readable(shut, WORD).length, 0); assert.ok(readable(plain, WORD).length);
    const sub = P.open('t', { dir: path.join(shut, 'run'), writer: 'w', format }); fill(sub); assert.equal(readable(shut, WORD).length, 0);
    if (format === 'phb') assert.equal(child(shut, {}, 'console.log(P.fold(h,{}).entries.filter(e=>e.kind==="note").length)').trim(), '30');
  });
}

test('no key, a wrong key or a changed byte: nothing is read and nothing plain is written', () => {
  const dir = tmp('shut-'), h = P.open('t', { dir, writer: 'w', sealed: true }); fill(h);
  const before = files(dir).map((f) => fs.statSync(f).size);
  assert.throws(() => child(dir, { PHAROS_KEY_DIR: tmp('empty-') }, 'P.fold(h,{})'), /cannot be had/);
  assert.throws(() => child(dir, { PHAROS_KEY_CMD: `"${process.execPath}" -e "console.log('0'.repeat(64))"` }, 'P.fold(h,{})'), /does not open/);
  assert.deepEqual(files(dir).map((f) => fs.statSync(f).size), before);
  const log = path.join(dir, 'w.phb'), bytes = fs.readFileSync(log); bytes[60] ^= 1; fs.writeFileSync(log, bytes);
  assert.throws(() => child(dir, {}, 'P.fold(h,{}).entries.length'), /does not open|TAMPERED|chunk/);
});

test('a torn write at the end is passed over, and a folder with plain logs is not sealed over', () => {
  const dir = tmp('shut-'), h = P.open('t', { dir, writer: 'w', sealed: true }); fill(h);
  fs.appendFileSync(path.join(dir, 'w.phb'), Buffer.from([0, 0, 1, 0, 9, 9]));
  assert.equal(child(dir, {}, 'P.weave(h,{cell:"INS·Figure",kind:"note",addr:"after",body:{text:"later"}});console.log(P.fold(h,{}).entries.filter(e=>e.kind==="note").length)').trim(), '31');
  const old = tmp('plain-'); P.open('t', { dir: old, writer: 'w' });
  assert.throws(() => P.sealDir(old), /already holds plain logs/);
});
