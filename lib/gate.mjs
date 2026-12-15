// gate — A REPO WORKS ONLY IF IT FLOWS THROUGH PHAROS (2026-11-18).
//
// `gate(dir)` answers one question: may the repo at `dir` do its work? It reads the repo's holon.json and this instance's rules file and checks the four rules (ONE-DOOR, PRIMED, RULES-CURRENT, SAY-WHEN-REFUSED).
// A repo calls it at its door (khora: native/the-fold/pharos-gate.mjs) and REFUSES when it fails. The rules live with the instance; a repo carries a pointer (its holon.json) and the hash of the rules it acknowledged.
//
//   gate(dir, opts?)  → { ok, failures: [{ rule, why }], rules: <hash>, repo }      never throws on a bad repo; it reports
//   ack(dir)          → writes the current rules hash into dir/holon.json (a deliberate act: "I have read the rules as they are now")
//   rulesHash()       → sha256 of this instance's rules file
//
// holon.json fields this reads (others are left alone): name, door ("path#export"), needs: [{ name, env?, paths: [...], contains: [file, ...] }], rules (hash).
// A need's `paths` may start with "~/" (the home) or be relative to the repo; `env` names an environment variable that, if set, is the ONLY place tried (as the reader itself does).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { chatter } from './chatter.mjs';
import * as P from './pharos.mjs';

// The rules belong to the instance, not to this repo: ~/.pharos/rules.json, or the file PHAROS_RULES names.
export const rulesFile = () => process.env.PHAROS_RULES || path.join(os.homedir(), '.pharos', 'rules.json');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
export const rulesHash = () => sha(fs.readFileSync(rulesFile()));
export const rules = () => JSON.parse(fs.readFileSync(rulesFile(), 'utf8')).rules;

const resolveNeed = (dir, p) => (p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : path.resolve(dir, p));

export function gate(dir, opts = {}) {
  const root = path.resolve(dir); const failures = []; const fail = (rule, why) => failures.push({ rule, why });
  let holon = null, name = path.basename(root);
  try { holon = JSON.parse(fs.readFileSync(path.join(root, 'holon.json'), 'utf8')); name = holon?.name || name; }
  catch { fail('ONE-DOOR', `no readable holon.json in ${root}: install the door (node pharos/bin/pharos.mjs install all --target "${root}" --apply) and declare \`door\` and \`needs\` in it`); }
  if (holon) {
    // ONE-DOOR
    if (typeof holon.door !== 'string' || !/^[^#]+#[A-Za-z_$][\w$]*$/.test(holon.door)) fail('ONE-DOOR', 'holon.json declares no `door` ("path/to/file.mjs#exportName")');
    else {
      const [file, exp] = holon.door.split('#'); const f = path.join(root, file);
      let src = null; try { src = fs.readFileSync(f, 'utf8'); } catch { fail('ONE-DOOR', `the declared door file does not exist: ${file}`); }
      if (src !== null && !new RegExp(`export\\s+(?:async\\s+)?(?:function|const|class)\\s+${exp.replace(/\$/g, '\\$')}\\b|export\\s*\\{[^}]*\\b${exp.replace(/\$/g, '\\$')}\\b[^}]*\\}`).test(src)) fail('ONE-DOOR', `${file} does not export ${exp}`);
    }
    // PRIMED
    for (const need of Array.isArray(holon.needs) ? holon.needs : []) {
      const tried = []; let found = null;
      // an env var that is SET is authoritative (the reader reads exactly that place; a fallback would make the gate pass where the reader fails)
      const candidates = need.env && process.env[need.env] ? [process.env[need.env]] : (need.paths ?? []);
      for (const c of candidates) { const p = resolveNeed(root, c); tried.push(p); if (fs.existsSync(p) && (need.contains ?? []).every((f) => fs.existsSync(path.join(p, f)))) { found = p; break; } }
      if (!found) fail('PRIMED', `missing: ${need.name}${need.contains?.length ? ` (a folder holding ${need.contains.join(', ')})` : ''}. Looked in: ${tried.join(' | ') || '(nowhere: no paths declared)'}${need.env ? `. Set ${need.env} to point at it` : ''}${need.how ? `. ${need.how}` : ''}`);
    }
    // WRITES-TO-PHAROS: the log must open and take a write; a repo that cannot write to it may not act
    try { const h = P.open(String(holon.name || name), { dir: opts.pharosDir, writer: opts.writer || undefined }); fs.accessSync(h.dir, fs.constants.W_OK); }   // open() proves the log opens and accessSync that it is writable; status() (the whole view and every conflict) proved nothing more and cost 45 s on a large log
    catch (e) { fail('WRITES-TO-PHAROS', `the pharos log for ${name} cannot be opened for writing (${String(e?.message ?? e).slice(0, 120)}); set PHAROS to a writable directory`); }
    // RULES-CURRENT
    let cur = null;
    try { cur = rulesHash(); }
    catch { fail('RULES-CURRENT', `this instance has no rules: put them at ${rulesFile()} or set PHAROS_RULES`); }
    if (cur && holon.rules !== cur) fail('RULES-CURRENT', holon.rules ? `holon.json acknowledges rules ${String(holon.rules).slice(0, 12)}, the current rules are ${cur.slice(0, 12)}: read rules/rules.json, then run \`pharos ack --target "${root}"\`` : `holon.json has not acknowledged the rules: read rules/rules.json, then run \`pharos ack --target "${root}"\``);
  }
  const ok = failures.length === 0;
  // SAY-WHEN-REFUSED
  if (!ok && opts.chatter !== false) chatter({ level: 'error', where: name, what: 'gate_refused', detail: { rules: failures.map((f) => f.rule), failures } }, { writer: opts.writer, dir: opts.chatterDir });
  let now = null; try { now = rulesHash(); } catch { /* reported above */ }
  return { ok, failures, rules: now, repo: name };
}

export function ack(dir) {
  const f = path.join(path.resolve(dir), 'holon.json');
  let holon; try { holon = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { throw new Error(`no readable holon.json in ${dir}`); }
  holon.rules = rulesHash(); fs.writeFileSync(f, JSON.stringify(holon, null, 2) + '\n');
  return { acknowledged: holon.rules, file: f };
}

// record(dir, act) — WRITES-TO-PHAROS and FULL-CAPACITY at the moment of acting. The repo calls it AFTER it acted and BEFORE it returns the result; if it throws, the repo does not return the result.
//   act: { door, addr, body, capacities: { available: [...], used: [...] }, degraded?, cell?, kind?, writer?, pharosDir? }
//   - available minus used must be empty, or `degraded: true` must be declared (then the entry is marked degraded and a chatter line is left);
//   - the entry is woven (cell SIG·Figure, kind `act` by default, declared on first use); a write that fails refuses the act.
const HANDLES = new Map();
export function record(dir, act = {}) {
  const root = path.resolve(dir); let name = path.basename(root);
  try { name = JSON.parse(fs.readFileSync(path.join(root, 'holon.json'), 'utf8'))?.name || name; } catch { /* the gate reports a missing holon.json */ }
  const { door, addr, body = {}, capacities = {}, degraded = false, cell = 'SIG·Figure', kind = 'act' } = act;
  const available = [...new Set(capacities.available ?? [])], used = new Set(capacities.used ?? []);
  const missing = available.filter((c) => !used.has(c));
  const note = (what, detail) => chatter({ level: degraded && what === 'capacity_missing' ? 'warn' : 'error', where: name, what, detail }, { writer: act.writer, dir: act.chatterDir });
  if (missing.length && !degraded) {
    note('capacity_missing', { door, missing, available, used: [...used] });
    throw new P.PharosError('FULL_CAPACITY', `${name} refused: ${missing.join(', ')} ${missing.length > 1 ? 'were' : 'was'} available and not used. A repo brings every capacity it has to bear (pharos rule FULL-CAPACITY). Fix what was left out, or pass degraded: true to act knowingly (the record is marked).`);
  }
  if (missing.length) note('capacity_missing', { door, missing, available, used: [...used], degraded: true });
  try {
    const key = `${name}|${path.resolve(act.pharosDir || process.env.PHAROS || '')}|${act.writer || ''}|${kind}`;
    let h = HANDLES.get(key);   // one handle per process: re-opening re-reads the whole log, which made a batch of reads quadratic
    if (!h) { h = P.open(name, { dir: act.pharosDir, writer: act.writer || undefined }); if (!P.hasKind(h, kind)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } }); HANDLES.set(key, h); }
    // a read at the gate is a fact of its own: written by the bulk path (no view of the whole log per write), the entry returned as weave returns it
    return (P.weaveUnchained ?? P.weave)(h, { cell, kind, addr: String(addr), body: { door, ...body, capacities: { available, used: [...used], missing }, degraded: !!degraded }, basis: { rules: rulesHash(), repo: name } });
  } catch (e) {
    note('write_refused', { door, error: String(e?.message ?? e).slice(0, 200) });
    throw new P.PharosError('WRITE_REFUSED', `${name} refused: the act could not be written to pharos (${String(e?.message ?? e).slice(0, 160)}). Nothing is done off the record (pharos rule WRITES-TO-PHAROS).`);
  }
}

// work(dir, { writer, what, body, pharosDir, chatterDir }) — A PIECE OF WORK DONE, in the shared log (owner 2026-12-01: every repo's little logs of work go straight to the pharos).
// A repo that used to append a line to a file of its own calls this instead: one entry, kind `work` (SIG·Figure), `what` names the work ("solon.verdict"), `body` is what the line held. The entry is by its writer, so a run is
// findable in the one log. It is record() with no capacities (a log line is not a read), and the same refusal: a write that fails throws, and leaves a chatter line. A repeat of the same body is a second entry: the log records acts.
let WORK_N = 0;
export function work(dir, { writer, what, body = {}, pharosDir, chatterDir } = {}) {
  if (typeof what !== 'string' || !what) throw new Error('work needs `what`: the name of the work done, e.g. "solon.verdict"');
  const at = new Date().toISOString();
  return record(dir, { door: `work:${what}`, addr: `work:${what}:${at}:${process.pid}:${++WORK_N}`, kind: 'work', writer, pharosDir, chatterDir, body: { what, ...body } });
}
