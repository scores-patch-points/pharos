// taint.test.mjs: the fruit of the poison tree (lib/taint.mjs)
import test from "node:test"; import assert from "node:assert/strict"; import { tainted, usable, mode } from "../lib/taint.mjs";
const nc = [{ what: "tables/nc/long-endings.json", licence: "CC BY-NC-SA 4.0" }];
const log = [{ id: "text", body: {} }, { id: "read-a", of: ["text"], body: { noncommercial: nc } }, { id: "read-b", of: ["text"], body: {} }, { id: "clause-a", of: ["read-a"], body: {} }, { id: "clause-b", of: ["read-b"], body: {} },
  { id: "belief", of: ["clause-a", "clause-b"], body: {} }, { id: "clean-belief", of: ["clause-b"], body: {} }, { id: "flag", body: { noncommercial: true } }];
test("an entry that says it is non-commercial is, and so is everything that rests on it, however far; what rests only on clean entries is clean", () => {
  const T = tainted(log); assert.deepEqual([...T.keys()], ["read-a", "clause-a", "belief", "flag"]);
  assert.deepEqual(T.get("belief"), [{ what: nc[0].what, licence: nc[0].licence, at: "read-a" }], "the reason is carried down with where it was first said"); assert.equal(T.get("flag")[0].licence, null);
});
test("non-commercial mode uses everything; commercial mode leaves out every tainted entry", () => {
  assert.equal(usable(log, "noncommercial").length, log.length); assert.deepEqual(usable(log, "commercial").map((e) => e.id), ["text", "read-b", "clause-b", "clean-belief"]); assert.throws(() => usable(log, "free"), /no such mode/);
});
test("a retracted entry taints nothing", () => { const T = tainted(log, { takenBack: new Set(["read-a"]) }); assert.deepEqual([...T.keys()], ["flag"]); });
test("the mode is non-commercial unless commercial is asked for by name; any other word is refused", () => { assert.equal(mode({}), "noncommercial"); assert.equal(mode({ PHAROS_MODE: "commercial" }), "commercial"); assert.throws(() => mode({ PHAROS_MODE: "open" }), /"noncommercial" \(the default\) or "commercial"/); });
