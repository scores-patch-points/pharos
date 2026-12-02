// concurrent.test.mjs — several processes under ONE writer name (observed 2026-12-02: two translator processes broke the
// binary chain). Uses only the public doors of pharos.mjs, on temporary directories.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { open, weave, fold, entries, getBlob, convertFile } from '../lib/pharos.mjs';

const CHILD = fileURLToPath(new URL('./fixtures/race-writer.mjs', import.meta.url));
const fresh = (format) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-race-'));
  const h = open('t', { dir, writer: 'w', format });
  weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  return h;
};

// start the writers, wait until all are ready, then let them go together
async function race(dir, format, mode, tags, rounds) {
  const done = tags.map((t) => new Promise((resolve) => {
    const k = spawn(process.execPath, [CHILD, dir, format, mode, t, String(rounds)], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; k.stderr.on('data', (d) => { err += d; }); k.on('exit', (code) => resolve({ code, err }));
  }));
  while (tags.some((t) => !fs.existsSync(path.join(dir, `${t}.ready`)))) await new Promise((r) => setTimeout(r, 5));
  fs.writeFileSync(path.join(dir, 'go'), '');
  for (const r of await Promise.all(done)) assert.equal(r.code, 0, r.err);
  return tags.flatMap((t) => JSON.parse(fs.readFileSync(path.join(dir, `${t}.hashes`), 'utf8')));
}

for (const format of ['phb', 'jsonl']) {
  test(`${format}: concurrent putBlob and weaveMany under one writer lose nothing and break nothing`, async () => {
    const h = fresh(format);
    const hashes = await race(h.dir, format, 'bulk', ['a', 'b', 'c'], 30);
    const f = fold(h, { kind: 'note' });
    assert.deepEqual(f.corrupt.slice(0, 3), []);
    assert.equal(f.entries.length, 90);
    assert.equal(hashes.filter((x) => !getBlob(h, x)).length, 0, 'every blob written can be read back');
  });

  test(`${format}: concurrent weave under one writer: every entry descends from every earlier one in its file`, async () => {
    const h = fresh(format);
    await race(h.dir, format, 'weave', ['a', 'b'], 25);
    assert.deepEqual(fold(h).corrupt.slice(0, 3), []);
    assert.equal(fold(h, { kind: 'note' }).entries.length, 50);
    const all = new Map(entries(h).map((e) => [e.id, e]));
    let file = h.file;
    if (format === 'phb') { file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-order-')), 'w.jsonl'); convertFile(h.file, file); } // keeps file order
    const order = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).id);
    const ancestors = (id) => { const seen = new Set(), st = [id]; while (st.length) { const e = all.get(st.pop()); if (e) for (const q of [...e.seen, ...e.of]) if (!seen.has(q)) { seen.add(q); st.push(q); } } return seen; };
    for (let i = 1; i < order.length; i++) { const anc = ancestors(order[i]); assert.ok(order.slice(0, i).every((id) => anc.has(id)), `record ${i} of the file descends from all before it`); }
  });
}
