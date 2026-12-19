import { buildJournal } from './journal.js';
import { buildAllocation } from './allocation.js';
export function createDashboard({ store, engine, broker, config, streams }) {
  let clock = null; let quote = null; let checkedAt = 0; let marketError = null;
  return async () => {
    // Read-only broker context is cached to avoid polling the broker once per browser widget.
    if (config.key && Date.now() - checkedAt > 60000) {
      checkedAt = Date.now();
      const results = await Promise.allSettled([broker.clock(), broker.latest(config.symbols[0])]);
      clock = results[0].status === 'fulfilled' ? results[0].value : null;
      quote = results[1].status === 'fulfilled' ? results[1].value : null;
      marketError = results.some(r => r.status === 'rejected') ? 'Market context is temporarily unavailable.' : null;
    }
    const report = await store.dashboardData();
    const journal = buildJournal(report.fills, report.positions);
    const fresh = Boolean(engine.reconciled && engine.lastReconciledAt && Date.now() - Date.parse(engine.lastReconciledAt) < Math.max(60000, config.reconcileIntervalMs * 3));
    const state = await store.state();
    // Account IDs and credentials are not needed by the UI.
    const { accountId: _accountId, ...controls } = state;
    const { id: _id, ...account } = report.account ?? {};
    return { generatedAt: new Date().toISOString(), connected: fresh, credentialsConfigured: Boolean(config.key && config.secret),
      lastReconciledAt: engine.lastReconciledAt, state: controls, account: report.account ? account : null,
      positions: report.positions, accountHistory: report.accountHistory, orders: report.orders, signals: report.signals,
      events: report.events, risk: config.risk, tradesToday: await store.countToday(), symbols: config.symbols,
      streams: streams.status(), clock, quote, marketError, feed: config.feed,
      journal: { ...journal, trades: journal.trades.slice(0, 100), total: journal.trades.length },
      allocation: buildAllocation(report.positions, journal, config.risk),
      recentFills: report.fills.slice(-50).reverse() };
  };
}
