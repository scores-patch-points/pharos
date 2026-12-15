// vendored third-party code (lib/vendor): never edited by hand, and loadable as it stands by Node and by a browser with no bundler.
// tools/vendor-noble.mjs regenerates the folder and its pins from the published packages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const VENDOR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'vendor');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const files = () => walk(VENDOR).map((f) => path.relative(VENDOR, f).split(path.sep).join('/')).filter((f) => f !== 'VENDOR.sha256').sort();
const pins = () => new Map(fs.readFileSync(path.join(VENDOR, 'VENDOR.sha256'), 'utf8').trim().split('\n').map((l) => { const [hash, f] = l.split(/\s+/); return [f, hash]; }));

test('every vendored file matches its pin, and there is no unpinned or missing file', () => {
  const want = pins();
  assert.deepEqual(files(), [...want.keys()].sort());
  for (const [f, hash] of want) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(VENDOR, f))).digest('hex'), hash, f);
});

test('vendored code imports only relative files inside lib/vendor (a browser cannot resolve a package name)', () => {
  let seen = 0;
  for (const f of files().filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(VENDOR, f), 'utf8');
    for (const m of src.matchAll(/^\s*(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm)) {
      const spec = m[1] || m[2] || m[3]; seen++;
      assert.ok(spec.startsWith('.'), `${f} imports ${spec}`);
      const to = path.resolve(VENDOR, path.dirname(f), spec);
      assert.ok(to.startsWith(VENDOR + path.sep) && fs.existsSync(to), `${f} imports ${spec}, which is not a vendored file`);
    }
  }
  assert.ok(seen > 10, 'the check found the imports it is meant to check');
});
