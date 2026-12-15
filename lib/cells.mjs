// The 27 cells as a read-only lookup. Node built-ins only. The data is cells.json (data, never code);
// this file only indexes it, so there is one home for the table and nothing here can disagree with it.
// Separate from lib/pharos.mjs on purpose: importing this changes no pinned hash of the log library.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cells.json'), 'utf8'));

export const CHAIN = Object.freeze([...DATA.chain]);   // the nine operators in canonical order
export const GRAINS = Object.freeze([...DATA.grains]); // Ground, Figure, Pattern
export const CELLS = Object.freeze(DATA.cells.map((c) => Object.freeze({ ...c })));

const BY_PAIR = new Map(CELLS.map((c) => [c.op + '\u0000' + c.grain, c]));
const BY_ID = new Map(CELLS.map((c) => [c.id, c]));

const gap = (reason, known) => Object.freeze({ gap: 'unknown_spec', reason, known });

// cellOf(op, grain) -> { id, rank, op, grain, mode, domain, terrain, stance }, or { gap, reason, known }
// for an operator or grain that is not one of the nine / three. Never throws, never guesses.
export function cellOf(op, grain) {
  if (!CHAIN.includes(op)) return gap(`no such operator: ${op}`, CHAIN);
  if (!GRAINS.includes(grain)) return gap(`no such grain: ${grain}`, GRAINS);
  return BY_PAIR.get(op + '\u0000' + grain);
}

// cellById('INS·Figure') -> the same cell, or the same kind of gap.
export function cellById(id) {
  return BY_ID.get(id) || gap(`no such cell: ${id}`, CELLS.map((c) => c.id));
}
