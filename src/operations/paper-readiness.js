const check = (id, label, passed, action) => ({ id, label, passed: Boolean(passed), action });

function path(checks) {
  const failed = checks.filter(item => !item.passed);
  const setup = failed.filter(item => item.id !== 'market_open');
  return { status: !failed.length ? 'ready' : !setup.length ? 'market_closed' : 'setup_needed',
    checks, nextAction: (setup[0] ?? failed[0])?.action ?? null };
}

export function buildPaperReadiness({ mode, config, state, reconciled, lastReconciledAt, clock,
  streams, acceptance, runner, unresolvedCount, now = Date.now() }) {
  const freshnessMs = Math.max(60000, config.reconcileIntervalMs * 3);
  const brokerCurrent = Boolean(reconciled && lastReconciledAt &&
    now - Date.parse(lastReconciledAt) >= 0 && now - Date.parse(lastReconciledAt) < freshnessMs);
  const clockAge = now - Date.parse(clock?.timestamp);
  const clockCurrent = Number.isFinite(clockAge) && clockAge >= -5000 && clockAge < 120000;
  const shared = [
    check('paper_account', 'Paper account is active', mode === 'paper', 'Make Paper active in the account overview.'),
    check('credentials', 'Paper Alpaca keys are configured', Boolean(config.key && config.secret), 'Add ALPACA_PAPER_KEY and ALPACA_PAPER_SECRET to .env, then run npm start.'),
    check('broker_current', 'Broker reconciliation is current', brokerCurrent, 'Check the broker connection and restart with npm start if reconciliation stays stale.'),
    check('acceptance', 'One-share paper buy and close verified', acceptance?.verified, 'During regular market hours, run PAPER_ORDER_TEST=true TRADING_MODE=paper npm run test:paper:orders from the project folder with an empty paper account and the runner Off.'),
    check('settings_applied', 'Saved settings are applied', !state.settingsPending, 'Run npm start to apply the saved settings.'),
    check('kill_switch', 'Emergency stop is clear', !state.killSwitch, 'Clear the emergency stop in Risk & controls after reviewing open orders and positions.'),
    check('entries_enabled', 'Paper entries are enabled', state.enabled, 'Use Risk & controls → Enable paper entries.'),
    check('resolved_orders', 'No unresolved submissions', unresolvedCount === 0, 'Inspect unknown or submitting orders in Orders before enabling new exposure.'),
    check('market_open', 'Regular market session is open', clockCurrent && clock.open, 'Wait for the next regular market session; the broker clock controls order eligibility.'),
  ];
  const runnerChecks = [...shared,
    check('runner_flag', 'Runner paper execution setting is enabled', config.paperStrategyEnabled, 'Set PAPER_STRATEGY_ENABLED=true in .env, then run npm start.'),
    check('runner_symbol', 'Runner ticker is allowed', Boolean(runner?.values?.symbol && config.symbols.includes(runner.values.symbol)), 'Add the runner ticker under Risk & controls → Allowed symbols, save, then restart.'),
    check('market_stream', 'Market data stream is subscribed', streams?.market === 'subscribed', 'Check the market stream connection; the runner requires completed minute bars.'),
    check('runner_mode', 'Runner is in Paper orders mode', runner?.state === 'paper', 'Select Paper orders and save in Strategy runner after the acceptance and .env gates pass.'),
  ];
  const newsChecks = [...shared,
    check('news_flag', 'News paper execution setting is enabled', config.newsPaperExecutionEnabled, 'Set NEWS_PAPER_EXECUTION_ENABLED=true in .env, then run npm start.'),
  ];
  return { checkedAt: new Date(now).toISOString(), mode, clock: clock ? { open: clockCurrent && clock.open, nextOpen: clock.nextOpen ?? null } : null,
    acceptance: { verified: Boolean(acceptance?.verified), verifiedAt: acceptance?.verifiedAt ?? null },
    runner: { ...path(runnerChecks), ticker: runner?.values?.symbol ?? null, selectedMode: runner?.state ?? 'unavailable',
      note: 'Ready means the runner may evaluate completed five-minute candles. An order still needs a qualifying crossover and must pass risk checks.' },
    news: { ...path(newsChecks), note: 'News proposals still require separate review and an explicit submit click. This path never submits automatically.' } };
}
