import { buildOperationalAlerts } from './alerts.js';
import { marketTime } from '../strategy/parameter-rules.js';

export function createOperationalMonitor({ engine, store, broker, runner, config, streams, notifier = null, logger = console }) {
  let sessionCalendar = null;
  const notifierStartedAt = new Date().toISOString();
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
        const today = marketTime(Date.now()).day;
        if (config.mode === 'paper' && ownedQuantity > 0 && sessionCalendar?.date !== today) {
          try { sessionCalendar = (await broker.calendar(today, today)).find(session => session.date === today) ?? null; }
          catch { sessionCalendar = null; }
        }
        return buildOperationalAlerts({ mode: config.mode, reconciled: engine.reconciled,
          lastReconciledAt: engine.lastReconciledAt, reconcileIntervalMs: config.reconcileIntervalMs,
          streams: streams.status(), clock, clockExpected: Boolean(config.key), runner: runnerStatus,
          unresolved: orders.filter(order => ['unknown', 'submitting'].includes(order.status)),
          orders, positions: positions?.data ?? [], ownedQuantity, sessionClose: sessionCalendar?.date === today ? sessionCalendar.close : null });
      });
    },
    async tick() {
      const result = await this.snapshot();
      await engine.run(() => store.recordOperationAlerts(result.alerts, result.checkedAt));
      if (notifier) {
        const pending = await engine.run(() => store.pendingIncidentNotifications(5, notifierStartedAt));
        for (const incident of pending) {
          const event = incident.opened_notified_at ? 'resolved' : 'opened';
          try {
            await notifier.send({ event, id: String(incident.id), code: incident.code,
              severity: incident.severity, occurredAt: event === 'resolved' ? incident.resolved_at : incident.first_seen_at });
            await engine.run(() => store.markIncidentNotified(incident.id, event));
          } catch (error) { logger.error({ event: 'alert_delivery_failed', code: incident.code, message: error.message }); }
        }
      }
      return result;
    },
    history(limit = 30) { return engine.run(() => store.operationIncidents(limit)); },
  };
}
