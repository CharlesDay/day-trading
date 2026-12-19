import { marketTime, validateRunnerValues } from './parameter-rules.js';
import { simulateRunnerReplay } from './runner-replay.js';
import { loadRunnerMinuteDataset, validateReplayValues } from './runner-replay-service.js';
import { regularRunnerBars } from './runner-session.js';

export const runnerSweepDescriptor = Object.freeze({ id: 'parameter-sma-intraday-search', version: '1.2.0',
  purpose: 'Training-only parameter ranking with a later untouched holdout; research only' });
export const SHORT_WINDOWS = Object.freeze([3, 4, 5, 6, 8, 10, 12]);
export const LONG_WINDOWS = Object.freeze([15, 18, 21, 25, 30, 36, 45]);

function defaults(now) {
  const to = new Date(now - 86400000).toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
  return { from, to, startingCash: 10000, slippageBps: 5, feePerOrder: 0 };
}

function splitSessions(bars, calendar) {
  const regular = regularRunnerBars(bars, calendar);
  const sessions = [...new Set(regular.map(bar => marketTime(bar.timestamp).day))];
  if (sessions.length < 10) throw new Error('Parameter search needs at least ten sessions with minute bars');
  const trainingCount = Math.floor(sessions.length * 0.7);
  const lastTrainingDay = sessions[trainingCount - 1];
  const training = [], validation = [];
  for (const bar of regular) (marketTime(bar.timestamp).day <= lastTrainingDay ? training : validation).push(bar);
  return { training, validation, sessions, lastTrainingDay, firstValidationDay: sessions[trainingCount] };
}

export function runnerSummarySnapshot(summary) {
  return { completedTrades: summary.completedTrades, wins: summary.wins, losses: summary.losses,
    winRatePct: summary.winRatePct, totalReturnPct: summary.totalReturnPct,
    maxDrawdownPct: summary.maxDrawdownPct, endingEquity: summary.endingEquity,
    unfilledSignals: summary.unfilledSignals, completeCandles: summary.completeCandles };
}

export function searchRunnerParameters(bars, savedValues, model, calendar = null) {
  const values = validateRunnerValues(savedValues);
  const split = splitSessions(bars, calendar);
  const candidates = [];
  for (const shortWindow of SHORT_WINDOWS) for (const longWindow of LONG_WINDOWS) {
    const settings = { ...values, shortWindow, longWindow };
    const train = simulateRunnerReplay(split.training, settings, model, calendar);
    candidates.push({ shortWindow, longWindow, training: runnerSummarySnapshot(train.summary),
      eligible: train.summary.completedTrades >= 3 });
  }
  candidates.sort((a, b) => Number(b.eligible) - Number(a.eligible) ||
    b.training.endingEquity - a.training.endingEquity ||
    a.training.maxDrawdownPct - b.training.maxDrawdownPct ||
    a.shortWindow - b.shortWindow || a.longWindow - b.longWindow);
  const leaders = candidates.filter(candidate => candidate.eligible).slice(0, 10);
  for (const candidate of leaders) {
    const settings = { ...values, shortWindow: candidate.shortWindow, longWindow: candidate.longWindow };
    candidate.validation = runnerSummarySnapshot(simulateRunnerReplay(split.validation, settings, model, calendar).summary);
  }
  const baselineTraining = simulateRunnerReplay(split.training, values, model, calendar);
  const baselineValidation = simulateRunnerReplay(split.validation, values, model, calendar);
  const winner = leaders[0] ?? null;
  const winningReplay = winner ? simulateRunnerReplay(split.validation,
    { ...values, shortWindow: winner.shortWindow, longWindow: winner.longWindow }, model, calendar) : null;
  const costSensitivity = winner ? [0, 5, 10, 20].map(additionalSlippageBps => {
    if (additionalSlippageBps === 0) return { additionalSlippageBps, slippageBps: Number(model.slippageBps),
      leader: winner.validation, savedSettings: runnerSummarySnapshot(baselineValidation.summary) };
    const stressedModel = { ...model, slippageBps: Number(model.slippageBps) + additionalSlippageBps };
    const leaderValues = { ...values, shortWindow: winner.shortWindow, longWindow: winner.longWindow };
    return { additionalSlippageBps, slippageBps: stressedModel.slippageBps,
      leader: runnerSummarySnapshot(simulateRunnerReplay(split.validation, leaderValues, stressedModel, calendar).summary),
      savedSettings: runnerSummarySnapshot(simulateRunnerReplay(split.validation, values, stressedModel, calendar).summary) };
  }) : [];
  return { split: { sessions: split.sessions.length, trainingSessions: split.sessions.indexOf(split.firstValidationDay),
    validationSessions: split.sessions.length - split.sessions.indexOf(split.firstValidationDay),
    trainingThrough: split.lastTrainingDay, validationFrom: split.firstValidationDay,
    trainingBars: split.training.length, validationBars: split.validation.length },
    grid: { shortWindows: SHORT_WINDOWS, longWindows: LONG_WINDOWS, candidates: candidates.length,
      eligible: candidates.filter(candidate => candidate.eligible).length, minimumTrainingTrades: 3 },
    savedSettings: { shortWindow: values.shortWindow, longWindow: values.longWindow,
      training: runnerSummarySnapshot(baselineTraining.summary), validation: runnerSummarySnapshot(baselineValidation.summary) },
    candidates, leader: winner ? { shortWindow: winner.shortWindow, longWindow: winner.longWindow,
      training: winner.training, validation: winner.validation } : null,
    trades: winningReplay?.trades ?? [], curve: winningReplay?.curve ?? [], costSensitivity,
    methodology: '49 fixed short/long window combinations are ranked only on earlier sessions by modeled training return; at least three completed training trades are required. The ten eligible training leaders are then evaluated on later sessions. The saved runner settings are evaluated on both periods as a baseline. Validation results never affect ranking. The leader and saved settings are also rerun on the same holdout at configured slippage plus 5, 10 and 20 basis points; this stress display does not affect ranking. Each period starts from the same cash balance; the split is not a continuous account simulation. No broker risk, spread, partial fills, dividends, corporate actions or market impact are modeled. Research only; no orders.' };
}

export function createRunnerSweepService({ broker, feed, now = () => Date.now() }) {
  return { config(runner) { return { descriptor: runnerSweepDescriptor, defaults: defaults(now()),
    runnerValues: runner.values, runnerVersion: runner.version, feed,
    grid: { shortWindows: SHORT_WINDOWS, longWindows: LONG_WINDOWS, combinations: SHORT_WINDOWS.length * LONG_WINDOWS.length },
    note: 'Earlier sessions rank candidates; later sessions are displayed separately. No orders are submitted.' }; },
    async run(input, runner) {
      const model = validateReplayValues(input, now());
      if ((Date.parse(model.to) - Date.parse(model.from)) / 86400000 < 14) {
        throw new Error('Choose at least 14 calendar days for the train/holdout search');
      }
      const { bars, calendar, dataset } = await loadRunnerMinuteDataset(broker, { symbol: runner.values.symbol,
        from: model.from, to: model.to, feed });
      const result = searchRunnerParameters(bars, runner.values, model, calendar);
      return { parameters: { ...model, runner: runner.values, runnerVersion: runner.version, feed,
        searchGrid: { shortWindows: SHORT_WINDOWS, longWindows: LONG_WINDOWS } },
        dataset: { ...dataset, ...result.split }, result };
    } };
}
