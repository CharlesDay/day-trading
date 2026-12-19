const UUID = /^[0-9a-f-]{36}$/i;

export function createPaperAcceptance({ engine, store, broker, config }) {
  const service = {
    async preflight() {
      if (config.mode !== 'paper' || !config.key || !config.secret) {
        return { ready: false, checkedAt: new Date().toISOString(), checks: [{ name: 'paper_credentials', passed: false,
          detail: 'Activate the paper account and configure its Alpaca key and secret.' }] };
      }
      return engine.run(async () => {
        const { account, positions, openOrders } = await engine.reconcile();
        const [clock, market] = await Promise.all([broker.clock(), broker.latest('QQQ')]);
        const state = await store.state();
        const existing = await service.current();
        const runner = (await store.query("SELECT state FROM parameter_runner WHERE mode='paper'")).rows[0];
        const unresolved = await store.unresolved();
        const checks = [];
        const add = (name, passed, detail) => checks.push({ name, passed: Boolean(passed), detail });
        const now = Date.now();
        const clockAge = now - Date.parse(clock.timestamp);
        const priceAge = now - Date.parse(market.timestamp);
        const estimate = Number(market.price) * 1.02;
        add('acceptance_needed', !existing.verified, existing.verified ?
          'The account already has a verified paper round trip.' : 'This account still needs a verified one-share paper buy and close.');
        add('broker_account_active', account.status === 'ACTIVE' && !account.blocked, 'Paper brokerage account must be active and unrestricted.');
        add('market_open', clock.open && clockAge >= -5000 && clockAge < 30000, 'Wait for a current regular-session broker clock.');
        add('account_empty', positions.length === 0, 'Use a dedicated empty paper account; all positions must be flat.');
        add('no_open_orders', openOrders.length === 0, 'Resolve all open paper orders before acceptance.');
        add('runner_off', !runner || runner.state === 'off', 'Set the parameter runner to Off before starting.');
        add('settings_applied', !state.settingsPending, 'Restart to apply pending settings.');
        add('kill_switch_clear', !state.killSwitch, 'Clear the emergency stop before starting.');
        add('no_unknown_orders', unresolved.length === 0, 'Resolve unknown submissions before starting.');
        add('qqq_allowed', config.symbols.includes('QQQ'), 'Add QQQ under Allowed symbols, then restart.');
        add('fresh_qqq_price', market.symbol === 'QQQ' && Number(market.price) > 0 &&
          priceAge >= -5000 && priceAge <= config.risk.MAX_DATA_AGE_SECONDS * 1000, 'Wait for a fresh QQQ trade price.');
        add('one_share_budget', Number.isFinite(estimate) && estimate > 0 &&
          estimate <= config.risk.MAX_ORDER_VALUE && estimate <= config.risk.MAX_POSITION_VALUE &&
          estimate <= config.risk.MAX_PORTFOLIO_EXPOSURE && estimate <= Number(account.cash) &&
          estimate <= Number(account.equity), 'One buffered QQQ share must fit the order, position, exposure and cash limits.');
        return { ready: checks.every(item => item.passed), checkedAt: new Date(now).toISOString(),
          checks, market: { price: market.price, timestamp: market.timestamp },
          clock: { open: clock.open, nextOpen: clock.nextOpen },
          note: 'Preflight is read-only at the broker. Each paper order repeats reconciliation and the full risk checks.' };
      });
    },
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
