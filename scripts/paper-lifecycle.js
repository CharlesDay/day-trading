import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
// This is an explicitly enabled paper-order acceptance test, not part of npm test.
if (process.env.PAPER_ORDER_TEST !== 'true' || process.env.TRADING_MODE !== 'paper') throw new Error('Requires PAPER_ORDER_TEST=true and TRADING_MODE=paper');
const base = process.env.MANAGEMENT_URL ?? 'http://127.0.0.1:3000';
const url = new URL(base);
if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Management API must be localhost');
async function api(path, body) {
  const response = await fetch(`${base}${path}`, { redirect: 'error', signal: AbortSignal.timeout(120000),
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (data.mode !== 'paper') throw new Error('Server is not in paper mode');
  if (!response.ok) throw new Error(data.error ?? `API returned ${response.status}`);
  return data;
}
async function awaitFill(clientId) {
  for (let i = 0; i < 60; i++) {
    await api('/reconcile', {});
    const { items } = await api('/orders?limit=500');
    const order = items.find(o => o.client_id === clientId);
    if (order?.status === 'filled') return order;
    if (['canceled', 'expired', 'rejected', 'unknown', 'not_submitted'].includes(order?.status)) throw new Error(`Order ${clientId} is ${order.status}; inspect audit before any retry`);
    await delay(2000);
  }
  throw new Error(`Timed out waiting for ${clientId}; inspect positions and open orders. No automatic resubmission or liquidation.`);
}
const { clock } = await api('/clock');
if (!clock.open) {
  console.log(JSON.stringify({ mode: 'paper', skipped: true, reason: 'Market closed; no order submitted', nextOpen: clock.nextOpen }));
  process.exit(0);
}
const { positions } = await api('/positions');
const { orders } = await api('/broker/orders?status=open');
if (positions.length || orders.length) throw new Error('Use a dedicated empty paper account: positions and open orders must be empty');
const { runner } = await api('/strategy/runner');
if (runner.state === 'paper') throw new Error('Set the parameter runner to Off before acceptance so it cannot submit a concurrent paper order');
await api('/trading/start', {});
const buyId = randomUUID(); const closeId = randomUUID();
console.log(JSON.stringify({ mode: 'paper', buySignalId: buyId, closeSignalId: closeId }));
try {
  const buy = (await api('/test/signals', { id: buyId, symbol: 'QQQ', action: 'BUY', qty: 1, orderType: 'market', reason: 'Explicit paper acceptance test' })).result;
  if (!buy.order) throw new Error(`Entry did not submit: ${JSON.stringify(buy)}`);
  const entry = await awaitFill(buy.order.clientId);
  const close = (await api('/positions/close', { id: closeId, symbol: 'QQQ', orderType: 'market', reason: 'Close paper acceptance test position' })).result;
  if (!close.order) throw new Error(`Exit did not submit: ${JSON.stringify(close)}`);
  const exit = await awaitFill(close.order.clientId);
  const remaining = (await api('/positions')).positions;
  if (remaining.some(p => p.symbol === 'QQQ' && Number(p.qty) !== 0)) throw new Error('Broker still reports a QQQ position; reconcile and inspect');
  const acceptance = (await api('/paper/acceptance/record', { buySignalId: buyId, closeSignalId: closeId })).result;
  console.log(JSON.stringify({ mode: 'paper', passed: true, acceptance, entry, exit, positions: remaining }, null, 2));
} finally {
  await api('/trading/stop', {});
}
