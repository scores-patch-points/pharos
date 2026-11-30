// gu/lib/scenario.mjs: the smallest run that uses every capacity gu has (encounter in English and in other languages, ask, derive).
// `gu pin` traces THIS, so the pinned closure is by construction what gu uses and nothing else.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openGu } from './gu.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-scenario-'));
const gu = await openGu({ dir, allowDrift: true });
const fail = (...a) => { console.error('scenario failed:', ...a); process.exit(1); };

// other languages: placed by khora's gate, read, and their questions a typed gap
const fr = await gu.encounter('Marie a donné un livre à Pierre. Pierre a lu le livre.');
const el = await gu.encounter('Ο Γιάννης έδωσε ένα βιβλίο στη Μαρία.');
const fa = await gu.ask('Qui a donné un livre ?');
const ea = await gu.ask('Ποιος έδωσε ένα βιβλίο;');
if (fr.language !== 'fra' || !fr.answering || fa.text !== 'Marie' || el.language !== 'ell' || el.answering || ea.type !== 'unread') fail('multilingual', fr.language, fa.text, el.language, ea.type);
const ru = await gu.encounter('Привет, как дела?');
// Russian either reads (its codec is present here) or is a typed gap (absent here);
// both are correct, and neither is a crash. Do not pin an environment assumption.
if (ru.gap) { if (!['no_codec', 'codec_not_vendored', 'no_language'].includes(ru.gap.type)) fail('russian gap', JSON.stringify(ru.gap)); }
else if (ru.language !== 'rus' || !ru.read) fail('russian', JSON.stringify(ru));

// English, the pipeline: read, related over a declared relation, judged and written
gu.define({ relation: 'succeed', shape: 'adjacency', giver: 'owner:scenario' });
const pe = await gu.encounter('Then Zorblat succeeded Quenlo.\n\nThen Quenlo succeeded Marivel.');
const pf = await gu.ask('Did Zorblat succeed Marivel?');
if (pe.via !== 'pipeline' || pf.via !== 'pipeline' || pf.verdict?.[0] !== 'follows') fail('pipeline', JSON.stringify(pe), JSON.stringify(pf));

// English, the fold (the labelled fallback): read, asked, derived
await gu.encounter('Mr. Bennet replied that he had not.\n\nMrs. Long told Mrs. Bennet about Netherfield.');
const a = await gu.ask('Who told Mrs. Bennet about Netherfield?');
const d = await gu.derive({ sentences: ['Zorblat succeeded Quenlo.', 'Quenlo succeeded Marivel.'], relation: 'succeed', giver: 'owner:scenario' });
if (a.text !== 'Mrs. Long.' || d.said.length !== 1) fail('english', a.text, d.said.length);
fs.rmSync(dir, { recursive: true, force: true });

// THE FOLD — exercise the one pipeline so the pin records every repo it loads (janus included).
import { theFold } from './the-fold.mjs';
await theFold({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'gu-fold-')), text: 'Alice manages Bob. Bob manages Carol.', question: 'Who manages Carol?', assertion: { s: 'alice', rel: 'manage', o: 'carol' }, from: 'carol', verb: 'manage' });

