// agent-marks: marks between agents are ordinary pharos entries under a small law. Each test names how it could be false.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { lay, view, check, weightOf, KINDS, MAX_BATCH } from '../tools/agent-marks.mjs';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-marks-t-')), claim = (head, extra = {}) => ({ kind: 'agent-claim', head, reader: 'any session about to start the same work', what: 'x', ...extra });
test('FALSE IF a trace nobody acts on can be laid: no reader, a head that is text, an unstamped finding, an offer with no where, a blocker with no unblock, an unknown kind are each refused, and a refusal writes nothing', () => {
  assert.equal(check({ kind: 'agent-claim', head: 'khora/ocr-reread' }).code, 'NO_READER'); assert.equal(check(claim('what should we do next')).code, 'HEAD_IS_TEXT'); assert.equal(check({ kind: 'agent-finding', head: 'a', reader: 'r', where: 'p' }).code, 'FINDING_UNSTAMPED');
  assert.equal(check({ kind: 'agent-offer', head: 'a', reader: 'r' }).code, 'NO_WHERE'); assert.equal(check({ kind: 'agent-blocker', head: 'a', reader: 'r' }).code, 'NO_UNBLOCK'); assert.equal(check({ kind: 'agent-note', head: 'a', reader: 'r' }).code, 'UNKNOWN_KIND'); assert.equal(check(claim('khora/ocr-reread')), null);
  const dir = tmp(), r = lay([claim('ok/one'), { kind: 'agent-claim', head: 'bad/one' }], { writer: 'agent.a', dir }); assert.equal(r.written, 0); assert.equal(r.refused[0].code, 'NO_READER'); assert.equal(fs.readdirSync(dir).length, 0, 'all or nothing');
  assert.equal(lay(Array.from({ length: MAX_BATCH + 1 }, (_, i) => claim(`h/${i}`)), { writer: 'agent.a', dir }).refused[0].code, 'BATCH_TOO_LARGE');
});
test('FALSE IF two writers can conflict or overwrite: each writes only its own file; a later claim by the same writer replaces its earlier one in the view; two writers claiming one head unseen are CONTESTED, both shown', () => {
  const dir = tmp(); lay([claim('khora/parser-alternatives', { what: 'first' })], { writer: 'agent.a', dir }); lay([claim('khora/parser-alternatives', { what: 'second' })], { writer: 'agent.a', dir });
  assert.deepEqual(fs.readdirSync(dir).sort(), ['agent.a.jsonl']); let v = view({ dir }); assert.equal(v.claims.length, 1); assert.equal(v.claims[0].what, 'second'); assert.equal(v.claims[0].contested, false);
  const other = tmp(); lay([claim('khora/parser-alternatives', { what: 'mine too' })], { writer: 'agent.b', dir: other }); fs.copyFileSync(path.join(other, 'agent.b.jsonl'), path.join(dir, 'agent.b.jsonl'));   // b wrote without having seen a: as two branches would
  v = view({ dir }); assert.equal(v.claims.length, 2); assert.ok(v.claims.every((c) => c.contested)); assert.deepEqual(v.writers.filter((w) => w.startsWith('agent.')), ['agent.a', 'agent.b']);
});
test('FALSE IF a claim never lapses or the kinds sit in deciding cells: `since` counts the writer own later marks (no clock); the reuse weight still falls with age; every kind is Existence or Structure; blockers and findings all stand', async () => {
  const d0 = tmp(); lay([claim('a/one')], { writer: 'agent.a', dir: d0 }); assert.equal(view({ dir: d0 }).claims[0].since, 0); await new Promise((r) => setTimeout(r, 5)); lay([claim('a/two'), claim('a/three')], { writer: 'agent.a', dir: d0 });
  const c = view({ dir: d0 }).claims.find((x) => x.head === 'a/one'); assert.equal(c.since, 2, 'two later marks by the same writer, and a/one was not laid again');
  const now = Date.parse('2026-11-28T12:00:00Z'); assert.equal(weightOf('2026-11-28T12:00:00Z', now), 1); assert.ok(weightOf('2026-11-28T11:00:00Z', now) < 0.001); assert.ok(weightOf('2026-11-28T11:59:00Z', now) > weightOf('2026-11-28T11:00:00Z', now));
  for (const k of Object.values(KINDS)) assert.ok(!['DEF', 'EVA', 'REC'].includes(k.cell.split('·')[0]), k.cell);
  const dir = tmp(); lay([{ kind: 'agent-blocker', head: 'janus/hyperlexicon-ledger', reader: 'the owner', unblocks: 'the ledger on this machine' }, { kind: 'agent-finding', head: 'khora/ocr-reread/run2', reader: 'anyone about to re-measure', split: 'fresh', stamp: '2026-11-28T15:17:03Z', where: 'khora eval/ocr-reread/RESULTS-2.md', what: 'gate passed' }], { writer: 'agent.a', dir });
  lay([{ kind: 'agent-blocker', head: 'janus/hyperlexicon-ledger', reader: 'the owner', unblocks: 'still the ledger' }], { writer: 'agent.a', dir }); const v = view({ dir }); assert.equal(v.blockers.length, 2, 'latest: all'); assert.equal(v.findings.length, 1); assert.equal(v.findings[0].split, 'fresh');
});
