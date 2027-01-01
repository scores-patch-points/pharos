// Each saying rests on the state of what was held when it was said (instance/place.mjs holdings, instance/door.mjs heldBy)
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import * as P from "../lib/pharos.mjs"; import { holdings } from "../instance/place.mjs"; import { heldBy } from "../instance/door.mjs";
const made = (holds) => { const root = fs.mkdtempSync(path.join(os.tmpdir(), "held-")); for (const [n, h] of Object.entries(holds)) { fs.mkdirSync(path.join(root, "parts", n), { recursive: true }); fs.writeFileSync(path.join(root, "parts", n, "instance.json"), JSON.stringify(h)); } return root; };
const put = (f, v) => { fs.writeFileSync(f + ".new", typeof v === "string" ? v : JSON.stringify(v)); fs.renameSync(f + ".new", f); };
test("a state is written down once, again when it moves on, and the newer one rests on the older", () => {
  const root = made({ one: { config: { words: { home: "./w" } }, holds: { dictionary: "{config:words.home}/base.json" } }, two: { holds: { encyclopedia: "{root}/held.json" } }, three: {} }), f = path.join(root, "w/base.json"); fs.mkdirSync(path.dirname(f)); put(f, { through: "2026-12-30", sha256: "a" });
  const now = holdings(root), dir = path.join(root, "log"), h = P.open("khora", { dir, writer: "elinor", members: false }); P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: "kind:instance.held", body: { name: "instance.held", cell: "INS·Figure" } });
  const go = () => heldBy(P, h, P.entries(h), now()), at = (id) => P.entries(h).find((e) => e.id === id), a = go(); assert.deepEqual(at(a.dictionary).body, { name: "dictionary", state: { through: "2026-12-30", sha256: "a" } }); assert.equal(at(a.encyclopedia).body.state, null, "nothing held is said, not left out");
  const n = P.entries(h).length; assert.deepEqual(go(), a); assert.equal(P.entries(h).length, n);
  put(f, { through: "2027-01-02", sha256: "b" }); const b = go(); assert.notEqual(b.dictionary, a.dictionary); assert.equal(b.encyclopedia, a.encyclopedia); assert.deepEqual(at(b.dictionary).of, [a.dictionary]); assert.equal(at(a.dictionary).body.state.sha256, "a", "the older one stands");
  put(f, "{"); assert.ok(at(go().dictionary).body.state.unread);
});
test("a part that says nothing of what it holds stops nobody; two that hold one thing are refused", () => { assert.deepEqual(holdings(made({ one: {} }))(), []); assert.throws(() => holdings(made({ one: { holds: { x: "a" } }, two: { holds: { x: "b" } } })), /both hold/); });
