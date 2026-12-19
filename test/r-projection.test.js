import test from 'node:test';
import assert from 'node:assert/strict';
import { fixedRiskProjection } from '../ui/src/lib/r-projection.js';

test('95R at fixed 3% risk of $4,000 means $120 risk and $11,400 modeled profit', () => {
  assert.deepEqual(fixedRiskProjection(95, 4000, 3), {
    riskPerTrade: 120, profit: 11400, endingCapital: 15400,
  });
  assert.equal(fixedRiskProjection(-2, 4000, 3).endingCapital, 3760);
  assert.equal(fixedRiskProjection(95, 0, 3), null);
  assert.equal(fixedRiskProjection(95, 4000, 101), null);
});
