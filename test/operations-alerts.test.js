import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOperationalAlerts } from '../src/operations/alerts.js';

const now = Date.parse('2026-12-21T15:00:00Z');
function context() {
  return { mode: 'paper', state: { enabled: false }, reconciled: true,
    lastReconciledAt: new Date(now - 10000).toISOString(), reconcileIntervalMs: 15000,
    streams: { market: 'subscribed', orders: 'subscribed' },
    clock: { open: true, timestamp: new Date(now).toISOString() },
    runner: { state: 'paper', values: { symbol: 'SPY', forceExit: '15:55' },
      recent: [], lastBarAt: '2026-12-21T14:55:00Z' },
    unresolved: [], orders: [], positions: [], ownedQuantity: 0, now };
}

test('operational checks stay clear when the account and streams are current', () => {
  const result = buildOperationalAlerts(context());
  assert.equal(result.status, 'clear');
  assert.deepEqual(result.alerts, []);
});

test('unknown intents and inventory disagreement take priority over stream warnings', () => {
  const input = context();
  input.unresolved = [{ client_id: 'sig-example', status: 'unknown' }];
  input.orders = [{ status: 'accepted', created_at: new Date(now - 6 * 60000).toISOString() }];
  input.positions = [{ symbol: 'SPY', qty: '1' }];
  input.streams.market = 'disconnected';
  const result = buildOperationalAlerts(input);
  assert.equal(result.status, 'critical');
  assert.deepEqual(result.alerts.map(item => item.id),
    ['unknown_orders', 'aged_orders', 'market_stream', 'runner_inventory']);
  input.clock.open = false;
  assert.equal(buildOperationalAlerts(input).alerts.some(item => item.id === 'market_stream'), false);
});

test('a runner-owned position past its exit time is surfaced without an order action', () => {
  const input = context();
  input.now = Date.parse('2026-12-21T21:01:00Z');
  input.lastReconciledAt = new Date(input.now - 10000).toISOString();
  input.positions = [{ symbol: 'SPY', qty: '1' }]; input.ownedQuantity = 1;
  const result = buildOperationalAlerts(input);
  assert.equal(result.alerts.find(item => item.id === 'runner_carry')?.severity, 'critical');
  assert.equal(result.alerts.some(item => item.id === 'runner_inventory'), false);
});

test('an early-close runner carry is surfaced after the calendar exit time', () => {
  const input = context();
  input.now = Date.parse('2026-12-21T18:01:00Z');
  input.lastReconciledAt = new Date(input.now - 10000).toISOString();
  input.positions = [{ symbol: 'SPY', qty: '1' }]; input.ownedQuantity = 1;
  input.sessionClose = '13:00';
  assert.equal(buildOperationalAlerts(input).alerts.find(item => item.id === 'runner_carry')?.severity, 'critical');
});

test('a failed broker clock read is visible instead of looking like a closed market', () => {
  const input = context(); input.clock = null; input.clockExpected = true;
  const result = buildOperationalAlerts(input);
  assert.equal(result.alerts.find(item => item.id === 'clock_unavailable')?.severity, 'warning');
});
