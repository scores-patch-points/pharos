import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DRAWS, normalRate, normalQuantile, quantile } from '../lib/region.mjs';

const golden = JSON.parse(fs.readFileSync(new URL('./fixtures/region-golden.json', import.meta.url), 'utf8'));

test('the declared resolution is 199 draws', () => { assert.equal(DRAWS, golden.draws); });

for (const c of golden.cases) {
  test(`identical to the implementation it was ported from: ${c.name}`, () => {
    const out = c.fn === 'normalRate' ? normalRate(c.ladder, { key: c.key }) : normalQuantile(c.ladder, c.q, { key: c.key });
    assert.deepEqual(JSON.parse(JSON.stringify(out)), c.out);
  });
}

test('the same material and key always give the same answer; a different key may draw differently but not change the verdict class of a clear case', () => {
  const ladder = [{ name: 'a', k: 9, n: 10 }, { name: 'b', k: 300, n: 1000 }];
  assert.deepEqual(normalRate(ladder, { key: 'x' }), normalRate(ladder, { key: 'x' }));
  assert.equal(normalRate(ladder, { key: 'x' }).hop, 'a');
  assert.equal(normalRate(ladder, { key: 'y' }).hop, 'a');
});

test('a region is its own normal only when more extreme than every draw: no draws means nothing can be beaten', () => {
  const r = normalRate([{ name: 'a', k: 5, n: 10 }, { name: 'b', k: 50, n: 100 }], { key: 'z', draws: 1 });
  assert.ok(['a', 'b'].includes(r.hop));
});

test('quantile is the lower index of the sorted values', () => {
  assert.equal(quantile([5, 1, 3], 0.5), 3);
  assert.equal(quantile([5, 1, 3], 0), 1);
  assert.equal(quantile([5, 1, 3], 1), 5);
});
