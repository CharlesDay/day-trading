import { Breakout } from "./breakout.js";

function prime(model, bars) {
  let group;
  function finish() {
    if (group?.count === 5)
      model.prime({ high: group.high, low: group.low, close: group.close });
  }
  for (let j = 0; j < bars.length; j++) {
    const bar = bars[j];
    const key = Number.isFinite(bar.t)
      ? Math.floor(bar.t / 300000)
      : Math.floor(j / 5);
    if (group?.key !== key) {
      finish();
      group = { key, count: 0, high: -Infinity, low: Infinity };
    }
    group.count++;
    group.high = Math.max(group.high, bar.h);
    group.low = Math.min(group.low, bar.l);
    group.close = bar.c;
  }
  finish();
}

export function replay(
  days,
  {
    tick = 0.25,
    pointValue = 20,
    fee,
    slip = 0.25,
    stop = 2,
    trail = 3.5,
    exitMinute = 385,
    from = "",
    to = "9999",
    random,
    ...params
  } = {},
) {
  if (
    ![tick, pointValue, fee, slip, stop, trail, exitMinute].every(
      Number.isFinite,
    ) ||
    Math.min(tick, pointValue, stop) <= 0 ||
    Math.min(fee, slip, trail) < 0 ||
    !Number.isInteger(exitMinute) ||
    exitMinute < 0 ||
    exitMinute >= 390
  )
    throw Error("Invalid costs or distances");
  const model = new Breakout(params),
    trades = [];
  const distance = (m) => tick * Math.ceil((m * model.atr) / tick);
  let p;
  for (const { date, prelude, bars } of days) {
    if (date > to) break;
    prime(model, prelude);
    function exit(minute, price, reason) {
      const fill = price - p.side * slip;
      const net = (fill - p.entry) * p.side * pointValue - 2 * fee;
      trades.push({
        ...p,
        exitMinute: 570 + minute,
        fill,
        net,
        r: net / (p.risk * pointValue),
        reason,
      });
      p = null;
    }
    for (let j = 0; j < 390; j += 5) {
      let high = -Infinity,
        low = Infinity;
      for (let k = j; k < j + 5; k++) {
        const { o, h, l } = bars[k];
        if (p) {
          if (k === exitMinute) exit(k, o, "time");
          else if (p.side > 0 ? l <= p.level : h >= p.level)
            exit(
              k,
              p.side > 0 ? Math.min(o, p.level) : Math.max(o, p.level),
              "stop",
            );
        }
        high = Math.max(high, h);
        low = Math.min(low, l);
      }
      const sideSignal = model.close({
        slot: j / 5,
        open: bars[j].o,
        high,
        low,
        close: bars[j + 4].c,
      });
      if (p && trail) {
        p.extreme =
          p.side > 0 ? Math.max(p.extreme, high) : Math.min(p.extreme, low);
        const next = p.extreme - p.side * distance(trail);
        if (p.side * (next - p.level) > 0) p.level = next;
      }
      if (!p && sideSignal && date >= from) {
        const side = random ? (random() < 0.5 ? -1 : 1) : sideSignal;
        const entry = bars[j + 5].o + side * slip,
          risk = distance(stop);
        p = {
          date,
          minute: 575 + j,
          side,
          entry,
          risk,
          level: entry - side * risk,
          extreme: entry,
        };
      }
    }
  }
  return trades;
}

// Replays fixed entry timestamps independently. This is for the random-direction
// control, where every run must contain exactly the baseline strategy's entries.
export function replayEntries(
  days,
  entries,
  {
    tick = 0.25,
    pointValue = 20,
    fee,
    slip = 0.25,
    trail = 3.5,
    exitMinute = 385,
    random = () => 0.75,
  } = {},
) {
  const model = new Breakout(),
    trades = [];
  const byDay = Map.groupBy(entries, (e) => e.date);
  const distance = (m) => tick * Math.ceil((m * model.atr) / tick);
  for (const { date, prelude, bars } of days) {
    prime(model, prelude);
    const pending = new Map(
      (byDay.get(date) ?? []).map((e) => [e.minute - 570, e]),
    );
    const open = [];
    for (let j = 0; j < 390; j += 5) {
      const source = pending.get(j);
      if (source) {
        const side = random() < 0.5 ? -1 : 1,
          entry = bars[j].o + side * slip;
        open.push({
          ...source,
          side,
          entry,
          level: entry - side * source.risk,
          extreme: entry,
        });
      }
      let high = -Infinity,
        low = Infinity;
      for (let k = j; k < j + 5; k++) {
        const { o, h, l } = bars[k];
        for (let q = open.length - 1; q >= 0; q--) {
          const p = open[q];
          let fill, reason;
          if (k === exitMinute) {
            fill = o - p.side * slip;
            reason = "time";
          } else if (p.side > 0 ? l <= p.level : h >= p.level) {
            fill =
              (p.side > 0 ? Math.min(o, p.level) : Math.max(o, p.level)) -
              p.side * slip;
            reason = "stop";
          }
          if (reason) {
            const net = (fill - p.entry) * p.side * pointValue - 2 * fee;
            trades.push({
              ...p,
              exitMinute: 570 + k,
              fill,
              net,
              r: net / (p.risk * pointValue),
              reason,
            });
            open.splice(q, 1);
          }
        }
        high = Math.max(high, h);
        low = Math.min(low, l);
      }
      model.close({
        slot: j / 5,
        open: bars[j].o,
        high,
        low,
        close: bars[j + 4].c,
      });
      for (const p of open) {
        p.extreme =
          p.side > 0 ? Math.max(p.extreme, high) : Math.min(p.extreme, low);
        const next = p.extreme - p.side * distance(trail);
        if (p.side * (next - p.level) > 0) p.level = next;
      }
    }
  }
  return trades;
}

export function stats(trades) {
  let total = 0,
    peak = 0,
    dd = 0,
    losses = 0,
    streak = 0,
    highDate,
    days = 0;
  let gain = 0,
    pain = 0,
    gainDollars = 0,
    painDollars = 0,
    win = 0,
    loss = 0,
    net = 0;
  const yearly = {};
  const sorted = trades.map((t) => t.r).sort((a, b) => a - b),
    n = sorted.length;
  for (const { r, date, net: d } of trades) {
    net += d;
    total += r;
    const year = date.slice(0, 4);
    yearly[year] = (yearly[year] ?? 0) + r;
    highDate ??= date;
    days = Math.max(days, (Date.parse(date) - Date.parse(highDate)) / 86400000);
    if (total > peak) {
      peak = total;
      highDate = date;
    }
    dd = Math.max(dd, peak - total);
    if (r > 0) {
      gain += r;
      gainDollars += d;
      win++;
    }
    if (r < 0) {
      pain -= r;
      painDollars -= d;
      loss++;
    }
    losses = r < 0 ? losses + 1 : 0;
    streak = Math.max(streak, losses);
  }
  return {
    trades: n,
    totalR: total,
    net,
    yearly,
    winRate: n ? win / n : null,
    expectancyR: n ? total / n : null,
    avgWinR: win ? gain / win : null,
    avgLossMagnitudeR: loss ? pain / loss : null,
    rewardRisk: win && loss ? gain / win / (pain / loss) : null,
    rewardRiskDollars:
      win && loss ? gainDollars / win / (painDollars / loss) : null,
    profitFactor: loss ? gainDollars / painDollars : null,
    profitFactorR: loss ? gain / pain : null,
    maxDrawdownR: dd,
    longestLossStreak: streak,
    daysBetweenHighsOrLastTrade: days,
    medianR: n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : null,
    excludingBest5pctR: sorted
      .slice(0, Math.floor(0.95 * n))
      .reduce((a, b) => a + b, 0),
  };
}
