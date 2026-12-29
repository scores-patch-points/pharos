// the first thing is the Declaration, everything lies on it, and what is above cannot be opened without what is below
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path"; import { tmpdir } from "node:os"; import * as P from "../lib/pharos.mjs"; import { groundOf, laid, FIRST } from "../lib/ground.mjs";
const on = (f) => () => { const dir = fs.mkdtempSync(path.join(tmpdir(), "ground-")); try { f(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); } }, open = (dir, writer = "a") => P.open("ground", { dir, writer }), back = (h, id) => P.weave(h, { cell: "NUL·Figure", kind: "retract", addr: `retract:${id}`, body: { why: "asked for" }, of: [id] }), B = (s) => Buffer.from(s);
test("nothing before the Declaration, nor one letter of it changed; then any part lays on the one stack", on((dir) => {
  const h = open(dir), g = groundOf(P, h); assert.throws(() => g.lay("x", B("x")), /nothing is laid before/); assert.throws(() => g.lay("udhr", B(FIRST.bytes().toString("utf8").replace("All human beings", "Some human beings"))), /nothing is laid before/);
  g.lay("udhr", FIRST.bytes()); g.lay("reading", B("one")); assert.equal(g.lay("reading", B("one")).added, 0); assert.throws(() => g.lay("reading", B("two")), /not the same/); const k = groundOf(P, open(dir, "b")); k.lay("belief", B("three"), { by: "b" });
  const again = groundOf(P, open(dir)); assert.deepEqual(again.list.map((e) => e.body.name), ["udhr", "reading", "belief"]); assert.equal(again.open("belief").toString(), "three"); assert.equal(again.about("udhr").charter, FIRST.charter);
}));
test("take one out lower and nothing above opens; what is below still does; nothing goes on top", on((dir) => {
  const h = open(dir), g = groundOf(P, h); g.lay("udhr", FIRST.bytes()); const r = g.lay("reading", B("one")); g.lay("belief", B("three")); assert.ok(!P.getBlob(h, laid(P, h)[2].body.bytes).equals(B("three"))); back(h, r.id);
  const k = groundOf(P, open(dir)); assert.equal(k.open("udhr").length, FIRST.bytes().length); assert.throws(() => k.open("belief"), /under it is missing \(reading: taken back\)/); assert.throws(() => k.lay("more", B("x")), /nothing can be laid on top/);
}));
test("take out the Declaration and nothing opens at all; two stacks on one log are refused", on((dir) => {
  const h = open(dir), g = groundOf(P, h), d = g.lay("udhr", FIRST.bytes()); g.lay("reading", B("one")); const other = P.weave(h, { cell: "SIG·Ground", kind: "ground.laid", addr: "ground:fork", body: { ...g.list[1].body, name: "fork" }, of: [d.id] }); assert.throws(() => groundOf(P, open(dir)), /two things lie on the same one/);
  back(h, d.id); assert.ok(other.id);
}));
test("the Declaration gone: not one thing opens", on((dir) => { const h = open(dir), g = groundOf(P, h), d = g.lay("udhr", FIRST.bytes()); g.lay("reading", B("one")); back(h, d.id); const k = groundOf(P, open(dir)); for (const n of ["udhr", "reading"]) assert.throws(() => k.open(n), /udhr: taken back/); }));
