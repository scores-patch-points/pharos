// e2e: install anything, then do terminal-sandboxed work on the pharos —
// and prove the sandbox cannot work on anything that is NOT in the pharos,
// whichever disk the bytes happen to live on.
//
// Three hosts, one command script:
//   A. child-process CLI (tools/pharos-term.mjs) over a folder log on disk 1
//   B. in-process portable shell (lib/term-shell.mjs) over a folder log on disk 2
//   C. in-process portable shell over a memory store (the desktop-app shape:
//      no fs, no doors, no spawn — same parser, same answers)
// The logical work (addr -> body) is identical on all three; the disk is irrelevant.
// Confinement: outside-pharos refs never read the filesystem (canary files hashed
// before/after), guard refusals exit 3, and the portable host reports typed gaps.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as P from '../lib/pharos.mjs';
import { createShell } from '../lib/term-shell.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'pharos.mjs');
const TERM = path.join(ROOT, 'tools', 'pharos-term.mjs');
const CELLS = JSON.parse(fs.readFileSync(path.join(ROOT, 'cells.json'), 'utf8')).cells;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// A sandbox: fake HOME, allow-roots pinned to the sandbox, one target, one log dir,
// and canary files OUTSIDE every pharos the terminal will touch.
function makeSandbox(tag) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `pharos-e2e-${tag}-`));
  const home = path.join(root, 'fakehome');
  const target = path.join(root, 'proj');
  const logdir = path.join(root, 'log');
  const outside = path.join(root, 'outside');
  for (const d of [home, target, logdir, outside]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'not-in-any-pharos\n');
  fs.writeFileSync(path.join(outside, 'AGENTS.md'), 'outside agents\n');
  const env = { ...process.env, HOME: home, PHAROS_ROOT_ALLOW: root, PHAROS_WRITER: 'e2e' };
  return { root, home, target, logdir, outside, env };
}

const runBin = (sb, args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: sb.env });
const runTerm = (sb, logdir, args) => spawnSync(process.execPath, [TERM, '--dir', logdir, ...args], { encoding: 'utf8', env: sb.env });
const canary = (sb) => sha(fs.readFileSync(path.join(sb.outside, 'secret.txt')));

// The work script every host runs. Single quotes protect the JSON from the shell AND the tokenizer.
const SCRIPT = [
  `weave cell=DEF·Figure kind=kind addr=kind:note body='{"name":"note","cell":"INS·Figure"}'`,
  `weave cell=INS·Figure kind=note addr=job:a body='{"n":1}'`,
  `weave cell=INS·Figure kind=note addr=job:b body='{"n":2}'`,
];

function memAdapter() {
  const store = P.memoryStore();
  const h = P.open('work', { store, writer: 'e2e' });
  const sh = createShell({
    cells: CELLS,
    ground: () => P.ground(h),
    status: () => P.status(h),
    frame: () => P.frame(h),
    fold: (f) => P.fold(h, f),
    get: (ref) => P.fold(h).entries.filter((e) => e.id === ref || e.id.startsWith(ref) || e.addr === ref),
    writers: () => P.status(h).writers,
    doors: null, // desktop-app shape: no installer host
    weave: (input) => P.weave(h, input),
    pwd: () => 'work:memory',
  });
  return { h, sh };
}

const logicalMap = (h) => Object.fromEntries(
  P.fold(h, { kind: 'note' }).entries.map((e) => [e.addr, JSON.stringify(e.body)]),
);

test('e2e: install all, do terminal work in the sandbox, leave everything else alone', () => {
  const sb = makeSandbox('work');
  try {
    // 1. install anything (the safe doors) into the sandbox target
    const plan = runBin(sb, ['install', 'all', '--target', sb.target]);
    assert.equal(plan.status, 0, plan.stderr.slice(0, 500));
    const apply = runBin(sb, ['install', 'all', '--target', sb.target, '--apply']);
    assert.equal(apply.status, 0, apply.stderr.slice(0, 500));
    const verify = runBin(sb, ['verify', 'all', '--target', sb.target]);
    assert.equal(verify.status, 0, verify.stderr.slice(0, 500));
    assert.ok(fs.existsSync(path.join(sb.target, 'pharos.json')));
    const before = canary(sb);

    // 2. terminal work on the pharos through the sandboxed CLI
    for (const line of SCRIPT) {
      const r = runTerm(sb, sb.logdir, [line]);
      assert.equal(r.status, 0, line + '\n' + r.stderr.slice(0, 300));
    }
    const st = runTerm(sb, sb.logdir, ['status']);
    assert.match(st.stdout, /writers=e2e/);
    const found = runTerm(sb, sb.logdir, ['find', 'job:']);
    assert.match(found.stdout, /job:a/);
    assert.match(found.stdout, /job:b/);
    const cat = runTerm(sb, sb.logdir, ['cat', 'job:a']);
    assert.match(cat.stdout, /job:a/);
    assert.equal(canary(sb), before, 'outside-pharos bytes untouched');

    // 3. undo restores the target; the work log (a different pharos) still folds
    const undo = runBin(sb, ['undo-door', 'all', '--target', sb.target]);
    assert.equal(undo.status, 0, undo.stderr.slice(0, 500));
    assert.ok(!fs.existsSync(path.join(sb.target, 'pharos.json')));
    const again = runTerm(sb, sb.logdir, ['fold', 'kind=note']);
    assert.match(again.stdout, /2 live/);
  } finally {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
});

test('e2e: the sandbox cannot work on anything that is not in the pharos', () => {
  const sb = makeSandbox('confine');
  try {
    const before = canary(sb);
    for (const line of SCRIPT) assert.equal(runTerm(sb, sb.logdir, [line]).status, 0);

    // filesystem-shaped refs are just unknown addrs/ids inside the log: never read
    for (const ref of ['/etc/passwd', '../outside/secret.txt', '/addr/../../etc', '/id/etc', '/addr//etc/passwd']) {
      const r = runTerm(sb, sb.logdir, ['cat', ref]);
      assert.notEqual(r.status, 0, ref);
      assert.match(r.stdout + r.stderr, /no such entry/i, ref);
    }
    // addr filters with traversal match nothing and touch nothing
    const f = runTerm(sb, sb.logdir, ['fold', 'addr=../outside']);
    assert.match(f.stdout, /\(no entries\)/);
    assert.equal(canary(sb), before, 'no outside read happened');

    // installer guard: outside allow-roots, .. segments, symlink escapes all exit 3
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-e2e-elsewhere-'));
    try {
      const r1 = runBin(sb, ['install', 'pharos-core', '--target', other, '--apply']);
      assert.equal(r1.status, 3, 'outside PHAROS_ROOT_ALLOW is refused');
      // NOTE: string concat, not path.join — join() normalizes the .. away before the guard ever sees it
      const r2 = runBin(sb, ['install', 'pharos-core', '--target', sb.target + '/../outside', '--apply']);
      assert.equal(r2.status, 3, '.. escape is refused');
      const link = path.join(sb.target, 'evil-link');
      fs.symlinkSync(sb.outside, link);
      const r3 = runBin(sb, ['install', 'pharos-core', '--target', link, '--apply']);
      assert.equal(r3.status, 3, 'symlink escape is refused, got: ' + (r3.stdout + r3.stderr).slice(0, 200));
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
    assert.equal(canary(sb), before);

    // portable (desktop-app) host: same confinement, typed gaps instead of fs
    const { sh } = memAdapter();
    for (const line of SCRIPT) assert.equal(sh.run(line).code, 0, line);
    assert.match(sh.run('cat /etc/passwd').out, /no such entry/i);
    assert.match(sh.run('fold addr=../outside').out, /\(no entries\)/);
    assert.match(sh.run('doors').out, /gap:/i, 'no installer host in the sandbox');
    const ro = createShell({ cells: CELLS });
    assert.match(ro.run('weave cell=INS·Figure kind=note addr=x body=null').out, /gap:/i, 'read-only host cannot weave');
  } finally {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
});

test('e2e: terminal work is agnostic to what disk the bytes are on', () => {
  const a = makeSandbox('diskA');
  const b = makeSandbox('diskB');
  try {
    // disk 1: folder log via the real CLI; disk 2: folder log via the portable shell in-process
    for (const line of SCRIPT) assert.equal(runTerm(a, a.logdir, [line]).status, 0, line);
    const hb = P.open('work', { dir: b.logdir, writer: 'e2e' });
    const shB = createShell({
      cells: CELLS,
      ground: () => P.ground(hb),
      status: () => P.status(hb),
      frame: () => P.frame(hb),
      fold: (f) => P.fold(hb, f),
      get: (ref) => P.fold(hb).entries.filter((e) => e.id === ref || e.id.startsWith(ref) || e.addr === ref),
      weave: (input) => P.weave(hb, input),
    });
    for (const line of SCRIPT) assert.equal(shB.run(line).code, 0, line);
    // memory (desktop-app shape): no disk at all
    const { h: hm, sh: shM } = memAdapter();
    for (const line of SCRIPT) assert.equal(shM.run(line).code, 0, line);

    const ha = P.open('work', { dir: a.logdir, writer: 'reader', frame: false });
    assert.deepEqual(logicalMap(ha), logicalMap(hb), 'folder disk A == folder disk B');
    assert.deepEqual(logicalMap(ha), logicalMap(hm), 'folder == memory: the disk is irrelevant');
    assert.deepEqual(
      P.fold(ha, { kind: 'note' }).entries.map((e) => e.addr).sort(),
      ['job:a', 'job:b'],
    );
  } finally {
    fs.rmSync(a.root, { recursive: true, force: true });
    fs.rmSync(b.root, { recursive: true, force: true });
  }
});
