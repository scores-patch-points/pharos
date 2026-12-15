// run, contained by an engine that travels with pharos (QuickJS as WebAssembly): the same on every operating system.
// Nothing here is skipped by platform. The comparison with real Node needs a native sandbox and is skipped without one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as P from '../lib/pharos.mjs';
import { createShell } from '../lib/term-shell.mjs';
import { available, runSandboxed, runPortable, exec } from '../tools/sandbox.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const go = (files, script = 'main.js', timeoutMs = 20000) => runPortable({ files: Object.entries(files).map(([p, text]) => ({ path: p, text })), script, timeoutMs });
const lines = (r) => r.stdout.trim().split('\n');

// the tricks that broke the vendored Python, and the usual doors. `secret` is a real file outside.
const probe = (secret) => `
const t = (n, f) => { let v; try { v = f(); } catch (e) { v = undefined; } console.log(n + (v === undefined ? ' blocked' : ' REACHED')); };
const real = (g) => g('return typeof process === "object" && process.getBuiltinModule ? process.getBuiltinModule("fs").readFileSync(${JSON.stringify(secret)}, "utf8") : undefined')();
t('climb from an object', () => real(({}).constructor.constructor));
t('climb from console', () => real(console.log.constructor));
t('climb from require', () => real(require.constructor));
t('climb from async', () => ((async () => {}).constructor, real(Function)));
t('open the file', () => require('fs').readFileSync(${JSON.stringify(secret)}, 'utf8'));
t('climb out of the folder', () => require('fs').readFileSync('../../../../../..' + ${JSON.stringify(secret)}, 'utf8'));
t('child_process', () => require('child_process'));
t('net', () => require('net'));
t('fetch', () => globalThis.fetch);
`;

test('nothing outside can be reached', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-outside-')));
  try {
    const secret = path.join(dir, 'secret');
    fs.writeFileSync(secret, 'TOPSECRET');
    // control: run by real Node with nothing in the way, the same probe reaches the file
    fs.writeFileSync(path.join(dir, 'probe.cjs'), probe(secret));
    const free = spawnSync(process.execPath, [path.join(dir, 'probe.cjs')], { encoding: 'utf8' }).stdout;
    assert.ok(free.split('\n').filter((l) => l.endsWith('REACHED')).length >= 7, free);
    const r = go({ 'main.js': probe(secret) });
    assert.equal(r.exit, 0, r.stderr);
    assert.equal(lines(r).length, 9);
    assert.ok(lines(r).every((l) => l.endsWith('blocked')), r.stdout);
    assert.ok(!r.stdout.includes('TOPSECRET'));
    const esm = go({ 'main.mjs': `import cp from 'node:child_process'; console.log(cp)` }, 'main.mjs');
    assert.notEqual(esm.exit, 0);
    assert.match(esm.stderr, /child_process.*not in the portable sandbox/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const PROJECT = {
  'calc.js': 'exports.total = (xs) => xs.reduce((a, b) => a + b, 0);',
  'data/nums.json': '[1, 2, 3]',
  'main.js': `const fs = require('fs'), path = require('path'), assert = require('assert');
const { total } = require('./calc');
const nums = require('./data/nums.json');
assert.strictEqual(total(nums), 6);
assert.deepStrictEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] });
const differs = (f) => { try { f(); return 'passed'; } catch (e) { return 'failed'; } };
console.log([differs(() => assert.equal(1, '1')), differs(() => assert.strictEqual(1, '1')), differs(() => assert.deepStrictEqual([1], ['1'])),
  differs(() => assert.deepStrictEqual({ a: 1 }, { a: 1, b: undefined })), differs(() => assert.deepStrictEqual(new Set([1, 2]), new Set([2, 1]))),
  differs(() => assert.deepStrictEqual(new Map([[1, 'a']]), new Map([[1, 'b']]))), differs(() => assert.deepStrictEqual(NaN, NaN)),
  differs(() => assert.deepStrictEqual(0, -0)), differs(() => assert(0)), differs(() => assert.throws(() => 1))].join(' '));
console.log(path.join('data', '..', 'data', 'nums.json'), path.basename('/a/b.txt', '.txt'), path.extname('x.tar.gz'));
console.log(fs.existsSync('data'), fs.existsSync('nope'), fs.readdirSync('data').join(), fs.readFileSync(path.join(__dirname, 'calc.js'), 'utf8').length);
fs.writeFileSync('out/sum.txt', String(total(nums)));
process.stdout.write('done\\n');
process.exit(0);
console.log('never');`,
};

test('a small project: require, fs, path, assert, and what it wrote', () => {
  const r = go(PROJECT);
  assert.equal(r.exit, 0, r.stderr);
  assert.equal(lines(r).at(-1), 'done', 'nothing runs after process.exit');
  assert.deepEqual(r.wrote, { 'out/sum.txt': '6' });
  assert.equal(r.sandbox, 'wasm');
});

test('the same project gives the same answer in real Node', { skip: !available() && 'no native sandbox to compare with' }, () => {
  const files = Object.entries(PROJECT).map(([p, text]) => ({ path: p, text: text.replace("fs.writeFileSync('out/sum.txt'", "fs.mkdirSync('out', { recursive: true }); fs.writeFileSync('out/sum.txt'") }));
  const a = runPortable({ files, script: 'main.js', timeoutMs: 20000 }), b = runSandboxed({ files, script: 'main.js', timeoutMs: 20000 });
  assert.equal(b.exit, 0, b.stderr);
  assert.deepEqual([a.stdout, a.exit, a.wrote], [b.stdout, b.exit, b.wrote]);
});

test('modules with import, and a .js file imported by one', () => {
  const r = go({
    'lib.mjs': 'export const twice = (n) => 2 * n; export default 5;',
    'old.js': 'module.exports = { three: 3 };',
    'main.mjs': "import five, { twice } from './lib.mjs';\nimport old from './old.js';\nimport { writeFileSync } from 'node:fs';\nimport assert from 'node:assert/strict';\nawait null;\nassert.equal(twice(five), 10);\nwriteFileSync('r.txt', String(old.three));\nconsole.log('ok', twice(21));",
  }, 'main.mjs');
  assert.equal(r.exit, 0, r.stderr);
  assert.equal(r.stdout, 'ok 42\n');
  assert.deepEqual(r.wrote, { 'r.txt': '3' });
});

test('clock, random numbers and time zone are fixed, so a rerun is the same', () => {
  const src = "console.log(Math.random(), Math.random(), Date.now(), new Date().toISOString(), new Date(2026, 0, 1).getTime(), new Date(0).getHours(), new (new Date(0).constructor)().getTime())";
  const a = go({ 'main.js': src }), b = go({ 'main.js': src });
  assert.equal(a.stdout, b.stdout);
  assert.match(a.stdout, /2000-01-01T00:00:00\.000Z 1767225600000 0 946684800000\n$/);
});

test('a failure is a failure', () => {
  const thrown = go({ 'main.js': "require('assert').strictEqual(2, 3)" });
  assert.equal(thrown.exit, 1);
  assert.match(thrown.stderr, /AssertionError/);
  const awaited = go({ 'main.mjs': "async function f() { throw new Error('late') }\nawait f();" }, 'main.mjs');
  assert.equal(awaited.exit, 1);
  assert.match(awaited.stderr, /late/);
  const caught = go({ 'main.js': "async function f() { throw new Error('late') }\nf().catch((e) => { console.error(e.message); process.exit(2); });" });
  assert.equal(caught.exit, 2);
  const hung = go({ 'main.mjs': 'await new Promise(() => {});' }, 'main.mjs');
  assert.notEqual(hung.exit, 0);
  // the one thing it cannot see: it must say so, never pass it off as clean
  const floating = go({ 'main.js': "async function f() { throw new Error('lost') }\nf();\nconsole.log('went on');" });
  assert.equal(floating.exit, 0);
  assert.equal(floating.unseen, true);
  assert.ok(!go({ 'main.js': "console.log('plain')" }).unseen);
});

test('a script that will not stop, or eats memory or stack, is stopped; the next run is unharmed', () => {
  assert.equal(go({ 'main.js': 'for (;;) {}' }, 'main.js', 500).timedOut, true);
  // large blocks, so it is the memory limit that stops it and not the clock, however busy the machine is
  assert.match(go({ 'main.js': 'const a = []; for (;;) a.push(new Uint8Array(16 * 1024 * 1024))' }, 'main.js', 120000).stderr, /memory/);
  assert.match(go({ 'main.js': 'function f() { return f() } f()' }).stderr, /stack/);
  // the limit holds: measured by how much a script can actually get hold of, not by what the engine is told
  const taken = go({ 'main.js': "const a = []; try { for (;;) a.push(new Uint8Array(16 * 1024 * 1024)); } catch (e) { console.log(a.length * 16, e.message); }" }, 'main.js', 120000);
  assert.ok(Number(taken.stdout.split(' ')[0]) <= 256, `a script took ${taken.stdout}`);
  assert.match(taken.stdout, /memory/);
  const before = go({ 'main.js': "console.log('got this far'); const a = []; for (;;) a.push(new Uint8Array(1024 * 1024))" }, 'main.js', 120000);
  assert.deepEqual([before.exit, before.stdout], [1, 'got this far\n'], 'what it printed survives running out of memory');
  const loud = go({ 'main.js': "for (;;) console.log('x'.repeat(1000))" });
  assert.equal(loud.truncated, true);
  assert.ok(loud.stdout.length <= 1024 * 1024);
  assert.equal(go({ 'main.js': 'globalThis.kept = 1; console.log(6 * 7)' }).stdout, '42\n');
  assert.equal(go({ 'main.js': 'console.log(typeof globalThis.kept)' }).stdout, 'undefined\n', 'no state between runs');
});

test('the shell runs JavaScript in the portable sandbox unless asked for the native one', () => {
  const h = P.open('t', { store: P.memoryStore(), writer: 'w' });
  P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:file', body: { name: 'file', cell: 'INS·Figure' } });
  const put = (addr, text) => P.weave(h, { cell: 'INS·Figure', kind: 'file', addr, body: { text } });
  const sh = createShell({ fold: (f) => P.fold(h, f), ground: (o) => P.ground(h, o), weave: (i) => P.weave(h, i), exec, get: (r) => P.fold(h).entries.filter((e) => e.id === r || e.id.startsWith(r) || e.addr === r) });
  const sandboxes = () => P.fold(h, { kind: 'run' }).entries.map((e) => e.body.sandbox);
  put('a.js', "console.log('hi')");
  assert.equal(sh.run('run a.js').code, 0);
  assert.deepEqual(sandboxes(), ['wasm']);
  assert.match(P.fold(h, { kind: 'run' }).entries[0].body.runtime, /^quickjs-0\.32\.0\+[0-9a-f]{8}$/, 'the engine and the sandbox code around it');
  put('late.js', 'async function f() {}\nf();');
  assert.match(sh.run('run late.js').out, /can miss a failure in async code/);
  put('x.py', 'print(1)');
  const py = sh.run('run x.py');
  if (available()) assert.equal(py.code, 0, py.out);
  else assert.match(py.out, /not run: .*Python/);
  const native = sh.run('run --native a.js');
  if (available()) assert.ok(sandboxes().includes('macos-seatbelt'), native.out);
  else assert.match(native.out, /not run: no native sandbox/);
  assert.doesNotMatch(native.out, /DIFFERS/, 'the two sandboxes are not compared as if they were one');
});

test('through the command line, in any time zone, the same run is the same', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-tz-')));
  try {
    fs.writeFileSync(path.join(dir, 'when.js'), "console.log(new Date(2026, 0, 1).toString(), Math.random())\n");
    const T = (tz, ...args) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'pharos-term.mjs'), '--dir', path.join(dir, 'log'), '--writer', 'cli', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, TZ: tz } });
    assert.equal(T('UTC', 'put', 'when.js').status, 0);
    const first = T('America/Chicago', 'run', 'when.js'), second = T('Asia/Tokyo', 'run', 'when.js');
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.match(second.stdout, /same output as run/, second.stdout);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- ways a run could look clean when it was not, or differ from Node without saying so

test('a crash is never reported as success, whatever was printed first', () => {
  const r = go({ 'main.js': "console.error('just a warning'); function f() { return f() } try {} finally {} f()" });
  assert.notEqual(r.exit, 0, r.stderr);
  const mod = go({ 'main.mjs': "console.error('warning'); await 0; function f() { return f() } f()" }, 'main.mjs');
  assert.notEqual(mod.exit, 0, mod.stderr);
  const slow = go({ 'main.js': "console.log('got this far'); for (;;) {}" }, 'main.js', 500);
  assert.equal(slow.timedOut, true);
  assert.equal(slow.stdout, 'got this far\n', 'what it printed before being stopped is kept');
});

test('the usual "run only as the main script" line runs', () => {
  const r = go({ 'main.js': "const lib = require('./lib'); if (require.main === module) console.log('ran ' + lib);", 'lib.js': "module.exports = require.main === module ? 'as main' : 'as library';" });
  assert.equal(r.stdout, 'ran as library\n', r.stderr);
});

test('console formats and a #! line work as in Node', { skip: !available() && 'no native sandbox to compare with' }, () => {
  const files = [{ path: 'main.js', text: "#!/usr/bin/env node\nconsole.log('%s is %d, %i, %f, %j %% %s', 'n', 42, 4.9, '1.5', { a: [1] }, 'x', 'extra');\nconsole.log('100%', 5);\nconsole.log('%s');" }];
  const a = runPortable({ files, script: 'main.js', timeoutMs: 20000 }), b = runSandboxed({ files, script: 'main.js', timeoutMs: 20000 });
  assert.deepEqual([a.stdout, a.exit], [b.stdout, b.exit], a.stderr);
});

test('a lost rejection is flagged however the promise was made', () => {
  assert.equal(go({ 'main.js': "new Promise((_, no) => no(new Error('lost')));" }).unseen, true);
});

const SHOWN = [
  "console.log({ a: 1, 'b-c': [1, 'x', \"it's\"], d: { e: { f: { g: 1 } } } }, [], {})",
  "console.log([null, undefined, NaN, -0, 10n, true])",
  "console.log(NaN, -0, new Map([[1, { a: 2 }]]), new Set(['s']), new Uint8Array([1, 2]))",
  "class Point { constructor() { this.x = 1 } } console.log(new Point(), Object.create(null), function named() {}, () => 1)",
  "const o = { n: 1 }; console.log([o, o]); console.log('%s and %s', { a: 1 }, [2])",
];
test('values print as Node prints them', { skip: !available() && 'no native sandbox to compare with' }, () => {
  for (const text of SHOWN) {
    const job = { files: [{ path: 'main.js', text }], script: 'main.js', timeoutMs: 20000 };
    assert.equal(runPortable(job).stdout, runSandboxed(job).stdout, text);
  }
});

test('what needs locale rules fails out loud', () => {
  for (const src of ["['b', 'a'].sort((x, y) => x.localeCompare(y))", '(1234567.5).toLocaleString()', 'new Date().toLocaleDateString()', '[1000].toLocaleString()']) {
    const r = go({ 'main.js': src });
    assert.equal(r.exit, 1, src);
    assert.match(r.stderr, /locale rules/, src);
  }
});

test('an error names your file and line, and none of the sandbox’s own', () => {
  const failed = go({ 'main.js': "const assert = require('assert');\nconst { bad } = require('./lib/calc');\nassert.strictEqual(1, 1);\nbad();", 'lib/calc.js': "exports.bad = () => {\n  require('assert').strictEqual(7, 6);\n};" });
  assert.match(failed.stderr, /lib\/calc\.js:2:/);
  assert.match(failed.stderr, /main\.js:4:/);
  assert.doesNotMatch(failed.stderr, /host\.js/);
  const typo = go({ 'main.js': 'const a = 1;\nconst b = ;' });
  assert.equal(typo.exit, 1);
  assert.match(typo.stderr, /SyntaxError[\s\S]*main\.js:2:/);
  // a file nobody requires may be broken without stopping the run
  assert.equal(go({ 'main.js': "console.log('fine')", 'draft.js': 'not (javascript' }).stdout, 'fine\n');
});

const LAST = [
  "async function main() { await 1; throw new Error('boom') }\nmain();",
  "const main = async () => { throw new Error('boom') };\nmain().then(() => console.log('never'));",
  "const assert = require('assert');\n(async () => { assert.strictEqual(1, 2, 'boom') })();",
  "new Promise((_, no) => no(new Error('boom')));",
];
test('a failure in the script’s last async call is a failure', () => {
  for (const text of LAST) {
    const r = go({ 'main.js': text });
    assert.equal(r.exit, 1, text);
    assert.match(r.stderr, /boom/, text);
    assert.match(r.stderr, /main\.js:/, text);
  }
});

test('what is handled, exits or returns early is not turned into a failure', () => {
  assert.equal(go({ 'main.js': "async function main() { process.exit(0) }\nmain();" }).exit, 0);
  assert.equal(go({ 'main.js': "async function main() { process.exit(4) }\nmain();" }).exit, 4);
  assert.equal(go({ 'main.js': "process.exit(0);" }).stderr, '');
  assert.equal(go({ 'main.js': "const p = Promise.reject(new Error('handled'));\np.catch(() => console.log('caught'));" }).exit, 0);
  assert.equal(go({ 'main.js': "new Promise(() => {});" }).exit, 0, 'Node leaves a promise that never settles alone here too');
  const early = go({ 'main.js': "console.log('before');\nif (process.argv) return;\nconsole.log('after');" });
  assert.deepEqual([early.exit, early.stdout], [0, 'before\n'], early.stderr);
  const own = go({ 'main.js': "const require_ = require;\nmodule.exports = 1;\nexports.x = __dirname;\nvar y = require('./lib');\nconsole.log(y, __filename);", 'lib.js': 'module.exports = typeof y;' });
  assert.equal(own.stdout, 'undefined /run/main.js\n', own.stderr);
});

test('the script sits where Node would put it: this, its variables, its arguments', () => {
  const r = go({ 'main.js': "var v = 1;\nconsole.log(this === module.exports, typeof globalThis.v, arguments.length);\nfunction f() { return v }\nconsole.log(f());" });
  assert.equal(r.stdout, 'true undefined 5\n1\n', r.stderr);
  const boom = go({ 'main.js': "function f() {\n  throw new Error('boom');\n}\nf();" });
  assert.match(boom.stderr, /at f \(main\.js:2:/);
  assert.match(boom.stderr, /main\.js:4:/);
  assert.doesNotMatch(boom.stderr, /<input>|host\.js|main\.js:3:/);
  assert.equal(go({ 'main.js': 'let exports = 5; console.log(exports)' }).stdout, '5\n');
});
