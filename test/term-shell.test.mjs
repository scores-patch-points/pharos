// term-shell: terminal commands on anything in the pharos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as P from '../lib/pharos.mjs';
import { tokenize, parseLine, createShell, TERM_VERSION, cellOf, cellsForFace, CUBE_OPS, CUBE_MODES, CUBE_DOMAINS, CUBE_GRAINS } from '../lib/term-shell.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHELL_SRC = fs.readFileSync(path.join(ROOT, 'lib', 'term-shell.mjs'), 'utf8');
const CELLS = JSON.parse(fs.readFileSync(path.join(ROOT, 'cells.json'), 'utf8')).cells;

function scenario() {
  const store = P.memoryStore();
  const h = P.open('t', { store, writer: 'tester' });
  // open() already wove the frame + boot kinds (frame,kind,holon,retract)
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  const a = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'hello', body: { n: 1 } });
  P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'world', body: { n: 2 } });
  return { h, a };
}

function adapterFor(h) {
  return {
    cells: CELLS,
    ground: (o) => P.ground(h, o),
    status: () => P.status(h),
    frame: () => P.frame(h),
    fold: (f) => P.fold(h, f),
    get: (ref) => {
      const all = P.fold(h).entries;
      return all.filter((e) => e.id === ref || e.id.startsWith(ref) || e.addr === ref);
    },
    writers: () => P.status(h).writers,
    doors: () => ['pharos-core'],
    weave: (input) => P.weave(h, input),
    pwd: () => 't:memory',
  };
}

test('shell is portable: no Node-only imports or globals', () => {
  const code = SHELL_SRC.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.ok(!/from\s+['"]node:/.test(code), 'no node: imports');
  for (const bad of [/\bBuffer\b/, /\bprocess\b/, /\brequire\b/, /\bfs\./, /\bos\./, /\bpath\./]) assert.ok(!bad.test(code), `${bad} must not appear`);
});

test('tokenize respects quotes', () => {
  assert.deepEqual(tokenize('fold q="hello world" --limit 5'), ['fold', 'q=hello world', '--limit', '5']);
  assert.deepEqual(tokenize(`cat 'a b'`), ['cat', 'a b']);
});

test('parseLine handles --k v, --k=v and k=v', () => {
  const p = parseLine('fold --cell INS·Figure kind=note --limit=5 hello');
  assert.equal(p.cmd, 'fold');
  assert.equal(p.opts.cell, 'INS·Figure');
  assert.equal(p.opts.kind, 'note');
  assert.equal(p.opts.limit, '5');
  assert.deepEqual(p.args, ['hello']);
});

test('ls lists anything: cells, kinds, writers', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  assert.match(sh.run('ls cells').out, /INS·Figure/);
  assert.match(sh.run('ls kinds').out, /note/);
  assert.match(sh.run('ls writers').out, /tester/);
  assert.match(sh.run('ls').out, /kinds:/);
});

test('cat works on id prefix and on addr', () => {
  const { h, a } = scenario();
  const sh = createShell(adapterFor(h));
  assert.match(sh.run(`cat ${a.id.slice(0, 8)}`).out, /hello/);
  assert.match(sh.run('cat world').out, /world/);
  assert.match(sh.run('cat /addr/hello').out, /hello/);
  assert.equal(sh.run('cat nope-nope').code, 1);
});

test('fold filters and find shorthand hit anything by text', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  assert.match(sh.run('fold kind=note').out, /2 live/);
  assert.match(sh.run('fold addr=hello').out, /hello/);
  assert.match(sh.run('find world').out, /world/);
  assert.match(sh.run('fold --cell INS·Figure --limit 1').out, /showing 1/);
});

test('status, frame, ground, doors, pwd', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  const st = sh.run('status');
  assert.match(st.out, /writers=tester/);
  assert.match(st.out, /frames=1/);
  assert.match(sh.run('frame').out, /epoch=/);
  assert.match(sh.run('ground').out, /note/);
  assert.match(sh.run('doors').out, /pharos-core/);
  assert.equal(sh.run('pwd').out, 't:memory');
});

test('weave writes through the adapter; read-only hosts report a gap', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  const r = sh.run(`weave cell=INS·Figure kind=note addr=new body='{"n":3}'`);
  assert.equal(r.code, 0);
  assert.match(r.out, /wove /);
  const ro = createShell({ ...adapterFor(h) });
  delete ro.weave;
  const ro2 = createShell({ cells: CELLS });
  assert.match(ro2.run('weave cell=INS·Figure kind=note addr=x body=null').out, /gap/);
});

test('at stands at one entry by hash: of-chain, frontier, addr siblings', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  const a = P.fold(h, { addr: 'hello' }).entries[0];
  const c = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'reply', body: { n: 9 }, of: [a.id] });
  const r = sh.run(`at ${c.id.slice(0, 12)}`);
  assert.equal(r.code, 0);
  assert.match(r.out, new RegExp(a.id.slice(0, 8)));
  assert.match(r.out, /seen: \d+ ids/);
  assert.match(sh.run('at nope-nope').out, /no such entry/i);
  // an addr with several live entries is not a hash: directed to the history
  P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'dup', body: { n: 1 } });
  P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'dup', body: { n: 2 } });
  const r2 = sh.run('at dup');
  assert.equal(r2.code, 1);
  assert.match(r2.out, /log dup/);
});

test('fold --since keeps only what is causally after the cursor', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  const hello = P.fold(h, { addr: 'hello' }).entries[0];
  const r = sh.run(`fold kind=note --since ${hello.id}`);
  assert.equal(r.code, 0);
  assert.match(r.out, /since=/);
  assert.match(r.out, /frontier=/);
  assert.ok(!r.out.includes('addr=hello') || r.out.includes('addr=world'), r.out);
  assert.match(r.out, /world/);
  assert.equal(sh.run('fold --since nope-nope').code, 1);
  assert.equal(sh.run('help at').code, 0);
  assert.match(sh.run('help at').out, /of-chain/);
});

test('unknown command is a usage error; version is pinned', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  assert.equal(sh.run('frobnicate').code, 2);
  assert.match(sh.run('version').out, /^term-shell\/\d+/);
  assert.ok(TERM_VERSION.startsWith('term-shell/'));
});

test('cube parity: the shell derives every cell exactly as cells.json states it', () => {
  assert.equal(CELLS.length, 27);
  for (const c of CELLS) {
    const d = cellOf(c.op, c.grain);
    assert.equal(d.mode, c.mode, c.id);
    assert.equal(d.domain, c.domain, c.id);
    assert.equal(d.terrain, c.terrain, c.id);
    assert.equal(d.stance, c.stance, c.id);
  }
  assert.equal(CUBE_OPS.length, 9);
  assert.deepEqual(cellOf('NOPE', 'Figure'), { gap: 'unknown-spec', reason: 'no such operator: NOPE', known: [...CUBE_OPS] });
  assert.match(cellOf('INS', 'Bogus').reason, /no such grain/);
});

test('cell names the whole address; unknown is a gap, never a crash', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  const r = sh.run('cell INS·Figure');
  assert.equal(r.code, 0);
  assert.match(r.out, /Generate over Existence/);
  assert.match(r.out, /Entity/);
  assert.match(r.out, /Making/);
  assert.match(sh.run('cell INS.Figure').out, /Generate over Existence/);
  assert.equal(sh.run('cell ALT·Figure').code, 1);
  assert.match(sh.run('cell ALT·Figure').out, /no such operator/);
  assert.equal(sh.run('cell').code, 2);
});

test('fold reads faces: mode, domain, grain intersect over the same causal order', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  const gen = sh.run('fold mode=Generate');
  assert.equal(gen.code, 0);
  assert.match(gen.out, /mode=Generate/);
  assert.ok(gen.out.includes('hello') && gen.out.includes('world'));
  assert.ok(!gen.out.includes('kind:note'), 'DEF·Figure kinds are Differentiate, not Generate');
  assert.match(sh.run('fold domain=Existence').out, /hello/);
  assert.match(sh.run('fold grain=Figure kind=note').out, /2 live/);
  const contra = sh.run('fold cell=INS·Figure mode=Differentiate');
  assert.equal(contra.code, 0);
  assert.match(contra.out, /0 live/);
  assert.equal(sh.run('fold mode=Bogus').code, 2);
  assert.match(sh.run('fold mode=Bogus').out, /no such mode/);
  assert.deepEqual(cellsForFace({ mode: 'Relate', grain: 'Figure' }).ids, ['SIG·Figure', 'CON·Figure', 'EVA·Figure']);
});

test('a file address is an alias: decoration is stripped, misses suggest nearby aliases', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'src/app.js', body: { n: 9 } });
  for (const ref of ['./src/app.js', '/src/app.js', 'src/app.js/']) {
    const r = sh.run(`cat ${ref}`);
    assert.equal(r.code, 0, ref);
    assert.match(r.out, /src\/app\.js/);
  }
  const miss = sh.run('cat src/other');
  assert.equal(miss.code, 1);
  assert.match(miss.out, /no such entry: src\/other/);
  const near = sh.run('cat src/ap');
  assert.equal(near.code, 1);
  assert.match(near.out, /did you mean \(addrs in this pharos\): src\/app\.js/);
});

test('at stands on a hash and names the cube; log lists one alias oldest-first; diff compares bodies', () => {
  const { h } = scenario();
  const sh = createShell(adapterFor(h));
  const second = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'hello', body: { n: 10 } });
  assert.match(sh.run(`at ${second.id.slice(0, 12)}`).out, /Generate\/Existence/);
  const log = sh.run('log hello');
  assert.equal(log.code, 0);
  assert.match(log.out, /log hello — 2 versions, oldest first/);
  const rows = log.out.split('\n').slice(1);
  assert.ok(rows[0].includes('at=') && rows[1].includes('at='), 'two version rows');
  const d = sh.run(`diff world ${second.id.slice(0, 8)}`);
  assert.equal(d.code, 0);
  assert.match(d.out, /-.*"n": 2/);
  assert.match(d.out, /\+.*"n": 10/);
  assert.match(sh.run(`diff ${second.id} ${second.id}`).out, /identical \(same entry\)/);
  assert.equal(sh.run('diff hello nope-nope').code, 1);
  assert.equal(sh.run('diff hello').code, 2);
});

test('asof addresses the past: fold and log intersected with one cursor', () => {
  const { h, a } = scenario();
  const v2 = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'hello', body: { n: 10 } });
  const sh = createShell(adapterFor(h));
  const past = sh.run(`fold --asof ${a.id}`);
  assert.equal(past.code, 0);
  assert.match(past.out, new RegExp(`asof=${a.id.slice(0, 8)}`));
  assert.match(past.out, /live-as-of/);
  assert.ok(!past.out.includes('world'), 'world was woven after the cursor');
  assert.ok(past.out.includes(a.id.slice(0, 12)), 'the cursor entry itself is in its own past');
  const logThen = sh.run(`log hello --asof ${a.id}`);
  assert.equal(logThen.code, 0);
  assert.match(logThen.out, /1 version, oldest first/);
  const logNow = sh.run(`log hello --asof ${v2.id}`);
  assert.match(logNow.out, /2 versions/);
  const range = sh.run(`fold addr=hello since=${a.id} asof=${v2.id}`);
  assert.equal(range.code, 0);
  assert.ok(range.out.includes(v2.id.slice(0, 12)) && !range.out.includes(a.id.slice(0, 12)), 'range: after v1 up to v2');
  assert.equal(sh.run('fold --asof nope-nope').code, 1);
  assert.match(sh.run('fold --asof nope-nope').out, /unknown cursor/);
});

test('asof judges retractions inside the cursor\u2019s past: taken back then stays hidden then', () => {
  const { h, a } = scenario();
  const sh = createShell(adapterFor(h));
  const r1 = P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'r:1', body: {}, of: [a.id] });
  const v2 = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'hello', body: { n: 10 } });
  const c = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'then', body: { n: 0 } });
  P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'r:2', body: {}, of: [r1.id] });
  assert.ok(sh.run('log hello').out.includes(a.id.slice(0, 8)), 'control: hello v1 is live again now (its retraction was retracted)');
  const then = sh.run(`log hello --asof ${c.id}`);
  assert.equal(then.code, 0);
  assert.ok(!then.out.includes(a.id.slice(0, 8)), 'v1 was taken back as of the cursor, so it is hidden then');
  assert.ok(then.out.includes(v2.id.slice(0, 8)), 'v2 was live then, so it shows');
  assert.match(then.out, /1 version, oldest first/);
  const atV2 = sh.run(`log hello --asof ${v2.id}`);
  assert.match(atV2.out, /1 version/, 'as of v2 itself: v1 already taken back, v2 the only version');
  const now = sh.run('log hello');
  assert.match(now.out, /2 versions/);
  assert.match(sh.run(`fold --asof ${c.id}`).out, /live-as-of/);
  const atR1 = sh.run(`fold addr=hello --asof ${r1.id}`);
  assert.equal(atR1.code, 0, 'a retraction is a moment too, even one since retracted');
  assert.match(atR1.out, /0 live-as-of/);
});

test('cat and diff read through a cursor; the future is not in anyone\u2019s past', () => {
  const { h, a } = scenario();
  const v2 = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'hello', body: { n: 10 } });
  const sh = createShell(adapterFor(h));
  const c = sh.run(`cat hello asof=${a.id}`);
  assert.equal(c.code, 0);
  assert.match(c.out, /"n":1/);
  assert.match(c.out, new RegExp(`as of ${a.id.slice(0, 8)}`));
  const gone = sh.run(`cat world asof=${a.id}`);
  assert.equal(gone.code, 1, 'world was woven after the cursor');
  assert.match(gone.out, /no version of world as of/);
  const d = sh.run(`diff ${a.id.slice(0, 8)} ${v2.id.slice(0, 8)} asof=${v2.id}`);
  assert.equal(d.code, 0);
  assert.match(d.out, /-.*"n": 1/);
  assert.match(d.out, /asof=/);
  const early = sh.run(`diff hello ${v2.id.slice(0, 8)} asof=${a.id}`);
  assert.equal(early.code, 1);
  assert.match(early.out, /not in the past of/);
});

test('taken back after the cursor: still standing as of then, in every command', () => {
  const { h, a } = scenario();
  const sh = createShell(adapterFor(h));
  const kind = P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:later', body: { name: 'later', cell: 'INS·Figure' } });
  const v2 = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'hello', body: { n: 10 } });
  for (const [i, id] of [a.id, v2.id, kind.id].entries()) P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `r:${i}`, body: {}, of: [id] });
  assert.equal(sh.run('cat hello').code, 1, 'control: nothing at hello now');
  const f = sh.run(`fold addr=hello asof=${v2.id}`);
  assert.match(f.out, /2 live-as-of \(0 live now\)/);
  assert.ok(f.out.includes(a.id.slice(0, 12)) && f.out.includes(v2.id.slice(0, 12)));
  assert.match(sh.run(`log hello asof=${v2.id}`).out, /2 versions/);
  assert.match(sh.run(`cat hello asof=${a.id}`).out, /"n":1\b/);
  assert.match(sh.run(`cat ${a.id.slice(0, 12)} asof=${v2.id}`).out, /"n":1\b/);
  assert.match(sh.run(`diff ${a.id.slice(0, 12)} hello asof=${v2.id}`).out, /\+.*"n": 10/);
  assert.match(sh.run(`ground asof=${v2.id}`).out, /kinds: .*later/);
  const since = sh.run(`fold addr=hello since=${a.id} asof=${v2.id}`);
  assert.ok(since.code === 0 && since.out.includes(v2.id.slice(0, 12)), 'a since cursor taken back later still cuts the range');
  const learned = createShell({ ...adapterFor(h), circa: () => ({ cursor: a.id, evidence: 'e' }) });
  assert.match(learned.run('circa "x"').out, /"n":1\b/);
});

test('a cursor taken back by then, or not yet woven, is named as such', () => {
  const { h, a } = scenario();
  const sh = createShell(adapterFor(h));
  P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'r:1', body: {}, of: [a.id] });
  const c = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'then', body: { n: 0 } });
  assert.match(sh.run(`cat ${a.id.slice(0, 12)} asof=${c.id}`).out, /was taken back as of/);
  assert.match(sh.run(`cat ${c.id.slice(0, 12)} asof=${a.id}`).out, /woven afterwards/);
  assert.match(sh.run(`cat hello asof=${c.id}`).out, new RegExp(`hello as of ${c.id.slice(0, 8)}`), 'a miss in the past says which past');
});

test('a host that cannot read as of a cursor says so, and never shows the present as the past', () => {
  const { h, a } = scenario();
  const blind = createShell({ ...adapterFor(h), fold: ({ asof, ...f } = {}) => P.fold(h, f) });
  for (const cmd of ['fold', 'cat hello', 'log hello', 'diff hello world', 'ground', 'find hello']) {
    const r = blind.run(`${cmd} --asof ${a.id}`);
    assert.equal(r.code, 1, cmd);
    assert.match(r.out, /gap: .*as of a cursor/, cmd);
  }
  const g = createShell({ ...adapterFor(h), ground: () => P.ground(h) }).run(`ground --asof ${a.id}`);
  assert.equal(g.code, 1);
  assert.match(g.out, /gap: .*as of a cursor/);
});

test('ground asof: kinds, holons and frontier as they stood then', () => {
  const { h, a } = scenario();
  const sh = createShell(adapterFor(h));
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:later', body: { name: 'later', cell: 'INS·Figure' } });
  assert.match(sh.run('ground').out, /later/, 'control: the kind exists now');
  const g = sh.run(`ground asof=${a.id}`);
  assert.equal(g.code, 0);
  assert.match(g.out, new RegExp(`as of ${a.id.slice(0, 8)}`));
  assert.match(g.out, /note/);
  assert.ok(!g.out.includes('later'), 'the later kind had not been declared at the cursor');
  assert.match(g.out, /frontier=\d+ \(live, as of/);
});

test('circa resolves words through the adapter learner, or names the gap', () => {
  const { h, a } = scenario();
  const sh = createShell(adapterFor(h));
  assert.equal(sh.run('circa "the hello version"').code, 1);
  assert.match(sh.run('circa "the hello version"').out, /no learner on this host/);
  assert.match(sh.run('cat hello --circa "x"').out, /no learner on this host/);
  assert.match(sh.run('at circa "x"').out, /no learner on this host/);
  const learned = createShell({ ...adapterFor(h), circa: (text) => ({ cursor: a.id, evidence: `matched ${text}` }) });
  const f = learned.run('fold --circa "the hello version"');
  assert.equal(f.code, 0);
  assert.match(f.out, /circa "the hello version" →/);
  assert.match(f.out, /matched the hello version/);
  const c = learned.run('circa "the hello version"');
  assert.equal(c.code, 0);
  assert.match(c.out, new RegExp(a.id));
  const standing = learned.run('at circa "the hello version"');
  assert.equal(standing.code, 0);
  assert.match(standing.out, /of: -|of \(\d+\):/);
  assert.equal(sh.run('fold --asof nope --circa "x"').code, 2);
  assert.match(sh.run('fold --asof nope --circa "x"').out, /two ways/);
});

test('circa is wired in on the Node host: words resolve to the latest live match, with evidence', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-term-circa-'));
  const term = path.join(ROOT, 'tools', 'pharos-term.mjs');
  const bin = path.join(ROOT, 'bin', 'pharos.mjs');
  const run = (args) => spawnSync('node', [term, '--dir', dir, ...args], { encoding: 'utf8' });
  spawnSync('node', [bin, 'init', '--dir', dir, '--writer', 'tester'], { encoding: 'utf8' });
  spawnSync('node', [bin, 'weave', '--dir', dir, '--writer', 'tester', '--cell', 'DEF·Figure', '--kind', 'kind', '--addr', 'kind:note', '--body', '{"name":"note","cell":"INS·Figure"}'], { encoding: 'utf8' });
  spawnSync('node', [bin, 'weave', '--dir', dir, '--writer', 'tester', '--cell', 'INS·Figure', '--kind', 'note', '--addr', 'svc', '--body', '{"t":"first deploy"}'], { encoding: 'utf8' });
  spawnSync('node', [bin, 'weave', '--dir', dir, '--writer', 'tester', '--cell', 'INS·Figure', '--kind', 'note', '--addr', 'svc', '--body', '{"t":"second deploy"}'], { encoding: 'utf8' });
  const c = run(['circa', 'deploy']);
  assert.equal(c.status, 0, c.stderr);
  assert.match(c.stdout, /circa "deploy" → [0-9a-f]{12}/);
  assert.match(c.stdout, /2 live matches/);
  assert.match(c.stdout, /second deploy/);
  const f = run(['fold', '--circa', 'deploy']);
  assert.equal(f.status, 0, f.stderr);
  assert.match(f.stdout, /live-as-of/);
  assert.match(f.stdout, /2 live matches/);
  assert.match(f.stdout, /first deploy/);
  assert.match(f.stdout, /second deploy/);
  const one = run(['at', 'circa', 'second deploy']);
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /second deploy/);
  const miss = run(['circa', 'nothing matches this anywhere']);
  assert.notEqual(miss.status, 0);
  assert.match(miss.stdout + miss.stderr, /resolved to nothing/);
  const logged = P.open('circa-test', { dir: path.join(dir, 'circa'), writer: 'reader', frame: false });
  const rows = P.fold(logged, { kind: 'circa' }).entries;
  assert.equal(rows.length, 2, 'one row per distinct resolution (the repeated "deploy" question dedups: identical content weaves once)');
  assert.deepEqual(rows.map((e) => e.body.query).sort(), ['deploy', 'second deploy']);
  const row = rows.find((e) => e.body.query === 'deploy');
  assert.ok(row, 'the deploy resolution is in the log');
  const body = row.body;
  assert.equal(body.query, 'deploy');
  assert.ok(body.cursor && typeof body.cursor === 'string' && body.cursor.length === 64);
  assert.deepEqual(body.learner.name, 'pharos-term-text');
  assert.ok(body.corpus.live >= 1 && Array.isArray(body.corpus.frontier));
  assert.ok(body.candidates.length >= 1 && body.candidateTotal >= 1);
  assert.match(body.evidence || '', /live match/);
  const main = P.fold(P.open('circa-test', { dir, writer: 'reader', frame: false }), { kind: 'circa' }).entries;
  assert.equal(main.length, 0, 'reading never rewrites what was read');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('tools/pharos-term passes command flags through and keeps tool flags working in any position', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-term-flags-'));
  const term = path.join(ROOT, 'tools', 'pharos-term.mjs');
  const bin = path.join(ROOT, 'bin', 'pharos.mjs');
  const run = (args) => spawnSync('node', [term, '--dir', dir, ...args], { encoding: 'utf8' });
  spawnSync('node', [bin, 'init', '--dir', dir, '--writer', 'tester'], { encoding: 'utf8' });
  spawnSync('node', [bin, 'weave', '--dir', dir, '--writer', 'tester', '--cell', 'DEF·Figure', '--kind', 'kind', '--addr', 'kind:note', '--body', '{"name":"note","cell":"INS·Figure"}'], { encoding: 'utf8' });
  spawnSync('node', [bin, 'weave', '--dir', dir, '--writer', 'tester', '--cell', 'INS·Figure', '--kind', 'note', '--addr', 'x', '--body', '{"n":1}'], { encoding: 'utf8' });
  spawnSync('node', [bin, 'weave', '--dir', dir, '--writer', 'tester', '--cell', 'INS·Figure', '--kind', 'note', '--addr', 'x', '--body', '{"n":2}'], { encoding: 'utf8' });
  const limited = run(['fold', 'kind=note', '--limit', '1']);
  assert.equal(limited.status, 0, limited.stderr);
  assert.match(limited.stdout, /showing 1/);
  const before = run(['--json', 'status']);
  assert.equal(before.status, 0, before.stderr);
  assert.deepEqual(JSON.parse(before.stdout).code, 0);
  const after = run(['status', '--json']);
  assert.equal(after.status, 0, after.stderr);
  assert.deepEqual(JSON.parse(after.stdout).code, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('circa resolutions carry a replayable receipt on the result', () => {
  const { h, a } = scenario();
  const sh = createShell({ ...adapterFor(h),
    circa: (text) => ({ cursor: a.id, evidence: `matched ${text}`, learner: { name: 'test-learner', version: '7' }, candidates: [{ id: a.id, addr: 'hello' }] }),
  });
  const r = sh.run('circa "hello there"');
  assert.equal(r.code, 0);
  assert.ok(r.circa, 'the receipt rides on the result, not just the prose');
  assert.equal(r.circa.query, 'hello there');
  assert.equal(r.circa.cursor, a.id);
  assert.deepEqual(r.circa.learner, { name: 'test-learner', version: '7' });
  assert.ok(r.circa.corpus.live >= 7, 'the fingerprint says what the learner saw');
  assert.ok(Array.isArray(r.circa.corpus.frontier) && r.circa.corpus.frontier.length >= 1);
  assert.deepEqual(r.circa.candidates, [{ id: a.id, addr: 'hello' }]);
  assert.equal(r.circa.shell, TERM_VERSION);
  const f = sh.run('fold --circa "hello there"');
  assert.equal(f.code, 0);
  assert.equal(f.circa.query, 'hello there', 'every command that used circa carries the same receipt');
  const bare = createShell({ ...adapterFor(h), circa: () => ({ cursor: a.id, evidence: '' }) });
  assert.deepEqual(bare.run('circa "x"').circa.learner, { name: 'unknown', version: 'unknown' }, 'no stated identity is recorded as unknown, never invented');
});

test('tools/pharos-term.mjs runs single-shot terminal commands on a folder log', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-term-'));
  const term = path.join(ROOT, 'tools', 'pharos-term.mjs');
  const bin = path.join(ROOT, 'bin', 'pharos.mjs');
  const run = (args) => spawnSync('node', [term, '--dir', dir, ...args], { encoding: 'utf8' });
  spawnSync('node', [bin, 'init', '--dir', dir, '--writer', 'tester'], { encoding: 'utf8' });
  spawnSync('node', [bin, 'weave', '--dir', dir, '--writer', 'tester', '--cell', 'DEF·Figure', '--kind', 'kind', '--addr', 'kind:note', '--body', '{"name":"note","cell":"INS·Figure"}'], { encoding: 'utf8' });
  spawnSync('node', [bin, 'weave', '--dir', dir, '--writer', 'tester', '--cell', 'INS·Figure', '--kind', 'note', '--addr', 'hello', '--body', '{"n":1}'], { encoding: 'utf8' });
  assert.match(run(['status']).stdout, /live=7/);
  assert.match(run(['status']).stdout, /writers=tester/);
  assert.match(run(['ls', 'kinds']).stdout, /note/);
  assert.match(run(['cat', 'hello']).stdout, /hello/);
  assert.match(run(['find', 'hello']).stdout, /hello/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- reading and comparing whole files

const source = (n, change = {}) => Array.from({ length: n }, (_, i) => change[i + 1] ?? `const line${i + 1} = ${i + 1};`).join('\n') + '\n';
function fileScenario(...bodies) {
  const h = P.open('t', { store: P.memoryStore(), writer: 'tester' });
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:file', body: { name: 'file', cell: 'INS·Figure' } });
  const ids = bodies.map((body, i) => P.weave(h, { cell: 'INS·Figure', kind: 'file', addr: `file${i}`, body }).id.slice(0, 12));
  return { h, ids, sh: createShell(adapterFor(h)) };
}
const changes = (out) => out.split('\n').filter((l) => /^[-+@]/.test(l));

test('cat prints the whole entry: a file as its own lines, anything else in full', () => {
  const text = source(300);
  const long = { end: 'last', list: Array.from({ length: 100 }, (_, i) => i) }; // keys as the log keeps them: sorted
  const { sh } = fileScenario({ text }, text, long);
  for (const addr of ['file0', 'file1']) assert.ok(sh.run(`cat ${addr}`).out.endsWith(`\n${text}`), `${addr}: the text, exactly and unindented`);
  assert.ok(sh.run('cat file2').out.endsWith(JSON.stringify(long)), 'a long structured body is not cut off');
});

test('cat opens out a multi-line field that sits beside other fields', () => {
  const { sh } = fileScenario({ name: 'a.js', text: 'one\ntwo' });
  assert.match(sh.run('cat file0').out, /"name": "a\.js"\n  "text": \|\n    one\n    two\n\}$/);
});

test('diff compares lines, numbered as the file numbers them', () => {
  const { sh, ids } = fileScenario({ text: source(40) }, { text: source(40, { 25: 'const line25 = 999;' }) }, { text: source(40, { 10: 'const line10 = 10;\nadded();' }) });
  assert.deepEqual(changes(sh.run(`diff ${ids[0]} ${ids[1]}`).out), ['@@ -25 +25 @@', '- const line25 = 25;', '+ const line25 = 999;']);
  assert.deepEqual(changes(sh.run(`diff ${ids[0]} ${ids[2]}`).out), ['@@ -11 +11 @@', '+ added();']);
});

test('diff handles a long file with a small change, and refuses only a huge difference', () => {
  const { sh, ids } = fileScenario(source(9000), source(9000, { 4500: 'changed();' }), source(9000).replaceAll('const', 'let'));
  assert.deepEqual(changes(sh.run(`diff ${ids[0]} ${ids[1]}`).out), ['@@ -4500 +4500 @@', '- const line4500 = 4500;', '+ changed();']);
  const huge = sh.run(`diff ${ids[0]} ${ids[2]}`);
  assert.equal(huge.code, 1);
  assert.match(huge.out, /diff refused/);
});

test('diff of structured bodies goes field by field and line by line', () => {
  const { sh, ids } = fileScenario({ name: 'a', text: 'one\ntwo\nthree' }, { name: 'a', text: 'one\n2\nthree' });
  assert.deepEqual(changes(sh.run(`diff ${ids[0]} ${ids[1]}`).out), ['-     two', '+     2']);
});

test('line endings: cat reads past them, diff shows that they changed', () => {
  const { sh, ids } = fileScenario({ text: 'a\r\nb\r\n' }, { text: 'a\nb\n' });
  assert.ok(sh.run('cat file0').out.endsWith('\na\nb\n'));
  assert.deepEqual(changes(sh.run(`diff ${ids[0]} ${ids[1]}`).out), ['@@ -1 +1 @@', '- a\\x0d', '- b\\x0d', '+ a', '+ b']);
});

test('nothing in the log can drive the reader’s terminal', () => {
  const { sh, ids } = fileScenario('\u001b]0;owned\u0007\u009b2J\n', { note: '\u001b[31m' }, 'plain\n');
  for (const cmd of ['cat file0', 'cat file1', 'fold', `at ${ids[0]}`, `diff ${ids[0]} ${ids[2]}`]) {
    const { out } = sh.run(cmd);
    assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(out), cmd);
  }
  assert.ok(sh.run('clear').out.includes('\u001b'), 'the shell’s own clear still works');
});

test('an as-of read says first when this copy does not hold the whole past', () => {
  const { h } = scenario();
  const other = P.open('t', { store: P.memoryStore(), writer: 'other' });
  P.merge(other, h);
  const theirs = P.weave(other, { cell: 'INS·Figure', kind: 'note', addr: 'plan', body: { n: 3 } });
  P.merge(h, other);
  const mine = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'report', body: { n: 4 } });
  const copy = P.open('t', { store: P.memoryStore(), writer: 'reader', frame: false });
  P.appendTo(copy, 'tester.phr', P.entries(h).filter((e) => e.by === 'tester'));
  const sh = createShell(adapterFor(copy));
  for (const cmd of ['fold', 'cat report', 'log report', 'ground', 'cat plan']) {
    const r = sh.run(`${cmd} --asof ${mine.id}`);
    assert.match(r.out, /^gap: \d+ entr/, cmd); // a miss is warned too: it may be what is missing
    assert.ok(r.missing.includes(theirs.id), cmd);
  }
  assert.doesNotMatch(sh.run('fold').out, /gap:/, 'the next read starts clean');
  assert.doesNotMatch(createShell(adapterFor(h)).run(`fold --asof ${mine.id}`).out, /gap:/, 'a whole copy has nothing to warn of');
});
