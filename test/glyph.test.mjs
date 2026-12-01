import test from "node:test";
import assert from "node:assert/strict";
import * as G from "../lib/glyph.mjs";

// THE OFFICIAL NOTATION (experientialontology.org, EO Notation §10). This table
// is the authority; the module must match it. If the module changes, this fails.
const OFFICIAL = {
  NUL: { glyph: "∅", meaning: "hold the void: declare absence, name the gap" },
  SIG: { glyph: "○", meaning: "attend: register a difference" },
  INS: { glyph: "●", meaning: "make an enduring instance" },
  SEG: { glyph: "｜", meaning: "cut: draw or dissolve a boundary" },
  CON: { glyph: "⋈", meaning: "bond: join across a boundary" },
  SYN: { glyph: "△", meaning: "compose a whole from parts" },
  DEF: { glyph: "⊢", meaning: "define what holds within a frame" },
  EVA: { glyph: "⊨", meaning: "judge against the definition" },
  REC: { glyph: "◉", meaning: "restructure the frame when judgment breaks it" },
};

test("the nine operator glyphs match the official notation", () => {
  for (const [op, o] of Object.entries(OFFICIAL)) {
    assert.equal(G.OPERATOR_GLYPHS[op], o.glyph, `${op} is ${o.glyph}`);
  }
});

test("the official meanings are the en alias", () => {
  for (const [op, o] of Object.entries(OFFICIAL)) {
    assert.equal(G.OPERATOR_NAME_EN[op], o.meaning, `${op} meaning`);
  }
});

test("27 cells round-trip through the glyph record", () => {
  const cells = [];
  for (const op of G.OPERATORS) for (const g of G.GRAINS) cells.push(`${op}·${g}`);
  assert.equal(cells.length, 27);
  const glyphs = G.encodeRecord(cells);
  const back = G.decodeRecord(glyphs);
  assert.equal(back.length, 27);
  back.forEach((c, i) => {
    assert.equal(c.ops.length, 1);
    assert.equal(`${c.ops[0]}·${c.grain}`, cells[i]);
  });
});

test("a cell glyph is exactly <operator glyph><grain decal> (one place to change GFP)", () => {
  for (const op of G.OPERATORS) for (const g of G.GRAINS) {
    assert.equal(G.cellGlyph(op, g), G.OPERATOR_GLYPHS[op] + G.GRAIN_DECALS[g]);
  }
});

test("superposition decodes at one grain", () => {
  const d = G.decodeRecord("∅−∥○−");
  assert.equal(d.length, 1);
  assert.deepEqual(d[0].ops, ["NUL", "SIG"]);
  assert.equal(d[0].grain, "Ground");
});

test("glyph and dot-form resolve to the same cell", () => {
  assert.equal(G.glyphToCellString("⊨*"), "EVA·Pattern");
  assert.equal(G.cellStringToGlyph("EVA·Pattern"), "⊨*");
  assert.equal(G.normalizeCell("⊨*"), "EVA·Pattern");
  assert.equal(G.normalizeCell("EVA·Pattern"), "EVA·Pattern");
});

test("aliases: every language gets glyph/code/greek; name is per-language with a typed gap", () => {
  const en = G.aliasFor("NUL", "en");
  assert.equal(en.glyph, "∅");
  assert.equal(en.code, "NUL");
  assert.equal(en.greek, "ν");
  assert.equal(en.name, OFFICIAL.NUL.meaning);
  const xx = G.aliasFor("NUL", "zz");
  assert.equal(xx.glyph, "∅");           // language-neutral, present
  assert.equal(xx.greek, "ν");
  assert.equal(xx.name, null);           // typed gap, never an English guess
  assert.deepEqual(xx.gap, { gap: "alias_absent", lang: "zz" });
});

test("only unambiguous legacy marks alias to REC (△ was INS, is SYN, so not aliased)", () => {
  assert.equal(G.OPERATOR_GLYPHS.REC, "◉");
  const d = G.decodeRecord("⊛−");
  assert.equal(d[0].ops[0], "REC");
  assert.equal(G.decodeRecord("△−")[0].ops[0], "SYN");
});
