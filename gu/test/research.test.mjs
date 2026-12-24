import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runResearch } from "../lib/research-run.mjs";
import { open, fold } from "../../lib/pharos.mjs";

const evidence = [
  { s: "charlotte brontë", rel: "wrote", o: "jane eyre" },
  { s: "jane eyre", rel: "published_as", o: "currer bell" },
];

test("research: SYN join over facts + an INS·Pattern concept, EVA converges, REC authors the thought", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ph-rs-"));
  try {
    const r = runResearch({
      dir,
      question: { qid: "768", text: "Which 19th-century novelist wrote under the pseudonym Currer Bell?", kind: "novelist", from: "currer bell" },
      evidence,
      concepts: [{ kind: "novelist", members: ["charlotte brontë"], basis: "subject of wrote" }],
    });
    assert.equal(r.answer, "charlotte brontë");
    assert.equal(r.cost, 2);
    assert.equal(r.converged, true);
    assert.equal(r.contested, false);
    const h = open("research", { dir, writer: "read" });
    const cells = fold(h).entries.map((e) => `${e.cell}:${e.kind}`);
    assert.ok(cells.includes("INS·Pattern:novelist"), "the concept was admitted to the log");
    assert.ok(cells.includes("REC·Pattern:thought-rule"), "the thought was authored to the log");
    assert.ok(cells.includes("NUL·Ground:question"), "the question is on the log");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
