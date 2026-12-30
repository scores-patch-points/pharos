// followed.test.mjs: a step is handed only what is new, and what it made of the log may be forgotten at any moment. The law: that changes no answer.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as P from '../lib/pharos.mjs';
const C = 'INS·Figure', KINDS = ['said', 'heard', 'held'], room = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'followed-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const writer = (dir, by) => { const h = P.open('khora', { dir, writer: by, members: false }); return h; };
const kinds = (h) => { for (const name of KINDS) if (!P.hasKind(h, name)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell: C } }); };
let handed = 0;
const made = () => { const newest = new Map(), count = new Map(); return { newest, count, take(e) { handed++; count.set(e.kind, (count.get(e.kind) ?? 0) + 1); if (KINDS.includes(e.kind) && !(newest.get(e.addr)?.at > e.at)) newest.set(e.addr, e); } }; };
const told = (s) => JSON.stringify([[...s.newest].map(([a, e]) => [a, e.id]).sort(), [...s.count].sort()]);
const afresh = (h) => { const s = made(), all = P.entries(h), gone = P.takenBack(all); for (const e of all) if (!gone.has(e.id)) s.take(e); return s; };

test('only the new entries are handed over, each once', (t) => {
  const h = writer(room(t), 'a'); kinds(h); for (let i = 0; i < 50; i++) P.weave(h, { cell: C, kind: 'said', addr: `x:${i}`, body: { i } });
  P.followed(h, made); handed = 0; P.followed(h, made); assert.equal(handed, 0);
  P.weave(h, { cell: C, kind: 'said', addr: 'x:new', body: {} }); const s = P.followed(h, made); assert.equal(handed, 1); assert.ok(s.newest.has('x:new'));
});

test('the law: kept, forgotten, or made afresh, the answer is the same, whoever wrote and whatever was taken back', (t) => {
  for (let seed = 1; seed <= 12; seed++) {
    let r = seed * 7919; const rnd = (n) => (r = (r * 48271) % 2147483647) % n; const dir = room(t), hs = ['a', 'b', 'c'].map((n) => writer(dir, n)); kinds(hs[0]); const ids = [];
    for (let i = 0; i < 120; i++) { const h = hs[rnd(3)];
      if (ids.length && rnd(20) === 0) P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `back:${i}`, of: [ids[rnd(ids.length)]], body: { why: 'test' } });
      else ids.push(P.weave(h, { cell: C, kind: KINDS[rnd(3)], addr: `x:${h.by ?? ''}${rnd(3) ? rnd(15) : i}:${h.name}`, body: { i }, of: ids.length && rnd(2) ? [ids[rnd(ids.length)]] : [] }).id);
      if (rnd(3) === 0) assert.equal(told(P.followed(hs[rnd(3)], made)), told(afresh(h)), `seed ${seed}, entry ${i}`);
      if (rnd(15) === 0) { P.forget(h); assert.equal(told(P.followed(h, made)), told(afresh(h))); }
    }
  }
});

test('what was taken back is let go of', (t) => {
  const h = writer(room(t), 'a'); kinds(h); const e = P.weave(h, { cell: C, kind: 'said', addr: 'x', body: {} }); assert.ok(P.followed(h, made).newest.has('x'));
  P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'back:x', of: [e.id], body: { why: 'test' } }); assert.ok(!P.followed(h, made).newest.has('x'));
});
