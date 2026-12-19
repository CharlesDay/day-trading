import { marketTime } from './parameter-rules.js';

const clockMinute = value => {
  if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) throw new Error('Invalid broker calendar time');
  const [hour, minute] = value.split(':').map(Number);
  if (hour > 23 || minute > 59) throw new Error('Invalid broker calendar time');
  return hour * 60 + minute;
};
const clockText = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const percent = (part, whole) => Math.round(part / whole * 10000) / 100;

export function analyzeRunnerMinuteCoverage(bars, calendar) {
  if (!Array.isArray(calendar) || !calendar.length) throw new Error('Broker calendar is unavailable for this research range');
  const schedules = new Map();
  for (const session of calendar) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(session.date ?? '') || schedules.has(session.date)) {
      throw new Error('Broker calendar contains invalid or duplicate dates');
    }
    const open = clockMinute(session.open), close = clockMinute(session.close);
    if (open < 570 || close > 960 || close <= open || (close - open) % 5 !== 0) {
      throw new Error('Broker calendar has an unsupported regular session');
    }
    schedules.set(session.date, { open, close, observed: new Set() });
  }
  for (const bar of bars) {
    const { day, minute } = marketTime(bar.timestamp);
    const schedule = schedules.get(day);
    if (schedule && minute >= schedule.open && minute < schedule.close) schedule.observed.add(minute);
  }
  const sessions = [];
  let expectedMinutes = 0, observedMinutes = 0, expectedCandles = 0, completeCandles = 0;
  for (const [date, schedule] of schedules) {
    const expected = schedule.close - schedule.open;
    const observed = schedule.observed.size;
    let longestGap = 0, gap = 0;
    const firstMissing = [];
    for (let minute = schedule.open; minute < schedule.close; minute++) {
      if (schedule.observed.has(minute)) gap = 0;
      else {
        gap++; longestGap = Math.max(longestGap, gap);
        if (firstMissing.length < 5) firstMissing.push(clockText(minute));
      }
    }
    let complete = 0;
    for (let start = schedule.open; start < schedule.close; start += 5) {
      if ([0, 1, 2, 3, 4].every(offset => schedule.observed.has(start + offset))) complete++;
    }
    expectedMinutes += expected; observedMinutes += observed;
    expectedCandles += expected / 5; completeCandles += complete;
    sessions.push({ date, open: clockText(schedule.open), close: clockText(schedule.close), earlyClose: schedule.close < 960,
      expectedMinutes: expected, observedMinutes: observed, missingMinutes: expected - observed,
      coveragePct: percent(observed, expected), expectedCandles: expected / 5, completeCandles: complete,
      longestGapMinutes: longestGap, firstMissing });
  }
  sessions.sort((a, b) => a.date.localeCompare(b.date));
  const worst = sessions.reduce((a, b) => !a || b.coveragePct < a.coveragePct ? b : a, null);
  const status = sessions.every(session => session.coveragePct >= 98 && session.longestGapMinutes <= 5) ? 'good' :
    sessions.every(session => session.coveragePct >= 95 && session.longestGapMinutes <= 15) ? 'caution' : 'poor';
  return { status, expectedSessions: sessions.length, sessionsWithoutBars: sessions.filter(session => !session.observedMinutes).length,
    sessionsBelow95Pct: sessions.filter(session => session.coveragePct < 95).length,
    expectedMinutes, observedMinutes, missingMinutes: expectedMinutes - observedMinutes,
    coveragePct: percent(observedMinutes, expectedMinutes), expectedCandles, completeCandles,
    incompleteCandles: expectedCandles - completeCandles,
    worstSession: worst ? { date: worst.date, coveragePct: worst.coveragePct } : null, sessions,
    note: 'Coverage counts minutes with at least one bar during each Alpaca calendar regular session. IEX gaps may reflect no exchange trades, not necessarily a provider outage. A complete five-minute candle needs all five minute bars. Early closes use the calendar close time.' };
}
