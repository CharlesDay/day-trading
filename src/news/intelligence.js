import { randomUUID } from 'node:crypto';

export const NEWS_AGENT_VERSION = 'news-trend-1.0.0';
const SYMBOL = /^[A-Z][A-Z0-9.]{0,9}$/;
const LOOKBACK_MS = 48 * 60 * 60 * 1000;
const PRICE_MAX_AGE_MS = 20 * 60 * 1000;
const AUTO_INTERVAL_MS = 2 * 60 * 60 * 1000;
const OUTCOME_INTERVAL_MS = 60 * 60 * 1000;
const positiveWords = /\b(?:beats? (?:earnings|estimates|expectations)|raises? (?:guidance|outlook|forecast)|upgrades?|record (?:revenue|profit|sales)|approval|wins? contract|strong demand)\b/i;
const negativeWords = /\b(?:misses? (?:earnings|estimates|expectations)|cuts? (?:guidance|outlook|forecast)|downgrades?|recall|investigation|lawsuit|weak demand|loss widens|revenue falls)\b/i;

export function marketDay(value) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const round = value => Math.round(value * 10000) / 10000;
const average = rows => rows.reduce((sum, row) => sum + Number(row.close), 0) / rows.length;

// The score is deliberately transparent and conservative. It is a research observation,
// not an AI prediction or an executable trading signal.
export function evaluateNewsTrend({ symbol, now, price, bars, articles, feed }) {
  const at = new Date(now).toISOString();
  const day = marketDay(at);
  const completed = bars.filter(bar => Number.isFinite(Date.parse(bar.timestamp)) &&
    Date.parse(bar.timestamp) <= now && marketDay(bar.timestamp) < day && Number.isFinite(Number(bar.close)) && Number(bar.close) > 0)
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const recent = articles.filter(article => article.symbols?.includes(symbol) &&
    Number.isFinite(Date.parse(article.createdAt)) && Date.parse(article.createdAt) <= now &&
    Date.parse(article.createdAt) >= now - LOOKBACK_MS).slice(0, 20);
  const stories = recent.map(article => {
    const good = positiveWords.test(article.headline);
    const bad = negativeWords.test(article.headline);
    return { id: article.id, headline: article.headline, source: article.source, createdAt: article.createdAt,
      url: article.url, tone: good === bad ? 'unclear' : good ? 'positive' : 'negative' };
  });
  const positive = stories.filter(s => s.tone === 'positive').length;
  const negative = stories.filter(s => s.tone === 'negative').length;
  const enoughBars = completed.length >= 50;
  const sma20 = enoughBars ? average(completed.slice(-20)) : null;
  const sma50 = enoughBars ? average(completed.slice(-50)) : null;
  const close = enoughBars ? Number(completed.at(-1).close) : null;
  const closeFiveAgo = enoughBars ? Number(completed.at(-6).close) : null;
  const fiveDayChangePct = enoughBars ? round((close / closeFiveAgo - 1) * 100) : null;
  const bullishTrend = enoughBars && close > sma20 && sma20 > sma50 && fiveDayChangePct > 0;
  const bearishTrend = enoughBars && close < sma20 && sma20 < sma50 && fiveDayChangePct < 0;
  const verdict = !enoughBars || !Number.isFinite(Number(price?.price)) || Number(price.price) <= 0
    ? 'insufficient' : bullishTrend && positive >= 2 && negative === 0 ? 'bullish'
      : bearishTrend && negative >= 2 && positive === 0 ? 'bearish' : 'mixed';
  const priceAt = Date.parse(price?.timestamp);
  const freshPrice = Number.isFinite(priceAt) && priceAt <= now && now - priceAt <= PRICE_MAX_AGE_MS;
  const evidence = {
    provider: 'Alpaca', feed, price: Number(price?.price), priceAt: price?.timestamp ?? null,
    lastCompletedBarAt: completed.at(-1)?.timestamp ?? null, completedBars: completed.length,
    sma20: sma20 === null ? null : round(sma20), sma50: sma50 === null ? null : round(sma50),
    lastClose: close, fiveDayChangePct, positiveHeadlines: positive, negativeHeadlines: negative,
    stories,
  };
  const assessment = { verdict, trend: bullishTrend ? 'up' : bearishTrend ? 'down' : 'mixed',
    news: positive > negative ? 'positive' : negative > positive ? 'negative' : 'unclear',
    reason: verdict === 'insufficient' ? 'At least 50 completed daily bars and a valid trade price are required.'
      : verdict === 'bullish' ? 'Uptrend and two unopposed positive headlines agree.'
        : verdict === 'bearish' ? 'Downtrend and two unopposed negative headlines agree.'
          : 'Trend and recent headline evidence do not agree strongly enough.',
    priceFresh: freshPrice };
  return { symbol, version: NEWS_AGENT_VERSION, assessedAt: at, price: Number(price?.price),
    evidence, assessment, proposalEligible: verdict === 'bullish' && freshPrice };
}

export function outcomeFor(record, bars, now) {
  const assessedDay = marketDay(record.assessed_at);
  const today = marketDay(now);
  const future = bars.filter(bar => marketDay(bar.timestamp) > assessedDay && marketDay(bar.timestamp) < today &&
    Number.isFinite(Number(bar.close)) && Number(bar.close) > 0)
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const outcomes = { ...record.outcomes };
  for (const [key, count] of [['1d', 1], ['5d', 5]]) {
    if (outcomes[key] || future.length < count) continue;
    const bar = future[count - 1];
    const returnPct = round((Number(bar.close) / Number(record.price) - 1) * 100);
    const verdict = record.assessment.verdict;
    outcomes[key] = { close: Number(bar.close), barAt: bar.timestamp, returnPct,
      heldUp: verdict === 'bullish' ? returnPct > 0 : verdict === 'bearish' ? returnPct < 0 : null };
  }
  return outcomes;
}

export function createNewsIntelligence({ broker, news, store, engine, config, now = () => Date.now(), logger = console }) {
  let scanTimer;
  let outcomeTimer;
  let scanning = false;
  let settling = false;
  let lastScanAt = null;
  let lastError = null;
  const service = {
    status() { return { observing: Boolean(scanTimer), symbols: config.symbols, lastScanAt, lastError,
      execution: 'disabled', note: 'Approval records a review only. This worker cannot submit broker orders.' }; },
    async list({ symbol = '', limit = 30 } = {}) {
      if (symbol && !SYMBOL.test(symbol)) throw new Error('Invalid assessment symbol');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid assessment limit');
      return engine.run(async () => (await store.query(`SELECT * FROM news_assessments
        WHERE mode=$1 AND ($2::text='' OR symbol=$2) ORDER BY assessed_at DESC LIMIT $3`, [store.mode, symbol, limit])).rows);
    },
    async assess(inputSymbol, source = 'manual') {
      const symbol = String(inputSymbol ?? '').trim().toUpperCase();
      if (!SYMBOL.test(symbol)) throw new Error('Enter a valid stock or ETF ticker');
      if (!config.key) throw new Error('Connect an Alpaca account to assess news and trend');
      const at = now();
      const start = new Date(at - 115 * 86400000).toISOString();
      const [latest, history, headlines] = await Promise.all([
        broker.latest(symbol), broker.bars(symbol, { start, end: new Date(at).toISOString(), timeframe: '1Day', adjustment: 'raw' }),
        news.articles({ symbol, limit: 50, start: new Date(Math.floor((at - LOOKBACK_MS) / 3600000) * 3600000).toISOString() }),
      ]);
      const observed = evaluateNewsTrend({ symbol, now: at, price: latest, bars: history.bars,
        articles: headlines.items, feed: config.feed });
      if (!Number.isFinite(observed.price) || observed.price <= 0) throw new Error('No usable trade price for assessment');
      let portfolioClear = false;
      if (config.mode === 'paper' && observed.proposalEligible) {
        try {
          const [positions, orders] = await Promise.all([broker.positions(), broker.orders({ status: 'open' })]);
          portfolioClear = !positions.some(row => row.symbol === symbol && Number(row.qty) !== 0) &&
            !orders.some(row => row.symbol === symbol);
          if (!portfolioClear) observed.assessment.proposalGate = 'Existing broker position or open order for this ticker';
        } catch (error) {
          observed.assessment.proposalGate = `Portfolio check unavailable: ${error.message}`;
        }
      }
      return engine.run(async () => {
        if (source === 'automatic') {
          const prior = (await store.query(`SELECT assessed_at FROM news_assessments WHERE mode=$1 AND symbol=$2
            ORDER BY assessed_at DESC LIMIT 1`, [store.mode, symbol])).rows[0];
          if (prior && at - Date.parse(prior.assessed_at) < AUTO_INTERVAL_MS) return null;
        }
        let proposal = null;
        if (config.mode === 'paper' && observed.proposalEligible && portfolioClear) {
          const active = (await store.query(`SELECT symbol FROM news_assessments WHERE mode='paper'
            AND proposal IS NOT NULL AND review_status <> 'rejected' AND (proposal->>'expiresAt')::timestamptz > $1`,
          [new Date(at).toISOString()])).rows;
          const cap = Math.min(1000, config.risk.MAX_ORDER_VALUE, config.risk.MAX_POSITION_VALUE);
          const qty = Math.floor(cap / observed.price);
          if (active.length < 2 && !active.some(row => row.symbol === symbol) && qty >= 1) {
            proposal = { side: 'buy', qty, estimatedValue: round(qty * observed.price),
              expiresAt: new Date(at + 30 * 60000).toISOString(), status: 'review_only',
              note: 'Paper proposal only. Approval does not create a signal or place an order.' };
          }
          else observed.assessment.proposalGate = qty < 1 ? 'Price exceeds the separate proposal cap'
            : 'Two active proposals or another proposal for this ticker already exist';
        }
        const id = randomUUID();
        const row = (await store.query(`INSERT INTO news_assessments
          (id,mode,symbol,version,assessed_at,price,evidence,assessment,proposal)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [id, store.mode, symbol, observed.version, observed.assessedAt, observed.price,
          observed.evidence, observed.assessment, proposal])).rows[0];
        await store.event('news_assessment', { id, symbol, source, verdict: observed.assessment.verdict, proposal: Boolean(proposal) });
        return row;
      });
    },
    async review(id, decision) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Invalid assessment ID');
      if (!['approved', 'rejected'].includes(decision)) throw new Error('Choose approved or rejected');
      if (config.mode !== 'paper') throw new Error('Proposal review is paper-only');
      return engine.run(async () => {
        const row = (await store.query(`UPDATE news_assessments SET review_status=$3,reviewed_at=now()
          WHERE id=$1 AND mode=$2 AND proposal IS NOT NULL AND review_status='unreviewed'
          AND (proposal->>'expiresAt')::timestamptz > now() RETURNING *`, [id, store.mode, decision])).rows[0];
        if (!row) { const error = new Error('Proposal not found, already reviewed, or expired'); error.statusCode = 409; throw error; }
        await store.event('news_proposal_review', { id, symbol: row.symbol, decision, orderSubmitted: false });
        return row;
      });
    },
    async settlePending() {
      if (settling || !config.key) return 0;
      settling = true;
      try {
        const pending = await engine.run(async () => (await store.query(`SELECT * FROM news_assessments
          WHERE mode=$1 AND ((NOT (outcomes ? '1d') AND assessed_at < now() - interval '1 day')
            OR (NOT (outcomes ? '5d') AND assessed_at < now() - interval '6 days'))
            AND (outcome_checked_at IS NULL OR outcome_checked_at < now() - interval '6 hours')
          ORDER BY outcome_checked_at NULLS FIRST, assessed_at LIMIT 30`, [store.mode])).rows);
        let changed = 0;
        for (const record of pending) {
          try {
            const start = new Date(Date.parse(record.assessed_at) - 86400000).toISOString();
            const result = await broker.bars(record.symbol, { start, end: new Date(now()).toISOString(),
              timeframe: '1Day', adjustment: 'raw' });
            const outcomes = outcomeFor(record, result.bars, now());
            await engine.run(async () => {
              await store.query('UPDATE news_assessments SET outcomes=$3,outcome_checked_at=now() WHERE id=$1 AND mode=$2',
                [record.id, store.mode, outcomes]);
            });
            if (Object.keys(outcomes).length > Object.keys(record.outcomes).length) changed++;
          } catch (error) { logger.error({ event: 'news_outcome_error', id: record.id, message: error.message }); }
        }
        return changed;
      } finally { settling = false; }
    },
    start() {
      if (scanTimer || !config.key) return;
      const scan = async () => {
        if (scanning) return;
        scanning = true;
        try {
          for (const symbol of config.symbols.slice(0, 8)) {
            try { await service.assess(symbol, 'automatic'); }
            catch (error) { logger.error({ event: 'news_symbol_error', symbol, message: error.message }); }
          }
          lastScanAt = new Date(now()).toISOString(); lastError = null;
        } catch (error) { lastError = error.message; logger.error({ event: 'news_scan_error', message: error.message }); }
        finally { scanning = false; }
      };
      scanTimer = setInterval(scan, AUTO_INTERVAL_MS); scanTimer.unref?.();
      outcomeTimer = setInterval(() => service.settlePending().catch(error => {
        lastError = error.message; logger.error({ event: 'news_settlement_error', message: error.message });
      }), OUTCOME_INTERVAL_MS); outcomeTimer.unref?.();
      setTimeout(() => { scan(); service.settlePending().catch(() => {}); }, 5000).unref?.();
    },
    stop() { clearInterval(scanTimer); clearInterval(outcomeTimer); scanTimer = null; outcomeTimer = null; },
  };
  return service;
}
