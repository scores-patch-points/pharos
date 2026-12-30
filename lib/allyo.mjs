// allyo (Homer's ἀλλύω, Odyssey 2.105: by day she wove, by night she undid it) — SLEEP. What was only needed to get from one state of the log to the next is let go, once that state is reached.
// The owner, 2026-12-29: "anything that can be reproduced mechanically between frames can be forgotten", and it is something the log does, whichever program is on top of it.
//
// WHAT IS LET GO: today the marks of work that is over (tend.mjs, spentMarks). What they said is said once, in the entry `pharos.slept`. An entry anything else cites is never let go.
// WHAT IS NEVER LET GO: what was said, by whom and when; what was made of it; a refusal; a retraction; work not finished.
// allyo() TAKES NOTHING OUT OF THE LOG THAT IS THERE. A lighter one is written beside it, looked at, and handed over only if it answers as the first does.
//
// THE CYCLE. Nobody calls it: whoever tends a log (tend.mjs, in every part) lets it sleep when it is TIRED and it is QUIET, in a process of its own (night, below).
//   tired   it weighs twice what it did when it last woke. So all the sleep a log ever has costs no more than a fixed multiple of what was ever written to it
//   quiet   every saying is settled, and the silence has lasted as long as sleep was seen to take (nothing the first time; twice as long as the try that was cut off)
//   night   the lighter log is written into `.allyo/new`, proved, and put in place file by file while every writer is held off, which takes a moment and not the night
//   made    bytes a part made and would make again, and that stand in the instance's one place for them (pieces.mjs), go from the log: the entry that names them is their recipe
//   small   what stays is laid down compressed (pack.mjs), read back, and looks to everyone as it did; what is written by day is added at the end as it is, until the next night
//   woken   someone speaks: the sleep is dropped where it stands, at any point. What it leaves is a whole log: each file is changed in one step, the ties of all that was let go go in
//           first, and an entry still there is taken as it stands. So a log half changed over answers as the first did, and the next night takes up the rest
//   before  the log as it was before the last night, in `.allyo/before`; one night and no more. back(dir) puts what was let go in again and loses nothing said since
import fs, { sealedRoot } from './disk.mjs';
import plain from 'node:fs'; // to move a file as it lies on the disk, sealed or not: it keeps its name
import path from 'node:path';
import { withLock } from './lock.mjs';
import { PLAIN, pack, packOf } from './pack.mjs';
import * as P from './pharos.mjs';
import { placeOf } from './pieces.mjs';
import { claim, reading, spentMarks } from './tend.mjs';

const refuse = (code, why) => { throw new P.PharosError(code, why); };
const logs = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.phb') || f.endsWith('.jsonl')).sort(); // regex-ok: file names
const stampOf = (dir) => JSON.stringify(logs(dir).map((f) => [f, fs.statSync(path.join(dir, f)).size, fs.statSync(path.join(dir, f)).ino]));
const weight = (dir) => logs(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
const look = (dir) => P.open('sleep', { dir, writer: P.SLEPT.writer, frame: false, members: false });

/** ties(all, gone, had) → { of: each entry let go → the standing entries it came after (an earlier night's: if anything still names it), front: the standing entries nothing standing came after } */
function ties(all, gone, had) {
  const at = new Map(all.map((e, i) => [e.id, i])), has = (id) => at.has(id), after = new Map(), of = {}, front = new Set();
  // of several, those another of them already comes after say nothing: walked back no further than the oldest of them
  const last = (ids) => { if (ids.size < 2) return [...ids]; const low = Math.min(...[...ids].map((x) => at.get(x))), under = new Set(), st = [...ids];
    while (st.length) for (const c of before(all[at.get(st.pop())])) if (!under.has(c) && at.get(c) >= low) { under.add(c); st.push(c); } return [...ids].filter((x) => !under.has(x)); };
  const before = (e) => { const out = new Set(); for (const c of P.caused(e, has, had)) if (after.has(c)) for (const x of after.get(c)) out.add(x); else if (has(c)) out.add(c); return out; };
  for (const e of all) {
    for (const c of [...e.seen, ...e.of]) if (!has(c) && had?.has(c)) of[c] = [...new Set(had.get(c).flatMap((x) => after.get(x) ?? [x]))];
    if (gone.has(e.id)) { after.set(e.id, last(before(e))); of[e.id] = after.get(e.id); continue; }
    for (const c of before(e)) front.delete(c); front.add(e.id);
  }
  return { of, front: [...front].sort() };
}

/** what a log answers: what stands and what was taken back, what is in conflict, and how far each saying is */
function answers(dir, less = new Set()) {
  const h = look(dir), all = P.entries(h), R = reading(P, dir); R.refresh(); const own = (e) => e.by === P.SLEPT.writer;
  return { stands: all.filter((e) => !less.has(e.id) && !own(e)).map((e) => e.id).sort(), back: [...P.takenBack(all)].sort(), conflicts: P.fold(h).conflicts.map((c) => P.canonical(c)).sort(), far: R.sayings.map((s) => [s.id, R.stages(s).map((x) => `${x.part}.${x.stage}:${x.state}`).sort()]).sort() };
}

/** allyo(src, dst) → { entries, forgotten, bytes: [before, after], stamp, left }: the log in folder `src`, lighter, in the new folder `dst`. `left`: files of `src` that are no part of the log and were not brought along. `place`: what stands there (pieces.mjs) is left out, `shed` of them */
export function allyo(src, dst, { place = null } = {}) {
  src = path.resolve(src); dst = path.resolve(dst);
  if (!fs.existsSync(src) || !logs(src).length) refuse('NO_SOURCE', `${src} holds no log`);
  if (fs.existsSync(dst)) refuse('EXISTS', `${dst} exists: a log is slept into a folder that is not there yet`);
  if (sealedRoot(src) && !sealedRoot(path.dirname(dst))) refuse('SEALED', 'a sealed log is only slept into a sealed place: what is in it would lie open');
  const stamp = stampOf(src), h = look(src), all = P.entries(h), { gone, said } = spentMarks(P, src), was = all.filter((e) => e.kind === P.SLEPT.kind);
  for (const e of all) if (!gone.has(e.id)) for (const id of e.of) gone.delete(id); // cited: it stays
  const drop = new Set([...gone, ...was.map((e) => e.id)]);
  let shed = 0; fs.mkdirSync(dst, { recursive: true });
  try {
    if (fs.existsSync(path.join(src, 'commons.on'))) fs.copyFileSync(path.join(src, 'commons.on'), path.join(dst, 'commons.on'));
    const { of, front } = ties(all, drop, P.tiesOf(src)), more = [], at = new Date().toISOString();
    const add = (x) => { const e = { v: 1, of: [], basis: {}, by: P.SLEPT.writer, at, ...x }; e.id = P.entryId(e); more.push(e); return e.id; };
    const declared = all.find((e) => e.kind === 'kind' && e.body.name === P.SLEPT.kind && !drop.has(e.id)), seen = declared ? front : [add({ cell: 'DEF·Figure', kind: 'kind', addr: `kind:${P.SLEPT.kind}`, body: { name: P.SLEPT.kind, cell: P.SLEPT.cell }, seen: front })];
    const kinds = {}; for (const b of was) for (const [k, n] of Object.entries(b.body.forgotten)) kinds[k] = (kinds[k] ?? 0) + n; const said0 = P.tiesOf(src); for (const e of all) if (gone.has(e.id) && !said0?.has(e.id)) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
    shed = P.without(src, dst, drop, place); add({ cell: P.SLEPT.cell, kind: P.SLEPT.kind, addr: 'slept', body: { forgotten: kinds, marks: said, ties: of, weight: weight(dst) }, seen }); P.laid(dst, more);
    const a = answers(src, drop), b = answers(dst); for (const k of Object.keys(a)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) refuse('NOT_THE_SAME', `the lighter log does not answer as the first does (${k}): nothing is forgotten`);
    if (P.status(look(dst)).dangling > P.status(h).dangling) refuse('NOT_THE_SAME', 'the lighter log names entries it cannot account for: nothing is forgotten');
    if (stampOf(src) !== stamp) refuse('AWAKE', 'something was written while it slept: sleep when nobody is writing');
  } catch (err) { fs.rmSync(dst, { recursive: true, force: true }); if (err.code !== 'AWAKE' && stampOf(src) !== stamp) refuse('AWAKE', 'something was written while it slept: sleep when nobody is writing'); throw err; } // made here, a moment ago
  return { entries: [all.length, P.entries(look(dst)).length], forgotten: gone.size, shed, bytes: [weight(src), weight(dst)], stamp, left: fs.readdirSync(src).filter((f) => !fs.existsSync(path.join(dst, f))).sort() };
}

const FEW = 4096; // DECLARED, typed in: a file no larger than a block of a disk takes no less room when packed
/** tired(dir) → does the log weigh twice what it did when it last woke? */
export const tired = (dir) => { const f = path.join(dir, `${P.SLEPT.writer}.phb`), last = fs.existsSync(f) ? P.fileEntries(f).entries.findLast((e) => e.kind === P.SLEPT.kind)?.body.weight ?? 0 : 0; return weight(dir) >= 2 * last; };

/** night(dir) → { slept: true, entries, forgotten, shed, bytes, room: on the disk } | { slept: false, why }: one sleep of the log in `dir`, in its place. Safe to be killed at any moment. `at(step)` is for tests: called before each step of the change-over */
export function night(dir, { at = () => {} } = {}) {
  dir = path.resolve(dir); const release = claim(path.join(dir, '.claim-sleep')); if (!release) return { slept: false, why: 'another is putting it to sleep' };
  const own = path.join(dir, '.allyo'), next = path.join(own, 'new'), was = path.join(own, 'before');
  try {
    fs.rmSync(next, { recursive: true, force: true }); // of a night that was cut off
    let r; try { r = allyo(dir, next, { place: placeOf(dir) }); } catch (err) { if (err.code === 'AWAKE') return { slept: false, why: 'awake' }; throw err; }
    const names = logs(dir), small = !sealedRoot(dir), loose = small && names.some((f) => { const st = plain.statSync(path.join(dir, f)), k = packOf(path.join(dir, f), st); return st.size > (k ? 2 * k.end : FEW); }); // more lies there as it was written than is packed
    if (!r.forgotten && !r.shed && !loose) return { slept: false, why: 'nothing to let go of' };
    const room = () => logs(dir).reduce((n, f) => n + plain.statSync(path.join(dir, f)).size, 0), before = room();
    if (small) { for (const f of plain.readdirSync(next)) if (f.endsWith('.phb') || f.endsWith('.jsonl')) { const p = path.join(next, f); pack(p, `${p}.small`); plain.renameSync(`${p}.small`, p); } plain.writeFileSync(path.join(own, 'plain.mjs'), PLAIN); }
    for (const { name: f } of plain.readdirSync(next, { withFileTypes: true }).filter((x) => x.isFile())) { const fd = plain.openSync(path.join(next, f), 'r+'); try { plain.fsyncSync(fd); } finally { plain.closeSync(fd); } } // on the disk, before anything rests on it (a folder there is a place, place.mjs: made again)
    const change = () => {
      if (stampOf(dir) !== r.stamp) return false;
      fs.rmSync(was, { recursive: true, force: true }); fs.mkdirSync(was); for (const f of names) plain.linkSync(path.join(dir, f), path.join(was, f));
      const own = `${P.SLEPT.writer}.phb`, steps = [own, ...names.filter((f) => f !== own)]; // the ties first
      for (const f of steps) { at(f); if (fs.existsSync(path.join(next, f))) plain.renameSync(path.join(next, f), path.join(dir, f)); else plain.unlinkSync(path.join(dir, f)); } // a file that held nothing else goes; it is in `before`
      return true;
    };
    const held = names.reduceRight((then, f) => () => withLock(path.join(dir, f), then), change); // nobody writes while the files are changed over
    return held() ? { slept: true, entries: r.entries, forgotten: r.forgotten, shed: r.shed, bytes: r.bytes, room: [before, room()] } : { slept: false, why: 'awake' };
  } finally { fs.rmSync(next, { recursive: true, force: true }); release(); }
}

/** back(dir) → { added }: what the last night let go of is put in again, beside all that was said since */
export function back(dir) {
  const was = path.join(path.resolve(dir), '.allyo', 'before'); if (!fs.existsSync(was)) refuse('NO_SOURCE', `${dir} holds no night to go back over`);
  return P.merge(P.open('sleep', { dir, writer: 'pharos-back', frame: false, members: false }), P.open('sleep', { dir: was, writer: 'from', frame: false, members: false }));
}
