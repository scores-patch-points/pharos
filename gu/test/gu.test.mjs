import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

test('any language: placed by khora\'s gate, read when a codec exists, its questions a typed gap, a language with no codec a typed gap; never English by default', { skip }, async () => {
  const gu = await openGu({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'gu-t-')) });
  const fr = await gu.encounter("Marie a donné un livre à Pierre. Il l'a lu.");
  assert.equal(fr.language, 'fra'); assert.ok(fr.read && fr.cast.length >= 1 && fr.tier, JSON.stringify(fr));   // the cast is NOT asserted to hold Marie: khora's French read finds only Pierre here (README, Open)
  const q = await gu.ask('Qui a donné un livre ?');
  assert.equal(q.gap, 'no_answering_engine'); assert.equal(q.handled, false); assert.match(q.text, /fra/);
  const el = await gu.encounter('Ο Γιάννης έδωσε ένα βιβλίο στη Μαρία.'); assert.equal(el.language, 'ell'); assert.equal(el.tier, 'lexical');
  const ru = await gu.encounter('Привет, как дела?'); assert.equal(ru.gap.type, 'no_codec'); assert.equal(ru.language, 'rus');
  await gu.encounter('Mina gave Jonathan a book.');
  assert.equal((await gu.ask('Who gave Jonathan a book?')).text, 'Mina.', 'control: English is still answered');
  assert.equal((await gu.ask('Qui a donné un livre à Jonathan ?')).type, 'unread', 'a French question over an English document is not answered as English');
});
