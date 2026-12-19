import { marketTime, validateRunnerValues } from './parameter-rules.js';
import { simulateRunnerReplay } from './runner-replay.js';
import { loadRunnerMinuteDataset, validateReplayValues } from './runner-replay-service.js';
import { LONG_WINDOWS, SHORT_WINDOWS, runnerSummarySnapshot } from './runner-sweep.js';
import { regularRunnerBars } from './runner-session.js';

export const runnerWalkForwardDescriptor = Object.freeze({ id: 'parameter-sma-intraday-walk-forward', version: '1.1.0',
  purpose: 'Three expanding training windows with disjoint later holdouts; research only' });

function defaults(now) {
  const to = new Date(now - 86400000).toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
  return { from, to, startingCash: 10000, slippageBps: 5, feePerOrder: 0 };
}

function sessionsFrom(bars, calendar) {
  const byDay = new Map();
  for (const bar of regularRunnerBars(bars, calendar)) {
    const time = marketTime(bar.timestamp);
    const day = byDay.get(time.day) ?? [];
    day.push(bar); byDay.set(time.day, day);
  }
  const sessions = [...byDay.entries()].map(([date, rows]) => ({ date, rows }));
  if (sessions.length < 19) throw new Error('Walk-forward validation needs at least 19 sessions with minute bars');
  return sessions;
}

const money = value => Math.round(value * 100) / 100;

export function walkForwardRunner(bars, savedValues, model, calendar = null) {
  const values = validateRunnerValues(savedValues);
  const sessions = sessionsFrom(bars, calendar);
  const firstTraining = Math.max(10, Math.floor(sessions.length * 0.45));
  const block = Math.floor((sessions.length - firstTraining) / 3);
  const folds = [], trades = [];
  for (let index = 0; index < 3; index++) {
    const trainEnd = firstTraining + index * block;
    const testEnd = index === 2 ? sessions.length : trainEnd + block;
    const training = sessions.slice(0, trainEnd).flatMap(session => session.rows);
    const holdout = sessions.slice(trainEnd, testEnd).flatMap(session => session.rows);
    const candidates = [];
    for (const shortWindow of SHORT_WINDOWS) for (const longWindow of LONG_WINDOWS) {
      const settings = { ...values, shortWindow, longWindow };
      const summary = simulateRunnerReplay(training, settings, model, calendar).summary;
      if (summary.completedTrades >= 3) candidates.push({ shortWindow, longWindow,
        training: runnerSummarySnapshot(summary) });
    }
    candidates.sort((a, b) => b.training.endingEquity - a.training.endingEquity ||
      a.training.maxDrawdownPct - b.training.maxDrawdownPct ||
      a.shortWindow - b.shortWindow || a.longWindow - b.longWindow);
    const leader = candidates[0] ?? null;
    const baseline = simulateRunnerReplay(holdout, values, model, calendar);
    const chosen = leader ? simulateRunnerReplay(holdout,
      { ...values, shortWindow: leader.shortWindow, longWindow: leader.longWindow }, model, calendar) : null;
    if (chosen) trades.push(...chosen.trades.map(trade => ({ fold: index + 1,
      shortWindow: leader.shortWindow, longWindow: leader.longWindow, ...trade })));
    folds.push({ number: index + 1, trainingFrom: sessions[0].date,
      trainingThrough: sessions[trainEnd - 1].date, holdoutFrom: sessions[trainEnd].date,
      holdoutThrough: sessions[testEnd - 1].date, trainingSessions: trainEnd,
      holdoutSessions: testEnd - trainEnd, eligibleCandidates: candidates.length,
      leader: leader ? { ...leader, holdout: runnerSummarySnapshot(chosen.summary) } : null,
      savedSettings: { shortWindow: values.shortWindow, longWindow: values.longWindow,
        holdout: runnerSummarySnapshot(baseline.summary) } });
  }
  const selected = folds.filter(fold => fold.leader);
  const leaderHoldoutNet = money(selected.reduce((sum, fold) => sum +
    fold.leader.holdout.endingEquity - model.startingCash, 0));
  const savedHoldoutNet = money(selected.reduce((sum, fold) => sum +
    fold.savedSettings.holdout.endingEquity - model.startingCash, 0));
  return { sessions: sessions.length, folds, summary: {
    foldsWithLeader: selected.length, leaderPositiveFolds: selected.filter(fold => fold.leader.holdout.endingEquity > model.startingCash).length,
    leaderHoldoutNet, savedHoldoutNet, leaderHoldoutTrades: selected.reduce((sum, fold) => sum + fold.leader.holdout.completedTrades, 0),
    savedHoldoutTrades: selected.reduce((sum, fold) => sum + fold.savedSettings.holdout.completedTrades, 0) },
    trades, methodology: 'Three expanding training windows each rank the same 49 fixed average pairs using only past sessions. At least three training trades are required. Each winner is then replayed on its own later, nonoverlapping holdout, alongside the unchanged saved runner settings. Earlier holdouts may enter later training windows; no future holdout enters its own training window. Each holdout restarts from the same cash balance; pooled net figures sum the same folds with an eligible leader and are not an account equity curve. Reusing these dates to tune settings can still overfit. No broker orders or runner changes.' };
}

export function createRunnerWalkForwardService({ broker, feed, now = () => Date.now() }) {
  return { config(runner) { return { descriptor: runnerWalkForwardDescriptor, defaults: defaults(now()),
    runnerValues: runner.values, runnerVersion: runner.version, feed,
    note: 'Three expanding training windows and disjoint later holdouts. Research only; no orders.' }; },
    async run(input, runner) {
      const model = validateReplayValues(input, now());
      if ((Date.parse(model.to) - Date.parse(model.from)) / 86400000 < 25) {
        throw new Error('Choose at least 25 calendar days for walk-forward validation');
      }
      const { bars, calendar, dataset } = await loadRunnerMinuteDataset(broker, { symbol: runner.values.symbol,
        from: model.from, to: model.to, feed });
      const result = walkForwardRunner(bars, runner.values, model, calendar);
      return { parameters: { ...model, runner: runner.values, runnerVersion: runner.version, feed,
        grid: { shortWindows: SHORT_WINDOWS, longWindows: LONG_WINDOWS } },
        dataset: { ...dataset, sessions: result.sessions }, result };
    } };
}
