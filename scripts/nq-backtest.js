import { createReadStream, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { replay, replayEntries, stats } from "../src/strategy/replay.js";

const ny = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
function inNewYork(ts, ms) {
  const explicit = ts.match(
    /^(\d{4}-\d\d-\d\d)[ T](\d\d):(\d\d):00(?:\.0+)?[+-]\d\d:?\d\d$/,
  );
  if (explicit)
    return {
      date: explicit[1],
      minute: Number(explicit[2]) * 60 + Number(explicit[3]),
    };
  const p = Object.fromEntries(
    ny.formatToParts(ms).map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minute: Number(p.hour) * 60 + Number(p.minute),
  };
}
export async function load(lines, { skip = false } = {}) {
  let columns,
    current,
    last = -Infinity,
    rows = 0;
  const days = [],
    skipped = [];
  let pending = [];
  function finish() {
    if (!current) return;
    if (current.bars.length !== 390) {
      if (!skip)
        throw Error(
          current.date +
            " incomplete session, " +
            current.bars.length +
            " regular-session minutes",
        );
      skipped.push(current.date);
      pending = [...current.prelude, ...current.bars, ...pending];
    } else {
      const gap = current.bars.some(
        (bar, i) => i > 0 && bar.t - current.bars[i - 1].t !== 60000,
      );
      if (gap) {
        if (!skip) throw Error(current.date + " has a regular-session gap");
        skipped.push(current.date);
        pending = [...current.prelude, ...current.bars, ...pending];
      } else days.push(current);
    }
    current = undefined;
  }
  for await (const line of lines) {
    if (!line.trim()) continue;
    const fields = line.replaceAll('"', "").split(",");
    if (!columns) {
      const timeColumn = ["timestamp", "ts_event", "datetime"].find((k) =>
        fields.includes(k),
      );
      columns = [timeColumn, "open", "high", "low", "close"].map((k) =>
        fields.indexOf(k),
      );
      if (columns.includes(-1))
        throw Error("Expected timestamp or ts_event,open,high,low,close");
      continue;
    }
    rows++;
    const ts = fields[columns[0]],
      ms = Date.parse(ts);
    if (!Number.isFinite(ms) || ms <= last)
      throw Error("Invalid or unordered minute " + ts);
    last = ms;
    const local = inNewYork(ts, ms),
      minute = local.minute;
    const o = +fields[columns[1]],
      h = +fields[columns[2]],
      l = +fields[columns[3]],
      c = +fields[columns[4]];
    if (
      ![o, h, l, c].every(Number.isFinite) ||
      l <= 0 ||
      l > Math.min(o, c) ||
      h < Math.max(o, c)
    )
      throw Error("Bad OHLC " + ts);
    const bar = { t: ms, o, h, l, c };
    const weekday = new Date(local.date + "T12:00:00Z").getUTCDay();
    const regular = minute >= 570 && minute < 960 && weekday > 0 && weekday < 6;
    if (regular) {
      if (current?.date !== local.date) {
        finish();
        current = { date: local.date, prelude: pending, bars: [] };
        pending = [];
      }
      current.bars.push(bar);
    } else pending.push(bar);
  }
  finish();
  if (days.length < 15)
    throw Error("Need at least 15 complete regular sessions");
  return { days, skipped, rows };
}

export function checks(days, options) {
  let seed = 42;
  const random = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const run = (p) => stats(replay(days, { ...options, ...p })).totalR;
  const baseline = replay(days, options);
  const randomR = Array.from(
    { length: 100 },
    () => stats(replayEntries(days, baseline, { ...options, random })).totalR,
  ).sort((a, b) => a - b);
  const grid = [];
  for (const ma of [12, 14, 16, 18, 20])
    for (const lookback of [6, 8, 10, 12])
      for (const threshold of [0.35, 0.4, 0.45, 0.5])
        grid.push({
          ma,
          lookback,
          threshold,
          r: run({ ma, lookback, threshold }),
        });
  return {
    randomMedianR: (randomR[49] + randomR[50]) / 2,
    randomBestR: randomR.at(-1),
    randomR,
    profitable: grid.filter((t) => t.r > 0).length,
    worstR: Math.min(...grid.map((t) => t.r)),
    grid,
  };
}

if (import.meta.main) {
  const {
    values: v,
    positionals: [file],
  } = parseArgs({
    allowPositionals: true,
    options: {
      ...Object.fromEntries(
        ["fee", "tick", "pointValue", "from", "to", "anchor", "ledger"].map(
          (k) => [k, { type: "string" }],
        ),
      ),
      skip: { type: "boolean" },
      checks: { type: "boolean" },
    },
  });
  if (!file || !v.fee)
    throw Error("node scripts/nq-backtest.js data.csv --fee USD_PER_SIDE");
  const { days, skipped, rows } = await load(
    createInterface({ input: createReadStream(file), crlfDelay: Infinity }),
    v,
  );
  const tick = Number(v.tick ?? 0.25);
  const options = {
    fee: Number(v.fee),
    pointValue: Number(v.pointValue ?? 20),
    tick,
    slip: tick,
    from: v.from ?? days[0].date,
    to: v.to ?? days.at(-1).date,
    anchor: v.anchor ?? "gap",
  };
  const eligible = days
    .slice(14)
    .filter((d) => d.date >= options.from && d.date <= options.to);
  if (!eligible.length) throw Error("No eligible sessions after warmup");
  const start = performance.now(),
    trades = replay(days, options),
    elapsedMs = performance.now() - start;
  const report = {
    options,
    rows,
    skipped,
    sessions: eligible.length,
    first: eligible[0].date,
    last: eligible.at(-1).date,
    elapsedMs,
    baseline: stats(trades),
    fixedStop: stats(replay(days, { ...options, trail: 0 })),
    pointSlippage: stats(replay(days, { ...options, slip: 1 })),
  };
  if (v.checks) report.checks = checks(days, options);
  if (v.ledger)
    writeFileSync(v.ledger, JSON.stringify(trades, null, 2), { flag: "wx" });
  console.log(JSON.stringify(report, null, 2));
}
