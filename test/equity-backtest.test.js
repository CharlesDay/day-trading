import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateEquity, validateDailyBars } from '../src/strategy/equity-backtest.js';
import { createEquityBacktestService, validateEquityValues } from '../src/strategy/equity-backtest-service.js';
const bar = (day, close, open = close) => ({ timestamp: `2025-01-${String(day).padStart(2, '0')}T05:00:00Z`,
  open: String(open), high: String(Math.max(open, close)), low: String(Math.min(open, close)), close: String(close), volume: '1000' });
const values = { strategy: 'buy-and-hold', startingCash: 1000, allocationPct: 100, shortWindow: 2, longWindow: 3, slippageBps: 0, feePerOrder: 0 };
test('buy-and-hold signals at close and fills at the next open', () => {
  const result = simulateEquity([bar(1, 10), bar(2, 20), bar(3, 30)], values);
  assert.equal(result.openPosition.quantity, 50);
  assert.equal(result.openPosition.entryAt, bar(2, 20).timestamp);
  assert.equal(result.summary.endingEquity, 1500);
  assert.equal(result.summary.totalReturnPct, 50);
  assert.equal(result.trades.length, 0);
});
test('fees and adverse slippage reduce the whole-share position and ending equity', () => {
  const result = simulateEquity([bar(1, 10), bar(2, 20), bar(3, 20)], { ...values, feePerOrder: 1, slippageBps: 100 });
  assert.equal(result.openPosition.quantity, 49);
  assert.ok(result.summary.endingEquity < 1000);
  assert.equal(result.summary.feesPaid, 1);
});
test('SMA crossover emits entry and exit one bar after a completed close', () => {
  const bars = [3, 2, 1, 2, 3, 4, 3, 2, 1].map((close, i) => bar(i + 1, close));
  const result = simulateEquity(bars, { ...values, strategy: 'sma-cross' });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].entryAt, bars[5].timestamp);
  assert.equal(result.trades[0].exitAt, bars[8].timestamp);
  assert.equal(result.summary.openShares, 0);
});
test('future bars cannot change an earlier fill and malformed bars fail closed', () => {
  const first = [bar(1, 10), bar(2, 20), bar(3, 30)];
  const a = simulateEquity(first, values);
  const b = simulateEquity([...first, bar(4, 1000)], values);
  assert.equal(a.openPosition.entryPrice, b.openPosition.entryPrice);
  assert.throws(() => validateDailyBars([bar(1, 10), bar(1, 10)]), /ordered/);
  assert.throws(() => validateDailyBars([bar(1, 10), { ...bar(2, 20), high: '1' }]), /OHLCV/);
});
test('historical service paginates read-only daily bars and records dataset identity', async () => {
  const calls = [];
  const broker = { async bars(symbol, options) { calls.push({ symbol, options });
    return options.pageToken ? { bars: [bar(3, 30)], nextPageToken: null } : { bars: [bar(1, 10), bar(2, 20)], nextPageToken: 'next' };
  } };
  const service = createEquityBacktestService({ broker });
  const report = await service.run({ symbol: 'spy', strategy: 'buy-and-hold', from: '2025-01-01', to: '2025-03-31' });
  assert.equal(report.dataset.symbol, 'SPY'); assert.equal(report.dataset.bars, 3); assert.equal(report.dataset.sha256.length, 64);
  assert.equal(report.result.summary.endingEquity, 14735.26);
  assert.equal(calls.length, 2); assert.equal(calls[0].options.timeframe, '1Day'); assert.equal(calls[0].options.adjustment, 'split');
  assert.equal(calls[0].options.end, '2025-03-31');
  assert.equal(calls[1].options.pageToken, 'next');
});
test('equity settings reject invalid symbols, dates, and moving average order', () => {
  for (const input of [{ symbol: '^GSPC' }, { shortWindow: 50, longWindow: 20 }, { from: '2025-02-30', to: '2025-05-01' }, { from: '2025-01-01', to: '2025-01-02' }, { feed: 'unknown' }]) {
    assert.throws(() => validateEquityValues(input));
  }
});
