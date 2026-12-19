import test from 'node:test';
import assert from 'node:assert/strict';
import { liveCompletedCandle, recoverRunnerBars } from '../src/strategy/runner-backfill.js';

const start = Date.parse('2026-12-18T14:30:00Z');
const history = Array.from({ length: 50 }, (_, index) => ({
  timestamp: new Date(start + index * 60000).toISOString(),
  open: '100', high: '100', low: '100', close: '100', volume: '100',
}));
const now = Date.parse('2026-12-18T15:20:03Z');

test('backfill restores warmup bars and marks a mixed latest candle unsafe for paper', async () => {
  const stored = history.slice(-5).filter(bar => bar.timestamp !== history[47].timestamp);
  let calls = 0;
  const broker = { async bars(symbol, options) {
    calls++; assert.equal(symbol, 'SPY'); assert.equal(options.feed, 'iex');
    assert.equal(options.timeframe, '1Min'); assert.equal(options.adjustment, 'raw');
    return { bars: history, nextPageToken: null };
  } };
  const cache = {};
  const first = await recoverRunnerBars({ stored, broker, symbol: 'SPY', feed: 'iex', now, cache });
  assert.equal(first.bars.length, 50);
  assert.equal(first.status.recoveredBars, 46);
  assert.equal(first.bars.at(-1).source, 'stream');
  assert.equal(first.bars.find(bar => bar.timestamp === history[47].timestamp).source, 'historical');
  assert.equal(liveCompletedCandle({ timestamp: new Date(start + 50 * 60000).toISOString() }, first.bars.filter(bar => bar.source === 'stream')), false);
  await recoverRunnerBars({ stored, broker, symbol: 'SPY', feed: 'iex', now: now + 10000, cache });
  assert.equal(calls, 1);
  assert.equal(liveCompletedCandle({ timestamp: new Date(start + 50 * 60000).toISOString() }, history.slice(-5)), true);
});

test('backfill errors leave streamed data usable and visible', async () => {
  const cache = {};
  const result = await recoverRunnerBars({ stored: history.slice(-5),
    broker: { async bars() { throw new Error('Broker unavailable'); } },
    symbol: 'SPY', feed: 'iex', now, cache });
  assert.equal(result.bars.length, 5);
  assert.match(result.status.error, /Broker unavailable/);
});
