// new-process.test.mjs — what a process new to a log asks first is answered without decoding the log: the frame and a declared kind wherever they lie in a
// large binary file, and what has been written since a time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as P from "../lib/pharos.mjs";
import * as S from "../lib/scoped.mjs";

test("a frame early, a kind declared late and one in the middle are found in a large binary log; since() gives only what is new, without the retracted", async () => {
  const dir = mkdtempSync(join(tmpdir(), "np-")), h = P.open("t", { dir, writer: "a" });
  const kind = (name) => P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: `kind:${name}`, body: { name, cell: "SEG·Figure" } });
  const bulk = (tag, n) => P.weaveMany(h, Array.from({ length: n }, (_, i) => ({ cell: "SEG·Figure", kind: "note", addr: `${tag}:${i}`, body: { text: "x".repeat(200) } })));
  kind("note"); bulk("a", 400); kind("middle"); bulk("b", 400); kind("late");
  for (const name of ["note", "middle", "late"]) assert.equal(P.hasKind(P.open("t", { dir, writer: "z" }), name), true, name);
  assert.equal(P.hasKind(h, "never"), false);
  await new Promise((r) => setTimeout(r, 5)); const at = new Date().toISOString();
  const one = P.weave(h, { cell: "SEG·Figure", kind: "note", addr: "new1", body: {} }), two = P.weave(h, { cell: "SEG·Figure", kind: "note", addr: "new2", body: {} });
  P.weave(h, { cell: "NUL·Figure", kind: "retract", addr: "new2", body: null, of: [two.id] });
  assert.deepEqual(S.since(S.open("t", { dir, writer: "a", frame: false }), { kinds: ["note"], at }).map((e) => e.id), [one.id]);
});
