import test from 'node:test';
import assert from 'node:assert/strict';
import { completedFiveMinuteBars, evaluateRunner, runnerDefaults, validateRunnerValues } from '../src/strategy/parameter-rules.js';

test('runner settings reject invalid windows, times, and budgets', () => {
  assert.equal(validateRunnerValues({ symbol: 'spy' }).symbol, 'SPY');
  assert.throws(() => validateRunnerValues({ shortWindow: 20, longWindow: 10 }), /Short window/);
  assert.throws(() => validateRunnerValues({ maxNotionalUsd: 0 }), /Maximum order budget/);
  assert.throws(() => validateRunnerValues({ entryEnd: '16:00' }), /five-minute times/);
  assert.throws(() => validateRunnerValues({ extra: true }), /Unknown runner setting/);
});

test('only five complete regular-session minutes form a decision candle', () => {
  const start = Date.parse('2026-12-18T14:30:00Z');
  const minutes = Array.from({ length: 5 }, (_, index) => ({ timestamp: new Date(start + index * 60000).toISOString(), close: String(100 + index) }));
  assert.equal(completedFiveMinuteBars(minutes, start + 301000).length, 0);
  assert.equal(completedFiveMinuteBars(minutes.slice(0, 4), start + 303000).length, 0);
  const bars = completedFiveMinuteBars(minutes, start + 303000);
  assert.equal(bars.length, 1);
  assert.equal(bars[0].close, 104);
  assert.equal(bars[0].timestamp, '2026-12-18T14:35:00.000Z');
});

test('same-session crossover buys, closes, and forces exit', () => {
  const values = validateRunnerValues({ shortWindow: 2, longWindow: 3 });
  const bars = [10, 9, 8, 12].map((close, index) => ({ timestamp: new Date(Date.parse('2026-12-18T15:00:00Z') + index * 300000).toISOString(), close, day: '2026-12-18' }));
  assert.equal(evaluateRunner(bars, values, 0).action, 'BUY');
  const down = [8, 11, 12, 7].map((close, index) => ({ ...bars[index], close }));
  assert.equal(evaluateRunner(down, values, 1).action, 'CLOSE_POSITION');
  assert.equal(evaluateRunner(bars.slice(1), values, 0).action, 'HOLD');
  assert.equal(evaluateRunner([{ timestamp: '2026-12-18T20:55:00Z', close: 100, day: '2026-12-18' }], runnerDefaults, 1).action, 'CLOSE_POSITION');
});

test('a gap in the moving-average window cannot create an entry', () => {
  const values = validateRunnerValues({ shortWindow: 2, longWindow: 3 });
  const start = Date.parse('2026-12-18T15:00:00Z');
  const bars = [10, 9, 8, 12].map((close, index) => ({
    timestamp: new Date(start + (index === 3 ? 4 : index) * 300000).toISOString(),
    close, day: '2026-12-18',
  }));
  assert.equal(evaluateRunner(bars, values, 0).action, 'HOLD');
  assert.match(evaluateRunner(bars, values, 0).reason, /data gap/);
});
