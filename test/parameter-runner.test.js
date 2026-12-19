import test from 'node:test';
import assert from 'node:assert/strict';
import { ParameterRunner } from '../src/strategy/parameter-runner.js';
import { validateRunnerValues } from '../src/strategy/parameter-rules.js';

const start = Date.parse('2026-12-18T15:00:00Z');
const closes = [10, 9, 8, 12];
const minuteBars = closes.flatMap((close, group) => Array.from({ length: 5 }, (_, minute) => ({
  timestamp: new Date(start + (group * 5 + minute) * 60000).toISOString(), close: String(close),
})));
const values = validateRunnerValues({ shortWindow: 2, longWindow: 3, maxNotionalUsd: 800 });

function setup(state, { owned = 0, held = 0, gate = true } = {}) {
  const signals = []; const records = [];
  const row = { state, version: 2, values, last_bar_at: new Date(start).toISOString() };
  const broker = { async clock() { return { open: true }; }, async positions() { return held ? [{ symbol: 'SPY', qty: String(held) }] : []; },
    async latest() { return { symbol: 'SPY', price: '100', timestamp: new Date(start + 20 * 60000).toISOString() }; } };
  const engine = { async process(signal) { signals.push(signal); return { status: 'filled' }; } };
  const runner = new ParameterRunner({ engine, broker, store: {}, config: { mode: 'paper', symbols: ['SPY'], paperStrategyEnabled: gate },
    now: () => start + 20 * 60000 + 3000 });
  runner.row = async () => row;
  runner.ownedQuantity = async () => owned;
  runner.minuteBars = async () => minuteBars;
  runner.record = async data => { records.push(data); };
  return { runner, signals, records };
}

test('observe mode records an intraday buy proposal without placing an order', async () => {
  const { runner, signals, records } = setup('observe');
  const result = await runner.tick();
  assert.equal(result.action, 'BUY');
  assert.equal(result.outcome, 'observed');
  assert.equal(signals.length, 0);
  assert.equal(records.length, 1);
});

test('paper mode sends the versioned signal through the engine, with whole-share sizing', async () => {
  const { runner, signals, records } = setup('paper');
  const result = await runner.tick();
  assert.equal(result.outcome, 'filled');
  assert.equal(signals.length, 1);
  assert.equal(signals[0].qty, 7);
  assert.equal(signals[0].strategyId, 'parameter-sma-intraday');
  assert.match(signals[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(records[0].signal.id, signals[0].id);
});

test('paper gate and foreign position prevent automatic orders', async () => {
  const gated = setup('paper', { gate: false });
  assert.equal(await gated.runner.tick(), undefined);
  assert.equal(gated.signals.length, 0);
  const foreign = setup('paper', { held: 1, owned: 0 });
  assert.equal((await foreign.runner.tick()).action, 'HOLD');
  assert.equal(foreign.signals.length, 0);
});
