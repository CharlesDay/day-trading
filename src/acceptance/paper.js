const UUID = /^[0-9a-f-]{36}$/i;

export function createPaperAcceptance({ engine, store, broker, config }) {
  const service = {
    async current() {
      if (config.mode !== 'paper') return { verified: false, reason: 'The active account is not paper' };
      const accountId = (await store.state()).accountId;
      if (!accountId) return { verified: false, reason: 'Paper account has not reconciled' };
      const row = (await store.query('SELECT verified_at,buy_signal_id,close_signal_id FROM paper_acceptance WHERE account_id=$1', [accountId])).rows[0];
      return row ? { verified: true, verifiedAt: row.verified_at, buySignalId: row.buy_signal_id,
        closeSignalId: row.close_signal_id } : { verified: false, reason: 'Paper buy/close acceptance has not passed' };
    },
    status() { return engine.run(() => service.current()); },
    async record({ buySignalId, closeSignalId }) {
      if (config.mode !== 'paper') throw new Error('Paper acceptance is paper-only');
      if (!UUID.test(buySignalId ?? '') || !UUID.test(closeSignalId ?? '') || buySignalId === closeSignalId) {
        throw new Error('Two distinct paper signal IDs are required');
      }
      return engine.run(async () => {
        const { account, positions, openOrders } = await engine.reconcile();
        const [buy, close] = await Promise.all([store.signalAudit(buySignalId), store.signalAudit(closeSignalId)]);
        const valid = (audit, action, side) => {
          const signal = audit?.signal?.payload;
          const order = audit?.orders?.[0];
          const risk = audit?.risks?.[0]?.data;
          if (signal?.strategyId !== 'controlled-test' || signal.action !== action || signal.symbol !== 'QQQ' ||
              order?.status !== 'filled' || order?.request?.side !== side || risk?.approved !== true ||
              !audit.fills?.length || !order?.client_id || !order?.broker_id) {
            throw new Error(`Paper ${side} audit is incomplete or did not pass risk checks`);
          }
          return order;
        };
        const entry = valid(buy, 'BUY', 'buy');
        const exit = valid(close, 'CLOSE_POSITION', 'sell');
        if (Number(entry.request.qty) !== 1 || Number(exit.request.qty) !== 1 ||
            Date.parse(exit.created_at) < Date.parse(entry.created_at)) throw new Error('Paper round trip is not one ordered share');
        const [brokerEntry, brokerExit] = await Promise.all([
          broker.getOrderByClientId(entry.client_id), broker.getOrderByClientId(exit.client_id),
        ]);
        if (brokerEntry?.status !== 'filled' || brokerExit?.status !== 'filled' ||
            Number(brokerEntry.filledQty) !== 1 || Number(brokerExit.filledQty) !== 1 ||
            brokerEntry.id !== entry.broker_id || brokerExit.id !== exit.broker_id) {
          throw new Error('Broker does not confirm both paper fills');
        }
        if (positions.some(p => p.symbol === 'QQQ' && Number(p.qty) !== 0) || openOrders.some(o => o.symbol === 'QQQ')) {
          throw new Error('Paper QQQ position or order remains open');
        }
        const evidence = { entryClientId: entry.client_id, exitClientId: exit.client_id,
          entryBrokerId: entry.broker_id, exitBrokerId: exit.broker_id,
          entryFills: buy.fills.map(f => f.id), exitFills: close.fills.map(f => f.id) };
        await store.query(`INSERT INTO paper_acceptance(account_id,buy_signal_id,close_signal_id,evidence)
          VALUES($1,$2,$3,$4) ON CONFLICT(account_id) DO UPDATE SET verified_at=now(),
          buy_signal_id=EXCLUDED.buy_signal_id,close_signal_id=EXCLUDED.close_signal_id,evidence=EXCLUDED.evidence`,
        [account.id, buySignalId, closeSignalId, evidence]);
        await store.event('paper_acceptance_verified', { accountId: account.id, buySignalId, closeSignalId });
        return { verified: true, buySignalId, closeSignalId };
      });
    },
  };
  return service;
}
