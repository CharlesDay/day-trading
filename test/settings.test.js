import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEditable, editableValues } from '../src/config/editable.js';
import { loadConfig } from '../src/config/index.js';
test('editable settings use the same validated runtime configuration', () => {
  const saved = validateEditable({ MAX_ORDER_VALUE: 250, SYMBOLS: 'QQQ,SPY' }, { NODE_ENV: 'test' });
  const active = loadConfig({ NODE_ENV: 'test', ...saved });
  assert.equal(editableValues(active).MAX_ORDER_VALUE, 250);
  assert.equal(active.symbols.length, 2);
});
test('secret, mode, unsupported risk and invalid numeric edits fail closed', () => {
  for (const input of [{ ALPACA_LIVE_KEY: 'secret' }, { TRADING_MODE: 'live' }, { ALLOW_SHORTING: 'true' },
    { MAX_ORDER_VALUE: -1 }, { MAX_TRADES_PER_DAY: 1.5 }, { MARKET_DATA_FEED: 'fake' }, { SYMBOLS: 'bad symbol' }]) {
    assert.throws(() => validateEditable(input, { NODE_ENV: 'test' }));
  }
});
