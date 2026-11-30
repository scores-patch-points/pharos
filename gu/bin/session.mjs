#!/usr/bin/env node
// session.mjs — run one general research session: question -> turns (each: search, read, facts) ->
// penelope's verdict. Not benchmark-shaped: pass a question, or --turns, or --qid from XBCP.
//   node gu/bin/session.mjs --turns "Dream of the Red Chamber|Cao Xueqin"
//   node gu/bin/session.mjs --qid 770
//   node gu/bin/session.mjs "Who wrote X? Where was it published?"
import path from 'node:path'; import os from 'node:os'; import fs from 'node:fs'; import readline from 'node:readline';
import { openSession } from '../lib/session.mjs';
const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1] ?? null; };
const dir = flag('--log') ?? path.join(os.homedir(), '.pharos', 'default');
const XBCP = '/Users/mlacy/Documents/claude code/XBCP/data/original/browsecomp_plus_decrypted.jsonl';
let question = null;
if (flag('--qid') && fs.existsSync(XBCP)) {
  for await (const line of readline.createInterface({ input: fs.createReadStream(XBCP) })) {
    if (!line.trim()) continue; let d; try { d = JSON.parse(line); } catch { continue; }
    if (String(d.query_id) === String(flag('--qid'))) { question = d.query; console.log('gold:', d.answer); break; }
  }
} else question = flag('--q') ?? argv.filter((a) => !a.startsWith('--') && a !== flag('--turns')).join(' ');
let turns = flag('--turns') ? flag('--turns').split('|').map((s) => s.trim()).filter(Boolean) : (question ? question.split(/(?<=[.?!;])\s+|\n+/).map((s) => s.trim()).filter(Boolean) : []);
if (!question && turns.length) question = turns.join(' ');
if (!question) { console.error('need a question, --qid, --q, or --turns'); process.exit(2); }
const s = await openSession({ dir, writer: 'session' });
s.setQuestion(question);
console.log(`\n=== session · ${turns.length} turn(s) · ${dir} ===\n  Q: ${question.replace(/\s+/g, ' ').slice(0, 160)}\n`);
for (const t of turns) {
  const r = await s.clue(t);
  console.log(`turn ${r.turn}: "${t.slice(0, 64)}"`);
  console.log(`    read: ${r.pages.map((p) => `${p.source}:${p.title}`).join(' | ') || '(no pages)'}  ·  facts ${r.facts.length}  ·  candidates ${r.candidates.length}`);
}
const falsified = await s.verify().catch(() => []);
for (const x of falsified) console.log(`  falsify: ${x.name} -> ${x.refuted ? 'REFUTED' : 'unfalsified'} (${x.why})`);
const v = s.verdict();
console.log(`\nanswer: ${v.answer ?? `(none — ${v.why})`}`);
console.log('survivors:', v.survivors.map((x) => `${x.name}(${x.support})`).join(', ') || '(none)');
console.log('ranked:', v.ranked.slice(0, 10).map((x) => `${x.name}(${x.support}${x.refuted ? '✗' : ''})`).join(', '));
console.log('coherent_only:', v.coherent_only, '| log:', s.logDir);
