// run-v1.mjs — PREREG V1. usage: node ledgers/written-voids/run-v1.mjs <steps> <seed> <worlds|real|all> <out.json> [real-log-copy-dir]
// The real-log arm reads and WRITES a copy of a log; the caller makes the copy. It never touches ~/.pharos.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..', '..');
const P = await import(pathToFileURL(path.join(ROOT, 'lib/pharos.mjs')).href);
const [STEPS, SEED, WHAT, OUT, REAL] = [+process.argv[2], +process.argv[3], process.argv[4], process.argv[5], process.argv[6]];
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), 'pharos-v1-' + p));
const mulberry32 = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const POOL = 600, ASK = 0.15, CELL = 'INS·Figure';

function build(format) {
  const rng = mulberry32(SEED + (format === 'phb' ? 1 : 0)), int = (n) => Math.floor(rng() * n);
  const D = tmp(`${format}-`);
  const W = [0, 1, 2].map((i) => P.open('v1', { dir: D, writer: `w${i}`, format }));
  const bulk = P.open('v1', { dir: D, writer: 'bulk', format, frame: false }), gate = P.open('v1', { dir: D, writer: 'gate', format, frame: false });
  const asker = P.open('v1', { dir: D, writer: 'asker', format, frame: false });
  P.weave(W[0], { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: CELL } });
  const fill = new Set(); for (let i = 0; i < POOL; i++) if (rng() < 0.4) fill.add(`b${i}`);
  const voided = new Set(), asks = { first: 0, fromVoid: 0, present: 0 }, last = [], retracts = [];
  const note = (addr, s) => ({ cell: CELL, kind: 'note', addr, body: { s, v: int(5), pad: 'p'.repeat(int(120)) } });
  const anAddr = () => `a${Math.floor(800 * rng() ** 3)}`;
  for (let s = 0; s < STEPS; s++) {
    const r = rng();
    if (r < ASK) {
      const q = { addr: `b${int(POOL)}`, cell: CELL }, a = P.askAbsent(asker, q);
      if (!a.absent) asks.present++; else if (a.proof === 'void') asks.fromVoid++; else { P.weaveVoid(asker, q); voided.add(q.addr); asks.first++; }
      continue;
    }
    if (r < ASK + 0.04 && fill.size && voided.size) { const can = [...voided].filter((x) => fill.has(x)); if (can.length) { const x = can[int(can.length)]; last.push(P.weave(W[int(3)], note(x, s))); continue; } }
    if (r < ASK + 0.08 && last.length) { const t = last[int(last.length)]; retracts.push(P.weave(W[int(3)], { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${s}`, body: null, of: [t.id] })); continue; }
    if (r < ASK + 0.086 && retracts.length) { P.weave(W[int(3)], { cell: 'NUL·Figure', kind: 'retract', addr: `unretract:${s}`, body: null, of: [retracts[int(retracts.length)].id] }); continue; }
    const how = rng();
    if (how < 0.7) last.push(P.weave(W[int(3)], note(anAddr(), s)));
    else if (how < 0.85) P.weaveMany(bulk, Array.from({ length: 5 }, (_, k) => note(anAddr(), s * 10 + k)));
    else P.weaveUnchained(gate, note(anAddr(), s));
    if (s === Math.floor(STEPS / 3) || s === Math.floor((2 * STEPS) / 3)) { // two concurrent writers, each in its own copy, merged back; one of them writes into the asked pool
      const forks = ['A', 'B'].map((who) => { const S = tmp('fork-'); execFileSync('cp', ['-R', D + '/.', S]); return P.open('v1', { dir: S, writer: `fork${who}${s}`, format, frame: false }); });
      for (const F of forks) for (let k = 0; k < 20; k++) P.weave(F, note(rng() < 0.3 ? `b${int(POOL)}` : `a${int(20)}`, k));
      for (let k = 0; k < 30; k++) P.weave(W[int(3)], note(`a${int(20)}`, k));
      for (const F of forks) P.merge(W[0], F);
    }
    if (s % 500 === 0) process.stderr.write(`${format} step ${s}\n`);
  }
  return { D, voided: [...voided].sort(), asks, format };
}

function questions(w) {
  const reader = P.open('v1', { dir: w.D, writer: 'reader', format: w.format, frame: false });
  const all = P.entries(reader), pos = new Map(all.map((e, i) => [e.id, i]));
  const voidAt = new Map(); for (const e of all) if (e.kind === 'absence' && e.body.cell === CELL) voidAt.set(e.addr, Math.max(voidAt.get(e.addr) ?? -1, pos.get(e.id)));
  const present = [...new Set(all.filter((e) => e.kind === 'note' && e.addr.startsWith('a')).map((e) => e.addr))].sort();
  const rng = mulberry32(SEED + 7), pick = [...present]; for (let i = pick.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pick[i], pick[j]] = [pick[j], pick[i]]; }
  const Q = [...w.voided.map((a) => ({ addr: a, group: 'voided' })), ...Array.from({ length: 100 }, (_, i) => ({ addr: `never${i}`, group: 'never' })), ...pick.slice(0, 200).map((a) => ({ addr: a, group: 'present' }))];
  const truth = new Map(Q.map((q) => [q.addr, P.heads(reader, q.addr, CELL).length === 0]));
  return { reader, Q, truth, n: all.length, voidAt };
}
function evaluate(lib, w, set) {
  return set.Q.map((q) => {
    const t0 = process.hrtime.bigint(), a = lib.askAbsent(set.reader, { addr: q.addr, cell: CELL }), ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const vp = set.voidAt.get(q.addr);
    return { ...q, truth: set.truth.get(q.addr), got: a.absent, ok: a.absent === set.truth.get(q.addr), proof: a.proof, reason: a.reason ?? null, share: a.touched / a.total, ms, recent: vp !== undefined && vp >= set.n * 0.9, age: vp === undefined ? null : 1 - vp / set.n };
  });
}
function summarise(w, set, R) {
  const still = R.filter((r) => r.group === 'voided' && r.truth), recent = still.filter((r) => r.recent);
  const bands = [[0, 0.1], [0.1, 0.25], [0.25, 0.5], [0.5, 1.01]].map(([lo, hi]) => { const g = still.filter((r) => r.age >= lo && r.age < hi); return { age: `${lo}-${Math.min(hi, 1)}`, n: g.length, medianShare: med(g.map((r) => r.share)), provenByVoid: g.filter((r) => r.proof === 'void').length }; });
  return { entries: set.n, asksWhileBuilding: w.asks, questions: R.length, mismatches: R.filter((r) => !r.ok).length, falseAbsent: R.filter((r) => r.got && !r.truth).length,
    voidedStillAbsent: still.length, voidedLaterFilled: R.filter((r) => r.group === 'voided' && !r.truth).length, recentStillAbsent: recent.length,
    V1_2_recent_median_share: med(recent.map((r) => r.share)), recentProvenByVoid: recent.filter((r) => r.proof === 'void').length,
    allVoidedStillAbsent_median_share: med(still.map((r) => r.share)), never_median_share: med(R.filter((r) => r.group === 'never').map((r) => r.share)),
    byVoidAge: bands, whyVoidedReadEverything: Object.fromEntries(Object.entries(still.filter((r) => r.proof === 'full').reduce((m, r) => ((m[r.reason] = (m[r.reason] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1])), medianMs: { voidProof: med(R.filter((r) => r.proof === 'void').map((r) => r.ms)), full: med(R.filter((r) => r.proof === 'full').map((r) => r.ms)) },
    examplesWrong: R.filter((r) => !r.ok).slice(0, 5) };
}

const MUTANTS = {
  M1_ignore_entries_above: ["const isHit = (e) => e.addr === addr && e.cell === cell && e.kind !== 'retract';", 'const isHit = () => false;'],
  M2_ignore_retractions: ['if (t === found.id || seenThen.has(t.slice(0, 16))) return full(', 'if (false) return full('],
  M3_write_without_check: ['if (there.length) return { written: null, heads: there };', ''],
  M4_skip_check_bytes: ["|| checkAt(s.p, off) !== mark[1]", ''],
};
async function mutate(name) {
  const [from, to] = MUTANTS[name], d = tmp('mut-');
  fs.cpSync(path.join(ROOT, 'lib'), path.join(d, 'lib'), { recursive: true }); fs.copyFileSync(path.join(ROOT, 'cells.json'), path.join(d, 'cells.json'));
  const file = path.join(d, 'lib/pharos.mjs'), src = fs.readFileSync(file, 'utf8');
  if (src.split(from).length !== 2) return { error: `mutation site found ${src.split(from).length - 1} times` };
  fs.writeFileSync(file, src.replace(from, to));
  return { dir: d, file };
}

const out = { prereg: 'V1', steps: STEPS, seed: SEED, worlds: {}, mutants: {} };
if (WHAT === 'worlds' || WHAT === 'all') {
  const built = {};
  for (const format of ['jsonl', 'phb']) { const w = build(format), set = questions(w), R = evaluate(P, w, set); built[format] = { w, set }; out.worlds[format] = summarise(w, set, R); }
  for (const name of Object.keys(MUTANTS)) {
    const m = await mutate(name); if (m.error) { out.mutants[name] = m; continue; }
    const lib = await import(pathToFileURL(m.file).href);
    const wrong = {}; for (const f of ['jsonl', 'phb']) wrong[f] = evaluate(lib, built[f].w, built[f].set).filter((r) => !r.ok).length;
    const t = spawnSync(process.execPath, ['--test', path.join(ROOT, 'test/voids.test.mjs')], { encoding: 'utf8', env: { ...process.env, PHAROS_LIB: m.file } });
    const failed = +(/ℹ fail (\d+)/.exec(t.stdout)?.[1] ?? NaN);
    out.mutants[name] = { wrongInWorlds: wrong, targetedTestsFailed: failed, caught: wrong.jsonl > 0 || wrong.phb > 0 || failed > 0 };
  }
}
if (WHAT === 'real' || WHAT === 'all') {
  const dir = path.resolve(REAL); if (dir.startsWith(path.join(os.homedir(), '.pharos'))) throw new Error('the real-log arm runs on a copy only');
  const size = () => fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl') || f.endsWith('.phb')).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  const asker = P.open('real', { dir, writer: 'v1-asker', frame: false }), gate = P.open('real', { dir, writer: 'v1-gate', frame: false }); // the name is unused: dir is given and no frame is written
  const before = size(), first = [];
  const addrs = Array.from({ length: 20 }, (_, i) => `absent-v1-${SEED}-${i}`);
  for (const addr of addrs) {
    let t = process.hrtime.bigint(); const a = P.askAbsent(asker, { addr, cell: CELL }); const askMs = Number(process.hrtime.bigint() - t) / 1e6;
    t = process.hrtime.bigint(); const w = P.weaveVoid(asker, { addr, cell: CELL }); const writeMs = Number(process.hrtime.bigint() - t) / 1e6;
    first.push({ addr, absent: a.absent, proof: a.proof, askMs, writeMs, written: !!w.written, voidBytes: w.written ? Buffer.byteLength(JSON.stringify(w.written)) : 0 });
    process.stderr.write(`real: void ${first.length}/20 (ask ${(askMs / 1000).toFixed(1)}s, write ${(writeMs / 1000).toFixed(1)}s)\n`);
  }
  const want = Math.round(before * 0.01); let added = 0, k = 0;
  while (added < want) { const batch = Array.from({ length: 50 }, () => ({ cell: CELL, kind: 'referent', addr: `v1-append:${k++}`, body: { pad: 'p'.repeat(300) } })); const s0 = size(); P.weaveMany(gate, batch); added += size() - s0; }
  const again = addrs.map((addr) => { const t = process.hrtime.bigint(); const a = P.askAbsent(asker, { addr, cell: CELL }); return { addr, absent: a.absent, proof: a.proof, reason: a.reason, share: a.touched / a.total, ms: Number(process.hrtime.bigint() - t) / 1e6 }; });
  const t = process.hrtime.bigint(); const present = P.entries(asker).filter((e) => e.addr.startsWith(`absent-v1-${SEED}-`) && e.cell === CELL).length; const fullMs = Number(process.hrtime.bigint() - t) / 1e6;
  out.real = { files: fs.readdirSync(dir).length, bytesBefore: before, bytesAppended: added, truthEntriesAtAskedAddresses: present,
    mismatches: again.filter((r) => r.absent !== (present === 0)).length, V1_3_all_proven_by_void: again.every((r) => r.proof === 'void' && r.absent), V1_3_all_under_5pct: again.every((r) => r.share < 0.05),
    shareMin: Math.min(...again.map((r) => r.share)), shareMedian: med(again.map((r) => r.share)), shareMax: Math.max(...again.map((r) => r.share)), medianMsReAsk: med(again.map((r) => r.ms)),
    medianFirstAskMs: med(first.map((r) => r.askMs)), medianVoidWriteMs: med(first.map((r) => r.writeMs)), voidBytesMedian: med(first.map((r) => r.voidBytes)), oneFullViewMs: fullMs, notAbsentOnFirstAsk: first.filter((r) => !r.absent).length };
}
const W = Object.values(out.worlds), M = Object.values(out.mutants);
out.verdict = {
  V1_1_no_mismatch: (W.length ? W.every((w) => w.mismatches === 0) : null) && (out.real ? out.real.mismatches === 0 : true),
  V1_2_recent_under_5pct: W.length ? W.every((w) => w.recentStillAbsent > 0 && w.V1_2_recent_median_share < 0.05) : null,
  V1_3_real: out.real ? out.real.V1_3_all_proven_by_void && out.real.V1_3_all_under_5pct : null,
  mutants_all_caught: M.length ? M.every((m) => m.caught) : null,
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
