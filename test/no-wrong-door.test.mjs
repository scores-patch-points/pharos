// no-wrong-door.test.mjs: whoever lands here is told, in the same words in both files, where the one reader is and how everything is installed; and what this repo says is here is here.
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const at = (f) => new URL("../" + f, import.meta.url), text = (f) => fs.readFileSync(at(f), "utf8"), HEAD = "## No wrong door\n";
const section = (f) => { const parts = text(f).split(HEAD); assert.equal(parts.length, 2, `${f} carries the section once`); return parts[1].split("\n\n")[0]; };

test("README.md and CLAUDE.md carry the same No wrong door section", () => {
  const said = section("README.md"); assert.equal(section("CLAUDE.md"), said);
  for (const must of ["readDocument", "reader/reading.js", "/Panini", "/elinor"]) assert.ok(said.includes(must), `it names ${must}`);
});
test("the files it names here are here", () => { for (const f of ["bin/pharos.mjs", "lib/pharos.mjs"]) assert.ok(fs.existsSync(at(f)), f); });
