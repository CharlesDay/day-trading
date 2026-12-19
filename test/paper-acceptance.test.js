import test from 'node:test';
import assert from 'node:assert/strict';
import { createPaperAcceptance } from '../src/acceptance/paper.js';

const buyId = '00000000-0000-4000-8000-000000000001';
const closeId = '00000000-0000-4000-8000-000000000002';
function audit(action, side, clientId, brokerId, createdAt) {
  return { signal: { payload: { strategyId: 'controlled-test', action, symbol: 'QQQ' } },
    orders: [{ status: 'filled', request: { side, qty: '1' }, client_id: clientId,
      broker_id: brokerId, created_at: createdAt }], risks: [{ data: { approved: true } }],
    fills: [{ id: `fill-${side}`, qty: '1' }] };
}
test('paper acceptance records only a broker-confirmed, risk-approved, flat round trip', async () => {
  const audits = {
    [buyId]: audit('BUY', 'buy', 'entry', 'broker-entry', '2026-12-21T15:00:00Z'),
    [closeId]: audit('CLOSE_POSITION', 'sell', 'exit', 'broker-exit', '2026-12-21T15:01:00Z'),
  };
  let recorded = null;
  const store = { async state() { return { accountId: 'paper-account' }; },
    async signalAudit(id) { return audits[id]; }, async event() {}, async query(sql, values) {
      if (sql.startsWith('SELECT')) return { rows: recorded ? [{ verified_at: '2026-12-21T15:02:00Z',
        buy_signal_id: buyId, close_signal_id: closeId }] : [] };
      if (sql.startsWith('INSERT')) { recorded = values; return { rows: [] }; }
      throw new Error('Unexpected query');
    } };
  const engine = { run: fn => fn(), async reconcile() { return { account: { id: 'paper-account' },
    positions: [], openOrders: [] }; } };
  const broker = { async getOrderByClientId(id) { return {
    id: id === 'entry' ? 'broker-entry' : 'broker-exit', status: 'filled', filledQty: '1',
  }; }, async submit() { throw new Error('Acceptance cannot submit an order'); } };
  const service = createPaperAcceptance({ engine, store, broker, config: { mode: 'paper' } });
  assert.equal((await service.status()).verified, false);
  audits[buyId].fills = [];
  await assert.rejects(service.record({ buySignalId: buyId, closeSignalId: closeId }), /audit is incomplete/);
  audits[buyId].fills = [{ id: 'fill-buy', qty: '1' }];
  assert.equal((await service.record({ buySignalId: buyId, closeSignalId: closeId })).verified, true);
  assert.equal(recorded[0], 'paper-account');
  assert.equal((await service.status()).verified, true);
});
