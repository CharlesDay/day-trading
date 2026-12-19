import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, signal } from './helpers.js';
import { Engine } from '../src/engine/index.js';
import { ControlledStrategy } from '../src/strategy/controlled.js';
test('controlled strategy creates normalized signals without broker access', () => {
  const s = new ControlledStrategy().evaluate({ market: { symbol: 'QQQ', timestamp: new Date().toISOString() }, portfolio: [] }, signal());
  assert.equal(s.strategyId, 'controlled-test'); assert.equal(s.action, 'BUY'); assert.equal(s.confidence, null);
});
test('paper risk preview reads current checks without persisting or submitting an order', async () => {
  const f = fixture();
  const input = { symbol: 'QQQ', action: 'BUY', qty: 1, orderType: 'limit', limitPrice: '500.00', reason: 'Review only' };
  const preview = await f.engine.previewPaperOrder(input);
  assert.equal(preview.risk.approved, true);
  assert.equal(preview.risk.estimatedValue, '500');
  assert.equal(f.broker.submissions, 0);
  assert.equal(f.store.signals.size, 0); assert.equal(f.store.orders.size, 0); assert.equal(f.store.events.length, 0);
  f.broker.isOpen = false;
  const closed = await f.engine.previewPaperOrder(input);
  assert.equal(closed.risk.approved, false);
  assert.equal(closed.risk.checks.find(check => check.name === 'market_hours').passed, false);
  assert.equal(f.broker.submissions, 0);
});
test('signal -> decision -> risk -> committed intent -> broker order', async () => {
  const f = fixture(); const result = await f.engine.controlled(signal());
  assert.equal(result.status, 'accepted'); assert.equal(f.broker.submissions, 1);
  assert.equal(f.store.decisions.length, 1); assert.equal(f.store.risks[0].data.approved, true);
  assert.equal((await f.store.localOrders())[0].status, 'accepted');
});
test('an existing position only accepts buys from its recorded strategy version', async () => {
  const make = async (owner = 'parameter-runner', brokerQty = '1') => {
    const f = fixture();
    f.broker.holdings = [{ symbol: 'QQQ', qty: brokerQty, marketValue: String(500 * Number(brokerQty)) }];
    if (owner) await f.store.fill({ id: 'existing-fill', symbol: 'QQQ', side: 'buy', qty: '1', price: '500',
      timestamp: new Date(Date.now() - 60000).toISOString(), strategyId: owner, strategyVersion: '1.0.0' });
    return f;
  };
  const different = await make();
  const denied = await different.engine.controlled(signal());
  assert.equal(denied.status, 'risk_rejected');
  assert.equal(denied.risk.checks.find(check => check.name === 'strategy_position_ownership').passed, false);
  assert.equal(different.broker.submissions, 0);
  const preview = await different.engine.previewPaperOrder({ symbol: 'QQQ', action: 'BUY', qty: 1, orderType: 'market' });
  assert.equal(preview.risk.checks.find(check => check.name === 'strategy_position_ownership').passed, false);

  const same = await make('controlled-test');
  assert.equal((await same.engine.controlled(signal())).status, 'accepted');
  assert.equal(same.broker.submissions, 1);

  for (const [owner, qty] of [[null, '1'], ['controlled-test', '2']]) {
    const f = await make(owner, qty);
    const result = await f.engine.controlled(signal());
    assert.equal(result.status, 'risk_rejected');
    assert.equal(result.risk.checks.find(check => check.name === 'strategy_position_ownership').passed, false);
    assert.equal(f.broker.submissions, 0);
  }
});
test('concurrent duplicate requests submit exactly once', async () => {
  const f = fixture(); const s = signal(); const results = await Promise.all(Array.from({ length: 8 }, () => f.engine.controlled(s)));
  assert.equal(f.broker.submissions, 1); assert.equal(results.filter(r => r.duplicate).length, 7);
  await assert.rejects(f.engine.controlled({ ...s, qty: 2 }), /different request/);
});
test('unknown outcome is looked up, never resubmitted, and recovered across restart', async () => {
  const f = fixture(); f.broker.submitMode = 'timeout_after'; const s = signal();
  const result = await f.engine.controlled(s); assert.equal(result.status, 'accepted');
  const restarted = new Engine({ ...f, logger: { error() {} } });
  await restarted.initialize(); await restarted.controlled(s);
  assert.equal(f.broker.submissions, 1);
});
test('unresolved 404 quarantines submission and blocks new exposure', async () => {
  const f = fixture(); f.broker.submitMode = 'timeout_before';
  assert.equal((await f.engine.controlled(signal())).status, 'unknown');
  f.broker.submitMode = 'accepted';
  assert.equal((await f.engine.controlled(signal())).status, 'risk_rejected');
  await assert.rejects(f.engine.control('start'), /Unknown submissions/);
  assert.equal(f.broker.submissions, 1);
});
test('reconciliation recovers a committed intent after crash before response persistence', async () => {
  const f = fixture(); const s = signal();
  await f.engine.controlled(s);
  const o = (await f.store.localOrders())[0]; o.status = 'submitting'; o.broker_data = null;
  await f.engine.initialize(); assert.equal(o.status, 'accepted'); assert.equal(f.broker.submissions, 1);
});
test('partial fills, terminal fill, activities and positions reconcile idempotently', async () => {
  const f = fixture(); const r = await f.engine.controlled(signal()); const o = f.broker.book.get(r.order.clientId);
  o.status = 'partially_filled'; o.filledQty = '0.5';
  f.broker.activity = [{ id: 'fill1', orderId: o.id, qty: '0.5', price: '500', timestamp: new Date().toISOString() }];
  await f.engine.initialize(); assert.equal((await f.store.localOrders())[0].status, 'partially_filled');
  o.status = 'filled'; o.filledQty = '1'; f.broker.holdings = [{ symbol: 'QQQ', qty: '1', marketValue: '500' }];
  await f.engine.initialize(); await f.engine.initialize();
  assert.equal(f.store.fills.size, 1); assert.equal((await f.store.localOrders())[0].status, 'filled');
  assert.equal(f.store.snapshots.at(-1).data[0].qty, '1');
});
test('broker rejection is persisted', async () => {
  const f = fixture(); f.broker.submitMode = 'rejected';
  assert.equal((await f.engine.controlled(signal())).status, 'rejected');
  assert.equal((await f.store.localOrders())[0].status, 'rejected');
});
test('kill switch blocks entries but permits a risk-checked close', async () => {
  const f = fixture(); await f.engine.control('kill-switch', true);
  assert.equal((await f.engine.controlled(signal())).status, 'risk_rejected');
  f.broker.holdings = [{ symbol: 'QQQ', qty: '1', marketValue: '500' }];
  assert.equal((await f.engine.controlled(signal({ action: 'CLOSE_POSITION', qty: undefined }))).status, 'accepted');
  assert.equal((await f.store.localOrders())[0].request.side, 'sell');
});
test('stop blocks entry; clearing kill switch does not restart', async () => {
  const f = fixture(); await f.engine.control('kill-switch', true); await f.engine.control('kill-switch', false);
  assert.equal((await f.store.state()).enabled, false);
  assert.equal((await f.engine.controlled(signal())).status, 'risk_rejected');
});
test('stale prices and closed markets fail closed', async () => {
  for (const scenario of ['stale', 'closed']) {
    const f = fixture(); if (scenario === 'stale') f.broker.priceTime = () => '2000-01-01T00:00:00Z'; else f.broker.isOpen = false;
    assert.equal((await f.engine.controlled(signal())).status, 'risk_rejected'); assert.equal(f.broker.submissions, 0);
  }
});
test('oversized orders and oversells are rejected', async () => {
  for (const input of [signal({ qty: 5 }), signal({ action: 'SELL' })]) {
    const f = fixture(); assert.equal((await f.engine.controlled(input)).status, 'risk_rejected'); assert.equal(f.broker.submissions, 0);
  }
});
test('market-data failure submits nothing; account switch stops reconciliation', async () => {
  const f = fixture(); f.broker.latest = async () => { throw new Error('offline'); };
  await assert.rejects(f.engine.controlled(signal()), /offline/); assert.equal(f.broker.submissions, 0);
  await f.store.setState({ accountId: 'other' }); await assert.rejects(f.engine.initialize(), /account changed/);
});
test('hold generates a recorded decision and no order', async () => {
  const f = fixture(); assert.equal((await f.engine.controlled(signal({ action: 'HOLD' }))).status, 'held'); assert.equal(f.broker.submissions, 0);
});
test('cancel is separate from kill switch and reconciles broker state', async () => {
  const f = fixture(); const r = await f.engine.controlled(signal());
  await f.engine.control('kill-switch', true); assert.equal(f.broker.book.get(r.order.clientId).status, 'accepted');
  await f.engine.cancel(r.order.id); assert.equal((await f.store.localOrders())[0].status, 'canceled');
});
test('no paper generator or start control is available in live mode', async () => {
  const f = fixture(); f.engine.config = { ...f.config, mode: 'live' };
  await assert.rejects(f.engine.controlled(signal()), /paper-only/); await assert.rejects(f.engine.control('start'), /unavailable/);
});
test('kill request while intent is committing prevents the subsequent network submission', async () => {
  const f = fixture(); const original = f.store.addIntent.bind(f.store); let kill;
  f.store.addIntent = async (...args) => { await original(...args); kill = f.engine.control('kill-switch', true); };
  const result = await f.engine.controlled(signal()); await kill;
  assert.equal(result.status, 'not_submitted'); assert.equal(f.broker.submissions, 0);
});
test('a start already in progress cannot clear a newer emergency stop', async () => {
  const f = fixture(); const account = f.broker.account.bind(f.broker); let stop;
  f.broker.account = async () => { stop ??= f.engine.control('kill-switch', true); return account(); };
  await assert.rejects(f.engine.control('start'), /Stop requested/); await stop;
  assert.equal(f.engine.entryHalt, true); assert.equal((await f.store.state()).enabled, false);
});
test('paper entries cannot restart while edited settings are pending', async () => {
  const f = fixture(); await f.store.setState({ settingsPending: true, enabled: false });
  await assert.rejects(f.engine.control('start'), /Restart with npm start/);
  assert.equal((await f.store.state()).enabled, false);
});
