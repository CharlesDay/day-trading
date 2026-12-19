import { ReconnectingStream } from '../market/streams.js';
const SYMBOL = /^[A-Z][A-Z0-9.]{0,9}$/;
const TTL_MS = 30000;
const WATCHLIST = ['SPY', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'META', 'GOOGL', 'TSLA'];

function safeLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

export function normalizeArticle(article) {
  return {
    id: String(article.id), headline: String(article.headline ?? ''), summary: String(article.summary ?? ''),
    source: String(article.source ?? ''), createdAt: article.created_at ?? null, updatedAt: article.updated_at ?? null,
    url: safeLink(article.url), symbols: Array.isArray(article.symbols) ? article.symbols.filter(s => typeof s === 'string' && SYMBOL.test(s)).slice(0, 20) : [],
  };
}

export function createNewsService({ broker, now = () => Date.now(), logger = console }) {
  const cache = new Map();
  const live = new Map();
  const subscribers = new Set();
  let stream = null;
  async function cached(key, load) {
    const prior = cache.get(key);
    if (prior && now() - prior.at < TTL_MS) return prior.value;
    if (prior?.pending) return prior.pending;
    const pending = load().then(value => { cache.set(key, { at: now(), value }); return value; })
      .catch(error => { cache.delete(key); throw error; });
    cache.set(key, { pending });
    return pending;
  }
  const service = {
    ingest(article) {
      const item = normalizeArticle(article);
      if (article.id == null || !item.headline || !Number.isFinite(Date.parse(item.createdAt))) return;
      const unseen = !live.has(item.id);
      live.set(item.id, item);
      while (live.size > 200) live.delete(live.keys().next().value);
      if (unseen) for (const subscriber of subscribers) {
        Promise.resolve().then(() => subscriber(item)).catch(error =>
          logger.error({ event: 'news_subscriber_error', message: error.message }));
      }
    },
    subscribe(subscriber) {
      subscribers.add(subscriber);
      return () => subscribers.delete(subscriber);
    },
    start() {
      if (stream || !broker.config?.key || !broker.config?.secret) return;
      stream = new ReconnectingStream({ url: 'wss://stream.data.alpaca.markets/v1beta1/news',
        authenticate: () => ({ action: 'auth', key: broker.config.key, secret: broker.config.secret }),
        receive: async (messages, send, ready) => {
          for (const message of messages) {
            if (message.T === 'error') throw new Error(`News stream error ${message.code}`);
            if (message.T === 'success' && message.msg === 'authenticated') send({ action: 'subscribe', news: ['*'] });
            if (message.T === 'subscription' && message.news?.includes('*')) ready();
            if (message.T === 'n') service.ingest(message);
          }
        },
        logger,
      });
      stream.start();
    },
    async stop() { await stream?.stop(); stream = null; },
    status() { return stream?.status ?? 'stopped'; },
    async articles({ symbol = '', limit = 30, start = null } = {}) {
      if (symbol && !SYMBOL.test(symbol)) throw new Error('Invalid news symbol');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error('News limit must be between 1 and 50');
      if (start !== null && !Number.isFinite(Date.parse(start))) throw new Error('Invalid news start time');
      const matching = [...live.values()].filter(item => !symbol || item.symbols.includes(symbol));
      let historical;
      try {
        historical = await cached(`news:${symbol}:${limit}:${start ?? ''}`, async () => {
          const query = new URLSearchParams({ sort: 'desc', limit: String(limit), ...(symbol ? { symbols: symbol } : {}),
            ...(start ? { start } : {}) });
          const data = await broker.request(`/v1beta1/news?${query}`, { data: true });
          return { items: (data.news ?? []).map(normalizeArticle), fetchedAt: new Date(now()).toISOString() };
        });
      } catch (error) {
        if (!matching.length) throw error;
        historical = { items: [], fetchedAt: null };
      }
      const items = [...new Map([...historical.items, ...matching].map(item => [item.id, item])).values()]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, limit);
      return { items, fetchedAt: historical.fetchedAt, symbol: symbol || null, provider: 'Alpaca', stream: service.status() };
    },
    async movers(top = 8) {
      if (!Number.isSafeInteger(top) || top < 1 || top > 20) throw new Error('Movers count must be between 1 and 20');
      return cached(`movers:${top}`, async () => {
        const data = await broker.request(`/v1beta1/screener/stocks/movers?top=${top}`, { data: true });
        const normalize = rows => (rows ?? []).filter(row => SYMBOL.test(row.symbol ?? '')).map(row => ({
          symbol: row.symbol, price: Number(row.price), change: Number(row.change), percentChange: Number(row.percent_change),
        })).filter(row => [row.price, row.change, row.percentChange].every(Number.isFinite));
        return { gainers: normalize(data.gainers), losers: normalize(data.losers), fetchedAt: new Date(now()).toISOString(), provider: 'Alpaca' };
      });
    },
    async watchlist() {
      return cached('watchlist', async () => {
        const query = new URLSearchParams({ symbols: WATCHLIST.join(','), feed: broker.config.feed });
        const snapshots = await broker.request(`/v2/stocks/snapshots?${query}`, { data: true });
        const items = WATCHLIST.flatMap(symbol => {
          const snapshot = snapshots[symbol];
          const price = Number(snapshot?.latestTrade?.p);
          const previousClose = Number(snapshot?.prevDailyBar?.c);
          if (!Number.isFinite(price) || !Number.isFinite(previousClose) || previousClose <= 0) return [];
          return [{ symbol, price, previousClose, change: price - previousClose,
            percentChange: (price / previousClose - 1) * 100, tradeAt: snapshot.latestTrade.t }];
        });
        return { items, fetchedAt: new Date(now()).toISOString(), feed: broker.config.feed, provider: 'Alpaca' };
      });
    },
  };
  return service;
}
