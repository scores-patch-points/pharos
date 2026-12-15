#!/usr/bin/env node
// Rebuild lib/vendor from the published noble packages. Usage: node tools/vendor-noble.mjs <node_modules folder> [--check]
//
// Get the input outside this repository, with install scripts off, and check the registry signatures first:
//   npm install --ignore-scripts --save-exact @noble/curves@<CURVES> && npm audit signatures
// Only the files that @noble/curves/ed25519.js imports (directly or not) are copied, with their licences. The one edit is that a package
// name in an import ('@noble/hashes/x.js') becomes a relative path, so a browser with no bundler can load the files. --check writes nothing
// and exits 1 if lib/vendor differs from what these packages produce.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const CURVES = '2.4.0', HASHES = '2.4.0';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'vendor');
const [from, flag] = process.argv.slice(2);
if (!from) { console.error('usage: node tools/vendor-noble.mjs <node_modules folder> [--check]'); process.exit(2); }

const PKG = { curves: path.join(from, '@noble', 'curves'), hashes: path.join(from, '@noble', 'hashes') };
for (const [name, version] of [['curves', CURVES], ['hashes', HASHES]]) {
  const got = JSON.parse(fs.readFileSync(path.join(PKG[name], 'package.json'), 'utf8')).version;
  if (got !== version) { console.error(`@noble/${name} is ${got}, this script is pinned to ${version}`); process.exit(2); }
}

const IMPORT = /^(\s*(?:import|export)\b[^;'"]*?\bfrom\s*['"])([^'"]+)(['"])/gm;
const out = new Map(); // 'noble-curves/ed25519.js' -> text
const todo = ['noble-curves/ed25519.js'];
while (todo.length) {
  const rel = todo.pop(); if (out.has(rel)) continue;
  const [dir, ...rest] = rel.split('/');
  const src = fs.readFileSync(path.join(PKG[dir.replace('noble-', '')], ...rest), 'utf8');
  out.set(rel, src.replace(IMPORT, (all, head, spec, tail) => {
    const m = spec.match(/^@noble\/(curves|hashes)\/(.+)$/);
    const target = m ? `noble-${m[1]}/${m[2]}` : path.posix.join(path.posix.dirname(rel), spec);
    if (!m && !spec.startsWith('.')) throw new Error(`${rel} imports ${spec}: not a noble package or a relative file`);
    todo.push(target);
    return m ? head + path.posix.relative(path.posix.dirname(rel), target) + tail : all;
  }));
}
for (const name of ['curves', 'hashes']) out.set(`noble-${name}/LICENSE`, fs.readFileSync(path.join(PKG[name], 'LICENSE'), 'utf8'));
const files = [...out.keys()].sort();
out.set('VENDOR.sha256', files.map((f) => `${crypto.createHash('sha256').update(out.get(f)).digest('hex')}  ${f}`).join('\n') + '\n');

if (flag === '--check') {
  const bad = [...out].filter(([f, text]) => { try { return fs.readFileSync(path.join(OUT, f), 'utf8') !== text; } catch { return true; } }).map(([f]) => f);
  console.log(bad.length ? `differs: ${bad.join(', ')}` : `lib/vendor matches @noble/curves ${CURVES} and @noble/hashes ${HASHES}`);
  process.exit(bad.length ? 1 : 0);
}
fs.rmSync(OUT, { recursive: true, force: true });
for (const [f, text] of out) { fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true }); fs.writeFileSync(path.join(OUT, f), text); }
console.log(`vendored ${files.length} files from @noble/curves ${CURVES} and @noble/hashes ${HASHES} into lib/vendor`);
