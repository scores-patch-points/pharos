import test from 'node:test';
import assert from 'node:assert/strict';
import { check, ACTIONS, STAGES, actionOf, stageOfCell } from '../lib/stages.mjs';
import { CELLS } from '../lib/cells.mjs';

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

test('CONTROL: a mapping that names a cell twice is caught', () => {
  const mangled = { stages: [{ domain: 'Existence', verb: 'Perceive', range: [0, 8] }, { domain: 'Structure', verb: 'Relate', range: [9, 17] }, { domain: 'Interpretation', verb: 'Generate', range: [18, 26] }],
    actions: ACTIONS.map((a, i) => ({ ...a })) };
  mangled.actions[1].cell = mangled.actions[0].cell;
  const r = check(mangled);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes('twice')) && r.problems.some((p) => p.includes('no stage action')), r.problems.join('\n'));
});
