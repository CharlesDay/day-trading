import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateRunnerReplay } from '../src/strategy/runner-replay.js';
import { loadRunnerMinuteDataset, validateReplayValues } from '../src/strategy/runner-replay-service.js';

const settings = { symbol: 'SPY', shortWindow: 2, longWindow: 3, maxNotionalUsd: 800,
  entryStart: '09:45', entryEnd: '15:00', forceExit: '15:55' };
const model = { startingCash: 10000, slippageBps: 0, feePerOrder: 0 };
function bars(closes, day = '2026-12-18') {
  const start = Date.parse(`${day}T14:30:00Z`);
  return closes.flatMap((close, candle) => Array.from({ length: 5 }, (_, minute) => ({
    timestamp: new Date(start + (candle * 5 + minute) * 60000).toISOString(),
    open: String(close), high: String(close), low: String(close), close: String(close), volume: '100',
  })));
}

test('runner replay uses the exact five-minute crossover and fills after the signal minute', () => {
  const history = bars([100, 100, 100, 99, 99, 101, 101, 101, 98, 97, 97, 97]);
  const delayedFill = history.find(bar => bar.timestamp === '2026-12-18T15:01:00.000Z');
  delayedFill.open = '103'; delayedFill.high = '103';
  const result = simulateRunnerReplay(history, settings, model);
  assert.equal(result.summary.completedTrades, 1);
  assert.equal(result.trades[0].entryAt, '2026-12-18T15:01:00.000Z');
  assert.equal(result.trades[0].entryPrice, 103);
  assert.equal(result.summary.openShares, 0);
  assert.equal(result.summary.signals, 2);
  const gap = simulateRunnerReplay(history.filter(bar => bar.timestamp !== delayedFill.timestamp), settings, model);
  assert.equal(gap.summary.completedTrades, 0);
  assert.ok(gap.summary.unfilledSignals >= 1);
});

test('runner replay forces an intraday exit even without a bearish crossover', () => {
  const closes = Array.from({ length: 78 }, (_, index) => index < 3 ? 100 : index < 5 ? 99 : 101);
  const result = simulateRunnerReplay(bars(closes), settings, model);
  assert.equal(result.summary.completedTrades, 1);
  assert.equal(result.trades[0].exitAt, '2026-12-18T20:56:00.000Z');
  assert.equal(result.trades[0].reason, 'Forced intraday exit');
  assert.equal(result.summary.openShares, 0);
});

test('runner replay exits before an early close without inventing overnight exposure', () => {
  const closes = Array.from({ length: 42 }, (_, index) => index < 3 ? 100 : index < 5 ? 99 : 101);
  const calendar = [{ date: '2026-12-18', open: '09:30', close: '13:00' }];
  const afterClose = Array.from({ length: 5 }, (_, minute) => ({
    timestamp: new Date(Date.parse('2026-12-18T18:00:00Z') + minute * 60000).toISOString(),
    open: '50', high: '50', low: '50', close: '50', volume: '100',
  }));
  const result = simulateRunnerReplay([...bars(closes), ...afterClose], settings, model, calendar);
  assert.equal(result.summary.completedTrades, 1);
  assert.equal(result.trades[0].exitAt, '2026-12-18T17:56:00.000Z');
  assert.equal(result.trades[0].reason, 'Forced intraday exit');
  assert.equal(result.summary.overnightCarries, 0);
  assert.equal(result.summary.minuteBars, 210);
});

test('replay dates are bounded and minute history follows every Alpaca page', async () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  assert.throws(() => validateReplayValues({ from: '2026-12-01', to: '2026-12-19' }, now), /ending before today/);
  assert.throws(() => validateReplayValues({ from: '2026-10-01', to: '2026-12-18' }, now), /5 to 31 days/);
  const input = bars([100, 101]); let calls = 0;
  const broker = { async calendar() { return [{ date: '2026-12-18', open: '09:30', close: '16:00' }]; },
    async bars(symbol, options) {
    assert.equal(symbol, 'SPY'); assert.equal(options.timeframe, '1Min'); assert.equal(options.feed, 'iex');
    assert.equal(options.adjustment, 'raw');
    calls++;
    return calls === 1 ? { bars: input.slice(0, 5), nextPageToken: 'next' } :
      { bars: input.slice(5), nextPageToken: null };
  } };
  const result = await loadRunnerMinuteDataset(broker, { symbol: 'SPY', from: '2026-12-10', to: '2026-12-18', feed: 'iex' });
  assert.equal(calls, 2);
  assert.equal(result.dataset.bars, 10);
  assert.match(result.dataset.sha256, /^[0-9a-f]{64}$/);
  assert.match(result.dataset.calendarSha256, /^[0-9a-f]{64}$/);
  assert.equal(result.dataset.quality.expectedSessions, 1);
});
