import Decimal from 'decimal.js';

const D = value => new Decimal(value);
const round = value => D(value).toDecimalPlaces(2).toNumber();
const mean = (values, from, to) => values.slice(from, to).reduce((sum, value) => sum + value, 0) / (to - from);

export function validateDailyBars(bars, minimum = 2) {
  if (!Array.isArray(bars) || bars.length < minimum) throw new Error(`At least ${minimum} daily bars are required`);
  let prior = -Infinity;
  for (const bar of bars) {
    const at = Date.parse(bar.timestamp);
    const [open, high, low, close, volume] = ['open', 'high', 'low', 'close', 'volume'].map(key => Number(bar[key]));
    if (!Number.isFinite(at) || at <= prior || ![open, high, low, close, volume].every(Number.isFinite) ||
      Math.min(open, high, low, close) <= 0 || volume < 0 || high < Math.max(open, close) || low > Math.min(open, close)) {
      throw new Error('Historical bars must be ordered, unique, and contain valid OHLCV values');
    }
    prior = at;
  }
  return bars;
}

export function simulateEquity(bars, values, strategy = values.strategy) {
  validateDailyBars(bars, strategy === 'sma-cross' ? values.longWindow + 2 : 2);
  if (!['sma-cross', 'buy-and-hold'].includes(strategy)) throw new Error('Unsupported historical strategy');
  const slip = D(values.slippageBps).div(10000);
  const fee = D(values.feePerOrder);
  let cash = D(values.startingCash), shares = 0, entry = null, pending = null, feesPaid = D(0), signals = 0;
  const trades = [], curve = [], closes = [];
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i], open = D(bar.open), close = D(bar.close);
    if (pending === 'buy' && shares === 0) {
      const price = open.mul(D(1).plus(slip));
      const budget = cash.mul(values.allocationPct).div(100);
      const quantity = Decimal.max(0, budget.minus(fee)).div(price).floor().toNumber();
      if (quantity > 0) {
        cash = cash.minus(price.mul(quantity)).minus(fee);
        shares = quantity; feesPaid = feesPaid.plus(fee);
        entry = { timestamp: bar.timestamp, price: price.toNumber(), quantity, cost: price.mul(quantity).plus(fee) };
      }
    } else if (pending === 'sell' && shares > 0) {
      const price = open.mul(D(1).minus(slip));
      const proceeds = price.mul(shares).minus(fee);
      cash = cash.plus(proceeds); feesPaid = feesPaid.plus(fee);
      trades.push({ entryAt: entry.timestamp, exitAt: bar.timestamp, quantity: shares,
        entryPrice: round(entry.price), exitPrice: round(price), pnl: round(proceeds.minus(entry.cost)),
        returnPct: round(proceeds.div(entry.cost).minus(1).mul(100)) });
      shares = 0; entry = null;
    }
    pending = null;
    curve.push({ timestamp: bar.timestamp, equity: round(cash.plus(close.mul(shares))) });
    closes.push(close.toNumber());
    if (strategy === 'buy-and-hold') {
      if (i === 0) { pending = 'buy'; signals++; }
    } else if (i >= values.longWindow) {
      const currentShort = mean(closes, i + 1 - values.shortWindow, i + 1);
      const currentLong = mean(closes, i + 1 - values.longWindow, i + 1);
      const priorShort = mean(closes, i - values.shortWindow, i);
      const priorLong = mean(closes, i - values.longWindow, i);
      if (!shares && currentShort > currentLong && priorShort <= priorLong) { pending = 'buy'; signals++; }
      else if (shares && currentShort < currentLong && priorShort >= priorLong) { pending = 'sell'; signals++; }
    }
  }
  let peak = Number(values.startingCash), maxDrawdownPct = 0;
  for (const point of curve) {
    peak = Math.max(peak, point.equity);
    maxDrawdownPct = Math.max(maxDrawdownPct, (peak - point.equity) / peak * 100);
  }
  const endingEquity = curve.at(-1).equity;
  const returnRatio = endingEquity / Number(values.startingCash);
  const annualizedReturnPct = (returnRatio ** (252 / curve.length) - 1) * 100;
  const wins = trades.filter(trade => trade.pnl > 0).length;
  return { summary: { startingCash: round(values.startingCash), endingEquity, totalReturnPct: round((returnRatio - 1) * 100),
    annualizedReturnPct: round(annualizedReturnPct), maxDrawdownPct: round(maxDrawdownPct),
    completedTrades: trades.length, wins, losses: trades.filter(trade => trade.pnl < 0).length,
    winRatePct: trades.length ? round(wins / trades.length * 100) : null,
    realizedPnl: round(trades.reduce((sum, trade) => sum + trade.pnl, 0)), feesPaid: round(feesPaid),
    signals, openShares: shares, unfilledFinalSignal: pending },
  trades, curve, openPosition: entry ? { entryAt: entry.timestamp, quantity: shares, entryPrice: round(entry.price),
    unrealizedPnl: round(D(endingEquity).minus(cash).minus(entry.cost)) } : null };
}
