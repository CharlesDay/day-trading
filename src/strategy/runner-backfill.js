import { marketTime } from './parameter-rules.js';
import { tradingDayStart } from '../time.js';
import { validateMinuteBars } from './runner-replay.js';

const minute = 60000;

export function liveCompletedCandle(candle, streamedBars) {
  const end = Date.parse(candle.timestamp);
  const live = new Set(streamedBars.map(bar => Date.parse(bar.timestamp)));
  return [1, 2, 3, 4, 5].every(offset => live.has(end - offset * minute));
}

export async function recoverRunnerBars({ stored, broker, symbol, feed, now, cache }) {
  const day = marketTime(now).day;
  const today = stored.filter(bar => marketTime(bar.timestamp).day === day);
  const streamed = new Set(today.map(bar => Date.parse(bar.timestamp)));
  const completed = Math.floor(now / (5 * minute)) * 5 * minute;
  const missingLatest = [1, 2, 3, 4, 5].some(offset => !streamed.has(completed - offset * minute));
  const staleStream = !today.length || now - Math.max(...streamed) > 120000;
  const lastFetch = cache.day === day ? cache.fetchedAt ?? 0 : 0;
  if (!lastFetch || now - lastFetch >= (missingLatest || staleStream ? minute : 5 * minute)) {
    cache.day = day; cache.fetchedAt = now; cache.error = null;
    try {
      const start = new Date(Date.parse(tradingDayStart(new Date(now))) + 570 * minute).toISOString();
      const end = new Date(now).toISOString();
      const history = []; const tokens = new Set(); let pageToken;
      do {
        const page = await broker.bars(symbol, { start, end, timeframe: '1Min', feed, adjustment: 'raw', pageToken });
        history.push(...page.bars);
        if (history.length > 450) throw new Error('Runner backfill exceeded one session of minute bars');
        pageToken = page.nextPageToken;
        if (pageToken && tokens.has(pageToken)) throw new Error('Runner backfill pagination did not advance');
        if (pageToken) tokens.add(pageToken);
        if (tokens.size > 3) throw new Error('Runner backfill page limit reached');
      } while (pageToken);
      if (history.length) validateMinuteBars(history);
      cache.bars = history.filter(bar => marketTime(bar.timestamp).day === day && Date.parse(bar.timestamp) < now);
    } catch (error) { cache.error = error.message; cache.bars = []; }
  }
  const merged = new Map();
  for (const bar of cache.day === day ? cache.bars ?? [] : []) merged.set(Date.parse(bar.timestamp), { ...bar, source: 'historical' });
  for (const bar of today) merged.set(Date.parse(bar.timestamp), { ...bar, source: 'stream' });
  const bars = [...merged.values()].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  return { bars, streamedBars: today, status: { day, fetchedAt: cache.fetchedAt ? new Date(cache.fetchedAt).toISOString() : null,
    historicalBars: cache.bars?.length ?? 0, streamBars: today.length,
    recoveredBars: bars.length - today.length, error: cache.error ?? null } };
}
