// Randomized: histories nobody wrote by hand, checked against what the log showed at the time.
// Pass rules, with no tolerance:
//  1. fold and ground as of an entry equal what its writer's live log showed right after writing it, both in that
//     copy (which has moved on) and in a copy holding everything. The shell's --asof lists the same entries.
//  2. a copy missing entries never answers as if it had them all: `missing` is empty exactly when the whole past
//     is held, and then the answer is the same as the whole log's.
//  3. cat returns a text exactly; a diff applied to the old text gives the new one, with its line numbers right.
// Same seed, same log, so a failure can be replayed. PHAROS_FUZZ=10 runs ten times as many.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../lib/pharos.mjs';
import { createShell } from '../lib/term-shell.mjs';

const SCALE = Number(process.env.PHAROS_FUZZ) || 1;
const rng = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const open = (writer, opts = {}) => P.open('t', { store: P.memoryStore(), writer, ...opts });
const view = (f) => JSON.stringify([f.entries.map((e) => e.id), f.retractions.map((r) => r.id), f.conflicts, f.frontier]);
const stand = (g) => JSON.stringify([g.frame, g.kinds, g.holons, g.frontier]);
const adapter = (h) => ({ fold: (f) => P.fold(h, f), ground: (o) => P.ground(h, o), get: (r) => P.fold(h).entries.filter((e) => e.id === r || e.id.startsWith(r) || e.addr === r) });

// an entry's id covers its time, so the clock is part of the seed
function steadyClock(run) {
  const Real = Date;
  let t = Real.parse('2026-01-01T00:00:00Z');
  globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(t++); } static now() { return t++; } };
  try { return run(); } finally { globalThis.Date = Real; }
}

// Three writers who write, take back, bring back and sync in random order. A snapshot of the writer's live view
// is kept after every entry written; at the end one copy holds everything.
function history(seed, steps = 45) {
  const r = rng(seed), int = (k) => Math.floor(r() * k), pick = (a) => a[int(a.length)];
  const copies = ['a', 'b', 'c'].map((w) => open(w));
  const boot = Object.fromEntries(P.ground(copies[0]).kinds.map((k) => [k.name, k.cell]));
  const cells = { ...boot, note: 'INS·Figure' };
  P.weave(copies[0], { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: cells.note } });
  P.merge(copies[1], copies[0]);
  P.merge(copies[2], copies[0]);
  const snaps = [];
  for (let step = 0; step < steps; step++) {
    const h = pick(copies), d = r(), had = P.entries(h).length;
    const weave = (kind, addr, body, of) => P.weave(h, { cell: cells[kind], kind, addr, body, ...(of ? { of } : {}) });
    const takeBack = (list) => (list.length ? weave('retract', `r:${step}`, {}, [pick(list).id]) : null);
    let made = null;
    if (d < 0.40) made = weave('note', pick(['x', 'y', 'z']), { v: int(3) });
    else if (d < 0.52) made = takeBack(P.fold(h).entries.filter((e) => e.kind === 'note' || e.kind === 'holon'));
    else if (d < 0.62) made = takeBack(P.fold(h).retractions); // bring something back
    else if (d < 0.68) made = weave('holon', `holon:${step}`, { name: `h${step}` });
    else { P.merge(h, pick(copies.filter((c) => c !== h))); continue; }
    if (!made || P.entries(h).length === had) continue; // nothing written (a re-weave of what stands)
    const now = P.fold(h);
    snaps.push({ id: made.id, h, fold: view(now), ground: stand(P.ground(h)), ids: now.entries.map((e) => e.id) });
  }
  P.merge(copies[0], copies[1]);
  P.merge(copies[0], copies[2]);
  return { all: copies[0], snaps, r };
}

test('as of any entry, in any history, the log reads what was shown then', () => steadyClock(() => {
  let reads = 0, sinceTakenBack = 0;
  for (let seed = 1; seed <= 100 * SCALE; seed++) {
    const { all, snaps } = history(seed);
    const sh = createShell(adapter(all)), liveNow = new Set(P.fold(all).entries.map((e) => e.id));
    for (const s of snaps) {
      for (const copy of new Set([s.h, all])) {
        assert.equal(view(P.fold(copy, { asof: s.id })), s.fold, `seed ${seed}: fold as of ${s.id}`);
        assert.equal(stand(P.ground(copy, { asof: s.id })), s.ground, `seed ${seed}: ground as of ${s.id}`);
      }
      const out = sh.run(`fold --asof ${s.id} --limit 500`);
      assert.deepEqual((out.data?.entries || []).map((e) => e.id), s.ids, `seed ${seed}: shell as of ${s.id}`);
      reads++;
      if (s.ids.some((id) => !liveNow.has(id))) sinceTakenBack++;
    }
  }
  // a read built from today's live entries (the old fault) is wrong exactly when something has since gone
  assert.ok(reads > 1000 && sinceTakenBack > reads / 4, `the histories must be able to catch that fault: ${sinceTakenBack} of ${reads}`);
}));

test('a copy missing entries says so whenever the past it is asked for is not all there', () => steadyClock(() => {
  let whole = 0, differed = 0;
  for (let seed = 1; seed <= 60 * SCALE; seed++) {
    const { all, snaps, r } = history(seed);
    const entries = P.entries(all), byId = new Map(entries.map((e) => [e.id, e]));
    // one writer's file never arrived, or a scatter of records is gone
    const lost = seed % 2 ? (e) => e.by === 'b' : () => r() < 0.03;
    const held = entries.filter((e) => !lost(e)), have = new Set(held.map((e) => e.id));
    const copy = open('reader', { frame: false });
    P.appendTo(copy, 'held.phr', held);
    const sh = createShell(adapter(copy));
    for (const s of snaps.filter((x) => have.has(x.id))) {
      const needs = new Set([s.id]); // a Set being walked also visits what is added to it
      for (const id of needs) for (const p of [...byId.get(id).seen, ...byId.get(id).of]) needs.add(p);
      const lacks = [...needs].some((id) => !have.has(id));
      const f = P.fold(copy, { asof: s.id });
      assert.equal(f.missing.length > 0, lacks, `seed ${seed}: missing as of ${s.id}`);
      assert.ok(f.missing.every((id) => needs.has(id) && !have.has(id)), `seed ${seed}: only what is really missing`);
      assert.equal(sh.run(`fold --asof ${s.id}`).out.startsWith('gap: '), lacks, `seed ${seed}: the shell's warning`);
      if (!lacks) { assert.equal(view(f), s.fold, `seed ${seed}: a whole past reads the same anywhere`); whole++; }
      else if (view(f) !== s.fold) differed++;
    }
  }
  assert.ok(whole > 100 && differed > 100, `both cases must be reached: ${whole} whole, ${differed} differing`);
}));

const LINES = ['', 'a', 'b', '}', '  return x;', '- minus', '+ plus', '@@ -1 +1 @@', 'é ✓ \t tab', 'it\'s "quoted" \\n'];

function applyDiff(old, out) {
  const made = [];
  let pos = 0;
  for (const l of out.split('\n')) {
    const at = l.match(/^@@ -(\d+) \+(\d+) @@$/); // regex-ok: the diff's own format
    if (at) {
      while (pos < at[1] - 1) made.push(old[pos++]);
      assert.equal(made.length, at[2] - 1, `new-side line number in ${l}`);
    } else if (l.startsWith('- ')) assert.equal(old[pos++], l.slice(2), 'a removed line is the old line at that place');
    else if (l.startsWith('+ ')) made.push(l.slice(2));
  }
  return [...made, ...old.slice(pos)];
}

test('cat gives back a text exactly, and its diffs rebuild the new text from the old', () => {
  for (let seed = 1; seed <= 500 * SCALE; seed++) {
    const r = rng(seed * 7919), int = (k) => Math.floor(r() * k), line = () => LINES[int(LINES.length)];
    const a = Array.from({ length: 2 + int(40) }, line), b = [...a];
    for (let k = int(7); k > 0; k--) {
      const at = int(b.length + 1), d = r();
      if (d < 0.34) b.splice(at, 0, line());
      else if (d < 0.67) b.splice(at, 1);
      else if (at < b.length) b[at] = line();
    }
    const before = a.join('\n') + (r() < 0.5 ? '\n' : ''), after = b.join('\n') + (r() < 0.5 ? '\n' : '');
    const h = open('w');
    P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:file', body: { name: 'file', cell: 'INS·Figure' } });
    const put = (addr, text) => P.weave(h, { cell: 'INS·Figure', kind: 'file', addr, body: { text } }).id;
    const ia = put('doc-a', before), ib = put('doc-b', after), sh = createShell(adapter(h));
    assert.ok(sh.run('cat doc-a').out.endsWith(`\n${before}`), `seed ${seed}: cat`);
    assert.equal(applyDiff(before.split('\n'), sh.run(`diff ${ia} ${ib}`).out).join('\n'), after, `seed ${seed}: diff`);
  }
});
