#!/usr/bin/env node
// tools/domain-ledger.mjs: a repo may READ every cell of the cube, but it WRITES only the cells of its own domain.
//
//   node tools/domain-ledger.mjs --repo <dir> --domain Existence|Structure|Interpretation [--root <dir>]... [--baseline <file>] [--list] [--record --why "..."]
//
// THE RULE (the owner, 2026-11-29): the cube's three domains are three owners. Existence (NUL, SIG, INS), Structure (SEG, CON, SYN), Interpretation (DEF, EVA, REC). Every repo
// may use all 27 cells (reading is free and is not checked here); it writes only its own. A write is a `kind` bound to a `cell` in source: { kind: "x", cell: "SYN·Pattern" },
// or a declaration table { "x": { cell: "SYN·Pattern" } }. The domain of a cell is read from pharos's own cells.json (data, lib/cells.mjs); nothing here names a repo: the caller says
// which domain the repo owns.
//
// A RATCHET, like the regex ratchet: the writes that are out of domain today are RECORDED in the baseline (append-only JSONL, one line per kind|cell) and carried; a NEW one fails; one that
// is gone is reported. The count may only shrink. Exit 0: nothing new. Exit 1: a new out-of-domain write. Exit 2: usage.
//
// WHAT IT CANNOT SEE: a kind or cell built at run time (a variable, a template string). It reads source text near each other (a kind and a cell within ~140 characters). Tests,
// experiments, evals, vendored and legacy code are not scanned. It is a ledger of what is declared, not a proof of what is written.
// Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cellById } from '../lib/cells.mjs';

const SKIP_DIR = new Set(['node_modules', '.git', 'eval', 'evals', 'experiments', 'vendor', 'legacy', 'legacy-ported', 'fixtures', 'test', 'tests']);
const CELL = '([A-Z]{3}·(?:Ground|Figure|Pattern))';
const KIND = '([a-z][a-z0-9-]*)';
// regex-ok: patterns over SOURCE CODE (a kind next to a cell id), not language
const PAIRS = [
  new RegExp(`kind:\\s*["']${KIND}["'][^}]{0,140}?cell:\\s*["']${CELL}["']`, 'g'),
  new RegExp(`cell:\\s*["']${CELL}["'][^}]{0,140}?kind:\\s*["']${KIND}["']`, 'g'),
  new RegExp(`["']${KIND}["']:\\s*\\{\\s*cell:\\s*["']${CELL}["']`, 'g'),
];
const ORDER = [[1, 2], [2, 1], [1, 2]];   // for each pattern: which capture group is the kind, which is the cell

const walk = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || SKIP_DIR.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (/\.(m?js|cjs)$/.test(e.name) && !e.name.includes('.test.')) out.push(p);   // regex-ok: a file extension
  }
  return out;
};

// THE PROTOCOL'S OWN ENTRIES (the owner's ruling, 2026-11-29: "make it so"): these are pharos's, not a repo's feature, and any writer of the protocol makes them. They are exempt by the
// EXACT (kind, cell) pair, so a kind of the same name written at another cell still counts.
export const PROTOCOL = Object.freeze(['kind|DEF·Figure', 'retract|NUL·Figure', 'frame|NUL·Ground']);

/** every (kind, cell) a repo declares, with the files: [{ kind, cell, domain, files }] ; domain is the cell's, from cells.json */
export function writes(repo, roots) {
  const found = new Map();
  for (const f of roots.flatMap((r) => walk(path.resolve(repo, r)))) {
    const text = fs.readFileSync(f, 'utf8');
    PAIRS.forEach((re, i) => {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        const kind = m[ORDER[i][0]], cell = m[ORDER[i][1]], key = `${kind}|${cell}`;
        if (!found.has(key)) found.set(key, { kind, cell, domain: cellById(cell)?.domain ?? null, files: new Set() });
        found.get(key).files.add(path.relative(repo, f));
      }
    });
  }
  return [...found.values()].map((x) => ({ ...x, files: [...x.files].sort() })).sort((a, b) => a.cell.localeCompare(b.cell) || a.kind.localeCompare(b.kind));
}

/** the ledger: what is in the owner's domain, what is out of it, what is new against the baseline, what the baseline carries that is gone */
export function ledger(repo, domain, { roots = ['native', 'organs', 'gym', 'lib', 'src'], baseline = null } = {}) {
  const all = writes(repo, roots);
  const mine = all.filter((w) => !PROTOCOL.includes(`${w.kind}|${w.cell}`));   // the protocol's own entries are not a repo's writes
  const inDomain = mine.filter((w) => w.domain === domain), out = mine.filter((w) => w.domain !== domain);
  const known = new Map();
  if (baseline && fs.existsSync(baseline)) for (const l of fs.readFileSync(baseline, 'utf8').split('\n')) { if (!l.trim()) continue; try { const r = JSON.parse(l); known.set(r.id, r); } catch { /* an unreadable line carries nothing */ } }
  const ids = new Set(out.map((w) => `${w.kind}|${w.cell}`));
  return { domain, found: mine.length, protocol: all.length - mine.length, inDomain: inDomain.length, outOfDomain: out, fresh: out.filter((w) => !known.has(`${w.kind}|${w.cell}`)), gone: [...known.keys()].filter((id) => !ids.has(id)) };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2), flag = (n, d = null) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1] ?? d; }, many = (n) => args.flatMap((a, i) => (a === n ? [args[i + 1]] : []));
  const repo = path.resolve(flag('--repo', '.')), domain = flag('--domain');
  if (!['Existence', 'Structure', 'Interpretation'].includes(domain)) { console.error('usage: domain-ledger --repo <dir> --domain Existence|Structure|Interpretation [--root <dir>]... [--baseline <file>] [--list] [--record --why "..."]'); process.exit(2); }
  const baseline = path.resolve(repo, flag('--baseline', 'domain-baseline.jsonl')), roots = many('--root'), L = ledger(repo, domain, { baseline, ...(roots.length ? { roots } : {}) });
  if (args.includes('--record')) {
    const why = flag('--why'); if (!why) { console.error('--record needs --why "..."'); process.exit(2); }
    const lines = L.fresh.map((w) => JSON.stringify({ id: `${w.kind}|${w.cell}`, cell: w.cell, kind: w.kind, why, at: new Date().toISOString() }));
    if (lines.length) fs.appendFileSync(baseline, lines.join('\n') + '\n');
    console.log(JSON.stringify({ recorded: lines.length }));
    process.exit(0);
  }
  const summary = { domain, found: L.found, inDomain: L.inDomain, outOfDomain: L.outOfDomain.length, new: L.fresh.length, goneFromSource: L.gone.length };
  console.log(JSON.stringify(args.includes('--list') ? { ...summary, out: L.outOfDomain.map((w) => `${w.kind} (${w.cell}) in ${w.files.join(', ')}`) } : summary, null, 1));
  if (L.fresh.length) { console.error(`domain-ledger: ${L.fresh.length} NEW write(s) outside ${domain}: ${L.fresh.map((w) => `${w.kind} (${w.cell})`).join(', ')}. Move the write to the owner of that domain, or record it knowingly with --record --why.`); process.exit(1); }
}
