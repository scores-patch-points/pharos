import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { status, openGu, GuGap } from '../lib/gu.mjs';
import * as R from '../lib/reach.mjs';

const st = status();
const skip = st.ok ? false : `siblings or priors absent/drifted: ${JSON.stringify(Object.fromEntries(Object.entries(st.pins).map(([r, p]) => [r, p.state])))} priors ${st.priors.state}`;

test('the manifest pins khora, penelope and Zenodotus, and no janus code (the trace loaded none)', () => {
  const m = R.readManifest();
  assert.deepEqual(Object.keys(m.pins).sort(), ['Zenodotus', 'khora', 'penelope']);
  assert.ok(m.priors.files['pos-eng.json'] && m.priors.files['pos-fra.json'] && m.priors.files['frame-fra.json'], 'the traced priors cover English and the languages the scenario read');
  assert.ok(Object.values(m.pins).every((p) => /^[0-9a-f]{40}$/.test(p.commit) && Object.keys(p.files).length));
});

test('an absent checkout is a typed gap that says how to get it, never a bare module-not-found', async () => {
  const e = await openGu({ env: { GU_KHORA_HOME: '/nonexistent/khora' }, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'gu-t-')) }).catch((x) => x);
  assert.ok(e instanceof GuGap); assert.equal(e.code, 'khora-absent'); assert.match(e.why, /gh repo clone/);
});

test('no priors is a typed gap naming where it looked', () => {
  const m = R.readManifest();
  assert.throws(() => R.priors(m.priors, { env: { KHORA_PRIORS_DIR: '/nonexistent' } }), (e) => e instanceof GuGap && e.code === 'priors-absent' && e.tried.includes('/nonexistent'));
});

test('encounter, ask, derive: a document is read, a question answered from it, a consequence said, one entry each in the log (hashes, never words)', { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-t-'));
  const gu = await openGu({ dir });
  await gu.encounter('Mr. Bennet replied that he had not.\n\nMrs. Long told Mrs. Bennet about Netherfield.');
  assert.equal((await gu.ask('Who told Mrs. Bennet about Netherfield?')).text, 'Mrs. Long.');
  const d = await gu.derive({ sentences: ['Zorblat succeeded Quenlo.', 'Quenlo succeeded Marivel.'], relation: 'succeed', giver: 'owner:test' });
  assert.deepEqual(d.said.map((s) => s.text), ['Zorblat succeeded Marivel.']);
  assert.equal((await gu.derive({ sentences: ['Zorblat succeeded Quenlo.', 'Quenlo succeeded Marivel.'], relation: 'succeed' })).said.length, 0, 'control: no giver, no licence, nothing said');
  const log = fs.readFileSync(path.join(dir, 'gu.jsonl'), 'utf8');
  assert.ok(!log.includes('Netherfield') && !log.includes('Zorblat'), 'the log holds hashes, not the document');
});

test('any language: placed by khora\'s gate, answered in its own fold when khora has a UD parser for it, a typed gap when it has none; never English by default', { skip }, async () => {
  const gu = await openGu({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'gu-t-')) });
  const fr = await gu.encounter('Marie a donné un livre à Pierre. Pierre a lu le livre.');
  assert.equal(fr.language, 'fra'); assert.ok(fr.answering && fr.facts >= 2, JSON.stringify(fr));
  assert.equal((await gu.ask('Qui a lu le livre ?')).text, 'Pierre');
  assert.equal((await gu.ask('Qui a donné un livre à Pierre ?')).text, 'Marie');
  const wrong = await gu.ask('Who read the book?'); assert.equal(wrong.type, 'unread'); assert.equal(wrong.gap, 'language_mismatch', 'a question in another language than the document is not answered');
  const el = await gu.encounter('Ο Γιάννης έδωσε ένα βιβλίο στη Μαρία.'); assert.equal(el.language, 'ell'); assert.equal(el.gap.type, 'no_codec', 'Greek has no catalogued codec: nothing is read, and the gap says so');
  assert.equal((await gu.ask('Ποιος έδωσε ένα βιβλίο;')).type, 'unread', 'a Greek question over a French document is not answered');
  const ru = await gu.encounter('Привет, как дела?'); assert.equal(ru.gap.type, 'codec_not_vendored', 'a codec catalogued but not built on this machine is not no_codec'); assert.equal(ru.language, 'rus'); assert.match(ru.gap.why, /vendor-ud-codec\.mjs rus/);
  const fa = await gu.encounter('علی کتابی را به مریم داد.'); assert.equal(fa.language, 'fas'); assert.ok(!fa.gap, 'Persian: the codec is on disk under another code and is read');
  await gu.encounter('Mina gave Jonathan a book.');
  const viaPipeline = await gu.ask('Who gave Jonathan a book?'); assert.equal(viaPipeline.via, 'pipeline'); assert.equal(viaPipeline.text, 'Mina gave a book.', 'the pipeline WRITES the premise\'s clause core (the recipient is left out by design), not a span');
  assert.equal((await gu.ask('Who gave Jonathan a book?', { via: 'fold' })).text, 'Mina.', 'control: the fold still answers with the span');
  assert.equal((await gu.ask('Qui a donné un livre à Jonathan ?')).type, 'unread', 'a French question over an English document is not answered as English');
});

test('the command line chats in French and says what it did (it crashed on a language with its own fold before: the summary read a cast that only a read-only language has)', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-cli-')); const doc = path.join(dir, 'fr.txt'); fs.writeFileSync(doc, 'Marie a donné un livre à Pierre.\n');
  const r = spawnSync(process.execPath, [new URL('../bin/gu.mjs', import.meta.url).pathname, 'chat', doc, '--log', dir, '-q', 'Qui a donné un livre à Pierre ?'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stderr, /fra: read 1 sentences/); assert.match(r.stdout, /A: Marie/);
  const gr = path.join(dir, 'el.txt'); fs.writeFileSync(gr, 'Ο Γιάννης έδωσε ένα βιβλίο στη Μαρία.\n');
  const g = spawnSync(process.execPath, [new URL('../bin/gu.mjs', import.meta.url).pathname, 'chat', gr, '--log', dir, '-q', 'Ποιος έδωσε ένα βιβλίο;'], { encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr); assert.match(g.stderr, /ell: gap .*no_codec/); assert.match(g.stdout, /have not answered/);
});

test('the pipeline (English): read by khora, related over a declared relation, judged, and WRITTEN by penelope; stated and follows are told apart; an unsupported question says so', { skip }, async () => {
  const gu = await openGu({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'gu-t-')) });
  gu.define({ relation: 'succeed', shape: 'adjacency', giver: 'owner:test' });
  const e = await gu.encounter('Then Zorblat succeeded Quenlo.\n\nThen Quenlo succeeded Marivel.');
  assert.equal(e.via, 'pipeline'); assert.equal(e.premises, 2);
  const stated = await gu.ask('Did Zorblat succeed Quenlo?'); assert.equal(stated.via, 'pipeline'); assert.deepEqual(stated.verdict, ['stated']); assert.equal(stated.text, 'Zorblat succeeded Quenlo.');
  const follows = await gu.ask('Did Zorblat succeed Marivel?'); assert.deepEqual(follows.verdict, ['follows']); assert.equal(follows.text, 'Zorblat succeeded Marivel.', 'a sentence the document never wrote, derived under the declared relation');
  const none = await gu.ask('Did Marivel succeed Zorblat?', { fallback: false }); assert.equal(none.type, 'unread'); assert.equal(none.gap, 'pipeline_none'); assert.match(none.text, /not "no"/, 'open world: nothing said is not no');
  const fold = await gu.ask('Did Marivel succeed Zorblat?'); assert.equal(fold.via, 'fold', 'the fallback is labelled');
});

test('control built to fail: with no declared relation nothing follows (the derivation needs a giver)', { skip }, async () => {
  const gu = await openGu({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'gu-t-')) });
  await gu.encounter('Then Zorblat succeeded Quenlo.\n\nThen Quenlo succeeded Marivel.');
  const r = await gu.ask('Did Zorblat succeed Marivel?', { fallback: false });
  assert.notDeepEqual(r.verdict, ['follows']); assert.equal(r.gap, 'pipeline_none');
});
