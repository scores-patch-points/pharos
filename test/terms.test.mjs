// terms.test.mjs: what an entry is bound by, carried down (lib/terms.mjs)
import test from "node:test"; import assert from "node:assert/strict"; import { bound, usable, credits, allows, mode, tainted } from "../lib/terms.mjs";
const nc = { what: "tables/nc/long-endings.json", licence: "CC BY-NC-SA 4.0", sha256: "ab12" }, by = { what: "https://example.org/essay", licence: "CC BY 4.0", readFrom: "the page's footer", sha256: "cd34", credit: { by: "A. Writer", publisher: "Example Press", date: "2019-04-02", url: "https://example.org/essay", title: "An essay" } }, none = { what: "https://example.org/other", licence: null, credit: { by: "B. Writer" } };
const log = [{ id: "page", body: { terms: [by] } }, { id: "table", body: { terms: [nc] } }, { id: "found", body: { terms: [none] } }, { id: "plain", body: {} },
  { id: "read", of: ["page", "table"], body: {} }, { id: "clause", of: ["read"], body: {} }, { id: "belief", of: ["clause", "plain"], body: {} }, { id: "essay-only", of: ["page"], body: {} }, { id: "guess", of: ["found"], body: {} }, { id: "old", body: { noncommercial: [{ what: "an older entry", licence: "CC BY-NC-SA 4.0" }] } }];
test("what a licence allows is read from its tag", () => { assert.deepEqual(["CC BY-SA 4.0", "CC0 1.0", "CC BY-NC-SA 3.0", "CC BY-NC-SA 4.0 (learned partly from …)", "CC BY-ND 4.0", null, "unread", "All rights reserved"].map(allows), ["open", "open", "noncommercial", "noncommercial", "refused", "unread", "unread", "unread"]); });
test("an entry is bound by its own terms and by those of everything it rests on, each with where it was first said", () => {
  const B = bound(log); assert.deepEqual(B.get("belief").map((x) => [x.what, x.at]), [[by.what, "page"], [nc.what, "table"]]); assert.equal(B.has("plain"), false); assert.equal(B.get("belief")[0].sha256, "cd34", "the hash of the source's bytes is carried");
  assert.equal(B.get("old")[0].what, "an older entry", "the first form of the field is still read");
});
test("whom an entry owes a credit to: each source once, with its byline and where to find it", () => {
  const c = credits(log, "belief"); assert.equal(c.length, 2); assert.deepEqual(c[0].credit, by.credit); assert.equal(c[0].readFrom, "the page's footer"); assert.equal(c[1].credit, null); assert.deepEqual(credits(log, "plain"), []);
});
test("commercial mode uses only what is bound by open terms alone; non-commercial mode leaves out only what a source refuses", () => {
  assert.deepEqual(usable(log, "commercial").map((e) => e.id), ["page", "plain", "essay-only"]); assert.equal(usable(log, "noncommercial").length, log.length);
  assert.deepEqual(usable([{ id: "nd", body: { terms: [{ what: "x", licence: "CC BY-ND 4.0" }] } }, { id: "on-it", of: ["nd"], body: {} }], "noncommercial"), []); assert.throws(() => usable(log, "free"), /no such mode/);
});
test("the first name still answers: everything bound by a term that is not open", () => { assert.deepEqual([...tainted(log).keys()], ["table", "found", "read", "clause", "belief", "guess", "old"]); });
test("a retracted entry binds nothing; the mode is non-commercial unless commercial is asked for by name", () => { assert.equal(bound(log, { takenBack: new Set(["table"]) }).get("belief").length, 1); assert.equal(mode({}), "noncommercial"); assert.equal(mode({ PHAROS_MODE: "commercial" }), "commercial"); assert.throws(() => mode({ PHAROS_MODE: "open" })); });
