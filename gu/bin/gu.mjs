#!/usr/bin/env node
// gu: chat with a document through khora (encounter), janus (reason) and penelope (generate), all reached in place, none copied.
//   gu where                     the pins, the checkouts, the priors home (JSON); exit 1 when something is absent or drifted
//   gu pin                       rewrite gu.json from the checkouts as they are now (a deliberate act)
//   gu chat <file> [-q "..."]... read the file in whatever language khora places it; answer each -q (English only); with none, and a terminal, ask on stdin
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
    const r = await gu.encounter(text);
    console.error(`${r.language ?? 'language undecided'}: ${r.gap ? `gap ${JSON.stringify(r.gap)}` : r.paragraphs ? `read ${r.read}/${r.paragraphs} paragraphs, ${r.sentences} sentences, ${r.facts} facts` : r.answering ? `read ${r.sentences} sentences, ${r.facts} facts, answering in its own fold` : `read only (${r.gap?.type ?? 'no answering fold'}), tier ${r.tier}, ${(r.cast ?? []).length} named referents`}`);
    const qs = flags('-q');
    if (qs.length) for (const q of qs) { const a = await gu.ask(q); console.log(`Q: ${q}\nA: ${a.text ?? `(${a.type}: no answer)`}`); }
    else if (process.stdin.isTTY) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); for (;;) { const q = await rl.question('? '); if (!q.trim()) break; const a = await gu.ask(q); console.log(a.text ?? `(${a.type}: no answer)`); } rl.close(); }
    else console.error('no -q and no terminal: nothing asked');
    process.exit(0);
  } else if (cmd === 'derive' && argv[1] && flag('--relation')) {
    const gu = await open(); const sentences = fs.readFileSync(argv[1], 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
    const r = await gu.derive({ sentences, relation: flag('--relation'), giver: flag('--giver') });
    out({ said: r.said.map((s) => s.text), refused: r.refused.map((x) => ({ type: x.type, why: x.why })) });
    process.exit(0);
  } else { console.error('usage: gu where | pin | chat <file> [-q "..."] | derive <file> --relation <lemma> [--giver <who>]   (--log <dir>, --allow-drift)'); process.exit(2); }
} catch (e) {
  if (e instanceof GuGap) { console.error(JSON.stringify({ error: { code: e.code, message: e.why } })); process.exit(1); }
  throw e;
}
