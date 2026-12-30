// The order the steps of an instance run in, out of what each needs and makes (instance/place.mjs)
import test from "node:test"; import assert from "node:assert/strict"; import { byNeed } from "../instance/place.mjs";
const run = async (steps, fails = []) => { const did = [], bad = await byNeed(steps, async (s) => { await new Promise((k) => setTimeout(k, s.ms ?? 0)); did.push(s.name); return !fails.includes(s.name); }); return { did, bad }; };
test("a step waits for what it comes after, where another makes it", async () => assert.deepEqual(await run([{ name: "pack", after: ["entries"] }, { name: "read", after: ["pages"], makes: ["entries"], ms: 5 }, { name: "fetch", makes: ["pages"], ms: 5 }]), { did: ["fetch", "read", "pack"], bad: [] }));
test("where nothing makes it, the step goes without; what it needs it does not go without", async () => {
  assert.deepEqual(await run([{ name: "pack", after: ["entries"] }]), { did: ["pack"], bad: [] });
  const r = await run([{ name: "pack", needs: ["entries"] }]); assert.deepEqual(r.did, []); assert.match(r.bad[0], /pack \(needs entries, which nothing makes\)/);
});
test("a maker that failed is named, and the one after it is not kept waiting", async () => assert.deepEqual(await run([{ name: "pack", after: ["entries"] }, { name: "read", makes: ["entries"] }], ["read"]), { did: ["read", "pack"], bad: ["read"] }));
test("two steps each after the other are said, not waited on for ever", async () => assert.equal((await run([{ name: "a", after: ["y"], makes: ["x"] }, { name: "b", after: ["x"], makes: ["y"] }])).bad.length, 2));
