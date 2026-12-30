// demands.test.mjs: what the first thing laid demands is held whole, and nothing on a log can touch it (lib/demands.mjs)
import test from "node:test"; import assert from "node:assert/strict"; import { mkdtempSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path"; import * as P from "../lib/pharos.mjs"; import { groundOf, FIRST } from "../lib/ground.mjs"; import { DEMANDS, firstDemands, layDemands, openDemands } from "../lib/demands.mjs";
test("every Article makes at least one demand, the Preamble gives reasons, and each says its own words", () => {
  const D = firstDemands(); assert.deepEqual([D.demands.length, D.reasons.length], [78, 16]); assert.deepEqual([...new Set(D.demands.map((d) => d.article))].sort((a, b) => a - b), Array.from({ length: 30 }, (_, i) => i + 1)); assert.equal(D.demands.find((d) => d.id === "udhr:no-slavery").words, "No one shall be held in slavery or servitude"); for (const d of [...D.demands, ...D.reasons]) assert.ok(d.words.length > 5, d.id);
});
test("they cannot be changed in hand, and a file with one taken out is refused", () => {
  const D = firstDemands(); assert.throws(() => { D.demands.pop(); }); assert.throws(() => { D.demands[0].words = "x"; }); const less = JSON.parse(DEMANDS.bytes()); less.statements.splice(30, 1); assert.throws(() => openDemands(Buffer.from(JSON.stringify(less)), FIRST.bytes()), /refused/); assert.throws(() => openDemands(DEMANDS.bytes(), Buffer.from("another text")), /not the Declaration/);
});
test("laid on the stack they lie on the Declaration; nothing goes above once they are taken out; what is held is the same whatever a log says", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "demands-")); try { const h = P.open("reading", { dir, writer: "t" }), G = groundOf(P, h); assert.throws(() => layDemands(G), /before the Declaration/); G.lay("udhr", FIRST.bytes()); assert.equal(layDemands(G).added, 1); assert.equal(layDemands(G).added, 0); G.lay("above", Buffer.from("x"));
    const id = G.list.find((e) => e.body.name === DEMANDS.name).id; P.weave(h, { cell: "NUL·Figure", kind: "retract", addr: `retract:${id}`, of: [id], body: { why: "argued away" } }); const K = groundOf(P, h); assert.equal(K.has("above"), false); assert.throws(() => K.open("above"), /under it is missing/); assert.equal(firstDemands().demands.length, 78);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
