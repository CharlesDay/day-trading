import { marketTime } from '../strategy/parameter-rules.js';
import { terminalStatuses } from '../broker/contract.js';
import { sessionExitMinute } from '../strategy/runner-session.js';

const action = (id, severity, title, detail, section) => ({ id, severity, title, detail, section });

export function buildOperationalAlerts({ mode, reconciled, lastReconciledAt, reconcileIntervalMs,
  streams, clock, clockExpected = false, runner, unresolved = [], orders = [], positions = [], ownedQuantity = null,
  sessionClose = null, now = Date.now() }) {
  const alerts = [];
  const age = now - Date.parse(lastReconciledAt);
  const current = Boolean(reconciled && Number.isFinite(age) && age >= 0 &&
    age < Math.max(60000, reconcileIntervalMs * 3));
  if (!current) alerts.push(action('broker_stale', 'critical', 'Broker reconciliation is stale',
    'Account, orders and positions may be out of date. Check the engine connection before trading.', 'risk'));
  if (clockExpected && !clock) alerts.push(action('clock_unavailable', 'warning', 'Broker market clock is unavailable',
    'Market-hours status cannot be confirmed. Check the Alpaca connection before trading.', 'risk'));
  if (unresolved.length) alerts.push(action('unknown_orders', 'critical', `${unresolved.length} unresolved order intent${unresolved.length === 1 ? '' : 's'}`,
    'A submission may have reached Alpaca. Inspect its client ID, broker orders and fills before any new signal.', 'orders'));

  const working = orders.filter(order => !terminalStatuses.has(order.status) &&
    !['unknown', 'submitting', 'not_submitted'].includes(order.status));
  const aged = working.filter(order => {
    const orderAge = now - Date.parse(order.created_at ?? order.submittedAt ?? order.submitted_at);
    return Number.isFinite(orderAge) && orderAge > 5 * 60000;
  });
  if (aged.length) alerts.push(action('aged_orders', 'warning', `${aged.length} working order${aged.length === 1 ? '' : 's'} older than five minutes`,
    'Review current broker status and any partial fills; do not assume a cancellation or fill.', 'orders'));

  const clockAge = now - Date.parse(clock?.timestamp);
  const marketOpen = Boolean(clock?.open && Number.isFinite(clockAge) && clockAge >= -5000 && clockAge < 120000);
  if (mode === 'paper' && marketOpen && runner?.state !== 'off') {
    if (streams?.market !== 'subscribed') alerts.push(action('market_stream', 'warning', 'Market bar stream is disconnected',
      'The parameter runner may miss completed bars. Check the stream and saved evaluations.', 'runner'));
    if (streams?.orders !== 'subscribed') alerts.push(action('order_stream', 'warning', 'Order update stream is disconnected',
      'REST reconciliation continues, but order updates may arrive later.', 'orders'));
    const local = marketTime(now);
    const barAge = now - Date.parse(runner?.lastBarAt);
    if (local.minute >= 600 && (!Number.isFinite(barAge) || barAge > 10 * 60000)) {
      alerts.push(action('runner_bars_stale', 'warning', 'Runner has not evaluated a recent five-minute bar',
        'Check the subscribed ticker, minute-bar coverage and the latest saved runner evaluation.', 'runner'));
    }
  }

  const latest = runner?.recent?.[0];
  const evaluationAge = now - Date.parse(latest?.created_at);
  if (mode === 'paper' && runner?.state !== 'off' && latest?.outcome === 'error' &&
      Number.isFinite(evaluationAge) && evaluationAge >= 0 && evaluationAge < 2 * 3600000) {
    alerts.push(action('runner_error', 'warning', 'Recent runner evaluation failed',
      `${latest.reason ?? 'The latest runner evaluation has an error.'} Review its detail and subsequent evaluations.`, 'runner'));
  }

  if (mode === 'paper' && runner?.values?.symbol && ownedQuantity !== null && current) {
    const symbol = runner.values.symbol;
    const brokerQty = Number(positions.find(position => position.symbol === symbol)?.qty ?? 0);
    if (brokerQty !== ownedQuantity) alerts.push(action('runner_inventory', 'critical', `${symbol} position differs from runner fills`,
      `Broker reports ${brokerQty} share${brokerQty === 1 ? '' : 's'}; runner fill history reports ${ownedQuantity}. Inspect ownership and fills before any order.`, 'risk'));
    else if (ownedQuantity > 0 && !working.some(order => order.request?.symbol === symbol && order.request?.side === 'sell')) {
      const local = marketTime(now);
      let exit = Number(runner.values.forceExit?.slice(0, 2)) * 60 + Number(runner.values.forceExit?.slice(3));
      if (sessionClose) {
        const close = Number(sessionClose.slice(0, 2)) * 60 + Number(sessionClose.slice(3));
        try { exit = sessionExitMinute(runner.values, close); } catch { /* Retain configured exit if calendar is invalid. */ }
      }
      const lastBarDay = runner.lastBarAt ? marketTime(runner.lastBarAt).day : local.day;
      if (Number.isFinite(exit) && (local.minute >= exit || lastBarDay < local.day)) {
        alerts.push(action('runner_carry', 'critical', `${symbol} runner position remains past its exit time`,
          'The forced close may have failed or been missed. Inspect the position, orders and last runner decision.', 'runner'));
      }
    }
  }

  return { checkedAt: new Date(now).toISOString(), mode, status: alerts.some(item => item.severity === 'critical') ? 'critical' :
    alerts.some(item => item.severity === 'warning') ? 'warning' : 'clear', alerts,
    brokerCurrent: current, lastReconciledAt: lastReconciledAt ?? null,
    note: 'Read-only diagnostic from the latest reconciliation and broker clock. Alerts do not cancel or submit orders.' };
}
