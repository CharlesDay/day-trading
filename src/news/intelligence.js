import { randomUUID } from 'node:crypto';
import { createAiNewsAnalyst } from './ai-analysis.js';
import { scoreNewsAssessments } from './scorecard.js';

export const NEWS_AGENT_VERSION = 'news-trend-1.0.0';
const SYMBOL = /^[A-Z][A-Z0-9.]{0,9}$/;
const LOOKBACK_MS = 48 * 60 * 60 * 1000;
const PRICE_MAX_AGE_MS = 20 * 60 * 1000;
const AUTO_INTERVAL_MS = 2 * 60 * 60 * 1000;
const OUTCOME_INTERVAL_MS = 60 * 60 * 1000;
const NEWS_EVENT_INTERVAL_MS = 60 * 1000;
const NEWS_EVENT_DEBOUNCE_MS = 15 * 1000;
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

export function createNewsIntelligence({ broker, news, store, engine, config, acceptance = null, analyst = null, now = () => Date.now(), logger = console }) {
  const ai = analyst ?? createAiNewsAnalyst({ apiKey: config.openaiKey });
  const aiInFlight = new Map();
  let scanTimer;
  let outcomeTimer;
  let newsEventTimer;
  let newsEventDebounce;
  let unsubscribeNews;
  let scanning = false;
  let settling = false;
  let processingNewsEvents = false;
  let lastScanAt = null;
  let lastError = null;
  let lastNewsEventAt = null;
  let lastNewsEventError = null;
  const service = {
    status() { return { observing: Boolean(scanTimer), symbols: config.symbols, lastScanAt, lastError,
      eventDriven: Boolean(unsubscribeNews), lastNewsEventAt, lastNewsEventError,
      aiResearchAvailable: Boolean(config.openaiKey), aiModel: ai.model,
      execution: config.mode === 'paper' && config.newsPaperExecutionEnabled ? 'gated' : 'disabled',
      note: 'A reviewed proposal needs separate paper acceptance, an enabled paper execution setting, and an explicit submit action.' }; },
    async list({ symbol = '', limit = 30 } = {}) {
      if (symbol && !SYMBOL.test(symbol)) throw new Error('Invalid assessment symbol');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid assessment limit');
      return engine.run(async () => (await store.query(`SELECT * FROM news_assessments
        WHERE mode=$1 AND ($2::text='' OR symbol=$2) ORDER BY assessed_at DESC LIMIT $3`, [store.mode, symbol, limit])).rows);
    },
    async scorecard() {
      return engine.run(async () => scoreNewsAssessments((await store.query(
        'SELECT assessment,outcomes FROM news_assessments WHERE mode=$1', [store.mode])).rows));
    },
    async analyze(id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Invalid assessment ID');
      if (!config.openaiKey) { const error = new Error('Add OPENAI_API_KEY to .env and restart to use AI research'); error.statusCode = 503; throw error; }
      if (aiInFlight.has(id)) return aiInFlight.get(id);
      if (aiInFlight.size) { const error = new Error('Another AI analysis is in progress'); error.statusCode = 429; throw error; }
      const task = (async () => {
        const row = await engine.run(async () => (await store.query('SELECT * FROM news_assessments WHERE id=$1 AND mode=$2',
          [id, store.mode])).rows[0]);
        if (!row) { const error = new Error('Assessment not found'); error.statusCode = 404; throw error; }
        if (row.ai_analysis) return row;
        const analysis = await ai.analyze(row);
        return engine.run(() => store.transaction(async () => {
          const saved = (await store.query(`UPDATE news_assessments SET ai_analysis=$3,ai_analyzed_at=now()
            WHERE id=$1 AND mode=$2 AND ai_analysis IS NULL RETURNING *`, [id, store.mode, analysis])).rows[0];
          if (saved) await store.event('news_ai_analysis', { id, symbol: row.symbol,
            model: analysis.model, responseId: analysis.responseId, usage: analysis.usage });
          return saved ?? (await store.query('SELECT * FROM news_assessments WHERE id=$1 AND mode=$2', [id, store.mode])).rows[0];
        }));
      })();
      aiInFlight.set(id, task);
      try { return await task; } finally { aiInFlight.delete(id); }
    },
    async assess(inputSymbol, source = 'manual', eventArticleIds = []) {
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
        const persist = async () => {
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
          if (eventArticleIds.length) {
            await store.query(`UPDATE news_observed_articles
              SET assessed_at=now(),assessment_id=$3,last_error=NULL
              WHERE mode=$1 AND symbol=$2 AND article_id=ANY($4::text[]) AND assessed_at IS NULL`,
            [store.mode, symbol, id, eventArticleIds]);
          }
          await store.event('news_assessment', { id, symbol, source, verdict: observed.assessment.verdict, proposal: Boolean(proposal) });
          return row;
        };
        return eventArticleIds.length ? store.transaction(persist) : persist();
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
    async submitApproved(id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Invalid assessment ID');
      if (config.mode !== 'paper' || !config.newsPaperExecutionEnabled) {
        const error = new Error('News paper execution is disabled in .env'); error.statusCode = 403; throw error;
      }
      return engine.run(async () => {
        if (!(await acceptance?.current())?.verified) throw new Error('Complete and record the paper buy/close acceptance first');
        const row = (await store.query('SELECT * FROM news_assessments WHERE id=$1 AND mode=$2', [id, 'paper'])).rows[0];
        if (!row?.proposal || row.proposal.side !== 'buy' || row.assessment.verdict !== 'bullish' || row.review_status !== 'approved') {
          throw new Error('An approved bullish paper proposal is required');
        }
        if (row.execution && await store.signal(id)) return row;
        if (Date.parse(row.proposal.expiresAt) <= now()) throw new Error('Proposal expired; save and review a new assessment');
        if (!config.symbols.includes(row.symbol)) throw new Error('Add the ticker to Allowed symbols and restart first');
        const runtime = await store.state();
        if (!runtime.enabled || runtime.killSwitch || !engine.reconciled) throw new Error('Paper entries must be enabled and reconciled');
        const runner = (await store.query("SELECT state,values->>'symbol' AS symbol FROM parameter_runner WHERE mode='paper'")).rows[0];
        if (runner?.state === 'paper' && runner.symbol === row.symbol) throw new Error('Parameter runner already trades this ticker');
        const context = await engine.reconcile();
        const positions = context.positions; const openOrders = context.openOrders;
        const [market, clock] = await Promise.all([broker.latest(row.symbol), broker.clock()]);
        const owned = (await store.query(`SELECT s.payload->>'symbol' AS symbol,
          COALESCE(sum(CASE WHEN f.data->>'side'='buy' THEN (f.data->>'qty')::numeric
            ELSE -(f.data->>'qty')::numeric END),0) AS qty
          FROM fills f JOIN orders o ON o.broker_id=f.broker_order_id AND o.mode=f.mode
          JOIN signals s ON s.id=o.signal_id AND s.mode=o.mode
          WHERE f.mode='paper' AND s.payload->>'strategyId'='news-trend-proposal'
          GROUP BY s.payload->>'symbol'`, [])).rows;
        const activeOwned = owned.filter(item => Number(item.qty) > 0);
        const newsOpenIds = openOrders.map(order => order.clientId?.startsWith('sig-') ? order.clientId.slice(4) : '')
          .filter(value => /^[0-9a-f-]{36}$/i.test(value));
        const newsOpen = (await store.query(`SELECT payload->>'symbol' AS symbol FROM signals
          WHERE mode='paper' AND id=ANY($1::uuid[]) AND payload->>'strategyId'='news-trend-proposal'`, [newsOpenIds])).rows;
        const activeSymbols = new Set([...activeOwned.map(item => item.symbol), ...newsOpen.map(item => item.symbol)]);
        if (activeSymbols.size >= 2 || activeOwned.some(item =>
          Number(positions.find(p => p.symbol === item.symbol)?.qty ?? 0) !== Number(item.qty))) {
          throw new Error('News position cap reached or broker inventory differs from news-owned fills');
        }
        if (positions.some(p => p.symbol === row.symbol && Number(p.qty) !== 0) || openOrders.some(o => o.symbol === row.symbol)) {
          throw new Error('Resolve existing position or open order for this ticker');
        }
        if (!clock.open) throw new Error('Market is closed');
        const cap = Math.min(1000, config.risk.MAX_ORDER_VALUE, config.risk.MAX_POSITION_VALUE);
        const qty = Math.min(Number(row.proposal.qty), Math.floor(cap / (Number(market.price) * 1.02)));
        if (!Number.isSafeInteger(qty) || qty < 1) throw new Error('Current price exceeds the approved proposal budget');
        const newsGross = activeOwned.reduce((sum, item) => sum + Math.abs(Number(positions.find(p => p.symbol === item.symbol)?.marketValue ?? 0)), 0);
        if (!Number.isFinite(newsGross) || newsGross + qty * Number(market.price) * 1.02 > 2000) {
          throw new Error('Separate news strategy exposure cap would be exceeded');
        }
        const signal = { id: row.id, strategyId: 'news-trend-proposal', strategyVersion: row.version,
          symbol: row.symbol, timestamp: new Date(now()).toISOString(), action: 'BUY', qty,
          orderType: 'market', reason: 'Explicitly approved news and trend paper proposal', confidence: null,
          metadata: { assessmentId: row.id, reviewedAt: row.reviewed_at, assessedAt: row.assessed_at } };
        const requested = { signalId: signal.id, status: 'requested', requestedAt: signal.timestamp, qty };
        await store.query('UPDATE news_assessments SET execution=$3 WHERE id=$1 AND mode=$2', [id, 'paper', requested]);
        const result = await engine.process(signal, market);
        const execution = { ...requested, status: result.status ?? 'duplicate', clientId: result.order?.clientId ?? null };
        const saved = (await store.query('UPDATE news_assessments SET execution=$3 WHERE id=$1 AND mode=$2 RETURNING *',
          [id, 'paper', execution])).rows[0];
        await store.event('news_paper_submission', { assessmentId: id, status: execution.status, signalId: signal.id });
        return saved;
      });
    },
    async closePosition(id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Invalid assessment ID');
      if (config.mode !== 'paper') throw new Error('News positions can only close in paper mode');
      return engine.run(async () => {
        const row = (await store.query('SELECT * FROM news_assessments WHERE id=$1 AND mode=$2', [id, 'paper'])).rows[0];
        if (!row?.execution?.signalId) throw new Error('This assessment has no paper position');
        let idToClose = row.execution.closeSignalId ?? randomUUID();
        if (row.execution.closeSignalId) {
          const prior = await store.signalAudit(idToClose);
          if (prior?.orders?.length) return row;
          if (prior?.signal && !['risk_rejected', 'held', 'error'].includes(prior.signal.status)) return row;
          if (prior?.signal) idToClose = randomUUID();
        }
        await engine.reconcile();
        const audit = await store.signalAudit(id);
        const entry = audit?.orders?.[0];
        if (entry?.status !== 'filled') throw new Error('Entry must be fully filled before closing through this path');
        const owned = audit.fills.reduce((sum, fill) => sum + Number(fill.qty), 0);
        const [positions, openOrders, market, clock] = await Promise.all([
          broker.positions(), broker.orders({ status: 'open' }), broker.latest(row.symbol), broker.clock(),
        ]);
        const held = Number(positions.find(p => p.symbol === row.symbol)?.qty ?? 0);
        if (!Number.isSafeInteger(owned) || owned < 1 || held !== owned || openOrders.some(o => o.symbol === row.symbol)) {
          throw new Error('Broker position does not match news-owned filled quantity or an order remains open');
        }
        if (!clock.open) throw new Error('Market is closed');
        const signal = { id: idToClose, strategyId: 'news-trend-proposal', strategyVersion: row.version,
          symbol: row.symbol, timestamp: new Date(now()).toISOString(), action: 'CLOSE_POSITION',
          orderType: 'market', reason: 'Explicit close of news and trend paper position', confidence: null,
          metadata: { assessmentId: row.id, entrySignalId: row.id } };
        const execution = { ...row.execution, closeSignalId: idToClose, closeStatus: 'requested' };
        await store.query('UPDATE news_assessments SET execution=$3 WHERE id=$1 AND mode=$2', [id, 'paper', execution]);
        const result = await engine.process(signal, market);
        execution.closeStatus = result.status ?? 'duplicate';
        const saved = (await store.query('UPDATE news_assessments SET execution=$3 WHERE id=$1 AND mode=$2 RETURNING *',
          [id, 'paper', execution])).rows[0];
        await store.event('news_paper_close', { assessmentId: id, status: execution.closeStatus, signalId: idToClose });
        return saved;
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
    async observeArticle(article) {
      const articleAt = Date.parse(article.createdAt);
      const seenAt = now();
      if (!article.id || String(article.id).length > 200 || !Number.isFinite(articleAt) ||
        articleAt > seenAt || articleAt < seenAt - LOOKBACK_MS) return;
      const symbols = config.symbols.filter(symbol => article.symbols?.includes(symbol));
      if (!symbols.length) return;
      await engine.run(async () => {
        for (const symbol of symbols) {
          await store.query(`INSERT INTO news_observed_articles(mode,symbol,article_id,article_at)
            VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          [store.mode, symbol, String(article.id), new Date(articleAt).toISOString()]);
        }
      });
      if (!newsEventDebounce) {
        newsEventDebounce = setTimeout(() => {
          newsEventDebounce = null;
          service.processNewsEvents().catch(error => {
            lastNewsEventError = error.message;
            logger.error({ event: 'news_event_processing_error', message: error.message });
          });
        }, NEWS_EVENT_DEBOUNCE_MS);
        newsEventDebounce.unref?.();
      }
    },
    async processNewsEvents() {
      if (processingNewsEvents || !config.key) return 0;
      processingNewsEvents = true;
      try {
        const pending = await engine.run(async () => (await store.query(`SELECT symbol,article_id
          FROM news_observed_articles WHERE mode=$1 AND assessed_at IS NULL AND next_attempt_at <= now()
          ORDER BY first_seen_at LIMIT 100`, [store.mode])).rows);
        const groups = new Map();
        for (const row of pending) {
          if (!groups.has(row.symbol)) groups.set(row.symbol, []);
          groups.get(row.symbol).push(row.article_id);
        }
        let completed = 0;
        for (const [symbol, ids] of groups) {
          try {
            await service.assess(symbol, 'news_event', ids);
            lastNewsEventAt = new Date(now()).toISOString();
            lastNewsEventError = null;
            completed++;
          } catch (error) {
            lastNewsEventError = error.message;
            logger.error({ event: 'news_event_assessment_error', symbol, message: error.message });
            await engine.run(async () => store.query(`UPDATE news_observed_articles
              SET attempts=attempts+1,last_error=$3,next_attempt_at=now()+interval '5 minutes'
              WHERE mode=$1 AND symbol=$2 AND article_id=ANY($4::text[]) AND assessed_at IS NULL`,
            [store.mode, symbol, error.message.slice(0, 500), ids]));
          }
        }
        return completed;
      } finally { processingNewsEvents = false; }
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
      unsubscribeNews = news.subscribe?.(article => service.observeArticle(article).catch(error => {
        lastNewsEventError = error.message;
        throw error;
      }));
      newsEventTimer = setInterval(() => service.processNewsEvents().catch(error => {
        lastNewsEventError = error.message;
        logger.error({ event: 'news_event_processing_error', message: error.message });
      }), NEWS_EVENT_INTERVAL_MS); newsEventTimer.unref?.();
      outcomeTimer = setInterval(() => service.settlePending().catch(error => {
        lastError = error.message; logger.error({ event: 'news_settlement_error', message: error.message });
      }), OUTCOME_INTERVAL_MS); outcomeTimer.unref?.();
      setTimeout(() => { scan(); service.settlePending().catch(() => {}); service.processNewsEvents().catch(() => {}); }, 5000).unref?.();
    },
    stop() {
      clearInterval(scanTimer); clearInterval(outcomeTimer); clearInterval(newsEventTimer); clearTimeout(newsEventDebounce);
      unsubscribeNews?.();
      scanTimer = null; outcomeTimer = null; newsEventTimer = null; newsEventDebounce = null; unsubscribeNews = null;
    },
  };
  return service;
}
