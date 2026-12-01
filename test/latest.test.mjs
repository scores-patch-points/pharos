// latest.test.mjs: WHAT COUNTS AS LATEST IS DECLARED BY THE KIND (lib/pharos.mjs latestRuleOf, latestOf; 2026-11-28).
// Claims, each with what would falsify it:
//  L1 a kind that has not declared `schema.latest` is not guessed for: a typed gap (so is an undeclared kind, and an unknown rule).
//  L2 descent: latestOf equals the full-view heads at every address of a log with three writers, a fork merged in and retractions;
//     ONE mismatch falsifies. Rival heads are returned together and marked contested. A recently written address is answered early,
//     from a small share of the bytes: the backward fold's only risk is reading more than was needed.
//  L3 bulk entries (no causal frontier) at one address are ALL heads under descent: contested, never silently one. That is why a
//     bulk kind declares `at`.
//  L4 at: latestOf equals the newest by `at` (then id) in the full view, retractions applied, for every address; and it stays right
//     when the file that holds the newest entry has its mtime set back (a clock carries no proof, so every file is searched).
//  L5 all: every live entry at the address, a retracted one left out.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { open, weave, weaveMany, fold, merge, entries, heads, latestOf, latestRuleOf, current, LATEST_RULES } from '../lib/pharos.mjs';
const tmp = (p = 'l-') => fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-latest-' + p));
const declare = (h, name, latest, cell = 'INS·Figure') => weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell, ...(latest === undefined ? {} : { schema: { latest } }) } });
const ids = (es) => es.map((e) => e.id).sort();

test('L1 no declared rule, an undeclared kind, an unknown rule: typed gaps, never a guess', () => {
  const h = open('t', { dir: tmp(), writer: 'a', format: 'phb' }); declare(h, 'bare'); declare(h, 'odd', 'whichever');
  weave(h, { cell: 'INS·Figure', kind: 'bare', addr: 'x', body: 1 });
  assert.equal(latestOf(h, { kind: 'bare', addr: 'x' }).gap, 'no_latest_rule');
  assert.equal(latestOf(h, { kind: 'nowhere', addr: 'x' }).gap, 'kind_undeclared');
  assert.equal(latestOf(h, { kind: 'odd', addr: 'x' }).gap, 'unknown_latest_rule');
  assert.deepEqual([...LATEST_RULES], ['descent', 'at', 'all']);
  declare(h, 'bare', 'descent');                                    // a later declaration says it: the schema is entries, the newest stands
  assert.equal(latestRuleOf(h, 'bare').rule, 'descent'); assert.deepEqual(ids(latestOf(h, { kind: 'bare', addr: 'x' }).entries), heads(h, 'x', 'INS·Figure'));
});

test('L2 descent equals the full-view heads everywhere; rival heads are contested; a hot address is answered early', () => {
  const dir = tmp('d-'), ws = ['a', 'b', 'c'].map((w) => open('t', { dir, writer: w, format: 'phb' })); declare(ws[0], 'note', 'descent');
  const note = (h, addr, body) => weave(h, { cell: 'INS·Figure', kind: 'note', addr, body });
  for (let i = 0; i < 300; i++) note(ws[i % 3], `x${i % 30}`, { i });
  const mk = (w) => { const d = tmp('fork-'); fs.cpSync(dir, d, { recursive: true }); return open('t', { dir: d, writer: w, format: 'phb', frame: false }); };
  const FA = mk('fa'), FB = mk('fb'); for (let i = 0; i < 4; i++) { note(FA, 'x1', { fa: i }); note(FB, 'x1', { fb: i }); }
  for (let i = 0; i < 9; i++) note(ws[i % 3], 'x2', { main: i });
  merge(ws[0], FA); merge(ws[0], FB);
  const r = weave(ws[1], { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:1', body: null, of: [fold(ws[1], { addr: 'x3' }).entries.at(-1).id] });
  weave(ws[2], { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:2', body: null, of: [r.id] });
  weave(ws[0], { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:3', body: null, of: [fold(ws[0], { addr: 'x4' }).entries.at(-1).id] });
  const hot = note(ws[0], 'hot', { last: true });
  const R = open('t', { dir, writer: 'r', frame: false, format: 'phb' }); let mismatches = 0;
  for (const a of [...Array.from({ length: 30 }, (_, i) => `x${i}`), 'hot', 'absent']) { const g = latestOf(R, { kind: 'note', addr: a }), want = heads(R, a, 'INS·Figure'); if (JSON.stringify(ids(g.entries)) !== JSON.stringify(want)) mismatches++; assert.equal(g.contested, want.length > 1, a); }
  assert.equal(mismatches, 0);
  assert.equal(latestOf(R, { kind: 'note', addr: 'x1' }).contested, true, 'the fork left rival heads at x1');
  const g = latestOf(R, { kind: 'note', addr: 'hot' }); assert.deepEqual(ids(g.entries), [hot.id]); assert.equal(g.early, true); assert.ok(g.touched / g.total < 0.2, `read ${(100 * g.touched / g.total).toFixed(1)}% of the bytes`);
  assert.deepEqual(g.entries[0].body, { last: true }, 'the entry itself comes back, not only its id');
});

test('L3 bulk entries at one address are all heads under descent: contested, never silently one', () => {
  const h = open('t', { dir: tmp('b-'), writer: 'a', format: 'phb' }); declare(h, 'fact', 'descent');
  weaveMany(h, [{ cell: 'INS·Figure', kind: 'fact', addr: 'k', body: 1 }]); weaveMany(h, [{ cell: 'INS·Figure', kind: 'fact', addr: 'k', body: 2 }]);
  const g = latestOf(h, { kind: 'fact', addr: 'k' }); assert.equal(g.entries.length, 2); assert.equal(g.contested, true); assert.equal(g.early, false, 'an unchained record proves nothing: the whole file was read');
});

test("L4 at: the newest by the entry's own time everywhere, retractions applied, and a set-back mtime does not hide it", async () => {
  const dir = tmp('a-'), A = open('t', { dir, writer: 'a', format: 'phb' }), B = open('t', { dir, writer: 'b', format: 'phb' }); declare(A, 'fact', 'at');
  const wait = () => new Promise((r) => setTimeout(r, 3));
  for (let i = 0; i < 40; i++) { weaveMany(i % 2 ? A : B, [{ cell: 'INS·Figure', kind: 'fact', addr: `k${i % 8}`, body: { i } }]); await wait(); }
  const last = weave(A, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:1', body: null, of: [entries(A).filter((e) => e.addr === 'k3').sort((x, y) => (x.at < y.at ? 1 : -1))[0].id] });
  assert.ok(last);
  const want = (addr) => { const live = fold(A, {}).entries.filter((e) => e.kind === 'fact' && e.addr === addr).sort((x, y) => (x.at === y.at ? (x.id > y.id ? -1 : 1) : x.at > y.at ? -1 : 1)); return live.slice(0, 1).map((e) => e.id); };
  const R = open('t', { dir, writer: 'r', frame: false, format: 'phb' });
  for (let k = 0; k < 8; k++) assert.deepEqual(ids(latestOf(R, { kind: 'fact', addr: `k${k}` }).entries), want(`k${k}`), `k${k}`);
  assert.deepEqual(latestOf(R, { kind: 'fact', addr: 'absent' }).entries, []);
  // the trap: the file holding k7's newest entry is given an old mtime (a restore that kept times, a clock set back)
  const newest = fold(A, {}).entries.filter((e) => e.addr === 'k7').sort((x, y) => (x.at > y.at ? -1 : 1))[0], file = path.join(dir, `${newest.by}.phb`), old = new Date('2001-01-01T00:00:00Z'); fs.utimesSync(file, old, old);
  assert.deepEqual(ids(latestOf(R, { kind: 'fact', addr: 'k7' }).entries), [newest.id], "latestOf must not trust a file's mtime");
});

test('L5 all: every live entry at the address stands; a retracted one does not', () => {
  const h = open('t', { dir: tmp('all-'), writer: 'a', format: 'phb' }); declare(h, 'act', 'all');
  const a = weave(h, { cell: 'INS·Figure', kind: 'act', addr: 'read:1', body: 1 }), b = weave(h, { cell: 'INS·Figure', kind: 'act', addr: 'read:1', body: 2 }), c = weave(h, { cell: 'INS·Figure', kind: 'act', addr: 'read:1', body: 3 });
  weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:1', body: null, of: [b.id] });
  assert.deepEqual(ids(latestOf(h, { kind: 'act', addr: 'read:1' }).entries), [a.id, c.id].sort());
});
