// stages: the cube read as one turn — 27 actions, one per cell in rank order, three stages of nine (the domains). Data in stages.json, checked
// here against cells.json (the one home of the cube). Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CELLS, CHAIN } from './cells.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'stages.json'), 'utf8'));
export const STAGES = Object.freeze(DATA.stages.map((s) => Object.freeze({ ...s, range: Object.freeze([...s.range]) })));
export const ACTIONS = Object.freeze(DATA.actions.map((a) => Object.freeze({ ...a })));
const byCell = new Map(ACTIONS.map((a) => [a.cell, a]));

/** the action that occupies a cell ("" if none) */
export const actionOf = (cell) => byCell.get(cell) ?? null;
/** stage a cell belongs to (the domain), or null */
export const stageOfCell = (cell) => { const r = CELLS.find((c) => c.id === cell); return r ? STAGES.find((s) => s.domain === r.domain) ?? null : null; };

/**
 * check(data = DATA) -> { ok, problems, cells } — invariants against the cube:
 *   exactly 27 actions, one per cell, in the cube's rank order, every action's cell exists, the stages cover three domains of nine in order.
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
  const cells = actions.map((a) => a.cell);
  return { ok: problems.length === 0, problems, cells };
}
