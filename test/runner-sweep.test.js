import test from 'node:test';
import assert from 'node:assert/strict';
import { searchRunnerParameters, createRunnerSweepService } from '../src/strategy/runner-sweep.js';

const days = ['2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-07',
  '2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-14'];
const values = { symbol: 'SPY', shortWindow: 6, longWindow: 18, maxNotionalUsd: 800,
  entryStart: '09:45', entryEnd: '15:00', forceExit: '15:55' };
const model = { startingCash: 10000, slippageBps: 5, feePerOrder: 0 };
function minuteBars(validationShift = 0) {
  return days.flatMap((day, session) => {
    const start = Date.parse(`${day}T14:30:00Z`);
    return Array.from({ length: 60 }, (_, candle) => {
      const close = candle < 20 ? 100 : candle < 25 ? 98 : candle < 45 ? 104 : 97;
      const price = close + (session >= 7 ? validationShift : 0);
      return Array.from({ length: 5 }, (_, minute) => ({
        timestamp: new Date(start + (candle * 5 + minute) * 60000).toISOString(),
        open: String(price), high: String(price), low: String(price), close: String(price), volume: '100',
      }));
    }).flat();
  });
}

test('runner search ranks on training only and keeps later sessions separate', () => {
  const first = searchRunnerParameters(minuteBars(), values, model);
  const changedLater = searchRunnerParameters(minuteBars(30), values, model);
  assert.equal(first.split.trainingSessions, 7);
  assert.equal(first.split.validationSessions, 3);
  assert.equal(first.grid.candidates, 49);
  assert.ok(first.grid.eligible > 0);
  assert.deepEqual(first.candidates.map(item => [item.shortWindow, item.longWindow, item.training]),
    changedLater.candidates.map(item => [item.shortWindow, item.longWindow, item.training]));
  assert.deepEqual([first.leader.shortWindow, first.leader.longWindow],
    [changedLater.leader.shortWindow, changedLater.leader.longWindow]);
  assert.notDeepEqual(first.leader.validation, changedLater.leader.validation);
  assert.ok(first.candidates.filter(item => item.validation).length <= 10);
  assert.deepEqual(first.costSensitivity.map(item => item.additionalSlippageBps), [0, 5, 10, 20]);
  assert.deepEqual(first.costSensitivity[0].leader, first.leader.validation);
  assert.deepEqual(first.costSensitivity[0].savedSettings, first.savedSettings.validation);
  assert.ok(first.costSensitivity.at(-1).leader.endingEquity <= first.costSensitivity[0].leader.endingEquity);
});

test('runner search loads historical minute data once and bounds its date range', async () => {
  const history = minuteBars(); let calls = 0;
  const broker = { async calendar() { return days.map(date => ({ date, open: '09:30', close: '16:00' })); },
    async bars() { calls++; return { bars: history, nextPageToken: null }; } };
  const service = createRunnerSweepService({ broker, feed: 'iex', now: () => Date.parse('2026-12-19T12:00:00Z') });
  await assert.rejects(service.run({ from: '2026-12-08', to: '2026-12-18' }, { values, version: 4 }), /at least 14/);
  assert.equal(calls, 0);
  const report = await service.run({ from: '2026-11-30', to: '2026-12-14' }, { values, version: 4 });
  assert.equal(calls, 1);
  assert.equal(report.parameters.runnerVersion, 4);
  assert.match(report.dataset.sha256, /^[0-9a-f]{64}$/);
  assert.equal(report.result.split.validationFrom, '2026-12-10');
});
