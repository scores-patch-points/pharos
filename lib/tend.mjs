// tend — WORK IS PICKED UP OFF THE LOG, WITH NO DIRECTOR (stigmergy). Each program that does stages of work tends the log: it says on the log which stages it has and what
// each needs (`step.stages`), looks for one whose needs are met by what the log holds, does it, and leaves a mark. Nobody tells it when. Pharos holds no list of anyone's
// stages: what is here is only how a mark is read. Nothing here loads anyone's code; the caller hands in its own `fold`.
//
// MORE THAN ONE MAY TEND ONE LOG for the same part (two doors on one folder): a run is claimed first (a file holding the pid, taken over when that process is gone), and what
// is ready is looked at again once it is held, so no stage is run by two at once.
//
// A SAYING IS TENDED where its `instance.saying` entry says `by_log: true`. Sayings are taken in the order their writer wrote them: a later one waits until the earlier
// ones are settled, so the same log gives the same entries to each stage whatever the machine's load.
// Its body may also say: `asker`, the pid of whoever waits for it: gone before it ended, the saying is left as it stands and not finished later (with none named, it is
// finished whenever somebody tends the log); `not`, marks not asked for on it, such as a stage its asker has seen refused.
//
// A STAGE, as its owner declares it (data, so it can stand on the log):
//   stage     its name; its mark is `<part>.<stage>`
//   needs     marks that must be there first (done, not asked for on this saying, or refused and optional)
//             ANY VERSION OF A PART WORKS WITH ANY VERSION OF ANOTHER: a need the running part does not declare (it is older, or has since dropped it) will never come, so it is
//             not waited for. A stage that is itself optional is then blocked (what it reads is not there); any other goes on without it. Until the part has said its stages, it is waited for
//   only      { flag } the saying's body says `flag: true` · { language } the saying is in that language. Else the stage is not asked for on this saying
//   waits     kinds of its own asks: it is not done while a run of it wrote a new one, and it is started again when every one has its answer
//   gives     an entry kind: once one stands for the saying, the stage is done
//   optional  a few words for what is not written when it is refused; the saying goes on. Stages that say the same words stand or fall together
//   front     it works on the folder the reader's front door writes to, not the talk's
//   answers   { askKind: answerKind } a standing stage: whenever an ask of the saying has no answer, it is run. It leaves no mark of being done and nothing waits on it
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SLEPT, tiesOf, tired } from './pharos.mjs';

export const MARKS = Object.freeze({ 'step.stages': 'SIG·Figure', 'step.began': 'SIG·Figure', 'step.done': 'SIG·Figure', 'step.refused': 'NUL·Figure', 'step.silent': 'NUL·Figure' });
export const ROUNDS = 12; // declared bound: how often one stage of one saying may be run again after asking

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** spare() -> bytes of memory free for more work: of the machine, or under the limit this process runs in, whichever is less; null where that is not told (not Linux). What nobody waits for asks this before it starts (2027-01-01: a
 *  machine shared with others ran out while a language was being learnt, and everybody's work on it stopped). */
export function spare() {
  try {
    const kb = Number(fs.readFileSync('/proc/meminfo', 'utf8').split('\n').find((l) => l.startsWith('MemAvailable:')).slice(13).trim().split(' ')[0]) * 1024, own = process.constrainedMemory?.() ?? 0;
    return own > 0 ? Math.min(kb, process.availableMemory()) : kb;
  } catch { return null; }
}
/** LEARN: the bytes that must be free before something is learnt that nobody waits for (hand-set: a reader with some languages open, and as much again left over). */
export const LEARN = 3 * 2 ** 30;

/** which version of a program this is: the commit of the checkout its file lies in, and whether anything there is changed. Null where it is no checkout: not known is said, not guessed */
export function versionAt(file) {
  const git = (...a) => { const r = spawnSync('git', ['-C', path.dirname(file), ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); return r.status === 0 ? r.stdout.trim() : null; };
  const commit = git('rev-parse', 'HEAD'); if (!commit) return null;
  const changed = git('status', '--porcelain', '--untracked-files=no'); return { commit, changed: changed === null ? null : changed !== '' };
}
export function claim(file) {
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); return () => fs.rmSync(file, { force: true }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    let pid = 0; try { pid = Number(fs.readFileSync(file, 'utf8')); } catch { continue; }
    if (pid && alive(pid)) return null; fs.rmSync(file, { force: true });
  }
  return null;
}

// WHOEVER IS SPEAKING GOES FIRST (owner, 2026-12-30). A door marks the instance's log while a saying is under way, and a step that learns between sayings lets it go by before it takes up its next piece of work. The mark holds
// the door's pid: of one that is gone it says nothing. A step in the middle of a piece finishes it (it runs at the lowest priority the machine has), so it never stands still with a file in its hand.
const SPEAKS = '.claim-speaking-', pidIn = (f) => { try { return Number(fs.readFileSync(f, 'utf8')); } catch { return 0; } };
/** speaking(dir) → a function that says it is over */
export function speaking(dir) { const f = path.join(dir, `${SPEAKS}${process.pid}`); try { fs.writeFileSync(f, String(process.pid)); } catch { return () => {}; /* a log that cannot be marked is still spoken on */ } return () => fs.rmSync(f, { force: true }); }
export const spokenOn = (dir) => { let l = []; try { l = fs.readdirSync(dir); } catch { return false; } return l.some((f) => { if (!f.startsWith(SPEAKS)) return false; const pid = pidIn(path.join(dir, f)); return pid > 0 && alive(pid); }); };
/** giveWay(dir) → once nobody is speaking there */
export async function giveWay(dir) { while (spokenOn(dir)) await new Promise((yes) => setTimeout(yes, 50)); }

export function declareMarks(P, h) { for (const [name, cell] of Object.entries(MARKS)) if (!P.hasKind(h, name)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell } }); }

/** reading(P, dir) → { refresh() → whether anything new stands, ... } : what the marks of one folder's log say. Files only grow, so only what was appended is taken in */
export function reading(P, dir) {
  const over = new Map(), at = new Map(), sayings = [], decls = new Map(), done = new Set(), began = new Set(), refused = new Map(), closed = new Map(), kinds = new Map(), tongues = new Map(), answered = new Set(), ofSaying = new Map(), gone = new Set();
  const key = (saying, part, stage) => `${saying}|${part}.${stage}`;
  function take(e) {
    const b = e.body ?? {};
    if (!kinds.has(e.kind)) kinds.set(e.kind, []); kinds.get(e.kind).push(e);
    if (typeof b.saying === 'string') { const k = `${e.kind}|${b.saying}`; (ofSaying.get(k) ?? ofSaying.set(k, []).get(k)).push(e); }
    if (e.kind === 'instance.saying' && b.by_log) sayings.push(e);
    else if (e.kind === 'step.stages') decls.set(b.part, b);
    else if (e.kind === 'step.done') done.add(key(b.saying, b.part, b.stage));
    else if (e.kind === 'step.began') began.add(key(b.saying, b.part, b.stage));
    else if (e.kind === 'step.refused') refused.set(key(b.saying, b.part, b.stage), b.why);
    else if (e.kind === 'step.silent') closed.set(b.saying, b);
    else if (e.kind === SLEPT.kind) for (const g of b.marks ?? []) for (const s of g.sayings) { for (const m of g.done) done.add(`${s}|${m}`); for (const m of Object.keys(g.runs)) began.add(`${s}|${m}`); } // what was forgotten in sleep, said once
    else if (e.kind === 'panini.language') tongues.set(b.saying, b.language);
    if (typeof b.ask === 'string') answered.add(`${e.kind}|${b.ask}`);
  }
  const lists = new Map(); let anew = 0; // the list of each file's entries as last seen: a file only grows, and then it is the same list. Another list: the log was changed over (it slept), and is read from its start
  function refresh() {
    let fresh = false; const files = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
    if ([...lists].some(([f, l]) => !files.includes(f) || P.fileEntries(path.join(dir, f)).entries !== l)) { for (const m of [over, at, decls, done, began, refused, closed, kinds, tongues, answered, ofSaying, lists]) m.clear(); sayings.length = 0; first = 0; anew++; }
    for (const f of files) {
      if (!f.endsWith('.phb') && !f.endsWith('.jsonl')) continue;
      const list = P.fileEntries(path.join(dir, f)).entries; let i = at.get(f) ?? 0;
      if (list.length > i) fresh = true;
      for (; i < list.length; i++) take(list[i]);
      at.set(f, list.length); lists.set(f, list);
    }
    return fresh;
  }
  const of = (kind) => kinds.get(kind) ?? [];
  const stageOf = (mark) => { const i = mark.indexOf('.'), part = mark.slice(0, i), name = mark.slice(i + 1); return [part, decls.get(part)?.stages.find((s) => s.stage === name)]; };
  // it has said its stages, from the process running now, and the one needed was not among them. A process that is gone may be followed by a newer one that has it
  const lacks = (part) => { const d = decls.get(part); return !!d && alive(d.pid); };
  const asksOf = (saying, ks) => ks.flatMap((k) => ofSaying.get(`${k}|${saying}`) ?? []);
  // whoever waited for it is gone: that is found out once, and it stays so (another process may be given the same number later)
  const left = (s) => { if (!s.body.asker) return false; if (gone.has(s.id)) return true; if (alive(s.body.asker)) return false; gone.add(s.id); return true; };

  /** state(saying entry, part, stage) → 'done' | 'skipped' | 'refused' | 'blocked' | 'waiting' | 'ready' | 'closed' */
  function state(s, part, st, seen = new Set()) {
    const k = key(s.id, part, st.stage);
    if (done.has(k)) return 'done';
    if (refused.has(k)) return 'refused';
    if (st.gives && ofSaying.has(`${st.gives}|${s.id}`)) return 'done';
    if (closed.has(s.id) || left(s)) return 'closed';
    if (s.body.not?.includes(`${part}.${st.stage}`)) return 'skipped';
    if (st.only?.flag && s.body[st.only.flag] !== true) return 'skipped';
    let waiting = false;
    for (const need of st.needs ?? []) {
      const [p, n] = stageOf(need);
      if (!n && lacks(p)) { if (st.optional) return 'blocked'; continue; }
      if (!n || seen.has(need)) { waiting = true; continue; }
      const got = state(s, p, n, new Set([...seen, need]));
      if (got === 'done' || got === 'skipped') continue;
      if (n.optional && (got === 'refused' || got === 'blocked')) { if (n.optional === st.optional) return 'blocked'; continue; }
      if (got === 'refused' || got === 'blocked' || got === 'closed') return 'blocked';
      waiting = true;
    }
    if (waiting) return 'waiting';
    if (st.only?.language && (s.body.language ?? tongues.get(s.id) ?? null) !== st.only.language) return 'skipped';
    if (st.waits && asksOf(s.id, st.waits).some((a) => !decls.get(part)?.answeredBy?.[a.kind] || !answered.has(`${decls.get(part).answeredBy[a.kind]}|${a.id}`))) return 'waiting';
    return 'ready';
  }
  const SETTLED = new Set(['done', 'skipped', 'refused', 'blocked', 'closed']);
  /** every declared stage of this saying, with its state */
  const stages = (s) => [...decls.values()].flatMap((d) => d.stages.filter((st) => !st.answers).map((st) => ({ part: d.part, ...st, state: state(s, d.part, st) })));
  // once every declared part's stages are settled it is kept so, and not worked out again (another part saying its stages after that asks nothing of an old saying)
  const settled = (s) => { if (over.get(s.id) === decls.size || closed.has(s.id)) return true; if (left(s)) return true; const all = stages(s), yes = all.every((x) => SETTLED.has(x.state)); if (yes) over.set(s.id, decls.size); return yes; };
  /** the first saying that is not settled, or null. Those before it are not gone through again, until another part has said its stages */
  let first = 0, parts = 0; const next = () => { if (parts !== decls.size) { parts = decls.size; first = 0; } while (first < sayings.length && settled(sayings[first])) first++; return sayings[first] ?? null; };
  return { anew: () => anew, refresh, of, next, state, stages, settled, sayings, decls, closed, began, refused, asksOf, answered };
}

const sleep = (ms, wake) => new Promise((yes) => { const t = setTimeout(end, ms); function end() { clearTimeout(t); wake.go = null; yes(); } wake.go = end; });

/** tend({ P, dir, front, part, stages, answeredBy, fold, stop }) — do this part's stages whenever their needs stand on the log at `dir`, until stop() says so.
 *  `fold({ dir, stage, saying })` is the caller's own step. `version`: which version of the part this is; it stands on
 *  its `step.stages` with that of the log library, and each run's mark names that entry (`by_stages`), so whatever a run wrote is known by what made it and the version is said once.
 *  WHAT MAKES NO DIFFERENCE IS NOT WRITTEN (the owner, 2026-12-29). That a stage began is told by its being done, so `step.began` is only written for a run that may leave no such mark: one that
 *  gives an entry of its own, or that asks, or that answers. (Before, it was written for every run, a quarter of all entries, and no one read it.) env STEP_JITTER_MS with STEP_JITTER_SEED: a seeded pause before each run, to try that order between parts changes nothing. */
export async function tend({ P, dir, front = dir, part, stages, answeredBy = {}, fold, stop = () => false, version = versionAt(path.resolve(process.argv[1] ?? '.')) }) {
  fs.mkdirSync(dir, { recursive: true }); const made = { version, log: versionAt(fileURLToPath(import.meta.url)) };
  const h = P.open('khora', { dir, writer: part, members: false }), R = reading(P, dir), wake = { go: null }, rounds = new Map();
  declareMarks(P, h);
  const mark = (kind, s, stage, more = {}) => P.weave(h, { cell: MARKS[kind], kind, addr: `${kind}:${s.id}:${part}.${stage}`, of: [s.id], body: { saying: s.id, part, stage, ...more } });
  const by_stages = P.weave(h, { cell: MARKS['step.stages'], kind: 'step.stages', addr: `stages:${part}:${process.pid}`, body: { part, pid: process.pid, stages, answeredBy, ...made } }).id;
  let seed = +(process.env.STEP_JITTER_SEED ?? 1) + part.length * 7919 + part.charCodeAt(0);
  const jitter = () => { const most = +(process.env.STEP_JITTER_MS ?? 0); if (!most) return null; seed = (seed * 48271) % 2147483647; return new Promise((yes) => setTimeout(yes, seed % most)); };
  let watcher = null; try { watcher = fs.watch(dir, { persistent: false }, () => wake.go?.()); } catch { /* the timer still looks */ }

  // claim the part, look again, and only then run: what another tender just did is seen
  const held = async (ready, run) => { const release = claim(path.join(dir, `.claim-${part}`)); if (!release) return false; try { R.refresh(); if (!ready()) return false; await run(); return true; } finally { release(); } };
  async function run(s, st) {
    const k = `${s.id}|${st.stage}`, n = (rounds.get(k) ?? 0) + 1; rounds.set(k, n);
    if (n > ROUNDS) return mark('step.refused', s, st.stage, { why: `it came to no end in ${ROUNDS} runs` });
    await jitter();
    const asked = () => { R.refresh(); return st.waits ? R.asksOf(s.id, st.waits).length : 0; }, before = asked();
    const quiet = !st.gives && !st.waits; if (!quiet) mark('step.began', s, st.stage, { run: n, by_stages });
    try {
      await fold({ dir: st.front ? front : dir, stage: st.stage, saying: s.id });
      // done, unless it asked something new (then the answer starts it again), or what it gives is not there yet
      if (asked() === before && !st.gives) mark('step.done', s, st.stage, quiet ? { ...(n > 1 ? { run: n } : {}), by_stages } : {});
    } catch (e) { mark('step.refused', s, st.stage, { why: String(e?.message ?? e).slice(0, 400), by_stages }); }
  }
  async function step() {
    const s = R.next(); if (s) { // a later saying waits for this one
      for (const st of stages) {
        if (st.answers) { // whatever of this saying is asked and not answered
          const open = () => Object.entries(st.answers).flatMap(([ask, ans]) => R.asksOf(s.id, [ask]).filter((a) => !R.answered.has(`${ans}|${a.id}`))), k = () => open().map((a) => a.id).join();
          if (!k() || rounds.has(k())) continue;
          return held(() => k() && !rounds.has(k()), async () => { rounds.set(k(), 1); await jitter(); mark('step.began', s, st.stage, { run: 1, asks: k().split(','), by_stages });
            try { await fold({ dir, stage: st.stage, saying: s.id }); } catch (e) { mark('step.refused', s, st.stage, { why: String(e?.message ?? e).slice(0, 400) }); } });
        }
        if (R.state(s, part, st) !== 'ready') continue;
        return held(() => R.state(s, part, st) === 'ready', () => run(s, st));
      }
    }
    return false;
  }
  // SLEEP (lib/allyo.mjs): when nothing is left to do and the log is tired, it is put to sleep by a process of its own, and dropped at once when someone speaks. PHAROS_NO_SLEEP=1: never
  let asleep = null, still = Date.now(), lull = 0, asked = false, seen = 0; const awake = () => { if (asleep) { lull = 2 * (Date.now() - asleep.from); asleep.child.kill('SIGKILL'); asleep = null; still = Date.now(); } };
  function rest() {
    if (asleep || asked || process.env.PHAROS_NO_SLEEP === '1' || !R.sayings.length || Date.now() - still < lull) return; asked = true; // looked at once for each silence
    if (!tired(dir) || fs.readdirSync(dir).some((f) => { if (!f.startsWith('.claim-')) return false; let pid = 0; try { pid = Number(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return false; } return !pid || alive(pid); })) return;
    const child = spawn(process.execPath, [fileURLToPath(new URL('../bin/pharos.mjs', import.meta.url)), 'allyo', '--dir', dir], { stdio: 'ignore' }), mine = asleep = { child, from: Date.now() };
    try { os.setPriority(child.pid, 19); } catch { /* it sleeps as heavily as it wakes */ }
    child.on('error', () => { if (asleep === mine) asleep = null; }); child.on('exit', () => { if (asleep === mine) asleep = null; wake.go?.(); }); child.unref();
  }
  let idle = 0;
  while (!stop() && fs.existsSync(dir)) { // a folder taken away ends the tending
    let worked = false;
    try { if (R.refresh()) { still = Date.now(); asked = false; } if (R.next()) awake(); worked = await step(); if (!worked && !R.next()) { if (R.anew() !== seen) { seen = R.anew(); P.warm?.(h); } rest(); } } catch (e) { if (e.code !== 'ENOENT') throw e; } // a file taken away while being looked at: look again
    if (worked) { idle = 0; continue; }
    idle++; await sleep(idle < 200 ? 4 : 50, wake);
  }
  watcher?.close(); awake();
}

/** spentMarks(P, dir) → { gone: ids, said }: the marks nobody needs any more, and what they said, said once. A saying that is settled has a mark for each stage begun and each done, and all
 *  that is ever asked of them is which were done, how often each was run, and by which version. That is `said`: sayings with the same answer share one line of it. What is lost for good is
 *  the moment each stage began and ended. Refusals, and sayings not settled, keep their marks. */
export function spentMarks(P, dir) {
  const R = reading(P, dir), before = tiesOf(dir); R.refresh(); // before: said already by an earlier night that did not get to every file
  const over = new Map(R.sayings.filter((s) => R.settled(s)).map((s) => [s.id, { done: new Set(), runs: {}, made: {} }])), gone = new Set(), lines = new Map();
  const line = (sayings, x) => { const k = P.canonical(x); (lines.get(k) ?? lines.set(k, { sayings: [], ...x }).get(k)).sayings.push(...sayings); };
  const said = new Map(R.of('step.stages').map((e) => [e.id, e.body]));
  for (const e of [...R.of('step.began'), ...R.of('step.done').filter((d) => d.body.by_stages)]) { const b = e.body, x = over.get(b.saying); if (!x) continue; const m = `${b.part}.${b.stage}`; gone.add(e.id); if (before?.has(e.id)) continue; x.runs[m] = e.kind === 'step.done' ? b.run ?? 1 : (x.runs[m] ?? 0) + 1; const by = said.get(b.by_stages) ?? b, v = { version: by.version ?? null, log: by.log ?? null }, had = x.made[b.part] ??= []; if (!had.some((y) => P.canonical(y) === P.canonical(v))) had.push(v); }
  for (const e of R.of('step.done')) { const x = over.get(e.body.saying); if (!x) continue; gone.add(e.id); if (!before?.has(e.id)) x.done.add(`${e.body.part}.${e.body.stage}`); }
  for (const [s, x] of over) if (x.done.size || Object.keys(x.runs).length) line([s], { done: [...x.done].sort(), runs: x.runs, made: x.made });
  for (const e of R.of(SLEPT.kind)) for (const { sayings, ...x } of e.body.marks ?? []) line(sayings, x); // an earlier sleep's, carried on
  return { gone, said: [...lines.values()].map((x) => ({ ...x, sayings: x.sayings.sort() })) };
}
