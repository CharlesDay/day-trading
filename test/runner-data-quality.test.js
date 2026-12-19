import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRunnerMinuteCoverage } from '../src/strategy/runner-data-quality.js';

function minutes(date, count) {
  const start = Date.parse(`${date}T14:30:00Z`);
  return Array.from({ length: count }, (_, index) => ({ timestamp: new Date(start + index * 60000).toISOString() }));
}

test('coverage respects early closes and counts complete five-minute candles', () => {
  const calendar = [{ date: '2026-12-23', open: '09:30', close: '16:00' },
    { date: '2026-12-24', open: '09:30', close: '13:00' }];
  const bars = [...minutes('2026-12-23', 390), ...minutes('2026-12-24', 210)];
  const complete = analyzeRunnerMinuteCoverage(bars, calendar);
  assert.equal(complete.status, 'good');
  assert.equal(complete.expectedMinutes, 600);
  assert.equal(complete.expectedCandles, 120);
  assert.equal(complete.sessions[1].earlyClose, true);
  const gap = bars.filter(bar => !['2026-12-23T15:01:00.000Z', '2026-12-23T15:02:00.000Z'].includes(bar.timestamp));
  const result = analyzeRunnerMinuteCoverage(gap, calendar);
  assert.equal(result.missingMinutes, 2);
  assert.equal(result.incompleteCandles, 1);
  assert.equal(result.sessions[0].longestGapMinutes, 2);
  assert.deepEqual(result.sessions[0].firstMissing, ['10:01', '10:02']);
});

test('coverage flags sparse or absent calendar sessions instead of implying complete research', () => {
  const calendar = [{ date: '2026-12-23', open: '09:30', close: '16:00' },
    { date: '2026-12-24', open: '09:30', close: '13:00' }];
  const report = analyzeRunnerMinuteCoverage(minutes('2026-12-23', 390).slice(30), calendar);
  assert.equal(report.status, 'poor');
  assert.equal(report.sessionsWithoutBars, 1);
  assert.equal(report.sessionsBelow95Pct, 2);
  assert.throws(() => analyzeRunnerMinuteCoverage([], []), /calendar is unavailable/);
});
