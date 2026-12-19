import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRisk } from '../src/engine/risk.js';
import { config } from './helpers.js';
function context() {
  const timestamp = new Date().toISOString();
  return { signal: { timestamp }, order: { side: 'buy', symbol: 'QQQ', qty: '1', type: 'market' },
    market: { symbol: 'QQQ', price: '500', timestamp }, account: { status: 'ACTIVE', blocked: false, cash: '10000', equity: '10000', lastEquity: '10000', buyingPower: '20000' },
    positions: [], openOrders: [], clock: { open: true, timestamp }, state: { enabled: true, killSwitch: false }, tradesToday: 0, unresolved: [], config: config() };
}
for (const [name, patch] of Object.entries({
  cash: c => c.account.cash = '100', buyingPower: c => c.account.buyingPower = '100',
  dailyLoss: c => c.account.equity = '9899', trades: c => c.tradesToday = 10,
  exposure: c => c.positions = [{ symbol: 'SPY', qty: '10', marketValue: '4900' }],
  position: c => c.positions = [{ symbol: 'QQQ', qty: '4', marketValue: '2000' }],
  blockedAccount: c => c.account.blocked = true,
  futureData: c => c.market.timestamp = new Date(Date.now() + 60000).toISOString(),
  staleSignal: c => c.signal.timestamp = '2000-01-01T00:00:00Z',
  foreignSymbol: c => c.order.symbol = 'SPY',
  pendingOrder: c => c.openOrders = [{ symbol: 'QQQ', side: 'buy', qty: '1', filledQty: '0', limitPrice: '500' }],
  pendingOtherExposure: c => c.openOrders = [{ symbol: 'SPY', side: 'buy', qty: '10', filledQty: '0', limitPrice: '500' }],
})) test(`risk rejects ${name}`, () => { const c = context(); patch(c); assert.equal(evaluateRisk(c).approved, false); });
test('risk reduction is allowed when entry loss and frequency limits are exceeded', () => {
  const c = context(); c.positions = [{ symbol: 'QQQ', qty: '1', marketValue: '500' }]; c.order.side = 'sell';
  c.state = { enabled: false, killSwitch: true }; c.account.equity = '9800'; c.tradesToday = 20;
  assert.equal(evaluateRisk(c).approved, true);
});
test('risk reduction still respects market hours and open sell reservations', () => {
  const c = context(); c.positions = [{ symbol: 'QQQ', qty: '1', marketValue: '500' }]; c.order.side = 'sell';
  c.openOrders = [{ symbol: 'QQQ', side: 'sell', qty: '1', filledQty: '0' }]; assert.equal(evaluateRisk(c).approved, false);
});
test('external market orders with unknown valuation fail closed', () => {
  const c = context(); c.openOrders = [{ symbol: 'SPY', side: 'buy', qty: '1', filledQty: '0' }];
  assert.throws(() => evaluateRisk(c), /Cannot value/);
});
test('a buy into a held symbol fails closed without verified strategy ownership', () => {
  const c = context(); c.positions = [{ symbol: 'QQQ', qty: '1', marketValue: '500' }];
  const risk = evaluateRisk(c);
  assert.equal(risk.checks.find(check => check.name === 'strategy_position_ownership').passed, false);
});
