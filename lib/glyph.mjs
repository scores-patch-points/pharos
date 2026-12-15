// glyph.mjs — THE ONE PLACE the EO notation is defined.
//
// Change a glyph or a grain decal HERE and it changes everywhere: khora's
// grounding-glyphs.mjs, penelope's glyph-record.mjs, the cube, the phaseposts
// and the log all import these tables. No consumer keeps its own copy.
//
// Canonical: experientialontology.org, EO Notation §10 (the nine operators) +
// Decal Notation. The values below are byte-identical to
// khora/native/the-fold/surface/grounding-glyphs.mjs (verified by drift test).
//
//   operators   ∅ ○ ●  ｜ ⋈ △  ⊢ ⊨ ◉      (NUL SIG INS  SEG CON SYN  DEF EVA REC)
//   grains      − + *                     (Ground Figure Pattern)   ← GFP decals
//   a cell      <op glyph><decal>         e.g. ∅−  ○+  ⊨*
//   superposition <cell>∥<cell>           e.g. ∅−∥○−  (both standpoints at one grain)
//   legacy      ⊛ ↬  read as REC
//
// A record is a run of cells, nothing else. Dot-form ("DEF·Figure"), the
// three-letter code ("NUL"), the Greek symbol ("ν") and any language's name
// are ALIASES for humans; the glyph is the record.
// Pure. No I/O.

export const NOTATION_VERSION = "eo-glyph/1";

// ── the tables (change here, proliferates) ───────────────────────────────
export const OPERATOR_GLYPHS = Object.freeze({ NUL: "∅", SIG: "○", INS: "●", SEG: "｜", CON: "⋈", SYN: "△", DEF: "⊢", EVA: "⊨", REC: "◉" });
export const GRAIN_DECALS = Object.freeze({ Ground: "−", Figure: "+", Pattern: "*" });
export const LEGACY_GLYPHS = Object.freeze({ "⊛": "REC", "↬": "REC" });
export const OPERATOR_GREEK = Object.freeze({ NUL: "ν", SIG: "σ", INS: "α", SEG: "κ", CON: "ε", SYN: "η", DEF: "δ", EVA: "ψ", REC: "Ω" });
export const OPERATOR_NAME_EN = Object.freeze({
  NUL: "hold the void: declare absence, name the gap",
  SIG: "attend: register a difference",
  INS: "make an enduring instance",
  SEG: "cut: draw or dissolve a boundary",
  CON: "bond: join across a boundary",
  SYN: "compose a whole from parts",
  DEF: "define what holds within a frame",
  EVA: "judge against the definition",
  REC: "restructure the frame when judgment breaks it",
});
export const GRAIN_NAME_EN = Object.freeze({
  Ground: "−1 · an ambient condition, substrate, atmosphere",
  Figure: "+1 · a specific, bounded entity or particular",
  Pattern: "emergent (τ) · a recurring regularity or process that unfolds over time",
});

const GLYPH_TO_OP = Object.freeze({ ...Object.fromEntries(Object.entries(OPERATOR_GLYPHS).map(([o, g]) => [g, o])), ...LEGACY_GLYPHS });
const DECAL_TO_GRAIN = Object.freeze(Object.fromEntries(Object.entries(GRAIN_DECALS).map(([g, d]) => [d, g])));

export const OPERATORS = Object.freeze(Object.keys(OPERATOR_GLYPHS));
export const GRAINS = Object.freeze(Object.keys(GRAIN_DECALS));

const err = (reason, detail) => { const e = new Error(reason + (detail ? `: ${detail}` : "")); e.reason = reason; e.detail = detail ?? null; return e; };

// ── cell <-> glyph ───────────────────────────────────────────────────────
export function cellGlyph(op, grain) {
  if (!OPERATOR_GLYPHS[op]) throw err("unknown_operator", op);
  if (!GRAIN_DECALS[grain]) throw err("unknown_grain", grain);
  return OPERATOR_GLYPHS[op] + GRAIN_DECALS[grain];
}

export function cellStringToGlyph(cell) {
  const [op, grain] = String(cell ?? "").split("·");
  return cellGlyph(op, grain);
}

export function glyphToCellString(g) {
  const c = parseCell(g);
  if (c.ops.length !== 1) throw err("superposition_is_not_a_cell", g);
  return `${c.ops[0]}·${c.grain}`;
}

export function isGlyph(s) {
  const str = String(s ?? "");
  return str.length >= 2 && !!GLYPH_TO_OP[str[0]] && !!DECAL_TO_GRAIN[str[1]];
}

/** normalizeCell(s) -> dot-form always. Accepts a glyph ("∅−") or dot-form ("NUL·Ground"). */
export function normalizeCell(s) {
  const str = String(s ?? "");
  if (str.includes("·")) return str;
  if (isGlyph(str)) return glyphToCellString(str);
  return str;
}

export function parseCell(token) {
  const s = String(token ?? "");
  if (s.length < 2) throw err("too_short", s);
  const op1 = GLYPH_TO_OP[s[0]], decal = s[1];
  if (!op1) throw err("not_an_operator_glyph", s[0]);
  if (!DECAL_TO_GRAIN[decal]) throw err("not_a_grain_decal", decal);
  let i = 2;
  const ops = [op1];
  while (i < s.length) {
    if (s[i] !== SUPERPOSITION) throw err("trailing_characters", s.slice(i));
    i += 1;
    const op = GLYPH_TO_OP[s[i]], d = s[i + 1];
    if (!op) throw err("not_an_operator_glyph", s[i] ?? "");
    if (d !== decal) throw err("superposition_across_grains", `${decal} vs ${d}`);
    ops.push(op);
    i += 2;
  }
  return { ops, grain: DECAL_TO_GRAIN[decal] };
}

export const SUPERPOSITION = "∥";

export function encodeRecord(cells = []) {
  const list = Array.isArray(cells) ? cells : [cells];
  let out = "";
  for (const c of list) {
    if (typeof c === "string") { const [op, g] = c.split("·"); out += cellGlyph(op, g); continue; }
    const grain = c.grain, ops = c.ops ?? [c.op];
    out += cellGlyph(ops[0], grain);
    for (let k = 1; k < ops.length; k++) out += SUPERPOSITION + OPERATOR_GLYPHS[ops[k]];
  }
  return out;
}

export function decodeRecord(glyphs = "") {
  const s = String(glyphs);
  const cells = [];
  let i = 0;
  while (i < s.length) {
    const op1 = GLYPH_TO_OP[s[i]], decal = s[i + 1];
    if (!op1) throw err("not_an_operator_glyph", s[i] ?? "");
    if (!DECAL_TO_GRAIN[decal]) throw err("not_a_grain_decal", decal ?? "");
    i += 2;
    const ops = [op1];
    while (s[i] === SUPERPOSITION) {
      i += 1;
      const op = GLYPH_TO_OP[s[i]], d = s[i + 1];
      if (!op) throw err("not_an_operator_glyph", s[i] ?? "");
      if (d !== decal) throw err("superposition_across_grains", `${decal} vs ${d}`);
      ops.push(op); i += 2;
    }
    cells.push({ ops, grain: DECAL_TO_GRAIN[decal] });
  }
  return cells;
}

// ── aliases, per language ────────────────────────────────────────────────
// The glyph + the three-letter code + the Greek symbol are language-neutral
// aliases. A language MAY supply human names in aliases/<lang>.json; a
// language with no file is a TYPED GAP, never an English guess (typed-gap
// rule). Register a language's names with `registerLanguage`.
const LANGUAGE_NAMES = new Map([["en", { operators: OPERATOR_NAME_EN, grains: GRAIN_NAME_EN }]]);

export function registerLanguage(lang, names) {
  if (!lang || !names) throw err("bad_language_names", String(lang));
  LANGUAGE_NAMES.set(String(lang), names);
  return true;
}

/** aliasFor(token, lang) -> { glyph, code, greek, name } | { gap }.
 *  token: a cell ("NUL·Figure"), a glyph ("∅+"), an op ("NUL"), or a glyph op ("∅").
 *  The glyph and code are always present (language-neutral); the human `name`
 *  comes from the language, or is a typed gap when that language has no names. */
export function aliasFor(token, lang = "en") {
  const t = String(token ?? "");
  // resolve to an operator + optional grain
  let op = null, grain = null;
  if (t.includes("·")) { const [o, g] = t.split("·"); op = o; grain = g; }
  else if (isGlyph(t)) { const c = parseCell(t); if (c.ops.length === 1) { op = c.ops[0]; grain = c.grain; } }
  else if (OPERATOR_GLYPHS[t]) op = t;                    // "NUL"
  else if (GLYPH_TO_OP[t]) op = GLYPH_TO_OP[t];           // "∅"
  const names = LANGUAGE_NAMES.get(String(lang));
  const glyph = op ? (grain ? cellGlyph(op, grain) : OPERATOR_GLYPHS[op]) : null;
  const code = op ? (grain ? `${op}·${grain}` : op) : null;
  const greek = op ? OPERATOR_GREEK[op] : null;
  if (!names) return { glyph, code, greek, name: null, gap: { gap: "alias_absent", lang } };
  const name = op ? (grain ? `${names.operators?.[op] ?? null} / ${names.grains?.[grain] ?? null}` : names.operators?.[op] ?? null) : null;
  return { glyph, code, greek, name };
}

/** languageAliases(lang) -> { operators, grains } | { gap }. */
export function languageAliases(lang) {
  const names = LANGUAGE_NAMES.get(String(lang));
  return names ? names : { gap: "alias_absent", lang };
}

export function languagesWithAliases() { return [...LANGUAGE_NAMES.keys()].sort(); }

export default {
  NOTATION_VERSION, OPERATOR_GLYPHS, GRAIN_DECALS, LEGACY_GLYPHS, OPERATOR_GREEK, OPERATOR_NAME_EN, GRAIN_NAME_EN,
  OPERATORS, GRAINS, SUPERPOSITION, cellGlyph, cellStringToGlyph, glyphToCellString, isGlyph, normalizeCell,
  parseCell, encodeRecord, decodeRecord, registerLanguage, aliasFor, languageAliases, languagesWithAliases,
};
