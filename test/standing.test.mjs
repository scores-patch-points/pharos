// standing: a declared step is started, answers, is sent home when nothing is wanted, and is started again when it is; two openers of one log have one set between them. A toy part; no one's code.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { pathToFileURL, fileURLToPath } from 'node:url';
import * as P from '../lib/pharos.mjs'; import { follow, openStanding } from '../instance/standing.mjs';
const LIB = pathToFileURL(fileURLToPath(new URL('../lib/pharos.mjs', import.meta.url))).href, rest = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms; await rest(20)) if (f()) return true; return false; };
const STEP = `const P = await import(process.env.LIB), dir = process.argv[2], h = P.open('k', { dir, writer: 'toy', members: false }), done = new Set();
for (const k of ['toy.here', 'toy.done']) if (!P.hasKind(h, k)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:' + k, body: { name: k, cell: 'INS·Figure' } });
P.weave(h, { cell: 'INS·Figure', kind: 'toy.here', addr: 'here:' + process.pid, body: { pid: process.pid } }); console.log('here'); process.stdin.resume(); process.stdin.on('end', () => process.exit(0));
for (;;) { for (const e of P.entries(h)) if (e.kind === 'other.to_do' && !done.has(e.id)) { done.add(e.id); if (P.entries(h).some((x) => x.kind === 'toy.done' && x.body.ask === e.id)) continue; if (e.body.die && !P.entries(h).some((x) => x.kind === 'toy.here' && x.body.pid !== process.pid)) process.exit(3); P.weave(h, { cell: 'INS·Figure', kind: 'toy.done', addr: 'done:' + e.id, of: [e.id], body: { ask: e.id } }); } await new Promise((r) => setTimeout(r, 20)); }`;
const setUp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'standing-')), at = path.join(dir, 'part'), log = path.join(dir, 'log'); fs.mkdirSync(at); fs.mkdirSync(log); fs.writeFileSync(path.join(at, 'step.mjs'), STEP);
  const h = P.open('k', { dir: log, writer: 'asker', members: false }); P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:other.to_do', body: { name: 'other.to_do', cell: 'INS·Figure' } });
  const said = [], open = (more = {}) => openStanding({ ...more, dir: log, steps: [{ part: 'toy', name: 'does', dir: at, file: 'step.mjs', answers: { '.to_do': 'toy.done' }, rest: 0.3 }], envFor: () => ({ LIB, PATH: process.env.PATH }), say: (t) => said.push(t), every: 30 });
  let n = 0; const ask = (more = {}) => P.weave(h, { cell: 'INS·Figure', kind: 'other.to_do', addr: `to_do:${n++}`, body: { n, ...more } }), all = (k) => P.entries(h).filter((e) => e.kind === k); return { dir, log, h, open, ask, all, said }; };

test('started once when the log is opened, sent home at rest, started again when something is asked, and one set for one log', async () => {
  const T = setUp(), a = T.open(), b = T.open(); try {
    assert.ok(await until(() => T.all('toy.here').length === 1)); assert.deepEqual(Object.keys(b.running()), []); // the first to open it has them
    assert.ok(await until(() => !Object.keys(a.running()).length)); assert.equal(await a.wait(5000), true);
    const e = T.ask(); assert.ok(await until(() => T.all('toy.done').some((x) => x.body.ask === e.id))); assert.equal(T.all('toy.here').length, 2);
    a.close(); const f = T.ask(); assert.ok(await until(() => T.all('toy.done').some((x) => x.body.ask === f.id))); assert.equal(T.all('toy.here').length, 3); // the other door took over
    assert.deepEqual(T.said, []);
  } finally { a.close(); b.close(); fs.rmSync(T.dir, { recursive: true, force: true }); }
});
test('one that stops while it is wanted is started again, and that is said', async () => {
  const T = setUp(), a = T.open(); try { const e = T.ask({ die: true }); assert.ok(await until(() => T.all('toy.done').some((x) => x.body.ask === e.id))); assert.equal(T.said.length, 1); assert.match(T.said[0], /exit 3/); } finally { a.close(); fs.rmSync(T.dir, { recursive: true, force: true }); }
});
test('following a log gives every entry once, as it grows, whatever the stretch it is read by', () => {
  const T = setUp(), got = [], F = follow(T.log, (e) => got.push(e.id)); F.more(); for (let i = 0; i < 50; i++) { T.ask({ text: 'x'.repeat(i * 40) }); if (i % 7 === 0) F.more(); } F.more(); assert.equal(F.more(), 0);
  assert.deepEqual([...got].sort(), P.entries(T.h).map((e) => e.id).sort()); fs.rmSync(T.dir, { recursive: true, force: true });
});
test('whoever speaks goes first: a step lets the saying go by; a door that is gone holds nobody up, and speaking is not work left to do', async () => {
  const T = setUp(), a = T.open(); try {
    let went = false; const over = P.speaking(T.log), way = P.giveWay(T.log).then(() => { went = true; }); await rest(150); assert.equal(went, false); assert.equal(await a.wait(5000), true); over(); await way; assert.equal(went, true);
    fs.writeFileSync(path.join(T.log, '.claim-speaking-1x'), '999999999'); await P.giveWay(T.log); fs.writeFileSync(path.join(T.log, '.claim-speaking-2x'), ''); await P.giveWay(T.log); await P.giveWay(path.join(T.log, 'not-there'));
  } finally { a.close(); fs.rmSync(T.dir, { recursive: true, force: true }); }
});
test('what was asked and not answered when an instance ended is taken up by the next one, and what was answered is not done again', async () => {
  const T = setUp(), a = T.open(); try { const e = T.ask(); assert.ok(await until(() => T.all('toy.done').some((x) => x.body.ask === e.id))); a.close(); const f = T.ask(), b = T.open(); try { assert.ok(await until(() => T.all('toy.done').some((x) => x.body.ask === f.id))); assert.equal(await b.wait(5000), true); assert.deepEqual(T.all('toy.done').map((x) => x.body.ask), [e.id, f.id]); } finally { b.close(); } } finally { a.close(); fs.rmSync(T.dir, { recursive: true, force: true }); }
});

test('where memory is short nothing is learnt ahead, what somebody waits for is done all the same, and when there is room again it goes on', async () => {
  const T = setUp(); let free = 1e9; const a = T.open({ free: () => free }); try {
    T.ask({ later: true }); await rest(400); assert.equal(T.all('toy.here').length, 0, 'not started, though the log was opened and something was asked'); assert.equal(T.said.filter((t) => t.includes('memory to spare')).length, 1, 'and that is said, once'); assert.ok(a.quiet(), 'a door need not wait for it');
    T.ask(); assert.ok(await until(() => T.all('toy.done').length >= 1), 'somebody waits for this one'); assert.ok(await until(() => !Object.keys(a.running()).length), 'then it goes');
    const had = T.all('toy.here').length; T.ask({ later: true }); await rest(300); assert.equal(T.all('toy.here').length, had, 'still short'); free = 8e9; assert.ok(await until(() => T.all('toy.done').length === 3), 'room again: what was left is done');
  } finally { a.close(); fs.rmSync(T.dir, { recursive: true, force: true }); } });

test('a step a door keeps itself on the log is not run twice; one that leaves what is for later is run for that only; when the door\'s is gone, this one takes over', async () => {
  const T = setUp(), { spawn } = await import('node:child_process'), other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e3)']), mark = path.join(T.log, `.served-${other.pid}`), step = path.join(T.dir, 'part', 'step.mjs'); let free = 8e9;
  fs.writeFileSync(mark, JSON.stringify({ step, leaves: false })); const a = T.open({ free: () => free }); try {
    T.ask(); T.ask({ later: true }); await rest(400); assert.equal(T.all('toy.here').length, 0, 'the door does both');
    free = 1e9; fs.writeFileSync(mark, JSON.stringify({ step, leaves: true })); await rest(300); assert.equal(T.all('toy.here').length, 0, 'the door does the one, and there is no room for the other');
    other.kill('SIGKILL'); assert.ok(await until(() => T.all('toy.done').length === 2), 'nobody else is there now'); assert.ok(!fs.existsSync(mark), 'and the mark is cleared');
  } finally { other.kill('SIGKILL'); a.close(); fs.rmSync(T.dir, { recursive: true, force: true }); } });
