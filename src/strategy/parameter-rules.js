const MARKET_ZONE = 'America/New_York';
const sessionFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: MARKET_ZONE,
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const runnerDefaults = Object.freeze({ symbol: 'SPY', shortWindow: 6, longWindow: 18,
  maxNotionalUsd: 800, entryStart: '09:45', entryEnd: '15:00', forceExit: '15:55' });

function minuteOfDay(value) {
  if (!/^\d{2}:\d{2}$/.test(value ?? '')) throw new Error('Times must be HH:MM in New York time');
  const [hour, minute] = value.split(':').map(Number);
  if (hour > 23 || minute > 59) throw new Error('Invalid New York time');
  return hour * 60 + minute;
}

export function marketTime(timestamp) {
  const parts = Object.fromEntries(sessionFormatter.formatToParts(new Date(timestamp)).map(part => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

export function validateRunnerValues(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Runner settings must be an object');
  const unknown = Object.keys(input).find(key => !(key in runnerDefaults));
  if (unknown) throw new Error(`Unknown runner setting: ${unknown}`);
  const values = { ...runnerDefaults, ...input, symbol: String(input.symbol ?? runnerDefaults.symbol).trim().toUpperCase() };
  if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(values.symbol)) throw new Error('Enter one stock or ETF ticker');
  for (const key of ['shortWindow', 'longWindow']) {
    values[key] = Number(values[key]);
    if (!Number.isInteger(values[key]) || values[key] < 2 || values[key] > 60) throw new Error(`${key} must be a whole number from 2 to 60`);
  }
  if (values.shortWindow >= values.longWindow) throw new Error('Short window must be shorter than long window');
  values.maxNotionalUsd = Number(values.maxNotionalUsd);
  if (!Number.isFinite(values.maxNotionalUsd) || values.maxNotionalUsd < 1 || values.maxNotionalUsd > 100000) throw new Error('Maximum order budget must be $1 to $100,000');
  const [start, end, exit] = [values.entryStart, values.entryEnd, values.forceExit].map(minuteOfDay);
  if (start < 570 || start >= end || end >= exit || exit > 955 || start % 5 || end % 5 || exit % 5) {
    throw new Error('Use five-minute times between 09:30 and 15:55, with entry start before end before forced exit');
  }
  return values;
}

export function completedFiveMinuteBars(minuteBars, now = Date.now()) {
  const groups = new Map();
  for (const bar of minuteBars) {
    const at = Date.parse(bar.timestamp);
    const close = Number(bar.close);
    if (!Number.isFinite(at) || !Number.isFinite(close) || close <= 0 || at % 60000 !== 0) continue;
    const local = marketTime(at);
    if (local.minute < 570 || local.minute >= 960) continue;
    const bucket = Math.floor(at / 300000) * 300000;
    const group = groups.get(bucket) ?? new Map();
    group.set(at, { at, close, day: local.day });
    groups.set(bucket, group);
  }
  return [...groups.entries()].flatMap(([start, rows]) => {
    if (now < start + 302000 || rows.size !== 5) return [];
    for (let index = 0; index < 5; index++) if (!rows.has(start + index * 60000)) return [];
    const last = rows.get(start + 4 * 60000);
    return [{ timestamp: new Date(start + 300000).toISOString(), close: last.close, day: last.day }];
  }).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}

function average(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }

export function evaluateRunner(bars, values, positionQty = 0) {
  const last = bars.at(-1);
  if (!last) return { action: 'HOLD', reason: 'No completed five-minute bar' };
  const local = marketTime(last.timestamp);
  const held = Number(positionQty) > 0;
  if (held && local.minute >= minuteOfDay(values.forceExit)) return { action: 'CLOSE_POSITION', reason: 'Forced intraday exit' };
  const session = bars.filter(bar => bar.day === last.day);
  if (session.length < values.longWindow + 1) return { action: 'HOLD', reason: 'Waiting for same-session moving-average warmup' };
  const window = session.slice(-values.longWindow - 1);
  if (window.some((bar, index) => index > 0 &&
    Date.parse(bar.timestamp) - Date.parse(window[index - 1].timestamp) !== 300000)) {
    return { action: 'HOLD', reason: 'Waiting for consecutive five-minute candles after a data gap' };
  }
  const closes = window.map(bar => Number(bar.close));
  const currentShort = average(closes.slice(-values.shortWindow));
  const currentLong = average(closes.slice(-values.longWindow));
  const previousShort = average(closes.slice(-values.shortWindow - 1, -1));
  const previousLong = average(closes.slice(-values.longWindow - 1, -1));
  const detail = { currentShort, currentLong, previousShort, previousLong };
  if (held && currentShort < currentLong && previousShort >= previousLong) return { action: 'CLOSE_POSITION', reason: 'Short average crossed below long average', detail };
  if (!held && local.minute >= minuteOfDay(values.entryStart) && local.minute <= minuteOfDay(values.entryEnd) &&
    currentShort > currentLong && previousShort <= previousLong) return { action: 'BUY', reason: 'Short average crossed above long average', detail };
  return { action: 'HOLD', reason: 'No eligible crossover', detail };
}
