import { assertBroker, terminalStatuses } from '../broker/contract.js';
import { ControlledStrategy, validateSignal } from '../strategy/controlled.js';
import { decide, evaluateRisk } from './risk.js';
import { positionOwnership } from './ownership.js';
import { tradingDayStart } from '../time.js';
import { randomUUID } from 'node:crypto';
export class Engine {
  #tail = Promise.resolve();
  constructor({ broker, store, config, logger = console }) {
    this.broker = assertBroker(broker); this.store = store; this.config = config; this.logger = logger;
    this.strategy = new ControlledStrategy(); this.reconciled = false; this.lastReconciledAt = null; this.haltGeneration = 0;
  }
  // One queue also serializes controls, reconciliation and audit reads on the dedicated DB session.
  run(fn) { const result = this.#tail.then(fn); this.#tail = result.catch(() => {}); return result; }
  async error(kind, error, extra = {}) {
    this.logger.error({ event: kind, mode: this.config.mode, message: error.message, ...extra });
    await this.store.event(kind, { message: error.message, ...extra });
  }
  async initialize() { return this.run(() => this.reconcile()); }
  async reconcile() {
    this.reconciled = false;
    try {
      const [account, positions, open, today] = await Promise.all([this.broker.account(), this.broker.positions(), this.broker.orders(), this.broker.orders({ status: 'all', after: tradingDayStart() })]);
      if (today.length >= 500) throw new Error('Daily order history may be truncated; trade count cannot be established');
      const state = await this.store.state();
      if (state.accountId && state.accountId !== account.id) throw new Error('Broker account changed; use a new database or explicitly migrate account history');
      await this.store.setState({ accountId: account.id });
      for (const order of [...today, ...open]) await this.store.updateOrder(order);
      for (const row of await this.store.localOrders()) {
        if (row.status === 'not_submitted') continue;
        // Keep recent terminal orders eligible for late corrections; all unknown orders are always checked.
        if (terminalStatuses.has(row.status) && Date.now() - new Date(row.updated_at).getTime() > 86400000) continue;
        const order = await this.broker.getOrderByClientId(row.client_id);
        if (order) await this.store.updateOrder(order);
        else if (!terminalStatuses.has(row.status)) await this.store.markOrder(row.client_id, 'unknown', 'Not found at broker; no automatic resubmission');
      }
      // Overlap the checkpoint to tolerate delayed delivery; fill IDs enforce deduplication.
      const after = state.fillCheckpoint ? new Date(Date.parse(state.fillCheckpoint) - 86400000).toISOString() : undefined;
      let pageToken; let latest = state.fillCheckpoint;
      const seen = new Set();
      do {
        const page = await this.broker.fills({ after, pageToken });
        for (const fill of page.fills) {
          await this.store.fill(fill);
          if (!latest || Date.parse(fill.timestamp) > Date.parse(latest)) latest = fill.timestamp;
        }
        pageToken = page.nextPageToken;
        if (pageToken && seen.has(pageToken)) throw new Error('Broker fill pagination did not advance');
        seen.add(pageToken);
      } while (pageToken);
      await this.store.snapshot('account', account);
      await this.store.snapshot('positions', positions);
      if (latest) await this.store.setState({ fillCheckpoint: latest });
      this.reconciled = true;
      this.lastReconciledAt = new Date().toISOString();
      return { account, positions, openOrders: open };
    } catch (e) { await this.error('reconciliation_error', e); throw e; }
  }
  async controlled(input) {
    if (this.config.mode !== 'paper') throw new Error('Controlled signals are paper-only');
    return this.run(async () => {
      // Reject malformed input before a broker request, while keeping provenance generated internally.
      validateSignal({ ...input, id: input.id, strategyId: 'controlled-test', strategyVersion: '1.0.0',
        timestamp: input.timestamp ?? new Date().toISOString(), reason: input.reason ?? 'Explicit paper lifecycle test',
        orderType: input.orderType ?? 'market' });
      const existing = await this.store.signal(input.id);
      if (existing) {
        const p = existing.payload;
        if (p.symbol !== input.symbol || p.action !== input.action || p.qty !== input.qty || p.orderType !== (input.orderType ?? 'market') || p.limitPrice !== input.limitPrice) throw new Error('Signal ID already belongs to a different request');
        return { duplicate: true, signal: existing };
      }
      const [market, portfolio] = await Promise.all([this.broker.latest(input.symbol), this.broker.positions()]);
      const signal = this.strategy.evaluate({ market, portfolio }, input);
      return this.process(signal, market);
    });
  }
  async previewPaperOrder(input) {
    if (this.config.mode !== 'paper') throw new Error('Paper order preview is unavailable in live mode');
    return this.run(async () => {
      const draft = { ...input, id: randomUUID(), strategyId: 'controlled-test', strategyVersion: '1.0.0',
        timestamp: new Date().toISOString(), reason: input.reason ?? 'Paper order risk preview' };
      validateSignal(draft);
      const [market, positions, account, openOrders, clock] = await Promise.all([
        this.broker.latest(draft.symbol), this.broker.positions(), this.broker.account(), this.broker.orders(), this.broker.clock()]);
      if (market.symbol !== draft.symbol) throw new Error('Broker quote does not match the preview ticker');
      const signal = this.strategy.evaluate({ market, portfolio: positions }, draft);
      const decision = decide(signal, positions, market);
      if (decision.action !== 'order') throw new Error('Preview requires an order action');
      const risk = evaluateRisk({ signal, order: decision.order, market, account, positions, openOrders, clock,
        ownership: await positionOwnership({ signal, order: decision.order, positions, store: this.store }),
        state: await this.store.state(), tradesToday: await this.store.countToday(),
        unresolved: await this.store.unresolved(), config: this.config });
      return { checkedAt: new Date().toISOString(), symbol: draft.symbol, action: draft.action,
        quantity: decision.order.qty, orderType: draft.orderType, limitPrice: draft.limitPrice ?? null,
        market: { price: market.price, timestamp: market.timestamp }, risk,
        note: 'Preview only. Quotes, positions, and limits can change. Submission repeats the full broker reconciliation and risk checks.' };
    });
  }
  async process(signal, market) {
    validateSignal(signal);
    const existing = await this.store.signal(signal.id);
    if (existing) return { duplicate: true, signal: existing };
    await this.store.addSignal(signal);
    try {
      const context = await this.reconcile();
      const decision = decide(signal, context.positions, market);
      await this.store.decision(signal.id, decision);
      await this.store.market('decision_price', market);
      if (decision.action === 'hold') {
        await this.store.signalStatus(signal.id, 'held');
        return { signalId: signal.id, status: 'held' };
      }
      const risk = evaluateRisk({ signal, order: decision.order, market, ...context,
        ownership: await positionOwnership({ signal, order: decision.order, positions: context.positions, store: this.store }),
        clock: await this.broker.clock(), state: await this.store.state(),
        tradesToday: await this.store.countToday(), unresolved: await this.store.unresolved(), config: this.config });
      await this.store.risk(signal.id, { ...risk, context, market, limits: this.config.risk });
      if (!risk.approved) {
        await this.store.signalStatus(signal.id, 'risk_rejected');
        return { signalId: signal.id, status: 'risk_rejected', risk };
      }
      // COMMIT the intent before the network call: crashes cannot lose the client ID.
      await this.store.transaction(() => this.store.addIntent(signal, decision.order));
      if (this.entryHalt && !risk.reducing) {
        await this.store.markOrder(decision.order.clientId, 'not_submitted', 'Entry stop requested before submission');
        return { signalId: signal.id, status: 'not_submitted' };
      }
      let order;
      try { order = await this.broker.submit(decision.order); }
      catch (error) {
        // Even HTTP errors can leave ambiguous outcomes (e.g. duplicate IDs). Never auto-retry a write.
        await this.store.markOrder(decision.order.clientId, 'unknown', error.message);
        await this.error('submission_unknown', error, { signalId: signal.id, clientId: decision.order.clientId });
        try {
          const found = await this.broker.getOrderByClientId(decision.order.clientId);
          if (found) { await this.store.updateOrder(found); return { signalId: signal.id, status: found.status, order: found }; }
        } catch (lookupError) { await this.error('submission_lookup_failed', lookupError, { signalId: signal.id }); }
        return { signalId: signal.id, status: 'unknown', clientId: decision.order.clientId };
      }
      await this.store.updateOrder(order, 'submission');
      return { signalId: signal.id, status: order.status, order, risk };
    } catch (error) {
      // A persisted intent must never be relabeled as a safe-to-retry decision failure.
      const intent = (await this.store.localOrders()).find(o => o.signal_id === signal.id);
      if (!intent) await this.store.signalStatus(signal.id, 'error');
      await this.error('execution_error', error, { signalId: signal.id });
      throw error;
    }
  }
  control(action, value) {
    if (action === 'stop' || (action === 'kill-switch' && value)) { this.entryHalt = true; this.haltGeneration++; }
    const generation = this.haltGeneration;
    return this.run(async () => {
      if (action === 'start') {
        if (this.config.mode !== 'paper') throw new Error('Live start is unavailable in Phase 1');
        await this.reconcile();
        if ((await this.store.unresolved()).length) throw new Error('Unknown submissions require operator resolution');
        const currentState = await this.store.state();
        if (currentState.killSwitch) throw new Error('Clear the kill switch explicitly before starting');
        if (currentState.settingsPending) throw new Error('Restart with npm start to apply saved settings before enabling entries');
        if (generation !== this.haltGeneration) throw new Error('Stop requested while starting');
      }
      const patch = action === 'kill-switch' ? { killSwitch: value, ...(value ? { enabled: false } : {}) } : { enabled: action === 'start' };
      const state = await this.store.setState(patch);
      if (action === 'start' && generation === this.haltGeneration) this.entryHalt = false;
      await this.store.event('control', { action, ...patch });
      return state;
    });
  }
  cancel(id) {
    return this.run(async () => {
      const order = (await this.store.localOrders()).find(o => o.broker_id === id);
      if (!order) throw new Error('Order must be reconciled before cancellation');
      await this.store.event('cancel_requested', { brokerId: id });
      await this.broker.cancel(id);
      await this.reconcile();
      return { requested: true, brokerId: id };
    });
  }
}
