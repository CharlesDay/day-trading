import { loadConfig } from './index.js';
export const EDITABLE_KEYS = Object.freeze([
  'MAX_ORDER_VALUE', 'MAX_POSITION_VALUE', 'MAX_PORTFOLIO_EXPOSURE', 'MAX_DAILY_LOSS',
  'MAX_TRADES_PER_DAY', 'MAX_DATA_AGE_SECONDS', 'SYMBOLS', 'MARKET_DATA_FEED',
  'BAR_TIMEFRAME', 'RECONCILE_INTERVAL_MS',
]);
export function editableValues(config) {
  return { ...config.risk, SYMBOLS: config.symbols.join(','), MARKET_DATA_FEED: config.feed,
    BAR_TIMEFRAME: config.timeframe, RECONCILE_INTERVAL_MS: config.reconcileIntervalMs };
}
export function validateEditable(input, env = process.env, saved = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Settings must be an object');
  const keys = Object.keys(input);
  if (!keys.length || keys.some(key => !EDITABLE_KEYS.includes(key))) throw new Error('Only listed non-secret operating settings can be edited');
  const patch = {};
  for (const key of keys) {
    const value = input[key];
    if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`${key} must be text or a number`);
    patch[key] = String(value);
    if (patch[key].length > 100) throw new Error(`${key} is too long`);
  }
  const merged = { ...saved, ...patch };
  // Run the exact startup validator before persisting a pending change.
  loadConfig({ ...env, ...merged });
  return merged;
}
