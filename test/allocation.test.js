import test from 'node:test';
import assert from 'node:assert/strict';
import { buildJournal } from '../src/reporting/journal.js';
import { buildAllocation } from '../src/reporting/allocation.js';

const fill = (id, symbol, qty, extra = {}) => ({ id, symbol, side: 'buy', qty, price: '100',
  timestamp: '2026-12-18T15:00:00Z', ...extra });
const limits = { MAX_PORTFOLIO_EXPOSURE: 5000 };

test('allocation groups only reconciled open positions by recorded source', () => {
  const positions = [
    { symbol: 'SPY', qty: '2', marketValue: '210' },
    { symbol: 'QQQ', qty: '1', marketValue: '120' },
    { symbol: 'TSLA', qty: '1', marketValue: '95' },
    { symbol: 'MSFT', qty: '1', marketValue: null },
  ];
  const journal = buildJournal([
    fill('a', 'SPY', '2', { strategyId: 'parameter-runner', strategyVersion: '3' }),
    fill('b', 'QQQ', '1'),
    fill('c', 'TSLA', '2', { strategyId: 'news-trend-proposal', strategyVersion: '1' }),
  ], positions);
  const result = buildAllocation(positions, journal, limits);
  assert.equal(result.positions.find(row => row.symbol === 'SPY').source, 'parameter-runner@3');
  assert.equal(result.positions.find(row => row.symbol === 'QQQ').source, 'external');
  assert.equal(result.positions.find(row => row.symbol === 'TSLA').status, 'inventory_mismatch');
  assert.equal(result.positions.find(row => row.symbol === 'MSFT').source, 'unattributed');
  assert.equal(result.unresolvedCount, 2);
  assert.equal(result.knownValue, '425');
  assert.equal(result.heldExposure, null);
  assert.equal(result.remainingBeforeOrders, null);
  assert.equal(result.bySource.find(row => row.source === 'parameter-runner@3').marketValue, '210');
});

test('allocation reports held exposure against limit without implying order approval', () => {
  const positions = [{ symbol: 'SPY', qty: '1', marketValue: '-1250.50' }];
  const journal = buildJournal([fill('a', 'SPY', '1', { strategyId: 'controlled-test', strategyVersion: '1' })], positions);
  const result = buildAllocation(positions, journal, limits);
  assert.equal(result.heldExposure, '1250.5');
  assert.equal(result.utilizationPct, '25');
  assert.equal(result.remainingBeforeOrders, '3749.5');
  assert.equal(result.unresolvedCount, 0);
  assert.match(result.methodology, /Open buy orders/);
  const empty = buildAllocation([], buildJournal([]), limits);
  assert.equal(empty.heldExposure, '0');
  assert.equal(empty.remainingBeforeOrders, '5000');
});

test('mixed fill ownership is visible without assigning it to either strategy', () => {
  const positions = [{ symbol: 'QQQ', qty: '2', marketValue: '220' }];
  const journal = buildJournal([
    fill('a', 'QQQ', '1', { strategyId: 'parameter-runner', strategyVersion: '1' }),
    fill('b', 'QQQ', '1', { strategyId: 'controlled-test', strategyVersion: '1' }),
  ], positions);
  const result = buildAllocation(positions, journal, limits);
  assert.equal(result.positions[0].source, 'mixed');
  assert.equal(result.positions[0].status, 'mixed');
  assert.equal(result.bySource[0].marketValue, '220');
});
