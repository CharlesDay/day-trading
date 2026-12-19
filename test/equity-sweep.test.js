import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSweepGrid, searchSmaParameters, createEquitySweepService } from '../src/strategy/equity-sweep.js';

const bars = Array.from({ length: 300 }, (_, i) => {
  const close = 100 + Math.sin(i / 4) * 8 + i * 0.05;
  return { timestamp: new Date(Date.UTC(2024, 0, i + 1)).toISOString(), open: close, high: close,
    low: close, close, volume: 1000 };
});
const values = { symbol: 'TSLA', strategy: 'sma-cross', from: '2024-01-01', to: '2024-12-31',
  feed: 'iex', adjustment: 'split', startingCash: 10000, allocationPct: 95,
  shortWindow: 20, longWindow: 31, slippageBps: 5, feePerOrder: 0 };
const search = { shortMin: 5, shortMax: 10, shortStep: 5,
  longMin: 20, longMax: 30, longStep: 10, trainPct: 70, minTrades: 0 };

test('parameter grid is bounded and requires short periods below long periods', () => {
  const { candidates } = validateSweepGrid(search);
  assert.deepEqual(candidates, [{ shortWindow: 5, longWindow: 20 }, { shortWindow: 5, longWindow: 30 },
    { shortWindow: 10, longWindow: 20 }, { shortWindow: 10, longWindow: 30 }]);
  assert.throws(() => validateSweepGrid({ shortMin: 2, shortMax: 100, shortStep: 1, longMin: 3, longMax: 250, longStep: 1 }), /500/);
  assert.throws(() => validateSweepGrid({ shortMin: 50, shortMax: 40 }), /minimum/);
  assert.throws(() => validateSweepGrid({ shortMin: 30, shortMax: 40, longMin: 5, longMax: 10 }), /at least one/);
});

test('ranking uses only earlier bars while later bars show a separate result', async () => {
  const { grid, candidates } = validateSweepGrid(search);
  const first = await searchSmaParameters(bars, values, grid, candidates);
  const changedLater = bars.map((bar, i) => i < 210 ? bar : { ...bar,
    open: 300 - bar.open, high: 300 - bar.low, low: 300 - bar.high, close: 300 - bar.close });
  const second = await searchSmaParameters(changedLater, values, grid, candidates);
  assert.equal(first.candidatesTested, 4);
  assert.deepEqual(first.top.map(({ shortWindow, longWindow, training }) => ({ shortWindow, longWindow, training })),
    second.top.map(({ shortWindow, longWindow, training }) => ({ shortWindow, longWindow, training })));
  assert.notDeepEqual(first.top.map(row => row.later.returnPct), second.top.map(row => row.later.returnPct));
  assert.equal(first.training.bars, 210);
  assert.equal(first.later.bars, 90);
});

test('sweep fetches historical bars once and records the dataset', async () => {
  let calls = 0;
  const service = createEquitySweepService({ broker: { async bars() { calls++; return { bars, nextPageToken: null }; } } });
  const report = await service.run({ values, grid: search });
  assert.equal(calls, 1);
  assert.equal(report.dataset.bars, 300);
  assert.equal(report.dataset.sha256.length, 64);
  assert.equal(report.result.top.length, 4);
  assert.equal(report.parameters.symbol, 'TSLA');
});
