import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { createInterface } from "node:readline";
import { basename, resolve } from "node:path";
import { load, checks as robustnessChecks } from "../../scripts/nq-backtest.js";
import { replay, stats } from "./replay.js";

export const backtestDefaults = Object.freeze({
  maPeriod: 16,
  breakoutLookback: 8,
  efficiencyPeriod: 20,
  efficiencyThreshold: 0.4,
  noiseSessions: 14,
  noiseMultiplier: 1,
  atrPeriod: 14,
  initialStopAtr: 2,
  trailingStopAtr: 3.5,
  entryStart: "09:40",
  entryEnd: "15:00",
  forceExit: "15:55",
  noiseAnchor: "gap",
  tickSize: 0.25,
  pointValue: 20,
  slippageTicks: 1,
  feePerSide: 2.5,
  from: "2024-06-21",
  to: "2026-10-08",
});
export const backtestDescriptor = Object.freeze({
  id: "nq5m-breakout",
  version: "1.0.0",
});

const ranges = {
  maPeriod: [1, 200, true],
  breakoutLookback: [1, 200, true],
  efficiencyPeriod: [1, 200, true],
  efficiencyThreshold: [0, 1],
  noiseSessions: [1, 100, true],
  noiseMultiplier: [0, 10],
  atrPeriod: [1, 200, true],
  initialStopAtr: [0.1, 20],
  trailingStopAtr: [0, 30],
  tickSize: [0.000001, 100],
  pointValue: [0.000001, 10000],
  slippageTicks: [0, 100],
  feePerSide: [0, 1000],
};

function minute(value, name) {
  if (!/^\d\d:\d\d$/.test(value ?? ""))
    throw new Error(`${name} must be HH:MM`);
  const [hour, min] = value.split(":").map(Number);
  if (hour > 23 || min > 59 || min % 5)
    throw new Error(`${name} must use a five-minute boundary`);
  return hour * 60 + min;
}

export function validateBacktestValues(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Backtest values must be an object");
  const unknown = Object.keys(input).filter(
    (key) => !(key in backtestDefaults),
  );
  if (unknown.length)
    throw new Error(`Unknown backtest setting: ${unknown[0]}`);
  const values = { ...backtestDefaults, ...input };
  for (const [key, [min, max, integer]] of Object.entries(ranges)) {
    const value = Number(values[key]);
    if (
      !Number.isFinite(value) ||
      value < min ||
      value > max ||
      (integer && !Number.isInteger(value))
    )
      throw new Error(
        `${key} must be ${integer ? "an integer " : ""}between ${min} and ${max}`,
      );
    values[key] = value;
  }
  if (!["gap", "open"].includes(values.noiseAnchor))
    throw new Error("noiseAnchor must be gap or open");
  if (
    ![values.from, values.to].every((value) => /^\d{4}-\d\d-\d\d$/.test(value))
  )
    throw new Error("Backtest dates must be YYYY-MM-DD");
  if (values.from > values.to)
    throw new Error("The start date must not follow the end date");
  const start = minute(values.entryStart, "entryStart");
  const end = minute(values.entryEnd, "entryEnd");
  const exit = minute(values.forceExit, "forceExit");
  if (start < 575 || end > 950 || start > end)
    throw new Error("Entry times must run from 09:35 through 15:50");
  if (exit < 575 || exit > 955 || exit <= end)
    throw new Error(
      "The forced exit must follow the final entry and be no later than 15:55",
    );
  return values;
}

function options(values) {
  const entryStartMinute = minute(values.entryStart, "entryStart");
  const entryEndMinute = minute(values.entryEnd, "entryEnd");
  return {
    ma: values.maPeriod,
    lookback: values.breakoutLookback,
    efficiency: values.efficiencyPeriod,
    threshold: values.efficiencyThreshold,
    noiseSessions: values.noiseSessions,
    band: values.noiseMultiplier,
    atrPeriod: values.atrPeriod,
    entryStartSlot: (entryStartMinute - 575) / 5,
    entryEndSlot: (entryEndMinute - 575) / 5,
    anchor: values.noiseAnchor,
    stop: values.initialStopAtr,
    trail: values.trailingStopAtr,
    exitMinute: minute(values.forceExit, "forceExit") - 570,
    tick: values.tickSize,
    pointValue: values.pointValue,
    slip: values.tickSize * values.slippageTicks,
    fee: values.feePerSide,
    from: values.from,
    to: values.to,
  };
}

export function createBacktestService({
  file = resolve("data/nq-public-2024-2026.csv"),
} = {}) {
  let datasetPromise;
  let identityPromise;
  const identity = () =>
    (identityPromise ??= Promise.all([
      stat(file),
      new Promise((resolveHash, reject) => {
        const hash = createHash("sha256");
        createReadStream(file)
          .on("data", (chunk) => hash.update(chunk))
          .on("error", reject)
          .on("end", () => resolveHash(hash.digest("hex")));
      }),
    ]).then(([fileStat, sha256]) => ({
      name: "Public NQ continuous futures",
      file: basename(file),
      bytes: fileStat.size,
      sha256,
      from: backtestDefaults.from,
      to: backtestDefaults.to,
      provenance: "TradingView, Alford Labs, IBKR, and Yahoo front-month bars",
    })));
  const dataset = () =>
    (datasetPromise ??= load(
      createInterface({ input: createReadStream(file), crlfDelay: Infinity }),
      { skip: true },
    ));
  return {
    async config() {
      return {
        defaults: backtestDefaults,
        descriptor: backtestDescriptor,
        dataset: await identity(),
      };
    },
    async run(input = {}) {
      const values = validateBacktestValues(input.values);
      if (typeof input.checks !== "boolean")
        throw new Error("checks must be a boolean");
      const loaded = await dataset();
      const datasetIdentity = await identity();
      const runOptions = options(values);
      const eligible = loaded.days
        .slice(values.noiseSessions)
        .filter((day) => day.date >= values.from && day.date <= values.to);
      if (!eligible.length)
        throw new Error(
          "The selected dates do not contain enough sessions after noise-band warmup",
        );
      const started = performance.now();
      const trades = replay(loaded.days, runOptions);
      const result = {
        values,
        dataset: {
          ...datasetIdentity,
          rows: loaded.rows,
          sessions: eligible.length,
          first: eligible[0].date,
          last: eligible.at(-1).date,
          skipped: loaded.skipped,
        },
        elapsedMs: performance.now() - started,
        baseline: stats(trades),
        trades,
        fixedStop: stats(replay(loaded.days, { ...runOptions, trail: 0 })),
        pointSlippage: stats(replay(loaded.days, { ...runOptions, slip: 1 })),
      };
      if (input.checks)
        result.checks = robustnessChecks(loaded.days, runOptions);
      return result;
    },
  };
}
