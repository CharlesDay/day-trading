import { createHash } from 'node:crypto';
import { simulateRunnerReplay, validateMinuteBars } from './runner-replay.js';
import { analyzeRunnerMinuteCoverage } from './runner-data-quality.js';

export const runnerReplayDescriptor = Object.freeze({ id: 'parameter-sma-intraday-replay', version: '1.1.0',
  purpose: 'Historical research using the paper runner signal rules; never submits orders' });
function defaults(now = Date.now()) {
  const to = new Date(now - 86400000).toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - 20 * 86400000).toISOString().slice(0, 10);
  return { from, to, startingCash: 10000, slippageBps: 5, feePerOrder: 0 };
}
export function validateReplayValues(input = {}, now = Date.now()) {
  if (!input || Array.isArray(input) || typeof input !== 'object') throw new Error('Replay settings must be an object');
  const base = defaults(now);
  const unknown = Object.keys(input).find(key => !(key in base));
  if (unknown) throw new Error(`Unknown replay setting: ${unknown}`);
  const values = { ...base, ...input };
  for (const key of ['from', 'to']) {
    const date = values[key];
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error('Use valid YYYY-MM-DD dates');
  }
  const days = (Date.parse(values.to) - Date.parse(values.from)) / 86400000;
  if (days < 5 || days > 31 || values.to >= new Date(now).toISOString().slice(0, 10)) {
    throw new Error('Choose 5 to 31 days ending before today');
  }
  for (const [key, min, max] of [['startingCash', 100, 1000000], ['slippageBps', 0, 100], ['feePerOrder', 0, 100]]) {
    values[key] = Number(values[key]);
    if (!Number.isFinite(values[key]) || values[key] < min || values[key] > max) throw new Error(`${key} must be between ${min} and ${max}`);
  }
  return values;
}

export async function loadRunnerMinuteDataset(broker, { symbol, from, to, feed }) {
  const bars = []; const seen = new Set(); let pageToken;
  const end = new Date(Date.parse(`${to}T00:00:00Z`) + 86400000).toISOString();
  do {
    const page = await broker.bars(symbol, { start: `${from}T00:00:00Z`, end, timeframe: '1Min',
      feed, adjustment: 'raw', pageToken });
    bars.push(...page.bars);
    if (bars.length > 20000) throw new Error('Too many minute bars; narrow the replay dates');
    pageToken = page.nextPageToken;
    if (pageToken && seen.has(pageToken)) throw new Error('Historical minute pagination did not advance');
    if (pageToken) seen.add(pageToken);
    if (seen.size > 20) throw new Error('Historical minute page limit reached; narrow the dates');
  } while (pageToken);
  validateMinuteBars(bars);
  const sha256 = createHash('sha256').update(JSON.stringify(bars)).digest('hex');
  const calendar = await broker.calendar(from, to);
  const quality = analyzeRunnerMinuteCoverage(bars, calendar);
  const calendarSha256 = createHash('sha256').update(JSON.stringify(calendar.map(day =>
    ({ date: day.date, open: day.open, close: day.close })).sort((a, b) => a.date.localeCompare(b.date)))).digest('hex');
  return { bars, calendar, dataset: { provider: 'Alpaca', symbol, feed, adjustment: 'raw', timeframe: '1Min',
    requestedFrom: from, requestedTo: to, first: bars[0].timestamp, last: bars.at(-1).timestamp,
    bars: bars.length, sha256, calendarSha256, quality } };
}

export function createRunnerReplayService({ broker, feed, now = () => Date.now() }) {
  return { config(runner) { return { descriptor: runnerReplayDescriptor, defaults: defaults(now()),
    runnerValues: runner.values, runnerVersion: runner.version, feed,
    note: 'Uses saved runner signal settings and the active historical feed. Research only; no brokerage orders.' }; },
    async run(input, runner) {
      const model = validateReplayValues(input, now());
      const { bars, calendar, dataset } = await loadRunnerMinuteDataset(broker, { symbol: runner.values.symbol,
        from: model.from, to: model.to, feed });
      const result = simulateRunnerReplay(bars, runner.values, model, calendar);
      return { parameters: { ...model, runner: runner.values, runnerVersion: runner.version, feed },
        dataset: { ...dataset, sessions: result.summary.sessions, completeCandles: result.summary.completeCandles },
        result: { ...result, methodology: 'Same completed five-minute crossover and time-window rules as the paper runner, including an earlier exit five minutes before an Alpaca calendar early close. Signals fill at the next minute open after a one-minute delay with adverse slippage and fixed fees. Whole shares and the saved order budget are modeled. Broker risk limits, spread, partial fills, market impact, dividends and corporate actions are not modeled. Research only; no orders are submitted.' } };
    } };
}
