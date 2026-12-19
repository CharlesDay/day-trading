import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewsService } from '../src/news/service.js';

test('news service validates tickers, normalizes articles, and caches provider reads', async () => {
  const calls = [];
  let clock = 1000;
  const broker = { config: { feed: 'iex' }, async request(path) {
    calls.push(path);
    if (path.startsWith('/v1beta1/news')) return { news: [{ id: 7, headline: 'Update', summary: 'Details', source: 'wire',
      created_at: '2026-12-18T14:00:00Z', url: 'javascript:alert(1)', symbols: ['SPY', '<script>'] }] };
    if (path.includes('/movers')) return { gainers: [{ symbol: 'AAPL', price: 200, change: 2, percent_change: 1 }], losers: [] };
    return { SPY: { latestTrade: { p: 110, t: '2026-12-18T14:00:00Z' }, prevDailyBar: { c: 100 } } };
  } };
  const service = createNewsService({ broker, now: () => clock });
  const first = await service.articles({ symbol: 'SPY' });
  assert.equal(first.items[0].url, null);
  assert.deepEqual(first.items[0].symbols, ['SPY']);
  await service.articles({ symbol: 'SPY' });
  assert.equal(calls.length, 1);
  service.ingest({ id: 8, headline: 'Live headline', created_at: '2026-12-18T15:00:00Z', symbols: ['SPY'] });
  assert.equal((await service.articles({ symbol: 'SPY' })).items[0].headline, 'Live headline');
  clock += 30001;
  await service.articles({ symbol: 'SPY' });
  assert.equal(calls.length, 2);
  await assert.rejects(service.articles({ symbol: '../SPY' }), /Invalid news symbol/);
  await assert.rejects(service.articles({ limit: 51 }), /News limit/);
  const movers = await service.movers();
  assert.equal(movers.gainers[0].percentChange, 1);
  const watched = await service.watchlist();
  assert.equal(watched.items[0].symbol, 'SPY');
  assert.ok(Math.abs(watched.items[0].percentChange - 10) < 1e-9);
  assert.match(calls.at(-1), /feed=iex/);
});

test('news subscribers receive each streamed article once and can unsubscribe', async () => {
  const service = createNewsService({ broker: { config: {} } });
  const seen = [];
  const unsubscribe = service.subscribe(article => seen.push(article.id));
  const article = { T: 'n', id: 42, headline: 'Company raises guidance',
    created_at: '2026-12-18T15:00:00Z', symbols: ['SPY'] };
  service.ingest(article);
  service.ingest(article);
  await Promise.resolve();
  assert.deepEqual(seen, ['42']);
  unsubscribe();
  service.ingest({ ...article, id: 43 });
  await Promise.resolve();
  assert.deepEqual(seen, ['42']);
});
