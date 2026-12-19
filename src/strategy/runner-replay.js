import Decimal from 'decimal.js';
import { completedFiveMinuteBars, evaluateRunner, marketTime, validateRunnerValues } from './parameter-rules.js';

const D = value => new Decimal(value);
const round = value => D(value).toDecimalPlaces(2).toNumber();
const minuteOf = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));

export function validateMinuteBars(bars) {
  if (!Array.isArray(bars) || !bars.length) throw new Error('No historical minute bars are available for this range');
  let previous = -Infinity;
  for (const bar of bars) {
    const at = Date.parse(bar.timestamp);
    const [open, high, low, close, volume] = ['open', 'high', 'low', 'close', 'volume'].map(key => Number(bar[key]));
    if (!Number.isFinite(at) || at <= previous || at % 60000 !== 0 ||
      ![open, high, low, close, volume].every(Number.isFinite) ||
      Math.min(open, high, low, close) <= 0 || volume < 0 || high < Math.max(open, close) ||
      low > Math.min(open, close)) throw new Error('Historical minute bars must be ordered, unique and valid OHLCV');
    previous = at;
  }
  return bars;
}

export function simulateRunnerReplay(minuteBars, inputValues, model) {
  const values = validateRunnerValues(inputValues);
  validateMinuteBars(minuteBars);
  const slip = D(model.slippageBps).div(10000), fee = D(model.feePerOrder);
  const regular = minuteBars.filter(bar => {
    const minute = marketTime(bar.timestamp).minute;
    return minute >= 570 && minute < 960;
  });
  const candles = completedFiveMinuteBars(regular, Infinity);
  if (!candles.length) throw new Error('No complete five-minute candles were found in regular sessions');
  const byMinute = new Map(regular.map(bar => [Date.parse(bar.timestamp), bar]));
  const byDay = new Map();
  for (const bar of regular) {
    const day = marketTime(bar.timestamp).day;
    const list = byDay.get(day) ?? [];
    list.push(bar); byDay.set(day, list);
  }
  const candlesByDay = new Map();
  for (const candle of candles) {
    const list = candlesByDay.get(candle.day) ?? [];
    list.push(candle); candlesByDay.set(candle.day, list);
  }
  let cash = D(model.startingCash), shares = 0, entry = null, feesPaid = D(0);
  let signals = 0, unfilledSignals = 0, overnightCarries = 0;
  const trades = [], curve = [];
  const close = (bar, reason) => {
    const price = D(bar.open).mul(D(1).minus(slip));
    const proceeds = price.mul(shares).minus(fee);
    cash = cash.plus(proceeds); feesPaid = feesPaid.plus(fee);
    const pnl = proceeds.minus(entry.cost);
    trades.push({ entryAt: entry.timestamp, exitAt: bar.timestamp, quantity: shares,
      entryPrice: round(entry.price), exitPrice: round(price), pnl: round(pnl),
      returnPct: round(pnl.div(entry.cost).mul(100)), reason });
    shares = 0; entry = null;
  };
  for (const [day, dayBars] of byDay) {
    if (shares) {
      const recovery = dayBars.find(bar => marketTime(bar.timestamp).minute >= 571);
      if (recovery) close(recovery, 'Overnight recovery after missed exit');
    }
    const seen = [];
    for (const candle of candlesByDay.get(day) ?? []) {
      seen.push(candle);
      const candleMinute = marketTime(candle.timestamp).minute;
      if (shares && candleMinute > minuteOf(values.forceExit)) {
        const exit = dayBars.find(bar => marketTime(bar.timestamp).minute >= minuteOf(values.forceExit) + 1);
        if (exit) close(exit, 'Forced intraday exit');
      }
      curve.push({ timestamp: candle.timestamp, equity: round(cash.plus(D(candle.close).mul(shares))) });
      if (candleMinute > minuteOf(values.forceExit)) continue;
      const decision = evaluateRunner(seen, values, shares);
      if (decision.action === 'HOLD') continue;
      signals++;
      // A live five-minute candle completes two seconds after its boundary. Use the
      // following minute's open, never the open at the signal timestamp.
      const fill = byMinute.get(Date.parse(candle.timestamp) + 60000);
      if (!fill || marketTime(fill.timestamp).day !== day) { unfilledSignals++; continue; }
      if (decision.action === 'BUY') {
        const quantity = Math.floor(values.maxNotionalUsd / (Number(candle.close) * 1.02));
        const price = D(fill.open).mul(D(1).plus(slip));
        const cost = price.mul(quantity).plus(fee);
        if (!quantity || cost.gt(cash)) { unfilledSignals++; continue; }
        cash = cash.minus(cost); feesPaid = feesPaid.plus(fee); shares = quantity;
        entry = { timestamp: fill.timestamp, price, cost };
      } else if (shares) close(fill, decision.reason);
    }
    if (shares) {
      const exit = dayBars.find(bar => marketTime(bar.timestamp).minute >= minuteOf(values.forceExit) + 1);
      if (exit) close(exit, 'Forced intraday exit');
      else overnightCarries++;
    }
    const last = dayBars.at(-1);
    curve.push({ timestamp: last.timestamp, equity: round(cash.plus(D(last.close).mul(shares))) });
  }
  const finalClose = D(regular.at(-1).close);
  const endingEquity = round(cash.plus(finalClose.mul(shares)));
  let peak = Number(model.startingCash), maxDrawdownPct = 0;
  for (const point of curve) {
    peak = Math.max(peak, point.equity);
    maxDrawdownPct = Math.max(maxDrawdownPct, (peak - point.equity) / peak * 100);
  }
  const wins = trades.filter(trade => trade.pnl > 0).length;
  return { summary: { startingCash: round(model.startingCash), endingEquity,
    totalReturnPct: round(D(endingEquity).div(model.startingCash).minus(1).mul(100)),
    maxDrawdownPct: round(maxDrawdownPct), completedTrades: trades.length, wins,
    losses: trades.filter(trade => trade.pnl < 0).length, breakeven: trades.filter(trade => trade.pnl === 0).length,
    winRatePct: trades.length ? round(D(wins).div(trades.length).mul(100)) : null,
    realizedPnl: round(trades.reduce((total, trade) => total + trade.pnl, 0)), feesPaid: round(feesPaid),
    signals, unfilledSignals, overnightCarries, openShares: shares, sessions: byDay.size,
    minuteBars: regular.length, completeCandles: candles.length },
    trades, curve, openPosition: entry ? { entryAt: entry.timestamp, quantity: shares,
      entryPrice: round(entry.price), unrealizedPnl: round(finalClose.mul(shares).minus(entry.cost)) } : null };
}
