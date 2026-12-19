import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrate } from '../src/db/migrate.js';
import { Store } from '../src/db/store.js';
import { Engine } from '../src/engine/index.js';
import { ParameterRunner } from '../src/strategy/parameter-runner.js';
import { loadExecutionQuality } from '../src/reporting/execution-quality.js';
import { MockBroker, config, signal } from './helpers.js';
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to a local database whose name ends in _test');
const url = new URL(databaseUrl);
if (!['localhost', '127.0.0.1'].includes(url.hostname) || !url.pathname.endsWith('_test')) throw new Error('Database tests require localhost and a dedicated *_test database');
test('PostgreSQL migrations, executor exclusion, audit persistence and restart recovery', async t => {
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: databaseUrl }); await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  const connect = async () => { const c = new pg.Client({ connectionString: databaseUrl, options: `-c search_path=${schema}` }); await c.connect(); return c; };
  let client = await connect(); let store; let other;
  t.after(async () => {
    if (other) await other.end();
    if (store) await store.close(); else await client.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end();
  });
  await t.test('migrations apply once and are repeatable', async () => {
    await migrate(client); await migrate(client);
    assert.ok(Number((await client.query('SELECT count(*) FROM schema_migrations')).rows[0].count) >= 5);
    assert.equal((await client.query("SELECT count(*) FROM schema_migrations WHERE version='005_parameter_runner.sql'")).rows[0].count, '1');
    assert.equal((await client.query('SELECT active_mode FROM environment_selection WHERE id=1')).rows[0].active_mode, 'paper');
  });
  store = new Store(client, 'paper'); await store.acquire();
  await t.test('observation ledger persists a virtual round trip exactly once', async () => {
    const runner = new ParameterRunner({ store, broker: {}, engine: {}, config: {},
      acceptance: { current: async () => ({ verified: false }) } });
    const row = { version: 2, values: { symbol: 'SPY' } };
    const entry = { row, kind: 'deadline', barAt: '2026-12-18T15:00:00Z',
      decision: { action: 'BUY', reason: 'test' }, outcome: 'observed',
      observedFill: { at: '2026-12-18T15:00:02Z', price: 100, quantity: 2,
        quote: { bid: 99.9, ask: 100.2, timestamp: '2026-12-18T15:00:02Z' } } };
    await runner.record(entry); await runner.record(entry);
    assert.equal(Number((await runner.observationPosition(2)).quantity), 2);
    await runner.record({ row, kind: 'deadline', barAt: '2026-12-18T15:05:00Z',
      decision: { action: 'CLOSE_POSITION', reason: 'test' }, outcome: 'observed',
      observedFill: { at: '2026-12-18T15:05:02Z', price: 103, quantity: 2,
        quote: { bid: 102.8, ask: 103.1, timestamp: '2026-12-18T15:05:02Z' } } });
    const status = await runner.observationStatus(2);
    assert.equal(status.completed, 1);
    assert.equal(status.wins, 1);
    assert.equal(status.realizedPnl, 6);
    assert.equal(status.spreadPriced, 1);
    assert.equal(status.spreadPnl, 5.2);
    assert.equal(status.passiveHoldPnl, 6);
    assert.equal(status.open, null);
    assert.equal(status.trades.length, 1);
  });
  await t.test('observation history keeps settings snapshots and reports full closed-trade risk', async () => {
    const runner = new ParameterRunner({ store, broker: {}, engine: {},
      config: { mode: 'paper', symbols: ['SPY'], paperStrategyEnabled: false },
      acceptance: { current: async () => ({ verified: false }) } });
    const initial = await runner.row();
    assert.equal(initial.version, 1);
    const saved = await runner.configure({ state: 'observe', values: { ...initial.values, shortWindow: 4, longWindow: 12 } });
    assert.equal(saved.version, 2);
    const row = { version: 2, values: { symbol: 'SPY' } };
    await runner.record({ row, kind: 'bar', barAt: '2026-12-18T15:10:00Z',
      decision: { action: 'BUY', reason: 'test' }, outcome: 'observed',
      observedFill: { at: '2026-12-18T15:10:02Z', price: 100, quantity: 1 } });
    await runner.record({ row, kind: 'bar', barAt: '2026-12-18T15:15:00Z',
      decision: { action: 'CLOSE_POSITION', reason: 'test' }, outcome: 'observed',
      observedFill: { at: '2026-12-18T15:15:02Z', price: 98, quantity: 1 } });
    const versions = await runner.observationVersions();
    assert.deepEqual(versions.map(item => item.version), [2, 1]);
    assert.equal(versions[0].values.shortWindow, 4);
    assert.equal(versions[0].completed, 2);
    assert.equal(versions[0].realizedPnl, 4);
    const report = await runner.observationReport(2, { limit: 1, offset: 0 });
    assert.equal(report.summary.completed, 2);
    assert.equal(report.summary.winRatePct, 50);
    assert.equal(report.summary.averagePnl, 2);
    assert.equal(report.summary.profitFactor, 3);
    assert.equal(report.summary.maxDrawdownUsd, 2);
    assert.equal(report.summary.spreadPriced, 1);
    assert.equal(report.daily[0].day, '2026-12-18');
    assert.equal(report.activity.evaluations, 4);
    assert.equal(report.activity.buys, 2);
    assert.equal(report.activity.closes, 2);
    assert.equal(report.activity.paperSignals, 0);
    assert.equal(report.activity.reasons.length, 2);
    assert.equal(report.trades.length, 1);
    assert.equal(report.totalTrades, 2);
    assert.equal((await runner.observationReport(2, { limit: 1, offset: 1 })).trades.length, 1);
    const csv = await runner.observationCsv(2);
    assert.match(csv, /entry_bid,entry_ask/);
    assert.equal(csv.trim().split('\n').length, 3);
    assert.equal(await runner.observationReport(999), null);
    const third = await runner.configure({ state: 'observe', values: { ...saved.values, shortWindow: 5 } });
    await runner.record({ row: { version: third.version, values: { symbol: 'SPY' } },
      kind: 'bar', barAt: '2026-12-18T15:20:00Z',
      decision: { action: 'BUY', reason: 'test' }, outcome: 'observed',
      observedFill: { at: '2026-12-18T15:20:02Z', price: 101, quantity: 1 } });
    assert.equal(Number((await runner.observationPosition(third.version)).quantity), 1);
    await runner.configure({ state: 'off', values: third.values });
    assert.equal(await runner.observationPosition(third.version), null);
    const retired = await runner.observationReport(third.version);
    assert.equal(retired.summary.completed, 0);
    assert.equal(retired.summary.retired, 1);
    assert.equal(retired.totalTrades, 1);
    assert.match(retired.trades[0].retired_reason, /Settings version changed/);
    assert.match(await runner.observationCsv(third.version), /Settings version changed/);
  });
  await t.test('paper settings persist separately from runtime controls', async () => {
    await store.setState({ settings: { MAX_ORDER_VALUE: '250', SYMBOLS: 'QQQ,SPY' }, settingsPending: true, enabled: false });
    const saved = await store.state();
    assert.equal(saved.settings.MAX_ORDER_VALUE, '250');
    assert.equal(saved.settingsPending, true);
    await store.setState({ settingsPending: false });
    assert.equal((await store.state()).settings.SYMBOLS, 'QQQ,SPY');
  });
  await t.test('backtests preserve exact parameters and detailed results', async () => {
    const saved = await store.saveBacktest({ strategyId: 'nq5m-breakout', strategyVersion: '1.0.0',
      dataset: { rows: 10 }, parameters: { maPeriod: 16 },
      result: { baseline: { totalR: 2.5 }, trades: [{ r: 2.5 }] }, checksRequested: false });
    const summary = (await store.backtests())[0];
    assert.equal(summary.id, saved.id); assert.equal(summary.parameters.maPeriod, 16); assert.equal(summary.result.trades, undefined);
    const detail = await store.backtest(saved.id);
    assert.equal(detail.result.trades[0].r, 2.5);
  });
  await t.test('operational incidents persist, resolve and reopen as distinct episodes', async () => {
    const alert = { id: 'broker_stale', severity: 'critical', title: 'Broker reconciliation is stale',
      detail: 'Inspect the connection', section: 'risk' };
    const first = '2026-12-19T15:00:00Z';
    await store.recordOperationAlerts([alert], first);
    await store.recordOperationAlerts([alert], '2026-12-19T15:00:30Z');
    let incidents = await store.operationIncidents();
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].observations, 2);
    assert.equal(incidents[0].resolved_at, null);
    assert.equal((await store.pendingIncidentNotifications())[0].code, 'broker_stale');
    await store.markIncidentNotified(incidents[0].id, 'opened');
    await store.recordOperationAlerts([], '2026-12-19T15:01:00Z');
    incidents = await store.operationIncidents();
    assert.ok(incidents[0].resolved_at);
    assert.equal((await store.pendingIncidentNotifications())[0].id, incidents[0].id);
    await store.markIncidentNotified(incidents[0].id, 'resolved');
    assert.equal((await store.pendingIncidentNotifications()).length, 0);
    await store.recordOperationAlerts([alert], '2026-12-19T15:01:30Z');
    await store.recordOperationAlerts([], '2026-12-19T15:01:45Z');
    assert.equal((await store.pendingIncidentNotifications(5, '2026-12-19T15:02:00Z')).length, 0);
    assert.equal((await store.pendingIncidentNotifications(5, '2026-12-19T15:01:00Z')).length, 1);
    await store.recordOperationAlerts([alert], '2026-12-19T15:02:00Z');
    incidents = await store.operationIncidents();
    assert.equal(incidents.length, 3);
    assert.equal(incidents.filter(row => row.resolved_at === null).length, 1);
  });
  await t.test('second executor cannot acquire ownership', async () => {
    other = await connect(); const second = new Store(other, 'paper');
    await store.setState({ enabled: true });
    await assert.rejects(second.acquire(), /Another executor/); await second.close(); other = null;
    assert.equal((await store.state()).enabled, true);
  });
  const broker = new MockBroker(); let engine = new Engine({ store, broker, config: config(), logger: { error() {} } });
  const s = signal(); let result;
  await t.test('start, execute and persist complete audit trail', async () => {
    await engine.control('start'); result = await engine.controlled(s);
    assert.equal(result.status, 'accepted');
    assert.equal((await store.list('decisions')).length, 1); assert.equal((await store.list('risk_evaluations')).length, 1);
    assert.equal((await store.list('order_events')).length, 1); assert.equal((await store.list('signals'))[0].status, 'accepted');
  });
  await t.test('unchanged reconciliations do not duplicate order events; fills are unique', async () => {
    broker.activity = [{ id: 'fill-a', orderId: result.order.id, symbol: 'QQQ', side: 'buy', qty: '0.5', price: '500', timestamp: new Date().toISOString() }];
    await engine.initialize(); await engine.initialize();
    assert.equal((await store.list('fills')).length, 1); assert.equal((await store.list('order_events')).length, 1);
  });
  await t.test('execution report joins the saved decision price to broker fill activity', async () => {
    const report = await loadExecutionQuality(store);
    assert.equal(report.total, 1);
    assert.equal(report.summary.withFills, 1);
    assert.equal(report.summary.partial, 1);
    assert.equal(report.summary.withDecisionPrice, 1);
    assert.equal(report.orders[0].decisionPrice, '500');
    assert.equal(report.orders[0].filledQty, '0.5');
    assert.equal(report.orders[0].vwap, '500');
    assert.equal(report.orders[0].driftBps, 0);
  });
  await t.test('transaction rollback cannot leave a half-written signal', async () => {
    const id = randomUUID(); await assert.rejects(store.transaction(async () => { await store.addSignal({ ...s, id }); throw new Error('rollback'); }));
    assert.equal(await store.signal(id), undefined);
  });
  await t.test('restart preserves kill switch, stops trading and does not duplicate orders', async () => {
    await engine.control('kill-switch', true); await store.close(); store = null;
    client = await connect(); store = new Store(client, 'paper'); await store.acquire();
    engine = new Engine({ store, broker, config: config(), logger: { error() {} } }); await engine.initialize();
    assert.equal((await store.state()).killSwitch, true); assert.equal((await store.state()).enabled, false);
    assert.equal((await engine.controlled(s)).duplicate, true); assert.equal(broker.submissions, 1);
    assert.equal((await store.list('sessions')).length, 2);
  });
  await t.test('partial fill to complete fill and subsequent close persist', async () => {
    const o = broker.book.get(result.order.clientId); o.status = 'partially_filled'; o.filledQty = '0.5';
    await engine.initialize(); assert.equal((await store.list('orders'))[0].status, 'partially_filled');
    o.status = 'filled'; o.filledQty = '1'; broker.holdings = [{ symbol: 'QQQ', qty: '1', marketValue: '500' }];
    await engine.initialize(); const close = await engine.controlled(signal({ action: 'CLOSE_POSITION', qty: undefined }));
    assert.equal(close.status, 'accepted'); assert.equal(close.order.side, 'sell'); assert.equal((await store.list('orders')).length, 2);
  });
});
