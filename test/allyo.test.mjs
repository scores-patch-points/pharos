// allyo.test.mjs: sleep. A lighter log, and the law: nothing that is ever asked of it is answered otherwise. Random logs, several writers; no one's code.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as P from '../lib/pharos.mjs'; import { reading, declareMarks, MARKS } from '../lib/tend.mjs';
const C = 'INS·Figure', room = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'allyo-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const writer = (dir, by) => P.open('khora', { dir, writer: by, members: false });
const STAGES = { a: [{ stage: 'first', needs: [] }, { stage: 'last', needs: ['b.mid'] }], b: [{ stage: 'mid', needs: ['a.first'] }, { stage: 'may', needs: ['a.first'], optional: 'may:' }] };
const bytes = (dir) => fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f)).toString('hex')]);

/** a log of `n` sayings, each worked through but the last `open`; the two parts and a third writer write in between, things are said again and taken back */
function talk(dir, seed, n = 8, open = 1) {
  let r = seed * 7919; const rnd = (k) => (r = (r * 48271) % 2147483647) % k, h = { door: writer(dir, 'door'), a: writer(dir, 'a'), b: writer(dir, 'b') }, ids = [];
  declareMarks(P, h.door); for (const name of ['instance.saying', 'made']) if (!P.hasKind(h.door, name)) P.weave(h.door, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell: C } });
  for (const part of ['a', 'b']) P.weave(h[part], { cell: MARKS['step.stages'], kind: 'step.stages', addr: `stages:${part}`, body: { part, pid: 1, stages: STAGES[part] } });
  const other = () => { if (!rnd(3)) return; const w = h[['door', 'a', 'b'][rnd(3)]]; if (ids.length && !rnd(12)) P.weave(w, { cell: 'NUL·Figure', kind: 'retract', addr: `back:${ids.length}:${rnd(1e6)}`, of: [ids[rnd(ids.length)]], body: { why: 'test' } });
    else ids.push(P.weave(w, { cell: C, kind: 'made', addr: `x:${rnd(9)}`, body: { n: rnd(1e6) }, of: ids.length && rnd(2) ? [ids[rnd(ids.length)]] : [] }).id); };
  for (let i = 0; i < n; i++) { const s = P.weave(h.door, { cell: C, kind: 'instance.saying', addr: `saying:${seed}:${i}`, body: { by_log: true, i } }); other();
    const mark = (part, kind, stage, more = {}) => { P.weave(h[part], { cell: MARKS[kind], kind, addr: `${kind}:${s.id}:${part}.${stage}:${more.run ?? 0}`, of: [s.id], body: { saying: s.id, part, stage, ...more } }); other(); }, made = { version: { commit: 'c'.repeat(40), changed: false }, log: null };
    mark('a', 'step.began', 'first', { run: 1, ...made }); mark('a', 'step.done', 'first'); if (i >= n - open) continue;
    mark('b', 'step.began', 'mid', { run: 1, ...made }); if (rnd(2)) mark('b', 'step.began', 'mid', { run: 2, ...made }); mark('b', 'step.done', 'mid');
    mark('b', 'step.began', 'may', { run: 1, ...made }); if (rnd(3)) mark('b', 'step.done', 'may'); else mark('b', 'step.refused', 'may', { why: 'no' });
    mark('a', 'step.began', 'last', { run: 1, ...made }); mark('a', 'step.done', 'last'); }
  return { h, ids, other };
}
/** for each of these entries, which of them it comes after, whatever path leads there */
function after(dir, ids) { const h = writer(dir, 'looker'), all = P.entries(h), ties = P.tiesOf(dir), by = new Map(all.map((e) => [e.id, e])), up = new Map(), pick = new Set(ids);
  for (const e of all) { const s = new Set(); for (const c of P.caused(e, (id) => by.has(id), ties)) { s.add(c); for (const x of up.get(c) ?? []) s.add(x); } up.set(e.id, s); }
  return ids.map((id) => [id, [...up.get(id)].filter((x) => pick.has(x)).sort()]); }
const alike = (a, b, where) => { const off = a.flatMap(([id, x], i) => (JSON.stringify(x) === JSON.stringify(b[i][1]) ? [] : [[id.slice(0, 8), x.filter((y) => !b[i][1].includes(y)).length, b[i][1].filter((y) => !x.includes(y)).length]])); assert.deepEqual(off, [], `${where}: what came after what (entry, too many, too few)`); };
const far = (dir) => { const R = reading(P, dir); R.refresh(); return R.sayings.map((s) => [s.id, R.settled(s), R.stages(s).map((x) => `${x.part}.${x.stage}:${x.state}`)]).sort(); };
const kept = (dir) => P.entries(writer(dir, 'looker')).filter((e) => e.by !== P.SLEPT.writer).map((e) => e.id);
const same = (one, two, seed) => { const ids = kept(two).sort(); alike(after(two, ids), after(one, ids), `seed ${seed}`); assert.deepEqual(far(two), far(one));
  const x = writer(one, 'looker'), y = writer(two, 'looker'); for (let i = 0; i < 9; i++) { assert.deepEqual(P.heads(y, `x:${i}`, C), P.heads(x, `x:${i}`, C)); assert.deepEqual(P.askHeads(y, `x:${i}`, C).heads, P.heads(x, `x:${i}`, C)); }
  assert.equal(P.status(y).dangling, P.status(x).dangling); assert.deepEqual(P.fold(y).conflicts.map((c) => P.canonical(c)).sort(), P.fold(x).conflicts.map((c) => P.canonical(c)).sort()); };

test('the law: the lighter log answers as the first does, asleep once or twice, and written to afterwards; the first is not touched', (t) => {
  for (let seed = 1; seed <= 10; seed++) {
    const top = room(t), one = path.join(top, 'one'), two = path.join(top, 'two'), three = path.join(top, 'three'); fs.mkdirSync(one); const { ids } = talk(one, seed), was = bytes(one);
    const r = P.allyo(one, two); assert.deepEqual(bytes(one), was); assert.ok(r.forgotten > 40, String(r.forgotten)); assert.ok(r.bytes[1] < r.bytes[0]); same(one, two, seed);
    const left = P.entries(writer(two, 'looker')).filter((e) => e.kind === 'step.done' || e.kind === 'step.began'); assert.equal(left.length, 2, 'the saying not finished keeps its marks');
    for (const id of ids) assert.ok(kept(two).includes(id));
    // she goes on: the same things written to both; the held view follows, and is what a new one is
    const h2 = writer(two, 'door'), n = P.entries(h2).length; talk(two, seed + 100, 3); P.forget(h2); assert.ok(P.entries(h2).length > n); assert.equal(P.status(h2).dangling, 0); assert.ok(P.status(h2).frontier.length < 5);
    const again = P.allyo(two, three); assert.ok(again.forgotten > 10); same(two, three, seed); assert.equal(P.entries(writer(three, 'looker')).filter((e) => e.kind === P.SLEPT.kind).length, 1, 'what both sleeps let go is said in one place');
  }
});

test('a mark something cites stays; a folder that is there is not written into; a damaged log is left alone', (t) => {
  const top = room(t), one = path.join(top, 'one'); fs.mkdirSync(one); const { h } = talk(one, 3), m = P.entries(h.a).find((e) => e.kind === 'step.done');
  P.weave(h.door, { cell: C, kind: 'made', addr: 'about a mark', body: {}, of: [m.id] }); P.allyo(one, path.join(top, 'two')); assert.ok(kept(path.join(top, 'two')).includes(m.id));
  assert.throws(() => P.allyo(one, path.join(top, 'two')), /is not there yet/); assert.throws(() => P.allyo(path.join(top, 'none'), path.join(top, 'x')), /holds no log/);
  const f = path.join(one, 'a.phb'), b = fs.readFileSync(f); b[b.length >> 1] ^= 255; fs.writeFileSync(f, b); assert.throws(() => P.allyo(one, path.join(top, 'three')), /damaged/); assert.ok(!fs.existsSync(path.join(top, 'three')));
});

test('put together with a log that did not sleep, what was forgotten is there again and nothing is lost', (t) => {
  const top = room(t), one = path.join(top, 'one'), two = path.join(top, 'two'); fs.mkdirSync(one); talk(one, 5); P.allyo(one, two); const h = writer(two, 'looker');
  P.merge(h, P.open('khora', { dir: one, writer: 'from', frame: false, members: false })); const ids = kept(one).sort(), got = new Set(kept(two)); assert.ok(ids.every((id) => got.has(id))); alike(after(two, ids), after(one, ids), 'put together');
  const three = path.join(top, 'three'); fs.mkdirSync(three); const g = writer(three, 'own'); P.merge(g, P.open('khora', { dir: P.allyo(one, path.join(top, 'four')) && path.join(top, 'four'), writer: 'from', frame: false, members: false })); assert.equal(P.status(g).dangling, 0);
});
