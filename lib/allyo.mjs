// allyo (Homer's ἀλλύω, Odyssey 2.105: by day she wove, by night she undid it) — SLEEP. What was only needed to get from one state of the log to the next is let go, once that state is reached.
// The owner, 2026-12-29: "anything that can be reproduced mechanically between frames can be forgotten", and it is something the log does, whichever program is on top of it.
//
// WHAT IS LET GO: today the marks of work that is over (tend.mjs, spentMarks). What they said is said once, in the entry `pharos.slept`. An entry anything else cites is never let go.
// WHAT IS NEVER LET GO: what was said, by whom and when; what was made of it; a refusal; a retraction; work not finished.
// NOTHING IS TAKEN OUT OF THE LOG THAT IS THERE. A lighter one is written beside it, looked at, and handed over only if it answers as the first does. Which of the two is used from
// then on, and whether the first is thrown away, is for whoever owns it.
import fs, { sealedRoot } from './disk.mjs';
import path from 'node:path';
import * as P from './pharos.mjs';
import { reading, spentMarks } from './tend.mjs';

const refuse = (code, why) => { throw new P.PharosError(code, why); };
const logs = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.phb') || f.endsWith('.jsonl')).sort(); // regex-ok: file names
const stampOf = (dir) => JSON.stringify(logs(dir).map((f) => [f, fs.statSync(path.join(dir, f)).size]));
const weight = (dir) => logs(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
const look = (dir) => P.open('sleep', { dir, writer: P.SLEPT.writer, frame: false, members: false });

/** ties(all, gone, had) → { of: each forgotten entry a standing one names → the standing entries it came after, front: the standing entries nothing standing came after } */
function ties(all, gone, had) {
  const at = new Map(all.map((e, i) => [e.id, i])), has = (id) => at.has(id), after = new Map(), of = {}, front = new Set();
  // of several, those another of them already comes after say nothing: walked back no further than the oldest of them
  const last = (ids) => { if (ids.size < 2) return [...ids]; const low = Math.min(...[...ids].map((x) => at.get(x))), under = new Set(), st = [...ids];
    while (st.length) for (const c of before(all[at.get(st.pop())])) if (!under.has(c) && at.get(c) >= low) { under.add(c); st.push(c); } return [...ids].filter((x) => !under.has(x)); };
  const before = (e) => { const out = new Set(); for (const c of P.caused(e, has, had)) if (after.has(c)) for (const x of after.get(c)) out.add(x); else if (has(c)) out.add(c); return out; };
  for (const e of all) {
    if (gone.has(e.id)) { after.set(e.id, last(before(e))); continue; }
    for (const c of before(e)) front.delete(c); front.add(e.id);
    for (const c of [...e.seen, ...e.of]) if (after.has(c)) of[c] = after.get(c); else if (!has(c) && had?.has(c)) of[c] = [...new Set(had.get(c).flatMap((x) => after.get(x) ?? [x]))];
  }
  return { of, front: [...front].sort() };
}

/** what a log answers: what stands and what was taken back, what is in conflict, and how far each saying is */
function answers(dir, less = new Set()) {
  const h = look(dir), all = P.entries(h), R = reading(P, dir); R.refresh(); const own = (e) => e.by === P.SLEPT.writer;
  return { stands: all.filter((e) => !less.has(e.id) && !own(e)).map((e) => e.id).sort(), back: [...P.takenBack(all)].sort(), conflicts: P.fold(h).conflicts.map((c) => P.canonical(c)).sort(), far: R.sayings.map((s) => [s.id, R.stages(s).map((x) => `${x.part}.${x.stage}:${x.state}`).sort()]).sort() };
}

/** allyo(src, dst) → { entries, forgotten, bytes: [before, after], left }: the log in folder `src`, lighter, in the new folder `dst`. `left`: files of `src` that are no part of the log and were not brought along */
export function allyo(src, dst) {
  src = path.resolve(src); dst = path.resolve(dst);
  if (!fs.existsSync(src) || !logs(src).length) refuse('NO_SOURCE', `${src} holds no log`);
  if (fs.existsSync(dst)) refuse('EXISTS', `${dst} exists: a log is slept into a folder that is not there yet`);
  if (sealedRoot(src) && !sealedRoot(path.dirname(dst))) refuse('SEALED', 'a sealed log is only slept into a sealed place: what is in it would lie open');
  const stamp = stampOf(src), h = look(src), all = P.entries(h), { gone, said } = spentMarks(P, src), was = all.filter((e) => e.kind === P.SLEPT.kind);
  for (const e of all) if (!gone.has(e.id)) for (const id of e.of) gone.delete(id); // cited: it stays
  const drop = new Set([...gone, ...was.map((e) => e.id)]);
  fs.mkdirSync(dst, { recursive: true });
  try {
    if (fs.existsSync(path.join(src, 'commons.on'))) fs.copyFileSync(path.join(src, 'commons.on'), path.join(dst, 'commons.on'));
    const { of, front } = ties(all, drop, P.tiesOf(src)), more = [], at = new Date().toISOString();
    const add = (x) => { const e = { v: 1, of: [], basis: {}, by: P.SLEPT.writer, at, ...x }; e.id = P.entryId(e); more.push(e); return e.id; };
    const declared = all.find((e) => e.kind === 'kind' && e.body.name === P.SLEPT.kind && !drop.has(e.id)), seen = declared ? front : [add({ cell: 'DEF·Figure', kind: 'kind', addr: `kind:${P.SLEPT.kind}`, body: { name: P.SLEPT.kind, cell: P.SLEPT.cell }, seen: front })];
    const kinds = {}; for (const b of was) for (const [k, n] of Object.entries(b.body.forgotten)) kinds[k] = (kinds[k] ?? 0) + n; for (const e of all) if (gone.has(e.id)) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
    add({ cell: P.SLEPT.cell, kind: P.SLEPT.kind, addr: 'slept', body: { forgotten: kinds, marks: said, ties: of }, seen });
    P.without(src, dst, drop, more);
    const a = answers(src, drop), b = answers(dst); for (const k of Object.keys(a)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) refuse('NOT_THE_SAME', `the lighter log does not answer as the first does (${k}): nothing is forgotten`);
    if (P.status(look(dst)).dangling > P.status(h).dangling) refuse('NOT_THE_SAME', 'the lighter log names entries it cannot account for: nothing is forgotten');
    if (stampOf(src) !== stamp) refuse('AWAKE', 'something was written while it slept: sleep when nobody is writing');
  } catch (err) { fs.rmSync(dst, { recursive: true, force: true }); throw err; } // made here, a moment ago
  return { entries: [all.length, P.entries(look(dst)).length], forgotten: gone.size, bytes: [weight(src), weight(dst)], left: fs.readdirSync(src).filter((f) => !fs.existsSync(path.join(dst, f))).sort() };
}
