const riskDefaults = {
  MAX_ORDER_VALUE: 1000, MAX_POSITION_VALUE: 2000, MAX_PORTFOLIO_EXPOSURE: 5000,
  MAX_DAILY_LOSS: 100, MAX_TRADES_PER_DAY: 10, MAX_DATA_AGE_SECONDS: 60,
};
function bool(env, key, fallback = false) {
  if (env[key] === undefined || env[key] === '') return fallback;
  if (!['true', 'false'].includes(env[key])) throw new Error(`${key} must be true or false`);
  return env[key] === 'true';
}
function positive(env, key, fallback) {
  const value = Number(env[key] ?? fallback);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${key} must be positive`);
  return value;
}
export function loadConfig(env = process.env) {
  const mode = env.TRADING_MODE ?? 'paper';
  if (!['paper', 'live'].includes(mode)) throw new Error('TRADING_MODE must be paper or live');
  if (env.ALPACA_BASE_URL || env.APCA_API_BASE_URL) throw new Error('Endpoint overrides are forbidden');
  const enabled = bool(env, 'LIVE_TRADING_ENABLED');
  const paperStrategyEnabled = bool(env, 'PAPER_STRATEGY_ENABLED');
  const newsPaperExecutionEnabled = bool(env, 'NEWS_PAPER_EXECUTION_ENABLED');
  if (mode === 'live' && !enabled) throw new Error('Set LIVE_TRADING_ENABLED=true in .env, then restart the app');
  if (mode === 'live' && (env.NODE_ENV === 'test' || env.NODE_TEST_CONTEXT)) {
    throw new Error('Live mode is unavailable under a test runner');
  }
  const key = env[mode === 'paper' ? 'ALPACA_PAPER_KEY' : 'ALPACA_LIVE_KEY'];
  const secret = env[mode === 'paper' ? 'ALPACA_PAPER_SECRET' : 'ALPACA_LIVE_SECRET'];
  if (Boolean(key) !== Boolean(secret)) throw new Error('Both broker credentials must be supplied');
  const liveViewKey = env.ALPACA_LIVE_KEY; const liveViewSecret = env.ALPACA_LIVE_SECRET;
  if (Boolean(liveViewKey) !== Boolean(liveViewSecret)) throw new Error('Both live-account viewing credentials must be supplied');
  if (liveViewKey && (liveViewKey === env.ALPACA_PAPER_KEY || liveViewSecret === env.ALPACA_PAPER_SECRET)) throw new Error('Live and paper credentials must be distinct');
  const risk = Object.fromEntries(Object.entries(riskDefaults).map(([k, v]) => [k, positive(env, k, v)]));
  if (!Number.isInteger(risk.MAX_TRADES_PER_DAY)) throw new Error('MAX_TRADES_PER_DAY must be an integer');
  if (mode === 'live' && (!key || !secret || Object.keys(riskDefaults).some(k => !env[k]))) {
    throw new Error('Live mode requires separate credentials and all explicit risk limits');
  }
  if (mode === 'live' && (key === env.ALPACA_PAPER_KEY || secret === env.ALPACA_PAPER_SECRET)) {
    throw new Error('Live credentials must be distinct');
  }
  if (bool(env, 'ALLOW_SHORTING') || bool(env, 'ALLOW_LEVERAGE')) {
    throw new Error('Phase 1 supports long-only, unleveraged equity trading');
  }
  const symbols = (env.SYMBOLS ?? 'QQQ').split(',').map(s => s.trim());
  if (!symbols.length || symbols.some(s => !/^[A-Z][A-Z0-9.]{0,9}$/.test(s))) throw new Error('Invalid SYMBOLS');
  const feed = env.MARKET_DATA_FEED ?? 'iex';
  if (!['iex', 'sip'].includes(feed)) throw new Error('Feed must be iex or sip');
  let alertWebhookUrl = null;
  if (env.ALERT_WEBHOOK_URL?.trim()) {
    try {
      const parsed = new URL(env.ALERT_WEBHOOK_URL.trim());
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) throw new Error('Invalid webhook');
      alertWebhookUrl = parsed.href;
    } catch { throw new Error('ALERT_WEBHOOK_URL must be an HTTPS URL without credentials or a fragment'); }
  }
  const timeframe = env.BAR_TIMEFRAME ?? '1Min';
  if (!/^(?:[1-9]|[1-5][0-9])Min$|^(?:[1-9]|1[0-9]|2[0-3])Hour$|^1Day$/.test(timeframe)) throw new Error('Invalid candle interval');
  const host = env.HOST ?? '127.0.0.1';
  if (host !== '127.0.0.1' && !(host === '0.0.0.0' && bool(env, 'CONTAINER_LOCAL_BIND'))) {
    throw new Error('Management API must use localhost or the documented local Docker mapping');
  }
  const port = positive(env, 'PORT', 3000);
  if (!Number.isInteger(port) || port > 65535) throw new Error('Invalid PORT');
  return Object.freeze({ mode, key, secret, paperStrategyEnabled, newsPaperExecutionEnabled, alertWebhookUrl,
    openaiKey: env.OPENAI_API_KEY?.trim() || null,
    liveView: liveViewKey ? { key: liveViewKey, secret: liveViewSecret } : null, risk, symbols: [...new Set(symbols)], feed, timeframe, host, port,
    databaseUrl: env.DATABASE_URL ?? 'postgres://trading:local_only@localhost:5432/trading',
    reconcileIntervalMs: positive(env, 'RECONCILE_INTERVAL_MS', 15000),
    tradingUrl: mode === 'paper' ? 'https://paper-api.alpaca.markets' : 'https://api.alpaca.markets',
    tradingStreamUrl: mode === 'paper' ? 'wss://paper-api.alpaca.markets/stream' : 'wss://api.alpaca.markets/stream',
    dataUrl: 'https://data.alpaca.markets', dataStreamUrl: `wss://stream.data.alpaca.markets/v2/${feed}`,
  });
}
