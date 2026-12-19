import { createHash } from 'node:crypto';
import { simulateEquity, validateDailyBars } from './equity-backtest.js';

export const equityDescriptor = Object.freeze({ id: 'equity-daily-research', version: '1.0.0', purpose: 'Historical research only; never submits brokerage orders' });
function defaultDates() {
  const end = new Date(Date.now() - 86400000);
  const start = new Date(end); start.setUTCFullYear(start.getUTCFullYear() - 2);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}
export function equityDefaults() { return { symbol: 'SPY', strategy: 'sma-cross', ...defaultDates(), feed: 'iex', adjustment: 'split',
  startingCash: 10000, allocationPct: 95, shortWindow: 20, longWindow: 50, slippageBps: 5, feePerOrder: 0 }; }
export function validateEquityValues(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Backtest values must be an object');
  const defaults = equityDefaults();
  const unknown = Object.keys(input).find(key => !(key in defaults));
  if (unknown) throw new Error(`Unknown equity backtest setting: ${unknown}`);
  const values = { ...defaults, ...input, symbol: String(input.symbol ?? defaults.symbol).trim().toUpperCase() };
  if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(values.symbol)) throw new Error('Enter one U.S. stock or ETF ticker, such as SPY or AAPL');
  if (!['sma-cross', 'buy-and-hold'].includes(values.strategy)) throw new Error('Choose a listed strategy');
  if (!['iex', 'sip'].includes(values.feed)) throw new Error('Feed must be IEX or SIP');
  if (!['raw', 'split', 'all'].includes(values.adjustment)) throw new Error('Invalid price adjustment');
  if (![values.from, values.to].every(date => /^\d{4}-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date)) {
    throw new Error('Dates must be valid YYYY-MM-DD values');
  }
  const days = (Date.parse(values.to) - Date.parse(values.from)) / 86400000;
  if (days < 60 || days > 5 * 366 || values.to >= new Date().toISOString().slice(0, 10)) throw new Error('Use 60 days to five years of completed historical dates');
  for (const [key, min, max, integer] of [['startingCash', 100, 1e9], ['allocationPct', 1, 100],
    ['shortWindow', 2, 250, true], ['longWindow', 3, 500, true], ['slippageBps', 0, 100], ['feePerOrder', 0, 100]]) {
    const value = Number(values[key]);
    if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) throw new Error(`${key} must be between ${min} and ${max}`);
    values[key] = value;
  }
  if (values.shortWindow >= values.longWindow) throw new Error('Short moving average must be shorter than long moving average');
  return values;
}
export async function loadEquityDataset(broker, values) {
  const bars = []; const seen = new Set(); let pageToken;
  do {
    const page = await broker.bars(values.symbol, { start: values.from, end: values.to, timeframe: '1Day',
      feed: values.feed, adjustment: values.adjustment, pageToken });
    bars.push(...page.bars);
    if (bars.length > 2000) throw new Error('Too many daily bars; narrow the date range');
    pageToken = page.nextPageToken;
    if (pageToken && seen.has(pageToken)) throw new Error('Historical bar pagination did not advance');
    if (pageToken) seen.add(pageToken);
    if (seen.size > 10) throw new Error('Historical bar page limit reached');
  } while (pageToken);
  validateDailyBars(bars, 2);
  const hash = createHash('sha256').update(JSON.stringify(bars)).digest('hex');
  return { bars, dataset: { provider: 'Alpaca', symbol: values.symbol, feed: values.feed, adjustment: values.adjustment,
    requestedFrom: values.from, requestedTo: values.to, first: bars[0].timestamp, last: bars.at(-1).timestamp,
    bars: bars.length, sha256: hash } };
}
export function createEquityBacktestService({ broker }) {
  if (!broker?.bars) throw new Error('Historical broker bar reader required');
  return {
    config() { return { descriptor: equityDescriptor, defaults: equityDefaults(), strategies: [
      { id: 'sma-cross', name: 'Moving-average crossover' }, { id: 'buy-and-hold', name: 'Buy and hold' } ],
      note: 'SPY is an ETF proxy for the S&P 500, not a constituent-universe backtest. Runs never submit orders.' }; },
    async run(input = {}) {
      const values = validateEquityValues(input);
      const { bars, dataset } = await loadEquityDataset(broker, values);
      validateDailyBars(bars, values.strategy === 'sma-cross' ? values.longWindow + 2 : 2);
      const selected = simulateEquity(bars, values);
      const benchmark = simulateEquity(bars, values, 'buy-and-hold');
      return { parameters: values, dataset,
        result: { ...selected, benchmark: benchmark.summary, methodology: 'Daily close signal; next daily open fill; whole shares, no leverage or shorts. Slippage and fee per fill. Open positions marked at final close. Dividends excluded unless all adjustments are selected. Research only.' } };
    }
  };
}
