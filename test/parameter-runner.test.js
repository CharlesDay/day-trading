import test from 'node:test';
import assert from 'node:assert/strict';
import { ParameterRunner } from '../src/strategy/parameter-runner.js';
import { validateRunnerValues } from '../src/strategy/parameter-rules.js';

const start = Date.parse('2026-12-18T15:00:00Z');
const closes = [10, 9, 8, 12];
const minuteBars = closes.flatMap((close, group) => Array.from({ length: 5 }, (_, minute) => ({
  timestamp: new Date(start + (group * 5 + minute) * 60000).toISOString(), close: String(close), source: 'stream',
})));
const values = validateRunnerValues({ shortWindow: 2, longWindow: 3, maxNotionalUsd: 800 });

function setup(state, { owned = 0, held = 0, gate = true, accepted = true } = {}) {
  const signals = []; const records = [];
  const row = { state, version: 2, values, last_bar_at: new Date(start).toISOString() };
  const broker = { async clock() { return { open: true, nextClose: '2026-12-18T21:00:00Z' }; }, async positions() { return held ? [{ symbol: 'SPY', qty: String(held) }] : []; },
    async latest() { return { symbol: 'SPY', price: '100', timestamp: new Date(start + 20 * 60000).toISOString() }; } };
  const engine = { async process(signal) { signals.push(signal); return { status: 'filled' }; } };
  const runner = new ParameterRunner({ engine, broker, store: { async query() { return { rows: [] }; } }, acceptance: { current: async () => ({ verified: accepted }) },
    config: { mode: 'paper', symbols: ['SPY'], paperStrategyEnabled: gate },
    now: () => start + 20 * 60000 + 3000 });
  runner.row = async () => row;
  runner.ownedQuantity = async () => owned;
  runner.observationPosition = async () => owned ? { quantity: owned, entry_price: '100' } : null;
  runner.minuteBars = async () => minuteBars;
  runner.record = async data => { records.push(data); };
  return { runner, broker, row, signals, records };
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
  assert.equal((await gated.runner.tick()).outcome, 'held');
  assert.equal(gated.signals.length, 0);
  const unaccepted = setup('paper', { accepted: false });
  assert.match((await unaccepted.runner.tick()).reason, /acceptance is not recorded/);
  assert.equal(unaccepted.signals.length, 0);
  const foreign = setup('paper', { held: 1, owned: 0 });
  assert.equal((await foreign.runner.tick()).action, 'HOLD');
  assert.equal(foreign.signals.length, 0);
});

test('paper mode cannot be selected before account acceptance is recorded', async () => {
  const { runner } = setup('off', { accepted: false });
  await assert.rejects(runner.configure({ state: 'paper', values }), /acceptance for this account/);
});

test('minute history uses only the active feed and one-minute timeframe', async () => {
  const { runner } = setup('observe');
  let parameters;
  delete runner.minuteBars;
  runner.config.feed = 'sip';
  runner.store.query = async (query, values) => {
    assert.match(query, /data->>'timeframe'='1Min'/);
    parameters = values;
    return { rows: [{ data: { symbol: 'SPY', feed: 'sip',
      timestamp: new Date(start + 19 * 60000).toISOString(), close: '100' } }] };
  };
  runner.broker.bars = async () => ({ bars: [], nextPageToken: null });
  assert.equal((await runner.minuteBars('SPY', start + 20 * 60000)).length, 1);
  assert.deepEqual(parameters, ['SPY', 'sip']);
});

test('forced close retries a quote failure before any signal exists', async () => {
  const { runner, broker, row, signals, records } = setup('paper', { owned: 1, held: 1, gate: false, accepted: false });
  row.last_bar_at = '2026-12-18T20:50:00Z';
  runner.now = () => Date.parse('2026-12-18T20:56:00Z');
  let evaluation;
  runner.store.query = async () => ({ rows: evaluation ? [evaluation] : [] });
  runner.record = async data => {
    records.push(data);
    evaluation = { outcome: data.outcome, signal_id: data.signal?.id ?? null };
  };
  let calls = 0;
  broker.latest = async () => {
    if (++calls === 1) throw new Error('Temporary quote failure');
    return { symbol: 'SPY', price: '100', timestamp: '2026-12-18T20:56:00Z' };
  };
  runner.logger = { error() {} };
  assert.equal((await runner.tick()).outcome, 'error');
  assert.equal(signals.length, 0);
  assert.equal((await runner.tick()).outcome, 'filled');
  assert.equal(signals.length, 1);
  assert.equal(signals[0].action, 'CLOSE_POSITION');
  assert.equal(records.length, 2);
  assert.equal(await runner.tick(), undefined);
});

test('early close advances forced exit and prevents late new entries', async () => {
  const { runner, broker, row, signals } = setup('paper', { owned: 1, held: 1 });
  row.last_bar_at = '2026-12-18T17:45:00Z';
  runner.now = () => Date.parse('2026-12-18T17:55:03Z');
  broker.clock = async () => ({ open: true, nextClose: '2026-12-18T18:00:00Z' });
  assert.equal((await runner.tick()).action, 'CLOSE_POSITION');
  assert.equal(signals[0].action, 'CLOSE_POSITION');
  const flat = setup('paper');
  flat.runner.now = () => Date.parse('2026-12-18T17:55:03Z');
  flat.broker.clock = broker.clock;
  assert.equal(await flat.runner.tick(), undefined);
  assert.equal(flat.signals.length, 0);
});

test('observe mode uses its virtual position even if brokerage inventory differs', async () => {
  const { runner, broker, records, signals } = setup('observe', { owned: 2, held: 7 });
  runner.now = () => Date.parse('2026-12-18T20:56:00Z');
  broker.positions = async () => { throw new Error('Observe mode must not inspect broker inventory'); };
  broker.latest = async () => ({ symbol: 'SPY', price: '105', timestamp: '2026-12-18T20:56:00Z' });
  const result = await runner.tick();
  assert.equal(result.action, 'CLOSE_POSITION');
  assert.equal(result.outcome, 'observed');
  assert.equal(records[0].observedFill.quantity, 2);
  assert.equal(signals.length, 0);
});

test('paper mode holds a signal when the latest candle includes backfilled minutes', async () => {
  const { runner, signals } = setup('paper');
  runner.minuteBars = async () => minuteBars.map((bar, index) => index === 18 ? { ...bar, source: 'historical' } : bar);
  const result = await runner.tick();
  assert.equal(result.action, 'HOLD');
  assert.match(result.reason, /backfilled/);
  assert.equal(signals.length, 0);
});

test('observation captures fresh bid and ask alongside its trade estimate', async () => {
  const { runner, broker, records } = setup('observe');
  broker.quote = async () => ({ symbol: 'SPY', bid: '99.98', ask: '100.02',
    timestamp: new Date(start + 20 * 60000 + 3000).toISOString(), feed: 'iex' });
  runner.config.feed = 'iex';
  await runner.tick();
  assert.deepEqual(records[0].observedFill.quote, { bid: 99.98, ask: 100.02,
    timestamp: new Date(start + 20 * 60000 + 3000).toISOString() });
});
