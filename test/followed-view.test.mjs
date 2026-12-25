// followed-view.test.mjs — a view that followed the entries others appended is the view a build from nothing gives, on random schedules from a seed (fixtures/schedule.mjs).
//   FOLLOW_SCHEDULES=<n>  how many schedules (each in both file formats, taken in turn)    FOLLOW_SEED=<n>  the first seed
//   FOLLOW_LIB=<file>     the library under test    FOLLOW_BUILDER=<file>  the library that builds from nothing (another version of it, to compare the two)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Clock, PROCS, lib, load, schedule } from './fixtures/schedule.mjs';

const N = Number(process.env.FOLLOW_SCHEDULES ?? 100), SEED = Number(process.env.FOLLOW_SEED ?? 1), Real = Date;

test(`the view that followed is the view built from nothing, on ${N} random schedules`, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-follow-')), steps = {}; let checks = 0; globalThis.Date = Clock;
  try { for (let s = SEED; s < SEED + N; s++) { const x = schedule(s, root); checks += x.checks; for (const [k, v] of Object.entries(x.seen)) steps[k] = (steps[k] ?? 0) + v; fs.rmSync(x.dir, { recursive: true }); } }
  finally { globalThis.Date = Real; fs.rmSync(root, { recursive: true, force: true }); }
  const views = PROCS.reduce((a, P) => ({ built: a.built + P.VIEWS.built, followed: a.followed + P.VIEWS.followed }), { built: 0, followed: 0 });
  console.log(JSON.stringify({ schedules: N, from: SEED, checks, views, steps }));
  assert.ok(views.followed > views.built, 'most views were followed, so that is what was compared');
});

test('another writer\'s entries are followed: nothing is built again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-follow-')), [A, B] = await Promise.all([load(lib, 'one'), load(lib, 'two')]);
  const a = A.open('t', { dir, writer: 'a', members: false }), note = (addr) => ({ cell: 'SEG·Figure', kind: 'note', addr, body: {} });
  A.weave(a, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'SEG·Figure' } });
  const b = B.open('t', { dir, writer: 'b', members: false }); A.entries(a); B.entries(b);
  const before = A.VIEWS.built + B.VIEWS.built;
  for (let i = 0; i < 20; i++) { A.weave(a, note(`a${i}`)); B.weave(b, note(`b${i}`)); B.weaveMany(b, [note(`m${i}`), note(`n${i}`)]); }
  assert.equal(A.entries(a).length, B.entries(b).length); assert.equal(A.VIEWS.built + B.VIEWS.built, before);
  fs.rmSync(dir, { recursive: true });
});
