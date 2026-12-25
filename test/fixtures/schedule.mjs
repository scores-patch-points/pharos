// schedule.mjs — random schedules of what can happen to a log under its readers, for followed-view.test.mjs (which says how it is run). Writers write in turn, each with a
// library memory of its own, as separate processes have; the view one of them holds is compared with one built from nothing: the folder is copied, so no memory of it can help.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = fileURLToPath(new URL('../../lib/pharos.mjs', import.meta.url));
export const load = (file, mark) => import(`${pathToFileURL(file).href}?memory=${mark}`); // a query makes it a module of its own, with its own memory
export const lib = process.env.FOLLOW_LIB ?? HERE;
export const PROCS = await Promise.all([0, 1, 2, 3].map((i) => load(lib, `p${i}`)));
export const BUILDER = await load(process.env.FOLLOW_BUILDER ?? lib, 'builder');

// one clock for every library in this process, moved by the schedule: it may stand still, so two entries can carry the same time
const Real = Date; let now = 0;
export class Clock extends Real { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } }
const random = (seed) => { let s = (seed * 2654435761) >>> 0; return (n) => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n); }; };

const KINDS = [['low', 'NUL·Pattern'], ['note', 'SEG·Figure'], ['high', 'REC·Pattern']];
const everything = (P, h) => { const { dir, ...status } = P.status(h); return { entries: P.exportJsonl(h), ids: P.entries(h).map((e) => e.id), fold: P.fold(h), status, ground: P.ground(h), unsupported: P.unsupported(h).map((x) => [x.entry.id, x.lost]), heads: ['x0', 'x1'].map((a) => P.heads(h, a, 'SEG·Figure')) }; };
const plain = (x) => JSON.parse(JSON.stringify(x));

/** one schedule in a folder of its own → what happened in it. `check` false: only write, for comparing the files of two versions of the library */
export function schedule(seed, root, { check = true, procs = PROCS, steps = 28 } = {}) {
  const r = random(seed), format = seed % 2 ? 'phb' : 'jsonl', dir = path.join(root, `s${seed}`), log = [], seen = {}; now = 1.7e12 + seed;
  const names = ['a', 'b', 'c', 'd'], hs = [], side = []; let copies = 0, checks = 0;
  const did = (what) => { log.push(what); seen[what] = (seen[what] ?? 0) + 1; };
  const at = (i) => (hs[i] ??= procs[i].open('t', { dir, writer: names[i], format, frame: i === 0 ? undefined : false, members: false }));
  const file = (i) => at(i).file, files = () => fs.readdirSync(dir).filter((f) => f.endsWith('.phb') || f.endsWith('.jsonl')).sort();
  const nothing = () => { const to = path.join(root, `s${seed}-${copies++}`); fs.mkdirSync(to); for (const f of files()) fs.copyFileSync(path.join(dir, f), path.join(to, f)); return to; };
  const tried = (f) => { try { return f(); } catch (err) { if (!err.code) throw err; return { refused: err.code }; } };
  const looks = (i) => { if (!check) return; checks++; const to = nothing(); assert.deepEqual(plain(everything(procs[i], at(i))), plain(everything(BUILDER, BUILDER.open('t', { dir: to, writer: names[i], format, frame: false, members: false }))), `seed ${seed}: ${log.join(', ')}`); fs.rmSync(to, { recursive: true }); };
  // a weave is also done on a copy by the builder: the same entry must come back, whether it is a new one or, for a repeat, the one that stands
  const weave = (i, input) => { let want = null, to = null; if (check && r(3) === 0) { to = nothing(); want = tried(() => BUILDER.weave(BUILDER.open('t', { dir: to, writer: names[i], format, frame: false, members: false }), input)); } else if (!check) r(3);
    const got = tried(() => procs[i].weave(at(i), input)); if (to) { assert.deepEqual(plain(got), plain(want), `seed ${seed}: ${log.join(', ')}: weave`); fs.rmSync(to, { recursive: true }); } return got; };
  const all = () => files().flatMap((f) => procs[0].fileEntries(path.join(dir, f)).entries), any = (list) => list[r(list.length)];
  const made = (i, input) => { const e = { v: 1, basis: {}, of: [], seen: [], ...input, by: names[i], at: new Date().toISOString() }; e.id = procs[i].entryId(e); return e; };
  const input = (es) => { const [kind, cell] = any(KINDS); return { cell, kind, addr: `x${r(4)}`, body: r(4) ? { v: r(3) } : { key: `k${r(3)}`, v: r(3) }, of: es.length && r(3) === 0 ? [any(es).id] : [] }; };
  const put = (i, es, chained = false) => procs[i].appendEntries(at(i), es, { chained });
  at(0);
  for (const [name, cell] of KINDS) weave(0, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell } });
  let writers = 2, old = [];
  for (let n = 0; n < steps; n++) {
    if (r(3)) now += r(3); // two in five times it stands still
    const i = r(writers), es = all(), what = r(100);
    if (what < 38) { did('weave'); weave(i, input(es)); }
    else if (what < 48) { did('bulk'); tried(() => procs[i].weaveMany(at(i), Array.from({ length: 1 + r(6) }, () => input(es)))); }
    else if (what < 53) { did('unchained, twice at one time'); const x = input(es); tried(() => procs[i].weaveUnchained(at(i), x)); if (r(2)) tried(() => procs[i].weaveUnchained(at(i), x)); }
    else if (what < 63) { did('two at once'); put(i, [made(i, { ...input([]), seen: old })], true); } // what a writer leaves that looked before others wrote
    else if (what < 69) { if (!es.length) continue; did('retract'); const of = [any(r(3) ? es : es.filter((e) => e.kind === 'retract').concat(es[0])).id]; weave(i, { cell: 'NUL·Figure', kind: 'retract', addr: `r${r(3)}`, body: null, of }); }
    else if (what < 73) { did('kind'); const name = `k${r(4)}`; weave(i, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell: 'SEG·Figure' } }); }
    else if (what < 76) { did('kind said two ways'); put(i, [made(i, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:k1', body: { name: 'k1', cell: any(KINDS)[1] }, seen: r(2) ? old : [] })]); }
    else if (what < 80) { did('its cause comes later'); const c = made(i, input([])), e = made(i, { ...input([]), of: [c.id], ...(r(3) ? {} : { cell: 'NUL·Figure', kind: 'retract' }) }); put(i, [e]); side.push([r(writers), c]); }
    else if (what < 84) { if (side.length) { did('the late cause'); const [j, c] = side.shift(); put(j, [c]); } }
    else if (what < 87) { did('an entry again, in another file'); if (es.length) put(i, [any(es)]); }
    else if (what < 90) { did('a new writer'); writers = Math.min(4, writers + 1); }
    else if (what < 92) { did('blob'); procs[i].putBlob(at(i), Buffer.from(`blob ${r(5)}`)); }
    else { const f = file(r(writers)); if (!fs.existsSync(f)) continue; const b = fs.readFileSync(f), size = b.length;
      if (what < 94) { did('a torn end'); fs.appendFileSync(f, r(2) ? b.subarray(size - 1 - r(Math.min(60, size - 1)), size - 1) : '{"v":1,"cell'); }
      else if (what < 96) { did('shortened'); fs.truncateSync(f, r(size)); }
      else { did(what < 98 ? 'replaced' : 'written again in place'); const tmp = path.join(root, `s${seed}-w${n}`); const w = BUILDER.open('t', { dir: tmp, writer: path.basename(f).split('.')[0], format, frame: false, members: false });
        BUILDER.appendEntries(w, es.filter(() => r(3)).concat(Array.from({ length: 1 + r(r(2) ? 40 : 3) }, (_, k) => made(0, { ...input([]), addr: `new${k}` })))); const made_ = fs.readFileSync(w.file);
        if (what < 98) { fs.writeFileSync(`${f}.new`, made_); fs.renameSync(`${f}.new`, f); } else fs.writeFileSync(f, made_); fs.rmSync(tmp, { recursive: true }); } }
    const now_ = r(3) === 0, j = r(writers); if (now_) looks(j);
    if (r(3) === 0) old = procs[0].fold({ ...at(0) }).frontier;
  }
  for (let i = 0; i < writers; i++) looks(i);
  return { dir, seen, checks };
}
