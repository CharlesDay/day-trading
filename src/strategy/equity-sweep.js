import { simulateEquity } from './equity-backtest.js';
import { loadEquityDataset, validateEquityValues } from './equity-backtest-service.js';

export const sweepDescriptor = Object.freeze({ id: 'equity-sma-sweep', version: '1.0.0',
  purpose: 'Bounded historical parameter search; research only' });
export const sweepDefaults = Object.freeze({ shortMin: 5, shortMax: 40, shortStep: 5,
  longMin: 20, longMax: 120, longStep: 5, trainPct: 70, minTrades: 0 });
const round = value => Math.round((value + Number.EPSILON) * 100) / 100;

export function validateSweepGrid(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Search ranges must be an object');
  const unknown = Object.keys(input).find(key => !(key in sweepDefaults));
  if (unknown) throw new Error(`Unknown search setting: ${unknown}`);
  const grid = { ...sweepDefaults, ...input };
  for (const [key, low, high] of [['shortMin', 2, 100], ['shortMax', 2, 100], ['shortStep', 1, 25],
    ['longMin', 3, 250], ['longMax', 3, 250], ['longStep', 1, 50], ['trainPct', 50, 85], ['minTrades', 0, 20]]) {
    const value = Number(grid[key]);
    if (!Number.isInteger(value) || value < low || value > high) throw new Error(`${key} must be a whole number from ${low} to ${high}`);
    grid[key] = value;
  }
  if (grid.shortMin > grid.shortMax || grid.longMin > grid.longMax) throw new Error('Each minimum must be at or below its maximum');
  const candidates = [];
  for (let shortWindow = grid.shortMin; shortWindow <= grid.shortMax; shortWindow += grid.shortStep) {
    for (let longWindow = grid.longMin; longWindow <= grid.longMax; longWindow += grid.longStep) {
      if (shortWindow < longWindow) candidates.push({ shortWindow, longWindow });
      if (candidates.length > 500) throw new Error('Search is limited to 500 valid combinations; increase a step or narrow a range');
    }
  }
  if (!candidates.length) throw new Error('Choose ranges with at least one short period below a long period');
  return { grid, candidates };
}

function periodStats(result, firstIndex, startingEquity) {
  const curve = result.curve.slice(firstIndex);
  let peak = startingEquity, drawdown = 0;
  for (const point of curve) {
    peak = Math.max(peak, point.equity);
    drawdown = Math.max(drawdown, (peak - point.equity) / peak * 100);
  }
  const firstAt = curve[0].timestamp;
  return { returnPct: round((curve.at(-1).equity / startingEquity - 1) * 100),
    maxDrawdownPct: round(drawdown), completedTrades: result.trades.filter(trade => trade.exitAt >= firstAt).length };
}

export async function searchSmaParameters(bars, values, grid, candidates) {
  const splitIndex = Math.floor(bars.length * grid.trainPct / 100);
  if (splitIndex < grid.longMax + 2 || bars.length - splitIndex < 20) {
    throw new Error('This range needs more daily bars for the chosen long period and at least 20 later bars; extend the dates or reduce the long maximum');
  }
  const trainingBars = bars.slice(0, splitIndex);
  const ranked = [];
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const result = simulateEquity(trainingBars, { ...values, ...candidate, strategy: 'sma-cross' });
    if (result.summary.completedTrades >= grid.minTrades) {
      ranked.push({ ...candidate, training: { returnPct: result.summary.totalReturnPct,
        maxDrawdownPct: result.summary.maxDrawdownPct, completedTrades: result.summary.completedTrades,
        openShares: result.summary.openShares } });
    }
    if (i % 10 === 9) await new Promise(resolve => setImmediate(resolve));
  }
  ranked.sort((a, b) => b.training.returnPct - a.training.returnPct ||
    a.training.maxDrawdownPct - b.training.maxDrawdownPct || a.shortWindow - b.shortWindow || a.longWindow - b.longWindow);
  const top = ranked.slice(0, 10).map((item, index) => {
    const result = simulateEquity(bars, { ...values, shortWindow: item.shortWindow, longWindow: item.longWindow, strategy: 'sma-cross' });
    return { rank: index + 1, ...item, later: periodStats(result, splitIndex, result.curve[splitIndex - 1].equity) };
  });
  const benchmark = simulateEquity(bars, values, 'buy-and-hold');
  return { candidatesTested: candidates.length, candidatesMeetingTradeMinimum: ranked.length,
    training: { first: bars[0].timestamp, last: bars[splitIndex - 1].timestamp, bars: splitIndex },
    later: { first: bars[splitIndex].timestamp, last: bars.at(-1).timestamp, bars: bars.length - splitIndex },
    benchmark: { trainingReturnPct: round((benchmark.curve[splitIndex - 1].equity / Number(values.startingCash) - 1) * 100),
      later: periodStats(benchmark, splitIndex, benchmark.curve[splitIndex - 1].equity) },
    top, methodology: 'Ranked only by earlier-period total return. Later-period results continue the same simulated position and are shown only for the ten training leaders. Repeatedly changing settings after viewing later results can still overfit. Daily close signals fill at the next open; whole shares, long only, same costs as the single run. Research only; no orders.' };
}

export function createEquitySweepService({ broker }) {
  if (!broker?.bars) throw new Error('Historical broker bar reader required');
  return {
    config() { return { descriptor: sweepDescriptor, defaults: sweepDefaults, maxCombinations: 500 }; },
    async run(input = {}) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Search request must be an object');
      const values = validateEquityValues({ ...input.values, strategy: 'sma-cross' });
      const { grid, candidates } = validateSweepGrid(input.grid);
      const { bars, dataset } = await loadEquityDataset(broker, values);
      const result = await searchSmaParameters(bars, values, grid, candidates);
      return { parameters: { ...values, grid }, dataset, result };
    }
  };
}
