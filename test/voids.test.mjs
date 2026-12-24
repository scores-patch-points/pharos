// Written voids (ledgers/written-voids, PREREG V1): "nothing is at (addr, cell)", written once, and never answered when it is false.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const P = await import(process.env.PHAROS_LIB ?? '../lib/pharos.mjs');

const Q = { addr: 'absent-1', cell: 'INS·Figure' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-void-'));
function world(format, n = 60) {
  const dir = tmp(), h = P.open('v', { dir, writer: 'a', format }), g = P.open('v', { dir, writer: 'b', format, frame: false });
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  for (let i = 0; i < n; i++) P.weave(i % 2 ? h : g, { cell: 'INS·Figure', kind: 'note', addr: `n${i % 7}`, body: { i, pad: 'x'.repeat(200) } });
  return { dir, h, g };
}
const note = (addr, i = 0) => ({ cell: 'INS·Figure', kind: 'note', addr, body: { i } });
const truth = (h, q = Q) => P.heads(h, q.addr, q.cell).length === 0;
const agrees = (h, q = Q) => { const a = P.askAbsent(h, q); assert.equal(a.absent, truth(h, q), `askAbsent says ${a.absent}, the full view says ${truth(h, q)} (${a.proof}: ${a.reason ?? ''})`); return a; };

for (const format of ['jsonl', 'phb']) {
  test(`${format}: a void is written only when the address is empty`, () => {
    const { h } = world(format);
    const present = P.weaveVoid(h, { addr: 'n1', cell: 'INS·Figure' });
    assert.equal(present.written, null); assert.ok(present.heads.length >= 1);
    const made = P.weaveVoid(h, Q);
    assert.equal(made.written.cell, 'NUL·Ground'); assert.equal(made.written.kind, 'absence'); assert.equal(made.written.body.cell, 'INS·Figure');
    assert.ok(Object.keys(made.written.body.upTo).length >= 2);
  });

  test(`${format}: after the void, asking again is answered by it, reading less than the log`, () => {
    const { h } = world(format, 400);
    assert.equal(P.askAbsent(h, Q).proof, 'full');
    P.weaveVoid(h, Q);
    for (let i = 0; i < 5; i++) P.weave(h, note(`later${i}`, i));
    const a = agrees(h);
    assert.equal(a.proof, 'void'); assert.ok(a.touched < a.total / 2, `${a.touched} of ${a.total}`);
  });

  test(`${format}: an entry written at the address afterwards makes it present`, () => {
    const { h, g } = world(format); P.weaveVoid(h, Q); P.weave(g, note(Q.addr));
    assert.equal(agrees(h).absent, false);
  });

  test(`${format}: a bulk or unchained write at the address afterwards makes it present`, () => {
    for (const how of ['weaveMany', 'weaveUnchained']) {
      const { h, g } = world(format); P.weaveVoid(h, Q);
      if (how === 'weaveMany') P.weaveMany(g, [note(Q.addr), note('zz')]); else P.weaveUnchained(g, note(Q.addr));
      assert.equal(agrees(h).absent, false, how);
    }
  });

  test(`${format}: a file that appears after the void is read whole`, () => {
    const { dir, h } = world(format); P.weaveVoid(h, Q);
    const c = P.open('v', { dir, writer: 'c', format, frame: false }); P.weaveUnchained(c, note(Q.addr));
    assert.equal(agrees(h).absent, false);
  });

  test(`${format}: a concurrent writer merged back after the void makes it present`, () => {
    const { dir, h } = world(format); const copy = tmp(); execFileSync('cp', ['-R', `${dir}/.`, copy]);
    const f = P.open('v', { dir: copy, writer: 'fork', format, frame: false }); P.weave(f, note(Q.addr));
    P.weaveVoid(h, Q); P.merge(h, f);
    assert.equal(agrees(h).absent, false);
  });

  test(`${format}: a retracted void is not believed`, () => {
    const { h } = world(format); const v = P.weaveVoid(h, Q).written;
    P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:void', body: null, of: [v.id] });
    assert.equal(agrees(h).proof, 'full');
  });

  test(`${format}: an un-retraction after the void revives the entry, and the void does not hide it`, () => {
    const { h } = world(format);
    const x = P.weave(h, note(Q.addr)), r = P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:x', body: null, of: [x.id] });
    for (let i = 0; i < 30; i++) P.weave(h, note(`m${i}`, i));
    assert.ok(P.weaveVoid(h, Q).written, 'absent while retracted');
    P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'unretract:x', body: null, of: [r.id] });
    assert.equal(agrees(h).absent, false);
  });

  test(`${format}: bytes rewritten below the void's offset make the reader read everything`, () => {
    const { dir, h } = world(format); P.weaveVoid(h, Q);
    // writer b's file is rewritten with an OLDER entry at the asked address slipped in near its start: nothing about it is newer than the void
    const file = path.join(dir, `b.${format}`), scratch = tmp(), asJsonl = path.join(scratch, 'was.jsonl');
    if (format === 'phb') P.convertFile(file, asJsonl); else fs.copyFileSync(file, asJsonl);
    const lines = fs.readFileSync(asJsonl, 'utf8').trim().split('\n'), first = JSON.parse(lines[0]);
    const planted = { v: 1, cell: Q.cell, kind: 'note', addr: Q.addr, body: { planted: true }, of: [], basis: {}, seen: [], by: 'b', at: first.at };
    planted.id = P.entryId(planted); lines.splice(1, 0, JSON.stringify(planted));
    const rewritten = path.join(scratch, 'b.jsonl'); fs.writeFileSync(rewritten, lines.join('\n') + '\n');
    // written INTO the same file, so it keeps its inode (as Linux also does when a file is removed and made again): a reader that trusts a cached parse sees nothing
    let bytes = fs.readFileSync(rewritten);
    if (format === 'phb') { const made = path.join(scratch, 'made'); fs.mkdirSync(made); P.convertFile(rewritten, path.join(made, 'b.phb')); bytes = fs.readFileSync(path.join(made, 'b.phb')); }
    const before = fs.statSync(file).ino; fs.writeFileSync(file, bytes); assert.equal(fs.statSync(file).ino, before);
    assert.equal(agrees(h).absent, false);
  });

  test(`${format}: a retraction of something else since the void does not force a full read`, () => {
    const { h } = world(format, 200); const old = P.weave(h, note('elsewhere')); P.weaveVoid(h, Q);
    P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:elsewhere', body: null, of: [old.id] });
    const a = agrees(h); assert.equal(a.proof, 'void'); assert.equal(a.absent, true);
  });

  test(`${format}: undoing a retraction that never touched the address does not force a full read`, () => {
    const { h } = world(format, 200); const old = P.weave(h, note('elsewhere')), r = P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:e', body: null, of: [old.id] });
    P.weaveVoid(h, Q);
    P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'unretract:e', body: null, of: [r.id] });
    const a = agrees(h); assert.equal(a.proof, 'void'); assert.equal(a.absent, true);
  });

  test(`${format}: a chain of two retractions at the address, undone again, is seen`, () => {
    const { h } = world(format); const x = P.weave(h, note(Q.addr));
    const r1 = P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'r1', body: null, of: [x.id] });
    const r2 = P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'r2', body: null, of: [r1.id] });
    const r3 = P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'r3', body: null, of: [r2.id] });
    assert.ok(P.weaveVoid(h, Q).written, 'x is retracted again after r3');
    P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'r4', body: null, of: [r3.id] });
    assert.equal(agrees(h).absent, false);
  });

  test(`${format}: asking about the cell voids live in is refused`, () => {
    const { h } = world(format, 4);
    assert.throws(() => P.askAbsent(h, { addr: 'x', cell: 'NUL·Ground' }), /NUL·Ground/);
    assert.throws(() => P.weaveVoid(h, { addr: 'x', cell: 'NUL·Ground' }), /NUL·Ground/);
  });
}
