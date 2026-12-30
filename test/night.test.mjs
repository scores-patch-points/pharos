// night.test.mjs: the sleep cycle, in the log's own place: cut off at any step, with others writing, woken by a voice, and taken back.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import * as P from '../lib/pharos.mjs'; import { tend, reading, declareMarks, MARKS } from '../lib/tend.mjs';
const C = 'INS·Figure', LIB = new URL('../lib/pharos.mjs', import.meta.url).href, room = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'night-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })); return dir; };
const writer = (dir, by) => P.open('khora', { dir, writer: by, members: false }), rest = (ms) => new Promise((r) => setTimeout(r, ms));
const stages = [{ stage: 'one', needs: [] }, { stage: 'two', needs: ['a.one'] }];
function begin(dir) { const h = writer(dir, 'door'); declareMarks(P, h); for (const name of ['instance.saying', 'made']) if (!P.hasKind(h, name)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell: C } }); return h; }
const say = (h, n) => P.weave(h, { cell: C, kind: 'instance.saying', addr: `saying:${n}`, body: { by_log: true, n } });
function done(dir, n, from = 0) { const h = begin(dir), a = writer(dir, 'a'), b = writer(dir, 'b'); if (!from) P.weave(a, { cell: MARKS['step.stages'], kind: 'step.stages', addr: 'stages:a', body: { part: 'a', pid: 1, stages } });
  for (let i = from; i < from + n; i++) { const s = say(h, i); for (const { stage } of stages) for (const [w, kind] of [[a, 'step.began'], [i % 2 ? b : a, 'step.done']]) { P.weave(w, { cell: MARKS[kind], kind, addr: `${kind}:${s.id}:${stage}`, of: [s.id], body: { saying: s.id, part: 'a', stage } }); P.weave([h, a, b][i % 3], { cell: C, kind: 'made', addr: `x:${i % 4}`, body: { i, stage, kind } }); } } }
const MARK = new Set(['step.began', 'step.done']), own = (e) => [P.SLEPT.writer, 'pharos-back'].includes(e.by);
/** what is asked of a log, and in which order the standing entries were caused */
function told(dir) { const h = writer(dir, 'looker'), all = P.entries(h), by = new Set(all.map((e) => e.id)), ties = P.tiesOf(dir), up = new Map(), R = reading(P, dir); R.refresh();
  for (const e of all) { const s = new Set(); for (const c of P.caused(e, (id) => by.has(id), ties)) { s.add(c); for (const x of up.get(c) ?? []) s.add(x); } up.set(e.id, s); }
  const kept = all.filter((e) => !MARK.has(e.kind) && !own(e)).map((e) => e.id).sort(), pick = new Set(kept);
  return JSON.stringify({ kept, after: kept.map((id) => [...up.get(id)].filter((x) => pick.has(x)).sort()), heads: [0, 1, 2, 3].map((i) => [P.heads(h, `x:${i}`, C), P.askHeads(h, `x:${i}`, C).heads]), far: R.sayings.map((s) => [s.id, R.settled(s), R.stages(s).map((x) => x.stage + x.state)]).sort(), dangling: P.status(h).dangling }); }
const marks = (dir) => P.entries(writer(dir, 'looker')).filter((e) => MARK.has(e.kind)).length;

test('one night in place: the same answers, lighter, tired no more until it has doubled; and the night can be taken back, losing nothing said since', (t) => {
  const dir = room(t); done(dir, 12); const before = told(dir); assert.ok(P.tired(dir)); const r = P.night(dir); assert.ok(r.slept, JSON.stringify(r)); assert.equal(told(dir), before); assert.equal(marks(dir), 0); assert.ok(!P.tired(dir)); assert.equal(P.night(dir).why, 'nothing to let go of');
  done(dir, 14, 12); const after = told(dir); assert.ok(P.night(dir).slept); assert.equal(told(dir), after); P.back(dir); assert.equal(told(dir), after); assert.equal(marks(dir), 14 * 4);
});

test('cut off at any step of the change-over: what is left is a whole log that answers the same, can be written to, and is slept through the next night', (t) => {
  for (let cut = 0; cut < 4; cut++) for (const written of [false, true]) {
    const dir = room(t); done(dir, 8); let before = told(dir), n = 0; assert.throws(() => P.night(dir, { at: () => { if (n++ === cut) throw new Error('cut off'); } }), /cut off/); assert.equal(told(dir), before, `cut at ${cut}`);
    if (written) { done(dir, 3, 8); before = told(dir); P.warm(writer(dir, 'looker')); }
    const left = marks(dir), r = P.night(dir); assert.ok(r.slept || !left, JSON.stringify(r)); // with nothing left to let go of, it may still pack what lies there as it was written
    assert.equal(told(dir), before, `after the cut at ${cut}`); assert.equal(marks(dir), 0);
    const s = P.entries(writer(dir, 'looker')).filter((e) => e.kind === P.SLEPT.kind); assert.equal(s.length, 1); assert.equal(Object.values(s[0].body.forgotten).reduce((a, b) => a + b), (written ? 11 : 8) * 4, 'each let go of once'); for (const m of s[0].body.marks) for (const k of Object.values(m.runs)) assert.equal(k, 1);
  }
});

test('others go on writing through night after night: not one entry is lost, and none is written over', async (t) => {
  const dir = room(t); done(dir, 6); const code = (by) => `const P=await import(${JSON.stringify(LIB)}); const h=P.open('khora',{dir:${JSON.stringify(dir)},writer:'${by}',members:false}); const ids=[]; for (let i=0;i<60;i++){ ids.push(P.weave(h,{cell:'${C}',kind:'made',addr:'w:${by}:'+i,body:{i}}).id); await new Promise(r=>setTimeout(r,i%10?1:25)); } console.log(JSON.stringify(ids));`;
  let going = 2; const out = ['a', 'c'].map((by) => new Promise((yes, no) => { const c = spawn(process.execPath, ['--input-type=module', '-e', code(by)], { stdio: ['ignore', 'pipe', 'inherit'] }); let s = ''; c.stdout.on('data', (d) => { s += d; }); c.on('exit', (x) => { going--; x ? no(new Error(`exit ${x}`)) : yes(JSON.parse(s)); }); }));
  let nights = 0, awake = 0; while (going) { const r = P.night(dir); if (r.slept) { nights++; done(dir, 1, 100 + nights); } else if (r.why === 'awake') awake++; await rest(5); }
  const ids = (await Promise.all(out)).flat(), h = writer(dir, 'looker'), got = new Set(P.entries(h).map((e) => e.id)); assert.ok(nights + awake > 0); assert.equal(ids.length, 120); assert.deepEqual(ids.filter((id) => !got.has(id)), []); assert.equal(P.status(h).dangling, 0); assert.equal(P.status(h).corrupt, 0);
  P.night(dir); assert.equal(marks(dir), 0);
});

test('nobody calls it: a log that is tended sleeps by itself when it is quiet, its tenders follow, and the next saying is answered', async (t) => {
  const dir = room(t), h = begin(dir); for (let i = 0; i < 6; i++) say(h, i); let over = false, ran = 0; const going = tend({ P, dir, part: 'a', stages, fold: async () => { ran++; }, stop: () => over }), R = reading(P, dir);
  const until = async (ok, what) => { for (const t0 = Date.now(); !ok(); await rest(10)) assert.ok(Date.now() - t0 < 60000, what); };
  try {
    await until(() => P.tiesOf(dir), 'it never slept'); await until(() => !fs.existsSync(path.join(dir, '.claim-sleep')), 'it never woke'); assert.equal(ran, 12); R.refresh(); assert.ok(R.sayings.length === 6 && R.sayings.every((s) => R.settled(s)));
    const s = say(h, 'after'); await until(() => { R.refresh(); return R.sayings.some((x) => x.id === s.id && R.settled(x)); }, 'she did not wake'); assert.equal(ran, 14, 'what was done before is not done again');
  } finally { over = true; await going; await until(() => !fs.existsSync(path.join(dir, '.claim-sleep')) || (() => { try { process.kill(+fs.readFileSync(path.join(dir, '.claim-sleep'), 'utf8'), 0); return false; } catch { return true; } })(), 'the sleeper stayed'); }
});
