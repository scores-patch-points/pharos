// kept-view.test.mjs — the view kept across writes is the view a fresh build gives: after woven entries, another writer's, a retraction, a bulk write, a
// repeat; and a list handed out earlier does not change under the one holding it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as P from "../lib/pharos.mjs";

const LIB = pathToFileURL(fileURLToPath(new URL("../lib/pharos.mjs", import.meta.url))).href;
// the same log built from nothing, in a process that keeps no view
const fresh = (dir) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `const P = await import(${JSON.stringify(LIB)}); const h = P.open("t", { dir: ${JSON.stringify(dir)}, writer: "reader", frame: false }); const s = P.status(h), f = P.fold(h);
  process.stdout.write(JSON.stringify({ order: P.entries(h).map((e) => e.id), frontier: s.frontier, entries: s.entries, live: s.live, retracted: s.retracted, writers: s.writers, conflicts: f.conflicts, kinds: P.ground(h).kinds.map((k) => k.name).sort() }));`], { encoding: "utf8", maxBuffer: 1 << 26 }));
const kept = (h) => { const s = P.status(h), f = P.fold(h); return JSON.parse(JSON.stringify({ order: P.entries(h).map((e) => e.id), frontier: s.frontier, entries: s.entries, live: s.live, retracted: s.retracted, writers: s.writers, conflicts: f.conflicts, kinds: P.ground(h).kinds.map((k) => k.name).sort() })); };

for (const format of ["phb", "jsonl"]) test(`the kept view equals a fresh build (${format})`, () => {
  const dir = mkdtempSync(join(tmpdir(), "kept-")), a = P.open("t", { dir, writer: "a", format }), b = P.open("t", { dir, writer: "b", format });
  const note = (h, addr, body, of = []) => P.weave(h, { cell: "SEG·Figure", kind: "note", addr, body, of });
  P.weave(a, { cell: "DEF·Figure", kind: "kind", addr: "kind:note", body: { name: "note", cell: "SEG·Figure" } });
  let seed = 3; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); }, all = [];
  const same = () => assert.deepEqual(kept(a), fresh(dir));
  for (let i = 0; i < 60; i++) { const h = rnd(5) === 0 ? b : a; all.push(note(h, `x${rnd(6)}`, { v: rnd(4) }, all.length && rnd(3) === 0 ? [all[rnd(all.length)].id] : [])); if (i % 9 === 0) same(); }
  const held = P.entries(a), n = held.length;
  note(a, "later", { v: 1 }); assert.equal(held.length, n, "a list handed out does not grow");
  const one = note(a, "r", { v: 1 }), again = note(a, "r", { v: 1 }); assert.equal(again.id, one.id, "a repeat is still a no-op");
  note(a, "r", { v: 2 }); assert.notEqual(note(a, "r", { v: 1 }).id, one.id, "a revert is still written");
  same();
  P.weave(a, { cell: "NUL·Figure", kind: "retract", addr: "x0", body: null, of: [all[0].id] }); same();
  P.weaveMany(b, [{ cell: "SEG·Figure", kind: "note", addr: "bulk1", body: {} }, { cell: "SEG·Figure", kind: "note", addr: "bulk2", body: {} }]); same();
  P.weave(a, { cell: "DEF·Figure", kind: "kind", addr: "kind:other", body: { name: "other", cell: "SEG·Figure" } }); P.weave(a, { cell: "SEG·Figure", kind: "other", addr: "o", body: {} }); same();
});

// several processes writing at the same moment: each keeps its own view while the others append. Nothing may be lost, every entry must stay readable, and
// the view a writer ends with must be the fresh one. Two of the processes share one writer's file (the lock), two others have their own.
const WRITER = `const [lib, dir, writer, format, tag, n] = process.argv.slice(1); const P = await import(lib); const h = P.open("t", { dir, writer, format, frame: false }); let last = null;
for (let i = 0; i < Number(n); i++) { last = P.weave(h, { cell: "SEG·Figure", kind: "note", addr: tag + ":" + (i % 5), body: { tag, i }, of: last && i % 3 === 0 ? [last.id] : [] }); P.entries(h); }
const seen = P.entries(h).map((e) => e.id); process.stdout.write(JSON.stringify({ mine: seen.length }));`;

for (const format of ["phb", "jsonl"]) test(`writers at the same moment lose nothing and keep a true view (${format})`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "kept-race-")), h = P.open("t", { dir, writer: "a", format });
  P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: "kind:note", body: { name: "note", cell: "SEG·Figure" } });
  const before = P.entries(h).length, N = 40, who = [["a", "p1"], ["a", "p2"], ["b", "p3"], ["c", "p4"]];
  const run = (writer, tag) => new Promise((done, fail) => execFile(process.execPath, ["--input-type=module", "-e", WRITER, LIB, dir, writer, format, tag, String(N)], { encoding: "utf8", maxBuffer: 1 << 24 }, (e, out, err) => (e ? fail(new Error(err || e.message)) : done(JSON.parse(out)))));
  const reading = (async () => { for (let i = 0; i < 20; i++) { P.entries(h); await new Promise((r) => setTimeout(r, 15)); } })();   // this process looks while they write
  await Promise.all([reading, ...who.map(([w, t]) => run(w, t))]);
  P.weave(h, { cell: "SEG·Figure", kind: "note", addr: "after", body: { done: true } });
  const view = kept(h), built = fresh(dir);
  assert.deepEqual(view, built);
  assert.equal(view.entries, before + who.length * N + 1, "every write is there once");
  assert.equal(P.status(h).corrupt, 0); assert.equal(P.status(h).dangling, 0);
  const pos = new Map(P.entries(h).map((e, i) => [e.id, i])); for (const e of P.entries(h)) for (const p of [...e.of, ...e.seen]) assert.ok(pos.get(p) < pos.get(e.id), "causes come first");
});
