import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config/index.js';
test('paper defaults, fixed endpoints and no credential fallback', () => {
  const c = loadConfig({ ALPACA_LIVE_KEY: 'live', ALPACA_LIVE_SECRET: 'secret' });
  assert.equal(c.mode, 'paper'); assert.equal(c.key, undefined); assert.equal(c.tradingUrl, 'https://paper-api.alpaca.markets');
  assert.equal(c.newsPaperExecutionEnabled, false);
  assert.equal(c.alertWebhookUrl, null);
});
for (const env of [{ TRADING_MODE: 'other' }, { LIVE_TRADING_ENABLED: '1' }, { TRADING_MODE: 'live' }, { ALPACA_PAPER_KEY: 'key' }, { MAX_ORDER_VALUE: '0' }, { MAX_TRADES_PER_DAY: '1.5' },
  { ALLOW_SHORTING: 'true' }, { ALLOW_LEVERAGE: 'true' }, { APCA_API_BASE_URL: 'https://api.alpaca.markets' },
  { HOST: '0.0.0.0' }, { SYMBOLS: '' }, { PORT: '1.5' }, { MARKET_DATA_FEED: 'unknown' }, { NEWS_PAPER_EXECUTION_ENABLED: '1' },
  { ALERT_WEBHOOK_URL: 'http://example.com/alerts' }, { ALERT_WEBHOOK_URL: 'https://user:secret@example.com/alerts' }]) {
  test(`reject unsafe configuration ${JSON.stringify(env)}`, () => assert.throws(() => loadConfig(env)));
}
test('test runner blocks even fully configured live mode', () => {
  assert.throws(() => loadConfig({ TRADING_MODE: 'live', LIVE_TRADING_ENABLED: 'true', NODE_TEST_CONTEXT: 'child-v8',
    ALPACA_LIVE_KEY: 'key', ALPACA_LIVE_SECRET: 'secret', MAX_ORDER_VALUE: '100', MAX_POSITION_VALUE: '100',
    MAX_PORTFOLIO_EXPOSURE: '100', MAX_DAILY_LOSS: '10', MAX_TRADES_PER_DAY: '1', MAX_DATA_AGE_SECONDS: '30' }), /test runner/);
});
test('optional alert webhook accepts only a configured HTTPS endpoint', () => {
  assert.equal(loadConfig({ ALERT_WEBHOOK_URL: 'https://alerts.example.test/inbox' }).alertWebhookUrl,
    'https://alerts.example.test/inbox');
});
test('automated test preload blocks remote fetch', () => assert.throws(() => fetch('https://api.alpaca.markets/v2/account'), /disabled/));

test('live preparation gate can be set while paper remains active', () => {
  assert.equal(loadConfig({ TRADING_MODE: 'paper', LIVE_TRADING_ENABLED: 'true' }).mode, 'paper');
});
