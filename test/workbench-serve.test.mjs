// The workbench's same-origin contract, served live: the page the browser runs,
// the exact analyze.py both hosts execute, and the vendored lock are served
// byte-identical from this repo; nothing outside the roots escapes, and the
// traversal shapes that try it get a 403/404 instead of a file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 7450 + (process.pid % 500);
const BASE = `http://127.0.0.1:${PORT}`;

let server = null;
let dir = null;

async function get(p) {
  const r = await fetch(BASE + p);
  return { status: r.status, text: await r.text(), type: r.headers.get('content-type') };
}

test('serve the workbench surface', async (t) => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-serve-'));
  server = spawn(process.execPath, [path.join(ROOT, 'ui', 'serve.mjs'), '--dir', dir, '--port', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await get('/workbench')).status === 200; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(ready, 'server did not come up');
  t.after(() => { server.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });

  const wb = await get('/workbench');
  assert.equal(wb.status, 200);
  assert.match(wb.type, /text\/html/);
  assert.ok(wb.text.includes('same-origin'), 'the served page is the workbench');

  const served = await get('/python/analyze.py');
  assert.equal(served.status, 200);
  assert.equal(served.text, fs.readFileSync(path.join(ROOT, 'python', 'analyze.py'), 'utf8'), 'the browser executes byte-identical analyze.py');

  const cells = await get('/cells.json');
  assert.equal(cells.status, 200);
  assert.equal(JSON.parse(cells.text).cells.length, 27);

  const core = await get('/lib/core.mjs');
  assert.equal(core.status, 200);
  assert.ok(core.text.includes('export function'), 'the portable core is served as a module');

  // the runtime is generated, never committed (vendor/): where it has not been built, say so and check the rest
  const unbuilt = !fs.existsSync(path.join(ROOT, 'vendor', 'pyodide', 'pyodide.mjs')) && 'vendor/ absent: run node tools/vendor-pyodide.mjs';
  await t.test('the vendored runtime and its lock are served', { skip: unbuilt }, async () => {
    const rt = await get('/vendor/pyodide/pyodide.mjs');
    assert.equal(rt.status, 200);
    assert.ok(rt.text.length > 1000, 'the vendored runtime is served');

    const lock = await get('/vendor/pyodide/pyodide-lock.json');
    assert.equal(lock.status, 200);
    assert.ok(JSON.parse(lock.text).packages.numpy, 'the served lock names numpy');
  });

  for (const bad of ['/vendor/../package.json', '/lib/../../package.json', '/vendor/%2e%2e/package.json']) {
    const r = await get(bad);
    assert.ok(r.status === 403 || r.status === 404, `${bad} -> ${r.status}`);
    assert.ok(!r.text.includes('"name": "pharos"'), `${bad} must not leak the file`);
  }
});
