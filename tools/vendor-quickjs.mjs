#!/usr/bin/env node
// Rebuild lib/quickjs from the published packages: the JavaScript engine, built to WebAssembly, that `run` uses to
// contain a script on any machine. Usage: node tools/vendor-quickjs.mjs <node_modules folder> [--check]
//
// Get the input outside this repository, with install scripts off, and check the registry signatures first:
//   npm install --ignore-scripts --save-exact quickjs-emscripten-core@<V> @jitl/quickjs-wasmfile-release-sync@<V> && npm audit signatures
// Only the files Node and a browser worker load are copied, with their licences. The one edit is that a package name
// in an import becomes a relative path, so the files load without an install. --check writes nothing and exits 1 if
// lib/quickjs differs from what these packages produce.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const VERSION = '0.32.0';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'quickjs');
const [from, flag] = process.argv.slice(2);
if (!from) { console.error('usage: node tools/vendor-quickjs.mjs <node_modules folder> [--check]'); process.exit(2); }

const PACKAGES = {
  core: { name: 'quickjs-emscripten-core', files: ['index.mjs', 'chunk-TAV5CUKK.mjs', 'chunk-V2S4ZYJR.mjs', 'module-ES6BEMUI.mjs', 'module-asyncify-2EFITU5U.mjs'] },
  'release-sync': { name: '@jitl/quickjs-wasmfile-release-sync', files: ['index.mjs', 'ffi.mjs', 'emscripten-module.mjs', 'emscripten-module.wasm'] },
  'ffi-types': { name: '@jitl/quickjs-ffi-types', files: ['index.mjs'] },
};
// the package names that appear in imports, and the vendored file each one means
const NAMES = { '@jitl/quickjs-ffi-types': 'ffi-types/index.mjs', '@jitl/quickjs-wasmfile-release-sync/emscripten-module': 'release-sync/emscripten-module.mjs' };

const out = new Map(); // 'core/index.mjs' -> bytes
for (const [dir, { name, files }] of Object.entries(PACKAGES)) {
  const root = path.join(from, ...name.split('/'));
  const got = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  if (got !== VERSION) { console.error(`${name} is ${got}, this script is pinned to ${VERSION}`); process.exit(2); }
  for (const file of files) {
    let bytes = fs.readFileSync(path.join(root, 'dist', file));
    if (file.endsWith('.mjs')) {
      let text = bytes.toString('utf8');
      for (const [spec, to] of Object.entries(NAMES)) {
        let rel = path.posix.relative(dir, to);
        if (!rel.startsWith('.')) rel = `./${rel}`;
        text = text.split(`"${spec}"`).join(`"${rel}"`).split(`'${spec}'`).join(`'${rel}'`);
      }
      bytes = Buffer.from(text);
    }
    out.set(`${dir}/${file}`, bytes);
  }
  out.set(`${dir}/LICENSE`, fs.readFileSync(path.join(root, 'LICENSE')));
}
const files = [...out.keys()].sort();
out.set('VENDOR.sha256', Buffer.from(files.map((f) => `${crypto.createHash('sha256').update(out.get(f)).digest('hex')}  ${f}`).join('\n') + '\n'));

if (flag === '--check') {
  const bad = [...out].filter(([f, bytes]) => { try { return !fs.readFileSync(path.join(OUT, f)).equals(bytes); } catch { return true; } }).map(([f]) => f);
  console.log(bad.length ? `differs: ${bad.join(', ')}` : `lib/quickjs matches the ${VERSION} packages`);
  process.exit(bad.length ? 1 : 0);
}
fs.rmSync(OUT, { recursive: true, force: true });
for (const [f, bytes] of out) { fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true }); fs.writeFileSync(path.join(OUT, f), bytes); }
console.log(`vendored ${files.length} files from the ${VERSION} packages into lib/quickjs`);
