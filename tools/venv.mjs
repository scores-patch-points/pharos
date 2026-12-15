#!/usr/bin/env node
// venv: the one Python environment, in two bodies. Zero dependencies beyond Node.
//   node tools/venv.mjs --init [--python /path/to/python3.12] [--force]   (desktop body)
//   node tools/venv.mjs --check [--desktop-only | --browser-only]         (certifies both bodies by default)
// The browser body is the vendored Pyodide + wheels (tools/vendor-pyodide.mjs:
// same interpreter family, same versions, same lock file). The desktop body is
// python/.venv (gitignored). One pins file drives both, generated from the
// release lock — never hand-edited — so "works in the venv" means the same
// thing on either host. --init may use the network; --check never does.
// Exit: 0 ok, 1 a package is missing or a version has drifted, 2 usage.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const PYDIR = path.join(ROOT, 'python');
const VENV = path.join(PYDIR, '.venv');
const REQ = path.join(PYDIR, 'requirements.txt');

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 600000, ...opts });
const fail = (m, code = 1) => { console.error(m); process.exit(code); };
const args = process.argv.slice(2);
const has = (...names) => names.some((n) => args.includes(n));
if (has('--help', '-h') || (!has('--init') && !has('--check'))) {
  console.log('usage: node tools/venv.mjs --init [--python P] [--force] | --check');
  process.exit(args.length && !has('--help', '-h') ? 2 : 0);
}

const pins = fs.existsSync(REQ)
  ? fs.readFileSync(REQ, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  : fail('python/requirements.txt is absent: run node tools/vendor-pyodide.mjs first', 2);

function pickPython() {
  const i = args.indexOf('--python');
  if (i >= 0) {
    if (!args[i + 1]) fail('--python needs a value', 2);
    return args[i + 1];
  }
  for (const c of ['python3.12', 'python3']) {
    const r = run(c, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.status === 0 && /^Python 3\.12\./.test((r.stdout + r.stderr).trim())) return c;
  }
  fail('no Python 3.12 found (pins target cp312): pass --python /path/to/python3.12', 1);
}

if (has('--init')) {
  const py = pickPython();
  if (fs.existsSync(path.join(VENV, 'bin', 'python')) && !has('--force')) {
    console.log(`reusing ${VENV} (pass --force to rebuild)`);
  } else {
    if (has('--force')) fs.rmSync(VENV, { recursive: true, force: true });
    fs.mkdirSync(PYDIR, { recursive: true });
    const v = run(py, ['-m', 'venv', VENV]);
    if (v.status !== 0) fail(`venv creation failed:\n${v.stderr || v.stdout}`);
  }
  const pip = [path.join(VENV, 'bin', 'python'), '-m', 'pip', 'install', '--disable-pip-version-check', '-r', REQ];
  const r = run(pip[0], pip.slice(1));
  if (r.status !== 0) fail(`pip install failed:\n${r.stderr || r.stdout}`);
  console.log(`venv ready at ${path.relative(ROOT, VENV)} (${pins.length} pins)`);
  process.exit(0);
}

if (has('--check')) {
  const only = has('--browser-only') ? 'browser' : has('--desktop-only') ? 'desktop' : 'both';
  if (only !== 'desktop') {
    const r = run(process.execPath, [path.join(HERE, 'vendor-pyodide.mjs'), '--check']);
    console.log((r.stdout || '').trim());
    if (r.status !== 0) fail(`browser body drifted:\n${r.stderr || ''}`, 1);
    console.log('browser body matches the vendored lock');
  }
  if (only !== 'browser') {
    const py = path.join(VENV, 'bin', 'python');
    if (!fs.existsSync(py)) fail(`no venv at ${path.relative(ROOT, VENV)}: run node tools/venv.mjs --init`, 1);
  const prog = 'import importlib,json,sys\nout=[]\n' + pins.map((p) => {
    const [name, want] = p.split('==');
    const mod = { 'python-dateutil': 'dateutil', 'pyparsing': 'pyparsing', 'kiwisolver': 'kiwisolver', 'fonttools': 'fontTools', 'pillow': 'PIL', 'matplotlib-pyodide': 'matplotlib_pyodide', 'pytz': 'pytz', 'six': 'six', 'packaging': 'packaging', 'cycler': 'cycler', 'openblas': 'OPENBLAS_SKIP' }[name] || name.replace(/-/g, '_');
    if (mod === 'OPENBLAS_SKIP') return `out.append((${JSON.stringify(name)}, True, 'vendored-only (check skipped)'))`;
    return `try:\n m=importlib.import_module(${JSON.stringify(mod)})\n v=getattr(m,'__version__','?')\n out.append((${JSON.stringify(name)}, v==${JSON.stringify(want)}, v))\nexcept Exception as e:\n out.append((${JSON.stringify(name)}, False, 'missing: '+str(e)[:80]))`;
  }).join('\n') + '\nprint(json.dumps(out))';
  const r = run(py, ['-c', prog]);
  if (r.status !== 0) fail(`venv python failed:\n${r.stderr || r.stdout}`);
  const rows = JSON.parse(r.stdout);
  let bad = 0;
  for (const [n, okv, v] of rows) { console.log(`${okv ? 'ok  ' : 'FAIL'} ${n} ${v}`); if (!okv) bad++; }
  if (bad) fail(`${bad} package(s) missing or drifted from python/requirements.txt`, 1);
  console.log(`desktop body matches ${pins.length} pins`);
  }
}
