#!/usr/bin/env node
// vendor-pyodide: pin a Pyodide release and vendor it same-origin, with hashes.
//   node tools/vendor-pyodide.mjs [--check]
// Everything the workbench page loads comes from /vendor/pyodide/ on the same
// origin — never a CDN that can change what the crypto-adjacent code runs.
// Wheels are verified against the release's own pyodide-lock.json (typed gap:
// the five runtime files carry no upstream hash, so theirs is recorded at
// vendor time and the manifest holds every later run to it).
// The curated package set is data below; python/requirements.txt is generated
// from the same lock so the desktop venv runs identical versions.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const VENDOR_DIR = path.join(ROOT, 'vendor', 'pyodide');
// Wheels sit flat beside the runtime, exactly like the upstream dist: the
// lock file resolves bare file names against indexURL, so a packages/
// subfolder would 404 every loadPackage call.
const RELEASE = '0.26.4';
const BASE = `https://cdn.jsdelivr.net/pyodide/v${RELEASE}/full/`;
const RUNTIME_FILES = ['pyodide.mjs', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];
const CURATED = ['numpy', 'pandas', 'matplotlib', 'scipy'];

const get = (url) => new Promise((resolve, reject) => {
  https.get(url, { headers: { 'user-agent': 'pharos-vendor/1' } }, (res) => {
    if (res.statusCode !== 200) { res.resume(); reject(new Error(`GET ${url} -> ${res.statusCode}`)); return; }
    const parts = [];
    res.on('data', (d) => parts.push(d));
    res.on('end', () => resolve(Buffer.concat(parts)));
    res.on('error', reject);
  }).on('error', reject);
});
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function main() {
  const checkOnly = process.argv.includes('--check');
  const manPath = path.join(VENDOR_DIR, 'VENDOR.json');
  if (checkOnly) {
    if (!fs.existsSync(manPath)) { console.error('vendor/pyodide/VENDOR.json is absent: run node tools/vendor-pyodide.mjs'); process.exit(2); }
    const man = JSON.parse(fs.readFileSync(manPath, 'utf8'));
    let bad = 0;
    for (const f of [...man.runtime, ...man.wheels]) {
      const rel = f.path || f.file;
      const p = path.join(VENDOR_DIR, rel);
      if (!fs.existsSync(p)) { console.error(`missing: ${rel}`); bad++; continue; }
      const h = sha256(fs.readFileSync(p));
      if (h !== f.sha256) { console.error(`hash mismatch: ${rel}\n  want ${f.sha256}\n  got  ${h}`); bad++; }
    }
    if (bad) process.exit(1);
    console.log(`vendor OK: ${man.runtime.length} runtime files, ${man.wheels.length} wheels (release ${man.release})`);
    return;
  }
  fs.mkdirSync(VENDOR_DIR, { recursive: true });
  const lockRaw = await get(BASE + 'pyodide-lock.json');
  const lock = JSON.parse(lockRaw.toString('utf8'));
  if (!lock.packages || typeof lock.packages !== 'object') throw new Error('pyodide-lock.json has no packages table');
  // transitive closure of the curated set over the lock's depends edges
  const closure = new Set(CURATED);
  for (let grew = true; grew;) {
    grew = false;
    for (const name of [...closure]) {
      const p = lock.packages[name];
      if (!p) throw new Error(`curated package ${name} is not in pyodide-lock.json`);
      for (const d of p.depends || []) if (!closure.has(d)) { closure.add(d); grew = true; }
    }
  }
  const runtime = [];
  for (const f of RUNTIME_FILES) {
    const buf = await get(BASE + f);
    if (buf.length === 0) throw new Error(`empty download: ${f}`);
    fs.writeFileSync(path.join(VENDOR_DIR, f), buf);
    runtime.push({ path: f, sha256: sha256(buf), size: buf.length, verified: 'recorded-at-vendor-time' });
    console.log(`runtime ${f} ${buf.length} bytes ${runtime[runtime.length - 1].sha256.slice(0, 12)}`);
  }
  const wheels = [];
  for (const name of [...closure].sort()) {
    const p = lock.packages[name];
    const buf = await get(BASE + p.file_name);
    const h = sha256(buf);
    if (h !== p.sha256) { try { fs.unlinkSync(path.join(VENDOR_DIR, p.file_name)); } catch { /* absent */ } throw new Error(`hash mismatch for ${p.file_name}: lock says ${p.sha256}, got ${h}`); }
    fs.writeFileSync(path.join(VENDOR_DIR, p.file_name), buf);
    wheels.push({ name, version: p.version, file: p.file_name, sha256: h, size: buf.length, verified: 'pyodide-lock.json' });
    console.log(`wheel   ${p.file_name} ${buf.length} bytes ok`);
  }
  const manifest = {
    v: 1, release: RELEASE, base: BASE, curated: CURATED,
    generatedAt: new Date().toISOString(),
    note: 'wheels are verified against the release lock; runtime file hashes are recorded at vendor time (upstream publishes none)',
    runtime, wheels,
  };
  fs.writeFileSync(manPath, JSON.stringify(manifest, null, 2) + '\n');
  // one pins file drives both hosts: micropip (browser, findlinks) and pip (desktop venv).
  // Two lock entries are pyodide-channel artifacts, not PyPI packages, and stay
  // out of the pip file (desktop pip resolves real equivalents itself).
  const NON_PIP = new Set(['openblas', 'matplotlib-pyodide']);
  const req = wheels.filter((w) => !NON_PIP.has(w.name)).map((w) => `${w.name}==${w.version}`).join('\n') + '\n';
  fs.writeFileSync(path.join(ROOT, 'python', 'requirements.txt'), `# generated by node tools/vendor-pyodide.mjs from pyodide-lock.json (release ${RELEASE}); do not hand-edit\n` + req);
  const total = [...runtime, ...wheels].reduce((n, f) => n + f.size, 0);
  console.log(`wrote vendor/pyodide/VENDOR.json and python/requirements.txt (${wheels.length} wheels, ${(total / 1048576).toFixed(1)} MiB total)`);
}

main().catch((e) => { console.error(`vendor-pyodide failed: ${e.message || e}`); process.exit(1); });
