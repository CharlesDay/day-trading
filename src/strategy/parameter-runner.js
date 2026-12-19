import { createHash } from 'node:crypto';
import { completedFiveMinuteBars, evaluateRunner, marketTime, runnerDefaults, validateRunnerValues } from './parameter-rules.js';
import { tradingDayStart } from '../time.js';
import { createPaperAcceptance } from '../acceptance/paper.js';
import { clockSessionClose, sessionExitMinute } from './runner-session.js';
import { liveCompletedCandle, recoverRunnerBars } from './runner-backfill.js';
import { listRunnerObservationVersions, runnerObservationReport, runnerObservationCsv } from './runner-observations.js';

export const runnerDescriptor = Object.freeze({ id: 'parameter-sma-intraday', version: '1.1.0', timeframe: '5Min' });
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
    this.recoveryCache = {};
    this.recoveryStatus = null;
  }
  async row() {
    const result = await this.store.query('SELECT * FROM parameter_runner WHERE mode=$1', ['paper']);
    if (result.rows[0]) return result.rows[0];
    return this.store.transaction(async () => {
      const row = (await this.store.query(`INSERT INTO parameter_runner(mode,version,state,values)
        VALUES('paper',1,'off',$1) ON CONFLICT(mode) DO UPDATE SET mode=EXCLUDED.mode RETURNING *`, [runnerDefaults])).rows[0];
      await this.store.query(`INSERT INTO parameter_runner_versions(mode,version,state,values,created_at)
        VALUES('paper',$1,$2,$3,$4) ON CONFLICT(mode,version) DO NOTHING`,
      [row.version, row.state, row.values, row.updated_at]);
      return row;
    });
  }
  async ownedQuantity(symbol) {
    const result = await this.store.query(`SELECT COALESCE(sum(CASE WHEN f.data->>'side'='buy'
      THEN (f.data->>'qty')::numeric ELSE -(f.data->>'qty')::numeric END),0) AS qty
      FROM fills f JOIN orders o ON o.broker_id=f.broker_order_id AND o.mode=f.mode
      JOIN signals s ON s.id=o.signal_id AND s.mode=o.mode
      WHERE f.mode='paper' AND s.payload->>'strategyId'=$1 AND s.payload->>'symbol'=$2`, [runnerDescriptor.id, symbol]);
    return Number(result.rows[0].qty);
  }
  async observationPosition(version) {
    const result = await this.store.query(`SELECT quantity,entry_price,entry_at,entry_bid,entry_ask FROM parameter_runner_observation_trades
      WHERE version=$1 AND exit_at IS NULL AND retired_at IS NULL ORDER BY id DESC LIMIT 1`, [version]);
    return result.rows[0] ?? null;
  }
  async observationStatus(version) {
    const result = await this.store.query(`SELECT id,symbol,entry_at,entry_price,entry_bid,entry_ask,quantity,
      exit_at,exit_price,exit_bid,exit_ask,pnl,spread_pnl,retired_at,retired_reason
      FROM parameter_runner_observation_trades WHERE version=$1 ORDER BY id DESC LIMIT 30`, [version]);
    const position = await this.observationPosition(version);
    const totals = await this.store.query(`SELECT count(*) FILTER (WHERE exit_at IS NOT NULL)::int AS completed,
      count(*) FILTER (WHERE pnl > 0)::int AS wins,
      count(*) FILTER (WHERE pnl < 0)::int AS losses,
      COALESCE(sum(pnl),0) AS realized_pnl,
      count(*) FILTER (WHERE spread_pnl IS NOT NULL)::int AS spread_priced,
      COALESCE(sum(spread_pnl),0) AS spread_pnl
      FROM parameter_runner_observation_trades WHERE version=$1`, [version]);
    const firstTrade = await this.store.query(`SELECT entry_price,quantity FROM
      parameter_runner_observation_trades WHERE version=$1 AND exit_at IS NOT NULL
      ORDER BY entry_at ASC,id ASC LIMIT 1`, [version]);
    const lastTrade = await this.store.query(`SELECT exit_price FROM
      parameter_runner_observation_trades WHERE version=$1 AND exit_at IS NOT NULL
      ORDER BY exit_at DESC,id DESC LIMIT 1`, [version]);
    const total = totals.rows[0];
    const first = firstTrade.rows[0], last = lastTrade.rows[0];
    return { version, open: position,
      completed: Number(total.completed), wins: Number(total.wins), losses: Number(total.losses),
      realizedPnl: Number(total.realized_pnl), spreadPriced: Number(total.spread_priced),
      spreadPnl: Number(total.spread_pnl),
      passiveHoldPnl: first && last ? Math.round((Number(last.exit_price) - Number(first.entry_price)) * Number(first.quantity) * 100) / 100 : null,
      trades: result.rows };
  }
  observationVersions(limit = 20) { return listRunnerObservationVersions(this.store, limit); }
  observationReport(version, pagination = {}) { return runnerObservationReport(this.store, version, pagination); }
  observationCsv(version) { return runnerObservationCsv(this.store, version); }
  async status() {
    const row = await this.row();
    const paperAcceptance = await this.acceptance.current();
    const recent = await this.store.query(`SELECT id,version,kind,bar_at,action,reason,outcome,signal_id,detail,created_at
      FROM parameter_runner_evaluations WHERE mode='paper' ORDER BY created_at DESC,id DESC LIMIT 30`);
    return { descriptor: runnerDescriptor, state: row.state, version: row.version, values: row.values,
      lastBarAt: row.last_bar_at, updatedAt: row.updated_at, recent: recent.rows,
      symbolSubscribed: this.config.symbols.includes(row.values.symbol), paperStrategyEnabled: this.config.paperStrategyEnabled,
      paperAcceptance, observation: await this.observationStatus(row.version), dataRecovery: this.recoveryStatus,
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
    const updated = await this.store.transaction(async () => {
      await this.store.query(`UPDATE parameter_runner_observation_trades
        SET retired_at=$2,retired_reason='Settings version changed'
        WHERE version=$1 AND exit_at IS NULL AND retired_at IS NULL`,
      [prior.version, new Date(this.now()).toISOString()]);
      const next = (await this.store.query(`UPDATE parameter_runner SET version=version+1,state=$1,values=$2,
        last_bar_at=$3,updated_at=now() WHERE mode='paper' RETURNING *`, [state, validated, new Date(this.now()).toISOString()])).rows[0];
      await this.store.query(`INSERT INTO parameter_runner_versions(mode,version,state,values,created_at)
        VALUES('paper',$1,$2,$3,$4)`, [next.version, next.state, next.values, next.updated_at]);
      await this.store.event('parameter_runner_configured', { version: next.version, state, values: validated });
      return next;
    });
    return { state: updated.state, version: updated.version, values: updated.values, updatedAt: updated.updated_at };
  }
  async minuteBars(symbol, now = this.now()) {
    const result = await this.store.query(`SELECT data FROM market_data WHERE mode='paper' AND kind='bar'
      AND created_at > now()-interval '2 days' AND data->>'symbol'=$1
      AND data->>'feed'=$2 AND data->>'timeframe'='1Min'
      ORDER BY created_at DESC LIMIT 1200`, [symbol, this.config.feed]);
    const recovered = await recoverRunnerBars({ stored: result.rows.map(row => row.data), broker: this.broker,
      symbol, feed: this.config.feed, now, cache: this.recoveryCache });
    this.recoveryStatus = recovered.status;
    return recovered.bars;
  }
  async record({ row, kind, barAt, decision, outcome, signal = null, detail = {}, observedFill = null }) {
    await this.store.transaction(async () => {
      const inserted = await this.store.query(`INSERT INTO parameter_runner_evaluations
        (mode,version,kind,bar_at,action,reason,outcome,signal_id,detail)
        VALUES('paper',$1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(mode,version,kind,bar_at) DO UPDATE SET
          action=EXCLUDED.action,reason=EXCLUDED.reason,outcome=EXCLUDED.outcome,
          signal_id=EXCLUDED.signal_id,detail=EXCLUDED.detail,created_at=now()
        WHERE parameter_runner_evaluations.kind='deadline'
          AND parameter_runner_evaluations.outcome='error'
          AND parameter_runner_evaluations.signal_id IS NULL RETURNING id`,
      [row.version, kind, barAt, decision.action, decision.reason, outcome, signal?.id ?? null, detail]);
      if (inserted.rows[0] && observedFill) {
        const id = inserted.rows[0].id;
        if (decision.action === 'BUY') {
          await this.store.query(`INSERT INTO parameter_runner_observation_trades
            (version,symbol,entry_at,entry_price,quantity,entry_evaluation_id,entry_bid,entry_ask,entry_quote_at)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [row.version, row.values.symbol, observedFill.at, observedFill.price, observedFill.quantity, id,
            observedFill.quote?.bid ?? null, observedFill.quote?.ask ?? null, observedFill.quote?.timestamp ?? null]);
        } else if (decision.action === 'CLOSE_POSITION') {
          const closed = await this.store.query(`UPDATE parameter_runner_observation_trades SET
            exit_at=$1,exit_price=$2,pnl=($2-entry_price)*quantity,exit_evaluation_id=$3,
            exit_bid=$5,exit_ask=$6,exit_quote_at=$7,
            spread_pnl=CASE WHEN entry_ask IS NOT NULL AND $5::numeric IS NOT NULL
              THEN ($5::numeric-entry_ask)*quantity ELSE NULL END
            WHERE version=$4 AND exit_at IS NULL AND retired_at IS NULL RETURNING id`,
          [observedFill.at, observedFill.price, id, row.version,
            observedFill.quote?.bid ?? null, observedFill.quote?.ask ?? null, observedFill.quote?.timestamp ?? null]);
          if (closed.rows.length !== 1) throw new Error('Observation position could not be closed consistently');
        }
      }
      if (kind === 'bar') await this.store.query(`UPDATE parameter_runner SET last_bar_at=$1 WHERE mode='paper' AND version=$2
        AND (last_bar_at IS NULL OR last_bar_at < $1)`, [barAt, row.version]);
    });
  }
  async execute({ row, kind, barAt, decision, owned, positionQty }) {
    let outcome = row.state === 'observe' ? 'observed' : 'held';
    let signal = null;
    const detail = { ...decision.detail, ownedQuantity: owned, brokerQuantity: positionQty, values: row.values };
    let observedFill = null;
    if (decision.action !== 'HOLD' && row.state === 'observe') {
      try {
        const market = await this.broker.latest(row.values.symbol);
        const price = Number(market.price);
        const age = this.now() - Date.parse(market.timestamp);
        if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(age) || age < -5000 || age > 90000) {
          throw new Error('Latest price is invalid or stale for observation');
        }
        let quote = null;
        try {
          const current = await this.broker.quote(row.values.symbol);
          const bid = Number(current.bid), ask = Number(current.ask);
          const quoteAge = this.now() - Date.parse(current.timestamp);
          if (bid > 0 && ask >= bid && Number.isFinite(ask) && Number.isFinite(quoteAge) &&
            quoteAge >= -5000 && quoteAge <= 90000 && current.feed === this.config.feed) {
            quote = { bid, ask, timestamp: current.timestamp };
          }
        } catch { /* Keep the trade estimate, but omit spread-aware P&L. */ }
        if (!quote) detail.quoteUnavailable = 'Fresh bid/ask unavailable; spread-aware result omitted';
        const quantity = decision.action === 'BUY' ? Math.floor(row.values.maxNotionalUsd / ((quote?.ask ?? price) * 1.02)) : owned;
        if (!Number.isSafeInteger(quantity) || quantity < 1) {
          decision = { action: 'HOLD', reason: 'Observation budget cannot buy one whole share at the latest price' };
          outcome = 'held';
        } else {
          observedFill = { at: new Date(this.now()).toISOString(), price, quantity, quote };
          detail.observedFill = observedFill;
        }
      } catch (error) {
        outcome = 'error'; detail.error = error.message;
        this.logger.error({ event: 'parameter_runner_observation_error', message: error.message });
      }
    }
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
    await this.record({ row, kind, barAt, decision, outcome, signal, detail, observedFill });
    return { action: decision.action, reason: decision.reason, outcome };
  }
  async tick() {
    if (this.config.mode !== 'paper') return;
    const row = await this.row();
    if (row.state === 'off' || !this.config.symbols.includes(row.values.symbol)) return;
    const timestamp = this.now();
    const local = marketTime(timestamp);
    if (local.minute < 570 || local.minute >= 960) return;
    const clock = await this.broker.clock();
    if (!clock.open) return;
    const closeMinute = clockSessionClose(clock, local.day, marketTime);
    const exitMinute = sessionExitMinute(row.values, closeMinute);
    const shadow = row.state === 'observe' ? await this.observationPosition(row.version) : null;
    const owned = row.state === 'observe' ? Number(shadow?.quantity ?? 0) : await this.ownedQuantity(row.values.symbol);
    const positions = row.state === 'paper' ? await this.broker.positions() : [];
    const positionQty = row.state === 'observe' ? owned : Number(positions.find(p => p.symbol === row.values.symbol)?.qty ?? 0);
    const conflict = row.state === 'paper' && positionQty !== owned;
    if (owned > 0 && row.last_bar_at && marketTime(row.last_bar_at).day !== local.day) {
      const deadlineAt = new Date(Date.parse(tradingDayStart(new Date(timestamp))) + 570 * 60000).toISOString();
      const existing = await this.store.query(`SELECT outcome,signal_id FROM parameter_runner_evaluations WHERE mode='paper' AND version=$1 AND kind='deadline' AND bar_at=$2`, [row.version, deadlineAt]);
      if (!existing.rows.length || (existing.rows[0].outcome === 'error' && !existing.rows[0].signal_id)) {
        const decision = conflict ? { action: 'HOLD', reason: 'Carryover quantity differs from broker position; review before closing' }
          : { action: 'CLOSE_POSITION', reason: 'Unexpected overnight runner position: close at next market open' };
        return this.execute({ row, kind: 'deadline', barAt: deadlineAt, decision, owned, positionQty });
      }
    }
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
    const rawBars = await this.minuteBars(row.values.symbol, timestamp);
    const bars = completedFiveMinuteBars(rawBars, timestamp);
    const last = bars.at(-1);
    if (!last || Date.parse(last.timestamp) <= (row.last_bar_at ? Date.parse(row.last_bar_at) : 0)) return;
    let decision;
    if (timestamp - Date.parse(last.timestamp) > 90000) decision = { action: 'HOLD', reason: 'Completed candle is stale; skipped' };
    else if (conflict) decision = { action: 'HOLD', reason: 'Runner-owned quantity differs from broker position; review before trading' };
    else if (row.state === 'paper' && !liveCompletedCandle(last, rawBars.filter(bar => bar.source === 'stream'))) {
      decision = { action: 'HOLD', reason: 'Latest candle was backfilled or stream bars are incomplete; paper entry held' };
    }
    else decision = evaluateRunner(bars, row.values, owned);
    if (decision.action === 'BUY' && marketTime(last.timestamp).minute >= exitMinute) {
      decision = { action: 'HOLD', reason: 'Entry is too close to the session exit' };
    }
    return this.execute({ row, kind: 'bar', barAt: last.timestamp, decision, owned, positionQty });
  }
}
