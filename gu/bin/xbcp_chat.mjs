#!/usr/bin/env node
// xbcp_chat.mjs — walk BrowseComp-Plus questions as a chat thread, ONLINE: search -> read ->
// reason -> answer, then follow-ups in the same conversation. Woven to the pharos log so the
// dashboard shows it live. This is for WATCHING the reasoning, not scoring the benchmark.
//   node gu/bin/xbcp_chat.mjs --n 5 [--qid 769] [--follow "Why?|What else do you know?"]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { openGu } from '../lib/gu.mjs';
import { retrieve } from '../lib/web.mjs';

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1] ?? null; };
const has = (n) => argv.includes(n);

const QFILE = '/Users/mlacy/Documents/claude code/XBCP/data/original/browsecomp_plus_decrypted.jsonl';
const qid = flag('--qid');
const want = Number(flag('--n') ?? 5);
const qs = [];
for await (const line of readline.createInterface({ input: fs.createReadStream(QFILE), crlfDelay: Infinity })) {
  if (!line.trim()) continue;
  let d; try { d = JSON.parse(line); } catch { continue; }
  const docs = (d.evidence_docs ?? d.gold_docs ?? []).map((x) => String(x.text ?? '')).filter(Boolean);
  const keep = { query_id: d.query_id, query: d.query, answer: d.answer, docs };
  if (qid) { if (String(d.query_id) === String(qid)) { qs.push(keep); break; } }
  else { qs.push(keep); if (qs.length >= want) break; }
};
const followups = (flag('--follow') ?? 'Why do you say that?|What else do you know about it?').split('|');
const dir = flag('--log') ?? process.env.PHAROS ?? path.join(os.homedir(), '.pharos', 'default');

const wrap = (s, w = 96) => String(s ?? '').replace(/\s+/g, ' ').replace(new RegExp(`(.{1,${w}})(\\s|$)`, 'g'), '$1\n    ').trim();
const reasoning = (a) => {
  const out = [];
  if (a.premises?.length) for (const p of a.premises.slice(0, 8)) out.push('    · ' + wrap(p, 92).replace(/^    /, ''));
  out.push(`    verdict: ${(a.verdict && a.verdict.join(', ')) || a.type}   products: ${a.products ?? 0}   via: ${a.via ?? '-'}`);
  if (a.refused?.length) out.push(`    set aside: ${[...new Set(a.refused)].join(', ')}`);
  return out.join('\n');
};

console.log(`\n=== XBCP chat thread · ${qs.length} question(s) · log ${dir} ===\n`);
for (const [i, q] of qs.entries()) {
  console.log(`╭─ Q${i + 1} · qid ${q.query_id} ─────────────────────────────────────────`);
  console.log('│ ' + wrap(q.query));
  console.log('╰──────────────────────────────────────────────────────────────────────');
  const source = flag('--source') ?? 'evidence';
  let pages = [];
  if (source === 'web') {
    try { pages = await retrieve(q.query, { limit: 3 }); } catch (e) { console.log(`  search failed (${e.message}); the open web is rate-limited — use --source evidence\n`); continue; }
  } else {
    let budget = 18000;
    pages = (q.docs ?? []).slice(0, 3).map((t, i) => { const take = t.slice(0, Math.min(7000, budget)); budget -= take.length; return { title: `evidence ${i + 1}`, text: take }; }).filter((p) => p.text.length && budget > -7000);
  }
  if (!pages.length) { console.log(`  no material (${source})\n`); continue; }
  console.log(`  material (${source}): ${pages.map((p) => p.title).join(' · ')}  (${pages.reduce((n, p) => n + p.text.length, 0)} chars)`);
  const text = pages.map((p) => `${p.title}\n${p.text}`).join('\n\n');
  const gu = await openGu({ dir, writer: 'xbcp', allowDrift: true });
  let enc;
  try { enc = await gu.encounter(text); } catch (e) { console.log(`  read failed: ${e.message}\n`); continue; }
  console.log(`  read: ${enc.paragraphs ?? enc.sentences ?? '?'} paragraph(s), ${enc.premises ?? enc.facts ?? '?'} premise(s)${enc.refused?.length ? `, set aside: ${enc.refused.join(', ')}` : ''}`);
  try {
    const a = await gu.ask(q.query, { via: 'pipeline' });
    console.log('  ── reasoning ──\n' + reasoning(a));
    console.log(`  A: ${wrap(a.text ?? `(${a.type}: no answer)`, 92)}\n`);
    for (const f of followups) {
      console.log(`  ─ follow-up: ${f}`);
      const b = await gu.ask(f, { via: 'pipeline' });
      console.log('  ── reasoning ──\n' + reasoning(b));
      console.log(`  A: ${wrap(b.text ?? `(${b.type}: no answer)`, 92)}\n`);
    }
  } catch (e) { console.log(`  ask failed: ${e.message}\n`); }
}
console.log('=== end ===\n');
