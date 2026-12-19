import { createHash } from 'node:crypto';
import { completedFiveMinuteBars, evaluateRunner, marketTime, runnerDefaults, validateRunnerValues } from './parameter-rules.js';
import { tradingDayStart } from '../time.js';
import { createPaperAcceptance } from '../acceptance/paper.js';

export const runnerDescriptor = Object.freeze({ id: 'parameter-sma-intraday', version: '1.0.0', timeframe: '5Min' });
const STATES = new Set(['off', 'observe', 'paper']);

function signalId(key) {
  const bytes = createHash('sha256').update(key).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export class ParameterRunner {
  constructor({ engine, store, broker, config, acceptance = null, logger = console, now = () => Date.now() }) {
    Object.assign(this, { engine, store, broker, config, logger, now });
    this.acceptance = acceptance ?? createPaperAcceptance({ engine, store, broker, config });
  }
  async row() {
    const result = await this.store.query('SELECT * FROM parameter_runner WHERE mode=$1', ['paper']);
    if (result.rows[0]) return result.rows[0];
    return (await this.store.query(`INSERT INTO parameter_runner(mode,version,state,values)
      VALUES('paper',1,'off',$1) ON CONFLICT(mode) DO UPDATE SET mode=EXCLUDED.mode RETURNING *`, [runnerDefaults])).rows[0];
  }
  async ownedQuantity(symbol) {
    const result = await this.store.query(`SELECT COALESCE(sum(CASE WHEN f.data->>'side'='buy'
      THEN (f.data->>'qty')::numeric ELSE -(f.data->>'qty')::numeric END),0) AS qty
      FROM fills f JOIN orders o ON o.broker_id=f.broker_order_id AND o.mode=f.mode
      JOIN signals s ON s.id=o.signal_id AND s.mode=o.mode
      WHERE f.mode='paper' AND s.payload->>'strategyId'=$1 AND s.payload->>'symbol'=$2`, [runnerDescriptor.id, symbol]);
    return Number(result.rows[0].qty);
  }
  async status() {
    const row = await this.row();
    const paperAcceptance = await this.acceptance.current();
    const recent = await this.store.query(`SELECT id,version,kind,bar_at,action,reason,outcome,signal_id,detail,created_at
      FROM parameter_runner_evaluations WHERE mode='paper' ORDER BY created_at DESC,id DESC LIMIT 30`);
    return { descriptor: runnerDescriptor, state: row.state, version: row.version, values: row.values,
      lastBarAt: row.last_bar_at, updatedAt: row.updated_at, recent: recent.rows,
      symbolSubscribed: this.config.symbols.includes(row.values.symbol), paperStrategyEnabled: this.config.paperStrategyEnabled,
      paperAcceptance,
      tradingEnabled: (await this.store.state()).enabled };
  }
  async configure({ values, state }) {
    if (this.config.mode !== 'paper') throw new Error('The parameter runner can only use the paper environment');
    if (!STATES.has(state)) throw new Error('Choose off, observe, or paper');
    const validated = validateRunnerValues(values);
    if (state !== 'off' && !this.config.symbols.includes(validated.symbol)) throw new Error(`Add ${validated.symbol} to Allowed symbols, restart the app, then enable the runner`);
    if (state === 'paper' && !this.config.paperStrategyEnabled) throw new Error('Complete paper acceptance, set PAPER_STRATEGY_ENABLED=true in .env, and restart before paper execution');
    if (state === 'paper' && !(await this.acceptance.current()).verified) throw new Error('Complete and record the paper buy/close acceptance for this account before selecting paper mode');
    if (state === 'paper' && validated.maxNotionalUsd > this.config.risk.MAX_ORDER_VALUE) throw new Error('Order budget exceeds the active maximum order value');
    const prior = await this.row();
    const owned = await this.ownedQuantity(prior.values.symbol);
    if (owned > 0) throw new Error('Close the runner-owned position before saving runner settings or mode');
    if (state === 'paper' && prior.state !== 'paper') {
      if (!this.engine.reconciled) throw new Error('Wait for paper account reconciliation before enabling paper mode');
      const [positions, openOrders] = await Promise.all([this.broker.positions(), this.broker.orders({ status: 'open' })]);
      if (positions.some(p => p.symbol === validated.symbol && Number(p.qty) !== owned) || openOrders.some(o => o.symbol === validated.symbol)) {
        throw new Error('Resolve existing positions or open orders for this symbol before enabling paper mode');
      }
    }
    const updated = (await this.store.query(`UPDATE parameter_runner SET version=version+1,state=$1,values=$2,
      last_bar_at=$3,updated_at=now() WHERE mode='paper' RETURNING *`, [state, validated, new Date(this.now()).toISOString()])).rows[0];
    await this.store.event('parameter_runner_configured', { version: updated.version, state, values: validated });
    return { state: updated.state, version: updated.version, values: updated.values, updatedAt: updated.updated_at };
  }
  async minuteBars(symbol) {
    const result = await this.store.query(`SELECT data FROM market_data WHERE mode='paper' AND kind='bar'
      AND created_at > now()-interval '2 days' AND data->>'symbol'=$1
      AND data->>'feed'=$2 AND data->>'timeframe'='1Min'
      ORDER BY created_at DESC LIMIT 1200`, [symbol, this.config.feed]);
    return result.rows.map(row => row.data);
  }
  async record({ row, kind, barAt, decision, outcome, signal = null, detail = {} }) {
    await this.store.transaction(async () => {
      await this.store.query(`INSERT INTO parameter_runner_evaluations
        (mode,version,kind,bar_at,action,reason,outcome,signal_id,detail)
        VALUES('paper',$1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(mode,version,kind,bar_at) DO UPDATE SET
          action=EXCLUDED.action,reason=EXCLUDED.reason,outcome=EXCLUDED.outcome,
          signal_id=EXCLUDED.signal_id,detail=EXCLUDED.detail,created_at=now()
        WHERE parameter_runner_evaluations.kind='deadline'
          AND parameter_runner_evaluations.outcome='error'
          AND parameter_runner_evaluations.signal_id IS NULL`,
      [row.version, kind, barAt, decision.action, decision.reason, outcome, signal?.id ?? null, detail]);
      if (kind === 'bar') await this.store.query(`UPDATE parameter_runner SET last_bar_at=$1 WHERE mode='paper' AND version=$2
        AND (last_bar_at IS NULL OR last_bar_at < $1)`, [barAt, row.version]);
    });
  }
  async execute({ row, kind, barAt, decision, owned, positionQty }) {
    let outcome = row.state === 'observe' ? 'observed' : 'held';
    let signal = null;
    const detail = { ...decision.detail, ownedQuantity: owned, brokerQuantity: positionQty, values: row.values };
    if (decision.action !== 'HOLD' && row.state === 'paper') {
      try {
        if (decision.action === 'BUY' && !this.config.paperStrategyEnabled) {
          decision = { action: 'HOLD', reason: 'Paper strategy setting is disabled' };
          outcome = 'held';
        } else if (decision.action === 'BUY' && !(await this.acceptance.current()).verified) {
          decision = { action: 'HOLD', reason: 'Paper buy/close acceptance is not recorded for this account' };
          outcome = 'held';
        } else {
          const market = await this.broker.latest(row.values.symbol);
          const quantity = decision.action === 'BUY' ? Math.floor(row.values.maxNotionalUsd / (Number(market.price) * 1.02)) : undefined;
          if (decision.action === 'BUY' && (!Number.isSafeInteger(quantity) || quantity < 1)) {
            decision = { action: 'HOLD', reason: 'Order budget cannot buy one whole share at the latest price' };
            outcome = 'held';
          } else {
            signal = { id: signalId(`${runnerDescriptor.id}:${row.version}:${kind}:${barAt}:${decision.action}`),
              strategyId: runnerDescriptor.id, strategyVersion: runnerDescriptor.version, symbol: row.values.symbol,
              timestamp: new Date(this.now()).toISOString(), action: decision.action, qty: quantity,
              orderType: 'market', reason: decision.reason, confidence: null,
              metadata: { kind, barAt, configVersion: row.version, values: row.values, averages: decision.detail ?? null } };
            const result = await this.engine.process(signal, market);
            outcome = result.status ?? (result.duplicate ? 'duplicate' : 'processed');
            detail.result = { status: outcome, risk: result.risk?.checks ?? null };
          }
        }
      } catch (error) {
        outcome = 'error';
        detail.error = error.message;
        this.logger.error({ event: 'parameter_runner_error', message: error.message });
      }
    }
    await this.record({ row, kind, barAt, decision, outcome, signal, detail });
    return { action: decision.action, reason: decision.reason, outcome };
  }
  async tick() {
    if (this.config.mode !== 'paper') return;
    const row = await this.row();
    if (row.state === 'off' || !this.config.symbols.includes(row.values.symbol)) return;
    const timestamp = this.now();
    const local = marketTime(timestamp);
    if (local.minute < 570 || local.minute >= 960) return;
    if (!(await this.broker.clock()).open) return;
    const positions = await this.broker.positions();
    const positionQty = Number(positions.find(p => p.symbol === row.values.symbol)?.qty ?? 0);
    const owned = await this.ownedQuantity(row.values.symbol);
    const conflict = positionQty !== owned;
    if (owned > 0 && row.last_bar_at && marketTime(row.last_bar_at).day !== local.day) {
      const deadlineAt = new Date(Date.parse(tradingDayStart(new Date(timestamp))) + 570 * 60000).toISOString();
      const existing = await this.store.query(`SELECT outcome,signal_id FROM parameter_runner_evaluations WHERE mode='paper' AND version=$1 AND kind='deadline' AND bar_at=$2`, [row.version, deadlineAt]);
      if (!existing.rows.length || (existing.rows[0].outcome === 'error' && !existing.rows[0].signal_id)) {
        const decision = conflict ? { action: 'HOLD', reason: 'Carryover quantity differs from broker position; review before closing' }
          : { action: 'CLOSE_POSITION', reason: 'Unexpected overnight runner position: close at next market open' };
        return this.execute({ row, kind: 'deadline', barAt: deadlineAt, decision, owned, positionQty });
      }
    }
    const exitMinute = Number(row.values.forceExit.slice(0, 2)) * 60 + Number(row.values.forceExit.slice(3));
    if (local.minute >= exitMinute && owned > 0) {
      const deadlineAt = new Date(Date.parse(tradingDayStart(new Date(timestamp))) + exitMinute * 60000).toISOString();
      const existing = await this.store.query(`SELECT outcome,signal_id FROM parameter_runner_evaluations WHERE mode='paper' AND version=$1 AND kind='deadline' AND bar_at=$2`, [row.version, deadlineAt]);
      if (!existing.rows.length || (existing.rows[0].outcome === 'error' && !existing.rows[0].signal_id)) {
        const decision = conflict ? { action: 'HOLD', reason: 'Runner-owned quantity differs from broker position; review before closing' }
          : { action: 'CLOSE_POSITION', reason: 'Forced intraday exit' };
        return this.execute({ row, kind: 'deadline', barAt: deadlineAt, decision, owned, positionQty });
      }
    }
    if (local.minute >= exitMinute) return;
    const bars = completedFiveMinuteBars(await this.minuteBars(row.values.symbol), timestamp);
    const last = bars.at(-1);
    if (!last || Date.parse(last.timestamp) <= (row.last_bar_at ? Date.parse(row.last_bar_at) : 0)) return;
    let decision;
    if (timestamp - Date.parse(last.timestamp) > 90000) decision = { action: 'HOLD', reason: 'Completed candle is stale; skipped' };
    else if (conflict) decision = { action: 'HOLD', reason: 'Runner-owned quantity differs from broker position; review before trading' };
    else decision = evaluateRunner(bars, row.values, owned);
    return this.execute({ row, kind: 'bar', barAt: last.timestamp, decision, owned, positionQty });
  }
}
