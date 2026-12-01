import test from 'node:test';
import assert from 'node:assert/strict';
import { check, ACTIONS, STAGES, GRAINS, actionOf, stageOfCell, grainOfCell } from '../lib/stages.mjs';
import { CELLS, CHAIN } from '../lib/cells.mjs';

test('the mapping is exactly the 27 cells, once each, in rank order', () => {
  assert.deepEqual(check().problems, []);
  assert.deepEqual(check().cells, CELLS.map((c) => c.id), 'the actions run the cube in rank order');
  assert.equal(ACTIONS.length, 27);
});

test('each stage covers nine consecutive cells of one domain', () => {
  const byRank = new Map(CELLS.map((c) => [c.rank, c]));
  for (const s of STAGES) {
    const cells = Array.from({ length: 9 }, (_, i) => byRank.get(s.range[0] + i));
    assert.deepEqual(cells.map((c) => c.domain), new Array(9).fill(s.domain), `${s.domain}: one domain across its nine`);
  }
});

test('the three stages are the three domains in helix order (Perceive/Relate/Generate are their old names, not second facts)', () => {
  assert.deepEqual(STAGES.map((s) => s.domain), ['Existence', 'Structure', 'Interpretation']);
  assert.deepEqual(STAGES.map((s) => s.verb), ['Perceive', 'Relate', 'Generate']);
  for (const s of STAGES) {
    assert.equal(CELLS[s.range[0]].domain, s.domain, `${s.domain} starts at its own domain's first cell`);
    assert.equal(CELLS[s.range[1]].domain, s.domain, `${s.domain} ends at its own domain's last cell`);
  }
});

test('the grammatical roles are bonded in Structure (CON), not instantiated in Existence; reason is the composed whole (SYN·Figure)', () => {
  assert.equal(actionOf('CON·Figure').name, 'roles');
  assert.equal(stageOfCell('CON·Figure').domain, 'Structure');
  assert.equal(actionOf('SYN·Figure').name, 'reason');
  assert.equal(actionOf('SYN·Figure').cell, 'SYN·Figure');
});

test('grain-major: three passes of nine, same 27 cells, each pass in chain order (the per-grain reset)', () => {
  assert.deepEqual(GRAINS.map((g) => g.grain), ['Ground', 'Figure', 'Pattern']);
  const all = GRAINS.flatMap((g) => g.cells);
  assert.equal(all.length, 27);
  assert.deepEqual([...new Set(all)].sort(), CELLS.map((c) => c.id).sort(), 'grain passes cover exactly the 27 cells');
  for (const g of GRAINS) {
    assert.deepEqual(g.cells.map((cid) => CELLS.find((c) => c.id === cid).op), CHAIN, `${g.grain}: NUL→REC at that grain`);
    assert.deepEqual(g.cells.map((cid) => CELLS.find((c) => c.id === cid).grain), new Array(9).fill(g.grain));
  }
  assert.equal(grainOfCell('SYN·Figure').grain, 'Figure');
  assert.equal(grainOfCell('CON·Ground').grain, 'Ground');
});

test('CONTROL: a mapping that names a cell twice is caught', () => {
  const mangled = { stages: [{ domain: 'Existence', verb: 'Perceive', range: [0, 8] }, { domain: 'Structure', verb: 'Relate', range: [9, 17] }, { domain: 'Interpretation', verb: 'Generate', range: [18, 26] }],
    grains: GRAINS.map((g) => ({ grain: g.grain, cells: [...g.cells] })),
    actions: ACTIONS.map((a, i) => ({ ...a })) };
  mangled.actions[1].cell = mangled.actions[0].cell;
  const r = check(mangled);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes('twice')) && r.problems.some((p) => p.includes('no stage action')), r.problems.join('\n'));
});

test('CONTROL: a grain pass out of chain order is caught', () => {
  const mangled = { stages: STAGES.map((s) => ({ ...s })), grains: GRAINS.map((g) => ({ grain: g.grain, cells: [...g.cells] })), actions: ACTIONS.map((a) => ({ ...a })) };
  mangled.grains[0].cells.reverse();
  const r = check(mangled);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes('chain order')), r.problems.join('\n'));
});
