// vendored third-party code (lib/quickjs): never edited by hand, and loadable as it stands.
// tools/vendor-quickjs.mjs regenerates the folder and its pins from the published packages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'quickjs');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const files = () => walk(DIR).map((f) => path.relative(DIR, f).split(path.sep).join('/')).filter((f) => f !== 'VENDOR.sha256').sort();
const pins = () => new Map(fs.readFileSync(path.join(DIR, 'VENDOR.sha256'), 'utf8').trim().split('\n').map((l) => { const [hash, f] = l.split(/\s+/); return [f, hash]; }));

test('every vendored engine file matches its pin, and there is no unpinned or missing file', () => {
  const want = pins();
  assert.deepEqual(files(), [...want.keys()].sort());
  for (const [f, hash] of want) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(DIR, f))).digest('hex'), hash, f);
});

test('the engine imports only its own files and Node built-ins, so it loads with nothing installed', () => {
  let seen = 0;
  for (const f of files().filter((x) => x.endsWith('.mjs'))) {
    const src = fs.readFileSync(path.join(DIR, f), 'utf8');
    for (const m of src.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/g)) { // regex-ok: import statements of a source file
      const spec = m[1] || m[2]; seen++;
      if (spec.startsWith('node:')) continue;
      assert.ok(spec.startsWith('.'), `${f} imports ${spec}`);
      assert.ok(fs.existsSync(path.resolve(DIR, path.dirname(f), spec)), `${f} imports ${spec}, which is not there`);
    }
  }
  assert.ok(seen > 5);
});
