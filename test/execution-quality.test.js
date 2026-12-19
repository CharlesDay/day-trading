import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExecutionQuality } from '../src/reporting/execution-quality.js';

const at = '2026-12-18T15:00:00Z';
const row = ({ id, side, qty, reference, fills = [], status = 'filled' }) => ({
  client_id: id, broker_id: `broker-${id}`, signal_id: `signal-${id}`, status,
  created_at: at, request: { symbol: 'QQQ', side, type: 'market', qty },
  signal: { strategyId: 'parameter-sma-intraday', strategyVersion: '1.1.0' },
  decision_market: reference == null ? null : { symbol: 'QQQ', price: reference, feed: 'iex', timestamp: at },
  fills: fills.map((fill, index) => ({ symbol: 'QQQ', side, qty: fill.qty, price: fill.price,
    timestamp: `2026-12-18T15:00:${String(index + 1).padStart(2, '0')}Z` })),
});

test('execution report weights partial fills and signs buy/sell price drift', () => {
  const report = buildExecutionQuality([
    row({ id: 'buy', side: 'buy', qty: '3', reference: '100', fills: [{ qty: '1', price: '100.10' }, { qty: '1', price: '100.30' }], status: 'partially_filled' }),
    row({ id: 'sell', side: 'sell', qty: '1', reference: '100', fills: [{ qty: '1', price: '99.90' }] }),
    row({ id: 'unpriced', side: 'buy', qty: '1', reference: null, fills: [{ qty: '1', price: '101' }] }),
    row({ id: 'unfilled', side: 'buy', qty: '1', reference: '100', fills: [], status: 'accepted' }),
  ], { total: 4, limit: 50 });
  assert.equal(report.summary.orders, 4);
  assert.equal(report.summary.withFills, 3);
  assert.equal(report.summary.partial, 1);
  assert.equal(report.summary.unfilled, 1);
  assert.equal(report.summary.withDecisionPrice, 2);
  assert.equal(report.orders[0].vwap, '100.2');
  assert.equal(report.orders[0].driftBps, 20);
  assert.equal(report.orders[0].driftUsd, 0.4);
  assert.equal(report.orders[1].driftBps, 10);
  assert.equal(report.orders[1].driftUsd, 0.1);
  assert.equal(report.summary.netAdverseUsd, 0.5);
  assert.equal(report.summary.notionalWeightedDriftBps, 16.67);
  assert.equal(report.orders[0].firstFillLatencyMs, 1000);
  assert.equal(report.orders[2].issues[0], 'Decision price is unavailable');
  assert.equal(report.summary.byStrategy[0].orders, 4);
});

test('favorable fills are negative drift and impossible fill data fails visibly', () => {
  const favorable = buildExecutionQuality([row({ id: 'sell', side: 'sell', qty: '1', reference: '100',
    fills: [{ qty: '1', price: '100.20' }] })]);
  assert.equal(favorable.orders[0].driftBps, -20);
  assert.equal(favorable.summary.favorableOrders, 1);
  const subCent = buildExecutionQuality([row({ id: 'small', side: 'buy', qty: '1', reference: '100',
    fills: [{ qty: '1', price: '100.004' }] })]);
  assert.equal(subCent.orders[0].driftUsd, 0);
  assert.equal(subCent.summary.notionalWeightedDriftBps, 0.4);
  assert.throws(() => buildExecutionQuality([row({ id: 'bad', side: 'buy', qty: '1', reference: '100',
    fills: [{ qty: '-1', price: '100' }] })]), /invalid fill/);
});
