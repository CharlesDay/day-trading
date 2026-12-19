import { buildOperationalAlerts } from './alerts.js';

export function createOperationalMonitor({ engine, store, broker, runner, config, streams }) {
  return {
    async snapshot() {
      return engine.run(async () => {
        const [orders, positions, runnerStatus] = await Promise.all([
          store.localOrders(), store.latestSnapshot('positions'),
          runner ? runner.status() : Promise.resolve(null),
        ]);
        let clock = null;
        if (config.key) { try { clock = await broker.clock(); } catch { /* The stale-broker alert remains visible. */ } }
        const ownedQuantity = config.mode === 'paper' && runnerStatus?.values?.symbol && runner?.ownedQuantity ?
          await runner.ownedQuantity(runnerStatus.values.symbol) : null;
        return buildOperationalAlerts({ mode: config.mode, reconciled: engine.reconciled,
          lastReconciledAt: engine.lastReconciledAt, reconcileIntervalMs: config.reconcileIntervalMs,
          streams: streams.status(), clock, clockExpected: Boolean(config.key), runner: runnerStatus,
          unresolved: orders.filter(order => ['unknown', 'submitting'].includes(order.status)),
          orders, positions: positions?.data ?? [], ownedQuantity });
      });
    },
    async tick() {
      const result = await this.snapshot();
      await engine.run(() => store.recordOperationAlerts(result.alerts, result.checkedAt));
      return result;
    },
    history(limit = 30) { return engine.run(() => store.operationIncidents(limit)); },
  };
}
