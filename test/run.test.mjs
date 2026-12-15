// put and run: a script from the log, on files from the log, sandboxed, with what it printed recorded against both.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as P from '../lib/pharos.mjs';
import { createShell } from '../lib/term-shell.mjs';
import { available, runPortable, runSandboxed } from '../tools/sandbox.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const skip = !available() && 'needs macOS sandbox-exec';
const adapterFor = (h, more = {}) => ({
  fold: (f) => P.fold(h, f), ground: (o) => P.ground(h, o), weave: (i) => P.weave(h, i), exec: runSandboxed,
  get: (r) => P.fold(h).entries.filter((e) => e.id === r || e.id.startsWith(r) || e.addr === r), ...more,
});
function setup(writer = 'w', store = P.memoryStore(), more = {}) {
  const h = P.open('t', { store, writer });
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:file', body: { name: 'file', cell: 'INS·Figure' } });
  const put = (addr, text) => P.weave(h, { cell: 'INS·Figure', kind: 'file', addr, body: { text } });
  return { h, put, sh: createShell(adapterFor(h, more)) };
}
const runs = (h) => P.fold(h, { kind: 'run' }).entries;
const SUM = `const fs = require('fs');
const n = fs.readFileSync('data/nums.txt', 'utf8').trim().split('\\n').map(Number);
console.log('sum ' + n.reduce((a, b) => a + b, 0));
fs.writeFileSync('count.txt', String(n.length));
`;

// What `run` does around a script (records it, picks the moment, spots a repeat, notes a failure) is the same in
// either sandbox, so it is checked in both: the portable one on every system, the native one where there is one.
for (const [kind, exec, recordedAs, skipped] of [['portable', runPortable, 'wasm', false], ['native', runSandboxed, 'macos-seatbelt', skip]]) {
  const fresh = () => setup('w', P.memoryStore(), { exec });

  test(`${kind}: a script from the log runs on files from the log; the output is recorded against both`, { skip: skipped }, () => {
    const { h, put, sh } = fresh();
    const script = put('sum.js', SUM), data = put('data/nums.txt', '1\n2\n3\n');
    const r = sh.run('run sum.js');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^run sum\.js by w on 1 file /, 'whose code this is, before what it said');
    assert.match(r.out, /sum 6/);
    assert.match(r.out, /wrote: count\.txt/);
    const [rec] = runs(h);
    assert.equal(rec.body.sandbox, recordedAs, 'run in the sandbox this case names');
    assert.deepEqual(rec.of, [script.id, data.id].sort(), 'exactly what it was given');
    assert.equal(rec.body.stdout, 'sum 6\n');
    assert.equal(rec.body.exit, 0);
    assert.deepEqual(rec.body.wrote, { 'count.txt': '3' });
    assert.equal(rec.body.scriptId, script.id);
  });

  test(`${kind}: --asof sets the moment of the files; the script is the version named`, { skip: skipped }, () => {
    const { h, put, sh } = fresh();
    const v1 = put('sum.js', SUM);
    const then = put('data/nums.txt', '1\n2\n');
    put('data/nums.txt', '10\n20\n');
    P.weave(h, { cell: P.ground(h).kinds.find((k) => k.name === 'retract').cell, kind: 'retract', addr: 'r:1', body: {}, of: [then.id] });
    assert.match(sh.run('run sum.js').out, /sum 30/);
    assert.match(sh.run(`run sum.js --asof ${then.id}`).out, /sum 3\b/, 'the files as they stood, one since withdrawn');
    put('sum.js', "console.log('new script')");
    assert.match(sh.run(`run sum.js --asof ${then.id}`).out, /new script/, 'today\u2019s script on that day\u2019s files');
    assert.match(sh.run(`run ${v1.id.slice(0, 16)}`).out, /sum 30/, 'that script on today\u2019s files');
  });

  test(`${kind}: the same inputs giving the same output record nothing new`, { skip: skipped }, () => {
    const { h, put, sh } = fresh();
    put('same.js', "console.log('steady')");
    put('dice.js', 'console.log(Math.random())');
    sh.run('run same.js');
    const count = P.entries(h).length;
    assert.match(sh.run('run same.js').out, /same output as run/);
    assert.equal(P.entries(h).length, count, 'nothing new woven');
    // dice.js and same.js are each other's inputs: every file in the log is given to a run.
    // The portable engine fixes its random numbers, so a repeat is the same; real Node's are not, and that is said.
    sh.run('run dice.js');
    assert.match(sh.run('run dice.js').out, kind === 'portable' ? /same output as run/ : /DIFFERS from run/);
  });

  test(`${kind}: a run that fails or never ends is recorded as that`, { skip: skipped }, () => {
    const { put, sh, h } = fresh();
    put('bad.js', "console.error('no'); process.exit(3)");
    put('spin.js', 'for (;;) {}');
    const bad = sh.run('run bad.js');
    assert.equal(bad.code, 1);
    assert.match(bad.out, /exit 3/);
    assert.equal(runs(h)[0].body.stderr, 'no\n');
    const spin = sh.run('run spin.js --timeout 1');
    assert.equal(spin.code, 1);
    assert.match(spin.out, /timed out/);
    assert.equal(sh.run('run spin.js --timeout soon').code, 2);
  });
}

// the warning itself needs no sandbox: a stand-in that answers differently each time
test('a different output from the same script, inputs and engine is called out', () => {
  let n = 0;
  const exec = () => ({ runtime: 'stand-in', sandbox: 'stand-in', exit: 0, stdout: `${n++}\n`, stderr: '', wrote: {}, timedOut: false, truncated: false });
  const { put, sh } = setup('w', P.memoryStore(), { exec });
  put('a.js', '');
  sh.run('run a.js');
  assert.match(sh.run('run a.js').out, /DIFFERS from run/);
});

test('a run can see nothing but its files', { skip }, async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-outside-')));
  const server = net.createServer((s) => s.destroy());
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  try {
    fs.writeFileSync(path.join(dir, 'secret'), 'TOPSECRET');
    const probe = `const fs = require('fs'), net = require('net'), cp = require('child_process');
const t = (n, f) => { try { f(); console.log(n + ' ALLOWED'); } catch (e) { console.log(n + ' blocked'); } };
t('read', () => fs.readFileSync(${JSON.stringify(path.join(dir, 'secret'))}));
t('write', () => fs.writeFileSync(${JSON.stringify(path.join(dir, 'out'))}, 'x'));
t('spawn', () => cp.execFileSync('/bin/sh', ['-c', 'true']));
t('spawn-self', () => cp.execFileSync(process.execPath, ['-e', '0']));
t('stat', () => fs.statSync(${JSON.stringify(path.join(dir, 'secret'))})); // its size and date are not the script's either
t('env', () => { if (!process.env.PHAROS_TEST_SECRET) throw new Error('unset'); });
net.connect(${server.address().port}, '127.0.0.1').on('connect', function () { console.log('net ALLOWED'); this.destroy(); }).on('error', () => console.log('net blocked'));
`;
    process.env.PHAROS_TEST_SECRET = 'leak';
    // control: the probe does all of it when nothing stops it, so "blocked" means something
    fs.writeFileSync(path.join(dir, 'probe.js'), probe);
    const free = spawnSync(process.execPath, [path.join(dir, 'probe.js')], { encoding: 'utf8' }).stdout;
    assert.equal(free.split('\n').filter((l) => l.endsWith('ALLOWED')).length, 7, free);
    fs.rmSync(path.join(dir, 'out'));
    const { put, sh, h } = setup();
    put('probe.js', probe);
    const r = sh.run('run probe.js');
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(runs(h)[0].body.stdout.trim().split('\n').sort(), ['env blocked', 'net blocked', 'read blocked', 'spawn blocked', 'spawn-self blocked', 'stat blocked', 'write blocked']);
    assert.ok(!fs.existsSync(path.join(dir, 'out')));
  } finally {
    delete process.env.PHAROS_TEST_SECRET;
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('what a script leaves behind is read without following its links', { skip }, () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-outside-')));
  try {
    fs.writeFileSync(path.join(dir, 'secret'), 'TOPSECRET');
    const { put, sh, h } = setup();
    put('link.js', `const fs = require('fs'); fs.symlinkSync(${JSON.stringify(path.join(dir, 'secret'))}, 'stolen'); fs.symlinkSync(${JSON.stringify(dir)}, 'folder');`);
    assert.equal(sh.run('run link.js').code, 0);
    const [rec] = runs(h);
    assert.ok(!JSON.stringify(rec.body).includes('TOPSECRET'));
    assert.deepEqual(Object.keys(rec.body.wrote).sort(), ['folder', 'stolen']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an error names no temporary folder, so the same failure reads as the same', { skip }, () => {
  const { put, sh } = setup();
  put('throws.js', "throw new Error('boom')");
  assert.doesNotMatch(sh.run('run throws.js').out, /pharos-run-/);
  assert.match(sh.run('run throws.js').out, /same output as run/);
});

test('python scripts run too', { skip: skip || (spawnSync('python3', ['-V']).status !== 0 && 'no python3') }, () => {
  const { put, sh } = setup();
  put('helper.py', 'def twice(n):\n    return 2 * n\n');
  put('main.py', 'from helper import twice\nprint(twice(21))\n');
  const r = sh.run('run main.py');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\n42\n/);
});

test('refused, never guessed', () => {
  const { h, put, sh } = setup();
  assert.match(sh.run('run nothing.js').out, /no such entry|no script/);
  assert.match(createShell(adapterFor(h, { exec: undefined })).run('run x.js').out, /gap: .*no sandbox/);
  // two writers change one file, neither having seen the other
  const other = P.open('t', { store: P.memoryStore(), writer: 'other' });
  put('a.js', '1');
  P.merge(other, h);
  put('a.js', '2');
  P.weave(other, { cell: 'INS·Figure', kind: 'file', addr: 'a.js', body: { text: '3' } });
  P.merge(h, other);
  const clash = sh.run('run a.js');
  assert.equal(clash.code, 1);
  assert.match(clash.out, /two versions of a\.js/);
  assert.equal(runs(h).length, 0);
  const s = setup();
  s.put('ok.js', '1');
  s.put('../escape.js', '1');
  assert.match(s.sh.run('run ok.js').out, /\.\.\/escape\.js/, 'a name that would leave the folder');
  assert.equal(runs(s.h).length, 0);
});

test('a past with holes is not run', () => {
  const { h, put } = setup('a');
  const other = P.open('t', { store: P.memoryStore(), writer: 'b' });
  P.merge(other, h);
  P.weave(other, { cell: 'INS·Figure', kind: 'file', addr: 'theirs', body: { text: 'x' } });
  P.merge(h, other);
  const mine = put('ok.js', '1');
  const copy = P.open('t', { store: P.memoryStore(), writer: 'c', frame: false });
  P.appendTo(copy, 'a.phr', P.entries(h).filter((e) => e.by === 'a'));
  let ran = false;
  const r = createShell(adapterFor(copy, { exec: () => { ran = true; return {}; } })).run(`run ok.js --asof ${mine.id}`);
  assert.equal(r.code, 1);
  assert.match(r.out, /^gap: /);
  assert.match(r.out, /not run/);
  assert.equal(ran, false);
});

test('put saves files from disk and run uses them, through the command line', () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-put-')));
  try {
    const work = path.join(tmp, 'my project'), log = path.join(tmp, 'log'); // a space in the path
    fs.mkdirSync(work);
    fs.writeFileSync(path.join(work, 'hello.js'), "const x = require('fs').readFileSync('name.txt', 'utf8'); console.log('hello ' + x.trim());\n");
    fs.writeFileSync(path.join(work, 'name.txt'), 'pharos\n');
    fs.writeFileSync(path.join(work, 'blob'), Buffer.from([0, 1, 2]));
    const T = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'pharos-term.mjs'), '--dir', log, '--writer', 'cli', ...args], { cwd: work, encoding: 'utf8' });
    assert.equal(T('put', 'hello.js', 'name.txt').status, 0);
    assert.match(T('put', 'name.txt').stdout, /unchanged/);
    assert.match(T('put', path.join(work, 'name.txt')).stdout, /--as/, 'an absolute path needs a name in the log');
    assert.equal(T('put', path.join(work, 'name.txt'), '--as', 'copy.txt').status, 0);
    assert.match(T('put', 'blob').stdout, /not a text/);
    const r = T('run', 'hello.js');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /hello pharos/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a native run that takes too much memory is stopped', { skip }, () => {
  const { put, sh, h } = setup();
  // random bytes, so the system cannot squeeze them small and hide what was taken
  put('hog.js', "const c = require('crypto'); const a = []; console.log('start'); setInterval(() => a.push(c.randomFillSync(Buffer.alloc(32 * 1024 * 1024))), 1);");
  const r = sh.run('run hog.js --timeout 120');
  assert.equal(r.code, 1);
  const { body } = runs(h)[0];
  assert.match(body.stderr, /more than 512 MB of memory/);
  assert.equal(body.timedOut, false);
  assert.equal(body.stdout, 'start\n', 'what it printed first is kept');
});
