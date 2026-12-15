// The vendored Python stack: same-origin, hash-pinned, one pins file for both hosts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = path.join(ROOT, 'vendor', 'pyodide', 'VENDOR.json');
const WB = path.join(ROOT, 'ui', 'workbench.html');
const REQ = path.join(ROOT, 'python', 'requirements.txt');
const has = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };

test('tools/vendor-pyodide.mjs --check passes against the manifest it wrote', { skip: !has(VENDOR) && 'vendor/ absent: run node tools/vendor-pyodide.mjs' }, () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'vendor-pyodide.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const man = JSON.parse(fs.readFileSync(VENDOR, 'utf8'));
  assert.ok(man.release && man.wheels.length >= 4, 'manifest names a release and the curated wheels');
  for (const w of man.wheels) assert.equal(w.verified, 'pyodide-lock.json', `${w.name} came from the lock`);
});

test('workbench.html loads nothing remote: same origin or it does not load', () => {
  const html = fs.readFileSync(WB, 'utf8');
  for (const m of html.matchAll(/(?:src|href)\s*=\s*["'](https?:[^"']+)["']|(?:fetch|import)\(\s*['"](https?:[^'"]+)['"]/g)) {
    assert.fail(`remote reference in workbench.html: ${m[1] || m[2]}`);
  }
  for (const frag of ['/vendor/pyodide/pyodide.mjs', '/lib/core.mjs', '/lib/browser-store.mjs', '/cells.json', '/python/analyze.py']) {
    assert.ok(html.includes(frag), `workbench loads ${frag} same-origin`);
  }
});

test('one pins file drives both hosts: requirements.txt matches the vendored lock exactly', { skip: !has(VENDOR) && 'vendor/ absent: run node tools/vendor-pyodide.mjs' }, () => {
  const man = JSON.parse(fs.readFileSync(VENDOR, 'utf8'));
  const locked = new Map(man.wheels.map((w) => [w.name, w.version]));
  const req = fs.readFileSync(REQ, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.ok(req.length >= 4, 'pins exist for the curated set');
  const NON_PIP = new Set(['openblas', 'matplotlib-pyodide']);
  const reqNames = new Set(), lockedNames = new Set([...locked.keys()].filter((n) => !NON_PIP.has(n)));
  for (const line of req) {
    const [n, v] = line.split('==');
    assert.ok(v && locked.get(n) === v, `${line} matches the lock`);
    reqNames.add(n);
  }
  assert.deepEqual(reqNames, lockedNames, 'the pip set is exactly the lock set minus the two pyodide-only artifacts — one venv, no drift either way');
  assert.ok(!req.some((l) => l.startsWith('openblas==') || l.startsWith('matplotlib-pyodide==')), 'pyodide-only artifacts stay out of the pip file');
});

test('one command certifies both bodies of the venv', { skip: (!has(VENDOR) || !has(path.join(ROOT, 'python', '.venv', 'bin', 'python'))) && 'needs vendor/ and python/.venv: run tools/vendor-pyodide.mjs and node tools/venv.mjs --init' }, () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'venv.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /browser body matches the vendored lock/);
  assert.match(r.stdout, /desktop body matches \d+ pins/);
});

test('python/analyze.py is deterministic in the desktop venv (the browser runs this same file)', { skip: !has(path.join(ROOT, 'python', '.venv', 'bin', 'python')) && 'no venv: run node tools/venv.mjs --init' }, () => {
  const py = path.join(ROOT, 'python', '.venv', 'bin', 'python');
  const fixture = [
    { v: 1, cell: 'INS·Figure', kind: 'note', addr: 'a', body: { n: 2, t: 'x' }, of: [], seen: [], by: 'w', at: '2026-01-01T00:00:00Z', id: '0'.repeat(64) },
    { v: 1, cell: 'INS·Figure', kind: 'note', addr: 'b', body: { n: 4 }, of: [], seen: [], by: 'w', at: '2026-01-02T00:00:00Z', id: '1'.repeat(64) },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n';
  const runOnce = () => spawnSync(py, [path.join(ROOT, 'python', 'analyze.py')], { input: fixture, encoding: 'utf8' });
  const a = runOnce(), b = runOnce();
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.stdout, b.stdout, 'same bytes twice: no clocks, no randomness');
  const out = JSON.parse(a.stdout);
  assert.equal(out.entries, 2);
  assert.deepEqual(out.by_kind, { note: 2 });
  assert.deepEqual(out.numeric, { n: 2, min: 2, max: 4, mean: 3 });
  assert.match(out.bodies_sha256, /^[0-9a-f]{64}$/);
  assert.equal(out.tool, 'pharos-analyze/1');
});
