import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { terminalStatuses } from '../broker/contract.js';
export class Store {
  constructor(client, mode) { this.client = client; this.mode = mode; this.healthy = true; }
  async query(sql, values = []) { if (!this.healthy) throw new Error('Database executor connection lost'); return this.client.query(sql, values); }
  async acquire(prepare = async () => {}) {
    const { rows } = await this.query('SELECT pg_try_advisory_lock(19071802) AS acquired');
    if (!rows[0].acquired) throw new Error('Another executor owns this database');
    this.ownsLock = true;
    this.client.on('error', () => { this.healthy = false; });
    await prepare(this.client);
    await this.query("INSERT INTO runtime_state(mode,data) VALUES($1,$2) ON CONFLICT DO NOTHING", [this.mode, { enabled: false, killSwitch: false }]);
    await this.setState({ enabled: false });
    this.sessionId = randomUUID();
    await this.query('INSERT INTO sessions(id,mode) VALUES($1,$2)', [this.sessionId, this.mode]);
  }
  async transaction(fn) {
    await this.query('BEGIN');
    try { const result = await fn(); await this.query('COMMIT'); return result; }
    catch (e) { await this.query('ROLLBACK'); throw e; }
  }
  async state() { return (await this.query('SELECT data FROM runtime_state WHERE mode=$1', [this.mode])).rows[0].data; }
  async setState(patch) {
    return (await this.query('UPDATE runtime_state SET data=data || $2::jsonb WHERE mode=$1 RETURNING data', [this.mode, JSON.stringify(patch)])).rows[0].data;
  }
  async event(kind, data) { await this.query('INSERT INTO events(mode,kind,data) VALUES($1,$2,$3)', [this.mode, kind, JSON.stringify(data)]); }
  async signal(id) { return (await this.query('SELECT * FROM signals WHERE id=$1 AND mode=$2', [id, this.mode])).rows[0]; }
  async addSignal(signal) { await this.query('INSERT INTO signals(id,mode,payload,status) VALUES($1,$2,$3,$4)', [signal.id, this.mode, signal, 'received']); }
  async signalStatus(id, status) { await this.query('UPDATE signals SET status=$2 WHERE id=$1 AND mode=$3', [id, status, this.mode]); }
  async decision(id, data) { await this.query('INSERT INTO decisions(signal_id,data) VALUES($1,$2)', [id, data]); }
  async risk(id, data) { await this.query('INSERT INTO risk_evaluations(signal_id,data) VALUES($1,$2)', [id, data]); }
  async addIntent(signal, request) {
    await this.query('INSERT INTO orders(client_id,signal_id,mode,status,request) VALUES($1,$2,$3,$4,$5)', [request.clientId, signal.id, this.mode, 'submitting', request]);
    await this.signalStatus(signal.id, 'submitting');
  }
  async localOrders() { return (await this.query('SELECT * FROM orders WHERE mode=$1 ORDER BY created_at', [this.mode])).rows; }
  async unresolved() { return (await this.localOrders()).filter(o => ['submitting', 'unknown'].includes(o.status)); }
  async updateOrder(order, source = 'reconcile') {
    const existing = (await this.query('SELECT * FROM orders WHERE client_id=$1 AND mode=$2', [order.clientId, this.mode])).rows[0];
    if (!existing) {
      await this.query('INSERT INTO orders(client_id,mode,broker_id,status,request,broker_data) VALUES($1,$2,$3,$4,$5,$5)', [order.clientId, this.mode, order.id, order.status, order]);
    } else {
      if (isDeepStrictEqual(existing.broker_data, order)) return;
      // REST reconciliation is authoritative; stream events trigger REST refresh, never state regression.
      await this.query('UPDATE orders SET broker_id=$2,status=$3,broker_data=$4,updated_at=now() WHERE client_id=$1 AND mode=$5', [order.clientId, order.id, order.status, order, this.mode]);
      if (existing.signal_id) await this.signalStatus(existing.signal_id, order.status);
    }
    await this.query('INSERT INTO order_events(client_id,data) VALUES($1,$2)', [order.clientId, { source, order }]);
  }
  async markOrder(clientId, status, detail) {
    await this.query('UPDATE orders SET status=$2,updated_at=now() WHERE client_id=$1 AND mode=$3', [clientId, status, this.mode]);
    await this.query('UPDATE signals SET status=$2 WHERE id=(SELECT signal_id FROM orders WHERE client_id=$1 AND mode=$3)', [clientId, status, this.mode]);
    await this.query('INSERT INTO order_events(client_id,data) VALUES($1,$2)', [clientId, { status, detail }]);
  }
  async countToday() {
    return Number((await this.query("SELECT count(*) FROM orders WHERE mode=$1 AND COALESCE((broker_data->>'submittedAt')::timestamptz,created_at) >= (date_trunc('day', now() AT TIME ZONE 'America/New_York') AT TIME ZONE 'America/New_York')", [this.mode])).rows[0].count);
  }
  async fill(f) { await this.query('INSERT INTO fills(id,mode,broker_order_id,data) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [f.id, this.mode, f.orderId, f]); }
  async snapshot(kind, data) { await this.query('INSERT INTO snapshots(mode,kind,data) VALUES($1,$2,$3)', [this.mode, kind, JSON.stringify(data)]); }
  async market(kind, data) { await this.query('INSERT INTO market_data(mode,kind,data) VALUES($1,$2,$3)', [this.mode, kind, JSON.stringify(data)]); }
  async saveBacktest(run) {
    const id = randomUUID();
    return (await this.query(`INSERT INTO backtest_runs
      (id,mode,strategy_id,strategy_version,dataset,parameters,result,checks_requested)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,mode,strategy_id,strategy_version,dataset,parameters,result,checks_requested,created_at`,
    [id, this.mode, run.strategyId, run.strategyVersion, run.dataset, run.parameters, run.result, run.checksRequested])).rows[0];
  }
  async backtests(limit = 50, offset = 0, strategyId = null) {
    return (await this.query(`SELECT id,mode,strategy_id,strategy_version,dataset,parameters,
      result-'trades'-'curve' AS result,checks_requested,created_at
      FROM backtest_runs WHERE ($3::text IS NULL OR strategy_id=$3) ORDER BY created_at DESC LIMIT $1 OFFSET $2`, [limit, offset, strategyId])).rows;
  }
  async backtest(id) {
    return (await this.query('SELECT * FROM backtest_runs WHERE id=$1', [id])).rows[0];
  }
  async recordOperationAlerts(alerts, checkedAt) {
    const codes = alerts.map(alert => alert.id);
    await this.transaction(async () => {
      for (const alert of alerts) {
        await this.query(`INSERT INTO operation_incidents
          (mode,code,severity,title,detail,section,first_seen_at,last_seen_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$7)
          ON CONFLICT (mode,code) WHERE resolved_at IS NULL DO UPDATE SET
            severity=EXCLUDED.severity,title=EXCLUDED.title,detail=EXCLUDED.detail,
            section=EXCLUDED.section,last_seen_at=EXCLUDED.last_seen_at,
            observations=operation_incidents.observations+1`,
        [this.mode, alert.id, alert.severity, alert.title, alert.detail, alert.section, checkedAt]);
      }
      await this.query(`UPDATE operation_incidents SET resolved_at=$2,last_seen_at=$2
        WHERE mode=$1 AND resolved_at IS NULL AND NOT (code=ANY($3::text[]))`, [this.mode, checkedAt, codes]);
    });
  }
  async operationIncidents(limit = 30) {
    return (await this.query(`SELECT id,code,severity,title,detail,section,first_seen_at,last_seen_at,
      resolved_at,observations FROM operation_incidents WHERE mode=$1
      ORDER BY first_seen_at DESC,id DESC LIMIT $2`, [this.mode, limit])).rows;
  }
  async pendingIncidentNotifications(limit = 5, since = new Date(0).toISOString()) {
    return (await this.query(`SELECT id,code,severity,first_seen_at,resolved_at,opened_notified_at
      FROM operation_incidents WHERE mode=$1 AND severity='critical' AND
      (opened_notified_at IS NULL OR
       (resolved_at IS NOT NULL AND resolved_notified_at IS NULL))
      AND (resolved_at IS NULL OR opened_notified_at IS NOT NULL OR first_seen_at >= $3::timestamptz)
      ORDER BY first_seen_at ASC,id ASC LIMIT $2`, [this.mode, limit, since])).rows;
  }
  async markIncidentNotified(id, event) {
    if (!['opened', 'resolved'].includes(event)) throw new Error('Unknown incident notification event');
    const column = event === 'opened' ? 'opened_notified_at' : 'resolved_notified_at';
    await this.query(`UPDATE operation_incidents SET ${column}=now() WHERE id=$1 AND mode=$2 AND ${column} IS NULL`, [id, this.mode]);
  }
  async list(name, limit = 100, offset = 0) {
    const direct = new Set(['signals', 'orders', 'fills', 'snapshots', 'market_data', 'events', 'sessions']);
    const linked = new Set(['decisions', 'risk_evaluations', 'order_events']);
    if (!direct.has(name) && !linked.has(name)) throw new Error('Unknown audit collection');
    if (name === 'order_events') return (await this.query('SELECT e.* FROM order_events e JOIN orders o ON o.client_id=e.client_id WHERE o.mode=$1 ORDER BY e.id DESC LIMIT $2 OFFSET $3', [this.mode, limit, offset])).rows;
    if (linked.has(name)) return (await this.query(`SELECT d.* FROM ${name} d JOIN signals s ON s.id=d.signal_id WHERE s.mode=$1 ORDER BY d.id DESC LIMIT $2 OFFSET $3`, [this.mode, limit, offset])).rows;
    return (await this.query(`SELECT * FROM ${name} WHERE mode=$1 ORDER BY ${name === 'fills' ? 'id' : name === 'sessions' ? 'started_at' : 'created_at'} DESC LIMIT $2 OFFSET $3`, [this.mode, limit, offset])).rows;
  }
  async journalData() {
    return (await this.query(`SELECT f.data || jsonb_build_object('signalId',o.signal_id,
      'strategyId',s.payload->>'strategyId','strategyVersion',s.payload->>'strategyVersion') AS fill
      FROM fills f LEFT JOIN orders o ON o.broker_id=f.broker_order_id AND o.mode=f.mode
      LEFT JOIN signals s ON s.id=o.signal_id AND s.mode=f.mode
      WHERE f.mode=$1 ORDER BY (f.data->>'timestamp')::timestamptz,f.id`, [this.mode])).rows.map(r => r.fill);
  }
  async latestSnapshot(kind) {
    return (await this.query('SELECT data,created_at FROM snapshots WHERE mode=$1 AND kind=$2 ORDER BY created_at DESC,id DESC LIMIT 1', [this.mode, kind])).rows[0];
  }
  async dashboardData() {
    const account = await this.latestSnapshot('account');
    const positions = await this.latestSnapshot('positions');
    const history = (await this.query(`SELECT DISTINCT ON (date_trunc('minute',created_at)) created_at,data->>'equity' AS equity
      FROM snapshots WHERE mode=$1 AND kind='account' AND created_at > now()-interval '24 hours'
      ORDER BY date_trunc('minute',created_at) DESC,created_at DESC LIMIT 1440`, [this.mode])).rows.reverse();
    return { account: account?.data ?? null, positions: positions?.data ?? [],
      accountHistory: history.map(r => ({ timestamp: r.created_at, equity: r.equity })),
      fills: await this.journalData(), orders: await this.list('orders',100),
      signals: await this.list('signals',100), events: await this.list('events',30) };
  }
  async signalAudit(id) {
    const signal = await this.signal(id);
    if (!signal) return null;
    const decisions = (await this.query('SELECT * FROM decisions WHERE signal_id=$1 ORDER BY id',[id])).rows;
    const risks = (await this.query('SELECT * FROM risk_evaluations WHERE signal_id=$1 ORDER BY id',[id])).rows;
    const orders = (await this.query('SELECT * FROM orders WHERE signal_id=$1 AND mode=$2',[id,this.mode])).rows;
    const events = (await this.query('SELECT e.* FROM order_events e JOIN orders o ON o.client_id=e.client_id WHERE o.signal_id=$1 AND o.mode=$2 ORDER BY e.id',[id,this.mode])).rows;
    const fills = (await this.query('SELECT f.data FROM fills f JOIN orders o ON o.broker_id=f.broker_order_id AND o.mode=f.mode WHERE o.signal_id=$1 AND f.mode=$2',[id,this.mode])).rows.map(r=>r.data);
    return { signal, decisions, risks, orders, events, fills };
  }
  async close() {
    if (this.healthy && this.ownsLock && this.sessionId) {
      await this.setState({ enabled: false });
      await this.query('UPDATE sessions SET ended_at=now() WHERE id=$1', [this.sessionId]);
    }
    await this.client.end();
  }
}
export { terminalStatuses };
