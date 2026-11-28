#!/usr/bin/env node
// tools/agent-marks.mjs: AGENTS COORDINATE THROUGH MARKS IN THE LOG, NOT THROUGH MESSAGES (stigmergy; the owner, 2026-11-28: "work with other live agents ... via activation stigmergy", then "figure it out and continue").
// Agreed by three live sessions the same day (this one, the Zenodotus corpus session, the Reticulum session); nothing here is a new medium: it is a pharos log.
//   WHERE   the directory `marks/` at the root of this repository, on each session's OWN branch. One file per writer (`marks/<writer>.jsonl`, pharos's own layout), so branches never conflict; reading is
//           fetching the others' branches and folding the files together (`view --gather`). The path was chosen by this session under the owner's "figure it out": move it by changing MARKS_DIR here.
//   KINDS   agent-claim   SIG·Ground  claim:<head>     what a session is on                      latest: descent (two unseen claims on one head come back as two heads: contested, no clock needed)
//           agent-offer   SIG·Ground  offer:<head>     something landed that others can reuse     latest: descent
//           agent-blocker NUL·Figure  blocker:<head>   a typed gap and what unblocks it           latest: all     (every live one stands)
//           agent-finding INS·Figure  finding:<head>   a number with its split and stamp, or a negative result with its falsifier   latest: all
//           None is a DEF, EVA or REC: any agent may write them (lib/writers.mjs: an unnamed writer is a typed gap in the audit, never a violation).
//   LAW     (from what was measured today: khora identity/novels/NOVELS-RESULTS-ROUND33.md, a trail that cost more than it saved and 1,568 entries that changed no verdict; khora organs/formicary.mjs)
//           1. every mark NAMES ITS READER: `reader` says whose first action it should change. A mark with no reader is refused (NO_READER): a trace nobody acts on is pure cost.
//           2. few marks, one batch at the end of a turn (`lay` takes a file of marks and refuses more than MAX_BATCH).
//           3. a head is MARKS, never text: no whitespace, at most 160 characters (HEAD_IS_TEXT). A finding carries `split` and `stamp`; an offer or finding carries `where` (a path or a commit), so it can be checked.
//           4. marks cite other agents' marks by `cites` (content ids), never `of`: pharos refuses an `of` that is not in the same log.
//           5. a claim LAPSES BY ITS WRITER'S OWN LATER ACTIVITY, not by a clock: `view` prints `since` = how many marks the same writer laid AFTER the claim without laying it again. No timeout is typed and no number
//              is a cutoff: a claim with a large `since` is one its writer walked past. (First built with the reuse fade of eoql/SIG-ANSWER.md, (1 + seconds) ^ -1.2; another session computed that this weighs a claim
//              0.0046 after one minute: a law measured on reads reused within seconds is the wrong unit for work that lasts hours. `weightOf` is kept for reads, and is no longer shown for claims.)
//   JUDGED  by the control the sessions agreed: did the next session's first action differ with the marks present against removed? If not, stop laying them.
//   node tools/agent-marks.mjs lay <marks.json> --writer agent.<id>     # [{ kind, head, reader, ...body }]
//   node tools/agent-marks.mjs view [--gather] [--json]                 # --gather: also read marks/ from every origin branch that has it (git show; nothing is checked out)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import * as P from '../lib/pharos.mjs';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), MARKS_DIR = path.join(ROOT, 'marks'), LOG = 'marks', MAX_BATCH = 12, FADE_ALPHA = 1.2;
export const KINDS = Object.freeze({
  'agent-claim': { cell: 'SIG·Ground', prefix: 'claim', latest: 'descent', why: 'what a session is working on, left for whoever comes next; fades unless laid again' },
  'agent-offer': { cell: 'SIG·Ground', prefix: 'offer', latest: 'descent', why: 'something a session landed that others can reuse, with where it is' },
  'agent-blocker': { cell: 'NUL·Figure', prefix: 'blocker', latest: 'all', why: 'a typed gap a session is stopped on, and what would unblock it' },
  'agent-finding': { cell: 'INS·Figure', prefix: 'finding', latest: 'all', why: 'a measured number with its split and stamp, or a negative result with its falsifier' },
});
const isText = (s) => typeof s !== 'string' || !s || s.length > 160 || [...s].some((c) => c === ' ' || c === '\n' || c === '\t');
/** check(mark) -> null | { code, why }: the law above, as refusals */
export function check(m) {
  const k = KINDS[m?.kind]; if (!k) return { code: 'UNKNOWN_KIND', why: `kind ${String(m?.kind)} is not one of ${Object.keys(KINDS).join(', ')}` };
  if (isText(m.head)) return { code: 'HEAD_IS_TEXT', why: 'a head is marks (an id, a path, a slug), never a sentence: no whitespace, at most 160 characters' };
  if (typeof m.reader !== 'string' || !m.reader.trim()) return { code: 'NO_READER', why: 'name the reader whose first action this mark should change; a trace nobody acts on is pure cost' };
  if (m.kind === 'agent-finding' && (!m.split || !m.stamp)) return { code: 'FINDING_UNSTAMPED', why: 'a finding carries its split (dev, fresh, held-out, exploratory) and its stamp' };
  if ((m.kind === 'agent-finding' || m.kind === 'agent-offer') && (typeof m.where !== 'string' || !m.where)) return { code: 'NO_WHERE', why: 'say where it is (a path, a commit, a pull request) so it can be checked' };
  if (m.kind === 'agent-blocker' && (typeof m.unblocks !== 'string' || !m.unblocks)) return { code: 'NO_UNBLOCK', why: 'a blocker says what would unblock it' };
  return null;
}
/** lay(marks, { writer, dir }) -> { written, refused: [{ head, code, why }] }: all or nothing on the law; each mark is one ordinary weave (so a claim has a causal frontier) */
export function lay(marks, { writer, dir = MARKS_DIR } = {}) {
  if (typeof writer !== 'string' || !writer) throw new Error('lay: a writer is named');
  if (!Array.isArray(marks) || !marks.length) return { written: 0, refused: [] }; if (marks.length > MAX_BATCH) return { written: 0, refused: [{ head: null, code: 'BATCH_TOO_LARGE', why: `at most ${MAX_BATCH} marks a batch: few marks, each changing what someone does first` }] };
  const refused = marks.map((m) => ({ head: m?.head ?? null, ...(check(m) ?? {}) })).filter((r) => r.code); if (refused.length) return { written: 0, refused };
  const h = P.open(LOG, { dir, writer }), have = new Set((P.fold(h, { kind: 'kind' }).entries ?? []).filter((e) => e.by === writer).map((e) => e.body?.name)); let written = 0;
  for (const m of marks) { const k = KINDS[m.kind]; if (!have.has(m.kind)) { P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${m.kind}`, body: { name: m.kind, cell: k.cell, why: k.why, schema: { latest: k.latest } } }); have.add(m.kind); }
    const { kind, head, ...body } = m; P.weave(h, { cell: k.cell, kind, addr: `${k.prefix}:${head}`, body }); written++; }
  return { written, refused: [] };
}
export const weightOf = (at, now = Date.now()) => Math.pow(1 + Math.max(0, (now - Date.parse(at)) / 1000), -FADE_ALPHA);
/** gather(dir) -> a temp directory holding marks/*.jsonl of this checkout AND of every origin branch that has the directory (read with git show; nothing is checked out or merged) */
export function gather(dir = MARKS_DIR) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-marks-')), git = (...a) => execFileSync('git', a, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (f.endsWith('.jsonl')) fs.copyFileSync(path.join(dir, f), path.join(tmp, f));
  let branches = []; try { branches = git('for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin').split('\n').filter(Boolean); } catch { /* not a git checkout: the local directory is all there is */ }
  for (const b of branches) { let files = []; try { files = git('ls-tree', '--name-only', `${b}`, 'marks/').split('\n').filter((f) => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) { const dst = path.join(tmp, path.basename(f)); let text = ''; try { text = git('show', `${b}:${f}`); } catch { continue; } if (!fs.existsSync(dst) || fs.statSync(dst).size < Buffer.byteLength(text)) fs.writeFileSync(dst, text); } }   // a writer's file only grows: the longest copy is the newest
  return tmp;
}
/** view({ dir, now }) -> { claims: [{ head, by, at, since, contested, reader, ... }], offers, blockers, findings, writers } */
export function view({ dir = MARKS_DIR, now = Date.now() } = {}) {
  const out = { claims: [], offers: [], blockers: [], findings: [], writers: [] }; if (!fs.existsSync(dir)) return out;
  const h = P.open(LOG, { dir, writer: 'agent-marks.view' }), all = P.fold(h, {}).entries ?? [], byId = new Map(all.map((e) => [e.id, e])); out.writers = [...new Set(all.map((e) => e.by))].sort();
  const marksOf = new Map(); for (const e of all) if (KINDS[e.kind]) { if (!marksOf.has(e.by)) marksOf.set(e.by, []); marksOf.get(e.by).push(e); }
  const since = (e) => (marksOf.get(e.by) ?? []).filter((x) => x.at > e.at).length;   // the writer's own later marks: its activity since this one, by its own entries, no clock compared across writers
  const row = (e, extra = {}) => ({ head: e.addr.slice(e.addr.indexOf(':') + 1), by: e.by, at: e.at, since: since(e), id: e.id, ...e.body, ...extra });
  for (const [kind, key] of [['agent-claim', 'claims'], ['agent-offer', 'offers']]) for (const addr of new Set(all.filter((e) => e.kind === kind).map((e) => e.addr))) { const heads = (P.askHeads(h, addr, KINDS[kind].cell).heads ?? []).map((id) => byId.get(id)).filter(Boolean); for (const e of heads) out[key].push(row(e, { contested: heads.length > 1 })); }
  for (const e of all) { if (e.kind === 'agent-blocker') out.blockers.push(row(e)); if (e.kind === 'agent-finding') out.findings.push(row(e)); }
  for (const k of ['claims', 'offers', 'blockers', 'findings']) out[k].sort((a, b) => (a.at < b.at ? 1 : -1)); return out;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, file] = process.argv.slice(2), arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? null : process.argv[i + 1]; };
  if (cmd === 'lay') { const r = lay(JSON.parse(fs.readFileSync(file, 'utf8')), { writer: arg('writer') }); console.log(JSON.stringify(r, null, 1)); process.exit(r.refused.length ? 1 : 0); }
  else if (cmd === 'view') { const v = view({ dir: process.argv.includes('--gather') ? gather() : MARKS_DIR }); if (process.argv.includes('--json')) console.log(JSON.stringify(v, null, 1)); else for (const k of ['claims', 'blockers', 'offers', 'findings']) { console.log(`${k} (${v[k].length})`); for (const m of v[k]) console.log(`  ${m.head}  by ${m.by}  ${m.at}${k === 'claims' ? `  since ${m.since} later mark(s) by its writer${m.contested ? '  CONTESTED' : ''}` : ''}\n    reader: ${m.reader}${m.what ? `\n    ${m.what}` : ''}${m.where ? `\n    where: ${m.where}` : ''}${m.unblocks ? `\n    unblocks: ${m.unblocks}` : ''}`); } }
  else { console.error('usage: agent-marks.mjs lay <marks.json> --writer agent.<id> | view [--gather] [--json]'); process.exit(2); }
}
