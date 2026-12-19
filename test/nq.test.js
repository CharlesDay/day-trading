import test from "node:test";
import assert from "node:assert/strict";
import { Breakout } from "../src/strategy/breakout.js";
import { replay, replayEntries, stats } from "../src/strategy/replay.js";
import { load, checks } from "../scripts/nq-backtest.js";
import { nqRequest } from "../scripts/databento-nq.js";
import {
  backtestDefaults,
  validateBacktestValues,
} from "../src/strategy/backtest-service.js";

function sample(side = 1) {
  const days = Array.from({ length: 15 }, (_, i) => ({
    date: "2026-01-" + String(i + 1).padStart(2, "0"),
    prelude: Array.from({ length: 120 }, () => ({
      o: 100,
      h: 101,
      l: 99,
      c: 100,
    })),
    bars: Array.from({ length: 390 }, () => ({
      o: 100,
      h: 101,
      l: 99,
      c: 100,
    })),
  }));
  const b = days.at(-1).bars;
  for (let i = 9; i < 390; i++) {
    const c = 100 + side * 4;
    b[i] = {
      o: i === 9 ? 100 : c,
      h: Math.max(100, c) + 1,
      l: Math.min(100, c) - 1,
      c,
    };
    if (i > 9) b[i] = { o: c, h: c + 1, l: c - 1, c };
  }
  return days;
}
for (const s of [1, -1])
  test("mirrored breakout, next open and timed liquidation " + s, () => {
    const days = sample(s);
    const bars = days.at(-1).bars;
    bars[10].o += s * 0.5;
    const [t] = replay(days, { fee: 2 });
    assert.equal(t.side, s);
    assert.equal(t.minute, 580);
    assert.equal(t.entry, 100 + s * 4.75);
    assert.equal(t.exitMinute, 955);
    assert.equal(t.reason, "time");
    assert.equal(t.net, -24);
    assert.equal(t.r, -24 / (20 * t.risk));
    bars[20] = {
      o: 100 - s * 4,
      h: 101 - s * 4,
      l: 99 - s * 4,
      c: 100 - s * 4,
    };
    const [gap] = replay(days, { fee: 2 });
    assert.equal(gap.entry, t.entry);
    assert.equal(gap.fill, 100 - s * 4.25);
    assert.equal(gap.exitMinute, 590);
    assert.ok(gap.r < -1);
  });
test("entry minute stop is active and trailing only tightens on closed bars", () => {
  const days = sample(),
    b = days.at(-1).bars;
  b[10].l = 95;
  const [t] = replay(days, { fee: 0 });
  assert.equal(t.exitMinute, 580);
  assert.equal(t.risk, 4.75);
  assert.equal(t.fill, t.entry - t.risk - 0.25);
  b[10].l = 103;
  b[14].h = 124;
  const [tr] = replay(days, { fee: 0 });
  assert.equal(tr.exitMinute, 585);
  assert.equal(replay(days, { fee: 0, trail: 0 })[0].reason, "time");
});
function signal(
  slot,
  {
    prior = 100,
    wick = 101,
    history = Array(20).fill(100),
    close = 104,
    params = {},
  } = {},
) {
  const m = new Breakout(params);
  for (let i = 0; i < 14 * 78 + slot; i++) {
    const c = history.at(i - 14 * 78 - slot) ?? prior;
    m.close({
      slot: i % 78,
      open: 100,
      high: Math.max(wick, c),
      low: Math.min(99, c),
      close: c,
    });
  }
  return m.close({ slot, open: 100, high: close, low: 99, close });
}
test("entry window uses candle end", () => {
  for (const [slot, want] of [
    [0, 0],
    [1, 1],
    [65, 1],
    [66, 0],
  ])
    assert.equal(signal(slot), want);
});
test("prior highs, strict efficiency and same-slot noise", () => {
  assert.equal(signal(1, { wick: 104 }), 0);
  assert.equal(signal(1, { prior: 110 }), 0);
  const history = Array(20).fill(100);
  history[1] = 97;
  assert.equal(signal(1, { history }), 0);
  assert.equal(signal(1, { history, params: { threshold: 0.39 } }), 1);
  assert.equal(signal(1, { params: { ma: 1 } }), 0);
});
test("warmup prevents trading", () =>
  assert.deepEqual(replay(sample().slice(1), { fee: 0 }), []));
test("statistics use net R", () => {
  const s = stats(
    [2, -1, -0.5, 3].map((r, i) => ({
      r,
      net: 100 * r,
      date: "2020-01-0" + (i + 1),
    })),
  );
  assert.equal(s.maxDrawdownR, 1.5);
  assert.equal(s.rewardRisk, 2.5 / 0.75);
  assert.equal(s.medianR, 0.75);
  assert.equal(s.longestLossStreak, 2);
  assert.equal(s.expectancyR, 0.875);
  assert.equal(s.profitFactor, 5 / 1.5);
});
test("UTC minutes across daylight saving and missing rows", async () => {
  const lines = ["timestamp,open,high,low,close"];
  for (let i = 1; i <= 24; i++) {
    const d = Date.UTC(2026, 2, i, i < 8 ? 12 : 11, 30);
    if ([0, 6].includes(new Date(d).getUTCDay())) continue;
    for (let j = 0; j < 510; j++)
      lines.push(new Date(d + j * 60000).toISOString() + ",100,101,99,100");
  }
  const { days } = await load(lines);
  assert.equal(days.length, 17);
  lines.pop();
  await assert.rejects(load(lines), /incomplete/);
  assert.equal((await load(lines, { skip: true })).skipped.length, 1);
  lines.push(lines.at(-1));
  await assert.rejects(load(lines), /unordered/);
});
test("robustness runner", () => {
  const a = checks(sample(), { fee: 2 });
  assert.equal(a.grid.length, 80);
  assert.equal(a.randomR.length, 100);
  assert.deepEqual(a, checks(sample(), { fee: 2 }));
});
test("random-direction control preserves baseline entry timestamps", () => {
  const days = sample(),
    baseline = replay(days, { fee: 2 });
  const random = replayEntries(days, baseline, { fee: 2, random: () => 0 });
  assert.equal(random.length, baseline.length);
  assert.deepEqual(
    random.map((x) => [x.date, x.minute]),
    baseline.map((x) => [x.date, x.minute]),
  );
  assert.ok(random.every((x) => x.side === -1));
});
test("future bars cannot alter an earlier entry", () => {
  const days = sample(),
    first = replay(days, { fee: 2 })[0];
  days.at(-1).bars[200] = { o: 500, h: 600, l: 400, c: 550 };
  const changed = replay(days, { fee: 2 })[0];
  assert.deepEqual(
    [changed.date, changed.minute, changed.side, changed.entry, changed.risk],
    [first.date, first.minute, first.side, first.entry, first.risk],
  );
});
test("overnight futures candles warm the entry ATR", () => {
  const calm = sample();
  const calmRisk = replay(calm, { fee: 2 })[0].risk;
  const volatile = sample();
  for (const bar of volatile.at(-1).prelude.slice(-70, -50)) {
    bar.h = 500;
    bar.l = 1;
  }
  assert.ok(replay(volatile, { fee: 2 })[0].risk > calmRisk);
});
test("licensed-data request is fixed to NQ minute bars and the published dates", () => {
  assert.deepEqual(nqRequest, {
    dataset: "GLBX.MDP3",
    symbols: "NQ.v.0",
    schema: "ohlcv-1m",
    stype_in: "continuous",
    start: "2020-01-01T00:00:00Z",
    end: "2026-11-28T00:00:00Z",
  });
});
test("UI backtest defaults reproduce the supplied strategy settings", () => {
  assert.deepEqual(validateBacktestValues({}), backtestDefaults);
  assert.equal(validateBacktestValues({ maPeriod: "20" }).maPeriod, 20);
  assert.throws(() => validateBacktestValues({ unknown: 1 }), /Unknown/);
  assert.throws(
    () => validateBacktestValues({ entryStart: "09:41" }),
    /five-minute/,
  );
  assert.throws(
    () => validateBacktestValues({ entryEnd: "15:50", forceExit: "15:50" }),
    /must follow/,
  );
});
