import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writes, ledger } from '../tools/domain-ledger.mjs';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'domain-ledger.mjs');
const repo = (files) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-')); for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); } return d; };
const run = (d, ...a) => spawnSync(process.execPath, [TOOL, '--repo', d, ...a], { encoding: 'utf8' });

const OWN = `export const K = [{ kind: "being", cell: "INS·Figure" }, { kind: "sign", cell: "SIG·Figure" }];\n`;
const OUT = `weave(h, { cell: "SYN·Pattern", kind: "edge", body: {} });\nconst T = { "verdict": { cell: "EVA·Figure" } };\n`;

test('a write is a kind bound to a cell, in either order or in a declaration table; the cell\'s domain comes from cells.json', () => {
  const d = repo({ 'native/a.mjs': OWN + OUT });
  const w = writes(d, ['native']);
  assert.deepEqual(w.map((x) => `${x.kind}|${x.cell}|${x.domain}`).sort(), ['being|INS·Figure|Existence', 'edge|SYN·Pattern|Structure', 'sign|SIG·Figure|Existence', 'verdict|EVA·Figure|Interpretation']);
});

test('a repo that writes only its own domain is clean; writes in the other two domains are out of domain', () => {
  const d = repo({ 'native/a.mjs': OWN + OUT });
  const e = ledger(d, 'Existence', { roots: ['native'] });
  assert.equal(e.inDomain, 2); assert.deepEqual(e.outOfDomain.map((x) => x.kind).sort(), ['edge', 'verdict']);
  assert.equal(ledger(repo({ 'native/a.mjs': OWN }), 'Existence', { roots: ['native'] }).outOfDomain.length, 0);
});

test('reading is free: mentioning a cell without writing a kind into it is not a write', () => {
  const d = repo({ 'native/r.mjs': `const c = cellById("SYN·Pattern"); const rows = fold({ cell: "DEF·Figure" });\n` });
  assert.equal(writes(d, ['native']).length, 0);
});

test('the ratchet: a new out-of-domain write fails; once recorded it is carried; a second new one fails again; one that is gone is reported', () => {
  const d = repo({ 'native/a.mjs': OWN + OUT });
  assert.equal(run(d, '--domain', 'Existence', '--root', 'native').status, 1);
  assert.equal(run(d, '--domain', 'Existence', '--root', 'native', '--record', '--why', 'carried as found').status, 0);
  assert.equal(run(d, '--domain', 'Existence', '--root', 'native').status, 0, 'recorded writes are carried');
  fs.appendFileSync(path.join(d, 'native/a.mjs'), `weave(h, { kind: "gender", cell: "DEF·Figure" });\n`);
  const r = run(d, '--domain', 'Existence', '--root', 'native'); assert.equal(r.status, 1); assert.match(r.stderr, /gender \(DEF·Figure\)/);
  fs.writeFileSync(path.join(d, 'native/a.mjs'), OWN);
  assert.equal(JSON.parse(run(d, '--domain', 'Existence', '--root', 'native').stdout).goneFromSource, 2, 'what was fixed is reported, and the baseline keeps its record');
});

test('tests, experiments and vendored code INSIDE a scanned root are not scanned; a usage error is exit 2', () => {
  const d = repo({ 'native/a.mjs': OWN, 'native/a.test.mjs': OUT, 'native/experiments/x.mjs': OUT, 'native/vendor/v.mjs': OUT });
  assert.equal(ledger(d, 'Existence', { roots: ['native'] }).outOfDomain.length, 0);
  assert.equal(run(d, '--domain', 'Nonsense').status, 2);
});

test('the protocol\'s own entries (kind declarations, retractions, the frame) are exempt by the exact pair; the same kind name at another cell still counts', () => {
  const d = repo({ 'native/a.mjs': OWN + `P.weave(h, { cell: "DEF·Figure", kind: "kind" });\nP.weave(h, { cell: "NUL·Figure", kind: "retract" });\nP.weave(h, { cell: "SYN·Pattern", kind: "frame" });\n` });
  const e = ledger(d, 'Existence', { roots: ['native'] });
  assert.equal(e.protocol, 2); assert.deepEqual(e.outOfDomain.map((x) => `${x.kind}|${x.cell}`), ['frame|SYN·Pattern']);
});
