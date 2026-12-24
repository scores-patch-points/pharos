// pick.test.mjs — what bears on a referent is found through the index: sayings that two are one, and claims written as referents; no word is needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as S from "../lib/scoped.mjs";

test("pick by referent, kind, key and latest", () => {
  const h = S.open("reading", { dir: mkdtempSync(join(tmpdir(), "pick-")), writer: "janus" });
  for (const [name, cell] of [["same_referent", "CON·Figure"], ["clause", "SEG·Figure"]]) S.weave(h, { cell: "DEF·Figure", kind: "kind", addr: `kind:${name}`, body: { name, cell } });
  S.weave(h, { cell: "SEG·Figure", kind: "clause", addr: "clause:1", body: { split: 1, key: "k1", meaning: { nodes: [{ referent: "a" }, { referent: "b" }] } } });
  S.weave(h, { cell: "SEG·Figure", kind: "clause", addr: "clause:2", body: { split: 1, key: "k2", meaning: { nodes: [{ referent: "c" }] } } });
  S.weave(h, { cell: "CON·Figure", kind: "same_referent", addr: "same:a~c", body: { a: "a", b: "c", by: "W", polarity: "affirm" } });
  S.weave(h, { cell: "CON·Figure", kind: "same_referent", addr: "same:d~e", body: { a: "d", b: "e", by: "P", polarity: "affirm", premises: ["b~d"] } });
  assert.deepEqual(S.pick(h, { about: ["a"] }).map((e) => e.addr).sort(), ["clause:1", "same:a~c"]);
  assert.deepEqual(S.pick(h, { about: ["c"], kind: "clause" }).map((e) => e.addr), ["clause:2"]);
  assert.deepEqual(S.pick(h, { about: ["b"], kind: "same_referent" }).map((e) => e.addr), ["same:d~e"], "a premise pair counts");
  assert.deepEqual(S.pick(h, { key: ["k2"] }).map((e) => e.addr), ["clause:2"]);
  assert.equal(S.pick(h, { kind: "same_referent", latest: true }).length, 1);
  assert.deepEqual(S.pick(h, { about: ["nobody"] }), []);
});
