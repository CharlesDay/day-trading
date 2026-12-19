import test from 'node:test';
import assert from 'node:assert/strict';
import { walkForwardRunner, createRunnerWalkForwardService } from '../src/strategy/runner-walk-forward.js';

const values = { symbol: 'SPY', shortWindow: 6, longWindow: 18, maxNotionalUsd: 800,
  entryStart: '09:45', entryEnd: '15:00', forceExit: '15:55' };
const model = { startingCash: 10000, slippageBps: 5, feePerOrder: 0 };
function marketDays() {
  const days = [];
  for (let at = Date.parse('2026-12-01T00:00:00Z'); days.length < 20; at += 86400000) {
    const day = new Date(at).getUTCDay();
    if (day !== 0 && day !== 6) days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}
function history(lastHoldoutShift = 0) {
  return marketDays().flatMap((day, session) => {
    const start = Date.parse(`${day}T14:30:00Z`);
    return Array.from({ length: 45 }, (_, candle) => {
      const close = candle < 18 ? 100 : candle < 23 ? 98 : candle < 40 ? 104 : 97;
      const price = close + (session >= 16 ? lastHoldoutShift : 0);
      return Array.from({ length: 5 }, (_, minute) => ({
        timestamp: new Date(start + (candle * 5 + minute) * 60000).toISOString(),
        open: String(price), high: String(price), low: String(price), close: String(price), volume: '100',
      }));
    }).flat();
  });
}

test('walk-forward folds expand training and keep each holdout out of its own ranking', () => {
  const first = walkForwardRunner(history(), values, model);
  const changedLast = walkForwardRunner(history(25), values, model);
  assert.equal(first.folds.length, 3);
  assert.equal(first.folds[0].trainingSessions, 10);
  assert.equal(first.folds[0].holdoutSessions, 3);
  assert.equal(first.folds[1].trainingSessions, 13);
  assert.equal(first.folds[2].trainingSessions, 16);
  assert.equal(first.folds[2].holdoutSessions, 4);
  assert.ok(first.folds.every(fold => fold.holdoutFrom > fold.trainingThrough));
  assert.ok(first.summary.foldsWithLeader > 0);
  assert.deepEqual(first.folds.map(fold => fold.leader && [fold.leader.shortWindow, fold.leader.longWindow]),
    changedLast.folds.map(fold => fold.leader && [fold.leader.shortWindow, fold.leader.longWindow]));
  assert.deepEqual(first.folds.slice(0, 2), changedLast.folds.slice(0, 2));
  assert.notDeepEqual(first.folds[2].leader?.holdout, changedLast.folds[2].leader?.holdout);
});

test('walk-forward validates dates before fetching and loads one historical dataset', async () => {
  let calls = 0;
  const broker = { async calendar() { return marketDays().map(date => ({ date, open: '09:30', close: '16:00' })); },
    async bars() { calls++; return { bars: history(), nextPageToken: null }; } };
  const service = createRunnerWalkForwardService({ broker, feed: 'iex', now: () => Date.parse('2026-12-31T12:00:00Z') });
  await assert.rejects(service.run({ from: '2026-12-10', to: '2026-12-30' }, { values, version: 3 }), /at least 25/);
  assert.equal(calls, 0);
  const report = await service.run({ from: '2026-12-01', to: '2026-12-29' }, { values, version: 3 });
  assert.equal(calls, 1);
  assert.equal(report.dataset.sessions, 20);
  assert.equal(report.parameters.runnerVersion, 3);
  assert.match(report.dataset.sha256, /^[0-9a-f]{64}$/);
});
