#!/usr/bin/env node
// gu: chat with a document through khora (encounter), janus (reason) and penelope (generate), all reached in place, none copied.
//   gu where                     the pins, the checkouts, the priors home (JSON); exit 1 when something is absent or drifted
//   gu pin                       rewrite gu.json from the checkouts as they are now (a deliberate act)
//   gu chat <file> [-q "..."]... [--define relation:shape:giver] [--fold] [--no-fallback]   read the file in the language khora places it; English goes through penelope's pipeline (read, relate, judge, write), with khora's fold as a labelled fallback; --fold asks the fold only; --no-fallback never falls back; with none, and a terminal, ask on stdin
//   gu derive <file> --relation <lemma> [--giver <who>]   one sentence per line; say what follows (needs a giver's licence)
// --log <dir> moves the pharos log (default: $PHAROS, else ~/.pharos/gu). --allow-drift runs against changed entry files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { openGu, status, pin, GuGap } from '../lib/gu.mjs';

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1] ?? null; };
const flags = (n) => argv.flatMap((a, i) => (a === n ? [argv[i + 1]] : []));
const has = (n) => argv.includes(n);
const out = (v) => console.log(JSON.stringify(v, null, 2));
const open = () => openGu({ dir: flag('--log') ?? process.env.PHAROS ?? path.join(os.homedir(), '.pharos', 'gu'), allowDrift: has('--allow-drift') });

try {
  const cmd = argv[0];
  if (cmd === 'where') { const s = status(); out(s); process.exit(s.ok ? 0 : 1); }
  else if (cmd === 'pin') out(pin());
  else if (cmd === 'chat' && argv[1]) {
    const gu = await open(); const text = fs.readFileSync(argv[1], 'utf8');
    for (const d of flags('--define')) { const [relation, shape, ...g] = d.split(':'); gu.define({ relation, shape, giver: g.join(':') }); }   // --define relation:shape:giver (shape: adjacency | transitive)
    const r = await gu.encounter(text);
    console.error(`${r.language ?? 'language undecided'}: ${r.gap ? `gap ${JSON.stringify(r.gap)}` : r.via === 'pipeline' ? `pipeline: read ${r.paragraphs} paragraph(s), ${r.premises} premise(s) on the ledger${r.refused?.length ? `, set aside: ${r.refused.join(', ')}` : ''}` : r.paragraphs ? `read ${r.read}/${r.paragraphs} paragraphs, ${r.sentences} sentences, ${r.facts} facts` : `read ${r.sentences} sentences, ${r.facts} facts, answering in its own fold`}`);
    const qs = flags('-q');
    if (qs.length) for (const q of qs) { const a = await gu.ask(q, { via: has('--fold') ? 'fold' : 'pipeline', fallback: !has('--no-fallback') }); if (has('--explain')) { if (a.premises?.length) console.log('premises:\n' + a.premises.map((p) => '  \u00b7 ' + p).join('\n')); console.log(`Q: ${q}`); console.log(`  M \u22a8 ${JSON.stringify((a.text ?? q).replace(/\.$/, ""))}  \u2192  ${(a.verdict && a.verdict.join(', ')) || a.type}${a.products ? `   (over ${a.premises?.length ?? 0} premises; ${a.products} derived)` : ''}`); if (a.grounds?.length) console.log(`  grounds: ${a.grounds.join(', ')}`); console.log(`A: ${a.text ?? `(${a.type}: no answer)`}${a.via ? `   [${a.via}]` : ''}`); } else console.log(`Q: ${q}\nA: ${a.text ?? `(${a.type}: no answer)`}${a.via ? `   [${a.via}${a.verdict ? `: ${a.verdict.join(', ')}` : ''}]` : ''}`); }
    else if (process.stdin.isTTY) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); for (;;) { const q = await rl.question('? '); if (!q.trim()) break; const a = await gu.ask(q, { via: has('--fold') ? 'fold' : 'pipeline' }); console.log(`${a.text ?? `(${a.type}: no answer)`}${a.via ? `   [${a.via}]` : ''}`); } rl.close(); }
    else console.error('no -q and no terminal: nothing asked');
    process.exit(0);
  } else if (cmd === 'derive' && argv[1] && flag('--relation')) {
    const gu = await open(); const sentences = fs.readFileSync(argv[1], 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
    const r = await gu.derive({ sentences, relation: flag('--relation'), giver: flag('--giver') });
    out({ said: r.said.map((s) => s.text), refused: r.refused.map((x) => ({ type: x.type, why: x.why })) });
    process.exit(0);
  } else if (cmd === 'ingest' && argv[1]) {
    const gu = await open(); const text = fs.readFileSync(argv[1], 'utf8');
    out(await gu.ingest({ text, source: argv[1] })); process.exit(0);
  } else if (cmd === 'query') {
    const gu = await open(); const q = (flags('-q')[0]) ?? null;
    const r = await gu.query({ question: q, verb: flag('--verb'), from: flag('--from'), kind: flag('--kind'), smell: has('--smell') });
    out({ answer: r.answer, cost: r.cost, converged: r.converged, contested: !!r.contested, ties: r.ties, smell: r.smell ?? null, path: (r.path ?? []).map((s) => `${s.from} ${s.dir}${s.rel}${s.dir} ${s.to}`) });
    process.exit(0);
  } else if (cmd === 'research' && (argv[1] || has('--web'))) {
    const gu = await open(); const q = (flags('-q')[0]) ?? null;
    const r = has('--web')
      ? await gu.researchWeb({ question: q, qid: flag('--qid') ?? null, verb: flag('--verb'), from: flag('--from') })
      : await gu.research({ text: fs.readFileSync(argv[1], 'utf8'), question: { text: q, qid: flag('--qid') ?? null, source: 'cli' }, verb: flag('--verb'), from: flag('--from') });
    out({ answer: r.answer, cost: r.cost, converged: r.converged, contested: !!r.contested, ties: r.ties, gap: r.gap ?? null, path: (r.path ?? []).map((s) => `${s.from} ${s.dir}${s.rel}${s.dir} ${s.to}`) });
    process.exit(0);
  } else if (cmd === 'fold') {
    const gu = await open(); const q = (flags('-q')[0]) ?? null;
    const { theFold } = await import('../lib/the-fold.mjs');
    let sources = [], text;
    if (has('--web')) { const { retrieve } = await import('../lib/web.mjs'); const pages = await retrieve(q, { limit: Number(flag('--pages') ?? 3) }); sources = pages.map((p) => ({ name: p.title, text: p.text })); }
    else if (argv[1]) { text = fs.readFileSync(argv[1], 'utf8'); sources = [{ name: argv[1], text }]; }
    const assertion = (flag('--s') || flag('--o')) ? { s: flag('--s'), rel: flag('--verb'), o: flag('--o') } : null;
    const r = await theFold({ dir: gu.state().log, sources, text, question: q, assertion, from: flag('--from'), verb: flag('--verb'), kind: flag('--kind'), language: flag('--lang') });
    out({ asserted: r.asserted, contested: r.contested, reopened: r.reopened, answer: r.answer, ...(r.spoken ? { language: r.spoken.language, spoken: r.spoken.text, predicate: r.spoken.predicate?.surface ?? r.spoken.predicate?.gap ?? null } : {}), corroboration: { sources: r.presentSources, instruments: r.instruments, singleInstrument: r.singleInstrument }, sources: r.sources });
    process.exit(0);
  } else { console.error('usage: gu where | pin | fold [-q ...] [--web|file] [--verb v --s x --o y] [--lang code] | ingest <file> | query -q ... | chat <file> [-q "..."] | research <file> -q "..." [--verb v] [--from e] | derive <file> --relation <lemma> [--giver <who>]   (--log <dir>, --allow-drift)'); process.exit(2); }
} catch (e) {
  if (e instanceof GuGap) { console.error(JSON.stringify({ error: { code: e.code, message: e.why } })); process.exit(1); }
  throw e;
}
