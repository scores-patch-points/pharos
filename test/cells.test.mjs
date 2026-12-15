import test from 'node:test';
import assert from 'node:assert/strict';
import { cellOf, cellById, CHAIN, GRAINS, CELLS } from '../lib/cells.mjs';

test('27 cells: nine operators in order, three grains, every pair answers', () => {
  assert.equal(CELLS.length, 27);
  assert.deepEqual([...CHAIN], ['NUL', 'SIG', 'INS', 'SEG', 'CON', 'SYN', 'DEF', 'EVA', 'REC']);
  assert.deepEqual([...GRAINS], ['Ground', 'Figure', 'Pattern']);
  let rank = 0;
  for (const op of CHAIN) for (const grain of GRAINS) {
    const c = cellOf(op, grain);
    assert.equal(c.id, `${op}·${grain}`);
    assert.equal(c.rank, rank++);
    assert.deepEqual(cellById(c.id), c);
    for (const k of ['mode', 'domain', 'terrain', 'stance']) assert.equal(typeof c[k], 'string');
  }
});

test('terrain depends only on domain and grain, stance only on mode and grain', () => {
  const terrain = new Map(), stance = new Map();
  for (const c of CELLS) {
    for (const [m, k, v] of [[terrain, c.domain + c.grain, c.terrain], [stance, c.mode + c.grain, c.stance]]) {
      if (m.has(k)) assert.equal(m.get(k), v, k); else m.set(k, v);
    }
  }
  assert.equal(terrain.size, 9);
  assert.equal(stance.size, 9);
  assert.equal(cellOf('INS', 'Figure').terrain, 'Entity');
  assert.equal(cellOf('INS', 'Figure').stance, 'Making');
  assert.equal(cellOf('SIG', 'Ground').stance, 'Tending');
});

test('an unknown operator or grain is a typed gap, never a throw or a guess', () => {
  for (const [op, grain] of [['ALT', 'Figure'], ['INS', 'Atmosphere'], [undefined, 'Figure'], ['INS', undefined]]) {
    const g = cellOf(op, grain);
    assert.equal(g.gap, 'unknown_spec');
    assert.equal(typeof g.reason, 'string');
    assert.ok(Array.isArray(g.known) && g.known.length > 0);
  }
  assert.equal(cellById('INS·Nope').gap, 'unknown_spec');
});

test('the table is frozen', () => {
  assert.throws(() => { 'use strict'; cellOf('INS', 'Figure').terrain = 'x'; }, TypeError);
  assert.ok(Object.isFrozen(CELLS) && Object.isFrozen(CHAIN));
});
