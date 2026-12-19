import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreNewsAssessments } from '../src/news/scorecard.js';

test('news scorecard separates directional outcomes, pending calls and neutral verdicts', () => {
  const row = (verdict, one, five) => ({ assessment: { verdict }, outcomes: {
    ...(one === undefined ? {} : { '1d': { heldUp: one } }),
    ...(five === undefined ? {} : { '5d': { heldUp: five } }),
  } });
  const score = scoreNewsAssessments([
    row('bullish', true, false), row('bearish', false), row('bullish'),
    row('mixed', null, null), row('insufficient'),
  ]);
  assert.equal(score.total, 5);
  assert.deepEqual(score.verdicts, { bullish: 2, bearish: 1, mixed: 1, insufficient: 1 });
  assert.deepEqual(score.horizons['1d'], {
    directional: 3, scored: 2, pending: 1, correct: 1, incorrect: 1, accuracyPct: 50,
  });
  assert.deepEqual(score.horizons['5d'], {
    directional: 3, scored: 1, pending: 2, correct: 0, incorrect: 1, accuracyPct: 0,
  });
  assert.equal(scoreNewsAssessments([]).horizons['1d'].accuracyPct, null);
});
