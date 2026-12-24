// cube.mjs — the 3 definitions that compute the 27 cells.
//
// Modes (3): Differentiate, Relate, Generate — what the act does.
// Domains (3): Existence, Structure, Interpretation — where it operates.
// Grains (3): Ground, Figure, Pattern — the size of the difference.
//
// 9 operators = 3 modes × 3 domains.
// 27 cells = 9 operators × 3 grains.
//
// Nothing here is a definition. The 27 cells are a computation.
// The 3 modes, 3 domains, 3 grains are the axioms.

import { cellGlyph } from './glyph.mjs';

export const MODES = Object.freeze(['Differentiate', 'Relate', 'Generate']);
export const DOMAINS = Object.freeze(['Existence', 'Structure', 'Interpretation']);
export const GRAINS = Object.freeze(['Ground', 'Figure', 'Pattern']);

// operator name = mode initial + domain initial + grain is NOT the name.
// Operator names are the 9 declared names. But they are COMPUTED from modes × domains.
const OP_NAMES = {
  'Differentiate:Existence': 'NUL',
  'Relate:Existence': 'SIG',
  'Generate:Existence': 'INS',
  'Differentiate:Structure': 'SEG',
  'Relate:Structure': 'CON',
  'Generate:Structure': 'SYN',
  'Differentiate:Interpretation': 'DEF',
  'Relate:Interpretation': 'EVA',
  'Generate:Interpretation': 'REC',
};

/** operators() -> [{ name, mode, domain }] — 9 operators from 3×3. */
export function operators() {
  const result = [];
  for (const domain of DOMAINS) {
    for (const mode of MODES) {
      const name = OP_NAMES[`${mode}:${domain}`];
      if (name) result.push({ name, mode, domain });
    }
  }
  return result;
}

/** cells() -> [{ id, op, mode, domain, grain }] — 27 cells from 9×3. */
export function cells() {
  const result = [];
  for (const { name, mode, domain } of operators()) {
    for (const grain of GRAINS) {
      const dot = `${name}·${grain}`;
      result.push({ glyph: cellGlyph(name, grain), id: dot, alias: dot, op: name, mode, domain, grain });
    }
  }
  return result;
}

/** glyphOf(op, grain) -> "∅−" — the canonical record notation. */
export function glyphOf(op, grain) { return cellGlyph(op, grain); }

/** cellOf(op, grain) -> cell id string. */
export function cellOf(op, grain) {
  return `${op}·${grain}`;
}

/** rank(cellId) -> index in cells() array (0-26). */
export function rank(cellId) {
  const idx = cells().findIndex(c => c.id === cellId);
  if (idx < 0) throw new Error(`unknown cell: ${cellId}`);
  return idx;
}

export default { MODES, DOMAINS, GRAINS, operators, cells, cellOf, rank };
