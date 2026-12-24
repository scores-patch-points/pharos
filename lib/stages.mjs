// stages: the cube read as one turn — 27 actions, one per cell. TWO views of the same 27, both checked here against cells.json
// (the one home of the cube). Operator-major (STAGES): three domain stages of nine, in rank order. Grain-major (GRAINS): three
// grain passes of nine, in chain order (the per-grain reset: each grain runs NUL→REC). Data in stages.json. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CELLS, CHAIN } from './cells.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'stages.json'), 'utf8'));
export const STAGES = Object.freeze(DATA.stages.map((s) => Object.freeze({ ...s, range: Object.freeze([...s.range]) })));
export const GRAINS = Object.freeze((DATA.grains ?? []).map((g) => Object.freeze({ grain: g.grain, cells: Object.freeze([...g.cells]) })));
export const ACTIONS = Object.freeze(DATA.actions.map((a) => Object.freeze({ ...a })));
const byCell = new Map(ACTIONS.map((a) => [a.cell, a]));

/** the action that occupies a cell ("" if none) */
export const actionOf = (cell) => byCell.get(cell) ?? null;
/** stage a cell belongs to (the domain), or null */
export const stageOfCell = (cell) => { const r = CELLS.find((c) => c.id === cell); return r ? STAGES.find((s) => s.domain === r.domain) ?? null : null; };
/** grain pass a cell belongs to, or null */
export const grainOfCell = (cell) => { const r = CELLS.find((c) => c.id === cell); return r ? GRAINS.find((g) => g.grain === r.grain) ?? null : null; };

/**
 * check(data = DATA) -> { ok, problems, cells } — invariants against the cube, BOTH views:
 *   operator-major: exactly 27 actions, one per cell, in the cube's rank order, every action's cell exists, the stages cover three domains of nine in order.
 *   grain-major: three grain passes of nine, same 27 cells as the actions (no more, no fewer, no twice), each pass in chain order (NUL→REC at that grain).
 * A stage is a data annotation; that a wrong stage is caught here is the point of writing the mapping as data checked against cells.json.
 */
export function check(data = DATA) {
  const problems = [];
  const actions = data.actions, stages = data.stages;
  if (actions.length !== 27) problems.push(`27 actions expected, ${actions.length} given`);
  const seen = new Set();
  for (const a of actions) {
    const cell = CELLS.find((c) => c.id === a.cell);
    if (!cell) { problems.push(`stage action names an unknown cell: ${a.cell}`); continue; }
    if (seen.has(a.cell)) problems.push(`cell used twice: ${a.cell}`);
    seen.add(a.cell);
  }
  for (const c of CELLS) if (!seen.has(c.id)) problems.push(`cell has no stage action: ${c.id}`);
  const byRank = (cid) => CELLS.find((c) => c.id === cid)?.rank ?? -1;
  const ranks = actions.map((a) => byRank(a.cell));
  for (let i = 0; i < ranks.length; i += 1) if (ranks[i] !== i) problems.push(`action ${i} occupies cell rank ${ranks[i]} of ${actions[i].cell}, not rank ${i}`);
  let cursor = 0;
  for (const s of stages) {
    const sz = s.range[1] - s.range[0] + 1;
    if (sz !== 9) { problems.push(`stage ${s.domain} covers ${sz} cells, not nine`); }
    if (s.range[0] !== cursor || s.range[1] !== cursor + 8) { problems.push(`stage ${s.domain} range ${s.range} does not follow the previous (expected [${cursor},${cursor + 8}])`); }
    cursor += sz;
  }
  // grain-major view: same 27 cells, each pass nine in chain order at its grain
  const grains = data.grains ?? [];
  if (grains.length !== 3) problems.push(`3 grain passes expected, ${grains.length} given`);
  const gseen = new Set();
  for (const g of grains) {
    if (g.cells.length !== 9) { problems.push(`grain ${g.grain} covers ${g.cells.length} cells, not nine`); continue; }
    for (const cid of g.cells) {
      const cell = CELLS.find((c) => c.id === cid);
      if (!cell) { problems.push(`grain ${g.grain} names an unknown cell: ${cid}`); continue; }
      if (cell.grain !== g.grain) problems.push(`grain ${g.grain} lists ${cid}, which is ${cell.grain}`);
      if (gseen.has(cid)) problems.push(`cell used twice across grains: ${cid}`);
      gseen.add(cid);
    }
    const ops = g.cells.map((cid) => CELLS.find((c) => c.id === cid)?.op);
    for (let i = 0; i < ops.length; i += 1) if (ops[i] !== CHAIN[i]) problems.push(`grain ${g.grain} position ${i} is ${ops[i]}, not ${CHAIN[i]} (chain order NUL→REC)`);
  }
  for (const cid of seen) if (!gseen.has(cid)) problems.push(`cell ${cid} has a stage action but is in no grain pass`);
  for (const cid of gseen) if (!seen.has(cid)) problems.push(`cell ${cid} is in a grain pass but has no stage action`);
  const cells = actions.map((a) => a.cell);
  return { ok: problems.length === 0, problems, cells };
}
