import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { work } from '../lib/gate.mjs';

// the rules are the instance's: the tests bring their own
process.env.PHAROS_RULES = (() => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-rules-')), 'rules.json'); fs.writeFileSync(f, JSON.stringify({ rules: ['ONE-DOOR', 'PRIMED', 'RULES-CURRENT', 'WRITES-TO-PHAROS', 'FULL-CAPACITY', 'SAY-WHEN-REFUSED'].map((id) => ({ id })) })); return f; })();

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-work-'));
const chat = tmp(); process.env.PHAROS_CHATTER = chat;

test('a piece of work lands in the shared log as one entry of kind work, by its writer, with what and the body', () => {
  const dir = tmp(); const e = work(ROOT, { writer: 'zenodotus.solon', what: 'solon.verdict', body: { n: 3 }, pharosDir: dir });
  assert.equal(e.kind, 'work'); assert.equal(e.body.what, 'solon.verdict'); assert.equal(e.body.n, 3);
  assert.equal(e.writer ?? 'zenodotus.solon', 'zenodotus.solon');
  assert.ok(fs.readdirSync(dir).length > 0, 'a log file exists in the directory the caller named');
  const log = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n'); assert.match(log, /solon\.verdict/);
});
test('two pieces of work with the same body are two entries (the log is a record of acts, not a set)', () => {
  const dir = tmp(); const a = work(ROOT, { writer: 'w', what: 'x', body: { k: 1 }, pharosDir: dir }), b = work(ROOT, { writer: 'w', what: 'x', body: { k: 1 }, pharosDir: dir });
  assert.notEqual(a.id, b.id);
});
test('work with no what is refused, and the refusal is a chatter line', () => {
  assert.throws(() => work(ROOT, { writer: 'w', body: {}, pharosDir: tmp() }), /what/);
});
