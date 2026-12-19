import { marketTime } from './parameter-rules.js';

const minuteOf = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));

export function regularRunnerBars(bars, calendar = null) {
  const schedules = calendar ? new Map(calendar.map(session => [session.date, {
    open: minuteOf(session.open), close: minuteOf(session.close) }])) : null;
  return bars.filter(bar => {
    const { day, minute } = marketTime(bar.timestamp);
    const schedule = schedules?.get(day);
    return schedules ? !!schedule && minute >= schedule.open && minute < schedule.close : minute >= 570 && minute < 960;
  });
}

export function sessionExitMinute(values, closeMinute) {
  if (!Number.isInteger(closeMinute) || closeMinute <= 575 || closeMinute > 960 || closeMinute % 5) {
    throw new Error('Broker session close is unavailable or invalid');
  }
  const configured = Number(values.forceExit.slice(0, 2)) * 60 + Number(values.forceExit.slice(3));
  return Math.min(configured, closeMinute - 5);
}

export function clockSessionClose(clock, day, marketTime) {
  const at = Date.parse(clock?.nextClose);
  if (!clock?.open || !Number.isFinite(at)) throw new Error('Broker clock did not provide an open session and next close');
  const close = marketTime(at);
  if (close.day !== day) throw new Error('Broker clock next close is not in the current trading session');
  return close.minute;
}
