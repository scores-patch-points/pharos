import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as P from '../lib/pharos.mjs';
import { Tail } from '../lib/sig.mjs';

process.env.PHAROS_KEY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')); // never the real key folder
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'seal-'));
const SECRET = 'a sentence that must not be on disk in the clear';
const fill = (dir) => {
  const h = P.open('t', { dir, writer: 'w' });
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'EVA·Figure' } });
  P.weave(h, { cell: 'EVA·Figure', kind: 'note', addr: 'n1', body: { text: SECRET } });
  return { h, hash: P.putBlob(h, Buffer.from(`${SECRET} (as a blob)`)) };
};
const onDisk = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f).toString('latin1')).join('');

test('in a sealed folder neither entries nor blobs are written in the clear, and both read back', () => {
  const dir = tmp(); P.sealDir(dir);
  const { h, hash } = fill(dir);
  assert.ok(!onDisk(dir).includes(SECRET));
  assert.equal(P.fold(h, { kind: 'note' }).entries[0].body.text, SECRET);
  assert.ok(P.getBlob(h, hash).toString().startsWith(SECRET));
  const plain = tmp(); fill(plain);
  assert.ok(onDisk(plain).includes(SECRET), 'the check itself can see plain text');
});

test('a folder that already holds plain logs cannot be sealed over them', () => {
  const dir = tmp(); fill(dir);
  assert.throws(() => P.sealDir(dir), /already holds plain logs/);
});

for (const sealed of [false, true]) {
  test(`Tail hands over only what was added (${sealed ? 'sealed' : 'plain'} folder)`, () => {
    const dir = tmp(); if (sealed) P.sealDir(dir);
    const { h } = fill(dir);
    let got = [], resets = 0;
    const tail = new Tail(dir, { onLine: (t) => got.push(JSON.parse(t)), reset: () => { got = []; resets++; } });
    tail.advance();
    assert.equal(got.filter((e) => e.kind === 'note').length, 1);
    const before = got.length;
    tail.advance();
    assert.equal(got.length, before);
    P.weave(h, { cell: 'EVA·Figure', kind: 'note', addr: 'n2', body: { text: 'more' } });
    tail.advance();
    assert.equal(got.length, before + 1);
    assert.equal(resets, 0);
  });
}
